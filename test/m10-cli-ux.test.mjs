import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptLine, barTone, createReporter, createUi, progressBar, renderNextStep, supportsUtf8 } from '../src/core/ui.mjs';
import * as M from '../src/cli/messages.mjs';

function stream(isTTY = true) {
  const chunks = [];
  return { isTTY, chunks, write(value) { chunks.push(String(value)); return true; } };
}

test('REQ-UX-001/REQ-UX-002: ui centralizza layout e non richiede dipendenze esterne', async () => {
  const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../src/core/ui.mjs', import.meta.url), 'utf8'));
  assert.doesNotMatch(source, /^import /m, 'REQ-UX-002: nessuna dipendenza di runtime');
  assert.match(source, /progressBar|renderNextStep|createReporter/, 'REQ-UX-001: primitive di layout presenti');
});

test('REQ-UX-003: il modulo UI non contiene etichette italiane', async () => {
  const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../src/core/ui.mjs', import.meta.url), 'utf8'));
  assert.doesNotMatch(source, /Prossimo passo|errore|avviso/i);
});

test('REQ-UX-004: il colore richiede TTY e rispetta --no-color, NO_COLOR e JSON', () => {
  assert.equal(createUi({ stream: stream(true), env: {} }).color, true);
  assert.equal(createUi({ stream: stream(false), env: {} }).color, false);
  assert.equal(createUi({ stream: stream(true), noColor: true, env: {} }).color, false);
  assert.equal(createUi({ stream: stream(true), env: { NO_COLOR: '1' } }).color, false);
  assert.equal(createUi({ stream: stream(true), json: true, env: {} }).color, false);
});

test('REQ-UX-005: il reporter JSON non scrive sullo stream ricevuto', () => {
  const output = stream(true);
  const reporter = createReporter({ stream: output, json: true, env: {} });
  reporter.start('fase');
  reporter.tick('gate');
  reporter.finish('fine');
  assert.deepEqual(output.chunks, []);
});

test('REQ-UX-006: simboli e barre usano ASCII senza colore o UTF-8', () => {
  const ascii = createUi({ stream: stream(true), noColor: true, env: {} });
  const nonUtf8 = createUi({ stream: stream(true), env: { LANG: 'C' } });
  assert.equal(ascii.symbol('success'), '[ok]');
  assert.equal(nonUtf8.symbol('arrow'), '->');
  assert.equal(progressBar(1, 2, { ui: ascii }), '######......');
  assert.equal(supportsUtf8({ env: { LANG: 'en_US.UTF-8' } }), true);
});

test('REQ-UX-030/REQ-UX-031: renderNextStep mostra priorita e una sola azione secondaria', () => {
  const ui = createUi({ stream: stream(true), env: {} });
  const text = renderNextStep([
    { text: 'Prima', command: 'relay run' },
    { text: 'Seconda', command: 'relay review' },
    { text: 'Terza', command: 'relay close demo' },
  ], { ui, separator: '---', nextStep: 'Prossimo passo' });
  assert.match(text, /^---\nProssimo passo \u2192 relay run/m);
  assert.match(text, /Seconda \u2192 relay review/);
  assert.doesNotMatch(text, /Terza/);
});

