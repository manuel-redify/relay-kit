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
import { main } from '../src/cli/router.mjs';
import { runCommand } from '../src/runner/run.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { statsCommand } from '../src/stats/stats.mjs';

const exec = promisify(execFile);
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m7-${name}-`));
  roots.push(dir);
  return dir;
}

async function write(root, rel, content) {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

async function gitOut(cwd, args) {
  const { stdout } = await exec('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout;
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

async function jsonMain(args) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await main(args);
    const out = box.out.join('\n');
    return { result: JSON.parse(out), out, err: box.err.join('\n'), exitCode: process.exitCode };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

async function jsonStats(root, config, opts = {}) {
  const box = capture();
  try {
    const result = await statsCommand(root, config, { json: true, ...opts });
    return { result, out: box.out.join('\n'), err: box.err.join('\n') };
  } finally {
    box.restore();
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

async function seed(root, list) {
  await write(root, '.relay/stats/runs.jsonl', `${list.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

// Repository git con le cartelle che relay init crea.
async function project(name) {
  const root = await tempDir(name);
  await gitOut(root, ['init', '-b', 'main']);
  await gitOut(root, ['config', 'user.name', 'test']);
  await gitOut(root, ['config', 'user.email', 'test@localhost']);
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  return root;
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const FAKE_SERVER = `import http from 'node:http';
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/v1/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
  if (req.url === '/models' || req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'auto-model' }] })); return; }
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}');
}).listen(port, '127.0.0.1');
`;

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

// ---- costrutti degli eventi (REQ-STS-011/012) ----

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
let seq = 0;
const iso = () => new Date(T0 + (seq++) * 60000).toISOString();
const featureOf = (ref) => ref.split('/')[0];

function localAttempt(ref, attempt, passed, opts = {}) {
  return {
    ts: opts.ts ?? iso(), event: 'attempt', project: 'relay-test', feature: featureOf(ref), task: ref,
    executor: 'local', model: opts.model ?? 'm1', server_params_hash: opts.hash ?? 'abcd1234',
    attempt, passed, fail_reason: passed ? null : 'gate:test',
    tokens_in: opts.tokens_in ?? 11, tokens_out: opts.tokens_out ?? 0, cache_read: 0,
    seconds: opts.seconds ?? 1, tok_per_s: opts.tok_per_s ?? null, turns: 3,
  };
}

function escalationEvent(ref, attempts) {
  return { ts: iso(), event: 'escalation', project: 'relay-test', feature: featureOf(ref), task: ref, attempts };
}

function verdictEvent(ref, verdict, blocking, minor, round = 0) {
  return {
    ts: iso(), event: 'review_verdict', project: 'relay-test', feature: featureOf(ref), task: ref,
    verdict, blocking, minor, round, executed_by: 'cloud',
  };
}

function quotaEvent(model) {
  return { ts: iso(), event: 'quota_interruption', project: 'relay-test', feature: null, task: null, model };
}

function cloudAttempt(ref, tokensIn, tokensOut) {
  return {
    ts: iso(), event: 'attempt', project: 'relay-test', feature: featureOf(ref), task: ref,
    executor: 'cloud', model: 'cloud-model', server_params_hash: null, attempt: 1, passed: true,
    fail_reason: null, tokens_in: tokensIn, tokens_out: tokensOut, cache_read: null,
    seconds: 30, tok_per_s: null, turns: null,
  };
}

// Quattro task locali nel gruppo `m1|abcd1234` e uno in `m2|ffff0000`.
function metricsEvents() {
  return [
    localAttempt('cart/001', 1, true, { seconds: 10, tokens_out: 500, tok_per_s: 20 }),
    localAttempt('cart/002', 1, false, { seconds: 5, tokens_out: 50, tok_per_s: 5 }),
    localAttempt('cart/002', 2, true, { seconds: 7, tokens_out: 300, tok_per_s: 30 }),
    localAttempt('cart/003', 1, false, { seconds: 3, tokens_out: 200, tok_per_s: 15 }),
    localAttempt('cart/003', 2, false, { seconds: 4, tokens_out: 120, tok_per_s: 12 }),
    localAttempt('cart/003', 3, false, { seconds: 5, tokens_out: 130, tok_per_s: 13 }),
    escalationEvent('cart/003', 3),
    localAttempt('cart/004', 1, false, { seconds: 8, tokens_out: 150, tok_per_s: 25 }),
    verdictEvent('cart/001', 'approve', 0, 0),
    verdictEvent('cart/002', 'changes', 2, 0),
    verdictEvent('cart/002', 'approve', 0, 1),
    verdictEvent('cart/004', 'approve', 0, 0),
    quotaEvent('m1'),
    cloudAttempt('cart/002', 1000, 500),
    localAttempt('alt/001', 1, true, { model: 'm2', hash: 'ffff0000', seconds: 2, tokens_out: 10, tok_per_s: 5 }),
  ];
}

// Finestra di `tasks` task avviati in locale: `escalated` con evento di escalation.
function windowEvents({ tasks = 12, escalated = 6, passed = 4 } = {}) {
  const list = [];
  for (let i = 1; i <= tasks; i += 1) {
    const ref = `cart/${String(i).padStart(3, '0')}`;
    list.push(localAttempt(ref, 1, i <= passed, { seconds: 10, tokens_out: 200, tok_per_s: 20 }));
    if (i <= escalated) list.push(escalationEvent(ref, 3));
  }
  return list;
}

function fileConfig() {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.notify = ['file'];
  return config;
}

// ---- metriche ----

test('REQ-STS-020: metriche per gruppo e tabella per gruppo', async () => {
  const root = await tempDir('metrics');
  await seed(root, metricsEvents());
  const { result } = await jsonMain(['stats', '--root', root, '--json']);
  assert.equal(result.evaluated, false, 'finestra sotto la metà: nessuna valutazione');
  assert.equal(result.alarm, null);
  const first = result.groups.find((group) => group.key === 'm1|abcd1234');
  assert.ok(first, 'gruppo m1 trovato');
  assert.equal(first.model, 'm1');
  assert.equal(first.serverParamsHash, 'abcd1234');
  assert.equal(first.started, 4);
  assert.equal(first.firstPass, 0.25, 'REQ-STS-020: pass al primo tentativo');
  assert.equal(first.retryPass, 0.25, 'REQ-STS-020: pass dopo retry');
  assert.equal(first.escalationRate, 0.25, 'REQ-STS-020: tasso di escalation');
  assert.equal(first.rejectionRate, 0.3333, 'REQ-STS-020: tasso di rigetto in review');
  assert.equal(first.medianSeconds, 11, 'REQ-STS-020: mediana dei secondi per task');
  assert.equal(first.medianTokPerS, 17.5, 'REQ-STS-020: mediana dei token al secondo');
  assert.equal(first.quotaInterruptions, 1, 'REQ-STS-020: interruzioni per quota');
  assert.equal(first.cloudTokensPerApproved, 500, 'REQ-STS-020: token cloud per task approvato');
  const second = result.groups.find((group) => group.key === 'm2|ffff0000');
  assert.ok(second, 'gruppo m2 trovato');
  assert.equal(second.started, 1);
  assert.equal(second.firstPass, 1);
  assert.equal(second.rejectionRate, null, 'nessun verdetto: valore nullo');
  assert.equal(second.medianTokPerS, null, 'tokens_out sotto 100: valore nullo');
  assert.equal(second.quotaInterruptions, 0);
  assert.equal(second.cloudTokensPerApproved, null, 'nessun task approvato: valore nullo');

  const box = capture();
  try { await main(['stats', '--root', root]); } finally { box.restore(); }
  const text = box.out.join('\n');
  assert.match(text, /Gruppo m1\|abcd1234/, 'REQ-STS-021: tabella per gruppo');
  assert.match(text, /Pass al primo tentativo: 0\.25/);
  assert.match(text, /Token cloud per task approvato: 500/);
  assert.match(text, /Gruppo m2\|ffff0000/);
});

test('REQ-STS-001: filtri --model, --feature, --since e opzioni mancanti', async () => {
  const root = await tempDir('filters');
  await seed(root, metricsEvents());
  const byModel = await jsonMain(['stats', '--root', root, '--model', 'm2', '--json']);
  assert.equal(byModel.result.groups.length, 1);
  assert.equal(byModel.result.groups[0].key, 'm2|ffff0000');
  const byFeature = await jsonMain(['stats', '--root', root, '--feature', 'cart', '--json']);
  assert.equal(byFeature.result.groups.length, 1);
  assert.ok(byFeature.result.groups[0].key.startsWith('m1|'));
  const bySince = await jsonMain(['stats', '--root', root, '--since', '2026-01-02', '--json']);
  assert.equal(bySince.result.groups.length, 0, 'tutti gli eventi sono anteriori');
  await assert.rejects(main(['stats', '--root', root, '--since', 'quando', '--json']),
    (error) => error.code === 'USAGE' && /since/.test(error.message));
  await assert.rejects(main(['stats', '--root', root, '--from', '--json']),
    (error) => error.code === 'USAGE' && /--from/.test(error.message));
});

test('REQ-STS-022: --from unisce più file e più cartelle', async () => {
  const root = await tempDir('from-root');
  const other = await tempDir('from-other');
  await seed(other, [localAttempt('ext/001', 1, true, { model: 'm2', hash: 'ffff0000', seconds: 2 })]);
  await write(root, 'extra.jsonl', `${JSON.stringify(localAttempt('alt/001', 1, true, { model: 'm3', hash: 'eeeeeeee', seconds: 4 }))}\n`);
  const statsDir = path.join(other, '.relay', 'stats');
  const { result } = await jsonMain(['stats', '--root', root, '--from', statsDir, '--from', path.join(root, 'extra.jsonl'), '--json']);
  assert.equal(result.groups.length, 2, 'REQ-STS-022: eventi uniti da due sorgenti');
  assert.ok(result.groups.some((group) => group.key === 'm2|ffff0000'));
  assert.ok(result.groups.some((group) => group.key === 'm3|eeeeeeee'));
  assert.ok(!result.groups.some((group) => group.key.startsWith('m1|')), 'la sorgente predefinita non è letta con --from');
});

// ---- baseline ----

test('REQ-STS-030/031: import della baseline da summary.json', async () => {
  const root = await tempDir('baseline');
  await seed(root, metricsEvents());
  const summary = path.join(root, 'summary.json');
  await fs.writeFile(summary, JSON.stringify([
    { name: 'veloce', score: 0.7, passAt1: 0.4, passFinal: 0.6, toolCall: 0.8, genTps: 10, rejected: ['x'] },
    { name: 'lento', score: 0.9, passAt1: 0.7, passFinal: 0.85, toolCall: 0.9, genTps: 12.5, rejected: [] },
  ]), 'utf8');
  const { result } = await jsonMain(['stats', '--root', root, '--baseline', summary, '--model', 'lento', '--json']);
  assert.equal(result.baseline.model, 'lento', 'REQ-STS-030: oggetto scelto con --model');
  assert.equal(result.baseline.firstPass, 0.7, 'REQ-STS-031: firstPass = passAt1');
  assert.equal(result.baseline.finalPass, 0.85, 'REQ-STS-031: finalPass = passFinal');
  assert.equal(result.baseline.toolCall, 0.9);
  assert.equal(result.baseline.genTps, 12.5);
  assert.ok(result.baseline.importedAt, 'REQ-STS-031: importedAt presente');
  const saved = JSON.parse(await fs.readFile(path.join(root, '.relay', 'stats', 'baseline.json'), 'utf8'));
  assert.equal(saved.model, 'lento');
  assert.equal(saved.firstPass, 0.7);
  const { result: second } = await jsonMain(['stats', '--root', root, '--baseline', summary, '--json']);
  assert.equal(second.baseline.model, 'lento', 'REQ-STS-030: senza --model il primo con rejected vuoto');
  await assert.rejects(main(['stats', '--root', root, '--baseline', summary, '--model', 'altro', '--json']),
    (error) => error.code === 'USAGE' && /altro/.test(error.message));
  await assert.rejects(main(['stats', '--root', root, '--baseline', path.join(root, 'mancante.json'), '--json']),
    (error) => error.code === 'USAGE' && /non trovato/.test(error.message));
});

// ---- allarmi ----

test('REQ-STS-042.1/043: allarme per tasso di escalation con notifica', async () => {
  const root = await tempDir('alarm-escalation');
  await seed(root, windowEvents());
  const { result } = await jsonStats(root, fileConfig());
  assert.equal(result.evaluated, true, 'REQ-STS-041: finestra completa');
  assert.equal(result.window.started, 12);
  assert.equal(result.window.escalationRate, 0.5);
  assert.deepEqual(result.alarm, { name: 'model_below_expectations', value: 0.5, threshold: 0.4 });
  const alarm = (await events(root)).filter((row) => row.event === 'alarm');
  assert.equal(alarm.length, 1, 'REQ-STS-043: evento alarm registrato');
  assert.equal(alarm[0].name, 'model_below_expectations');
  assert.equal(alarm[0].value, 0.5);
  assert.equal(alarm[0].threshold, 0.4);
  const attention = await fs.readFile(path.join(root, '.relay', 'ATTENZIONE.md'), 'utf8');
  assert.ok(attention.includes('Modello locale sotto le attese: riesegui il benchmark'),
    'REQ-STS-043: messaggio della notifica');
});

test('REQ-STS-042.2: allarme per calo del pass al primo tentativo rispetto alla baseline', async () => {
  const root = await tempDir('alarm-baseline');
  await seed(root, windowEvents({ escalated: 2 }));
  await write(root, '.relay/stats/baseline.json', JSON.stringify({
    model: 'm1', firstPass: 0.9, finalPass: 0.95, toolCall: 0.9, genTps: 12, importedAt: '2026-01-01T00:00:00.000Z',
  }));
  const { result } = await jsonStats(root, fileConfig());
  assert.equal(result.window.escalationRate, 0.1667, 'sotto la soglia di escalation');
  assert.deepEqual(result.alarm, { name: 'model_below_expectations', value: 0.3333, threshold: 0.7 });
  assert.deepEqual(result.comparison, { current: 0.3333, baseline: 0.9, delta: -0.5667 }, 'REQ-STS-021: riga di confronto');
  const alarm = (await events(root)).filter((row) => row.event === 'alarm');
  assert.equal(alarm.length, 1);
  assert.equal(alarm[0].threshold, 0.7);
});

test('REQ-STS-041: con meno della metà della finestra gli allarmi non si valutano', async () => {
  const root = await tempDir('alarm-skip');
  await seed(root, windowEvents({ tasks: 9, escalated: 9, passed: 1 }));
  const { result } = await jsonStats(root, fileConfig());
  assert.equal(result.evaluated, false);
  assert.equal(result.alarm, null);
  assert.equal(result.window, null);
  assert.equal((await events(root)).filter((row) => row.event === 'alarm').length, 0);
  assert.equal(existsSync(path.join(root, '.relay', 'ATTENZIONE.md')), false, 'nessuna notifica inviata');
});

test('REQ-RUN-045: alla fine di run relay valuta gli allarmi', async () => {
  const root = await project('run-alarm');
  await seed(root, windowEvents());
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const port = await freePort();
  await write(root, 'fake-server.mjs', FAKE_SERVER);
  config.local.server = {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    autostart: true,
    exe: process.execPath,
    args: [path.join(root, 'fake-server.mjs'), String(port)],
    startTimeoutSeconds: 30,
  };
  const { result } = await jsonRun(root, config);
  assert.equal(result.reason, 'empty');
  const alarm = (await events(root)).filter((row) => row.event === 'alarm');
  assert.equal(alarm.length, 1, 'REQ-RUN-045: allarme valutato alla fine di run');
  assert.equal(alarm[0].value, 0.5);
  assert.equal(alarm[0].threshold, 0.4);
  const attention = await fs.readFile(path.join(root, '.relay', 'ATTENZIONE.md'), 'utf8');
  assert.ok(attention.includes('Modello locale sotto le attese: riesegui il benchmark'));
});

// ---- approvazione ----

test('REQ-APP-006/REQ-STS-012: approve scrive LOG.md e l\'evento approved', async () => {
  const root = await tempDir('approve');
  for (const dir of ['features', 'locks', 'masterplans', 'stats']) await fs.mkdir(path.join(root, '.relay', dir), { recursive: true });
  await fs.writeFile(path.join(root, '.relay', 'masterplans', 'demo.yaml'),
    'prd: demo\ntitle: Demo\nstatus: draft\nsources: []\nfeatures:\n  - slug: cart\n', 'utf8');
  const fdir = path.join(root, '.relay', 'features', 'cart');
  await fs.mkdir(path.join(fdir, 'tasks'), { recursive: true });
  await fs.writeFile(path.join(fdir, 'PLAN.md'), [
    '---', 'feature: cart', 'title: Carrello', 'status: draft', 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Test', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Piano.', '',
  ].join('\n'), 'utf8');
  await fs.writeFile(path.join(fdir, 'tasks', '001-render.md'), [
    '---', 'id: 001', 'feature: cart', 'title: Render', 'status: todo', 'executor: local',
    'files: [src/a.js]', 'test_cmd: npm test', 'covers: [AC-1]', '---', '',
    '## Obiettivo', '', 'Render.', '', '## Contesto', '', 'Contesto.', '',
    '## Accettazione', '', 'Il test è verde.', '', '## Fuori scope', '', 'Nient\'altro.', '',
  ].join('\n'), 'utf8');
  const box = capture();
  try {
    await main(['approve', 'demo', '--root', root]);
    await main(['approve', 'cart', '--root', root]);
  } finally { box.restore(); }
  const approved = (await events(root)).filter((row) => row.event === 'approved');
  assert.deepEqual(approved.map((row) => row.target), ['masterplan', 'plan'], 'REQ-STS-012: target masterplan e plan');
  assert.equal(approved[1].feature, 'cart');
  const plan = await fs.readFile(path.join(fdir, 'PLAN.md'), 'utf8');
  assert.match(plan, /status: approved/, 'REQ-APP-006: status approved in PLAN.md');
  const log = await fs.readFile(path.join(fdir, 'LOG.md'), 'utf8');
  assert.match(log, /approved/, 'REQ-APP-006: riga in LOG.md');
  const again = capture();
  try { await main(['approve', 'cart', '--root', root]); } finally { again.restore(); }
  assert.equal((await events(root)).filter((row) => row.event === 'approved').length, 2, 'già approvato: nessun evento');
});

// ---- scenario ----

test('S-22 REQ-STS-040/REQ-STS-042: stats con metriche, baseline e allarme', async () => {
  const root = await tempDir('s22');
  await seed(root, windowEvents());
  const summary = path.join(root, 'summary.json');
  await fs.writeFile(summary, JSON.stringify([
    { name: 'm1', score: 0.8, passAt1: 0.9, passFinal: 0.95, toolCall: 0.85, genTps: 14, rejected: [] },
  ]), 'utf8');
  const first = await jsonMain(['stats', '--root', root, '--json']);
  const group = first.result.groups.find((item) => item.key === 'm1|abcd1234');
  assert.ok(group, 'S-22: metriche per gruppo');
  assert.equal(group.started, 12);
  assert.equal(group.firstPass, 0.3333);
  assert.equal(group.escalationRate, 0.5);
  assert.equal(first.result.alarm.name, 'model_below_expectations', 'S-22: allarme scattato');
  const second = await jsonMain(['stats', '--root', root, '--baseline', summary, '--json']);
  assert.equal(second.result.baseline.firstPass, 0.9, 'S-22: baseline importata');
  assert.equal(second.result.comparison.current, 0.3333, 'S-22: riga di confronto');
  assert.equal(second.result.comparison.baseline, 0.9);
  const alarm = (await events(root)).filter((row) => row.event === 'alarm');
  assert.ok(alarm.length >= 1, 'S-22: evento alarm registrato');
  const attention = await fs.readFile(path.join(root, '.relay', 'ATTENZIONE.md'), 'utf8');
  assert.ok(attention.includes('Modello locale sotto le attese: riesegui il benchmark'), 'S-22: notifica inviata');
});

test('REQ-STS-001: usage di stats', async () => {
  const box = capture();
  try {
    await main(['help']);
    await statsCommand(await tempDir('usage'), DEFAULTS, { help: true });
  } finally { box.restore(); }
  const text = box.out.join('\n');
  assert.ok(text.includes('stats'), 'usage generale elenca stats');
  assert.ok(text.includes('relay stats [--model'), 'usage di stats');
});
