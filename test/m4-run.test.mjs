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
import * as git from '../src/integrations/git.mjs';
import { reviewCommand } from '../src/cli/review.mjs';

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
} else if (scenario === 'silent-fail') {
  put('ok.txt', 'fatto');
  console.log('errore senza messaggio dell assistente');
  process.exit(1);
} else if (scenario === 'conn-refused') {
  put('.started', '');
  await new Promise((resolve) => setTimeout(resolve, 800));
  console.log('Error: connect ECONNREFUSED 127.0.0.1:9 (fetch failed)');
  process.exit(1);
} else if (scenario === 'no-change') {
  // nessuna modifica nel worktree: il commit non ha nulla da fare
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

test('REQ-CLI-008: --max-tasks non valido è un errore di uso', async () => {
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

test('S-04 REQ-RUN-040/REQ-STS-013: run con 3 task e una dipendenza', async () => {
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

test('S-05 REQ-RUN-030/REQ-RUN-031: run con successo al secondo tentativo', async () => {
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

test('S-06 REQ-RUN-043/REQ-RUN-030: run con escalation dopo 3 tentativi falliti', async () => {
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

test('S-07 REQ-RUN-041/REQ-GIT-030: run con conflitto di merge', async () => {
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

test('S-08 REQ-RUN-042/REQ-GIT-031: run con gate di integrazione rosso', async () => {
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

// REQ-GIT-032: ok.txt è già nel repository, così il gate del task passa senza
// modifiche, il commit non ha nulla da fare e il merge del branch non crea
// nessun commit: relay non deve registrare il HEAD come commit di merge.
test('REQ-GIT-032 REQ-REV-022: merge no-op non registra il HEAD come commit di merge', async () => {
  process.env.FAKE_SCENARIO = 'no-change';
  const { root } = await project('git032');
  await write(root, 'ok.txt', 'già presente\n');
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'ok già presente']);
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Nessuna modifica' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1, 'il task passa a merged');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| merged \| Nessun commit di merge/, 'REQ-GIT-032: riga di LOG.md senza hash');
    assert.doesNotMatch(log, /\| cart\/001 \| merged \| Commit di merge [0-9a-f]+/, 'REQ-GIT-032: il HEAD non viene registrato');
    const merges = (await events(root)).filter((event) => event.event === 'merge');
    assert.equal(merges.length, 1, 'evento merge registrato');
    assert.equal(merges[0].commit, null, 'REQ-GIT-032: evento merge con commit nullo');
    const subjects = await gitOut(root, ['log', '--all', '--format=%s']);
    assert.ok(!subjects.includes('merge task cart/001'), 'REQ-GIT-032: nessun commit di merge creato');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged', 'stato del task invariato');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

// REQ-RUN-048: i numeri di tentativo ripartono da 1 a ogni ciclo, così i log del
// ciclo precedente vengono ruotati invece di restare i più recenti da leggere.
test('REQ-RUN-048: il ciclo locale ruota i log del ciclo precedente', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('run048');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale' }]);
    await write(root, '.relay/features/cart/logs/001/attempt-3.gates.log', 'PRE-FIX gate rosso al tentativo 3');
    await write(root, '.relay/features/cart/logs/001/attempt-3.pi.jsonl', '{"turn_end":true}');
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1);
    const logDir = path.join(root, '.relay', 'features', 'cart', 'logs', '001');
    const names = (await fs.readdir(logDir)).sort();
    assert.ok(names.includes('attempt-3.gates.log.old'), 'REQ-RUN-048: log del ciclo precedente ruotato');
    assert.ok(!names.includes('attempt-3.gates.log'), 'REQ-RUN-048: nessun log vecchio leggibile');
    assert.ok(names.includes('attempt-3.pi.jsonl'), 'REQ-RUN-048: gli altri file restano invariati');
    const fresh = await fs.readFile(path.join(logDir, 'attempt-1.gates.log'), 'utf8');
    assert.ok(fresh.length > 0 && !fresh.includes('PRE-FIX'), 'REQ-RUN-048: log del ciclo corrente senza contenuto vecchio');
  } finally {
    await live.close();
    delete process.env.FAKE_SCENARIO;
  }
});

test('S-09 REQ-ALG-031/REQ-NTF-006: run con backlog pieno e notifica una sola volta', async () => {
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

test('S-10 REQ-RUN-012: run con server non disponibile', async () => {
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
      assert.ok(error.message.includes(`http://127.0.0.1:${port}/v1`), 'il messaggio indica il baseUrl');
      assert.match(error.message, /Avvialo manualmente/);
      assert.doesNotMatch(error.message, /Avvialo con/);
      return true;
    });
    assert.equal(process.exitCode, undefined, 'il codice 5 lo imposte il binario');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.equal(state.keys.server_down, 'server_down:');
    const notifica = state.history.find((item) => item.event === 'server_down').text;
    assert.match(notifica, /Server locale non raggiungibile/);
    assert.doesNotMatch(notifica, /configura local\.server\.exe/);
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
  assert.match(String(failure.stderr), /Avvialo manualmente/);
  await write(root, '.relay/config.json', JSON.stringify({ local: { server: { baseUrl: `http://127.0.0.1:${port}/v1`, autostart: false, exe: 'llama.exe', args: ['serve'] } } }));
  const withExe = await exec(process.execPath, [bin, 'run', '--root', root], { cwd: root }).catch((error) => error);
  assert.equal(withExe.code, 5);
  assert.match(String(withExe.stderr), /Avvialo con: llama\.exe serve/);
  await write(root, '.relay/config.json', JSON.stringify({ local: { server: { baseUrl: `http://127.0.0.1:${port}/v1`, autostart: true } } }));
  const autoNoExe = await exec(process.execPath, [bin, 'run', '--root', root], { cwd: root }).catch((error) => error);
  assert.equal(autoNoExe.code, 5);
  assert.match(String(autoNoExe.stderr), /local\.server\.exe mancante/);
});

test('S-11 REQ-RUN-044 REQ-SEC-002: run interrotto ripristina il task', async () => {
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
    assert.ok(!existsSync(path.join(root, '.started')), 'REQ-SEC-002: Pi non gira nella cartella principale');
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

// REQ-UX-050/REQ-UX-052: senza TTY il reporter scrive solo righe normali di
// fase e una riga permanente di esito, mai \r né ANSI.
test('S-12 REQ-UX-050 REQ-UX-052: run senza TTY scrive fasi ed esito senza righe vive', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('s12');
  await fakePi(root);
  const live = await startFakeServer();
  const box = capture();
  const writes = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => { writes.push(String(chunk)); return true; };
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Totale' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const summary = await runCommand(root, config, {});
    assert.equal(summary.merged, 1, 'task unito al primo tentativo');
    const text = writes.join('');
    assert.match(text, /Pi in esecuzione/, 'REQ-UX-050: fase Pi visibile');
    assert.match(text, /gate: test/, 'REQ-UX-050: fase gate visibile');
    assert.match(text, /merge in corso/, 'REQ-UX-050: fase merge visibile');
    assert.match(text, /\[ok\] cart\/001/, 'REQ-UX-051: riga permanente di esito');
    assert.doesNotMatch(text, /\r/, 'REQ-UX-052: nessun \\r');
    assert.doesNotMatch(text, /\x1b\[/, 'REQ-UX-052: nessun ANSI');
    assert.doesNotMatch(text, /\d\d:\d\d/, 'REQ-UX-052: nessun timer');
  } finally {
    process.stderr.write = original;
    box.restore();
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

// REQ-UX-053: l'interruzione ferma il timer della riga live e la chiude con un
// newline prima del messaggio di uscita. REQ-UX-051: resta la riga di esito.
test('S-11b REQ-UX-051 REQ-UX-053: SIGINT ferma il timer, chiude la riga live e lascia l esito interrotto', async () => {
  process.env.FAKE_SCENARIO = 'slow';
  const { root, wtRoot } = await project('s11c');
  await fakePi(root);
  const live = await startFakeServer();
  const baseListeners = process.listeners('SIGINT');
  const box = capture();
  const writes = [];
  const original = process.stderr.write;
  const previousExit = process.exitCode;
  const hadNoColor = 'NO_COLOR' in process.env;
  const noColor = process.env.NO_COLOR;
  process.exitCode = undefined;
  delete process.env.NO_COLOR;
  // Finto TTY: il reporter attiva colore, riga live e timer.
  Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
  process.stderr.write = (chunk, ...rest) => { writes.push(String(chunk)); return true; };
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lungo' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const running = runCommand(root, config, {}).catch((error) => ({ thrown: error }));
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
    const text = writes.join('');
    assert.match(text, /\r/, 'REQ-UX-053: riga live attiva con colore');
    assert.match(text, /Pi in esecuzione/, 'REQ-UX-053: fase visibile');
    assert.match(text, /\x1b\[2K/, 'REQ-UX-053: riga pulita prima dell uscita');
    assert.match(text, /cart\/001 \(interrotto\)/, 'REQ-UX-051: riga di esito permanente con la nota interrotto');
    const settled = writes.length;
    await sleep(150);
    assert.equal(writes.length, settled, 'REQ-UX-053: il timer non scrive più dopo finish');
  } finally {
    process.stderr.write = original;
    delete process.stderr.isTTY;
    box.restore();
    process.exitCode = previousExit;
    process.removeAllListeners('SIGINT');
    for (const fn of baseListeners) process.on('SIGINT', fn);
    await live.close();
    delete process.env.FAKE_SCENARIO;
    if (hadNoColor) process.env.NO_COLOR = noColor;
  }
});

test('S-11 REQ-ALG-062/REQ-ALG-063 REQ-ERR-003: recupero del lease al prossimo avvio', async () => {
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

// Repository git senza identità configurata (globale esclusa dal repo).
async function plainRepo(name) {
  const root = await tempDir(name);
  await gitOut(root, ['init', '-b', 'main']);
  return root;
}

test('REQ-RUN-001: il ciclo locale non chiama mai il cloud', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('run001');
  await fakePi(root);
  const marker = path.join(root, 'oc-called.txt');
  await write(root, 'fake-oc-marker.mjs',
    `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(marker)}, 'chiamato');\nconsole.log('opencode 0.0.0-fake');\nprocess.exit(0);\n`);
  const ocCmd = path.join(root, 'bin', 'opencode.cmd');
  await fs.mkdir(path.dirname(ocCmd), { recursive: true });
  await fs.writeFile(ocCmd, `@"${process.execPath}" "${path.join(root, 'fake-oc-marker.mjs')}" %*\r\n`, 'utf8');
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Locale' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    config.cloud.opencodeCommand = ocCmd;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1, 'task locale completato');
    assert.ok(!existsSync(marker), 'REQ-RUN-001: il cloud non è mai stato chiamato');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-010: --max-tasks ferma il ciclo dopo il primo task', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('run010');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [
      { file: '001.md', id: 1, title: 'Primo' },
      { file: '002.md', id: 2, title: 'Secondo' },
      { file: '003.md', id: 3, title: 'Terzo' },
    ]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config, { maxTasks: 1 });
    assert.equal(result.executed, 1, 'REQ-RUN-010: un solo task eseguito');
    assert.equal(result.merged, 1);
    assert.equal(result.reason, 'max_tasks');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'merged');
    assert.equal((await readTask(root, 'cart', '002.md')).status, 'todo', 'gli altri restano in coda');
    assert.equal((await readTask(root, 'cart', '003.md')).status, 'todo');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-011: eventi di notifica quando non c\'è lavoro', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('run011');
  await fakePi(root);
  const live = await startFakeServer();
  const planFile = path.join(root, '.relay', 'features', 'cart', 'PLAN.md');
  const taskFile = path.join(root, '.relay', 'features', 'cart', 'tasks', '001.md');
  const masterFile = path.join(root, '.relay', 'masterplans', 'demo.yaml');
  const writePlan = (status) => fs.writeFile(planFile, [
    '---', 'feature: cart', 'title: "Carrello"', `status: ${status}`, 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Criterio', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Completare il piano.', '',
  ].join('\n'), 'utf8');
  const writeMaster = (status) => fs.writeFile(masterFile,
    `prd: demo\ntitle: Demo\nstatus: ${status}\nsources: []\nfeatures:\n  - slug: cart\n`, 'utf8');
  const keys = async () => JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8')).keys;
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Fatto', status: 'merged' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;

    // 1. masterplan in draft → masterplan_approval
    await writeMaster('draft');
    await jsonRun(root, config);
    assert.ok((await keys()).masterplan_approval, 'REQ-RUN-011: masterplan_approval');

    // 2. piano in draft → plan_approval
    await writeMaster('approved');
    await writePlan('draft');
    await jsonRun(root, config);
    let state = await keys();
    assert.ok(state.plan_approval, 'REQ-RUN-011: plan_approval');
    assert.ok(!state.masterplan_approval, 'chiave inattiva cancellata');

    // 3. task paused → waiting_cloud
    await writePlan('approved');
    await replaceField(taskFile, 'status', 'paused');
    await jsonRun(root, config);
    state = await keys();
    assert.ok(state.waiting_cloud, 'REQ-RUN-011: waiting_cloud');
    assert.ok(!state.plan_approval);

    // 4. tutti i task approved → feature_ready_to_close
    await replaceField(taskFile, 'status', 'approved');
    await jsonRun(root, config);
    state = await keys();
    assert.ok(state.feature_ready_to_close, 'REQ-RUN-011: feature_ready_to_close');
    assert.ok(!state.waiting_cloud);

    // 5. nessuna condizione → coda vuota
    await replaceField(taskFile, 'status', 'merged');
    const box = capture();
    const previousExit = process.exitCode;
    process.exitCode = undefined;
    try { await runCommand(root, config); } finally { box.restore(); process.exitCode = previousExit; }
    assert.ok(box.out.some((line) => line.includes('Coda vuota')), 'REQ-RUN-011: nessuna condizione → coda vuota');
    state = await keys();
    assert.ok(!state.feature_ready_to_close, 'nessuna chiave attiva');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-020 REQ-GIT-010 REQ-GIT-040: esecuzione del task con branch, STATE e commit', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root, wtRoot } = await project('run020');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Aggiungi totale' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.merged, 1);
    // REQ-GIT-010: branch della feature, worktree di integrazione e STATE.json.
    const branches = await gitOut(root, ['branch', '--list', 'feature/cart']);
    assert.ok(branches.includes('feature/cart'), 'REQ-GIT-010: branch della feature creato');
    assert.ok(existsSync(path.join(wtRoot, 'cart', '_feature', '.git')), 'REQ-GIT-010: worktree di integrazione');
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'STATE.json'), 'utf8'));
    assert.equal(state.baseBranch, 'main');
    assert.match(state.baseCommit, /^[0-9a-f]{7,}$/);
    assert.equal(state.featureBranch, 'feature/cart');
    assert.equal(state.phase, 'executing');
    assert.equal(state.learningsApproved, false);
    assert.ok(state.startedAt, 'REQ-RUN-020.1: STATE.json con i campi della sezione 9.9');
    // REQ-RUN-020.2: lease e running.
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| running \|/, 'REQ-RUN-020.2: task a running');
    // Tentativo: output dei gate salvato.
    const gates = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'logs', '001', 'attempt-1.gates.log'), 'utf8');
    assert.ok(gates.length > 0, 'REQ-RUN-020: esito del gate nel log del tentativo');
    // REQ-GIT-040: commit con riferimento e titolo.
    const subjects = await gitOut(root, ['log', '--all', '--format=%s']);
    assert.ok(subjects.includes('task cart/001: Aggiungi totale'), 'REQ-GIT-040: commit del task');
    assert.ok(subjects.includes('merge task cart/001'), 'REQ-GIT-040: commit di merge');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-032: superato il limite di tempo il tentativo va in escalate', async () => {
  process.env.FAKE_SCENARIO = 'slow';
  const { root } = await project('run032t');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Lento' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    config.local.taskTimeoutSeconds = 1;
    const { result } = await jsonRun(root, config);
    assert.equal(result.escalated, 1, 'REQ-RUN-032: escalation dopo i tentativi');
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'escalate');
    assert.equal(data.attempts, 3, 'maxRetries più 1');
    const attempts = (await events(root)).filter((event) => event.event === 'attempt');
    assert.equal(attempts.length, 3);
    assert.ok(attempts.every((event) => event.fail_reason === 'timeout'), 'REQ-RUN-032: fallito per timeout');
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| escalated \|/);
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-032: Pi con codice diverso da 0 e senza assistente va in escalate', async () => {
  process.env.FAKE_SCENARIO = 'silent-fail';
  const { root } = await project('run032s');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Zitto' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    assert.equal(result.escalated, 1, 'REQ-RUN-032: escalation');
    const attempts = (await events(root)).filter((event) => event.event === 'attempt');
    assert.equal(attempts.length, 3);
    assert.ok(attempts.every((event) => event.fail_reason === 'pi_error'), 'REQ-RUN-032: nessun messaggio dell\'assistente');
    assert.equal((await readTask(root, 'cart', '001.md')).status, 'escalate');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-033: server non risponde durante il task, ciclo fermato con codice 5', async () => {
  process.env.FAKE_SCENARIO = 'conn-refused';
  const { root, wtRoot } = await project('run033');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Connessione' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const running = jsonRun(root, config);
    const marker = path.join(wtRoot, 'cart', '001', '.started');
    const deadline = Date.now() + 30000;
    while (!existsSync(marker) && Date.now() < deadline) await sleep(100);
    assert.ok(existsSync(marker), 'Pi è partito');
    await live.close();
    const { result, exitCode } = await running;
    assert.equal(result.reason, 'server_down', 'REQ-RUN-033: ciclo fermato');
    assert.equal(exitCode, 5, 'REQ-RUN-033: codice di uscita 5');
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'todo', 'REQ-RUN-033: stato from del lease');
    assert.equal(data.attempts ?? 0, 0, 'REQ-RUN-033: tentativo non contato');
    assert.equal(data.lease ?? null, null);
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| server_down \|/);
    const state = JSON.parse(await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8'));
    assert.ok(state.keys.server_down, 'REQ-RUN-033: notifica server_down');
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-RUN-034: il secondo tentativo riparte dal lavoro del primo', async () => {
  process.env.FAKE_SCENARIO = 'fail-once';
  const { root } = await project('run034');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Riprova' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result } = await jsonRun(root, config);
    // Se il worktree fosse stato azzerato, il secondo tentativo troverebbe di nuovo il gate rosso.
    assert.equal(result.merged, 1, 'REQ-RUN-034: merge al secondo tentativo');
    assert.equal(result.attempts, 2);
    const attempts = (await events(root)).filter((event) => event.event === 'attempt');
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].passed, false);
    assert.equal(attempts[0].fail_reason, 'gate:test');
    assert.equal(attempts[1].passed, true);
    assert.equal((await readTask(root, 'cart', '001.md')).attempts, 2);
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-GIT-001: git senza shell, GIT_TERMINAL_PROMPT=0 e versione minima', async () => {
  const { root } = await project('gitver');
  const config = fakeConfig(root);
  const version = await git.verifyRepository(root, config);
  const found = /(\d+)\.(\d+)/.exec(version);
  assert.ok(found, `versione riconosciuta: ${version}`);
  const major = Number(found[1]);
  const minor = Number(found[2]);
  assert.ok(major > 2 || (major === 2 && minor >= 30), `REQ-GIT-001: versione ${version} >= 2.30`);
  const src = await fs.readFile(path.resolve(import.meta.dirname, '..', 'src', 'integrations', 'git.mjs'), 'utf8');
  assert.ok(!src.includes('shell: true'), 'REQ-GIT-001: nessuna shell');
  assert.ok(src.includes("spawn('git', args"), 'REQ-GIT-001: argomenti in lista');
  assert.ok(src.includes("GIT_TERMINAL_PROMPT: '0'"), 'REQ-GIT-001: GIT_TERMINAL_PROMPT=0');
});

