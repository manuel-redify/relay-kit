import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { notify } from '../src/core/notify.mjs';

const roots = [];
const skipWindows = process.platform !== 'win32' ? 'richiede Windows' : false;

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8-${name}-`));
  roots.push(dir);
  await fs.mkdir(path.join(dir, '.relay'), { recursive: true });
  return dir;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function capture() {
  const err = [];
  const error = console.error;
  console.error = (...args) => err.push(args.join(' '));
  return { err, restore() { console.error = error; } };
}

// REQ-NTF-002: i canali di `notify` della configurazione.
test('REQ-NTF-002: canali console e file con deduplica e storico', async () => {
  const root = await tempDir('ntf');

  const box = capture();
  const sent = await notify(root, 'plan_approval', {}, { notify: ['console'] }, []);
  box.restore();
  assert.equal(sent, true, 'REQ-NTF-002: prima notifica inviata');
  assert.deepEqual(box.err, ['[relay] Piano da approvare. Esegui: relay approve'], 'REQ-NTF-002: prefisso [relay] sul canale degli errori');
  assert.equal(await notify(root, 'plan_approval', {}, { notify: ['console'] }, []), false, 'REQ-NTF-006: stessa chiave non inviata due volte');

  await notify(root, 'backlog_full', {}, { notify: ['file'] }, [{ text: 'Riduci il backlog', command: 'relay review' }]);
  const file = path.join(root, '.relay', 'ATTENZIONE.md');
  const text = await fs.readFile(file, 'utf8');
  assert.match(text, /^# Azioni richieste/, 'REQ-NTF-002: azioni richieste');
  assert.match(text, /- Riduci il backlog: `relay review`/, 'REQ-NTF-002: azione con comando');
  assert.match(text, /## Ultime notifiche/, 'REQ-NTF-002: storico notifiche');
  assert.match(text, /Backlog di review pieno\. Esegui: relay review/, 'REQ-NTF-002: testo della notifica');

  // REQ-NTF-002: lo storico si ferma alle ultime 10 notifiche.
  for (let i = 1; i <= 12; i += 1) await notify(root, 'needs_human', { slug: `f${i}` }, { notify: ['file'] }, []);
  const latest = await fs.readFile(file, 'utf8');
  const history = latest.split('## Ultime notifiche')[1];
  assert.equal((history.match(/^- /gm) ?? []).length, 10, 'REQ-NTF-002: ultime 10 notifiche');
});

// REQ-NFR-004: test specifico di Windows, saltato su Linux; REQ-TST-003: PowerShell finto.
test('REQ-NFR-004/REQ-NTF-003/REQ-NTF-004: PowerShell finto registra la notifica', { skip: skipWindows }, async () => {
  const root = await tempDir('ntf-win');
  const fake = await tempDir('fakeps');
  const out = path.join(fake, 'out.txt');
  await fs.writeFile(path.join(fake, 'powershell.cmd'), [
    '@echo off',
    `echo ARGS=%*>>"${out}"`,
    `echo TEXT=%RELAY_NOTIFY_TEXT%>>"${out}"`,
    'ping -n 4 127.0.0.1 >nul',
    'exit /b 0',
  ].join('\r\n'), 'ascii');

  const previous = process.env.RELAY_POWERSHELL;
  process.env.RELAY_POWERSHELL = path.join(fake, 'powershell.cmd');
  const started = Date.now();
  let sent;
  try {
    sent = await notify(root, 'needs_human', {}, { notify: ['windows'] }, []);
  } finally {
    if (previous === undefined) delete process.env.RELAY_POWERSHELL;
    else process.env.RELAY_POWERSHELL = previous;
  }
  assert.equal(sent, true, 'REQ-NTF-002: canale windows invocato');
  assert.ok(Date.now() - started < 2000, 'REQ-NTF-004: il canale non blocca relay (il finto dorme circa 3 s)');

  let text = '';
  for (let i = 0; i < 50 && !text; i += 1) {
    await sleep(100);
    try { text = await fs.readFile(out, 'utf8'); } catch {}
  }
  assert.ok(text, 'REQ-TST-003: il PowerShell finto registra la notifica');
  const argsLine = (text.split(/\r?\n/).find((line) => line.startsWith('ARGS=')) ?? '');
  assert.match(argsLine, /-NoProfile/, 'REQ-NTF-003: argomento -NoProfile');
  assert.match(argsLine, /-ExecutionPolicy/, 'REQ-NTF-003: argomento -ExecutionPolicy');
  assert.match(argsLine, /\bBypass\b/, 'REQ-NTF-003: ExecutionPolicy Bypass');
  assert.match(argsLine, /-Command/, 'REQ-NTF-003: argomento -Command');
  assert.match(argsLine, /ShowBalloonTip/, 'REQ-NTF-003: metodo ShowBalloonTip');
  assert.match(argsLine, /'relay'/, 'REQ-NTF-003: titolo relay');
  assert.match(argsLine, /\$env:RELAY_NOTIFY_TEXT/, 'REQ-NTF-003: testo da variabile d ambiente');
  assert.ok(!argsLine.includes('intervento'), 'REQ-NTF-003: il testo non è nella riga di comando');
  assert.match(text, /TEXT=Task che richiede il tuo intervento\. Esegui: relay resume/, 'REQ-NTF-003: testo passato in RELAY_NOTIFY_TEXT');
});

// REQ-NTF-004: un errore del canale viene ignorato.
test('REQ-NTF-004: errore del canale ignorato e solo con --verbose', { skip: skipWindows }, async () => {
  const root = await tempDir('ntf-err');
  const previous = process.env.RELAY_POWERSHELL;
  process.env.RELAY_POWERSHELL = path.join(root, 'powershell-mancante.cmd');
  try {
    const started = Date.now();
    const sent = await notify(root, 'server_down', {}, { notify: ['windows'] }, []);
    assert.equal(sent, true, 'REQ-NTF-004: la notifica non fallisce');
    assert.ok(Date.now() - started < 2000, 'REQ-NTF-004: l errore non blocca relay');
  } finally {
    if (previous === undefined) delete process.env.RELAY_POWERSHELL;
    else process.env.RELAY_POWERSHELL = previous;
  }
});
