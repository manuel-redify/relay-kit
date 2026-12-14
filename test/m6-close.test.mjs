import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import YAML from 'yaml';
import { closeCommand } from '../src/cli/close.mjs';
import { closePrd } from '../src/close/prd.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { replaceField, parseFrontmatter } from '../src/core/frontmatter.mjs';
import { parseFinalVerdict, splitDiff, mergeVerdicts } from '../src/close/finalReview.mjs';
import { parseDistill, scoperteOf, collectLearnings } from '../src/close/distill.mjs';
import { renderDodReport } from '../src/close/report.mjs';
import { addedLines, searchCommand } from '../src/close/gate.mjs';
import { fixFiles } from '../src/close/fixes.mjs';

const exec = promisify(execFile);
const roots = [];

after(async () => {
  delete process.env.FAKE_OC;
  delete process.env.FAKE_OC_LOG;
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m6-${name}-`));
  roots.push(dir);
  return dir;
}

async function gitOut(cwd, args) {
  const { stdout } = await exec('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout;
}

async function write(root, rel, content) {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function capture() {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...args) => out.push(args.join(' '));
  console.error = (...args) => err.push(args.join(' '));
  return { out, err, restore() { console.log = log; console.error = error; } };
}

// OpenCode finto: `--version` e poi il verdetto finale o la distillazione in
// base al messaggio. FAKE_OC sceglie il comportamento.
const FAKE_OC = `import fs from 'node:fs';
const args = process.argv.slice(2);
if (args.indexOf('--version') >= 0) { console.log('opencode 0.0.0-fake'); process.exit(0); }
const message = args.length ? args[args.length - 1] : '';
const scenario = process.env.FAKE_OC || 'ok';
const isRetry = message.indexOf('Rispondi solo con JSON') >= 0;
const isDistill = message.indexOf('distill.md') >= 0 || (isRetry && message.indexOf('distillazione') >= 0);
const isReview = message.indexOf('review.md') >= 0 || (isRetry && message.indexOf('verdetto finale') >= 0);
const mode = isDistill ? 'distill' : isReview ? 'review' : 'other';
if (process.env.FAKE_OC_LOG) fs.appendFileSync(process.env.FAKE_OC_LOG, JSON.stringify({ mode: mode, scenario: scenario }) + '\\n');
const fence = String.fromCharCode(96).repeat(3);
function emit(value) {
  console.log(fence + 'json');
  console.log(JSON.stringify(value, null, 2));
  console.log(fence);
  process.exit(0);
}
if (mode === 'review') {
  if (scenario === 'quota') { console.log('429 Too Many Requests: quota exceeded for this model'); process.exit(1); }
  if (scenario === 'invalid' || (scenario === 'review-retry' && !isRetry)) {
    console.log('Mi dispiace, non posso produrre il JSON richiesto.');
    process.exit(0);
  }
  if (scenario === 'changes') {
    emit({ verdict: 'changes', issues: [{ file: 'src/app/page.tsx', problem: 'Mancano i controlli sul caso vuoto', fix: 'Aggiungi un controllo sul caso vuoto', severity: 'blocking' }], test_quality: [], learnings: [] });
  }
  emit({ verdict: 'approve', issues: [{ file: 'src/app/page.tsx', problem: 'Nome poco esplicito', severity: 'minor' }], test_quality: [{ file: 'src/app/page.tsx', comment: 'Copertura adeguata' }], learnings: ['Usare writeAtomic per le scritture su disco', 'Acquisire il lock prima delle operazioni git'] });
}
if (mode === 'distill') {
  if (scenario === 'distill-fail' || (scenario === 'distill-retry' && !isRetry)) {
    console.log('Risposta priva di JSON valido.');
    process.exit(0);
  }
  emit({ items: [
    { text: 'Usare writeAtomic per le scritture su disco', destination: 'knowledge' },
    { text: 'Acquisire il lock prima delle operazioni git', destination: 'agents' },
    { text: 'Scrivere i test su fixture temporanee', destination: 'knowledge' },
    { text: 'Preferire messaggi di commit in italiano', destination: 'agents' },
  ] });
}
console.log('Messaggio inatteso: ' + message);
process.exit(1);
`;

const GREEN = 'node -e "process.exit(0)"';
const RED = 'node -e "process.exit(1)"';

const PAGE_V1 = "export default function Page() {\n  return null;\n}\n";
const pageV2 = (debug) =>
  "export default function Page() {\n  return 'ok';\n" + (debug ? "  console.log('debug');\n" : '') + "}\n";

const acceptanceText = (ids) =>
  `// Criteri di accettazione\n${ids.map((id) => `${id}: verificato`).join('\n')}\n`;

function planText(feature) {
  return [
    '---',
    `feature: ${feature}`,
    'title: "Carrello"',
    'status: approved',
    'priority: normal',
    'acceptance:',
    '  - id: AC-1',
    '    text: La pagina si rende correttamente',
    '    verify: auto',
    '  - id: AC-2',
    '    text: I test di accettazione passano',
    '    verify: auto',
    '  - id: AC-3',
    "    text: Verifica manuale dell'interfaccia",
    '    verify: manual',
    '---',
    '',
    '## Obiettivo',
    '',
    'Completare il carrello per gli acquisti.',
    '',
  ].join('\n');
}

function taskText(feature, status) {
  return [
    '---',
    'id: 001',
    `feature: ${feature}`,
    'title: "Renderizzare la pagina"',
    `status: ${status}`,
    'executor: local',
    'test_cmd: node --version',
    'files: [src/app/page.tsx]',
    '---',
    '',
    '## Obiettivo',
    '',
    'Renderizzare la pagina principale.',
    '',
  ].join('\n');
}

async function project(name) {
  const root = await tempDir(name);
  const wtRoot = path.join(path.dirname(root), '.relay-worktrees', path.basename(root));
  roots.push(wtRoot);
  await gitOut(root, ['init', '-b', 'main']);
  await gitOut(root, ['config', 'user.name', 'test']);
  await gitOut(root, ['config', 'user.email', 'test@localhost']);
  await write(root, 'shared.txt', 'base\n');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) {
    await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  }
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'base']);
  return { root, wtRoot };
}

