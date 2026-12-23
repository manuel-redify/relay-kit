import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { featureDir } from '../core/paths.mjs';
import { readFeatures, currentActions } from '../core/features.mjs';
import { renderIndexes } from '../core/masterplan.mjs';
import { withLock } from '../core/lock.mjs';
import { appendLog, appendJsonl, lastLogEntry } from '../core/log.mjs';
import { recordEvent } from '../core/events.mjs';
import { replaceField } from '../core/frontmatter.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { composePrompt, externalMessage } from '../core/prompt.mjs';
import { executable, orderTasks } from '../core/calculations.mjs';
import * as git from '../integrations/git.mjs';
import { verifyOpenCode, runOpenCode, quotaHit, modelPool, assertModelReference } from '../integrations/opencode.mjs';
import { taskGates, appendGateLog, rotateAttemptLogs } from '../integrations/gates.mjs';
import { takeLease, recoverLeases } from '../runner/lease.mjs';
import { ensureFeatureState, mergeSequence, installInterrupt, notifyRun } from '../runner/run.mjs';
import { buildBatches } from '../review/batch.mjs';
import { parseVerdict } from '../review/verdict.mjs';
import { createFixTasks, promoteOrigin } from '../review/fix.mjs';
import { interactiveEnabled } from './interactive.mjs';
import { createReporter } from '../core/ui.mjs';
import * as M from './messages.mjs';

const padded = (id) => String(id).padStart(3, '0');
const refOf = (feature, id) => `${feature}/${padded(id)}`;

async function lastGatesLog(logDir, config) {
  const names = await fs.readdir(logDir).catch(() => []);
  const logs = names.filter((name) => /^attempt-\d+\.gates\.log$/.test(name))
    .sort((left, right) => Number(/(\d+)/.exec(left)[1]) - Number(/(\d+)/.exec(right)[1]));
  if (!logs.length) return '';
  const text = await fs.readFile(path.join(logDir, logs[logs.length - 1]), 'utf8');
  return text.slice(-(config.limits?.gateOutputMaxChars ?? 3000));
}

// REQ-REV-011.2: il contesto ha la coda dell'ultimo output dei gate e la nota di ripresa.
async function cloudContext(root, config, logDir) {
  const parts = [];
  const gates = await lastGatesLog(logDir, config);
  if (gates) parts.push(`# Output dei gate precedenti\n\n${gates}`);
  try { parts.push(`# Ripresa\n\n${await fs.readFile(path.join(logDir, 'resume.md'), 'utf8')}`); } catch { /* nessuna ripresa */ }
  return parts.join('\n\n');
}

// 9.6 + REQ-REV-010: prima i task paused, poi gli escalate, poi gli altri secondo 9.4.
function pickCloudTasks(features, config, opts) {
  const all = features.flatMap((feature) => feature.tasks ?? []);
  const groups = [[], [], []];
  for (const feature of features) {
    if (opts.feature && feature.slug !== opts.feature) continue;
    for (const task of feature.tasks ?? []) {
      if (!executable(task, feature, feature.tasks, config, 'cloud', features).ok) continue;
      const entry = { ...task, feature: feature.slug, featurePriority: feature.plan?.priority ?? 'normal' };
      const rank = task.status === 'paused' ? 0 : task.status === 'escalate' ? 1 : 2;
      groups[rank].push(entry);
    }
  }
  return groups.flatMap((group) => orderTasks(group, all));
}

// REQ-REV-020: merged, senza fix task aperto (9.55) e senza intervento umano.
function reviewable(task, fixes) {
  if (task.status !== 'merged' || task.needs_human) return false;
  const own = fixes.get(String(task.id)) ?? [];
  if (!own.length) return true;
  if (own.some((fix) => !['merged', 'approved'].includes(fix.status))) return false;
  return own.some((fix) => fix.status === 'approved');
}

