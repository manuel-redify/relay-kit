import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runCommand } from '../src/runner/run.mjs';
import { main } from '../src/cli/router.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { filteredEnv } from '../src/integrations/env.mjs';
import { checkServer } from '../src/integrations/server.mjs';
import { takeLease, leaseExpired } from '../src/runner/lease.mjs';
import { replaceField, parseFrontmatter } from '../src/core/frontmatter.mjs';

const exec = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m4-${name}-`));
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

// Programmi finti: Pi scrive i file che i gate controllano, in base a FAKE_SCENARIO.
const FAKE_PI = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const index = args.indexOf('--append-system-prompt');
const promptFile = index >= 0 ? args[index + 1] : null;
const prompt = promptFile ? fs.readFileSync(promptFile, 'utf8') : '';
if (prompt.includes('{{')) { console.error('segnaposto non sostituito'); process.exit(3); }
const cwd = process.cwd();
const put = (name, text) => fs.writeFileSync(path.join(cwd, name), text);
const scenario = process.env.FAKE_SCENARIO || 'ok';
if (scenario === 'slow') {
  put('.started', '');
  await new Promise((resolve) => setTimeout(resolve, 30000));
} else if (scenario === 'ok') {
  put('ok.txt', 'fatto');
} else if (scenario === 'fail-once') {
  if (fs.existsSync(path.join(cwd, '.tries'))) put('ok.txt', 'fatto');
  else put('.tries', '1');
} else if (scenario === 'conflict') {
  put('ok.txt', 'fatto');
  put('shared.txt', 'modifica-del-task');
} else if (scenario === 'break-integration') {
  put('ok.txt', 'fatto');
  if (fs.existsSync(path.join(cwd, '.gate'))) { try { fs.unlinkSync(path.join(cwd, 'broken.txt')); } catch {} }
  else { put('.gate', '1'); put('broken.txt', 'rotto'); }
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
  // le cartelle che relay init crea: i lock richiedono .relay/locks preesistente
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
    if (req.url === '/models' || req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'fake-model' }] })); return; }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ port, baseUrl: `http://127.0.0.1:${port}/v1`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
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

async function jsonRun(root, config, opts = {}) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    const summary = await runCommand(root, config, { json: true, ...opts });
    return { result: JSON.parse(box.out.join('\n')), summary, out: box.out.join('\n'), err: box.err.join('\n'), exitCode: process.exitCode };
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
  const lines = ['---', `id: ${t.id}`, `feature: ${slug}`, `title: "${t.title}"`, `status: ${t.status ?? 'todo'}`, 'executor: local', `test_cmd: ${t.test_cmd ?? 'node check.mjs'}`];
  if (t.depends_on) lines.push(`depends_on: [${t.depends_on.join(', ')}]`);
  lines.push('---', '', '## Obiettivo', '', `${t.title}.`, '');
  return lines.join('\n');
}

async function feature(root, slug, tasks) {
  await write(root, `.relay/features/${slug}/PLAN.md`, planText(slug));
  for (const t of tasks) await write(root, `.relay/features/${slug}/tasks/${t.file}`, taskText(slug, t));
}

