import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dependencySatisfied, backlog } from '../src/core/calculations.mjs';
import { createFixTasks, applyFixImpact, promoteOrigin } from '../src/review/fix.mjs';
import { quotaHit } from '../src/integrations/opencode.mjs';
import { excludeTaskFolder } from '../src/integrations/git.mjs';
import { main } from '../src/cli/router.mjs';
import { closeCommand } from '../src/cli/close.mjs';
import { runCommand } from '../src/runner/run.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { parseFrontmatter } from '../src/core/frontmatter.mjs';

const exec = promisify(execFile);
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8alg-${name}-`));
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function events(root) {
  try {
    const text = await fs.readFile(path.join(root, '.relay', 'stats', 'runs.jsonl'), 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function readTask(root, slug, name) {
  return parseFrontmatter(await fs.readFile(path.join(root, '.relay', 'features', slug, 'tasks', name), 'utf8')).data;
}

const CHECK = "import fs from 'node:fs';\nprocess.exit(fs.existsSync('ok.txt') ? 0 : 1);\n";
const IGATE = "import fs from 'node:fs';\nprocess.exit(fs.existsSync('broken.txt') ? 1 : 0);\n";

// Pi finti: registra gli argomenti ricevuti, poi secondo lo scenario.
const FAKE_PI = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const index = args.indexOf('--append-system-prompt');
const promptFile = index >= 0 ? args[index + 1] : null;
const prompt = promptFile ? fs.readFileSync(promptFile, 'utf8') : '';
if (prompt.includes('{{')) { console.error('segnaposto non sostituito'); process.exit(3); }
const cwd = process.cwd();
const put = (name, text) => fs.writeFileSync(path.join(cwd, name), text);
put('pi-args.json', JSON.stringify(args));
const scenario = process.env.FAKE_SCENARIO || 'ok';
if (scenario === 'slow') {
  put('.started', '');
  await new Promise((resolve) => setTimeout(resolve, 30000));
} else if (scenario === 'ok') {
  put('ok.txt', 'fatto');
}
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', usage: { input: 11, output: 6, cacheRead: 2 } } }));
console.log(JSON.stringify({ type: 'turn_end' }));
process.exit(0);
`;

const FAKE_SERVER = `import http from 'node:http';
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/v1/health') { res.writeHead(200); res.end('{}'); return; }
  if (req.url === '/models' || req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'auto-model' }] })); return; }
  res.writeHead(404); res.end();
}).listen(port, '127.0.0.1');
`;

// Repository git con i file che i worktree devono contenere.
async function project(name) {
  const root = await tempDir(name);
  const wtRoot = path.join(path.dirname(root), '.relay-worktrees', path.basename(root));
  roots.push(wtRoot);
  await gitOut(root, ['init', '-b', 'main']);
  await gitOut(root, ['config', 'user.name', 'test']);
  await gitOut(root, ['config', 'user.email', 'test@localhost']);
  await write(root, 'check.mjs', CHECK);
  await write(root, 'igate.mjs', IGATE);
  await write(root, 'shared.txt', 'base\n');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'base']);
  return { root, wtRoot };
}

async function fakePi(root) {
  await write(root, 'fake-pi.mjs', FAKE_PI);
  const cmd = path.join(root, 'bin', 'pi.cmd');
  await fs.mkdir(path.dirname(cmd), { recursive: true });
  await fs.writeFile(cmd, `@"${process.execPath}" "${path.join(root, 'fake-pi.mjs')}" %*\r\n`, 'utf8');
  return cmd;
}

async function fakeOpencode(root) {
  await write(root, 'fake-opencode.mjs',
    "const args = process.argv.slice(2);\nif (args.indexOf('--version') >= 0) { console.log('opencode 0.0.0-fake'); process.exit(0); }\nprocess.exit(0);\n");
  const cmd = path.join(root, 'bin', 'opencode.cmd');
  await fs.mkdir(path.dirname(cmd), { recursive: true });
  await fs.writeFile(cmd, `@"${process.execPath}" "${path.join(root, 'fake-opencode.mjs')}" %*\r\n`, 'utf8');
  return cmd;
}

