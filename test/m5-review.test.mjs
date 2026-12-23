import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { reviewCommand } from '../src/cli/review.mjs';
import { runCommand } from '../src/runner/run.mjs';
import { main } from '../src/cli/router.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { replaceField, parseFrontmatter } from '../src/core/frontmatter.mjs';
import { extractJson, parseVerdict } from '../src/review/verdict.mjs';
import { quotaHit, modelPool, assertModelReference, assertConfigModels, verifyOpenCode, runOpenCode } from '../src/integrations/opencode.mjs';
import { buildBatches } from '../src/review/batch.mjs';
import { globToRegExp, fixExecutor, fileDiff, isTestFile } from '../src/review/fix.mjs';

const exec = promisify(execFile);
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m5-${name}-`));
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

const CHECK = "import fs from 'node:fs';\nprocess.exit(fs.existsSync('ok.txt') ? 0 : 1);\n";
const IGATE = "import fs from 'node:fs';\nprocess.exit(fs.existsSync('broken.txt') ? 1 : 0);\n";
const FAIL = 'process.exit(1);\n';

// OpenCode finto: `--version`, poi developer (lavoro) o reviewer (verdetto) in
// base al messaggio. FAKE_OC sceglie il comportamento.
const FAKE_OC = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args.indexOf('--version') >= 0) { console.log('opencode 0.0.0-fake'); process.exit(0); }
const message = args.length ? args[args.length - 1] : '';
const cwd = process.cwd();
const scenario = process.env.FAKE_OC || 'ok';
const isRetry = message.indexOf('Rispondi solo con JSON') >= 0;
const isReviewer = message.indexOf('review.md') >= 0 || isRetry;
const modelIndex = args.indexOf('-m');
const record = { scenario: scenario, mode: isReviewer ? 'reviewer' : 'developer', cwd: cwd, model: modelIndex >= 0 ? args[modelIndex + 1] : null, message: message };
if (!isReviewer) {
  let prompt = '';
  try { prompt = fs.readFileSync(path.join(cwd, '.relay-task', 'prompt.md'), 'utf8'); } catch {}
  record.hasResume = prompt.indexOf('# Ripresa') >= 0;
  record.hasPreFix = prompt.indexOf('PRE-FIX') >= 0;
}
if (process.env.FAKE_OC_LOG) fs.appendFileSync(process.env.FAKE_OC_LOG, JSON.stringify(record) + '\\n');
if (!isReviewer) {
  if (scenario === 'quota') {
    fs.writeFileSync(path.join(cwd, 'partial.txt'), 'lavoro parziale\\n');
    console.log('429 Too Many Requests: quota exceeded for this model');
    process.exit(1);
  }
  if (scenario === 'quota-then-ok' && record.model === 'fake/model-a') {
    fs.writeFileSync(path.join(cwd, 'partial.txt'), 'lavoro parziale\\n');
    console.log('429 Too Many Requests: quota exceeded for this model');
    process.exit(1);
  }
  if (scenario === 'slow-oc') {
    await new Promise((resolve) => setTimeout(resolve, 30000));
    fs.writeFileSync(path.join(cwd, 'ok.txt'), 'fatto');
    console.log('lavoro completato');
    process.exit(0);
  }
  if (scenario === 'fail') {
    console.log('errore simulato del programma cloud');
    process.exit(1);
  }
  fs.writeFileSync(path.join(cwd, 'ok.txt'), 'fatto');
  console.log('lavoro completato');
  process.exit(0);
}
if (scenario === 'invalid') {
  console.log('Mi dispiace, non posso produrre il JSON richiesto.');
  process.exit(0);
}
if (scenario === 'modify') {
  fs.writeFileSync(path.join(cwd, 'reviewer-scratch.txt'), 'modifica del reviewer');
}
let prompt = '';
try { prompt = fs.readFileSync(path.join(cwd, '.relay-task', 'review.md'), 'utf8'); } catch {}
const refs = [];
const pattern = /^## Riferimento: (.+)$/gm;
let match;
while ((match = pattern.exec(prompt)) !== null) refs.push(match[1].trim());
const kind = scenario.split(':')[0];
const colon = scenario.indexOf(':');
const only = colon >= 0 ? scenario.slice(colon + 1) : null;
const tasks = refs.map(function (ref) {
  const target = !only || only === ref;
  if (kind === 'omit' && target) return null;
  if (kind === 'changes' && target) {
    return { ref: ref, verdict: 'changes', impacted: [2], learnings: ['nota di review'], issues: [
      { severity: 'blocking', file: 'ok.txt', problem: 'Mancano i controlli sul caso vuoto', fix: 'Aggiungi un controllo sul caso vuoto' },
      { severity: 'blocking', file: 'ok.txt', problem: 'Il messaggio di errore non e dettagliato', fix: 'Migliora il messaggio di errore' },
      { severity: 'minor', file: 'ok.txt', problem: 'Nome poco esplicito', fix: 'Rinomina la variabile' }
    ] };
  }
  if (kind === 'minor') {
    return { ref: ref, verdict: 'changes', learnings: [], issues: [
      { severity: 'minor', file: 'ok.txt', problem: 'Nome poco esplicito', fix: 'Rinomina la variabile' }
    ] };
  }
  return { ref: ref, verdict: 'approve', issues: [], learnings: ['approvato senza riserve'] };
}).filter(function (item) { return item !== null; });
const fence = String.fromCharCode(96).repeat(3);
console.log(fence + 'json');
console.log(JSON.stringify({ tasks: tasks }, null, 2));
console.log(fence);
process.exit(0);
`;