async function fakeOpencode(root) {
  await write(root, 'fake-opencode.mjs', FAKE_OC);
  const cmd = path.join(root, 'bin', 'opencode.cmd');
  await fs.mkdir(path.dirname(cmd), { recursive: true });
  await fs.writeFile(cmd, `@"${process.execPath}" "${path.join(root, 'fake-opencode.mjs')}" %*\r\n`, 'utf8');
  return cmd;
}

function fakeConfig(root, gate = GREEN) {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.env.allow = ['FAKE_OC', 'FAKE_OC_LOG'];
  config.baseBranch = 'main';
  config.cloud.opencodeCommand = path.join(root, 'bin', 'opencode.cmd');
  config.gates.test = gate;
  return config;
}

function ocEnv(root, scenario) {
  process.env.FAKE_OC = scenario;
  process.env.FAKE_OC_LOG = path.join(root, 'oc.log');
}

// Repository git con la feature `cart`: piano approvato, task 001 approvato,
// worktree di integrazione sul branch della feature e STATE.json in esecuzione.
async function closeFixture(name, opts = {}) {
  const {
    gate = GREEN, debug = false, acceptanceIds = ['AC-1', 'AC-2'],
    conflict = false, masterplan = false, scenario = 'ok', taskStatus = 'approved',
  } = opts;
  const { root, wtRoot } = await project(name);
  await write(root, 'src/app/page.tsx', PAGE_V1);
  await write(root, 'tests/acceptance.mjs', acceptanceText(acceptanceIds));
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'modulo']);
  const baseCommit = (await gitOut(root, ['rev-parse', 'HEAD'])).trim();

  const wt = path.join(wtRoot, 'cart', '_feature');
  await gitOut(root, ['worktree', 'add', '-b', 'feature/cart', wt]);
  await write(wt, 'src/app/page.tsx', pageV2(debug));
  if (conflict) await write(wt, 'shared.txt', 'feature\n');
  await gitOut(wt, ['add', '-A']);
  await gitOut(wt, ['commit', '-m', 'modulo feature']);

  if (conflict) await write(root, 'shared.txt', 'main\n');
  else await write(root, 'README.md', '# demo\n');
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'avanzamento main']);

  await write(root, '.relay/features/cart/PLAN.md', planText('cart'));
  await write(root, '.relay/features/cart/tasks/001-renderizza-pagina.md', taskText('cart', taskStatus));
  await write(root, '.relay/features/cart/STATE.json', `${JSON.stringify({
    baseBranch: 'main',
    baseCommit,
    featureBranch: 'feature/cart',
    startedAt: new Date().toISOString(),
    phase: 'executing',
    learningsApproved: false,
  }, null, 2)}\n`);
  if (masterplan) {
    await write(root, '.relay/masterplans/relay-demo.yaml',
      YAML.stringify({ prd: 'relay-demo', title: 'Demo relay', status: 'approved', features: [{ slug: 'cart' }] }));
    await write(root, '.relay/masterplans/relay-demo.md', '<!-- generato -->\n');
  }
  await fakeOpencode(root);
  const config = fakeConfig(root, gate);
  ocEnv(root, scenario);
  return { root, wt, wtRoot, config, baseCommit };
}

const DISTILL_ITEMS = [
  { text: 'Usare writeAtomic per le scritture su disco', destination: 'knowledge' },
  { text: 'Acquisire il lock prima delle operazioni git', destination: 'agents' },
  { text: 'Scrivere i test su fixture temporanee', destination: 'knowledge' },
  { text: 'Preferire messaggi di commit in italiano', destination: 'agents' },
];

// Fixture più leggera per la fase di approvazione: STATE già in closing.
async function closingFixture(name, opts = {}) {
  const { items = DISTILL_ITEMS, longAgents = false, phase = 'closing', scenario = 'ok' } = opts;
  const { root, wtRoot } = await project(name);
  await write(root, 'src/app/page.tsx', PAGE_V1);
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'modulo']);
  const wt = path.join(wtRoot, 'cart', '_feature');
  await gitOut(root, ['worktree', 'add', '-b', 'feature/cart', wt]);
  // Il branch della feature deve divergere dal ramo di base, altrimenti è già suo antenato.
  await write(wt, 'src/app/page.tsx', pageV2(false));
  await gitOut(wt, ['add', '-A']);
  await gitOut(wt, ['commit', '-m', 'modulo feature']);
  if (longAgents) await write(wt, 'AGENTS.md', `# Istruzioni\n\n${'riga di prova\n'.repeat(400)}`);

  await write(root, '.relay/features/cart/PLAN.md', planText('cart'));
  await write(root, '.relay/features/cart/tasks/001-renderizza-pagina.md', taskText('cart', 'approved'));
  await write(root, '.relay/features/cart/STATE.json', `${JSON.stringify({
    baseBranch: 'main',
    baseCommit: 'irrilevante',
    featureBranch: 'feature/cart',
    phase,
    learningsApproved: false,
  }, null, 2)}\n`);
  await write(root, '.relay/features/cart/distill.json', `${JSON.stringify({ items, warning: null }, null, 2)}\n`);
  const config = await fakeOpencode(root).then(() => fakeConfig(root));
  ocEnv(root, scenario);
  return { root, wt, config };
}

