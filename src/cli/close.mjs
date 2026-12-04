import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { featureDir, masterplanDir } from '../core/paths.mjs';
import { readFeatures } from '../core/features.mjs';
import { readMasters, renderIndexes } from '../core/masterplan.mjs';
import { withLock } from '../core/lock.mjs';
import { appendLog } from '../core/log.mjs';
import { recordEvent } from '../core/events.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { parseFrontmatter } from '../core/frontmatter.mjs';
import { estimateTokens } from '../map/tokens.mjs';
import * as git from '../integrations/git.mjs';
import { verifyOpenCode } from '../integrations/opencode.mjs';
import { ensureFeatureState, notifyRun } from '../runner/run.mjs';
import { finalGate, pathsInOutput } from '../close/gate.mjs';
import { traceability } from '../close/traceability.mjs';
import { finalReview } from '../close/finalReview.mjs';
import { distillLearnings } from '../close/distill.mjs';
import { renderDodReport } from '../close/report.mjs';
import { writeCloseFix, fixFiles } from '../close/fixes.mjs';
import * as M from './messages.mjs';

const padded = (id) => String(id).padStart(3, '0');

async function readState(dir) {
  try { return JSON.parse(await fs.readFile(path.join(dir, 'STATE.json'), 'utf8')); }
  catch { return null; }
}

async function writeState(dir, state) {
  await writeAtomic(path.join(dir, 'STATE.json'), `${JSON.stringify(state, null, 2)}\n`);
}

async function integrationDirOf(root, config, slug) {
  return path.join(git.worktreeRoot(root, config), slug, '_feature');
}

async function ensureWorktree(root, config, feature, state) {
  const dir = await integrationDirOf(root, config, feature.slug);
  const present = await fs.stat(path.join(dir, '.git')).then(() => true).catch(() => false);
  if (!present) await withLock(root, feature.slug, () => git.createFeatureBranch(root, config, feature.slug, feature.plan));
  return dir;
}

// REQ-CLS-060.6: i numeri della feature per il report e l'evento finale.
async function numbersOf(dir, tasks) {
  let log = '';
  try { log = await fs.readFile(path.join(dir, 'LOG.md'), 'utf8'); } catch { /* nessun log */ }
  return {
    tasks: tasks.length,
    escalation: (log.match(/\| escalated \|/g) ?? []).length,
    fixes: tasks.filter((task) => task.kind === 'fix').length,
    attempts: tasks.reduce((sum, task) => sum + (task.attempts ?? 0), 0),
  };
}

function firstParagraph(body) {
  const match = /## Obiettivo\s*\n+([\s\S]*?)(?=\n## |\n*$)/.exec(String(body ?? ''));
  const chunk = match ? match[1] : String(body ?? '');
  return chunk.trim().split(/\n\s*\n/)[0].trim().replace(/\s+/g, ' ');
}

// REQ-CLS-071: `all` (predefinito), `none` o indici 1-based.
function parseLearnings(value, count) {
  const raw = value === undefined ? 'all' : String(value);
  if (raw === 'all') return Array.from({ length: count }, (_, index) => index);
  if (raw === 'none') return [];
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) throw Object.assign(new Error(M.closeBadLearnings(value)), { code: 'USAGE' });
  const picked = new Set();
  for (const part of parts) {
    const index = Number(part);
    if (!Number.isInteger(index) || index < 1 || index > count) {
      throw Object.assign(new Error(M.closeBadLearnings(value)), { code: 'USAGE' });
    }
    picked.add(index - 1);
  }
  return [...picked];
}

// REQ-CLS-073: le voci finiscono sotto `## Convenzioni apprese`.
function appendAgentsSection(text, lines) {
  const header = '## Convenzioni apprese';
  const bullets = lines.map((line) => `- ${line}`);
  const match = new RegExp(`^${header}\\s*$`, 'm').exec(text);
  if (match) {
    const at = match.index + match[0].length;
    return `${text.slice(0, at)}\n${bullets.join('\n')}${text.slice(at)}`;
  }
  const base = text.trimEnd();
  return `${base}${base ? '\n\n' : ''}${header}\n\n${bullets.join('\n')}\n`;
}

// REQ-CLS-012: fase fermata, feature di nuovo in esecuzione, notifica e codice 4.
async function stopWithFixes(root, config, feature, step, fixes) {
  const slug = feature.slug;
  const dir = featureDir(root, slug);
  await withLock(root, 'state', async () => {
    const state = (await readState(dir)) ?? {};
    state.phase = 'executing';
    await writeState(dir, state);
  });
  await appendLog(path.join(dir, 'LOG.md'), slug, 'close_fix_tasks',
    `${fixes.length} fix task creati dal passaggio ${step}`);
  await notifyRun(root, config, 'close_fix_tasks', {
    slug, message: M.closeFixTasks(fixes.length), command: 'relay run',
  });
  if (process.argv) process.exitCode = 4;
  return { slug, step, stopped: true, fixes: fixes.map((fix) => fix.id) };
}

