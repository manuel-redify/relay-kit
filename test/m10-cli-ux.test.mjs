import test from 'node:test';
import assert from 'node:assert/strict';
import { barTone, createReporter, createUi, progressBar, renderNextStep, supportsUtf8 } from '../src/core/ui.mjs';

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