// Fixture senza git per close-prd: masterplan relay-demo con la feature cart.
async function prdFixture(name, { closed = true, folder = false } = {}) {
  const root = await tempDir(name);
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) {
    await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  }
  await write(root, '.relay/masterplans/relay-demo.yaml', YAML.stringify({
    prd: 'relay-demo',
    title: 'Demo relay',
    status: 'approved',
    features: [{ slug: 'cart', ...(closed ? { closed: true } : {}) }],
  }));
  await write(root, '.relay/masterplans/relay-demo.md', '<!-- generato -->\n');
  if (folder) await write(root, '.relay/features/cart/PLAN.md', planText('cart'));
  return root;
}

async function closeRun(root, config, slug, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const result = await closeCommand(root, config, slug, opts);
    return { result, out: box.out.join('\n'), err: box.err.join('\n'), exitCode: process.exitCode ?? 0 };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

async function prdRun(root, prd, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const result = await closePrd(root, {}, prd, opts);
    return { result, out: box.out.join('\n'), err: box.err.join('\n'), exitCode: process.exitCode ?? 0 };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

async function ocLog(root) {
  try {
    const text = await fs.readFile(path.join(root, 'oc.log'), 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function events(root) {
  try {
    const text = await fs.readFile(path.join(root, '.relay', 'stats', 'runs.jsonl'), 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function stateOf(root) {
  return JSON.parse(await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'STATE.json'), 'utf8'));
}

async function taskData(root, name) {
  return parseFrontmatter(await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'tasks', name), 'utf8')).data;
}

async function approveAllTasks(root) {
  const dir = path.join(root, '.relay', 'features', 'cart', 'tasks');
  for (const name of await fs.readdir(dir)) {
    if (name.endsWith('.md')) await replaceField(path.join(dir, name), 'status', 'approved');
  }
}

async function isAncestor(root, branch, base) {
  try {
    await exec('git', ['merge-base', '--is-ancestor', branch, base],
      { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return true;
  } catch {
    return false;
  }
}

test('REQ-CLS-040: schema del verdetto finale (B.3)', () => {
  assert.equal(parseFinalVerdict('{"verdict":"approve","issues":[]}').ok, true);
  const changes = parseFinalVerdict('{"verdict":"changes","issues":[{"severity":"blocking","problem":"x"}]}');
  assert.equal(changes.ok, true);
  assert.equal(changes.verdict.issues[0].severity, 'blocking');
  const full = parseFinalVerdict('{"verdict":"approve","issues":[],"test_quality":[{"file":"a"}],"learnings":["x"]}');
  assert.equal(full.ok, true);
  assert.deepEqual(full.verdict.learnings, ['x']);
  assert.equal(parseFinalVerdict('{"verdict":"changes","issues":[]}').ok, false, 'changes richiede problemi');
  assert.equal(parseFinalVerdict('{"verdict":"approve","issues":[{"severity":"alto"}]}').ok, false, 'severity non valida');
  assert.equal(parseFinalVerdict('{"verdict":"si","issues":[]}').ok, false, 'verdetto non valido');
  assert.equal(parseFinalVerdict('nessun json qui').ok, false);
  assert.equal(parseFinalVerdict('{"verdict":"approve"}').ok, false, 'issues obbligatorio');
});

test('REQ-CLS-041: splitDiff per cartella e mergeVerdicts', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts', 'index 1..2 100644', '--- a/src/a.ts', '+++ b/src/a.ts', '+const a = 1;',
    'diff --git a/src/b.ts b/src/b.ts', 'index 1..2 100644', '--- a/src/b.ts', '+++ b/src/b.ts', '+const b = 2;',
    'diff --git a/README.md b/README.md', 'index 1..2 100644', '--- a/README.md', '+++ b/README.md', '+testo',
  ].join('\n');
  const groups = splitDiff(diff, 100000);
  assert.equal(groups.length, 2, 'i file di src condividono la cartella');
  assert.deepEqual([...new Set(groups.map((group) => group.folder))], ['src', '(radice)']);
  assert.ok(groups.every((group) => group.diff.includes('diff --git')));
  assert.equal(splitDiff(diff, 5).length, 3, 'un gruppo per file con un limite minuscolo');
  const merged = mergeVerdicts([
    { verdict: 'approve', issues: [{ severity: 'minor', problem: 'a' }], learnings: ['l1'], test_quality: [] },
    { verdict: 'changes', issues: [{ severity: 'blocking', problem: 'b' }], learnings: ['l2'], test_quality: [] },
  ]);
  assert.equal(merged.verdict, 'changes', 'un problema bloccante rende changes');
  assert.equal(merged.issues.length, 2);
  assert.deepEqual(merged.learnings, ['l1', 'l2']);
});

test('REQ-CLS-050/051: schema B.4, sezioni Scoperte e raccolta dei learnings', async () => {
  const three = parseDistill('{"items":[{"text":"a","destination":"knowledge"},{"text":"b","destination":"agents"},{"text":"c","destination":"knowledge"}]}');
  assert.equal(three.ok, true);
  assert.equal(parseDistill('{"items":[]}').ok, true, 'lista vuota ammessa');
  assert.equal(parseDistill('{"items":[{"text":"a","destination":"knowledge"},{"text":"b","destination":"agents"}]}').ok, false, 'meno di 3 voci');
  assert.equal(parseDistill('{"items":[{"text":"a","destination":"altro"},{"text":"b","destination":"agents"},{"text":"c","destination":"knowledge"}]}').ok, false, 'destination non valida');
  assert.equal(parseDistill('{"items":[{"text":"a","destination":"knowledge"},{"text":"b","destination":"agents"},{"destination":"knowledge"}]}').ok, false, 'voce senza text');
  assert.equal(parseDistill('non json').ok, false);

  assert.deepEqual(scoperteOf('## Obiettivo\n\nx\n\n## Scoperte\n\n- nota uno\n- nota due\n\n## Altro\n'), ['nota uno', 'nota due']);
  assert.deepEqual(scoperteOf('senza sezioni'), []);

  const dir = await tempDir('learnings');
  await fs.mkdir(path.join(dir, 'tasks'), { recursive: true });
  await fs.writeFile(path.join(dir, 'learnings.jsonl'),
    `${JSON.stringify({ ref: 'cart/001', text: 'nota uno' })}\n${JSON.stringify({ ref: 'cart/002' })}\n`, 'utf8');
  await fs.writeFile(path.join(dir, 'tasks', '001-x.md'), '## Obiettivo\n\nx\n\n## Scoperte\n\n- scoperta locale\n\n## Altro\n', 'utf8');
  const collected = await collectLearnings(dir, ['nota uno', 'dal verdetto']);
  assert.deepEqual(collected, ['nota uno', 'scoperta locale', 'dal verdetto'], 'deduplica e ordine');
});

test('REQ-CLS-060: le otto sezioni del DOD-REPORT in ordine', () => {
  const report = renderDodReport({
    slug: 'cart',
    date: '2026-12-02',
    branch: 'feature/cart',
    commit: 'abc123',
    gate: [{ name: 'test', status: 'green', seconds: 1 }],
    criteria: [{ id: 'AC-1', text: 't', verify: 'auto', files: ['tests/a.mjs'], found: true, esito: 'verde' }],
    review: { verdict: 'approve', issues: [] },
    numbers: { tasks: 1, escalation: 0, fixes: 0, attempts: 0 },
    learnings: [{ text: 'x', destination: 'knowledge' }],
    diffStat: '1 file changed',
    warning: null,
  });
  const marks = [
    '# Report sulla definizione di completato: cart',
    '## Gate finali',
    '## Criteri di accettazione',
    '## Controlli manuali',
    '## Review finale',
    '## Numeri',
    '## Learnings proposti',
    '## Differenze',
  ];
  let at = -1;
  for (const mark of marks) {
    const next = report.indexOf(mark);
    assert.ok(next > at, `sezione mancante o fuori ordine: ${mark}`);
    at = next;
  }
  assert.ok(report.includes('| test | verde |'));
  assert.ok(report.includes('| AC-1 | t | auto | tests/a.mjs | verde |'));
});

test('REQ-CLS-020/021: righe aggiunte, comandi di ricerca e file dei fix task', () => {
  const diff = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n+const x = 1;\n-const y = 2;\n';
  assert.deepEqual(addedLines(diff), [{ file: 'src/a.ts', text: 'const x = 1;' }], 'solo le righe aggiunte');
  assert.ok(searchCommand('debug').includes('console.log('));
  assert.ok(searchCommand('secrets').includes('AKIA'));
  assert.deepEqual(fixFiles(['src/a.ts']), ['src/a.ts']);
  assert.deepEqual(fixFiles(['/etc/passwd', '../x.ts', 'ok.ts']), ['ok.ts'], 'percorsi assenti o fuori');
  assert.equal(fixFiles([], [['1.ts', '2.ts', '3.ts', '4.ts', '5.ts', '6.ts', '7.ts', '8.ts', '9.ts', '10.ts', '11.ts']]).length, 10, 'massimo 10 file');
  assert.deepEqual(fixFiles([null], [[], ['PLAN.md']]), ['PLAN.md'], 'ultimo ripiego');
});

test('REQ-CLS-010: close rifiuta una feature non pronta per la chiusura', async () => {
  const fx = await closeFixture('notready', { taskStatus: 'todo' });
  await assert.rejects(closeRun(fx.root, fx.config, 'cart'), /non è in fase pronta_per_chiusura/);
  assert.equal((await ocLog(fx.root)).length, 0, 'nessun modello prima dei controlli');
});

test('REQ-CLI-006: --dry-run della preparazione non tocca nulla', async () => {
  const fx = await closeFixture('dryprep');
  const run = await closeRun(fx.root, fx.config, 'cart', { dryRun: true });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.dryRun, true);
  assert.ok(run.result.actions.length >= 5);
  assert.match(run.out, /gate finali/);
  assert.equal((await stateOf(fx.root)).phase, 'executing', 'fase invariata');
  assert.equal(existsSync(path.join(fx.root, 'oc.log')), false, 'nessuna chiamata ai modelli');
});

test('REQ-CLS-032: il tracciamento dei criteri è statico, il test non viene eseguito', async () => {
  const fx = await closeFixture('cls032');
  // Il file dei criteri scriverrebbe un marcatore se venisse davvero eseguito.
  await write(fx.wt, 'tests/acceptance.mjs', [
    "import fs from 'node:fs';",
    "fs.writeFileSync('ac-ran.txt', 'eseguito');",
    '// AC-1 criterio di accettazione',
    '// AC-2 criterio di accettazione',
    '',
  ].join('\n'));
  await gitOut(fx.wt, ['add', '-A']);
  await gitOut(fx.wt, ['commit', '-m', 'criteri statici']);
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.missingCriteria, 0, 'REQ-CLS-032: criterio trovato per testo, senza eseguire il test');
  assert.ok(!existsSync(path.join(fx.wt, 'ac-ran.txt')), 'REQ-CLS-032: il test non è mai stato eseguito');
});

test('S-18 REQ-CLS-011 REQ-CLS-020 REQ-CLS-030 REQ-CLS-040 REQ-CLS-050 REQ-CLS-060 REQ-CLS-002 REQ-CLS-072 REQ-CLS-074 REQ-CLS-075 REQ-CLS-076 REQ-CLS-077 REQ-CLS-082 REQ-CLS-083: chiusura completa fino a --finish', async () => {
  const fx = await closeFixture('s18', { masterplan: true });
  // REQ-CLS-082: anche un worktree di task e il suo branch devono sparire.
  const taskWt = path.join(fx.wtRoot, 'cart', '001');
  await gitOut(fx.root, ['worktree', 'add', '-b', 'task/cart-001', taskWt]);

  // 1. Preparazione.
  const prep = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(prep.exitCode, 0);
  assert.equal(prep.result.phase, 'closing');
  assert.equal(prep.result.gateRed, 0);
  assert.equal(prep.result.missingCriteria, 0);
  assert.equal(prep.result.verdict, 'approve');
  assert.ok(prep.result.learnings >= 3, 'distillazione prodotta');
  assert.match(prep.out, /Chiusura preparata per cart/);
  assert.match(prep.err, /Report pronto/, 'notifica feature_closing_ready');
  assert.equal((await stateOf(fx.root)).phase, 'closing');

  const report = await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'DOD-REPORT.md'), 'utf8');
  const marks = ['# Report sulla definizione di completato: cart', '## Gate finali', '## Criteri di accettazione',
    '## Controlli manuali', '## Review finale', '## Numeri', '## Learnings proposti', '## Differenze'];
  let at = -1;
  for (const mark of marks) {
    const next = report.indexOf(mark);
    assert.ok(next > at, `sezione mancante o fuori ordine: ${mark}`);
    at = next;
  }
  assert.ok(report.includes('| test | verde |'), 'gate test verde');
  assert.ok(report.includes('| build | saltato |'), 'gate build saltato');
  assert.ok(report.includes('| AC-1 | La pagina si rende correttamente | auto | tests/acceptance.mjs | verde |'));
  assert.ok(report.includes('- [ ] AC-3:'), 'controllo manuale con casella');
  assert.ok(report.includes('Verdetto: approve. Problemi minori: 2.'), 'un problema minori per gruppo di diff');
  assert.ok(report.includes('Task: 1. Escalation: 0. Fix task: 0. Tentativi: 0.'));
  assert.ok(report.includes('1. [knowledge] Usare writeAtomic per le scritture su disco'));
  assert.ok(report.includes('src/app/page.tsx'), 'differenze con il diff --stat');
  const distill = JSON.parse(await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'distill.json'), 'utf8'));
  assert.equal(distill.items.length, 4);
  const log = await ocLog(fx.root);
  assert.equal(log.filter((row) => row.mode === 'review').length, 2, 'un gruppo per cartella di primo livello');
  assert.equal(log.filter((row) => row.mode === 'distill').length, 1);

  // 2. Idempotenza della preparazione.
  const again = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(again.exitCode, 0);
  assert.equal(again.result.idempotent, true);
  assert.match(again.out, /già alla fase closing/);
  assert.equal((await ocLog(fx.root)).length, log.length, 'nessuna chiamata aggiuntiva');

  // 3. Approvazione dei learnings.
  const approve = await closeRun(fx.root, fx.config, 'cart', { approve: true });
  assert.equal(approve.exitCode, 0);
  assert.equal(approve.result.phase, 'ready_to_merge');
  assert.equal(approve.result.applied, 4);
  assert.deepEqual(approve.result.commands, [
    'git checkout main',
    'git merge --no-ff feature/cart',
    'relay close cart --finish',
  ]);
  assert.match(approve.out, /git merge --no-ff feature\/cart/);

  const state = await stateOf(fx.root);
  assert.equal(state.phase, 'ready_to_merge');
  assert.equal(state.learningsApproved, true);
  const knowledge = await fs.readFile(path.join(fx.wt, 'docs', 'knowledge.md'), 'utf8');
  assert.match(knowledge, /^# Conoscenza del progetto/);
  assert.ok(knowledge.includes('- Usare writeAtomic per le scritture su disco (feature cart, '));
  assert.ok(knowledge.includes('- Scrivere i test su fixture temporanee (feature cart, '));
  const agents = await fs.readFile(path.join(fx.wt, 'AGENTS.md'), 'utf8');
  assert.ok(agents.includes('## Convenzioni apprese'));
  assert.ok(agents.includes('- Acquisire il lock prima delle operazioni git'));
  assert.ok(agents.includes('- Preferire messaggi di commit in italiano'));
  const subject = (await gitOut(fx.wt, ['log', '-1', '--format=%s'])).trim();
  assert.equal(subject, 'relay: learnings di cart', 'REQ-CLS-074');
  const summary = await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'MERGE-SUMMARY.md'), 'utf8');
  for (const mark of ['# Merge summary:', '## Obiettivo', '## Task', '- 001 Renderizzare la pagina (approved)',
    '## Criteri di accettazione', '- AC-1: La pagina si rende correttamente (verify: auto)',
    '## Numeri', 'Task: 1.', '## Messaggio di merge proposto', 'merge feature/cart: Carrello']) {
    assert.ok(summary.includes(mark), `MERGE-SUMMARY senza: ${mark}`);
  }
  assert.equal(await isAncestor(fx.root, 'feature/cart', 'main'), false, 'REQ-CLS-077: relay non esegue il merge');

  // 4. Merge eseguito dall'utente e fase finale.
  await gitOut(fx.root, ['merge', '--no-ff', 'feature/cart', '-m', 'merge feature/cart: Carrello']);
  const finish = await closeRun(fx.root, fx.config, 'cart', { finish: true });
  assert.equal(finish.exitCode, 0);
  assert.equal(finish.result.closed, true);
  assert.equal(finish.result.tasks, 1);
  assert.equal(finish.result.fixes, 0);
  assert.equal(existsSync(path.join(fx.root, '.relay', 'features', 'cart')), false, 'cartella feature rimossa');
  assert.equal(existsSync(path.join(fx.wtRoot, 'cart', '_feature')), false, 'worktree di integrazione rimosso');
  assert.equal(existsSync(taskWt), false, 'REQ-CLS-082: worktree del task rimosso');
  assert.ok(!(await gitOut(fx.root, ['branch', '--list', 'task/cart-001'])).includes('task/cart-001'),
    'REQ-CLS-082: branch task cancellati');
  assert.equal((await gitOut(fx.root, ['branch', '--list', 'feature/cart'])).trim(), '', 'branch della feature cancellato');
  const master = YAML.parse(await fs.readFile(path.join(fx.root, '.relay', 'masterplans', 'relay-demo.yaml'), 'utf8'));
  assert.equal(master.features[0].closed, true, 'closed: true nel masterplan');
  const index = await fs.readFile(path.join(fx.root, '.relay', 'MASTERPLAN.md'), 'utf8');
  assert.ok(index.includes('1/1 feature chiuse'));
  const closed = (await events(fx.root)).find((row) => row.event === 'feature_closed');
  assert.ok(closed, 'evento feature_closed registrato');
  assert.equal(closed.feature, 'cart');
  assert.equal(closed.tasks, 1);
  assert.equal(closed.fix_tasks, 0);
  assert.equal(closed.escalations, 0);
  assert.equal(existsSync(path.join(fx.root, '.relay', 'stats', 'runs.jsonl')), true, 'REQ-CLS-083: statistiche intatte');
});