const FAKE_PI = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const index = args.indexOf('--append-system-prompt');
const promptFile = index >= 0 ? args[index + 1] : null;
const prompt = promptFile ? fs.readFileSync(promptFile, 'utf8') : '';
if (prompt.includes('{{')) { console.error('segnaposto non sostituito'); process.exit(3); }
const cwd = process.cwd();
const scenario = process.env.FAKE_SCENARIO || 'ok';
if (scenario === 'ok') fs.writeFileSync(path.join(cwd, 'ok.txt'), 'fatto');
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', usage: { input: 11, output: 6, cacheRead: 2 } } }));
console.log(JSON.stringify({ type: 'turn_end' }));
process.exit(0);
`;

async function project(name) {
  const root = await tempDir(name);
  const wtRoot = path.join(path.dirname(root), '.relay-worktrees', path.basename(root));
  roots.push(wtRoot);
  await gitOut(root, ['init', '-b', 'main']);
  await gitOut(root, ['config', 'user.name', 'test']);
  await gitOut(root, ['config', 'user.email', 'test@localhost']);
  await write(root, 'check.mjs', CHECK);
  await write(root, 'igate.mjs', IGATE);
  await write(root, 'fail.mjs', FAIL);
  await write(root, 'shared.txt', 'base\n');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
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

async function fakePi(root) {
  await write(root, 'fake-pi.mjs', FAKE_PI);
  const cmd = path.join(root, 'bin', 'pi.cmd');
  await fs.mkdir(path.dirname(cmd), { recursive: true });
  await fs.writeFile(cmd, `@"${process.execPath}" "${path.join(root, 'fake-pi.mjs')}" %*\r\n`, 'utf8');
  return cmd;
}

function fakeConfig(root) {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.env.allow = ['FAKE_OC', 'FAKE_OC_LOG', 'FAKE_SCENARIO'];
  config.local.piCommand = path.join(root, 'bin', 'pi.cmd');
  config.local.modelId = 'fake-model';
  config.gates.test = 'node igate.mjs';
  config.cloud.opencodeCommand = path.join(root, 'bin', 'opencode.cmd');
  return config;
}

function ocEnv(root, scenario) {
  process.env.FAKE_OC = scenario;
  process.env.FAKE_OC_LOG = path.join(root, 'oc.log');
}

function clearOc() {
  delete process.env.FAKE_OC;
  delete process.env.FAKE_OC_LOG;
  delete process.env.FAKE_SCENARIO;
}

function startFakeServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/v1/health') { res.writeHead(200); res.end('{}'); return; }
    if (req.url === '/models' || req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'fake-model' }] })); return; }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}/v1`, close: () => new Promise((done) => server.close(done)) });
    });
  });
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