test('REQ-RUN-005: ambiente filtrato con elenco chiuso', () => {
  const names = ['RELAY_PROBE_OK', 'RELAY_PROBE_TOKEN', 'FAKE_SCENARIO', 'NODE_PROBE_FLAG'];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.RELAY_PROBE_OK = 'x';
    process.env.RELAY_PROBE_TOKEN = 'y';
    process.env.FAKE_SCENARIO = 'ok';
    process.env.NODE_PROBE_FLAG = 'z';
    const env = filteredEnv({ env: { allow: ['FAKE_SCENARIO'] } }, { CI: '1' });
    assert.ok(Object.keys(env).some((key) => key.toLowerCase() === 'path'), 'PATH presente');
    assert.equal(env.RELAY_PROBE_OK, undefined, 'variabile non elencata esclusa');
    assert.equal(env.RELAY_PROBE_TOKEN, undefined, 'variabile con SECRET esclusa');
    assert.equal(env.FAKE_SCENARIO, 'ok', 'env.allow supera il filtro');
    assert.equal(env.NODE_PROBE_FLAG, 'z', 'NODE_* passa');
    assert.equal(env.CI, '1');
    assert.equal(env.PATHEXT, undefined, 'PATHEXT non è nell\'elenco');
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

test('REQ-ALG-060/061: lease con owner, since e scadenza', async () => {
  const dir = await tempDir('lease');
  const file = path.join(dir, 'task.md');
  await fs.writeFile(file, '---\nid: 1\nstatus: todo\n---\n\n## Obiettivo\n\nX.\n', 'utf8');
  await takeLease(file, 'todo');
  let data = parseFrontmatter(await fs.readFile(file, 'utf8')).data;
  assert.match(data.lease.owner, /:\d+$/);
  assert.equal(data.lease.from, 'todo');
  assert.ok(!leaseExpired(data.lease, DEFAULTS), 'lease vivo');
  await replaceField(file, 'lease', { owner: `${os.hostname()}:1`, since: new Date(Date.now() - 3600000).toISOString(), from: 'todo' });
  data = parseFrontmatter(await fs.readFile(file, 'utf8')).data;
  assert.ok(leaseExpired(data.lease, DEFAULTS), 'since più vecchio di leaseTimeoutMinutes');
  await replaceField(file, 'lease', { owner: `${os.hostname()}:2147483647`, since: new Date().toISOString(), from: 'todo' });
  data = parseFrontmatter(await fs.readFile(file, 'utf8')).data;
  assert.ok(leaseExpired(data.lease, DEFAULTS), 'processo non esistente');
});

test('REQ-RUN-046: dry-run stampa il piano senza effetti', async () => {
  const { root } = await project('dry');
  await fakePi(root);
  await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Titolo' }]);
  const config = fakeConfig(root);
  const { result } = await jsonRun(root, config, { dryRun: true });
  assert.equal(result.reason, 'dry_run');
  assert.equal(result.ref, 'cart/001');
  assert.ok(result.worktree.includes('001'));
  assert.ok(result.commands.some((c) => c.includes('pi.cmd')));
  assert.ok(result.commands.some((c) => c.includes('node check.mjs')));
  assert.ok(!existsSync(path.join(root, '.relay', 'features', 'cart', 'STATE.json')), 'nessun STATE.json');
  assert.ok(!existsSync(path.join(root, '.relay', 'stats', 'runs.jsonl')), 'nessun evento');
  const branches = await gitOut(root, ['branch', '--list']);
  assert.ok(!branches.includes('feature/cart'), 'nessun branch creato');
});

test('REQ-CLI: --max-tasks non valido è un errore di uso', async () => {
  const { root } = await project('usage');
  await assert.rejects(main(['run', '--max-tasks', 'x', '--root', root, '--json']), (error) => error.code === 'USAGE' && /max-tasks/.test(error.message));
});

test('REQ-RUN-002/003/004: server avviato, models.json scritto, server fermato', async () => {
  const { root } = await project('auto');
  await fakePi(root);
  const port = await freePort();
  await write(root, 'fake-server.mjs', FAKE_SERVER);
  const config = fakeConfig(root);
  config.local.modelId = 'auto';
  config.local.server = {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    autostart: true,
    exe: process.execPath,
    args: [path.join(root, 'fake-server.mjs'), String(port)],
    startTimeoutSeconds: 30,
  };
  const { result } = await jsonRun(root, config);
  assert.equal(result.reason, 'empty');
  const models = JSON.parse(await fs.readFile(path.join(root, '.relay', 'runtime', 'pi-agent', 'models.json'), 'utf8'));
  assert.equal(models.providers.local.baseUrl, `http://127.0.0.1:${port}/v1`);
  assert.equal(models.providers.local.models[0].id, 'auto-model');
  let up = true;
  for (let i = 0; i < 20 && up; i += 1) {
    up = await checkServer(config.local.server.baseUrl);
    if (up) await sleep(100);
  }
  assert.equal(up, false, 'server spento alla fine del comando');
});

test('S-04: run con 3 task e una dipendenza', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root, wtRoot } = await project('s04');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Aggiungi totale' },
      { file: '002.md', id: 2, title: 'Applica sconto', depends_on: [1] },
      { file: '003.md', id: 3, title: 'Mostra riepilogo' },
    ]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.reason, 'empty');
    assert.equal(result.merged, 3);
    assert.equal(result.attempts, 3);
    assert.equal(result.escalated, 0);
    for (const name of ['001.md', '002.md', '003.md']) {
      const data = await readTask(root, 'cart', name);
      assert.equal(data.status, 'merged');
      assert.equal(data.attempts, 1);
      assert.equal(data.lease ?? null, null);
      assert.equal(data.branch ?? null, null);
    }
    const list = await events(root);
    assert.deepEqual(list.filter((e) => e.event === 'merge').map((e) => e.task), ['cart/001', 'cart/002', 'cart/003']);
    const attempts = list.filter((e) => e.event === 'attempt');
    assert.equal(attempts.length, 3);
    for (const item of attempts) {
      assert.equal(item.passed, true);
      assert.equal(item.fail_reason, null);
      assert.equal(item.executor, 'local');
      assert.equal(item.model, 'fake-model');
      assert.equal(item.project, path.basename(root));
      assert.match(item.server_params_hash, /^[0-9a-f]{8}$/);
      assert.equal(typeof item.seconds, 'number');
    }
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '001')), 'worktree del task rimosso');
    assert.ok(existsSync(path.join(wtRoot, 'cart', '_feature')), 'worktree di integrazione presente');
    const models = JSON.parse(await fs.readFile(path.join(root, '.relay', 'runtime', 'pi-agent', 'models.json'), 'utf8'));
    assert.equal(models.providers.local.models[0].id, 'fake-model');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-05: run con successo al secondo tentativo', async () => {
  process.env.FAKE_SCENARIO = 'fail-once';
  const { root } = await project('s05');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Riprova' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1);
    assert.equal(result.attempts, 2);
    const attempts = (await events(root)).filter((e) => e.event === 'attempt');
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].attempt, 1);
    assert.equal(attempts[0].passed, false);
    assert.equal(attempts[0].fail_reason, 'gate:test');
    assert.equal(attempts[1].attempt, 2);
    assert.equal(attempts[1].passed, true);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'merged');
    assert.equal(data.attempts, 2);
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-06: run con escalation dopo 3 tentativi falliti', async () => {
  process.env.FAKE_SCENARIO = 'always-fail';
  const { root, wtRoot } = await project('s06');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Mai fatto' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.escalated, 1);
    assert.equal(result.attempts, 3);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'escalate');
    assert.equal(data.attempts, 3);
    assert.equal(data.lease ?? null, null);
    const list = await events(root);
    const attempts = list.filter((e) => e.event === 'attempt');
    assert.equal(attempts.length, 3);
    assert.ok(attempts.every((e) => e.fail_reason === 'gate:test'));
    const escalation = list.find((e) => e.event === 'escalation');
    assert.equal(escalation.attempts, 3);
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.equal(state.keys.task_escalated, 'task_escalated:cart/001');
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '001')), 'worktree del task rimosso');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-07: run con conflitto di merge', async () => {
  process.env.FAKE_SCENARIO = 'conflict';
  const { root, wtRoot } = await project('s07');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    // Il branch della feature modifica shared.txt; il branch del task parte dal commit base:
    // il primo merge entra in conflitto e il worktree viene ricreato dal branch aggiornato.
    await gitOut(root, ['checkout', '-b', 'feature/cart']);
    await write(root, 'shared.txt', 'feature-edit\n');
    await gitOut(root, ['commit', '-am', 'modifica della feature']);
    await gitOut(root, ['branch', 'task/cart-001', 'main']);
    await fs.appendFile(path.join(root, '.git', 'info', 'exclude'), '.relay-task/\n');
    await gitOut(root, ['worktree', 'add', path.join(wtRoot, 'cart', '001'), 'task/cart-001']);
    await gitOut(root, ['checkout', 'main']);
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Modifica condivisa' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1);
    assert.equal(result.attempts, 2);
    const list = await events(root);
    const attempts = list.filter((e) => e.event === 'attempt');
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].fail_reason, 'merge_conflict');
    assert.equal(attempts[1].passed, true);
    assert.equal(list.filter((e) => e.event === 'merge').length, 1);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'merged');
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '001')), 'worktree ricreato e rimosso dopo il merge');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-08: run con gate di integrazione rosso', async () => {
  process.env.FAKE_SCENARIO = 'break-integration';
  const { root, wtRoot } = await project('s08');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Ripulisci' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1);
    assert.equal(result.attempts, 2);
    const attempts = (await events(root)).filter((e) => e.event === 'attempt');
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].fail_reason, 'integration_gate');
    assert.equal(attempts[1].passed, true);
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged');
    assert.ok(!existsSync(path.join(wtRoot, 'cart', '_feature', 'broken.txt')), 'integrazione ripulita');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-09: run con backlog pieno e notifica una sola volta', async () => {
  const { root } = await project('s09');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Uno', status: 'merged' },
      { file: '002.md', id: 2, title: 'Due', status: 'merged' },
      { file: '003.md', id: 3, title: 'Tre' },
    ]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    config.backlogCap = 2;
    const first = await jsonRun(root, config);
    const second = await jsonRun(root, config);
    assert.equal(first.result.reason, 'backlog_full');
    assert.equal(second.result.reason, 'backlog_full');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.equal(state.keys.backlog_full, 'backlog_full:2');
    assert.equal(state.history.filter((item) => item.event === 'backlog_full').length, 1, 'notifica una sola volta');
    assert.equal((await readTask(root, 'cart', '003.md')).status, 'todo');
    assert.equal((await events(root)).length, 0, 'nessun task eseguito');
  } finally {
    await live.close();
  }
});