test('REQ-CLS-011: conflitto con il ramo di base', async () => {
  const fx = await closeFixture('conflict', { conflict: true });
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 4);
  assert.equal(run.result.conflict, true);
  assert.match(run.out, /Conflitto con main/);
  const conflictEvent = (await events(fx.root)).find((row) => row.event === 'close_conflict');
  assert.ok(conflictEvent, 'evento close_conflict registrato');
  assert.equal(conflictEvent.feature, 'cart');
  await assert.rejects(exec('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'],
    { cwd: fx.wt, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }), 'merge abortito');
  assert.equal((await ocLog(fx.root)).length, 0, 'fermata prima della review');
});

test('S-19 REQ-CLS-012/021/031/042: gate rosso, criterio senza test e review con problemi', async () => {
  const fx = await closeFixture('s19', { gate: RED, debug: true, acceptanceIds: ['AC-2'] });

  // Giro 1: gate test rosso e no-debug rosso → due fix task.
  const r1 = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(r1.exitCode, 4);
  assert.equal(r1.result.stopped, true);
  assert.equal(r1.result.step, 'gate');
  assert.deepEqual(r1.result.fixes, [2, 3]);
  assert.match(r1.err, /Creati 2 fix task: la feature torna in esecuzione\. Esegui: relay run/);
  assert.match(await fs.readFile(path.join(fx.root, '.relay', 'ATTENZIONE.md'), 'utf8'), /Creati 2 fix task/);
  const fixTest = await taskData(fx.root, '002-fix-test.md');
  assert.equal(fixTest.source, 'gate');
  assert.equal(fixTest.executor, 'cloud');
  assert.equal(fixTest.priority, 'high');
  assert.equal(fixTest.test_cmd, RED, 'test_cmd è il comando del controllo');
  assert.ok(fixTest.files.includes('src/app/page.tsx') || fixTest.files.includes('README.md'));
  const fixDebug = await taskData(fx.root, '003-fix-no-debug.md');
  assert.equal(fixDebug.source, 'gate');
  assert.ok(fixDebug.test_cmd.includes('findstr') || fixDebug.test_cmd.includes('grep'), 'comando di ricerca');
  assert.deepEqual(fixDebug.files, ['src/app/page.tsx'], 'percorsi trovati nell\'uscita');
  assert.equal((await stateOf(fx.root)).phase, 'executing', 'feature tornata in esecuzione');
  assert.equal((await ocLog(fx.root)).length, 0, 'fermata prima della review');

  // Giro 2: gate verde, manca ancora il test per AC-1.
  fx.config.gates.test = GREEN;
  await write(fx.wt, 'src/app/page.tsx', pageV2(false));
  await gitOut(fx.wt, ['add', '-A']);
  await gitOut(fx.wt, ['commit', '-m', 'rimosso il debug']);
  await approveAllTasks(fx.root);
  const r2 = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(r2.exitCode, 4);
  assert.equal(r2.result.step, 'tracciabilità');
  assert.deepEqual(r2.result.fixes, [4]);
  const fixTrace = await taskData(fx.root, '004-fix-trace-AC-1.md');
  assert.equal(fixTrace.source, 'gate');
  assert.equal(fixTrace.executor, 'cloud');
  assert.deepEqual(fixTrace.covers, ['AC-1']);
  assert.equal(fixTrace.test_cmd, GREEN);
  assert.deepEqual(fixTrace.files, ['tests/acceptance.mjs']);
  const traceBody = (await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'tasks', '004-fix-trace-AC-1.md'), 'utf8'));
  assert.ok(traceBody.includes('AC-1'), 'il corpo chiede un test con AC-1 nel nome');

  // Giro 3: tracciabilità verde, la review finale segnala un problema bloccante.
  await fs.appendFile(path.join(fx.wt, 'tests', 'acceptance.mjs'), 'AC-1: verificato\n', 'utf8');
  await gitOut(fx.wt, ['add', '-A']);
  await gitOut(fx.wt, ['commit', '-m', 'test per AC-1']);
  await approveAllTasks(fx.root);
  process.env.FAKE_OC = 'changes';
  const r3 = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(r3.exitCode, 4);
  assert.equal(r3.result.step, 'review finale');
  assert.deepEqual(r3.result.fixes, [5, 6, 7], 'un problema bloccante per gruppo di diff');
  const fixReview = await taskData(fx.root, '005-fix-review.md');
  assert.equal(fixReview.source, 'final-review');
  assert.deepEqual(fixReview.files, ['src/app/page.tsx']);
  assert.equal(fixReview.test_cmd, GREEN);
  assert.equal((await ocLog(fx.root)).filter((row) => row.mode === 'review').length, 3, 'tre gruppi di diff');

  // Giro 4: tutto verde → preparazione completata.
  await approveAllTasks(fx.root);
  process.env.FAKE_OC = 'ok';
  const r4 = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(r4.exitCode, 0);
  assert.equal(r4.result.phase, 'closing');
  assert.equal(r4.result.gateRed, 0);
  assert.equal(r4.result.missingCriteria, 0);
  assert.equal(r4.result.verdict, 'approve');
  const report = await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'DOD-REPORT.md'), 'utf8');
  assert.ok(report.includes('| AC-1 | La pagina si rende correttamente | auto | tests/acceptance.mjs | verde |'));
  const log = await ocLog(fx.root);
  assert.equal(log.filter((row) => row.mode === 'review').length, 6, 'tre gruppi per giro di review');
  assert.equal(log.filter((row) => row.mode === 'distill').length, 1);
  const tasks = await fs.readdir(path.join(fx.root, '.relay', 'features', 'cart', 'tasks'));
  assert.deepEqual(tasks.filter((name) => name.includes('-fix-')).sort(),
    ['002-fix-test.md', '003-fix-no-debug.md', '004-fix-trace-AC-1.md',
      '005-fix-review.md', '006-fix-review.md', '007-fix-review.md']);
});