// REQ-REV-022: il commit di merge del task è registrato in LOG.md all'evento merge.
async function findMergeCommit(root, feature, ref) {
  try {
    const text = await fs.readFile(path.join(featureDir(root, feature), 'LOG.md'), 'utf8');
    const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\| ${escaped} \\| merged \\| Commit di merge ([0-9a-f]+)`, 'g');
    let match = null;
    let last = null;
    while ((match = pattern.exec(text)) !== null) last = match[1];
    return last;
  } catch { return null; }
}

// REQ-REV-022: `git diff <merge>^1 <merge>`.
async function taskDiff(root, config, feature, task) {
  const ref = refOf(feature, task.id);
  const commit = await findMergeCommit(root, feature, ref);
  if (!commit) return '';
  const dir = path.join(git.worktreeRoot(root, config), feature, '_feature');
  const result = await git.git(dir, ['diff', `${commit}^1`, commit], { config, allowFail: true });
  return result.code === 0 ? result.output : '';
}

async function planBatches(root, config, opts) {
  const features = await readFeatures(root);
  const diffs = new Map();
  const batches = [];
  for (const feature of features) {
    if (opts.feature && feature.slug !== opts.feature) continue;
    const tasks = feature.tasks ?? [];
    const fixes = new Map();
    for (const task of tasks) {
      if (task.kind !== 'fix' || task.origin === undefined || task.origin === null) continue;
      const key = String(task.origin);
      if (!fixes.has(key)) fixes.set(key, []);
      fixes.get(key).push(task);
    }
    const candidates = tasks
      .filter((task) => reviewable(task, fixes))
      .map((task) => ({ ...task, feature: feature.slug, ref: refOf(feature.slug, task.id), featurePriority: feature.plan?.priority ?? 'normal' }))
      .sort((left, right) => Number(left.id) - Number(right.id));
    if (!candidates.length) continue;
    for (const task of candidates) diffs.set(task.ref, await taskDiff(root, config, feature.slug, task));
    batches.push(...buildBatches(candidates, diffs, config));
  }
  return { features, batches, diffs };
}

async function recordCloudAttempt(ctx, outcome, failReason) {
  const { root, feature, ref, attempt } = ctx;
  await recordEvent(root, 'attempt', {
    feature: feature.slug, task: ref, executor: 'cloud', model: outcome.model ?? null,
    server_params_hash: null, attempt, passed: failReason === null, fail_reason: failReason,
    tokens_in: null, tokens_out: null, cache_read: null,
    seconds: outcome.seconds ?? 0, tok_per_s: null, turns: null,
  });
}

// REQ-REV-011.2/3: prompt developer, `opencode run`, gate. Un errore di quota
// sul modello corrente passa al modello successivo del pool (REQ-ALG-101).
async function cloudAttempt({ root, config, task, ref, taskFile, logDir, attempt, context, wt, state, opts, reporter }) {
  const composed = await composePrompt(root, 'developer',
    { TASK_REF: ref, TASK_TITLE: task.title, WORKTREE: wt.dir },
    { limits: config.limits, contract: await fs.readFile(taskFile, 'utf8'), context });
  const promptFile = path.join(wt.dir, '.relay-task', 'prompt.md');
  await fs.mkdir(path.dirname(promptFile), { recursive: true });
  await writeAtomic(promptFile, composed.text);
  const message = externalMessage('Leggi il file .relay-task/prompt.md ed esegui le istruzioni');
  const limit = config.limits?.gateOutputMaxChars ?? 3000;
  const models = modelPool(config, opts.model ?? config.cloud?.models?.developer ?? null);
  let lastOutput = '';
  let lastModel = models[0] ?? null;
  // REQ-REV-032: in modalità interactive l'inizio del tentativo è evidente.
  if (interactiveEnabled()) console.log(M.attemptHeader(ref, attempt, 'cloud'));
  // REQ-UX-050: la fase corrente resta visibile su stderr per tutta l'esecuzione.
  reporter?.start(M.phaseCloud);
  for (let i = 0; i < models.length; i += 1) {
    lastModel = models[i];
    const run = await runOpenCode({
      config, cwd: wt.dir, model: lastModel, message,
      timeoutMs: (config.cloud?.taskTimeoutSeconds ?? 1800) * 1000,
      onChild: (child) => { state.child = child; },
    });
    state.child = null;
    lastOutput = run.output;
    await fs.mkdir(logDir, { recursive: true });
    await fs.appendFile(path.join(logDir, `attempt-${attempt}.cloud.log`),
      `## modello ${lastModel ?? 'predefinito'}\n${run.output}\n`, 'utf8');
    // REQ-UX-051: ogni modello provato è un passo della catena del tentativo.
    const quota = quotaHit(run.output, run.code, config);
    reporter?.step(M.stepCloud(Math.round(run.seconds)), !quota && !run.timedOut && run.code === 0);
    if (state.interrupted) return { interrupted: true };
    if (quota) continue;
    if (run.timedOut) {
      await appendGateLog(logDir, attempt, '## test\nIl limite di tempo del task è scaduto.');
      return { ok: false, failReason: 'timeout', tail: lastOutput.slice(-limit), model: lastModel, seconds: run.seconds };
    }
    const gates = await taskGates(task, config, wt.dir, (child) => { state.child = child; }, reporter);
    state.child = null;
    await appendGateLog(logDir, attempt, gates.output || '(nessun gate)');
    if (state.interrupted) return { interrupted: true };
    let failReason = null;
    if (!gates.passed) failReason = `gate:${gates.failedGate}`;
    else if (run.code !== 0) failReason = 'pi_error';
    const tail = failReason?.startsWith('gate:') ? gates.tail : lastOutput.slice(-limit);
    return { ok: failReason === null, failReason, tail, model: lastModel, seconds: run.seconds };
  }
  return { quota: true, output: lastOutput, model: lastModel };
}