test('REQ-UX-050: la riga live su stderr mostra fase e timer MM:SS', () => {
  const output = stream(true);
  let clock = 0;
  const reporter = createReporter({ stream: output, env: {}, now: () => clock, intervalMs: 10000 });
  reporter.start(M.phasePi);
  clock = 65000;
  reporter.tick(M.phaseGate('test'));
  reporter.finish();
  const joined = output.chunks.join('');
  assert.match(joined, /\x1b\[/, 'REQ-UX-050: con colore la riga si aggiorna sul posto');
  assert.match(joined, /gate: test/, 'REQ-UX-050: fase corrente visibile');
  assert.match(joined, /01:05/, 'REQ-UX-050: timer MM:SS');
});

test('REQ-UX-051: ogni tentativo finisce con una riga permanente di esito', () => {
  const plainUi = createUi({ stream: stream(true), noColor: true, env: {} });
  const ok = attemptLine({
    ref: 'checkout/005', ok: true,
    parts: [
      { label: M.stepPi(21), ok: true }, { label: 'typecheck', ok: true },
      { label: 'lint', ok: true }, { label: 'test', ok: true },
      { label: M.stepMerge, ok: true }, { label: M.stepIntegration, ok: true },
    ],
  }, { ui: plainUi });
  assert.equal(ok, '[ok] checkout/005  Pi 21s [ok] | typecheck [ok] | lint [ok] | test [ok] | merge [ok] | integrazione [ok]');

  const failed = attemptLine({
    ref: 'checkout/006', ok: false,
    parts: [{ label: M.stepPi(28), ok: true }, { label: 'typecheck', ok: true }, { label: 'lint', ok: false }],
    retry: M.stepRetry(2, 3),
  }, { ui: plainUi });
  assert.equal(failed, '[x] checkout/006  Pi 28s [ok] | typecheck [ok] | lint [x] (retry 2/3)');

  // La riga live diventa l'esito: un solo chunk finale, senza residui di spinner.
  const output = stream(true);
  const reporter = createReporter({ stream: output, env: {}, intervalMs: 10000 });
  reporter.start(M.phasePi);
  reporter.step(M.stepPi(3), true);
  reporter.step('lint', false);
  reporter.finishAttempt({ ref: 'cart/001', ok: false, retry: M.stepRetry(1, 3) });
  const last = output.chunks[output.chunks.length - 1];
  assert.match(last, /(✗|\[x\])\s*\S* cart\/001/);
  assert.match(last, /lint\s+\S*(✗|\[x\])/);
  assert.match(last, /\(retry 1\/3\)/);
});

test('REQ-UX-052: senza colore o con --json non ci sono righe live con \\r', () => {
  const plain = stream(false);
  const noColor = createReporter({ stream: plain, noColor: true, env: {}, intervalMs: 10000 });
  noColor.start(M.phasePi);
  noColor.tick(M.phaseGate('test'));
  noColor.finish();
  const json = stream(true);
  const silent = createReporter({ stream: json, json: true, env: {}, intervalMs: 10000 });
  silent.start(M.phasePi);
  silent.tick(M.phaseGate('test'));
  silent.finish();
  for (const output of [plain, json]) {
    const text = output.chunks.join('');
    assert.doesNotMatch(text, /\r/, 'REQ-UX-052: nessun \\r');
    assert.doesNotMatch(text, /\x1b\[/, 'REQ-UX-052: nessun ANSI');
    assert.doesNotMatch(text, /\d\d:\d\d/, 'REQ-UX-052: nessun timer');
  }
  assert.deepEqual(json.chunks, [], 'REQ-UX-052: con --json il reporter e muto');
  assert.match(plain.chunks.join(''), /Pi in esecuzione/, 'REQ-UX-052: solo righe normali di fase');
});

test('REQ-UX-053: finish ferma il timer e chiude la riga prima dell\'esito', async () => {
  const output = stream(true);
  const reporter = createReporter({ stream: output, env: {}, intervalMs: 5 });
  reporter.start(M.phasePi);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const during = output.chunks.length;
  assert.ok(during > 1, 'REQ-UX-053: il timer aggiorna la riga');
  reporter.finish();
  const after = output.chunks.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(output.chunks.length, after, 'REQ-UX-053: dopo finish il timer non scrive piu');
  assert.ok(after > during, 'REQ-UX-053: la riga viene chiusa con un newline');
  assert.ok(output.chunks[output.chunks.length - 1].includes('\n'), 'REQ-UX-053: ultima riga terminata');
  reporter.finish();
  assert.equal(output.chunks.length, after, 'REQ-UX-053: finish e idempotente');
});

test('REQ-UX-021: la barra del backlog usa la scala verde, giallo e rosso', () => {
  assert.equal(barTone(0.25), 'green', 'REQ-UX-021: sotto 0.6 verde');
  assert.equal(barTone(0.6), 'yellow', 'REQ-UX-021: da 0.6 giallo');
  assert.equal(barTone(0.75), 'yellow', 'REQ-UX-021: sotto 0.85 giallo');
  assert.equal(barTone(0.85), 'red', 'REQ-UX-021: da 0.85 rosso');
  assert.equal(barTone(1), 'red', 'REQ-UX-021: barra piena rossa');

  const colored = createUi({ stream: stream(true), env: {} });
  assert.match(progressBar(2, 8, { ui: colored, tone: barTone(0.25) }), /\u001b\[32m/, 'REQ-UX-021: verde ANSI');
  assert.match(progressBar(6, 8, { ui: colored, tone: barTone(0.75) }), /\u001b\[33m/, 'REQ-UX-021: giallo ANSI');
  assert.match(progressBar(8, 8, { ui: colored, tone: barTone(1) }), /\u001b\[31m/, 'REQ-UX-021: rosso ANSI');

  const plain = createUi({ stream: stream(false), env: {} });
  assert.doesNotMatch(progressBar(8, 8, { ui: plain, tone: barTone(1) }), /\u001b/, 'REQ-UX-021: nessun ANSI senza TTY');
  const noColor = createUi({ stream: stream(true), noColor: true, env: {} });
  assert.doesNotMatch(progressBar(8, 8, { ui: noColor, tone: barTone(1) }), /\u001b/, 'REQ-UX-021: nessun ANSI con --no-color');
});