test('REQ-CLS-042: verdetto finale non valido due volte → problema bloccante sintetico', async () => {
  const fx = await closeFixture('invalid', { scenario: 'invalid' });
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 4);
  assert.equal(run.result.step, 'review finale');
  assert.equal(run.result.fixes.length, 2, 'un fix per gruppo di diff');
  const fix = await taskData(fx.root, '002-fix-review.md');
  assert.equal(fix.source, 'final-review');
  const body = await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'tasks', '002-fix-review.md'), 'utf8');
  assert.ok(body.includes('Verdetto finale non valido'));
  const reviews = (await ocLog(fx.root)).filter((row) => row.mode === 'review');
  assert.equal(reviews.length, 4, 'due tentativi per ciascuno dei due gruppi');
});

test('REQ-CLS-040: una sola ripetizione della review finale', async () => {
  const fx = await closeFixture('retry', { scenario: 'review-retry' });
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.phase, 'closing');
  const log = await ocLog(fx.root);
  assert.equal(log.filter((row) => row.mode === 'review').length, 4, 'primo tentativo fallito e ripetuto per ogni gruppo');
  assert.equal(log.filter((row) => row.mode === 'distill').length, 1);
});

test('REQ-CLS-052: distillazione non valida dopo due tentativi', async () => {
  const fx = await closeFixture('distillfail', { scenario: 'distill-fail' });
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 0, 'la distillazione non blocca la chiusura');
  assert.equal(run.result.phase, 'closing');
  assert.equal(run.result.learnings, 0);
  const distill = JSON.parse(await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'distill.json'), 'utf8'));
  assert.equal(distill.items.length, 0);
  assert.match(distill.warning, /lista vuota/);
  const report = await fs.readFile(path.join(fx.root, '.relay', 'features', 'cart', 'DOD-REPORT.md'), 'utf8');
  assert.ok(report.includes('> Avviso:'), 'avviso nel report');
  const distillRuns = (await ocLog(fx.root)).filter((row) => row.mode === 'distill');
  assert.equal(distillRuns.length, 2, 'tentativo e ripetizione');
});