function fakeConfig(root) {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.env.allow = ['FAKE_SCENARIO'];
  config.local.piCommand = path.join(root, 'bin', 'pi.cmd');
  config.local.modelId = 'fake-model';
  config.gates.test = 'node igate.mjs';
  return config;
}

function startFakeServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/v1/health') { res.writeHead(200); res.end('{}'); return; }
    if (req.url === '/models' || req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'auto-model' }] })); return; }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}/v1`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

async function jsonRun(root, config, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const summary = await runCommand(root, config, { json: true, ...opts });
    return { result: JSON.parse(box.out.join('\n')), summary, out: box.out.join('\n'), exitCode: process.exitCode };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

function planText(slug, status = 'approved') {
  return [
    '---',
    `feature: ${slug}`,
    'title: "Carrello"',
    `status: ${status}`,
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
  if (t.origin !== undefined) lines.push(`origin: ${t.origin}`);
  if (t.needs_human) lines.push('needs_human: true');
  if (t.risk) lines.push(`risk: ${t.risk}`);
  lines.push('---', '', '## Obiettivo', '', `${t.title}.`, '');
  return lines.join('\n');
}

async function feature(root, slug, tasks) {
  await write(root, `.relay/features/${slug}/PLAN.md`, planText(slug));
  for (const t of tasks) await write(root, `.relay/features/${slug}/tasks/${t.file}`, taskText(slug, t));
}

// Feature minima per gli unit test su fix task e promozione: senza git.
async function fixFixture(name) {
  const root = await tempDir(name);
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  await fs.mkdir(path.join(root, '.relay', 'features', 'cart', 'tasks'), { recursive: true });
  await write(root, '.relay/features/cart/PLAN.md', planText('cart'));
  return root;
}

// REQ-ALG-010/011/012: quando una dipendenza è soddisfatta.
test('REQ-ALG-010 REQ-ALG-011 REQ-ALG-012: dipendenze soddisfatte e non', () => {
  const tasks = [
    { id: 1, status: 'merged' },
    { id: 2, status: 'approved' },
    { id: 3, status: 'approved', risk: 'high' },
    { id: 4, status: 'merged', risk: 'high' },
    { id: 5, status: 'needs_update' },
    { id: 6, status: 'running' },
    { id: 7, status: 'paused' },
    { id: 8, status: 'escalate' },
    { id: 9, status: 'todo' },
  ];
  assert.equal(dependencySatisfied(1, tasks), true, 'REQ-ALG-010: merged');
  assert.equal(dependencySatisfied(2, tasks), true, 'REQ-ALG-010: approved');
  assert.equal(dependencySatisfied(3, tasks), true, 'REQ-ALG-011: approved con risk high');
  assert.equal(dependencySatisfied(4, tasks), false, 'REQ-ALG-011: risk high richiede approved');
  assert.equal(dependencySatisfied(5, tasks), false, 'REQ-ALG-012: needs_update');
  assert.equal(dependencySatisfied(6, tasks), false, 'REQ-ALG-012: running');
  assert.equal(dependencySatisfied(7, tasks), false, 'REQ-ALG-012: paused');
  assert.equal(dependencySatisfied(8, tasks), false, 'REQ-ALG-012: escalate');
  assert.equal(dependencySatisfied(9, tasks), false, 'REQ-ALG-012: todo');
  assert.equal(dependencySatisfied(99, tasks), false, 'id inesistente');
});

// REQ-ALG-030: il backlog conta i task merged in tutte le feature.
test('REQ-ALG-030: backlog conta i task merged', () => {
  const features = [
    { tasks: [{ status: 'merged' }, { status: 'todo' }, { status: 'approved' }] },
    { tasks: [{ status: 'merged' }, { status: 'needs_update' }] },
    { tasks: [] },
  ];
  assert.equal(backlog(features), 2);
  assert.equal(backlog([{ tasks: [{ status: 'todo' }] }]), 0);
});

// REQ-ALG-102: i sei messaggi di quota del PRD, prodotti da programmi finti.
test('REQ-ALG-102: messaggi di quota da programmi finti', async () => {
  const dir = await tempDir('quota');
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const messages = [
    'Error: 429 Too Many Requests',
    'rate limit exceeded, riprova',
    'quota exceeded for this model',
    'Too many requests, slow down',
    'usage limit reached for today',
    'resource exhausted: try later',
  ];
  for (let i = 0; i < messages.length; i += 1) {
    const file = path.join(dir, `fake-quota-${i}.mjs`);
    await fs.writeFile(file, `console.log(${JSON.stringify(messages[i])});\nprocess.exit(1);\n`, 'utf8');
    const { stdout } = await exec(process.execPath, [file]).catch((error) => ({ stdout: error.stdout ?? '' }));
    assert.equal(quotaHit(stdout, 1, config), true, `programmi finti: ${messages[i]}`);
  }
  const clean = path.join(dir, 'fake-clean.mjs');
  await fs.writeFile(clean, "console.log('modello non trovato');\nprocess.exit(1);\n", 'utf8');
  const { stdout } = await exec(process.execPath, [clean]).catch((error) => ({ stdout: error.stdout ?? '' }));
  assert.equal(quotaHit(stdout, 1, config), false, 'uscita senza parole di quota');
});

// REQ-ALG-050/051/054: un fix task per problema bloccante, entro il massimo.
test('REQ-ALG-050 REQ-ALG-051 REQ-ALG-054: fix task entro il massimo con id e campi', async () => {
  const root = await fixFixture('fixcap');
  await write(root, '.relay/features/cart/tasks/010-vecchio.md',
    '---\nid: 10\nfeature: cart\ntitle: "Vecchio"\nstatus: merged\n---\n\n## Obiettivo\n\nVecchio.\n');
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const issues = [1, 2, 3, 4, 5].map((n) => ({
    severity: 'blocking', file: 'src/a.js', problem: `Problema ${n}`, fix: `Soluzione ${n}`,
  }));
  const created = await createFixTasks({
    root,
    config,
    feature: { slug: 'cart' },
    task: { id: 1, files: ['src/a.js', 'test/a.test.js'], test_cmd: 'node check.mjs', covers: [7], risk: 'high' },
    issues,
    otherIssues: [{ severity: 'minor', file: 'src/b.js', problem: 'Nome poco esplicito', fix: 'Rinomina' }],
    impacted: [2],
    diff: 'diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-vecchio\n+nuovo\n',
    ref: 'cart/001',
  });
  assert.equal(created.length, 3, 'REQ-ALG-050: massimo 3 fix task');
  assert.deepEqual(created.map((item) => item.file), ['011-fix-001.md', '012-fix-001.md', '013-fix-001.md'],
    'REQ-ALG-054: id massimo esistente più 1, con almeno 3 cifre');
  const first = await readTask(root, 'cart', '011-fix-001.md');
  assert.equal(first.id, 11);
  assert.equal(first.kind, 'fix');
  assert.equal(first.priority, 'high');
  assert.equal(first.source, 'review');
  assert.equal(String(first.origin), '1');
  assert.equal(first.status, 'todo');
  assert.deepEqual(first.files, ['src/a.js', 'test/a.test.js']);
  assert.equal(first.test_cmd, 'node check.mjs');
  assert.deepEqual(first.covers, [7]);
  assert.deepEqual(first.impacted, ['2']);
  assert.ok(['local', 'cloud'].includes(first.executor), 'REQ-ALG-051: campi del fix task');
  const bodies = [];
  for (const name of ['011-fix-001.md', '012-fix-001.md', '013-fix-001.md']) {
    bodies.push(await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'tasks', name), 'utf8'));
  }
  assert.ok(!bodies[0].includes('## Altri problemi'), 'solo l ultimo fix raccoglie il resto');
  assert.ok(!bodies[1].includes('## Altri problemi'));
  assert.ok(bodies[2].includes('## Altri problemi'), 'REQ-ALG-050: problemi oltre il massimo');
  assert.ok(bodies[2].includes('Problema 4'));
  assert.ok(bodies[2].includes('Problema 5'));
  assert.ok(bodies[2].includes('Nome poco esplicito'), 'anche gli altri problemi della review');
});

// REQ-ALG-001/056: ref padded nel LOG e promozione dell'origine.
test('REQ-ALG-001 REQ-ALG-056: ref a tre cifre e task origine approvato', async () => {
  const root = await fixFixture('promote');
  await write(root, '.relay/features/cart/tasks/001-origine.md',
    '---\nid: 1\nfeature: cart\ntitle: "Origine"\nstatus: merged\nneeds_human: true\n---\n\n## Obiettivo\n\nOrigine.\n');
  await write(root, '.relay/features/cart/tasks/002-fix-001.md',
    '---\nid: 2\nfeature: cart\ntitle: "Fix"\nstatus: todo\nkind: fix\norigin: 1\n---\n\n## Obiettivo\n\nFix.\n');
  assert.equal(await promoteOrigin(root, 'cart', 1), false, 'fix ancora aperto');
  assert.equal((await readTask(root, 'cart', '001-origine.md')).status, 'merged');
  await write(root, '.relay/features/cart/tasks/002-fix-001.md',
    '---\nid: 2\nfeature: cart\ntitle: "Fix"\nstatus: approved\nkind: fix\norigin: 1\n---\n\n## Obiettivo\n\nFix.\n');
  assert.equal(await promoteOrigin(root, 'cart', 1), true, 'REQ-ALG-056: tutti i fix approvati');
  const origin = await readTask(root, 'cart', '001-origine.md');
  assert.equal(origin.status, 'approved');
  assert.equal(origin.needs_human, false);
  const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
  assert.match(log, /\| cart\/001 \| approved \|/, 'REQ-ALG-001: ref con id a tre cifre');
});

// REQ-ALG-041: l impatto vale solo per merged/approved, mai per fix o origine.
test('REQ-ALG-041: impatto su merged e approved, salta fix e origine', async () => {
  const root = await fixFixture('impact');
  const tasks = [
    { file: '001-origine.md', id: 1, title: 'Origine', status: 'merged', files: ['a.js'] },
    { file: '002.md', id: 2, title: 'Non toccato', status: 'merged', files: ['b.js'] },
    { file: '003.md', id: 3, title: 'Impattato', status: 'approved', files: ['a.js'], test_cmd: '' },
    { file: '004.md', id: 4, title: 'Non eseguito', status: 'todo', files: ['a.js'] },
    { file: '005-fix-001.md', id: 5, title: 'Altro fix', status: 'merged', kind: 'fix', origin: 1, files: ['a.js'] },
    { file: '006.md', id: 6, title: 'Impattato dal verdetto', status: 'merged', files: ['c.js'], test_cmd: 'node -e "process.exit(1)"' },
  ];
  for (const t of tasks) await write(root, `.relay/features/cart/tasks/${t.file}`, taskText('cart', t));
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  // La cartella di integrazione esiste: ci gira il test rosso del task 006.
  await fs.mkdir(path.join(path.dirname(root), '.relay-worktrees', path.basename(root), 'cart', '_feature'), { recursive: true });
  const changed = await applyFixImpact(root, config, 'cart', { id: 99, origin: '1', files: ['a.js'], impacted: ['6'] });
  const byRef = Object.fromEntries(changed.map((row) => [row.ref, row.status]));
  assert.equal(byRef['cart/003'], 'approved', 'test assente: ripristinato');
  assert.equal(byRef['cart/006'], 'needs_update', 'test rosso: resta needs_update');
  assert.equal(changed.length, 2, 'solo i due task impattati');
  assert.equal((await readTask(root, 'cart', '001-origine.md')).status, 'merged', 'origine non impattata');
  assert.equal((await readTask(root, 'cart', '002.md')).status, 'merged', 'file non condiviso');
  assert.equal((await readTask(root, 'cart', '003.md')).status, 'approved');
  assert.equal((await readTask(root, 'cart', '004.md')).status, 'todo', 'non merged o approved');
  assert.equal((await readTask(root, 'cart', '005-fix-001.md')).status, 'merged', 'fix non impattato');
  assert.equal((await readTask(root, 'cart', '006.md')).restore_status, 'merged');
  const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
  assert.match(log, /\| cart\/003 \| needs_update \|/);
  assert.match(log, /\| cart\/003 \| restored \|/);
  assert.match(log, /\| cart\/006 \| impact_test_failed \|/);
  assert.ok(!log.includes('| cart/001 |'), 'nessuna riga per l origine');
  assert.ok(!log.includes('| cart/002 |'), 'nessuna riga per il non impattato');
  const list = await events(root);
  assert.ok(list.some((event) => event.event === 'needs_update' && event.task === 'cart/003'));
});

// REQ-ALG-070/073: il comando resume prende il blocco state e con il blocco occupato
// fallisce; il binario traduce il codice LOCK nel codice di uscita 6.
test('REQ-ALG-070 REQ-ALG-073: blocco state e codice di uscita 6', async () => {
  const root = await tempDir('statelock');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Riprendi', status: 'paused', needs_human: true }]);
  const lockDir = path.join(root, '.relay', 'locks', 'state.lock');
  await fs.mkdir(lockDir, { recursive: true });
  await fs.writeFile(path.join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
  const realNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  let offset = 0;
  Date.now = () => realNow() + offset;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 100) { offset += 61000; return realSetTimeout(fn, 0, ...args); }
    return realSetTimeout(fn, delay, ...args);
  };
  const box = capture();
  try {
    await assert.rejects(main(['resume', 'cart/001', '--root', root]), (error) => {
      assert.equal(error.code, 'LOCK', 'REQ-ALG-073: classe di errore blocco');
      assert.match(error.message, /Blocco occupato: state/);
      return true;
    });
    const bin = await fs.readFile(path.resolve(import.meta.dirname, '..', 'bin', 'relay.mjs'), 'utf8');
    assert.match(bin, /error\.code === 'LOCK'\) process\.exitCode = 6/, 'REQ-ALG-073: LOCK esce con 6');
    const task = await readTask(root, 'cart', '001.md');
    assert.equal(task.status, 'paused', 'nessuna modifica senza il blocco');
  } finally {
    Date.now = realNow;
    globalThis.setTimeout = realSetTimeout;
    box.restore();
    await fs.rm(lockDir, { recursive: true, force: true });
  }
});

// REQ-ALG-071: la creazione del branch di feature passa dal blocco della feature.
test('REQ-ALG-071: blocco della feature per il branch', async () => {
  const { root } = await project('featurelock');
  await fakeOpencode(root);
  const config = fakeConfig(root);
  config.cloud.opencodeCommand = path.join(root, 'bin', 'opencode.cmd');
  await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Fatto', status: 'approved' }]);
  const lockDir = path.join(root, '.relay', 'locks', 'cart.lock');
  await fs.mkdir(lockDir, { recursive: true });
  await fs.writeFile(path.join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
  const realNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  let offset = 0;
  Date.now = () => realNow() + offset;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 100) { offset += 61000; return realSetTimeout(fn, 0, ...args); }
    return realSetTimeout(fn, delay, ...args);
  };
  const box = capture();
  try {
    await assert.rejects(closeCommand(root, config, 'cart'), (error) => {
      assert.equal(error.code, 'LOCK');
      assert.match(error.message, /Blocco occupato: cart/);
      return true;
    });
    assert.ok(!existsSync(path.join(root, '.relay', 'features', 'cart', 'STATE.json')), 'nessuno stato senza il blocco');
  } finally {
    Date.now = realNow;
    globalThis.setTimeout = realSetTimeout;
    box.restore();
    await fs.rm(lockDir, { recursive: true, force: true });
  }
});

// REQ-ALG-081/083: prompt nel worktree con --append-system-prompt e cartella esclusa.
test('REQ-ALG-081 REQ-ALG-083: prompt nel worktree ed exclude', async () => {
  process.env.FAKE_SCENARIO = 'slow';
  const { root, wtRoot } = await project('promptwt');
  await fakePi(root);
  const live = await startFakeServer();
  const baseListeners = process.listeners('SIGINT');
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lungo' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const running = runCommand(root, config, { json: true }).catch((error) => ({ thrown: error }));
    const marker = path.join(wtRoot, 'cart', '001', '.started');
    const deadline = Date.now() + 30000;
    while (!existsSync(marker) && Date.now() < deadline) await sleep(100);
    assert.ok(existsSync(marker), 'Pi è partito nel worktree');
    const relayHandlers = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
    assert.ok(relayHandlers.length >= 1, 'handler di interrupt installato');
    process.removeAllListeners('SIGINT');
    for (const fn of relayHandlers) process.on('SIGINT', fn);
    process.emit('SIGINT');
    const outcome = await running;
    assert.ok(!outcome.thrown, outcome.thrown?.message);
    assert.equal(outcome.reason, 'interrupted');
    const taskDir = path.join(wtRoot, 'cart', '001');
    const promptFile = path.join(taskDir, '.relay-task', 'prompt.md');
    assert.ok(existsSync(promptFile), 'REQ-ALG-081: prompt in .relay-task dentro il worktree');
    const args = JSON.parse(await fs.readFile(path.join(taskDir, 'pi-args.json'), 'utf8'));
    const index = args.indexOf('--append-system-prompt');
    assert.ok(index >= 0, 'REQ-ALG-083: prompt passato con --append-system-prompt');
    assert.equal(args[index + 1], promptFile, 'REQ-ALG-083: il file passato è quello del worktree');
    const exclude = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf8');
    assert.ok(exclude.split(/\r?\n/).includes('.relay-task/'), 'REQ-ALG-081: .relay-task/ in info/exclude');
    await excludeTaskFolder(root, config);
    const again = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf8');
    assert.equal(again.split(/\r?\n/).filter((line) => line === '.relay-task/').length, 1, 'REQ-ALG-081: exclude idempotente');
  } finally {
    box.restore();
    process.exitCode = previousExit;
    process.removeAllListeners('SIGINT');
    for (const fn of baseListeners) process.on('SIGINT', fn);
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

// REQ-ALG-120/121/122: masterplan riscritto dopo un comando che cambia lo stato.
test('REQ-ALG-120 REQ-ALG-121 REQ-ALG-122: masterplan riscritto dopo approve', async () => {
  const root = await tempDir('indexes');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  await write(root, '.relay/masterplans/demo.yaml',
    'prd: demo\ntitle: Demo\nstatus: draft\nsources: []\nfeatures:\n  - slug: cart\n');
  const fdir = path.join(root, '.relay', 'features', 'cart');
  await fs.mkdir(path.join(fdir, 'tasks'), { recursive: true });
  await fs.writeFile(path.join(fdir, 'PLAN.md'), [
    '---', 'feature: cart', 'title: Carrello', 'status: draft', 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Test', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Piano.', '',
  ].join('\n'), 'utf8');
  await fs.writeFile(path.join(fdir, 'tasks', '001-render.md'), [
    '---', 'id: 001', 'feature: cart', 'title: Render', 'status: paused', 'executor: local',
    'needs_human: true', 'files: [src/a.js]', 'test_cmd: npm test', 'covers: [AC-1]', '---', '',
    '## Obiettivo', '', 'Render.', '', '## Contesto', '', 'Contesto.', '',
    '## Accettazione', '', 'Il test è verde.', '', '## Fuori scope', '', 'Nient\'altro.', '',
  ].join('\n'), 'utf8');
  const box = capture();
  try {
    assert.ok(!existsSync(path.join(root, '.relay', 'masterplans', 'demo.md')), 'nessun file prima del comando');
    await main(['approve', 'demo', '--root', root]);
    await main(['approve', 'cart', '--root', root]);
    const perPrd = await fs.readFile(path.join(root, '.relay', 'masterplans', 'demo.md'), 'utf8');
    const lines = perPrd.split(/\r?\n/);
    assert.equal(lines[0], '<!-- Generato da relay. Non modificare. -->', 'REQ-ALG-121: riga iniziale');
    assert.ok(perPrd.includes('- cart: in_esecuzione'), 'REQ-ALG-120: riscritto dopo approve del piano');
    assert.ok(!perPrd.includes('piano_da_approvare'), 'REQ-ALG-120: la fase è aggiornata');
    assert.match(perPrd, /- cart: in_esecuzione \(0\/1 approved, 0 merged, 1 bloccati, azione: .+\)/,
      'REQ-ALG-122: slug, fase, percentuali, bloccati e azione');
    const index = await fs.readFile(path.join(root, '.relay', 'MASTERPLAN.md'), 'utf8');
    assert.match(index, /<!-- Generato da relay\. Non modificare\. -->/, 'REQ-ALG-120: MASTERPLAN.md riscritto');
    assert.ok(index.includes('- demo: 0/1 feature chiuse'), 'REQ-ALG-120: indice del prd');
  } finally {
    box.restore();
  }
});
