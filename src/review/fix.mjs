import fs from 'node:fs/promises';
import path from 'node:path';
import { featureDir, relayDir } from '../core/paths.mjs';
import { readFeatures } from '../core/features.mjs';
import { replaceField } from '../core/frontmatter.mjs';
import { withLock } from '../core/lock.mjs';
import { appendLog } from '../core/log.mjs';
import { recordEvent } from '../core/events.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { runGate } from '../integrations/gates.mjs';
import * as git from '../integrations/git.mjs';
import { impact } from '../map/impact.mjs';

const normalize = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');
const padded = (id) => String(id).padStart(3, '0');
const refOf = (feature, id) => `${feature}/${padded(id)}`;

// Glob minimi: `**/` davanti a zero o più cartelle, `**` ovunque, `*` dentro una riga.
function expandBraces(pattern) {
  const match = /\{([^{}]*)\}/.exec(pattern);
  if (!match) return [pattern];
  const before = pattern.slice(0, match.index);
  const after = pattern.slice(match.index + match[0].length);
  return match[1].split(',').flatMap((part) => expandBraces(before + part + after));
}

function globSource(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') { source += '(?:.*/)?'; i += 2; }
        else { source += '.*'; i += 1; }
      } else source += '[^/]*';
      continue;
    }
    if (char === '?') { source += '[^/]'; continue; }
    source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return source;
}

export function globToRegExp(pattern) {
  return new RegExp(`^(?:${expandBraces(String(pattern)).map(globSource).join('|')})$`);
}

export function isTestFile(file, config) {
  for (const glob of config.definitionOfDone?.testGlobs ?? []) {
    try { if (globToRegExp(glob).test(file)) return true; } catch { /* glob non valido: lo salto */ }
  }
  return /(^|\/)(tests?|__tests__)\//.test(file) || /\.(test|spec)\.[^.]+$/.test(file);
}

function cloudOnlyMatch(files, config) {
  return files.some((file) => (config.cloudOnlyPatterns ?? []).some((glob) => {
    try { return globToRegExp(glob).test(file); } catch { return false; }
  }));
}

// REQ-ALG-052: locale se pochi file, rischio normale e nessun file cloud-only.
export function fixExecutor(files, risk, config) {
  const local = files.length <= (config.limits?.maxFilesLocalTask ?? 3)
    && (risk ?? 'normal') === 'normal'
    && !cloudOnlyMatch(files, config);
  return local ? 'local' : 'cloud';
}

// Le righe di diff di un solo file dal diff completo del task (REQ-ALG-053).
export function fileDiff(diffText, file) {
  const lines = String(diffText ?? '').split('\n');
  const start = lines.findIndex((line) => line.startsWith('diff --git') && line.includes(`b/${file}`));
  if (start < 0) return '';
  const section = [];
  for (let i = start; i < lines.length; i += 1) {
    if (i > start && lines[i].startsWith('diff --git')) break;
    section.push(lines[i]);
  }
  const body = [];
  let inHunk = false;
  for (const line of section) {
    if (line.startsWith('@@')) inHunk = true;
    if (!inHunk || line.startsWith('+++') || line.startsWith('---')) continue;
    body.push(line);
  }
  return body.join('\n');
}

function fixBody({ problem, diffLines, testCmd, otherFiles, others }) {
  const parts = [
    '## Obiettivo',
    '',
    String(problem.fix ?? 'Risolvi il problema segnalato dalla review.'),
    '',
    '## Contesto',
    '',
    `${problem.file ?? '(file non indicato)'}: ${problem.problem ?? ''}`.trim(),
    '',
    '```diff',
    diffLines || '(diff non disponibile)',
    '```',
    '',
    '## Accettazione',
    '',
    testCmd ? `\`${testCmd}\` verde e il problema è risolto.` : 'Il problema è risolto.',
    '',
    '## Fuori scope',
    '',
    ...(otherFiles.length ? otherFiles.map((file) => `- ${file}`) : ['- nessun altro file']),
  ];
  if (others.length) {
    parts.push('', '## Altri problemi', '');
    for (const issue of others) parts.push(`- [${issue.severity ?? 'minor'}] ${issue.file ?? '-'}: ${issue.problem ?? ''}`);
  }
  return `${parts.join('\n')}\n`;
}