test('REQ-GIT-002: identità mancante, commit con relay', async () => {
  const root = await plainRepo('noidentity');
  await gitOut(root, ['config', 'user.name', '']);
  await gitOut(root, ['config', 'user.email', '']);
  await write(root, 'file.txt', 'prima\n');
  await gitOut(root, ['add', '-A']);
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const sha = await git.commit(root, 'primo commit', config);
  assert.match(sha, /^[0-9a-f]{7,}$/, 'REQ-GIT-002: commit creato');
  assert.equal((await gitOut(root, ['log', '-1', '--format=%an'])).trim(), 'relay');
  assert.equal((await gitOut(root, ['log', '-1', '--format=%ae'])).trim(), 'relay@localhost');
});

test('REQ-GIT-003: commit con --no-verify quando git.noVerify è vero', async () => {
  const root = await plainRepo('hook');
  await gitOut(root, ['config', 'user.name', 'test']);
  await gitOut(root, ['config', 'user.email', 'test@localhost']);
  await write(root, 'file.txt', 'base\n');
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'base']);
  // Il hook blocca ogni commit: prova che funziona davvero.
  await write(root, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
  await write(root, 'file.txt', 'senza relay\n');
  await gitOut(root, ['add', '-A']);
  await assert.rejects(gitOut(root, ['commit', '-m', 'hook check']), 'il pre-commit è attivo');
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  await git.commit(root, 'con noVerify', config);
  const subjects = await gitOut(root, ['log', '--format=%s']);
  assert.ok(subjects.includes('con noVerify'), 'REQ-GIT-003: --no-verify supera il hook');
  await write(root, 'file.txt', 'senza noVerify\n');
  await gitOut(root, ['add', '-A']);
  await assert.rejects(git.commit(root, 'senza noVerify', { ...config, git: { noVerify: false } }),
    'REQ-GIT-003: senza noVerify il hook blocca');
});