async function jsonReview(root, config, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const summary = await reviewCommand(root, config, { json: true, ...opts });
    return { result: JSON.parse(box.out.join('\n')), summary, out: box.out.join('\n'), err: box.err.join('\n'), exitCode: process.exitCode };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

async function jsonRun(root, config, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const summary = await runCommand(root, config, { json: true, ...opts });
    return { result: JSON.parse(box.out.join('\n')), summary, exitCode: process.exitCode };
  } finally {
    box.restore();
    process.exitCode = previousExit;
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

async function ocLog(root) {
  try {
    const text = await fs.readFile(path.join(root, 'oc.log'), 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function readTask(root, slug, name) {
  return parseFrontmatter(await fs.readFile(path.join(root, '.relay', 'features', slug, 'tasks', name), 'utf8')).data;
}

function planText(slug) {
  return [
    '---',
    `feature: ${slug}`,
    'title: "Carrello"',
    'status: approved',
    'priority: normal',
    'acceptance:',
    '  - id: AC-1',
    '    text: Criterio',
    '    verify: auto',
    '---',
    '',
    '## Obiettivo',
    '',
    'Completare il piano.',
    '',
  ].join('\n');
}

function taskText(slug, t) {
  const lines = ['---', `id: ${t.id}`, `feature: ${slug}`, `title: "${t.title}"`, `status: ${t.status ?? 'todo'}`, `executor: ${t.executor ?? 'local'}`, `test_cmd: ${t.test_cmd ?? 'node check.mjs'}`];
  if (t.files) lines.push(`files: [${t.files.join(', ')}]`);
  if (t.kind) lines.push(`kind: ${t.kind}`);
  lines.push('---', '', '## Obiettivo', '', `${t.title}.`, '');
  if (t.scoperte) lines.push('## Scoperte', '', 'Nota trovata durante lo sviluppo.', '');
  return lines.join('\n');
}

async function feature(root, slug, tasks) {
  await write(root, `.relay/features/${slug}/PLAN.md`, planText(slug));
  for (const t of tasks) await write(root, `.relay/features/${slug}/tasks/${t.file}`, taskText(slug, t));
}

test('REQ-FMT-020/021: estrazione e validazione del verdetto', () => {
  const fenced = 'Ecco la risposta:\n```json\n{"tasks":[{"ref":"cart/001","verdict":"approve","issues":[]}]}\n```\nfine';
  assert.equal(extractJson(fenced), '{"tasks":[{"ref":"cart/001","verdict":"approve","issues":[]}]}');
  assert.equal(extractJson('prefix {"tasks": []} suffix'), '{"tasks": []}');
  assert.equal(extractJson('nessun json qui'), null);
  const tricky = 'x {"tasks":[{"ref":"a{b}","verdict":"approve","issues":[]}]} y';
  assert.equal(extractJson(tricky), '{"tasks":[{"ref":"a{b}","verdict":"approve","issues":[]}]}', 'parentesi dentro le stringhe');
  assert.equal(parseVerdict(fenced).ok, true);
  assert.equal(parseVerdict('{"tasks":[{"ref":"cart/001","verdict":"changes","issues":[]}]}').ok, false, 'changes senza problemi');
  assert.equal(parseVerdict('{"tasks":[{"ref":"cart/001","verdict":"si","issues":[]}]}').ok, false, 'verdetto non valido');
  assert.equal(parseVerdict('{"tasks":[{"ref":"cart/001","verdict":"approve","issues":[{"severity":"alto"}]}]}').ok, false, 'severity non valida');
  assert.equal(parseVerdict('non json').ok, false);
  assert.equal(parseVerdict('{"tasks":[]}').ok, false, 'tasks vuoto');
});

test('REQ-ALG-100/101: errore di quota e pool di modelli', () => {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  assert.equal(quotaHit('Error: 429 Too Many Requests', 1, config), true);
  assert.equal(quotaHit('rate limit exceeded', 0, config), true);
  assert.equal(quotaHit('QUOTA exceeded', 0, config), true, 'senza distinzione tra maiuscole');
  assert.equal(quotaHit('qualcosaltro', 429, config), true, 'anche il codice di uscita');
  assert.equal(quotaHit('tutto ok', 0, config), false);
  assert.equal(quotaHit('tutto ok', 1, config), false);
  assert.deepEqual(modelPool(config, 'dev-model'), ['dev-model']);
  config.cloud.providerPool = ['altro', 'dev-model'];
  assert.deepEqual(modelPool(config, 'dev-model'), ['dev-model', 'altro'], 'senza duplicati');
  assert.deepEqual(modelPool(config, null), [null, 'altro', 'dev-model']);
});

test('REQ-ALG-084: riferimento modello validato prima di avviare OpenCode', async () => {
  const invalid = (value) => (error) => error.code === 'ENVIRONMENT'
    && error.message.includes(`Riferimento modello non valido: "${value}"`)
    && error.message.includes('<provider>/<model>');
  assert.doesNotThrow(() => assertModelReference('opencode/mimo-v2.6-flash-free'), 'provider/model');
  assert.doesNotThrow(() => assertModelReference('anthropic/claude#thinking'), 'variante con #');
  assert.doesNotThrow(() => assertModelReference(null), 'modello nullo non passato a -m');
  assert.doesNotThrow(() => assertModelReference(undefined));
  assert.doesNotThrow(() => assertModelReference(''), 'modello vuoto');
  assert.throws(() => assertModelReference('MiMo-V2.6-Flash Free'), invalid('MiMo-V2.6-Flash Free'), 'nome display con spazi');
  assert.throws(() => assertModelReference('mimo-v2.6-flash-free'), invalid('mimo-v2.6-flash-free'), 'senza provider');
  assert.throws(() => assertModelReference('a/b/c'), invalid('a/b/c'), 'due barre');
  await assert.rejects(
    runOpenCode({ config: { cloud: {} }, cwd: '.', model: 'MiMo-V2.6-Flash Free', message: 'messaggio', timeoutMs: 1000 }),
    invalid('MiMo-V2.6-Flash Free'),
    'runOpenCode non lancia il processo',
  );
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.cloud.models.developer = 'MiMo-V2.6-Flash Free';
  await assert.rejects(verifyOpenCode(config), invalid('MiMo-V2.6-Flash Free'), 'preflight prima del lease');
  config.cloud.models.developer = null;
  config.cloud.models.reviewer = 'senza-provider';
  await assert.rejects(verifyOpenCode(config), invalid('senza-provider'), 'reviewer');
  config.cloud.models.reviewer = null;
  config.cloud.providerPool = ['a/b/c'];
  await assert.rejects(verifyOpenCode(config), invalid('a/b/c'), 'providerPool');
  assert.doesNotThrow(() => assertConfigModels(JSON.parse(JSON.stringify(DEFAULTS))), 'modelli nulli');
});

test('REQ-ALG-084: review rifiuta un modello non valido prima di prendere il lease', async () => {
  const { root } = await project('modelref');
  await fakeOpencode(root);
  ocEnv(root, 'approve');
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'] }]);
    const invalid = (value) => (error) => error.code === 'ENVIRONMENT' && error.message.includes(`Riferimento modello non valido: "${value}"`);
    const before = await readTask(root, 'cart', '001.md');
    const configured = fakeConfig(root);
    configured.cloud.models.reviewer = 'MiMo-V2.6-Flash Free';
    await assert.rejects(jsonReview(root, configured), invalid('MiMo-V2.6-Flash Free'), 'modelli della configurazione');
    await assert.rejects(jsonReview(root, fakeConfig(root), { model: 'senza-provider' }), invalid('senza-provider'), 'opzione --model');
    const after = await readTask(root, 'cart', '001.md');
    assert.equal(after.status, before.status, 'stato invariato');
    assert.equal(after.lease ?? null, null, 'nessun lease preso');
    assert.equal(after.branch ?? null, null, 'nessun worktree creato');
  } finally {
    clearOc();
  }
});

test('REQ-REV-021: batch per numero di task e per token', () => {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const tasks = [
    { ref: 'cart/001', feature: 'cart', id: 1 },
    { ref: 'cart/002', feature: 'cart', id: 2 },
    { ref: 'cart/003', feature: 'cart', id: 3 },
  ];
  const small = new Map([['cart/001', 'diff corto'], ['cart/002', 'diff corto'], ['cart/003', 'diff corto']]);
  config.review.batchMaxTasks = 2;
  assert.deepEqual(buildBatches(tasks, small, config).map((batch) => batch.tasks.length), [2, 1], 'limite di task');
  config.review.batchMaxTasks = 5;
  config.review.batchMaxDiffTokens = 5;
  assert.deepEqual(buildBatches(tasks, small, config).map((batch) => batch.tasks.length), [1, 1, 1], 'limite di token');
  const big = new Map([['cart/001', 'x'.repeat(40)], ['cart/002', 'y'], ['cart/003', 'y']]);
  config.review.batchMaxDiffTokens = 10;
  const batches = buildBatches(tasks, big, config);
  assert.deepEqual(batches.map((batch) => batch.tasks.map((task) => task.ref)), [['cart/001'], ['cart/002', 'cart/003']], 'diff più grande del limite occupa un batch da solo');
});

test('REQ-ALG-052/053: glob, esecutore del fix e diff di un file', () => {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  assert.ok(globToRegExp('**/*.test.{ts,js}').test('src/a/b.test.ts'));
  assert.ok(globToRegExp('tests/**').test('tests/x/y.js'));
  assert.ok(!globToRegExp('**/*.test.ts').test('src/spec.ts'));
  assert.equal(fixExecutor(['src/a.ts'], 'normal', config), 'local');
  assert.equal(fixExecutor(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], 'normal', config), 'cloud', 'oltre maxFilesLocalTask');
  assert.equal(fixExecutor(['src/a.ts'], 'high', config), 'cloud', 'rischio non normal');
  assert.equal(fixExecutor(['package.json'], 'normal', config), 'cloud', 'cloudOnlyPatterns');
  assert.ok(isTestFile('src/x.test.ts', config));
  assert.ok(isTestFile('tests/check.js', config));
  assert.ok(!isTestFile('src/x.ts', config));
  const diff = [
    'diff --git a/ok.txt b/ok.txt',
    'index 111..222 100644',
    '--- a/ok.txt',
    '+++ b/ok.txt',
    '@@ -1 +1 @@',
    '-vecchio',
    '+nuovo',
    'diff --git a/altro.txt b/altro.txt',
    '--- a/altro.txt',
    '+++ b/altro.txt',
    '@@ -1 +1 @@',
    '-x',
    '+y',
  ].join('\n');
  const single = fileDiff(diff, 'ok.txt');
  assert.ok(single.includes('+nuovo'));
  assert.ok(!single.includes('altro.txt'));
  assert.equal(fileDiff(diff, 'mancante.txt'), '');
});

test('S-12 REQ-REV-020 REQ-REV-026 REQ-REV-011 REQ-REV-023 REQ-REV-024 REQ-REV-029 REQ-REV-027 REQ-ALG-083: review con verdetto approve', async () => {
  ocEnv(process.cwd(), 'approve');
  const { root, wtRoot } = await project('s12');
  clearOc();
  ocEnv(root, 'approve');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'], scoperte: true }]);
    const config = fakeConfig(root);
    config.cloud.models.developer = 'fake/dev-model';
    const { result, exitCode } = await jsonReview(root, config);
    assert.equal(result.cloud, 1);
    assert.equal(result.approved, 1);
    assert.equal(exitCode ?? 0, 0);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'approved');
    const list = await events(root);
    const attempts = list.filter((event) => event.event === 'attempt');
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].executor, 'cloud');
    assert.equal(attempts[0].passed, true);
    assert.equal(list.filter((event) => event.event === 'merge').length, 1);
    const verdicts = list.filter((event) => event.event === 'review_verdict');
    assert.equal(verdicts.length, 1);
    assert.equal(verdicts[0].verdict, 'approve');
    const learnings = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'learnings.jsonl'), 'utf8');
    assert.match(learnings, /"source":"review"/, 'REQ-REV-027');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.feature_ready_to_close, 'REQ-REV-029');
    const entries = await ocLog(root);
    const developer = entries.find((entry) => entry.mode === 'developer');
    assert.equal(developer.model, 'fake/dev-model', 'REQ-REV-011.3');
    const reviewer = entries.find((entry) => entry.mode === 'reviewer');
    assert.equal(reviewer.model, 'fake/dev-model', 'REQ-REV-024: fallback sul developer');
    const prompt = await fs.readFile(path.join(wtRoot, 'cart', '_feature', '.relay-task', 'review.md'), 'utf8');
    assert.match(prompt, /## Riferimento: cart\/001/);
    assert.match(prompt, /### Diff/);
    assert.match(prompt, /### Esito dei gate/);
    assert.ok(!prompt.includes('## Scoperte'), 'REQ-REV-023: Scoperte escluse');
    assert.ok(prompt.includes('## Modalità\n\nbatch'), 'modalità batch dichiarata nel contesto');
    assert.match(prompt, /- Titolo: Aggiungi totale/, 'REQ-REV-023: titolo nel contesto');
    assert.match(prompt, /- File: ok\.txt/, 'REQ-REV-023: file nel contesto');
    assert.match(prompt, /- Test: node check\.mjs/, 'REQ-REV-023: test nel contesto');
    assert.ok(reviewer.cwd.endsWith(path.join('cart', '_feature')), `REQ-REV-024: cwd del reviewer nel worktree di integrazione: ${reviewer.cwd}`);
    assert.match(developer.message, /Leggi il file \.relay-task\/prompt\.md ed esegui le istruzioni/,
      'REQ-ALG-083: messaggio del developer sul prompt del worktree');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| running \|/, 'REQ-REV-011: task avviato dal passaggio cloud');
    const gates = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'logs', '001', 'attempt-1.gates.log'), 'utf8');
    assert.ok(gates.length > 0, 'REQ-REV-011: esito dei gate nel log del tentativo');
  } finally {
    clearOc();
  }
});