function quotaStop(slug, json) {
  if (json) console.log(JSON.stringify({ slug, quota: true }, null, 2));
  else console.log(M.closeQuota);
  process.exitCode = 3;
  return { slug, quota: true };
}

// REQ-CLS-010..060: la fase di preparazione in ordine.
async function preparePhase(root, config, feature, opts) {
  const slug = feature.slug;
  const dir = featureDir(root, slug);

  // REQ-CLS-010
  if (!['pronta_per_chiusura', 'in_chiusura'].includes(feature.phase)) {
    throw new Error(M.closeBadPhase(slug, feature.state?.phase, 'pronta_per_chiusura o in_chiusura'));
  }
  let state = feature.state;
  // REQ-CLS-002: idempotente su closing/ready_to_merge.
  if (state && ['closing', 'ready_to_merge'].includes(state.phase)) {
    if (opts.json) console.log(JSON.stringify({ slug, phase: state.phase, idempotent: true }, null, 2));
    else console.log(M.closeAlready(slug, state.phase));
    return { slug, phase: state.phase, idempotent: true };
  }
  // REQ-CLI-006: descrive le azioni senza toccare nulla e senza modelli.
  if (opts.dryRun) {
    const actions = [
      `git merge ${state?.baseBranch ?? config.baseBranch} nel worktree di integrazione`,
      'gate finali (definitionOfDone.checks)',
      'controllo di tracciabilità (testGlobs)',
      'review finale (ruolo reviewer, modalità final)',
      'distillazione dei learnings',
      'scrittura di DOD-REPORT.md',
      'phase → closing e notifica feature_closing_ready',
    ];
    if (opts.json) console.log(JSON.stringify({ slug, dryRun: true, actions }, null, 2));
    else console.log(actions.map((action) => `- ${action}`).join('\n'));
    return { slug, dryRun: true, actions };
  }

  await git.verifyRepository(root, config);
  await verifyOpenCode(config);

  // STATE.json assente: lo ricrea. Worktree assente: lo riaggiunge.
  if (!state) state = await ensureFeatureState(root, config, feature, `close/${slug}`);
  const integrationDir = await ensureWorktree(root, config, feature, state);

  // 1. merge del ramo di base; un conflitto viene annullato.
  const merged = await withLock(root, feature.slug, () =>
    git.mergeBranch(integrationDir, config, state.baseBranch, `merge ${state.baseBranch}`));
  if (merged.conflict) {
    await recordEvent(root, 'close_conflict', { feature: slug, branch: state.baseBranch });
    await notifyRun(root, config, 'close_conflict', { slug });
    if (opts.json) console.log(JSON.stringify({ slug, conflict: true }, null, 2));
    else console.log(M.closeConflict(state.baseBranch));
    process.exitCode = 4;
    return { slug, conflict: true };
  }

  const taskFiles = feature.tasks.flatMap((task) => task.files ?? []);

  // 2. gate finali: tutti i controlli, uno fix task per ogni rosso.
  const gate = await finalGate({ config, cwd: integrationDir, baseCommit: state.baseCommit });
  const gateFixes = [];
  for (const row of gate.results.filter((item) => item.status === 'red')) {
    gateFixes.push(await writeCloseFix({
      root, slug, source: 'gate', suffix: row.name,
      title: `Fix gate ${row.name}`,
      objective: `Risolvi il controllo rosso \`${row.name}\` del gate finale.`,
      problem: row.output || `Il controllo ${row.name} è rosso.`,
      output: row.output,
      testCmd: row.command,
      files: fixFiles(pathsInOutput(row.output, gate.changed), [gate.changed, taskFiles]),
    }));
  }
  if (gateFixes.length) return stopWithFixes(root, config, feature, 'gate', gateFixes);

  // 3. tracciabilità: un fix task per ogni criterio auto senza test.
  const trace = await traceability({ config, cwd: integrationDir, plan: feature.plan });
  const traceFixes = [];
  for (const miss of trace.missing) {
    traceFixes.push(await writeCloseFix({
      root, slug, source: 'gate', suffix: `trace-${miss.id}`,
      title: `Test mancante per ${miss.id}`,
      objective: `Scrivi un test che verifica ${miss.id}: il nome del test deve contenere "${miss.id}".`,
      problem: `Nessun file di test corrispondente a definitionOfDone.testGlobs contiene ${miss.id}.`,
      testCmd: config.gates?.test ?? null,
      files: fixFiles([], [trace.testFiles, taskFiles]),
      covers: [miss.id],
      acceptance: `Un test il cui nome contiene "${miss.id}" è presente e verde.`,
    }));
  }
  if (traceFixes.length) return stopWithFixes(root, config, feature, 'tracciabilità', traceFixes);

  // 4. review finale: un fix task per ogni problema bloccante.
  await git.excludeTaskFolder(root, config);
  let planBody = '';
  try { planBody = parseFrontmatter(await fs.readFile(path.join(dir, 'PLAN.md'), 'utf8')).body; }
  catch { /* piano non leggibile: il contesto resta vuoto */ }
  const review = await finalReview({
    root, config, cwd: integrationDir,
    plan: { ...feature.plan, body: planBody },
    baseCommit: state.baseCommit,
  });
  if (review.quota) return quotaStop(slug, opts.json);
  const reviewFixes = [];
  for (const issue of review.verdict.issues.filter((item) => item.severity === 'blocking')) {
    reviewFixes.push(await writeCloseFix({
      root, slug, source: 'final-review', suffix: 'review',
      title: `Fix review finale: ${issue.problem ?? 'problema'}`,
      objective: issue.fix ?? 'Risolvi il problema segnalato dalla review finale.',
      problem: `${issue.file ?? '(file non indicato)'}: ${issue.problem ?? ''}`.trim(),
      testCmd: config.gates?.test ?? null,
      files: fixFiles([issue.file], [gate.changed, taskFiles]),
    }));
  }
  if (reviewFixes.length) return stopWithFixes(root, config, feature, 'review finale', reviewFixes);

  // 5. distillazione dei learnings.
  const dist = await distillLearnings({
    root, config, cwd: integrationDir, slug, dir,
    finalLearnings: review.verdict.learnings ?? [],
  });
  if (dist.quota) return quotaStop(slug, opts.json);
  await writeAtomic(path.join(dir, 'distill.json'),
    `${JSON.stringify({ items: dist.items, warning: dist.warning }, null, 2)}\n`);

  // 6. DOD-REPORT.md secondo l'appendice B.5.
  const head = await git.headOf(integrationDir, config);
  const diffStat = await git.git(integrationDir, ['diff', '--stat', `${state.baseCommit}...HEAD`],
    { config, allowFail: true });
  const criteria = trace.results.map((row) => ({
    ...row,
    text: (feature.plan.acceptance ?? []).find((ac) => ac.id === row.id)?.text ?? '',
    esito: row.verify === 'manual' ? 'manuale' : row.found ? 'verde' : 'rosso',
  }));
  const report = renderDodReport({
    slug,
    date: new Date().toISOString().slice(0, 10),
    branch: state.featureBranch,
    commit: head,
    gate: gate.results,
    criteria,
    review: review.verdict,
    numbers: await numbersOf(dir, feature.tasks),
    learnings: dist.items,
    diffStat: diffStat.stdout,
    warning: dist.warning,
  });
  await writeAtomic(path.join(dir, 'DOD-REPORT.md'), report);

  // 7. phase → closing, notifica e codice 0.
  await withLock(root, 'state', async () => {
    const fresh = (await readState(dir)) ?? state;
    fresh.phase = 'closing';
    await writeState(dir, fresh);
  });
  await appendLog(path.join(dir, 'LOG.md'), slug, 'close_prepared', 'DOD-REPORT.md scritto');
  await notifyRun(root, config, 'feature_closing_ready', { slug });

  const summary = {
    slug, phase: 'closing',
    gateRed: gate.results.filter((row) => row.status === 'red').length,
    missingCriteria: trace.missing.length,
    verdict: review.verdict.verdict,
    learnings: dist.items.length,
    report: path.join(dir, 'DOD-REPORT.md'),
  };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else console.log(M.closePrepared(slug));
  return summary;
}

