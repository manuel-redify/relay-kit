import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli/router.mjs';
import { notify } from '../src/core/notify.mjs';
import { notifyCatalog } from '../src/cli/messages.mjs';
import { recordEvent } from '../src/core/events.mjs';
import { PROVIDERS } from '../src/map/contract.mjs';
import * as tsProvider from '../src/map/providers/ts.mjs';
import { scanProject } from '../reference/map/scan.mjs';
import { parseFile as refParseFile, loadTypeScript as refLoadTypeScript, loadAliases as refLoadAliases } from '../reference/map/ts-adapter.mjs';
import { buildGraph as refBuildGraph } from '../reference/map/graph.mjs';

const repoRoot = process.cwd();
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8mp-${name}-`));
  roots.push(dir);
  return dir;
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

async function runMain(args) {
  const previous = process.exitCode;
  process.exitCode = undefined;
  const box = capture();
  let error = null;
  try {
    try { await main(args); } catch (e) { error = e; }
    return { out: box.out, err: box.err, exitCode: process.exitCode ?? 0, error };
  } finally {
    box.restore();
    process.exitCode = previous;
  }
}

// Piccolo progetto TypeScript usato dai test del provider.
async function tsFixture(name) {
  const root = await tempDir(name);
  await write(root, 'tsconfig.json', `${JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }, null, 2)}\n`);
  await write(root, 'package.json', `${JSON.stringify({ name: 'prova', version: '1.0.0' }, null, 2)}\n`);
  await write(root, 'src/util.ts', [
    '/** Somma due numeri. */',
    'export function somma(a: number, b: number): number { return a + b; }',
    '',
    'export interface Voce { nome: string; }',
    '',
    'export type Id = string | number;',
    '',
  ].join('\n'));
  await write(root, 'src/main.ts', [
    "import { somma } from './util';",
    '',
    'export function calcola(voci: number[]): number {',
    '  return voci.reduce((totale, voce) => somma(totale, voce), 0);',
    '}',
    '',
  ].join('\n'));
  return root;
}

// --- Provider della mappa (REQ-MAP) ---

test('REQ-MAP-011: ogni provider ha id, detect e build e restituisce il modello dati', async () => {
  const root = await tsFixture('map011');
  assert.deepEqual(PROVIDERS.map((provider) => provider.id).sort(), ['generic', 'ts'], 'REQ-MAP-011: valori iniziali ts e generic');
  for (const provider of PROVIDERS) {
    assert.equal(typeof provider.id, 'string', `REQ-MAP-011: ${provider.id} id testuale`);
    assert.equal(typeof provider.detect, 'function', `REQ-MAP-011: ${provider.id} detect(root)`);
    assert.equal(typeof provider.build, 'function', `REQ-MAP-011: ${provider.id} build(root, opzioni)`);
    const detection = provider.detect(root);
    assert.ok(typeof detection.score === 'number' && detection.score >= 0 && detection.score <= 1, `REQ-MAP-011: ${provider.id} punteggio 0..1`);
    assert.equal(typeof detection.reason, 'string', `REQ-MAP-011: ${provider.id} motivo`);
    const model = provider.build(root, {});
    for (const field of ['files', 'graph', 'routes', 'extra', 'db', 'pkg', 'stats']) {
      assert.ok(field in model, `REQ-MAP-011: campo ${field} nel modello di ${provider.id}`);
    }
    for (const file of model.files) {
      for (const field of ['path', 'size', 'ext', 'code']) assert.ok(field in file, `REQ-MAP-011: file con ${field}`);
    }
    for (const entry of Object.values(model.graph)) {
      for (const field of ['path', 'lines', 'directive', 'exports', 'internal', 'packages', 'importedBy']) {
        assert.ok(field in entry, `REQ-MAP-011: grafo con ${field}`);
      }
      for (const item of entry.exports) {
        for (const field of ['name', 'kind', 'sig']) assert.ok(field in item, `REQ-MAP-011: esportazione con ${field}`);
      }
    }
    for (const route of model.routes) for (const field of ['route', 'type', 'file']) assert.ok(field in route, `REQ-MAP-011: rotta con ${field}`);
    for (const field of ['sql', 'prisma', 'drizzle', 'migrationDirs']) assert.ok(field in model.db, `REQ-MAP-011: db con ${field}`);
    for (const field of ['codeFiles', 'codeLines', 'sourceTokens', 'parseErrors']) assert.ok(field in model.stats, `REQ-MAP-011: stats con ${field}`);
  }
});

test('REQ-MAP-020: il provider ts riproduce il comportamento del modulo map di riferimento', async () => {
  const root = await tsFixture('map020');
  // Stessa scansione del prototipo.
  assert.deepEqual(tsProvider.build(root, {}).files.map((file) => ({ path: file.path, size: file.size, ext: file.ext, code: file.code })),
    scanProject(root), 'REQ-MAP-020: elenco dei file identico al riferimento');
  // Stessa analisi sintattica, riga per riga (il provider aggiunge isDefault: false
  // alle esportazioni non di default: lo scarto è una differenza senza significato).
  const strip = (parsed) => {
    for (const item of parsed.exports) if (item.isDefault === false) delete item.isDefault;
    return parsed;
  };
  const refParsed = [];
  const provParsed = [];
  const refTs = refLoadTypeScript(root).ts;
  const provTs = tsProvider.loadTypeScript(root).ts;
  assert.equal(refLoadTypeScript(root).source, tsProvider.loadTypeScript(root).source, 'REQ-MAP-020: stesso typescript del progetto o di relay');
  for (const file of scanProject(root).filter((entry) => entry.code)) {
    const reference = strip(refParseFile(refTs, root, file));
    const provider = strip(tsProvider.parseFile(provTs, root, file));
    delete provider.text;
    assert.deepEqual(provider, reference, `REQ-MAP-020: parse identico per ${file.path}`);
    refParsed.push(reference);
    provParsed.push(provider);
  }
  // Stesso grafo: importi interni, pacchetti e importedBy (il riferimento usa una Map).
  const normalize = (graph) => Object.fromEntries((graph instanceof Map ? [...graph] : Object.entries(graph)).map(([key, entry]) => [key, {
    lines: entry.lines,
    directive: entry.directive,
    exports: entry.exports,
    internal: entry.internal,
    packages: entry.packages,
    importedBy: [...entry.importedBy].sort(),
  }]));
  const refGraph = refBuildGraph(refParsed, refLoadAliases(refTs, root));
  const provGraph = tsProvider.buildGraph(provParsed, tsProvider.loadAliases(provTs, root));
  assert.deepEqual(normalize(provGraph), normalize(refGraph), 'REQ-MAP-020: grafo identico al riferimento');
});

// --- Composizione dei prompt (REQ-PLN) ---

test('REQ-PLN-011: il prompt di plan-prd sostituisce tutte le variabili della sezione', async () => {
  const root = await tempDir('pln11');
  await write(root, 'prd/demo.md', '# PRD demo\n\nRequisiti di prova.\n');
  const result = await runMain(['plan-prd', 'prd/demo.md', '--root', root]);
  assert.equal(result.error, null, 'REQ-PLN-011: plan-prd completato');
  const role = readFileSync(path.join(repoRoot, 'roles', 'plan-prd.md'), 'utf8');
  const prompt = await fs.readFile(path.join(root, '.relay', 'prompts', 'plan-prd-demo.md'), 'utf8');
  const names = ['PRD_PATHS', 'PRD_SLUG', 'MASTERPLAN_PATH', 'PREVIOUS_MASTERPLAN', 'KNOWLEDGE_PATH', 'MAP_INDEX_PATH', 'SCHEMA_MASTERPLAN', 'ACTIVE_FEATURES'];
  for (const name of names) {
    assert.ok(role.includes(`{{${name}}}`), `REQ-PLN-011: il modello usa {{${name}}}`);
    assert.equal(prompt.includes(`{{${name}}}`), false, `REQ-PLN-011: {{${name}} sostituito`);
  }
  assert.equal(prompt.includes('{{'), false, 'REQ-PLN-011: nessun segnaposto residuo');
  assert.ok(prompt.includes('prd/demo.md'), 'REQ-PLN-011: PRD_PATHS');
  assert.ok(prompt.includes('Slug del PRD: demo'), 'REQ-PLN-011: PRD_SLUG');
  assert.ok(prompt.includes('masterplans/demo.yaml'), 'REQ-PLN-011: MASTERPLAN_PATH');
  assert.match(prompt, /Masterplan precedente: nessuno/, 'REQ-PLN-011: PREVIOUS_MASTERPLAN alla prima esecuzione');
  assert.match(prompt, /Conoscenza del progetto: nessuno/, 'REQ-PLN-011: KNOWLEDGE_PATH mancante');
  assert.match(prompt, /Indice del codice: nessuno/, 'REQ-PLN-011: MAP_INDEX_PATH mancante');
  assert.ok(prompt.includes('prd: slug'), 'REQ-PLN-011: SCHEMA_MASTERPLAN');
});

test('REQ-PLN-012: il prompt di plan sostituisce tutte le variabili della sezione', async () => {
  const root = await tempDir('pln12');
  const result = await runMain(['plan', 'cart', '--brief', 'Brief di prova', '--root', root]);
  assert.equal(result.error, null, 'REQ-PLN-012: plan completato');
  const role = readFileSync(path.join(repoRoot, 'roles', 'plan.md'), 'utf8');
  const prompt = await fs.readFile(path.join(root, '.relay', 'prompts', 'plan-cart.md'), 'utf8');
  const names = ['FEATURE_SLUG', 'FEATURE_DIR', 'MASTERPLAN_ENTRY', 'BRIEF', 'KNOWLEDGE_PATH', 'MAP_INDEX_PATH', 'MAP_SHOW_COMMAND', 'SCHEMA_PLAN', 'SCHEMA_TASK', 'LIMITS', 'CLOUD_ONLY_PATTERNS', 'GATES'];
  for (const name of names) {
    assert.ok(role.includes(`{{${name}}}`), `REQ-PLN-012: il modello usa {{${name}}}`);
    assert.equal(prompt.includes(`{{${name}}}`), false, `REQ-PLN-012: {{${name}} sostituito`);
  }
  assert.equal(prompt.includes('{{'), false, 'REQ-PLN-012: nessun segnaposto residuo');
  assert.ok(prompt.includes('cart'), 'REQ-PLN-012: FEATURE_SLUG');
  assert.match(prompt, /Voce del masterplan: nessuna/, 'REQ-PLN-012: MASTERPLAN_ENTRY assente');
  assert.ok(prompt.includes('Brief di prova'), 'REQ-PLN-012: BRIEF');
  assert.ok(prompt.includes('relay map show <parole>'), 'REQ-PLN-012: MAP_SHOW_COMMAND');
  assert.ok(prompt.includes('"maxFilesLocalTask"'), 'REQ-PLN-012: LIMITS');
  assert.match(prompt, /Gates|gate/i, 'REQ-PLN-012: GATES');
  assert.ok(existsSyncLocal(path.join(root, '.relay', 'features', 'cart', 'PLAN.md')), 'REQ-PLN-012: cartella della feature creata');
});

function existsSyncLocal(file) {
  try { readFileSync(file); return true; } catch { return false; }
}

test('REQ-PLN-022: planner finto, prompt completo e validazione al ritorno senza leggere la conversazione', async () => {
  const fakeDir = await tempDir('planner');
  const root = await tempDir('pln22');
  const outFile = path.join(fakeDir, 'planner-out.json');
  await write(fakeDir, 'fake-planner.mjs', [
    "import fs from 'node:fs';",
    'const [model, promptFile, cwd, target] = process.argv.slice(2);',
    'fs.writeFileSync(target, JSON.stringify({ model, promptFile, cwd }));',
    "fs.writeFileSync(cwd + '/conversation.json', JSON.stringify({ segreto: 'SEGRETO-CONVERSAZIONE-PLANNER' }));",
    '',
  ].join('\n'));
  await write(root, '.relay/config.json', `${JSON.stringify({
    cloud: { plannerCommand: `node "${path.join(fakeDir, 'fake-planner.mjs')}" {model} {promptFile} {cwd} "${outFile}"`, models: { planner: 'fake/planner-test-model' } },
  }, null, 2)}\n`);
  const result = await runMain(['plan', 'cart', '--brief', 'Brief', '--mode', 'interactive', '--root', root]);
  assert.equal(result.error, null, 'REQ-PLN-022: sessione del planner completata');
  const output = [...result.out, ...result.err].join('\n');
  assert.ok(!output.includes('SEGRETO-CONVERSAZIONE-PLANNER'), 'REQ-PLN-022: la conversazione del planner non viene letta');
  const launched = JSON.parse(await fs.readFile(outFile, 'utf8'), 'REQ-PLN-022: planner finto avviato');
  assert.equal(launched.model, 'fake/planner-test-model', 'REQ-PLN-022: {model} sostituito');
  assert.equal(launched.cwd, root, 'REQ-PLN-022: {cwd} sostituito');
  assert.ok(existsSyncLocal(launched.promptFile), 'REQ-PLN-022: {promptFile} sostituito e file presente');
  const prompt = await fs.readFile(path.join(root, '.relay', 'prompts', 'plan-cart.md'), 'utf8');
  assert.equal(prompt.includes('{{'), false, 'REQ-PLN-022: prompt con tutti i segnaposti sostituiti');
  assert.ok(existsSyncLocal(path.join(root, '.relay', 'features', 'cart', 'PLAN.md')), 'REQ-PLN-022: cartella della feature creata');
  assert.match(output, /Totale: \d+ errori, \d+ avvisi/, 'REQ-PLN-022: validazione eseguita al ritorno');
});

test('REQ-ALG-084: con {model} nel comando il modello del planner deve essere valido', async () => {
  const fakeDir = await tempDir('planner-ref');
  const root = await tempDir('pln-ref');
  const outFile = path.join(fakeDir, 'planner-ref.json');
  await write(fakeDir, 'fake-planner.mjs', [
    "import fs from 'node:fs';",
    'const [model, promptFile, cwd, target] = process.argv.slice(2);',
    'fs.writeFileSync(target, JSON.stringify({ model, promptFile, cwd }));',
    '',
  ].join('\n'));
  const plannerCommand = `node "${path.join(fakeDir, 'fake-planner.mjs')}" {model} {promptFile} {cwd} "${outFile}"`;
  await write(root, '.relay/config.json', `${JSON.stringify({
    cloud: { plannerCommand, models: { planner: 'MiMo-V2.6-Flash Free' } },
  }, null, 2)}\n`);
  const bad = await runMain(['plan', 'cart', '--brief', 'Brief', '--mode', 'interactive', '--root', root]);
  assert.equal(bad.error?.code, 'ENVIRONMENT', 'REQ-ALG-084: errore di ambiente');
  assert.match(bad.error?.message ?? '', /Riferimento modello non valido/, 'REQ-ALG-084: messaggio con il formato atteso');
  assert.equal(existsSyncLocal(outFile), false, 'REQ-ALG-084: il planner non viene avviato');
  await write(root, '.relay/config.json', `${JSON.stringify({
    cloud: { plannerCommand, models: { planner: 'fake/planner-model' } },
  }, null, 2)}\n`);
  const ok = await runMain(['plan', 'cart', '--brief', 'Brief', '--mode', 'interactive', '--replan', '--root', root]);
  assert.equal(ok.error, null, 'REQ-ALG-084: riferimento valido accettato');
  assert.equal(JSON.parse(await fs.readFile(outFile, 'utf8')).model, 'fake/planner-model');
});

// --- Statistiche (REQ-STS) ---

test('REQ-STS-011: ogni evento ha i campi comuni ts, event, project, feature e task', async () => {
  const root = await tempDir('sts11');
  await fs.mkdir(path.join(root, '.relay'), { recursive: true });
  const record = await recordEvent(root, 'merge', { commit: 'abc123', executor: 'local', feature: 'cart', task: 'cart/001' });
  for (const field of ['ts', 'event', 'project', 'feature', 'task']) assert.ok(field in record, `REQ-STS-011: campo ${field}`);
  assert.match(record.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.*Z$/, 'REQ-STS-011: data ora ISO in UTC');
  assert.equal(record.event, 'merge', 'REQ-STS-011: tipo di evento');
  assert.equal(record.project, path.basename(root), 'REQ-STS-011: nome della cartella principale');
  assert.equal(record.feature, 'cart', 'REQ-STS-011: slug');
  assert.equal(record.task, 'cart/001', 'REQ-STS-011: riferimento');
  assert.equal(record.commit, 'abc123', 'REQ-STS-011: campo specifico conservato');
  // Anche la riga su disco contiene gli stessi campi.
  const line = JSON.parse((await fs.readFile(path.join(root, '.relay', 'stats', 'runs.jsonl'), 'utf8')).trim(), 'REQ-STS-011: riga JSON');
  for (const field of ['ts', 'event', 'project', 'feature', 'task']) assert.ok(field in line, `REQ-STS-011: riga con ${field}`);
});

test('REQ-STS-021: stats stampa una tabella per gruppo e la riga di confronto con la baseline', async () => {
  const root = await tempDir('sts21');
  const attempt = (task, passed, seconds) => ({
    ts: '2026-01-01T00:00:00.000Z', event: 'attempt', project: 'prova', feature: 'cart', task,
    executor: 'local', model: 'm1', server_params_hash: 'deadbeef', attempt: 1, passed,
    fail_reason: null, tokens_in: 100, tokens_out: 200, cache_read: 0, seconds, tok_per_s: 20, turns: 1,
  });
  await write(root, '.relay/stats/runs.jsonl', `${[attempt('cart/001', true, 10), attempt('cart/002', true, 12)].map((row) => JSON.stringify(row)).join('\n')}\n`);
  await write(root, '.relay/stats/baseline.json', `${JSON.stringify({ model: 'm1', firstPass: 0.5, finalPass: 0.6, toolCall: 0.7, genTps: 25, importedAt: '2026-01-01T00:00:00.000Z' }, null, 2)}\n`);
  await write(root, '.relay/config.json', `${JSON.stringify({ stats: { window: 4 } }, null, 2)}\n`);
  const result = await runMain(['stats', '--root', root]);
  assert.equal(result.error, null, 'REQ-STS-021: stats completato');
  const text = result.out.join('\n');
  assert.match(text, /Gruppo m1\|deadbeef/, 'REQ-STS-021: tabella per gruppo');
  assert.match(text, /- Task avviati: 2/, 'REQ-STS-021: metriche del gruppo');
  assert.match(text, /- Pass al primo tentativo: 1/, 'REQ-STS-021: pass al primo tentativo');
  assert.match(text, /Baseline m1: firstPass 0\.5/, 'REQ-STS-021: riga di baseline');
  assert.match(text, /Confronto baseline: pass al primo tentativo 1 vs 0\.5/, 'REQ-STS-021: riga di confronto');
});

// --- Notifiche (REQ-NTF) ---

test('REQ-NTF-001: notify è una funzione interna e non esiste un comando per l utente', async () => {
  assert.equal(typeof notify, 'function', 'REQ-NTF-001: funzione notify(evento, dati)');
  const source = readFileSync(path.join(repoRoot, 'src', 'cli', 'router.mjs'), 'utf8');
  assert.equal(source.includes("cmd==='notify'"), false, 'REQ-NTF-001: nessun comando notify nel router');
  const result = await runMain(['notify']);
  assert.ok(result.error, 'REQ-NTF-001: il comando è rifiutato');
  assert.match(result.error.message, /Comando sconosciuto/, 'REQ-NTF-001: errore di uso');
});

test('REQ-NTF-005: il messaggio contiene il comando e al massimo 200 caratteri', async () => {
  const root = await tempDir('ntf5');
  await fs.mkdir(path.join(root, '.relay'), { recursive: true });
  const box = capture();
  try {
    await notify(root, 'plan_approval', {}, { notify: ['console'] }, []);
    await notify(root, 'needs_human', { ref: 'cart/001' }, { notify: ['console'] }, []);
  } finally {
    box.restore();
  }
  assert.equal(box.err.length, 2, 'REQ-NTF-005: una riga per notifica sul canale degli errori');
  const first = box.err[0].replace(/^\[relay\] /, '');
  assert.ok(first.includes('Esegui: relay approve'), `REQ-NTF-005: comando nel messaggio ("${first}")`);
  assert.ok(first.length <= 200, `REQ-NTF-005: massimo 200 caratteri (${first.length})`);
  const second = box.err[1].replace(/^\[relay\] /, '');
  assert.ok(second.includes('relay resume cart/001'), `REQ-NTF-005: riferimento nel comando ("${second}")`);
  assert.ok(second.length <= 200, `REQ-NTF-005: massimo 200 caratteri (${second.length})`);
});

test('REQ-NTF-007: il catalogo copre tutti gli eventi della sezione 10.16', async () => {
  const prd = await fs.readFile(path.join(repoRoot, 'prd', 'prd-relay.md'), 'utf8');
  const start = prd.indexOf('Catalogo degli eventi', prd.indexOf('### 10.16'));
  const section = prd.slice(start, prd.indexOf('\n---', start));
  const expected = [...section.matchAll(/^\|\s*`([a-z_]+)`\s*\|/gm)].map((match) => match[1]);
  assert.equal(expected.length, 14, 'REQ-NTF-007: quattordici eventi nel PRD');
  const catalog = notifyCatalog();
  assert.deepEqual(Object.keys(catalog).sort(), [...expected].sort(), 'REQ-NTF-007: catalogo completo');
  for (const [event, [message]] of Object.entries(catalog)) {
    assert.ok(message.length > 0, `REQ-NTF-007: messaggio per ${event}`);
  }
});