test('REQ-CLI-009: quota cloud durante la chiusura → codice 3', async () => {
  const fx = await closeFixture('quota', { scenario: 'quota' });
  const run = await closeRun(fx.root, fx.config, 'cart');
  assert.equal(run.exitCode, 3);
  assert.equal(run.result.quota, true);
  assert.match(run.out, /Quota cloud finita durante la chiusura/);
  assert.equal((await stateOf(fx.root)).phase, 'executing', 'nessuno scrittura di stato');
});

test('REQ-CLS-070: --approve richiede phase uguale a closing', async () => {
  const fx = await closingFixture('badapprove', { phase: 'executing' });
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { approve: true }), /non è in fase closing/);
});

test('REQ-CLS-071: --learnings none non applica nulla e non esegue il merge', async () => {
  const fx = await closingFixture('lnone');
  const run = await closeRun(fx.root, fx.config, 'cart', { approve: true, learnings: 'none' });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.applied, 0);
  assert.equal(existsSync(path.join(fx.wt, 'docs', 'knowledge.md')), false);
  assert.equal(existsSync(path.join(fx.wt, 'AGENTS.md')), false);
  assert.equal(existsSync(path.join(fx.root, '.relay', 'features', 'cart', 'MERGE-SUMMARY.md')), true);
  assert.equal((await stateOf(fx.root)).phase, 'ready_to_merge');
  assert.equal(await isAncestor(fx.root, 'feature/cart', 'main'), false, 'REQ-CLS-077: nessun merge da relay');
});