// REQ-CLS-070..077: applicazione dei learnings e riepilogo del merge.
async function approvePhase(root, config, feature, opts) {
  const slug = feature.slug;
  const dir = featureDir(root, slug);
  const state = feature.state;
  if (state?.phase !== 'closing') throw new Error(M.closeBadPhase(slug, state?.phase, 'closing'));

  let distill = { items: [] };
  try { distill = JSON.parse(await fs.readFile(path.join(dir, 'distill.json'), 'utf8')); }
  catch { /* nessuna distillazione */ }
  const items = Array.isArray(distill.items) ? distill.items : [];
  const selection = parseLearnings(opts.learnings, items.length);

  if (opts.dryRun) {
    const chosen = selection.map((index) => items[index]);
    if (opts.json) console.log(JSON.stringify({ slug, dryRun: true, selected: chosen }, null, 2));
    else console.log(chosen.length ? chosen.map((item, i) => `${i + 1}. [${item.destination}] ${item.text}`).join('\n') : 'Nessun learning da applicare.');
    return { slug, dryRun: true, selected: chosen };
  }

  await git.verifyRepository(root, config);
  const integrationDir = await ensureWorktree(root, config, feature, state);
  await git.excludeTaskFolder(root, config);

  const date = new Date().toISOString().slice(0, 10);
  const chosen = selection.map((index) => items[index]);
  let knowledgeLines = chosen.filter((item) => item?.destination === 'knowledge')
    .map((item) => `- ${item.text} (feature ${slug}, ${date})`);
  let agentsLines = chosen.filter((item) => item?.destination === 'agents').map((item) => item.text);

  // REQ-CLS-073: oltre il limite i learnings agents finiscono in knowledge.md.
  const agentsFile = path.join(integrationDir, 'AGENTS.md');
  const max = config.limits?.agentsMdMaxTokens ?? 1000;
  let warning = null;
  let agentsText = null;
  if (agentsLines.length) {
    let existing = '';
    try { existing = await fs.readFile(agentsFile, 'utf8'); } catch { /* file assente */ }
    const updated = appendAgentsSection(existing, agentsLines);
    if (estimateTokens(updated) > max) {
      warning = `AGENTS.md oltre ${max} token: ${agentsLines.length} learnings spostati in docs/knowledge.md`;
      knowledgeLines = [
        ...knowledgeLines,
        ...agentsLines.map((text) => `- ${text} (feature ${slug}, ${date})`),
      ];
      agentsLines = [];
    } else {
      agentsText = updated;
    }
  }

  // REQ-CLS-072: docs/knowledge.md con l'intestazione se manca.
  if (knowledgeLines.length) {
    const knowledgeFile = path.join(integrationDir, 'docs', 'knowledge.md');
    let text = '';
    try { text = await fs.readFile(knowledgeFile, 'utf8'); } catch { /* file assente */ }
    if (!text.trim()) text = '# Conoscenza del progetto\n';
    if (!text.endsWith('\n')) text += '\n';
    await fs.mkdir(path.dirname(knowledgeFile), { recursive: true });
    await writeAtomic(knowledgeFile, `${text}${knowledgeLines.join('\n')}\n`);
  }
  if (agentsText !== null) await writeAtomic(agentsFile, agentsText);
  if (warning) console.error(`[relay] Avviso: ${warning}`);

  // REQ-CLS-074: commit sul branch della feature nel worktree di integrazione.
  await withLock(root, feature.slug, () =>
    git.commit(integrationDir, `relay: learnings di ${slug}`, config));

  // REQ-CLS-075: MERGE-SUMMARY.md nella cartella della feature.
  let planBody = '';
  let plan = feature.plan;
  try {
    const parsed = parseFrontmatter(await fs.readFile(path.join(dir, 'PLAN.md'), 'utf8'));
    planBody = parsed.body;
    plan = parsed.data;
  } catch { /* piano non leggibile */ }
  const numbers = await numbersOf(dir, feature.tasks);
  const summaryText = [
    `# Merge summary: ${plan.title ?? slug}`,
    '',
    '## Obiettivo',
    '',
    firstParagraph(planBody) || '(nessuno)',
    '',
    '## Task',
    '',
    ...feature.tasks.map((task) => `- ${padded(task.id)} ${task.title} (${task.status})`),
    '',
    '## Criteri di accettazione',
    '',
    ...(plan.acceptance ?? []).map((ac) => `- ${ac.id}: ${ac.text} (verify: ${ac.verify})`),
    '',
    '## Numeri',
    '',
    `Task: ${numbers.tasks}. Escalation: ${numbers.escalation}. Fix task: ${numbers.fixes}. Tentativi: ${numbers.attempts}.`,
    '',
    '## Messaggio di merge proposto',
    '',
    `merge feature/${slug}: ${plan.title ?? slug}`,
    '',
  ].join('\n');
  await writeAtomic(path.join(dir, 'MERGE-SUMMARY.md'), summaryText);

  // REQ-CLS-076: phase → ready_to_merge e learningsApproved vero.
  await withLock(root, 'state', async () => {
    const fresh = (await readState(dir)) ?? state;
    fresh.phase = 'ready_to_merge';
    fresh.learningsApproved = true;
    await writeState(dir, fresh);
  });
  await appendLog(path.join(dir, 'LOG.md'), slug, 'close_approved',
    `${selection.length} learnings applicati`);

  const summary = {
    slug, phase: 'ready_to_merge', applied: selection.length, warning,
    commands: M.closeMergeCommands(state.baseBranch, slug).split('\n'),
  };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(M.closeLearningsApplied(slug, selection.length));
    console.log(summary.commands.join('\n'));
  }
  return summary;
}