// REQ-RES-007: due tentativi falliti pre-fix, poi resume. I numeri di tentativo
// ripartono da 1: senza la rotazione il reviewer leggerebbe il fallimento vecchio.
test('REQ-RES-007/REQ-REV-011: dopo il resume il prompt del reviewer non contiene i log pre-fix', async () => {
  const { root, wtRoot } = await project('reslog');
  await fakeOpencode(root);
  ocEnv(root, 'approve');
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'] }]);
    const taskFile = path.join(root, '.relay', 'features', 'cart', 'tasks', '001.md');
    await replaceField(taskFile, 'status', 'escalate');
    await replaceField(taskFile, 'needs_human', true);
    await write(root, '.relay/features/cart/logs/001/attempt-1.gates.log', 'PRE-FIX gate rosso al tentativo 1');
    await write(root, '.relay/features/cart/logs/001/attempt-2.gates.log', 'PRE-FIX gate rosso al tentativo 2');
    const box = capture();
    try { await main(['resume', 'cart/001', '--root', root]); } finally { box.restore(); }
    const logDir = path.join(root, '.relay', 'features', 'cart', 'logs', '001');
    const rotated = await fs.readdir(logDir);
    assert.ok(rotated.includes('attempt-1.gates.log.old') && rotated.includes('attempt-2.gates.log.old'),
      'REQ-RES-007: log pre-fix ruotati in .old');

    const config = fakeConfig(root);
    const cloud = await jsonReview(root, config, { only: 'cloud' });
    assert.equal(cloud.result.cloud, 1, 'task eseguito in cloud dopo il resume');
    const review = await jsonReview(root, config, { only: 'review' });
    assert.equal(review.result.reviewed, 1, 'task revisionato');

    const prompt = await fs.readFile(path.join(wtRoot, 'cart', '_feature', '.relay-task', 'review.md'), 'utf8');
    assert.match(prompt, /### Esito dei gate/, 'REQ-REV-011: esito dei gate nel contesto');
    assert.ok(!prompt.includes('PRE-FIX'), 'REQ-RES-007: il reviewer non legge il fallimento pre-fix');
  } finally {
    clearOc();
  }
});

// REQ-REV-035: il contesto del primo tentativo legge i log del ciclo precedente,
// poi quei log vengono ruotati in .old prima che i numeri ripartano da 1.
test('REQ-REV-035: il passaggio cloud ruota i log del ciclo precedente', async () => {
  const { root } = await project('cloud035');
  await fakeOpencode(root);
  ocEnv(root, 'approve');
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'] }]);
    await write(root, '.relay/features/cart/logs/001/attempt-3.gates.log', 'PRE-FIX gate rosso al tentativo 3');
    const config = fakeConfig(root);
    const cloud = await jsonReview(root, config, { only: 'cloud' });
    assert.equal(cloud.result.cloud, 1, 'task eseguito in cloud');
    const entries = await ocLog(root);
    const developer = entries.find((entry) => entry.mode === 'developer');
    assert.equal(developer?.hasPreFix, true, 'REQ-REV-035: contesto composto con i log del ciclo precedente');
    const logDir = path.join(root, '.relay', 'features', 'cart', 'logs', '001');
    const names = (await fs.readdir(logDir)).sort();
    assert.ok(names.includes('attempt-3.gates.log.old'), 'REQ-REV-035: log del ciclo precedente ruotato');
    assert.ok(!names.includes('attempt-3.gates.log'), 'REQ-REV-035: nessun log vecchio leggibile');
    const fresh = await fs.readFile(path.join(logDir, 'attempt-1.gates.log'), 'utf8');
    assert.ok(fresh.length > 0 && !fresh.includes('PRE-FIX'), 'REQ-REV-035: log del ciclo corrente senza contenuto vecchio');
  } finally {
    clearOc();
  }
});