// REQ-ALG-110: quota finita durante un task cloud.
async function handleQuota({ root, config, task, feature, ref, taskFile, logDir, wt, model, output }) {
  // Prima `git add -A`: solo così `git diff --stat` include anche i file nuovi.
  await git.git(wt.dir, ['add', '-A'], { config });
  const diff = await git.git(wt.dir, ['diff', '--stat', '--cached'], { config, allowFail: true });
  await git.commit(wt.dir, `WIP task ${ref}`, config);
  const limit = config.limits?.gateOutputMaxChars ?? 3000;
  const resume = [
    '## File toccati', '',
    diff.stdout.trim() || '(nessuna modifica)', '',
    '## Ultimo output', '',
    String(output ?? '').slice(-limit) || '(nessuna uscita)', '',
  ].join('\n');
  await fs.mkdir(logDir, { recursive: true });
  await writeAtomic(path.join(logDir, 'resume.md'), resume);
  const interruptions = (task.quota_interruptions ?? 0) + 1;
  await withLock(root, 'state', async () => {
    await replaceField(taskFile, 'status', 'paused');
    await replaceField(taskFile, 'lease', null);
    await replaceField(taskFile, 'quota_interruptions', interruptions);
  });
  await appendLog(path.join(featureDir(root, feature.slug), 'LOG.md'), ref, 'quota_interruption',
    `Quota finita sul modello ${model ?? 'predefinito'}: lavoro salvato in un commit WIP`);
  await recordEvent(root, 'quota_interruption', { feature: feature.slug, task: ref, model: model ?? null });
  await notifyRun(root, config, 'quota_exhausted', { ref });
}

// REQ-REV-012: tentativi cloud finiti. REQ-ALG-059: la riga indica la causa
// dell'ultimo tentativo e il file di log da consultare.
async function cloudExhausted({ root, config, task, feature, ref, taskFile, attempt }, cause) {
  const label = M.failCause(cause);
  await withLock(root, feature.slug, async () => {
    await withLock(root, 'state', async () => {
      await replaceField(taskFile, 'status', 'escalate');
      await replaceField(taskFile, 'needs_human', true);
      await replaceField(taskFile, 'lease', null);
      await replaceField(taskFile, 'branch', null);
      await replaceField(taskFile, 'attempts', attempt);
    });
    await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
  });
  await appendLog(path.join(featureDir(root, feature.slug), 'LOG.md'), ref, 'escalated',
    `${attempt} tentativi cloud falliti (${label}): serve un intervento umano — log in logs/${padded(task.id)}/attempt-${attempt}`);
  await notifyRun(root, config, 'needs_human', { ref });
}

