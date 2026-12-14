import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli/router.mjs';
import { setVerbose, logExternal } from '../src/cli/verbose.mjs';
import { runLine } from '../src/integrations/spawn.mjs';
import { DEFAULTS } from '../src/core/config.mjs';

const roots = [];
after(async () => {
  setVerbose(false);
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8-${name}-`));
  roots.push(dir);
  return dir;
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

async function write(root, rel, content) {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function taskText(feature, id) {
  return [
    '---',
    `id: ${String(id).padStart(3, '0')}`,
    `feature: ${feature}`,
    'title: "Task generato per il benchmark"',
    'status: todo',
    'executor: local',
    'risk: normal',
    'priority: normal',
    'depends_on: []',
    'covers: [AC-1]',
    'files: [src/app/page.tsx]',
    'test_cmd: node --version',
    '---',
    '',
    '## Obiettivo',
    '',
    'Compito sintetico usato per misurare i tempi di risposta.',
    '',
    '## Contesto',
    '',
    'Nessun contesto aggiuntivo: il file serve a riempire la coda.',
    '',
    '## Accettazione',
    '',
    '- AC-1 il comando termina entro il limite.',
    '',
    '## Fuori scope',
    '',
    'Tutto il resto del progetto.',
    '',
  ].join('\n');
}

async function queueFixture(name, count) {
  const root = await tempDir(name);
  await write(root, '.relay/config.json', `${JSON.stringify(DEFAULTS, null, 2)}\n`);
  await write(root, '.relay/features/demo/PLAN.md', [
    '---', 'feature: demo', 'title: "Demo"', 'status: approved', 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Tutto pronto', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Coda di lavoro per il benchmark.', '',
  ].join('\n'));
  for (let id = 1; id <= count; id += 1) {
    await write(root, `.relay/features/demo/tasks/${String(id).padStart(3, '0')}-task.md`, taskText('demo', id));
  }
  return root;
}

// REQ-NFR-001: status, validate e next terminano in meno di 1 secondo con 200 task.
test('REQ-NFR-001: status, validate e next sotto 1 s con 200 task', async () => {
  const root = await queueFixture('nfr', 200);
  const times = {};
  for (const command of ['status', 'validate', 'next']) {
    const box = capture();
    const started = Date.now();
    try { await main([command, '--root', root]); } finally { box.restore(); }
    times[command] = Date.now() - started;
  }
  for (const [command, ms] of Object.entries(times)) {
    assert.ok(ms < 1000, `REQ-NFR-001: ${command} ha impiegato ${ms} ms`);
  }
});

// REQ-NFR-007: con --verbose relay scrive ogni comando esterno, la durata e il codice di uscita.
test('REQ-NFR-007: --verbose scrive comando esterno, durata e codice di uscita', async () => {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  try {
    setVerbose(false);
    await runLine(process.execPath, ['-e', 'process.exit(0)'], {});
    assert.equal(lines.length, 0, 'REQ-NFR-007: senza --verbose non scrive nulla');

    setVerbose(true);
    const result = await runLine(process.execPath, ['-e', 'process.exit(7)'], {});
    assert.equal(result.code, 7);
    assert.equal(lines.length, 1, 'REQ-NFR-007: con --verbose scrive una riga per comando');
    assert.match(lines[0], /^\[relay\] comando esterno: /, 'REQ-NFR-007: prefisso e comando');
    assert.match(lines[0], /— [\d.]+s, codice 7$/, 'REQ-NFR-007: durata e codice di uscita');

    logExternal('git status', 1.2345, 0);
    assert.match(lines[1], /\[relay\] comando esterno: git status — 1.23s, codice 0$/);
  } finally {
    console.error = original;
    setVerbose(false);
  }
});

// REQ-NFR-008: relay non fa richieste di rete, salvo verso il server locale.
test('REQ-NFR-008: nessuna richiesta di rete oltre al server locale', async () => {
  const src = path.join(process.cwd(), 'src');
  const files = (await fs.readdir(src, { recursive: true }))
    .map((rel) => String(rel).split(path.sep).join('/'))
    .filter((rel) => rel.endsWith('.mjs'));
  const network = /node:http['"]|node:https['"]|node:net['"]|[^.\w]fetch\s*\(|XMLHttpRequest|WebSocket/;
  const offenders = [];
  for (const rel of files) {
    const text = await fs.readFile(path.join(src, rel), 'utf8');
    if (network.test(text)) offenders.push(rel);
  }
  assert.deepEqual(offenders, ['integrations/server.mjs'], 'REQ-NFR-008: solo il server locale usa la rete');
  assert.match(DEFAULTS.local.server.baseUrl, /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//, 'REQ-NFR-008: baseUrl predefinito è loopback');
  const server = await fs.readFile(path.join(src, 'integrations/server.mjs'), 'utf8');
  assert.doesNotMatch(server, /https?:\/\/(?!127\.0\.0\.1|localhost|\[::1\])[^'"`\s]+/, 'REQ-NFR-008: nessun indirizzo non locale in server.mjs');
});

// REQ-NFR-009: installazione, comandi ed esempio completo nel README.
test('REQ-NFR-009: README con installazione, comandi ed esempio completo', async () => {
  const readme = await fs.readFile(path.resolve(import.meta.dirname, '..', 'README.md'), 'utf8');
  const sections = ['## Installazione', '## Comandi', '## Esempio completo'];
  let at = -1;
  for (const mark of sections) {
    const next = readme.indexOf(mark);
    assert.ok(next > at, `sezione mancante o fuori ordine: ${mark}`);
    at = next;
  }
  assert.match(readme.slice(readme.indexOf('## Installazione'), readme.indexOf('## Comandi')),
    /npm install/, 'REQ-NFR-009: passi di installazione');
  assert.match(readme, /\| `relay init` \|/, 'REQ-NFR-009: tabella dei comandi');
  const example = readme.slice(readme.indexOf('## Esempio completo'));
  for (const step of ['relay init', 'relay plan-prd', 'relay plan ', 'relay run', 'relay review',
    'relay stats', 'relay close ', 'relay close-prd']) {
    assert.ok(example.includes(step), `REQ-NFR-009: esempio completo senza ${step.trim()}`);
  }
});