test('S-13 REQ-ALG-040 REQ-ALG-043 REQ-ALG-055: review con changes, fix task e impatto con test verde', async () => {
  const { root } = await project('s13g');
  ocEnv(root, 'changes:cart/001');
  await fakeOpencode(root);
  await fakePi(root);
  const live = await startFakeServer();
  process.env.FAKE_SCENARIO = 'ok';
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Mostra riepilogo', status: 'merged', files: ['ok.txt'] },
    ]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const first = await jsonReview(root, config);
    assert.equal(first.result.cloud, 1);
    assert.equal(first.result.approved, 1, 'solo cart/002 approvato');
    const fix = await readTask(root, 'cart', '003-fix-001.md');
    assert.equal(fix.kind, 'fix');
    assert.equal(fix.status, 'todo');
    assert.equal(fix.executor, 'local');
    assert.equal(fix.priority, 'high');
    assert.equal(fix.source, 'review');
    assert.equal(String(fix.origin), '1');
    assert.deepEqual(fix.files, ['ok.txt']);
    assert.equal(String(fix.test_cmd), 'node check.mjs');
    assert.deepEqual(fix.impacted, ['2']);
    const firstFix = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'tasks', '003-fix-001.md'), 'utf8');
    for (const section of ['## Obiettivo', '## Contesto', '## Accettazione', '## Fuori scope']) {
      assert.ok(firstFix.includes(section), `sezione ${section}`);
    }
    // Gli altri problemi (l unico minore) finiscono nell'ultimo fix task.
    const lastFix = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'tasks', '004-fix-001.md'), 'utf8');
    assert.ok(lastFix.includes('## Altri problemi'), 'sezione ## Altri problemi nell ultimo fix');
    const origin = await readTask(root, 'cart', '001.md');
    assert.equal(origin.status, 'merged', 'REQ-ALG-055: resta merged');
    assert.equal(origin.review_rounds, 1);
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'approved');
    assert.equal((await readTask(root, 'cart', '004-fix-001.md')).status, 'todo');
    // REQ-ALG-055: finché i fix sono aperti l'originale non rientra in review.
    const dry = await jsonReview(root, config, { dryRun: true });
    assert.deepEqual(dry.result.cloud, [], 'REQ-ALG-055: nessun lavoro cloud');
    assert.equal(dry.result.batches.length, 0, 'REQ-ALG-055: l originale con fix aperti non entra nel lotto di review');

    const second = await jsonRun(root, config, { maxTasks: 1 });
    assert.equal(second.result.merged, 1);
    assert.equal((await readTask(root, 'cart', '003-fix-001.md')).status, 'merged');
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'approved', 'REQ-ALG-043: test verde, stato ripristinato');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/002 \| needs_update \|/, 'REQ-ALG-042');
    assert.match(log, /\| cart\/002 \| restored \|/, 'REQ-ALG-043');
    const list = await events(root);
    assert.ok(list.some((event) => event.event === 'needs_update' && event.task === 'cart/002'));
  } finally {
    clearOc();
    await live.close();
  }
});

test('S-13 REQ-ALG-042: impatto con test rosso lascia needs_update', async () => {
  const { root } = await project('s13r');
  ocEnv(root, 'changes:cart/001');
  await fakeOpencode(root);
  await fakePi(root);
  const live = await startFakeServer();
  process.env.FAKE_SCENARIO = 'ok';
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Aggiungi totale', executor: 'cloud', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Mostra riepilogo', status: 'merged', files: ['ok.txt'], test_cmd: 'node fail.mjs' },
    ]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    await jsonReview(root, config);
    await jsonRun(root, config, { maxTasks: 1 });
    const impacted = await readTask(root, 'cart', '002.md');
    assert.equal(impacted.status, 'needs_update', 'REQ-ALG-043: test rosso, stato non ripristinato');
    assert.equal(impacted.restore_status, 'approved');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/002 \| impact_test_failed \|/);
    assert.ok(!log.includes('| cart/002 | restored |'));
  } finally {
    clearOc();
    await live.close();
  }
});

test('S-14 REQ-FMT-022: JSON non valido due volte', async () => {
  const { root } = await project('s14');
  ocEnv(root, 'invalid');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Senza verdetto', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const { result, exitCode } = await jsonReview(root, config);
    assert.equal(result.parseErrors, 1);
    assert.equal(exitCode ?? 0, 0);
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged', 'REQ-FMT-022: stato invariato');
    const list = await events(root);
    assert.ok(list.some((event) => event.event === 'review_parse_error'), 'evento registrato');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.review_parse_error, 'notifica inviata');
    const reviewerRuns = (await ocLog(root)).filter((entry) => entry.mode === 'reviewer');
    assert.equal(reviewerRuns.length, 2, 'REQ-FMT-021: una sola richiesta di correzione');
  } finally {
    clearOc();
  }
});

test('S-15 REQ-ALG-110 REQ-ALG-111 REQ-GIT-040: quota finita, stato paused e ripresa', async () => {
  const { root, wtRoot } = await project('s15');
  ocEnv(root, 'quota');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lavoro lungo', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const first = await jsonReview(root, config);
    assert.equal(first.exitCode, 3, 'REQ-ALG-110.7');
    assert.equal(first.result.quota, true);
    assert.equal(first.result.reviewed, 0, 'la review non parte');
    const paused = await readTask(root, 'cart', '001.md');
    assert.equal(paused.status, 'paused');
    assert.equal(paused.quota_interruptions, 1);
    assert.equal(paused.lease ?? null, null);
    const resume = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'logs', '001', 'resume.md'), 'utf8');
    assert.match(resume, /partial\.txt/, 'REQ-ALG-110.3: file toccati');
    assert.match(resume, /429/, 'REQ-ALG-110.3: coda dell ultimo output');
    const list = await events(root);
    assert.ok(list.some((event) => event.event === 'quota_interruption'), 'REQ-ALG-110.5');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.quota_exhausted, 'REQ-ALG-110.6');
    assert.ok(existsSync(path.join(wtRoot, 'cart', '001')), 'worktree conservato per la ripresa');
    const subjects = await gitOut(root, ['log', '--all', '--format=%s']);
    assert.ok(subjects.includes('WIP task cart/001'), 'REQ-GIT-040: commit di lavoro interrotto');

    ocEnv(root, 'approve');
    const second = await jsonReview(root, config);
    assert.equal(second.exitCode ?? 0, 0);
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'approved');
    const entries = await ocLog(root);
    const developer = entries.filter((entry) => entry.mode === 'developer');
    assert.equal(developer.length, 2);
    assert.equal(developer[0].hasResume, false);
    assert.equal(developer[1].hasResume, true, 'REQ-ALG-111: prompt con resume.md');
    assert.equal(developer[0].cwd, developer[1].cwd, 'worktree riusato');
  } finally {
    clearOc();
  }
});