// REQ-REV-011: un task cloud completo, dal lease al merge.
async function executeCloudTask(ctx) {
  const { root, config, task, feature, state, summary, opts, reporter } = ctx;
  const ref = refOf(feature.slug, task.id);
  const dir = featureDir(root, feature.slug);
  const taskFile = path.join(dir, 'tasks', task.file);
  const logDir = path.join(dir, 'logs', padded(task.id));
  const from = task.status;
  let counted = 0;
  let lastCause = null;

  const restore = (status) => withLock(root, 'state', async () => {
    await replaceField(taskFile, 'status', status);
    await replaceField(taskFile, 'lease', null);
    await replaceField(taskFile, 'attempts', counted);
  });
  const interrupted = async () => {
    // REQ-UX-051/053: la riga live si chiude e resta la riga di esito "interrotto".
    reporter?.finishAttempt({ ref, ok: false, note: M.attemptInterrupted });
    await restore(from);
    await appendLog(path.join(dir, 'LOG.md'), ref, 'interrupted', 'Passaggio cloud interrotto dall\'utente');
    return { interrupted: true };
  };

  const featureState = feature.state ?? await ensureFeatureState(root, config, feature, ref);
  const featureBranch = featureState.featureBranch;

  await withLock(root, 'state', async () => {
    await takeLease(taskFile, from);
    await replaceField(taskFile, 'status', 'running');
    await replaceField(taskFile, 'attempts', 0);
  });
  await appendLog(path.join(dir, 'LOG.md'), ref, 'running', 'Task avviato dal passaggio cloud');

  try {
    // REQ-GIT-020.1: il worktree esistente viene riusato solo per un task `paused`.
    const makeWorktree = async () => {
      if (from !== 'paused') await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
      return git.createTaskWorktree(root, config, { feature: feature.slug, id: padded(task.id), featureBranch });
    };
    const wt = { ...(await withLock(root, feature.slug, makeWorktree)) };
    await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));

    let context = await cloudContext(root, config, logDir);
    // REQ-REV-035: il contesto legge i log del ciclo precedente, poi i numeri di
    // tentativo ripartono da 1 senza accodarsi ai file vecchi.
    await rotateAttemptLogs(logDir);
    const attemptCtx = { root, config, task, feature, ref, taskFile, logDir, wt, state, summary, opts, reporter };
    const maxAttempts = (config.maxCloudRetries ?? 1) + 1;
    let attempt = 0;
    const commitAttempt = async () => {
      if (counted === attempt) return;
      counted = attempt;
      summary.attempts += 1;
      await withLock(root, 'state', () => replaceField(taskFile, 'attempts', attempt));
    };
    // REQ-UX-051: ogni tentativo finisce con una riga permanente di esito.
    // Con la quota finita il task resta in pausa: nessun retry da proporre.
    const reportAttempt = (ok, willRetry = true) => reporter?.finishAttempt({
      ref, ok, retry: ok || !willRetry || attempt >= maxAttempts ? null : M.stepRetry(attempt, maxAttempts),
    });
    while (attempt < maxAttempts) {
      if (state.interrupted) return interrupted();
      attempt += 1;
      const outcome = await cloudAttempt({ ...attemptCtx, attempt, context });
      if (outcome.interrupted) return interrupted();
      if (outcome.quota) {
        reportAttempt(false, false);
        await handleQuota({ ...attemptCtx, model: outcome.model, output: outcome.output });
        return { quota: true };
      }
      if (!outcome.ok) {
        reportAttempt(false);
        await commitAttempt();
        await recordCloudAttempt({ ...attemptCtx, attempt }, outcome, outcome.failReason);
        lastCause = outcome.failReason;
        context = outcome.tail;
        continue;
      }
      const merged = await mergeSequence({ ...attemptCtx, attempt });
      if (merged.interrupted) return interrupted();
      if (merged.done) {
        reportAttempt(true);
        await commitAttempt();
        await recordCloudAttempt({ ...attemptCtx, attempt }, outcome, null);
        await recordEvent(root, 'merge', { feature: feature.slug, task: ref, commit: merged.commit, executor: 'cloud' });
        return { merged: true };
      }
      await commitAttempt();
      lastCause = merged.cause;
      if (merged.cause === 'merge_conflict') {
        reportAttempt(false);
        await recordCloudAttempt({ ...attemptCtx, attempt }, outcome, 'merge_conflict');
        await withLock(root, feature.slug, async () => {
          Object.assign(wt, await makeWorktree());
          await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));
        });
        context = 'Il merge del branch del task è entrato in conflitto con il branch della feature. Rivedi il file in conflitto.';
        continue;
      }
      reportAttempt(false);
      await recordCloudAttempt({ ...attemptCtx, attempt }, outcome, 'integration_gate');
      context = merged.tail;
      const updated = await withLock(root, feature.slug, () => git.mergeBranch(wt.dir, config, featureBranch, `merge ${featureBranch}`));
      if (updated.conflict) {
        await withLock(root, feature.slug, async () => {
          Object.assign(wt, await makeWorktree());
          await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));
        });
      }
    }
    await cloudExhausted({ ...attemptCtx, attempt: counted }, lastCause);
    summary.needsHuman = true;
    return { needsHuman: true };
  } catch (error) {
    try { await restore(from); await appendLog(path.join(dir, 'LOG.md'), ref, 'failed', error.message); } catch {}
    throw error;
  }
}

