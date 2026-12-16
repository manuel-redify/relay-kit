import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runLine } from '../src/integrations/spawn.mjs';
import { createPiRenderer } from '../src/integrations/pi.mjs';
import { setInteractive, interactiveEnabled } from '../src/cli/interactive.mjs';
import { main } from '../src/cli/router.mjs';

const roots = [];

after(async () => {
  setInteractive(false);
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m9-${name}-`));
  roots.push(dir);
  return dir;
}

// Intercetta stdout grezzo (i test di default catturano solo console.log/error).
function captureWrite() {
  const chunks = [];
  const original = process.stdout.write;
  process.stdout.write = (chunk) => { chunks.push(String(chunk)); return true; };
  return { chunks, restore() { process.stdout.write = original; } };
}

test('REQ-RUN-047: in modalità interactive runLine mostra l output senza cambiare la cattura', async () => {
  setInteractive(true);
  const box = captureWrite();
  try {
    const result = await runLine(process.execPath,
      ['-e', 'process.stdout.write("ciao"); process.stderr.write("errore")'], {});
    assert.equal(result.stdout, 'ciao', 'la cattura di stdout è invariata');
    assert.equal(result.stderr, 'errore', 'la cattura di stderr è invariata');
    assert.equal(result.output, 'ciaoerrore', 'l output unito è invariato');
    const shown = box.chunks.join('');
    assert.match(shown, /ciao/, 'stdout mostrato sul terminale');
    assert.match(shown, /errore/, 'stderr mostrato sul terminale');
  } finally {
    box.restore();
    setInteractive(false);
  }
});

test('REQ-RUN-047: senza --mode interactive nulla viene mostrato', async () => {
  setInteractive(false);
  const box = captureWrite();
  try {
    const result = await runLine(process.execPath, ['-e', 'process.stdout.write("silenzio")'], {});
    assert.equal(result.stdout, 'silenzio', 'la cattura funziona come prima');
    // Il reporter del runner può scrivere durante il test: si controlla che
    // non compaia l'output del processo, non che il terminale sia vuoto.
    assert.ok(!box.chunks.join('').includes('silenzio'), 'nessun output del processo sul terminale');
  } finally {
    box.restore();
  }
});

test('REQ-RUN-047: il trasformatore di stdout non tocca stderr', async () => {
  setInteractive(true);
  const box = captureWrite();
  try {
    const seen = [];
    const result = await runLine(process.execPath,
      ['-e', 'process.stdout.write("testo"); process.stderr.write("diag")'], { onData: (text) => seen.push(text) });
    assert.equal(result.output, 'testodiag', 'la cattura unita è invariata');
    assert.equal(seen.join(''), 'testo', 'onData riceve solo stdout');
    assert.match(box.chunks.join(''), /diag/, 'stderr resta grezzo sul terminale');
  } finally {
    box.restore();
    setInteractive(false);
  }
});

test('REQ-RUN-047: renderer degli eventi JSONL di Pi', () => {
  const out = [];
  const renderer = createPiRenderer((value) => out.push(value));
  const emit = (event) => renderer(`${JSON.stringify(event)}\n`);
  emit({ type: 'session', id: 'abc' });
  emit({ type: 'agent_start' });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Ciao ' } });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'mondo' } });
  emit({ type: 'message_end', message: { role: 'assistant', usage: { input: 10, output: 5 } } });
  emit({ type: 'turn_end', message: { role: 'assistant', usage: { input: 10, output: 5 } } });
  emit({ type: 'tool_execution_start', toolName: 'bash', args: { command: 'ls -la' } });
  emit({ type: 'tool_execution_end', toolName: 'bash', isError: false, durationMs: 12 });
  const text = out.join('');
  assert.match(text, /sessione abc/, 'REQ-RUN-047: intestazione di sessione');
  assert.match(text, /Ciao mondo/, 'REQ-RUN-047: testo dell assistente in linea');
  assert.match(text, /token: in 10 out 5/, 'REQ-RUN-047: consumo di turno');
  assert.match(text, /→ bash ls -la/, 'REQ-RUN-047: argomento del tool');
  assert.match(text, /← bash ok \(12ms\)/, 'REQ-RUN-047: esito del tool');
  assert.ok(!text.includes('agent_start'), 'gli eventi di rumore non sono mostrati');
});

test('REQ-RUN-047: il renderer accumula i chunk spezzati', () => {
  const out = [];
  const renderer = createPiRenderer((value) => out.push(value));
  renderer('{"type":"message_update","assistantMessageEvent":{"type":"text_delta","del');
  renderer('ta":"ok"}}\n{"type":"turn_end"}\n');
  assert.equal(out.join(''), 'ok\n', 'le righe JSON divise tra più chunk restano integre');
});

test('REQ-RUN-047/REQ-REV-032: --mode accettato e rifiutato dal router', async () => {
  const root = await tempDir('mode');
  await assert.rejects(main(['run', '--mode', 'print', '--root', root]),
    (error) => error.code === 'USAGE' && /interactive/.test(error.message), 'REQ-RUN-047: print non ammesso per run');
  await assert.rejects(main(['review', '--mode', 'print', '--root', root]),
    (error) => error.code === 'USAGE' && /interactive/.test(error.message), 'REQ-REV-032: print non ammesso per review');
  assert.equal(interactiveEnabled(), false, 'il flag resta spento su un valore non valido');

  // Con un valore valido il flag è attivo durante il comando (qui il comando
  // fallisce subito perché la cartella non è un repository git).
  await assert.rejects(main(['run', '--mode', 'interactive', '--root', root]));
  assert.equal(interactiveEnabled(), true, 'REQ-RUN-047: flag attivo per run');
  setInteractive(false);
  await assert.rejects(main(['review', '--mode', 'interactive', '--root', root]));
  assert.equal(interactiveEnabled(), true, 'REQ-REV-032: flag attivo per review');
  setInteractive(false);
});