test('S-10: run con server non disponibile', async () => {
  const { root } = await project('s10');
  await fakePi(root);
  const port = await freePort();
  const config = fakeConfig(root);
  config.local.server = { baseUrl: `http://127.0.0.1:${port}/v1`, autostart: false, exe: null, args: [], startTimeoutSeconds: 5 };
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await assert.rejects(runCommand(root, config, { json: true }), (error) => {
      assert.equal(error.code, 'ENVIRONMENT');
      assert.match(error.message, /Server locale non raggiungibile/);
      return true;
    });
    assert.equal(process.exitCode, undefined, 'il codice 5 lo imposte il binario');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.equal(state.keys.server_down, 'server_down:');
    assert.match(state.history.find((item) => item.event === 'server_down').text, /Server locale non raggiungibile/);
    assert.equal((await events(root)).length, 0);
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
  const bin = path.resolve(import.meta.dirname, '..', 'bin', 'relay.mjs');
  await write(root, '.relay/config.json', JSON.stringify({ local: { server: { baseUrl: `http://127.0.0.1:${port}/v1`, autostart: false } } }));
  const failure = await exec(process.execPath, [bin, 'run', '--root', root], { cwd: root }).catch((error) => error);
  assert.equal(failure.code, 5);
  assert.match(String(failure.stderr), /Server locale non raggiungibile/);
});