function stripScoperte(text) {
  const match = /^## Scoperte\s*$/m.exec(text);
  if (!match) return text;
  const rest = text.slice(match.index + match[0].length);
  const next = /^## /m.exec(rest);
  return text.slice(0, match.index) + (next ? rest.slice(next.index) : '');
}

// REQ-REV-023: per ogni task del lotto: id, titolo, file, test, contratto senza
// Scoperte, diff ed esito dei gate.
async function composeBatchPrompt(root, config, feature, batch, diffs) {
  const sections = [];
  for (const task of batch.tasks) {
    const dir = featureDir(root, feature.slug);
    const contract = stripScoperte(await fs.readFile(path.join(dir, 'tasks', task.file), 'utf8'));
    const gates = await lastGatesLog(path.join(dir, 'logs', padded(task.id)), config);
    sections.push([
      `## Riferimento: ${task.ref}`,
      '',
      `- Titolo: ${task.title}`,
      `- File: ${(task.files ?? []).join(', ')}`,
      `- Test: ${task.test_cmd ?? 'nessuno'}`,
      `- Tipo: ${task.kind ?? 'normal'}${task.origin !== undefined && task.origin !== null ? ` (origine: ${task.origin})` : ''}`,
      '',
      '### Contratto',
      '',
      contract.trimEnd(),
      '',
      '### Diff',
      '',
      '```diff',
      diffs.get(task.ref) || '(diff non disponibile)',
      '```',
      '',
      '### Esito dei gate',
      '',
      gates || '(non disponibile)',
    ].join('\n'));
  }
  // La prima riga dichiara la modalità, come fa già il contesto della distillazione.
  const context = ['## Modalità\n\nbatch', ...sections].join('\n\n');
  const composed = await composePrompt(root, 'reviewer',
    { FEATURE: feature.slug, TASKS: batch.tasks.map((task) => task.ref).join(', ') },
    { limits: config.limits, context });
  return composed.text;
}