test('REQ-GIT-011: worktree.baseDir auto è il padre della cartella principale', () => {
  const root = path.join(os.tmpdir(), 'relay-progetto');
  assert.equal(
    git.worktreeRoot(root, { worktree: { baseDir: 'auto' } }),
    path.join(path.dirname(root), '.relay-worktrees', path.basename(root)),
    'REQ-GIT-011: percorso auto',
  );
  assert.equal(
    git.worktreeRoot(root, { worktree: { baseDir: 'altrove' } }),
    path.resolve(root, 'altrove'),
    'REQ-GIT-011: percorso esplicito',
  );
});

test('REQ-GIT-020: worktree del task con exclude, copyFiles e riuso', async () => {
  const { root } = await project('gitwt');
  const config = fakeConfig(root);
  config.worktree.copyFiles = ['shared.txt'];
  await gitOut(root, ['branch', 'feature/cart']);
  const first = await git.createTaskWorktree(root, config, { feature: 'cart', id: '001', featureBranch: 'feature/cart' });
  assert.equal(first.branch, 'task/cart-001', 'REQ-GIT-020: branch task/<feature>-<id>');
  assert.ok(existsSync(path.join(first.dir, '.git')));
  assert.ok(existsSync(path.join(first.dir, 'shared.txt')), 'REQ-GIT-020: copyFiles copiati');
  const exclude = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf8');
  assert.ok(exclude.split(/\r?\n/).includes('.relay-task/'), 'REQ-GIT-020: .relay-task/ in exclude');
  const again = await git.createTaskWorktree(root, config, { feature: 'cart', id: '001', featureBranch: 'feature/cart' });
  assert.equal(again.dir, first.dir, 'REQ-GIT-020: worktree riusato');
  // Branch stale senza cartella: viene rimosso e ricreato dal branch della feature.
  await write(root, 'altro.txt', 'x\n');
  await gitOut(root, ['add', '-A']);
  await gitOut(root, ['commit', '-m', 'altro']);
  await gitOut(root, ['branch', 'task/cart-002']);
  const recreated = await git.createTaskWorktree(root, config, { feature: 'cart', id: '002', featureBranch: 'feature/cart' });
  assert.ok(existsSync(path.join(recreated.dir, '.git')), 'REQ-GIT-020: cartella ricreata');
  const tip = (await gitOut(root, ['rev-parse', 'task/cart-002'])).trim();
  const featureTip = (await gitOut(root, ['rev-parse', 'feature/cart'])).trim();
  assert.equal(tip, featureTip, 'REQ-GIT-020: branch ricreato dal branch della feature');
});