// REQ-ALG-050..054: un fix task per problema bloccante, entro il massimo configurato.
// Gli altri problemi finiscono come elenco nell'ultimo fix task.
export async function createFixTasks({ root, config, feature, task, issues, otherIssues, impacted, diff, ref }) {
  const dir = featureDir(root, feature.slug);
  const names = await fs.readdir(path.join(dir, 'tasks')).catch(() => []);
  let maxId = 0;
  for (const name of names) {
    const id = Number.parseInt(name, 10);
    if (Number.isFinite(id)) maxId = Math.max(maxId, id);
  }
  const cap = config.review?.maxFixTasksPerTask ?? 3;
  const chosen = issues.slice(0, cap);
  const rest = [...issues.slice(cap), ...(otherIssues ?? [])];
  const testFile = (task.files ?? []).map(normalize).find((file) => isTestFile(file, config)) ?? null;
  const created = [];
  for (let i = 0; i < chosen.length; i += 1) {
    const problem = chosen[i];
    const id = maxId + i + 1;
    const files = [...new Set([problem.file, testFile].filter(Boolean).map(normalize))];
    const executor = fixExecutor(files, task.risk, config);
    const isLast = i === chosen.length - 1;
    const title = `Fix per ${ref}: ${problem.fix ?? 'problema di review'}`.slice(0, 120);
    const frontmatter = [
      '---',
      `id: ${id}`,
      `feature: ${feature.slug}`,
      `title: ${JSON.stringify(title)}`,
      'status: todo',
      `executor: ${executor}`,
      'kind: fix',
      'priority: high',
      'source: review',
      `origin: ${JSON.stringify(String(task.id))}`,
      `files: [${files.map((file) => JSON.stringify(file)).join(', ')}]`,
      ...(task.test_cmd ? [`test_cmd: ${task.test_cmd}`] : []),
      ...(Array.isArray(task.covers) && task.covers.length ? [`covers: [${task.covers.map(String).join(', ')}]`] : []),
      ...(impacted?.length ? [`impacted: [${impacted.map((id2) => JSON.stringify(String(id2))).join(', ')}]`] : []),
      'attempts: 0',
      'quota_interruptions: 0',
      'review_rounds: 0',
      'needs_human: false',
      '---',
    ];
    const body = fixBody({
      problem,
      diffLines: fileDiff(diff, problem.file),
      testCmd: task.test_cmd,
      otherFiles: (task.files ?? []).map(normalize).filter((file) => !files.includes(file)),
      others: isLast ? rest : [],
    });
    const file = `${padded(id)}-fix-${padded(task.id)}.md`;
    await writeAtomic(path.join(dir, 'tasks', file), `${frontmatter.join('\n')}\n\n${body}`);
    created.push({ id, file });
  }
  return created;
}

// REQ-ALG-040..043: dopo il merge di un fix task i task impattati passano a
// needs_update con restore_status, poi il loro test decide il ripristino.
export async function applyFixImpact(root, config, featureSlug, fixTask) {
  const feature = (await readFeatures(root)).find((item) => item.slug === featureSlug);
  if (!feature) return [];
  const dir = featureDir(root, featureSlug);
  const logFile = path.join(dir, 'LOG.md');
  const fixRef = refOf(featureSlug, fixTask.id);
  const fixFiles = new Set((fixTask.files ?? []).map(normalize));
  const verdictImpacted = (fixTask.impacted ?? []).map(String);

  // REQ-ALG-040.3: i file che importano i file del fix, entro 2 passaggi (mappa del codice).
  let mapImpacted = new Set();
  try {
    const graph = JSON.parse(await fs.readFile(path.join(relayDir(root), 'codemap', 'graph.json'), 'utf8')).files ?? {};
    mapImpacted = new Set(impact({ graph }, [...fixFiles], { depth: 2 }).map((row) => normalize(row.path)));
  } catch { /* mappa assente: contano solo id condivisi e file */ }

  const integrationDir = path.join(git.worktreeRoot(root, config), featureSlug, '_feature');
  const changed = [];
  for (const task of feature.tasks ?? []) {
    if (task.kind === 'fix') continue;
    if (String(task.id) === String(fixTask.origin)) continue;
    if (!['merged', 'approved'].includes(task.status)) continue;
    const files = (task.files ?? []).map(normalize);
    const hit = verdictImpacted.includes(String(task.id))
      || files.some((file) => fixFiles.has(file))
      || files.some((file) => mapImpacted.has(file));
    if (!hit) continue;

    const ref = refOf(featureSlug, task.id);
    const file = path.join(dir, 'tasks', task.file);
    const restore = task.status;
    await withLock(root, 'state', async () => {
      await replaceField(file, 'restore_status', restore);
      await replaceField(file, 'status', 'needs_update');
    });
    await recordEvent(root, 'needs_update', { feature: featureSlug, task: ref, cause: fixRef });
    await appendLog(logFile, ref, 'needs_update', `Impattato dal fix ${fixRef}`);

    let green = !task.test_cmd;
    if (task.test_cmd) {
      const gate = await runGate('test', task.test_cmd, {
        config,
        cwd: integrationDir,
        timeoutMs: (config.gates?.timeoutSeconds?.test ?? 600) * 1000,
      });
      green = gate.ok;
      if (!green) {
        await appendLog(logFile, ref, 'impact_test_failed', gate.output.slice(-(config.limits?.gateOutputMaxChars ?? 3000)));
      }
    }
    if (green) {
      await withLock(root, 'state', async () => {
        await replaceField(file, 'status', restore);
        await replaceField(file, 'restore_status', null);
      });
      await appendLog(logFile, ref, 'restored', `Test verde: stato ripristinato a ${restore}`);
    }
    changed.push({ ref, status: green ? restore : 'needs_update' });
  }
  return changed;
}

// REQ-ALG-056: quando tutti i fix task di un task sono approved il task originale diventa approved.
export async function promoteOrigin(root, featureSlug, originId) {
  const feature = (await readFeatures(root)).find((item) => item.slug === featureSlug);
  if (!feature) return false;
  const origin = (feature.tasks ?? []).find((task) => String(task.id) === String(originId));
  if (!origin || origin.status !== 'merged') return false;
  const fixes = (feature.tasks ?? []).filter((task) => task.kind === 'fix' && String(task.origin) === String(originId));
  if (!fixes.length || !fixes.every((task) => task.status === 'approved')) return false;
  const file = path.join(featureDir(root, featureSlug), 'tasks', origin.file);
  await withLock(root, 'state', async () => {
    await replaceField(file, 'status', 'approved');
    await replaceField(file, 'needs_human', false);
  });
  await appendLog(path.join(featureDir(root, featureSlug), 'LOG.md'), refOf(featureSlug, origin.id), 'approved', 'Tutti i fix task approvati');
  return true;
}