// REQ-REV-026..029: applicazione del verdetto per task.
async function applyVerdict(root, config, feature, batch, verdict, diffs, summary) {
  const dir = featureDir(root, feature.slug);
  const logFile = path.join(dir, 'LOG.md');
  const byRef = new Map((verdict.tasks ?? []).map((item) => [item.ref, item]));
  const maxRounds = config.maxReviewRounds ?? 2;
  const learnings = async (entry, ref) => {
    for (const text of entry.learnings ?? []) {
      await appendJsonl(path.join(dir, 'learnings.jsonl'), { ref, text, source: 'review', ts: new Date().toISOString() });
    }
  };
  const minorList = (issues) => issues.map((issue) => `${issue.file ?? '-'}: ${issue.problem ?? ''}`).join('; ');

  for (const task of batch.tasks) {
    const entry = byRef.get(task.ref);
    if (!entry) {
      // REQ-REV-028
      await appendLog(logFile, task.ref, 'verdict_missing', 'Task assente nel verdetto: stato invariato');
      continue;
    }
    const file = path.join(dir, 'tasks', task.file);
    const issues = entry.issues ?? [];
    const blocking = issues.filter((issue) => issue.severity === 'blocking');
    const minor = issues.filter((issue) => issue.severity === 'minor');

    if (entry.verdict === 'approve' || !blocking.length) {
      // `changes` con soli problemi minori vale come approve.
      await withLock(root, 'state', async () => {
        await replaceField(file, 'status', 'approved');
        await replaceField(file, 'lease', null);
      });
      await recordEvent(root, 'review_verdict', {
        feature: feature.slug, task: task.ref, verdict: entry.verdict,
        blocking: blocking.length, minor: minor.length, round: task.review_rounds ?? 0, executed_by: 'cloud',
      });
      if (entry.verdict === 'changes') await appendLog(logFile, task.ref, 'review_minor', minorList(minor));
      await learnings(entry, task.ref);
      summary.approved += 1;
      // REQ-ALG-056
      if (task.kind === 'fix' && task.origin !== undefined && task.origin !== null) {
        await promoteOrigin(root, feature.slug, task.origin);
      }
      continue;
    }

    // REQ-ALG-055/057: il giro aumenta; a maxReviewRounds serve l'intervento umano.
    const round = (task.review_rounds ?? 0) + 1;
    await withLock(root, 'state', () => replaceField(file, 'review_rounds', round));
    await recordEvent(root, 'review_verdict', {
      feature: feature.slug, task: task.ref, verdict: 'changes',
      blocking: blocking.length, minor: minor.length, round, executed_by: 'cloud',
    });
    await learnings(entry, task.ref);
    if (minor.length) await appendLog(logFile, task.ref, 'review_minor', minorList(minor));
    if (round >= maxRounds) {
      await withLock(root, 'state', () => replaceField(file, 'needs_human', true));
      // REQ-ALG-058: l'elenco dei problemi bloccanti resta in LOG.md.
      const blockingList = blocking.map((issue) => `${issue.file ?? '-'}: ${issue.problem ?? ''}`).join('; ');
      await appendLog(logFile, task.ref, 'needs_human', `Problemi bloccanti al giro ${round} (servono fix manuali): ${blockingList}`);
      await notifyRun(root, config, 'needs_human', { ref: task.ref });
      summary.needsHuman = true;
      continue;
    }
    const created = await createFixTasks({
      root, config, feature, task, issues: blocking, otherIssues: minor,
      impacted: entry.impacted ?? [], diff: diffs.get(task.ref) ?? '', ref: task.ref,
    });
    await appendLog(logFile, task.ref, 'changes', `${blocking.length} problemi bloccanti: ${created.length} fix task creati`);
    // REQ-REV-034: l'utente deve vedere i fix task anche senza aprire LOG.md.
    if (created.length) {
      summary.fixes += created.length;
      await notifyRun(root, config, 'review_changes', {
        ref: `${task.ref} giro ${round}`,
        message: M.reviewChanges(task.ref, blocking.length, created.length),
        command: 'relay review',
      });
    }
  }

  // REQ-REV-029
  const fresh = (await readFeatures(root)).find((item) => item.slug === feature.slug);
  if (fresh?.tasks?.length && fresh.tasks.every((task) => task.status === 'approved')) {
    await notifyRun(root, config, 'feature_ready_to_close', { slug: feature.slug });
  }
}