test('REQ-GIT-021: rimozione del worktree e del branch nell\'ordine', async () => {
  const { root } = await project('gitrm');
  const config = fakeConfig(root);
  await gitOut(root, ['branch', 'feature/cart']);
  const wt = await git.createTaskWorktree(root, config, { feature: 'cart', id: '001', featureBranch: 'feature/cart' });
  await git.removeTaskWorktree(root, config, 'cart', '001');
  assert.ok(!existsSync(wt.dir), 'REQ-GIT-021: cartella rimossa');
  const branches = await gitOut(root, ['branch', '--list', 'task/cart-001']);
  assert.ok(!branches.includes('task/cart-001'), 'REQ-GIT-021: branch rimosso');
  const list = (await gitOut(root, ['worktree', 'list'])).replace(/\\/g, '/');
  assert.ok(!list.includes('cart/001'), 'REQ-GIT-021: worktree non più elencato');
  const src = await fs.readFile(path.resolve(import.meta.dirname, '..', 'src', 'integrations', 'git.mjs'), 'utf8');
  const remove = src.indexOf("['worktree', 'remove', '--force'");
  const del = src.indexOf("['branch', '-D'");
  const prune = src.indexOf("['worktree', 'prune']");
  assert.ok(remove >= 0 && remove < del && del < prune, 'REQ-GIT-021: ordine remove, branch -D, prune');
});