test('REQ-CLS-071: --learnings 1,3 applica solo le voci scelte', async () => {
  const fx = await closingFixture('lselect');
  const run = await closeRun(fx.root, fx.config, 'cart', { approve: true, learnings: '1,3' });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.applied, 2);
  const knowledge = await fs.readFile(path.join(fx.wt, 'docs', 'knowledge.md'), 'utf8');
  assert.ok(knowledge.includes('- Usare writeAtomic per le scritture su disco (feature cart, '));
  assert.ok(knowledge.includes('- Scrivere i test su fixture temporanee (feature cart, '));
  assert.ok(!knowledge.includes('Acquisire il lock'), 'voce 2 esclusa');
  assert.ok(!knowledge.includes('Preferire messaggi'), 'voce 4 esclusa');
  assert.equal(existsSync(path.join(fx.wt, 'AGENTS.md')), false, 'nessuna voce agents scelta');
});

test('REQ-CLS-071: --learnings non valido → errore di uso', async () => {
  const fx = await closingFixture('lbad');
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { approve: true, learnings: '0' }),
    (error) => error.code === 'USAGE');
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { approve: true, learnings: 'x' }),
    (error) => error.code === 'USAGE');
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { approve: true, learnings: '2,9' }),
    (error) => error.code === 'USAGE');
  assert.equal((await stateOf(fx.root)).phase, 'closing', 'nessuna scrittura prima del controllo');
});