// REQ-REV-024/025: un lotto, dal prompt del reviewer al verdetto.
async function reviewBatch(root, config, batch, diffs, summary, holder, reporter) {
  const feature = (await readFeatures(root)).find((item) => item.slug === batch.feature);
  if (!feature) return {};
  const dir = featureDir(root, feature.slug);
  const integrationDir = path.join(git.worktreeRoot(root, config), feature.slug, '_feature');
  const prompt = await composeBatchPrompt(root, config, feature, batch, diffs);
  await git.excludeTaskFolder(root, config);
  const promptFile = path.join(integrationDir, '.relay-task', 'review.md');
  await fs.mkdir(path.dirname(promptFile), { recursive: true });
  await writeAtomic(promptFile, prompt);
  const message = externalMessage('Leggi il file .relay-task/review.md ed esegui le istruzioni');
  const model = config.cloud?.models?.reviewer ?? config.cloud?.models?.developer ?? null;
  const timeoutMs = (config.cloud?.taskTimeoutSeconds ?? 1800) * 1000;
  const onChild = (child) => { holder.child = child; };
  const refs = batch.tasks.map((task) => task.ref);
  // REQ-REV-032: in modalità interactive il lotto in corso è evidente.
  if (interactiveEnabled()) console.log(M.reviewHeader(refs.join(', ')));
  // REQ-UX-050: la fase del lotto resta visibile su stderr.
  reporter?.start(M.phaseReviewBatch(refs.join(', ')));
  // REQ-UX-051: il lotto finisce con una riga permanente di esito.
  const endBatch = (ok) => {
    if (holder.interrupted) reporter?.finishAttempt({ ref: refs.join(', '), ok: false, note: M.attemptInterrupted });
    else reporter?.finishAttempt({ ref: refs.join(', '), ok });
  };
  const run = await runOpenCode({ config, cwd: integrationDir, model, message, timeoutMs, onChild });
  holder.child = null;
  // REQ-UX-051: l'esecuzione cloud è il primo passo del lotto.
  const quota = quotaHit(run.output, run.code, config);
  reporter?.step(M.stepCloud(Math.round(run.seconds)), !quota && !run.timedOut && run.code === 0);
  if (quota) { reporter?.finish(); return { quota: true }; }

  // REQ-REV-025: le modifiche del reviewer vengono annullate e registrate.
  const status = await git.git(integrationDir, ['status', '--porcelain'], { config, allowFail: true });
  if (status.stdout.trim()) {
    await git.git(integrationDir, ['checkout', '--', '.'], { config, allowFail: true });
    await git.git(integrationDir, ['clean', '-fd'], { config, allowFail: true });
    const touched = status.stdout.trim().split('\n').map((line) => line.trim()).filter(Boolean).join(', ');
    await appendLog(path.join(dir, 'LOG.md'), '-', 'reviewer_modified_files', touched);
  }

  // REQ-FMT-021: una sola richiesta di correzione, poi il verdetto conta.
  let parsed = parseVerdict(run.output);
  if (!parsed.ok) {
    const retry = await runOpenCode({
      config, cwd: integrationDir, model,
      message: externalMessage('Rispondi solo con JSON valido secondo lo schema'),
      timeoutMs, onChild,
    });
    holder.child = null;
    reporter?.step(M.stepCloud(Math.round(retry.seconds)), !retry.timedOut && retry.code === 0);
    parsed = parseVerdict(retry.output);
    if (!parsed.ok) {
      endBatch(false);
      await recordEvent(root, 'review_parse_error', { feature: feature.slug, task: null, batch: refs });
      await notifyRun(root, config, 'review_parse_error', { ref: refs.join(',') });
      summary.parseErrors += 1;
      return {};
    }
  }
  endBatch(true);
  await applyVerdict(root, config, feature, batch, parsed.verdict, diffs, summary);
  return {};
}

async function reviewPhase(root, config, opts, summary, holder, reporter) {
  const { batches, diffs } = await planBatches(root, config, opts);
  let queue = batches;
  if (opts.maxTasks !== undefined) {
    let budget = opts.maxTasks;
    queue = [];
    for (const batch of batches) {
      if (budget <= 0) break;
      const tasks = batch.tasks.slice(0, budget);
      budget -= tasks.length;
      queue.push({ ...batch, tasks });
    }
  }
  summary.batches = queue.length;
  for (const batch of queue) {
    if (holder.interrupted) break;
    const outcome = await reviewBatch(root, config, batch, diffs, summary, holder, reporter);
    if (outcome.quota) { summary.quota = true; break; }
    summary.reviewed += batch.tasks.length;
  }
}

// REQ-REV-033: l'ultimo file di log dei gate del task, se esiste.
async function lastGatesFile(logDir) {
  const names = await fs.readdir(logDir).catch(() => []);
  const logs = names.filter((name) => /^attempt-\d+\.gates\.log$/.test(name))
    .sort((left, right) => Number(/(\d+)/.exec(left)[1]) - Number(/(\d+)/.exec(right)[1]));
  return logs.length ? logs[logs.length - 1] : null;
}

// REQ-REV-033: motivo del blocco e file da consultare per ogni task con needs_human.
function interventionFallback(task) {
  if (task.status === 'escalate') return 'tentativi cloud finiti';
  if (task.status === 'paused') return 'quota finita: lavoro salvato in un commit WIP';
  if ((task.review_rounds ?? 0) > 0) return `problemi bloccanti in review al giro ${task.review_rounds}`;
  return 'intervento umano richiesto';
}

async function humanInterventions(root, features) {
  const rows = [];
  const relative = (file) => path.relative(root, file).split(path.sep).join('/');
  for (const feature of features) {
    for (const task of feature.tasks ?? []) {
      if (!task.needs_human) continue;
      const ref = refOf(feature.slug, task.id);
      const dir = featureDir(root, feature.slug);
      const entry = await lastLogEntry(path.join(dir, 'LOG.md'), ref,
        ['escalated', 'needs_human', 'quota_interruption', 'changes']);
      const gates = await lastGatesFile(path.join(dir, 'logs', padded(task.id)));
      rows.push({
        ref,
        reason: entry?.detail ?? interventionFallback(task),
        log: relative(path.join(dir, 'LOG.md')),
        gates: gates ? relative(path.join(dir, 'logs', padded(task.id), gates)) : null,
      });
    }
  }
  return rows;
}