test('REQ-ERR-002: eccezione non prevista ripristina il task', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('err002');
  await fakePi(root);
  const live = await startFakeServer();
  const box = capture();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'Rottura' }]);
    await write(root, '.relay/roles/developer.md', '# Sviluppatore\n\n{{SEGNAPOSTO_INESISTENTE}}\n');
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    await assert.rejects(runCommand(root, config, { json: true }), (error) => {
      assert.match(error.message, /SEGNAPOSTO_INESISTENTE|segnaposto/i, 'eccezione non prevista dal prompt');
      return true;
    });
    const data = await readTask(root, 'cart', '001.md');
    assert.equal(data.status, 'todo', 'REQ-ERR-002: riportato allo stato from');
    assert.equal(data.lease ?? null, null, 'REQ-ERR-002: lease tolto');
    assert.equal(data.attempts ?? 0, 0);
    const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
    assert.match(log, /\| cart\/001 \| failed \|/, 'REQ-ERR-002: riga failed nel LOG');
  } finally {
    box.restore();
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-SEC-006: l\'output del gate rosso resta nei log del tentativo', async () => {
  process.env.FAKE_SCENARIO = 'ok';
  const { root } = await project('sec006');
  await fakePi(root);
  const live = await startFakeServer();
  try {
    const marker = 'TOKEN_SEGRETO_GATE_123';
    await feature(root, 'cart', [{
      file: '001.md', id: 1, title: 'Segreto',
      test_cmd: `node -e "console.log('${marker}'); process.exit(1)"`,
    }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    const { result, out } = await jsonRun(root, config);
    assert.equal(result.escalated, 1, 'gate rosso per tutti i tentativi');
    const gates = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'logs', '001', 'attempt-1.gates.log'), 'utf8');
    assert.ok(gates.includes(marker), 'REQ-SEC-006: marker nel log del gate');
    const runs = await fs.readFile(path.join(root, '.relay', 'stats', 'runs.jsonl'), 'utf8');
    assert.ok(!runs.includes(marker), 'REQ-SEC-006: nessun marker nelle statistiche');
    const notify = await fs.readFile(path.join(root, '.relay', 'notify-state.json'), 'utf8');
    assert.ok(!notify.includes(marker), 'REQ-SEC-006: nessun marker nelle notifiche');
    assert.ok(!out.includes(marker), 'REQ-SEC-006: nessun marker nell\'output');
    const attention = path.join(root, '.relay', 'ATTENZIONE.md');
    if (existsSync(attention)) {
      assert.ok(!(await fs.readFile(attention, 'utf8')).includes(marker), 'REQ-SEC-006: nessun marker in ATTENZIONE.md');
    }
  } finally {
    delete process.env.FAKE_SCENARIO;
    await live.close();
  }
});