test('S-16 REQ-REV-012 REQ-ALG-059: task cloud che fallisce due volte va in needs_human', async () => {
  const { root, wtRoot } = await project('s16');
  ocEnv(root, 'fail');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Mai fatto', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const { result, exitCode } = await jsonReview(root, config);
    assert.equal(exitCode, 4, 'REQ-REV-030');
    assert.equal(result.needsHuman, true);
    assert.equal(result.reviewed, 0);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'escalate');
    assert.equal(data.needs_human, true, 'REQ-REV-012');
    assert.equal(data.attempts, 2);
    assert.equal(data.lease ?? null, null);
    const attempts = (await events(root)).filter((event) => event.event === 'attempt');
    assert.equal(attempts.length, 2, 'maxCloudRetries + 1');
    assert.ok(attempts.every((event) => event.executor === 'cloud' && event.passed === false && event.fail_reason === 'gate:test'));
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.needs_human, 'notifica needs_human');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /escalated/);
    assert.match(log, /2 tentativi cloud falliti \(gate test rosso\): serve un intervento umano — log in logs\/001\/attempt-2/, 'REQ-ALG-059: causa e file di log del tentativo');
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '001')), 'worktree rimosso');
  } finally {
    clearOc();
  }
});

test('S-17 REQ-ALG-057 REQ-ALG-058: secondo giro di review con changes va in needs_human', async () => {
  const { root } = await project('s17');
  ocEnv(root, 'changes');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Da revisionare', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const first = await jsonReview(root, config);
    assert.equal(first.exitCode ?? 0, 0);
    const round1 = await readTask(root, 'cart', '001.md');
    assert.equal(round1.status, 'merged');
    assert.equal(round1.review_rounds, 1);
    assert.ok(!round1.needs_human, 'needs_human opzionale: assente o falso');
    const taskDir = path.join(root, '.relay', 'features', 'cart', 'tasks');
    const names = (await fs.readdir(taskDir)).filter((name) => name.includes('-fix-')).sort();
    assert.deepEqual(names, ['002-fix-001.md', '003-fix-001.md'], 'REQ-ALG-050: un fix per problema bloccante');
    // Stato manuale: un fix approvato e l altro chiuso con intervento umano,
    // così il task originale rientra in review senza promozione automatica.
    await replaceField(path.join(taskDir, '002-fix-001.md'), 'status', 'approved');
    await replaceField(path.join(taskDir, '003-fix-001.md'), 'status', 'merged');
    await replaceField(path.join(taskDir, '003-fix-001.md'), 'needs_human', true);

    const second = await jsonReview(root, config);
    assert.equal(second.exitCode, 4, 'REQ-REV-030');
    assert.equal(second.result.cloud, 0, 'nessun lavoro cloud');
    const after = await readTask(root, 'cart', '001.md');
    assert.equal(after.status, 'merged');
    assert.equal(after.review_rounds, 2, 'REQ-ALG-055');
    assert.equal(after.needs_human, true, 'REQ-ALG-057.1');
    const stillThere = (await fs.readdir(taskDir)).filter((name) => name.includes('-fix-')).sort();
    assert.deepEqual(stillThere, ['002-fix-001.md', '003-fix-001.md'], 'REQ-ALG-057.2: nessun nuovo fix task');
    const verdicts = (await events(root)).filter((event) => event.event === 'review_verdict');
    assert.equal(verdicts.length, 2);
    assert.equal(verdicts[1].round, 2);
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /needs_human \| Problemi bloccanti al giro 2 \(servono fix manuali\): ok\.txt: Mancano i controlli sul caso vuoto; ok\.txt: Il messaggio di errore non e dettagliato/, 'REQ-ALG-058: elenco dei problemi bloccanti');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.needs_human, 'REQ-ALG-057.3');
  } finally {
    clearOc();
  }
});

test('REQ-REV-034: verdetto changes con fix task notifica i problemi e li conta nel riepilogo', async () => {
  const { root } = await project('rev034');
  ocEnv(root, 'changes');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Da revisionare', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const first = await jsonReview(root, config);
    assert.equal(first.exitCode ?? 0, 0);
    assert.match(first.err, /\[relay\] Review di cart\/001: 2 problemi bloccanti, 2 fix task creati\. Esegui: relay review/,
      'REQ-REV-034: notifica con comando sul canale degli errori');
    assert.equal(first.result.fixes, 2, 'REQ-REV-034: fix creati nel riepilogo finale');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.equal(state.keys.review_changes, 'review_changes:cart/001 giro 1', 'REQ-REV-034: chiave con il giro di review');
    const entry = state.history.find((item) => item.event === 'review_changes');
    assert.match(entry?.text ?? '', /2 fix task creati\. Esegui: relay review$/, 'REQ-REV-034: testo nello storico');
    const names = (await fs.readdir(path.join(root, '.relay', 'features', 'cart', 'tasks'))).filter((name) => name.includes('-fix-')).sort();
    assert.deepEqual(names, ['002-fix-001.md', '003-fix-001.md'], 'REQ-REV-034: i fix task esistono davvero');
  } finally {
    clearOc();
  }
});