// Sezione 10.12: passaggio cloud in due fasi, lavoro cloud e review.
export async function reviewCommand(root, config, opts = {}) {
  if (opts.help) { console.log(M.reviewUsage); return { reason: 'help' }; }
  const started = Date.now();
  await git.verifyRepository(root, config);
  // REQ-REV-002
  await verifyOpenCode(config);
  // REQ-ALG-084: --model finisce in runOpenCode, qui si verifica prima del lease.
  assertModelReference(opts.model ?? null);

  const summary = {
    cloud: 0, reviewed: 0, approved: 0, merged: 0, fixes: 0, attempts: 0, batches: 0,
    parseErrors: 0, needsHuman: false, quota: false, reason: null, seconds: 0,
  };

  // REQ-REV-031
  if (opts.dryRun) {
    const cloud = pickCloudTasks(await readFeatures(root), config, opts).map((task) => refOf(task.feature, task.id));
    const { batches } = await planBatches(root, config, opts);
    const value = {
      cloud,
      batches: batches.map((batch) => ({ feature: batch.feature, tasks: batch.tasks.map((task) => task.ref), tokens: batch.tokens })),
    };
    if (opts.json) console.log(JSON.stringify(value, null, 2));
    else console.log(M.reviewDryRun(value));
    summary.reason = 'dry_run';
    return summary;
  }

  // REQ-REV-002: lease scaduti e priorità sotto la norma.
  await withLock(root, 'state', async () => {
    for (const item of await recoverLeases(root, config, await readFeatures(root))) {
      await appendLog(path.join(featureDir(root, item.feature), 'LOG.md'), item.task, 'lease_expired',
        `Lease scaduto: task portato a ${item.status}`);
    }
  });
  if (config.lowPriority) {
    try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
  }

  // REQ-UX-050: avanzamento live su stderr, silenzioso con --json.
  const reporter = createReporter({ stream: process.stderr, noColor: !!opts.noColor, json: !!opts.json });
  const holder = { interrupted: false, child: null };
  const removeInterrupt = installInterrupt(holder, reporter);
  try {
    // Fase 1: lavoro cloud.
    if (opts.only !== 'review') {
      while (!holder.interrupted && !summary.quota) {
        const features = await readFeatures(root);
        const candidates = pickCloudTasks(features, config, opts);
        if (!candidates.length) break;
        if (opts.maxTasks !== undefined && summary.cloud >= opts.maxTasks) { summary.reason = 'max_tasks'; break; }
        const task = candidates[0];
        const feature = features.find((item) => item.slug === task.feature);
        const outcome = await executeCloudTask({ root, config, task, feature, state: holder, summary, opts, reporter });
        summary.cloud += 1;
        if (outcome.quota) { summary.quota = true; break; }
        if (outcome.interrupted) { summary.reason = 'interrupted'; break; }
      }
    }
    // Fase 2: review. Con la quota finita il comando si ferma (REQ-ALG-110.7).
    if (!summary.quota && !holder.interrupted && opts.only !== 'cloud') {
      await reviewPhase(root, config, opts, summary, holder, reporter);
    }
  } finally {
    // REQ-UX-053: timer fermato e riga chiusa prima del riepilogo.
    reporter.finish();
    removeInterrupt();
  }

  let exitCode = 0;
  if (holder.interrupted) { summary.reason = 'interrupted'; exitCode = 130; }
  // REQ-REV-030: il codice 4 prevale sul codice 3.
  else if (summary.needsHuman) exitCode = 4;
  else if (summary.quota) exitCode = 3;

  summary.seconds = Math.round((Date.now() - started) / 1000);
  // REQ-REV-033: la sezione "Intervento richiesto" viene prima del riepilogo.
  const interventions = await humanInterventions(root, await readFeatures(root));
  if (opts.json) {
    summary.interventions = interventions;
    console.log(JSON.stringify(summary, null, 2));
  } else {
    if (interventions.length) console.log([M.interventionHeader, ...interventions.map(M.interventionLine)].join('\n'));
    console.log(M.reviewSummary(summary));
  }
  await renderIndexes(root, await currentActions(root, config));
  if (exitCode) process.exitCode = exitCode;
  return summary;
}