// REQ-CLS-080..083: verifica del merge e pulizia finale.
async function finishPhase(root, config, feature, opts) {
  const slug = feature.slug;
  const dir = featureDir(root, slug);
  const state = feature.state;
  if (state?.phase !== 'ready_to_merge') throw new Error(M.closeBadPhase(slug, state?.phase, 'ready_to_merge'));

  if (opts.dryRun) {
    const actions = [
      'git merge-base --is-ancestor feature/<slug> <baseBranch>',
      'rimozione worktree della feature',
      'cancellazione branch task/<slug>-* e del branch della feature',
      `cancellazione di ${path.relative(root, dir)}`,
      'closed: true nel masterplan',
      'evento feature_closed e riscrittura di MASTERPLAN.md',
    ];
    if (opts.json) console.log(JSON.stringify({ slug, dryRun: true, actions }, null, 2));
    else console.log(actions.map((action) => `- ${action}`).join('\n'));
    return { slug, dryRun: true, actions };
  }

  await git.verifyRepository(root, config);
  // REQ-CLS-081: il merge deve essere già stato eseguito dall'utente.
  const check = await git.git(root, ['merge-base', '--is-ancestor', state.featureBranch, state.baseBranch],
    { config, allowFail: true });
  if (check.code !== 0) {
    if (opts.json) console.log(JSON.stringify({ slug, merged: false, message: M.closeMergeMissing }, null, 2));
    else console.log(M.closeMergeMissing);
    process.exitCode = 4;
    return { slug, merged: false };
  }

  const numbers = await numbersOf(dir, feature.tasks);
  const featureWt = path.dirname(await integrationDirOf(root, config, slug));

  await withLock(root, feature.slug, async () => {
    // 1. tutti i worktree della feature.
    const entries = await fs.readdir(featureWt, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      await git.git(root, ['worktree', 'remove', '--force', path.join(featureWt, entry.name)],
        { config, allowFail: true });
    }
    await git.git(root, ['worktree', 'prune'], { config, allowFail: true });
    // 2. i branch dei task rimasti.
    const listed = await git.git(root, ['branch', '--list', `task/${slug}-*`], { config, allowFail: true });
    for (const name of listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
      await git.git(root, ['branch', '-D', name.replace(/^\*\s*/, '')], { config, allowFail: true });
    }
    // 3. il branch della feature.
    if (config.deleteFeatureBranch !== false) {
      await git.git(root, ['branch', '-D', state.featureBranch], { config, allowFail: true });
    }
  });

  // 4. la cartella della feature.
  await fs.rm(dir, { recursive: true, force: true });

  // 5. closed: true nel masterplan, se la feature ha un PRD.
  for (const master of await readMasters(root)) {
    const entry = (master.features ?? []).find((item) => item.slug === slug);
    if (!entry) continue;
    entry.closed = true;
    await writeAtomic(path.join(masterplanDir(root), `${master.prd}.yaml`), YAML.stringify(master));
  }

  // 6/7. evento e riscrittura degli indici (.relay/stats/ resta intatto).
  await recordEvent(root, 'feature_closed', {
    feature: slug, tasks: numbers.tasks, escalations: numbers.escalation,
    fix_tasks: numbers.fixes, attempts: numbers.attempts,
  });
  await renderIndexes(root, []);

  const summary = { slug, closed: true, ...numbers };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else console.log(M.closeDone(slug));
  return summary;
}

// REQ-CLS-001: tre fasi distinte, mutuamente esclusive.
export async function closeCommand(root, config, slug, opts = {}) {
  if (opts.help) { console.log(M.closeUsage); return { reason: 'help' }; }
  if (!slug) throw Object.assign(new Error(M.closeMissingSlug), { code: 'USAGE' });
  if (opts.approve && opts.finish) {
    throw Object.assign(new Error(M.closeBothFlags), { code: 'USAGE' });
  }
  const features = await readFeatures(root);
  const feature = features.find((item) => item.slug === slug);
  if (!feature) throw new Error(M.closeUnknownFeature(slug));
  if (opts.finish) return finishPhase(root, config, feature, opts);
  if (opts.approve) return approvePhase(root, config, feature, opts);
  return preparePhase(root, config, feature, opts);
}