test('REQ-REV-033: sezione Intervento richiesto con motivo e file da consultare', async () => {
  const { root } = await project('interv');
  ocEnv(root, 'fail');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Mai fatto', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const first = await jsonReview(root, config);
    assert.equal(first.exitCode, 4, 'REQ-REV-030: task in needs_human');
    const box = capture();
    const previousExit = process.exitCode;
    process.exitCode = undefined;
    try {
      await reviewCommand(root, config, {});
      const out = box.out.join('\n');
      assert.match(out, /Intervento richiesto:/, 'REQ-REV-033: intestazione');
      assert.match(out, /- cart\/001 — 2 tentativi cloud falliti \(gate test rosso\)/, 'REQ-REV-033: motivo dal LOG.md');
      assert.match(out, /logs\/001\/attempt-2\.gates\.log/, 'REQ-REV-033: file di log del tentativo');
      assert.match(out, /Riepilogo:/, 'il riepilogo è stampato');
      assert.ok(out.indexOf('Intervento richiesto') < out.indexOf('Riepilogo:'), 'REQ-REV-033: la sezione viene prima del riepilogo');
    } finally {
      box.restore();
      process.exitCode = previousExit;
    }
  } finally {
    clearOc();
  }
});

test('REQ-REV-031: dry-run stampa cloud e batch senza effetti', async () => {
  const { root } = await project('dryrev');
  ocEnv(root, 'approve');
  await fakeOpencode(root);
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'In coda', executor: 'cloud', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Gia unito', status: 'merged', files: ['ok.txt'] },
    ]);
    await write(root, '.relay/features/cart/LOG.md', '- 2026-12-01T00:00:00.000Z | cart/002 | merged | Commit di merge deadbee\n');
    const config = fakeConfig(root);
    const { result } = await jsonReview(root, config, { dryRun: true });
    assert.deepEqual(result.cloud, ['cart/001']);
    assert.equal(result.batches.length, 1);
    assert.deepEqual(result.batches[0].tasks, ['cart/002']);
    assert.equal(typeof result.batches[0].tokens, 'number');
    assert.ok(!existsSync(path.join(root, '.relay', 'features', 'cart', 'STATE.json')), 'nessuno stato creato');
    assert.equal((await events(root)).length, 0, 'nessun evento');
    const branches = await gitOut(root, ['branch', '--list']);
    assert.ok(!branches.includes('feature/cart'), 'nessun branch creato');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'todo');
  } finally {
    clearOc();
  }
});

test('REQ-REV-025: il reviewer modifica i file e le modifiche vengono annullate', async () => {
  const { root, wtRoot } = await project('modrev');
  ocEnv(root, 'modify');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Toccato', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const { result } = await jsonReview(root, config);
    assert.equal(result.approved, 1, 'il verdetto si applica lo stesso');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'approved');
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '_feature', 'reviewer-scratch.txt')), 'modifica annullata');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /reviewer_modified_files/);
    assert.match(log, /reviewer-scratch\.txt/);
  } finally {
    clearOc();
  }
});

test('REQ-REV-026 REQ-REV-027: soli problemi minori valgono come approve', async () => {
  const { root } = await project('minorrev');
  ocEnv(root, 'minor');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Quasi perfetto', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const { result } = await jsonReview(root, config);
    assert.equal(result.approved, 1);
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'approved');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| review_minor \|/, 'REQ-REV-027: riga nel LOG');
    assert.match(log, /ok\.txt: Nome poco esplicito/, 'REQ-REV-027: il problema minor nel LOG');
    const verdict = (await events(root)).find((event) => event.event === 'review_verdict');
    assert.equal(verdict.verdict, 'changes');
    assert.equal(verdict.blocking, 0);
    assert.equal(verdict.minor, 1);
  } finally {
    clearOc();
  }
});

test('REQ-REV-001: --only esegue una sola fase', async () => {
  const { root } = await project('onlyrev');
  ocEnv(root, 'approve');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Cloud', executor: 'cloud', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Unito', status: 'merged', files: ['ok.txt'] },
    ]);
    const config = fakeConfig(root);
    const cloudOnly = await jsonReview(root, config, { only: 'cloud' });
    assert.equal(cloudOnly.result.cloud, 1);
    assert.equal(cloudOnly.result.reviewed, 0, 'nessuna review');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged');
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'merged', 'review non eseguita');
    assert.ok(!(await events(root)).some((event) => event.event === 'review_verdict'));

    const reviewOnly = await jsonReview(root, config, { only: 'review' });
    assert.equal(reviewOnly.result.cloud, 0, 'nessun lavoro cloud');
    assert.equal(reviewOnly.result.reviewed, 2);
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'approved');
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'approved');
  } finally {
    clearOc();
  }
});

test('REQ-REV-002: opencode mancante termina con il codice 5', async () => {
  const { root } = await project('nooc');
  const config = fakeConfig(root);
  config.cloud.opencodeCommand = `opencode-mancante-${Date.now()}`;
  await assert.rejects(reviewCommand(root, config, { json: true }), (error) => {
    assert.equal(error.code, 'ENVIRONMENT');
    assert.match(error.message, /OpenCode non trovato/);
    return true;
  });
  await write(root, '.relay/config.json', JSON.stringify({ cloud: { opencodeCommand: config.cloud.opencodeCommand } }));
  await assert.rejects(main(['review', '--dry-run', '--root', root, '--json']), (error) => error.code === 'ENVIRONMENT');
  const bin = path.resolve(import.meta.dirname, '..', 'bin', 'relay.mjs');
  const failure = await exec(process.execPath, [bin, 'review', '--root', root], { cwd: root }).catch((error) => error);
  assert.equal(failure.code, 5);
  assert.match(String(failure.stderr), /OpenCode non trovato/);
});

test('REQ-CLI-008: uso errato di review', async () => {
  const { root } = await project('usage');
  await assert.rejects(main(['review', '--only', 'tutto', '--root', root, '--json']), (error) => error.code === 'USAGE' && /only/.test(error.message));
  await assert.rejects(main(['review', '--max-tasks', 'x', '--root', root, '--json']), (error) => error.code === 'USAGE' && /max-tasks/.test(error.message));
});

test('REQ-REV-010: ordine del passaggio cloud paused, escalate, poi gli altri', async () => {
  const { root } = await project('rev010');
  ocEnv(root, 'approve');
  await fakeOpencode(root);
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'In coda', status: 'todo', executor: 'cloud', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Riprova', status: 'escalate', executor: 'cloud', files: ['ok.txt'] },
      { file: '003.md', id: 3, title: 'In pausa', status: 'paused', executor: 'cloud', files: ['ok.txt'] },
    ]);
    const config = fakeConfig(root);
    const { result } = await jsonReview(root, config, { dryRun: true });
    assert.deepEqual(result.cloud, ['cart/003', 'cart/002', 'cart/001'],
      'REQ-REV-010: prima paused, poi escalate, poi gli altri');
  } finally {
    clearOc();
  }
});