test('S-11: run interrotto ripristina il task', async () => {
  process.env.FAKE_SCENARIO = 'slow';
  const { root, wtRoot } = await project('s11a');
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
    assert.ok(existsSync(marker), 'Pi è partito');
    const relayHandlers = process.listeners('SIGINT').filter((fn) => !baseListeners.includes(fn));
    assert.ok(relayHandlers.length >= 1, 'handler di interrupt installato');
    process.removeAllListeners('SIGINT');
    for (const fn of relayHandlers) process.on('SIGINT', fn);
    process.emit('SIGINT');
    const outcome = await running;
    assert.ok(!outcome.thrown, outcome.thrown?.message);
    assert.equal(outcome.reason, 'interrupted');
    assert.equal(process.exitCode, 130);
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'todo');
    assert.equal(data.lease ?? null, null);
    assert.equal(data.attempts ?? 0, 0);
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /interrupted/);
    assert.equal((await events(root)).filter((e) => e.event === 'attempt').length, 0, 'tentativo non contato');
  } finally {
    box.restore();
    process.exitCode = previousExit;
    process.removeAllListeners('SIGINT');
    for (const fn of baseListeners) process.on('SIGINT', fn);
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-11: recupero del lease al prossimo avvio', async () => {
  const { root } = await project('s11b');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Interrotto' }]);
    const file = path.join(root, '.relay', 'features', 'cart', 'tasks', '001.md');
    await replaceField(file, 'status', 'running');
    await replaceField(file, 'lease', { owner: `${os.hostname()}:2147483647`, since: new Date(Date.now() - 7200000).toISOString(), from: 'todo' });
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config, { maxTasks: 0 });
    assert.equal(result.reason, 'max_tasks');
    const data = parseFrontmatter(await fs.readFile(file, 'utf8')).data;
    assert.equal(data.status, 'todo');
    assert.equal(data.lease ?? null, null);
    assert.equal(data.attempts ?? 0, 0, 'recupero non conta come tentativo');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /lease_expired/);
    assert.equal((await events(root)).length, 0);
  } finally {
    await live.close();
  }
});