test('REQ-CLS-073: learnings agents oltre il limite finiscono in knowledge.md', async () => {
  const fx = await closingFixture('overflow', { longAgents: true });
  const run = await closeRun(fx.root, fx.config, 'cart', { approve: true });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.applied, 4);
  assert.ok(run.result.warning, 'avviso restituito');
  assert.match(run.err, /Avviso: AGENTS\.md oltre 1000 token/);
  const agents = await fs.readFile(path.join(fx.wt, 'AGENTS.md'), 'utf8');
  assert.ok(!agents.includes('## Convenzioni apprese'), 'sezione non scritta oltre il limite');
  const knowledge = await fs.readFile(path.join(fx.wt, 'docs', 'knowledge.md'), 'utf8');
  for (const item of DISTILL_ITEMS) {
    assert.ok(knowledge.includes(`- ${item.text} (feature cart, `), `voce spostata: ${item.text}`);
  }
});

test('REQ-CLI-006: --dry-run di --approve non scrive nulla', async () => {
  const fx = await closingFixture('dryapprove');
  const run = await closeRun(fx.root, fx.config, 'cart', { approve: true, dryRun: true });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.dryRun, true);
  assert.equal(run.result.selected.length, 4);
  assert.match(run.out, /1\. \[knowledge\] Usare writeAtomic/);
  assert.equal((await stateOf(fx.root)).phase, 'closing', 'fase invariata');
  assert.equal(existsSync(path.join(fx.wt, 'docs', 'knowledge.md')), false);
});

test('S-20 REQ-CLS-080/081: --finish rifiuta senza merge', async () => {
  const fx = await closingFixture('s20', { phase: 'ready_to_merge' });
  const run = await closeRun(fx.root, fx.config, 'cart', { finish: true });
  assert.equal(run.exitCode, 4);
  assert.equal(run.result.merged, false);
  assert.match(run.out, /Il merge non risulta eseguito/);
  assert.equal(existsSync(path.join(fx.root, '.relay', 'features', 'cart')), true, 'feature intatta');
  assert.equal((await stateOf(fx.root)).phase, 'ready_to_merge');
});

test('REQ-CLS-080: --finish richiede phase uguale a ready_to_merge', async () => {
  const fx = await closingFixture('badfinish', { phase: 'executing' });
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { finish: true }), /ready_to_merge/);
});

test('REQ-CLS-001: flag incompatibili e argomenti mancanti → errore di uso', async () => {
  const fx = await closingFixture('usage');
  await assert.rejects(closeRun(fx.root, fx.config, 'cart', { approve: true, finish: true }),
    (error) => error.code === 'USAGE');
  await assert.rejects(closeRun(fx.root, fx.config, undefined), (error) => error.code === 'USAGE');
  await assert.rejects(closeRun(fx.root, fx.config, 'inesistente'), /Feature non trovata: inesistente/);
});

test('S-21 REQ-CPR-001/002: close-prd cancella il PRD pronto', async () => {
  const root = await prdFixture('s21');
  const run = await prdRun(root, 'relay-demo');
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.closed, 1);
  assert.match(run.out, /PRD chiuso: relay-demo \(1 feature chiuse\)/);
  assert.equal(existsSync(path.join(root, '.relay', 'masterplans', 'relay-demo.yaml')), false);
  assert.equal(existsSync(path.join(root, '.relay', 'masterplans', 'relay-demo.md')), false);
  const index = await fs.readFile(path.join(root, '.relay', 'MASTERPLAN.md'), 'utf8');
  assert.ok(index.includes('# MASTERPLAN.md'));
  assert.ok(index.includes('- Nessuna azione richiesta'));
  const closed = (await events(root)).find((row) => row.event === 'prd_closed');
  assert.ok(closed, 'evento prd_closed registrato');
  assert.equal(closed.prd, 'relay-demo');
  assert.equal(closed.features, 1);
});

test('REQ-CPR-001: close-prd rifiuta un PRD non pronto', async () => {
  const open = await prdFixture('s21open', { closed: false });
  await assert.rejects(prdRun(open, 'relay-demo'), /Feature aperte: cart/);
  const folder = await prdFixture('s21folder', { closed: true, folder: true });
  await assert.rejects(prdRun(folder, 'relay-demo'), /Cartelle presenti: cart/);
  await assert.rejects(prdRun(folder, undefined), (error) => error.code === 'USAGE');
  await assert.rejects(prdRun(folder, 'altro'), /Masterplan non trovato: altro/);
});

test('REQ-CPR-003: close-prd --dry-run stampa le cancellazioni', async () => {
  const root = await prdFixture('s21dry');
  const run = await prdRun(root, 'relay-demo', { dryRun: true });
  assert.equal(run.exitCode, 0);
  assert.equal(run.result.dryRun, true);
  assert.equal(run.result.closed, 1);
  assert.match(run.out, /Cancellerei:/);
  assert.match(run.out, /masterplans.relay-demo\.yaml/, 'percorso del yaml da cancellare');
  assert.equal(existsSync(path.join(root, '.relay', 'masterplans', 'relay-demo.yaml')), true, 'file ancora presenti');
  assert.equal(existsSync(path.join(root, '.relay', 'masterplans', 'relay-demo.md')), true);
  assert.equal((await events(root)).some((row) => row.event === 'prd_closed'), false, 'nessun evento');
});