test('REQ-REV-013: quota sul primo modello, il pool passa al successivo', async () => {
  const { root } = await project('rev013');
  ocEnv(root, 'quota-then-ok');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Con pool', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    config.cloud.models.developer = 'fake/model-a';
    config.cloud.providerPool = ['fake/model-b'];
    const { result, exitCode } = await jsonReview(root, config);
    assert.equal(result.cloud, 1);
    assert.equal(result.approved, 1, 'secondo modello del pool');
    assert.equal(result.quota, false, 'REQ-REV-013: nessuna interruzione per quota');
    assert.equal(exitCode ?? 0, 0, 'REQ-REV-013: nessun codice di quota');
    const developer = (await ocLog(root)).filter((entry) => entry.mode === 'developer');
    assert.deepEqual(developer.map((entry) => entry.model), ['fake/model-a', 'fake/model-b'], 'REQ-REV-013: pool applicato');
    const list = await events(root);
    assert.ok(!list.some((event) => event.event === 'quota_interruption'), 'REQ-REV-013: nessuna pausa quota');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'approved');
  } finally {
    clearOc();
  }
});

test('REQ-REV-022: commit di merge nel LOG e diff dal primo genitore', async () => {
  const { root, wtRoot } = await project('rev022');
  ocEnv(root, 'approve');
  await fakeOpencode(root);
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Locale prima', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1, 'prima il ciclo locale');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    const merge = /\| cart\/001 \| merged \| Commit di merge ([0-9a-f]+)/.exec(log);
    assert.ok(merge, 'REQ-REV-022: commit di merge registrato nel LOG');
    const review = await jsonReview(root, config);
    assert.equal(review.result.reviewed, 1);
    const prompt = await fs.readFile(path.join(wtRoot, 'cart', '_feature', '.relay-task', 'review.md'), 'utf8');
    assert.match(prompt, /### Diff/, 'REQ-REV-022: sezione diff');
    assert.match(prompt, /\+fatto/, 'REQ-REV-022: contenuto reale del diff');
    assert.ok(prompt.includes('b/ok.txt'), 'REQ-REV-022: file nel diff');
    const diff = await gitOut(root, ['diff', `${merge[1]}^1`, merge[1]]);
    assert.ok(diff.includes('+fatto'), 'REQ-REV-022: git diff <merge>^1 <merge>');
  } finally {
    clearOc();
    await live.close();
  }
});

test('REQ-REV-028: task mancante nel verdetto resta invariato', async () => {
  const { root } = await project('rev028');
  ocEnv(root, 'omit:cart/001');
  await fakeOpencode(root);
  await fakePi(root);
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Mancante', status: 'merged', files: ['ok.txt'] },
      { file: '002.md', id: 2, title: 'Presente', status: 'merged', files: ['ok.txt'] },
    ]);
    const config = fakeConfig(root);
    const { result } = await jsonReview(root, config);
    assert.equal(result.reviewed, 2, 'entrambi i task nel lotto');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged', 'REQ-REV-028: stato invariato');
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'approved');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| verdict_missing \|/, 'REQ-REV-028: riga nel LOG');
  } finally {
    clearOc();
  }
});

test('REQ-REV-030: interruzione durante il passaggio cloud esce con 130', async () => {
  const { root } = await project('rev030');
  ocEnv(root, 'slow-oc');
  await fakeOpencode(root);
  await fakePi(root);
  const baseListeners = process.listeners('SIGINT');
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lungo', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    const running = jsonReview(root, config).catch((error) => ({ thrown: error }));
    const deadline = Date.now() + 30000;
    let started = false;
    while (Date.now() < deadline && !started) {
      const relay = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
      const entries = await ocLog(root);
      started = relay.length >= 1 && entries.some((entry) => entry.mode === 'developer');
      if (!started) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(started, 'REQ-REV-030: il passaggio cloud è partito e il handler è installato');
    const relay = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
    process.removeAllListeners('SIGINT');
    for (const fn of relay) process.on('SIGINT', fn);
    process.emit('SIGINT');
    const { result, exitCode, thrown } = await running;
    assert.ok(!thrown, thrown?.message);
    assert.equal(result.reason, 'interrupted', 'REQ-REV-030: passaggio interrotto');
    assert.equal(exitCode, 130, 'REQ-REV-030: codice di uscita 130');
  } finally {
    process.removeAllListeners('SIGINT');
    for (const fn of baseListeners) process.on('SIGINT', fn);
    clearOc();
  }
});

test('REQ-REV-030 REQ-UX-051: il passaggio cloud interrotto lascia la riga di esito', async () => {
  const { root } = await project('rev030line');
  ocEnv(root, 'slow-oc');
  await fakeOpencode(root);
  await fakePi(root);
  const baseListeners = process.listeners('SIGINT');
  const writes = [];
  const originalWrite = process.stderr.write;
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lungo', executor: 'cloud', files: ['ok.txt'] }]);
    const config = fakeConfig(root);
    process.stderr.write = (chunk) => { writes.push(String(chunk)); return true; };
    const running = reviewCommand(root, config, {}).catch((error) => ({ thrown: error }));
    const deadline = Date.now() + 30000;
    let started = false;
    while (Date.now() < deadline && !started) {
      const relay = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
      const entries = await ocLog(root);
      started = relay.length >= 1 && entries.some((entry) => entry.mode === 'developer');
      if (!started) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(started, 'REQ-REV-030: il passaggio cloud è partito e il handler è installato');
    const relay = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
    process.removeAllListeners('SIGINT');
    for (const fn of relay) process.on('SIGINT', fn);
    process.emit('SIGINT');
    const outcome = await running;
    assert.ok(!outcome.thrown, outcome.thrown?.message);
    assert.equal(outcome.reason, 'interrupted', 'REQ-REV-030: passaggio interrotto');
    const text = writes.join('');
    assert.match(text, /cart\/001 \(interrotto\)/, 'REQ-UX-051: riga permanente di esito con la nota interrotto');
  } finally {
    process.stderr.write = originalWrite;
    process.exitCode = previousExit;
    process.removeAllListeners('SIGINT');
    for (const fn of baseListeners) process.on('SIGINT', fn);
    clearOc();
  }
});