test('REQ-ERR-004: il worktree di un task paused non viene mai cancellato', async () => {
  const { root } = await project('err004');
  await fakePi(root);
  const ocScript = path.join(root, 'fake-opencode.mjs');
  await write(root, 'fake-opencode.mjs', "console.log('opencode 0.0.0-fake');\nprocess.exit(0);\n");
  const ocCmd = path.join(root, 'bin', 'opencode.cmd');
  await fs.mkdir(path.dirname(ocCmd), { recursive: true });
  await fs.writeFile(ocCmd, `@"${process.execPath}" "${ocScript}" %*\r\n`, 'utf8');
  const live = await startFakeServer();
  try {
    await feature(root, 'cart', [{ file: '001.md', id: 1, title: 'In attesa', status: 'paused' }]);
    const config = fakeConfig(root);
    config.local.server.baseUrl = live.baseUrl;
    config.cloud.opencodeCommand = ocCmd;
    await gitOut(root, ['branch', 'feature/cart']);
    const wt = await git.createTaskWorktree(root, config, { feature: 'cart', id: '001', featureBranch: 'feature/cart' });
    assert.ok(existsSync(wt.dir), 'worktree del task creato');
    const box = capture();
    const previousExit = process.exitCode;
    process.exitCode = undefined;
    try {
      await runCommand(root, config, { json: true });
      assert.ok(existsSync(wt.dir), 'REQ-ERR-004: run non cancella il worktree paused');
      await reviewCommand(root, config, { dryRun: true });
      assert.ok(existsSync(wt.dir), 'REQ-ERR-004: review dry-run non cancella il worktree paused');
    } finally {
      box.restore();
      process.exitCode = previousExit;
    }
    const branches = await gitOut(root, ['branch', '--list', 'task/cart-001']);
    assert.ok(branches.includes('task/cart-001'), 'REQ-ERR-004: branch del task intatto');
  } finally {
    await live.close();
  }
});
