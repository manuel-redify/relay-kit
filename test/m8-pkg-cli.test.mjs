import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync, { existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { main } from '../src/cli/router.mjs';
import { rootNotFound, approveActiveExists, taskNoHuman, gitDetachedHead, opencodeMissing } from '../src/cli/messages.mjs';
import { createUi } from '../src/core/ui.mjs';
import { writeAtomic } from '../src/core/atomic.mjs';
import { findRoot } from '../src/core/paths.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { validate, REQUIRED_SECTIONS } from '../src/core/validator.mjs';
import { schema, SCHEMAS } from '../src/core/schema.mjs';
import { STATES } from '../src/core/calculations.mjs';
import { parseFrontmatter } from '../src/core/frontmatter.mjs';
import { renderPlanTables } from '../src/core/planTable.mjs';
import { filteredEnv } from '../src/integrations/env.mjs';
import { taskGates, runGate, appendGateLog, integrationGate } from '../src/integrations/gates.mjs';
import { finalGate } from '../src/close/gate.mjs';
import { loadTypeScript } from '../src/map/providers/ts.mjs';
import { coverage } from './trace.mjs';

const exec = promisify(execFile);
const repoRoot = process.cwd();
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8p-${name}-`));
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

// Esegue main() catturando output, errore e codice di uscita, senza lasciare residui.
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

// Esegue bin/relay.mjs come processo (REQ-ERR-001: i codici di uscita).
async function relayBin(args, cwd = repoRoot) {
  const bin = path.join(repoRoot, 'bin', 'relay.mjs');
  try {
    const { stdout, stderr } = await exec(process.execPath, [bin, ...args], { cwd });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    return { stdout: error.stdout ?? '', stderr: error.stderr ?? '', code: error.code };
  }
}

function taskBody() {
  return [
    '', '## Obiettivo', '', 'Compito di prova per il test.', '',
    '## Contesto', '', 'Contesto di prova.', '',
    '## Accettazione', '', '- AC-1 il test passa.', '',
    '## Fuori scope', '', 'Tutto il resto.', '',
  ].join('\n');
}

function taskMd(feature, id, overrides = {}) {
  const front = {
    id: String(id).padStart(3, '0'),
    feature,
    title: 'Task di prova',
    status: 'todo',
    executor: 'local',
    risk: 'normal',
    priority: 'normal',
    depends_on: '[]',
    covers: '[AC-1]',
    files: '[src/app.ts]',
    test_cmd: 'node --version',
    ...overrides,
  };
  const lines = ['---', ...Object.entries(front).map(([key, value]) => `${key}: ${value}`), '---'];
  return `${lines.join('\n')}${taskBody()}`;
}

async function featureFixture(root, slug, taskOverrides = {}) {
  await write(root, `.relay/features/${slug}/PLAN.md`, [
    '---', `feature: ${slug}`, 'title: "Feature di prova"', 'status: approved', 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Criterio di prova', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Portare a termine la feature di prova.', '',
  ].join('\n'));
  await write(root, `.relay/features/${slug}/tasks/001-task.md`, taskMd(slug, 1, taskOverrides));
  await renderPlanTables(root);
  await fs.mkdir(path.join(root, '.relay', 'locks'), { recursive: true });
  return root;
}

function mjsFiles(...parts) {
  const base = path.join(repoRoot, ...parts);
  return readdirSync(base, { recursive: true })
    .map((rel) => String(rel).split(path.sep).join('/'))
    .filter((rel) => rel.endsWith('.mjs'))
    .map((rel) => ({ rel, text: readFileSync(path.join(base, rel), 'utf8') }));
}

// --- Pacchetto (REQ-PKG) ---

test('REQ-PKG-001/REQ-PKG-002/REQ-PKG-003: pacchetto ESM con bin relay eseguibile', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module', 'REQ-PKG-001: moduli ESM');
  assert.equal(pkg.bin.relay, 'bin/relay.mjs', 'REQ-PKG-002: voce bin');
  const bin = await fs.readFile(path.join(repoRoot, 'bin', 'relay.mjs'), 'utf8');
  assert.match(bin, /^#!\/usr\/bin\/env node\b/, 'REQ-PKG-003: shebang per npx e installazione globale');
  const { stdout } = await exec(process.execPath, ['bin/relay.mjs', '--help'], { cwd: repoRoot });
  assert.match(stdout, /Uso: relay/, 'REQ-PKG-003: il bin si esegue senza build né privilegi');
  assert.equal(pkg.scripts?.prepare, undefined, 'REQ-PKG-003: nessuno script di build');
  assert.equal(pkg.scripts?.postinstall, undefined, 'REQ-PKG-003: nessuno script che richiede privilegi');
});

test('REQ-PKG-010/REQ-PKG-012/REQ-PKG-013: dipendenze minime, node:test e soli moduli integrati', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['typescript', 'yaml'], 'REQ-PKG-010: solo yaml e typescript');
  assert.equal(pkg.devDependencies, undefined, 'REQ-PKG-010: nessuna dipendenza di sviluppo');
  assert.match(pkg.scripts.test, /node --test/, 'REQ-PKG-012: test runner integrato');
  const externals = new Set();
  const details = [];
  for (const { rel, text } of [...mjsFiles('src'), ...mjsFiles('bin')]) {
    for (const match of text.matchAll(/(?:\bfrom|\bimport\s*\()\s*['"]([^'"]+)['"]/g)) {
      const spec = match[1];
      // Scarta i falsi positivi: uno specificatore di modulo non ha spazi, punti e virgola o a capo.
      if (!/^[.a-z@][\w@:./-]*$/i.test(spec)) continue;
      if (spec.startsWith('.') || spec.startsWith('node:')) continue;
      externals.add(spec);
      details.push(`${spec} <- ${rel}`);
    }
  }
  // typescript non è importato staticamente: è caricato con createRequire (REQ-PKG-011).
  assert.deepEqual([...externals].sort(), ['yaml'], `REQ-PKG-013: solo moduli integrati o le due dipendenze (${details.join('; ')})`);
});

test('REQ-PKG-005: findRoot sale fino a .relay/.git e --root prevale', async () => {
  const root = await tempDir('pkg5');
  await fs.mkdir(path.join(root, '.relay'), { recursive: true });
  const nested = path.join(root, 'a', 'b');
  await fs.mkdir(nested, { recursive: true });
  assert.equal(findRoot(nested), root, 'REQ-PKG-005: la ricerca sale dalla cartella corrente');
  assert.equal(findRoot(nested, path.join(root, 'x')), path.join(root, 'x'), 'REQ-PKG-005: --root prevale');
  // Nessuna cartella .relay/.git lungo la salita: errore di ambiente.
  const original = fsSync.existsSync;
  try {
    fsSync.existsSync = () => false;
    assert.throws(() => findRoot(nested), (error) => error.code === 'ENVIRONMENT', 'REQ-PKG-005: senza root errore ENVIRONMENT');
  } finally {
    fsSync.existsSync = original;
  }
});

test('REQ-PKG-011: loadTypeScript usa il typescript del progetto se esiste', async () => {
  const project = await tempDir('pkg11');
  const fake = path.join(project, 'node_modules', 'typescript');
  await fs.mkdir(fake, { recursive: true });
  await fs.writeFile(path.join(fake, 'package.json'), JSON.stringify({ name: 'typescript', version: '0.0.0-fake', main: 'index.js' }));
  await fs.writeFile(path.join(fake, 'index.js'), 'module.exports = { marker: "progetto" };\n');
  const withProject = loadTypeScript(project);
  assert.equal(withProject.source, 'progetto', 'REQ-PKG-011: il typescript del progetto');
  assert.equal(withProject.ts.marker, 'progetto');
  const bare = await tempDir('pkg11b');
  const fallback = loadTypeScript(bare);
  assert.equal(fallback.source, 'relay', 'REQ-PKG-011: fallback su quello di relay');
  assert.equal(typeof fallback.ts.createSourceFile, 'function', 'REQ-PKG-011: il modulo di relay funziona');
});

// --- Interfaccia a riga di comando (REQ-CLI) ---

test('REQ-CLI-001/REQ-CLI-002: sintassi con le opzioni comuni per ogni comando', async () => {
  const help = await runMain(['--help']);
  assert.match(help.out.join('\n'), /Uso: relay <init\|validate\|/, 'REQ-CLI-001: sintassi <comando> [argomenti] [opzioni]');
  const commands = ['init', 'validate', 'status', 'approve', 'next', 'schema', 'resume', 'map', 'plan-prd', 'plan', 'run', 'review', 'close', 'close-prd', 'stats'];
  for (const command of commands) {
    const result = await runMain([command, '--help']);
    assert.equal(result.error, null, `REQ-CLI-002: ${command} --help non fallisce`);
    assert.match(result.out.join('\n'), /Uso:/, `REQ-CLI-002: ${command} accetta --help`);
  }
  const root = await featureFixture(await tempDir('cli2'), 'cart');
  const withOptions = await runMain(['validate', '--root', root, '--json', '--no-color', '--verbose']);
  assert.equal(withOptions.error, null, 'REQ-CLI-002: --root/--json/--no-color/--verbose accettati');
});

test('REQ-CLI-003: con --json lo standard output contiene solo JSON valido', async () => {
  const root = await featureFixture(await tempDir('cli3'), 'cart');
  const result = await runMain(['status', '--json', '--root', root]);
  assert.equal(result.error, null);
  const value = JSON.parse(result.out.join('\n'), 'REQ-CLI-003: tutta l\'uscita è JSON');
  assert.ok(Array.isArray(value.prds) && Array.isArray(value.features) && Array.isArray(value.actions));
  const validateResult = await runMain(['validate', '--json', '--root', root]);
  const issues = JSON.parse(validateResult.out.join('\n'));
  assert.ok(Array.isArray(issues), 'REQ-CLI-003: validate --json è una lista');
});

test('REQ-CLI-004: gli errori vanno in italiano sul canale degli errori', async () => {
  const result = await relayBin(['comando-inesistente']);
  assert.equal(result.code, 2, 'REQ-CLI-004/REQ-CLI-008: codice 2 per comando sconosciuto');
  assert.match(result.stderr, /Comando sconosciuto\./, 'REQ-CLI-004: messaggio in italiano su stderr');
  assert.match(result.stderr, /Uso: relay/, 'REQ-CLI-004: mostra l\'uso');
  assert.doesNotMatch(result.stderr, /Unknown command|Usage:/, 'REQ-CLI-004: nessun testo inglese');
  assert.equal(result.stdout.trim(), '', 'REQ-CLI-004: nulla sullo standard output');
});

test('REQ-CLI-005: il colore è attivo solo su terminale senza --no-color né NO_COLOR', () => {
  assert.equal(createUi({ stream: { isTTY: true }, env: {} }).color, true, 'REQ-CLI-005: terminale');
  assert.equal(createUi({ stream: { isTTY: false }, env: {} }).color, false, 'REQ-CLI-005: non terminale');
  assert.equal(createUi({ stream: { isTTY: true }, noColor: true, env: {} }).color, false, 'REQ-CLI-005: --no-color');
  assert.equal(createUi({ stream: { isTTY: true }, env: { NO_COLOR: '1' } }).color, false, 'REQ-CLI-005: NO_COLOR');
});

test('REQ-CLI-007: approve prende il blocco di stato e riscrive masterplan e indice', async () => {
  const root = await tempDir('cli7');
  await write(root, 'prd/demo.md', 'Contenuto del PRD di prova.\n');
  await write(root, '.relay/masterplans/demo.yaml', [
    'prd: demo', 'title: "Demo"', 'sources:', '  - prd/demo.md', 'status: draft', 'features:',
    '  - slug: cart', '    closed: false', '',
  ].join('\n'));
  await featureFixture(root, 'cart');
  await fs.rm(path.join(root, '.relay', 'MASTERPLAN.md'), { force: true });
  const result = await runMain(['approve', 'demo', '--root', root]);
  assert.equal(result.error, null, 'REQ-CLI-007: approve completato');
  const master = await fs.readFile(path.join(root, '.relay', 'masterplans', 'demo.yaml'), 'utf8');
  assert.match(master, /status: approved/, 'REQ-CLI-007: stato aggiornato sotto blocco');
  assert.match(master, /hash: [0-9a-f]{64}/, 'REQ-CLI-007: hash dei sorgenti');
  const index = await fs.readFile(path.join(root, '.relay', 'MASTERPLAN.md'), 'utf8');
  assert.match(index, /demo: 0\/1 feature chiuse/, 'REQ-CLI-007: indice riscritto');
  assert.ok(existsSync(path.join(root, '.relay', 'masterplans', 'demo.md')), 'REQ-CLI-007: indice del masterplan riscritto');
});

// --- Strategia di test (REQ-TST) ---

test('REQ-TST-001: test unitari per ogni area della sezione 15.1', async () => {
  const sources = mjsFiles('test').map((file) => file.text).join('\n');
  const areas = [
    ['frontmatter', 'core/frontmatter'],
    ['validatore', 'core/validator'],
    ['calcolo della fase', 'featurePhase'],
    ['eseguibilità', 'executable'],
    ['ordinamento', 'orderTasks'],
    ['impatto', 'map/impact'],
    ['composizione del prompt', 'core/prompt'],
    ['generazione di masterplan', 'core/masterplan'],
    ['metriche delle statistiche', 'stats/stats'],
    ['canali di notifica', 'core/notify'],
  ];
  for (const [label, marker] of areas) {
    assert.ok(sources.includes(marker), `REQ-TST-001: test per ${label} (${marker})`);
  }
});

test('REQ-TST-002: test di integrazione con git reale in cartelle temporanee e programmi finti', async () => {
  const files = m8TestFiles();
  assert.ok(files.some((file) => file.text.includes('mkdtemp') && file.text.includes("'git'")), 'REQ-TST-002: git reale in cartelle temporanee');
  assert.ok(files.some((file) => file.text.includes('fakePi') || file.text.includes('FAKE_PI')), 'REQ-TST-002: programmi finti');
});

function m8TestFiles() {
  return readdirSync(path.join(repoRoot, 'test'))
    .filter((name) => name.endsWith('.test.mjs'))
    .map((name) => ({ name, text: readFileSync(path.join(repoRoot, 'test', name), 'utf8') }));
}

test('REQ-TST-003: i programmi finti richiesti sono presenti nella suite', async () => {
  const files = m8TestFiles();
  const all = files.map((file) => file.text).join('\n');
  assert.ok(all.includes('FAKE_SCENARIO'), 'REQ-TST-003: Pi finto con scenario JSON');
  assert.ok(files.some((file) => file.name === 'm5-review.test.mjs' && file.text.includes('FAKE_OC')), 'REQ-TST-003: OpenCode finto');
  assert.ok(all.includes('/v1/models') && all.includes('/health'), 'REQ-TST-003: server llama finto');
  assert.ok(all.includes('RELAY_POWERSHELL'), 'REQ-TST-003: PowerShell finto');
});

test('REQ-TST-004: ogni test nomina un REQ- e trace elenca i requisiti senza test', async () => {
  const prd = (await Promise.all(['prd-relay.md', 'prd-cli-ux-relay.md']
    .map((file) => fs.readFile(path.join(repoRoot, 'prd', file), 'utf8')))).join('\n');
  const files = m8TestFiles().map((file) => [file.name, file.text]);
  const result = coverage({ prd, files });
  assert.deepEqual(result.testsWithoutId, [], 'REQ-TST-004: nessun test senza identificatore');
  assert.deepEqual(result.unknown, [], 'REQ-TST-004: nessun identificatore sconosciuto');
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.trace, /trace\.mjs/, 'REQ-TST-004: script npm run trace');
  const trace = await fs.readFile(path.join(repoRoot, 'test', 'trace.mjs'), 'utf8');
  assert.match(trace, /Requisiti senza test/, 'REQ-TST-004: trace elenca i requisiti senza test');
});

// --- Formato dei file (REQ-FMT) ---

test('REQ-FMT-003: l\'id numerico è trattato come testo con zeri a sinistra', async () => {
  const root = await tempDir('fmt3');
  await featureFixture(root, 'cart');
  const source = path.join(root, '.relay', 'features', 'cart', 'tasks', '001-task.md');
  const target = path.join(root, '.relay', 'features', 'cart', 'tasks', '012-task.md');
  // Il parser YAML può leggere `12` come numero: il nome del file resta con zeri.
  const text = await fs.readFile(source, 'utf8');
  await fs.writeFile(target, text.replace('id: 001', 'id: 12'), 'utf8');
  await fs.rm(source);
  const data = parseFrontmatter(await fs.readFile(target, 'utf8')).data;
  assert.equal(typeof data.id, 'number', 'REQ-FMT-003: il parser legge l\'id come numero');
  assert.equal(String(data.id).padStart(3, '0'), '012', 'REQ-FMT-003: l\'id si riempie con zeri a sinistra');
  const issues = await validate(root, DEFAULTS);
  assert.equal(issues.filter((issue) => issue.message.includes('id nel nome')).length, 0, 'REQ-FMT-003: nessun errore di corrispondenza nome/id');
});

test('REQ-FMT-005/REQ-NFR-006: ogni scrittura è atomica e non lascia temporanei', async () => {
  const dir = await tempDir('fmt5');
  const file = path.join(dir, 'target.md');
  await writeAtomic(file, 'prima\n');
  await writeAtomic(file, 'seconda\n');
  assert.equal(await fs.readFile(file, 'utf8'), 'seconda\n', 'REQ-FMT-005: la rinomina sovrascrive il contenuto');
  const leftovers = (await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'REQ-FMT-005: nessun file temporaneo residuo');
  // La stessa proprietà vale per i file di configurazione e log.
  await writeAtomic(path.join(dir, 'deep', 'nested.json'), '{}\n');
  assert.ok(existsSync(path.join(dir, 'deep', 'nested.json')));
});

test('REQ-FMT-006: nome file e id del frontmatter devono coincidere', async () => {
  const root = await tempDir('fmt6');
  await featureFixture(root, 'cart');
  await write(root, '.relay/features/cart/tasks/002-task.md', taskMd('cart', 1));
  const issues = await validate(root, DEFAULTS);
  assert.ok(issues.some((issue) => issue.message === 'id nel nome non coincide con il frontmatter' && issue.file.endsWith('002-task.md')), 'REQ-FMT-006: errore sul file sbagliato');
});

test('REQ-FMT-007: il testo dei file è UTF-8 con fine riga \\n', async () => {
  const dir = await tempDir('fmt7');
  const file = path.join(dir, 'utf8.md');
  await writeAtomic(file, 'Sezione àèìòù\nseconda riga\r\n');
  const bytes = await fs.readFile(file);
  assert.ok(bytes.includes(Buffer.from([0xc3, 0xa0])), 'REQ-FMT-007: carattere UTF-8 intatto');
  assert.equal(bytes.toString('utf8'), 'Sezione àèìòù\nseconda riga\n', 'REQ-FMT-007: solo \\n, anche da CRLF');
  assert.equal(bytes.includes(Buffer.from([0x0d, 0x0a])), false, 'REQ-FMT-007: nessun \\r\\n');
});

// --- Configurazione (REQ-CFG) ---

test('REQ-CFG-003: un JSON di configurazione non valido è rifiutato con il percorso', async () => {
  const root = await tempDir('cfg3');
  await write(root, '.relay/config.json', '{ non è JSON');
  const result = await runMain(['validate', '--root', root]);
  assert.ok(result.error, 'REQ-CFG-003: il comando è rifiutato');
  assert.match(result.error.message, /Configurazione JSON non valida/, 'REQ-CFG-003: messaggio chiaro');
  assert.ok(result.error.message.includes(path.join(root, '.relay', 'config.json')), 'REQ-CFG-003: cita il percorso del file');
});

test('REQ-CFG-004: le chiavi sconosciute della configurazione sono un avviso', async () => {
  const root = await tempDir('cfg4');
  await write(root, '.relay/config.json', `${JSON.stringify({ ...DEFAULTS, chiaveSparita: 1 }, null, 2)}\n`);
  const result = await runMain(['validate', '--root', root]);
  assert.equal(result.error, null, 'REQ-CFG-004: non è un errore');
  assert.ok(result.err.some((line) => line.includes('[relay] Avviso:') && line.includes('Chiave sconosciuta chiaveSparita')), 'REQ-CFG-004: avviso sul canale degli errori');
});

// --- Validatore (REQ-VAL) ---

test('REQ-VAL-001: con uno slug l\'ambito è solo quella feature', async () => {
  const root = await tempDir('val1');
  await featureFixture(root, 'pulita');
  await featureFixture(root, 'sporca');
  const dirty = path.join(root, '.relay', 'features', 'sporca', 'tasks', '001-task.md');
  const broken = (await fs.readFile(dirty, 'utf8')).replace('## Contesto', '## Contesto Rimossa');
  await fs.writeFile(dirty, broken, 'utf8');
  const all = await validate(root, DEFAULTS);
  assert.ok(all.some((issue) => issue.file.endsWith(path.join('sporca', 'tasks', '001-task.md'))), 'REQ-VAL-001: senza argomento controlla tutto');
  const scoped = await validate(root, DEFAULTS, 'pulita');
  assert.deepEqual(scoped.filter((issue) => issue.file.includes('sporca')), [], 'REQ-VAL-001: con lo slug controlla solo quella feature');
  assert.deepEqual(scoped, [], 'REQ-VAL-001: la feature scelta è pulita');
});

test('REQ-VAL-003/REQ-VAL-005: una riga per violazione, il totale e il codice 1', async () => {
  const root = await tempDir('val3');
  await featureFixture(root, 'cart');
  await write(root, '.relay/features/cart/tasks/002-task.md', taskMd('cart', 1));
  const bad = await runMain(['validate', '--root', root]);
  assert.equal(bad.exitCode, 1, 'REQ-VAL-005: codice 1 con almeno un errore');
  const errorLines = bad.out.filter((line) => /^ERRORE .+: /.test(line));
  assert.ok(errorLines.length >= 1, 'REQ-VAL-003: riga ERRORE <file>: <messaggio>');
  assert.match(errorLines[0], /^ERRORE \S+: .+/, 'REQ-VAL-003: formato della riga');
  assert.ok(bad.out.some((line) => /^Totale: \d+ errori, \d+ avvisi$/.test(line)), 'REQ-VAL-003: totale in fondo');
  const clean = await runMain(['validate', '--root', await featureFixture(await tempDir('val3b'), 'ok')]);
  assert.equal(clean.exitCode, 0, 'REQ-VAL-005: codice 0 senza errori');
  assert.ok(clean.out.some((line) => line === 'Totale: 0 errori, 0 avvisi'), 'REQ-VAL-003: totale a zero');
});

test('REQ-VAL-004: con --json la lista ha level, file e message', async () => {
  const root = await tempDir('val4');
  await featureFixture(root, 'cart');
  await write(root, '.relay/features/cart/tasks/002-task.md', taskMd('cart', 1));
  const result = await runMain(['validate', '--json', '--root', root]);
  const issues = JSON.parse(result.out.join('\n'));
  assert.ok(issues.length >= 1, 'REQ-VAL-004: almeno una violazione');
  for (const issue of issues) {
    assert.deepEqual(Object.keys(issue).sort(), ['file', 'level', 'message'], 'REQ-VAL-004: i tre campi');
    assert.ok(['error', 'warning'].includes(issue.level));
    assert.equal(typeof issue.file, 'string');
    assert.equal(typeof issue.message, 'string');
  }
});

test('REQ-VAL-006: valida 200 task in meno di 1 secondo', async () => {
  const root = await tempDir('val6');
  await write(root, '.relay/config.json', `${JSON.stringify(DEFAULTS, null, 2)}\n`);
  await featureFixture(root, 'demo');
  for (let id = 2; id <= 200; id += 1) {
    await write(root, `.relay/features/demo/tasks/${String(id).padStart(3, '0')}-task.md`, taskMd('demo', id));
  }
  await renderPlanTables(root);
  const started = Date.now();
  const issues = await validate(root, DEFAULTS);
  const elapsed = Date.now() - started;
  assert.deepEqual(issues, [], 'REQ-VAL-006: i 200 task sono validi');
  assert.ok(elapsed < 1000, `REQ-VAL-006: ${elapsed} ms per 200 task`);
});

test('REQ-VAL-002: la sezione ## Task mancante o desincronizzata è un errore', async () => {
  const root = await tempDir('valtab');
  await featureFixture(root, 'cart');
  const planFile = path.join(root, '.relay', 'features', 'cart', 'PLAN.md');
  assert.deepEqual(await validate(root, DEFAULTS), [], 'REQ-VAL-002: la tabella generata è valida');

  const base = await fs.readFile(planFile, 'utf8');
  await fs.writeFile(planFile, base.replace(/\n## Task[\s\S]*$/, '\n'), 'utf8');
  const missing = await validate(root, DEFAULTS);
  assert.ok(missing.some((issue) => issue.message.includes('sezione ## Task mancante')), 'REQ-VAL-002: sezione assente');
  assert.ok(missing.some((issue) => issue.message.includes('relay status')), 'REQ-VAL-002: il messaggio indica il comando per rigenerarla');

  await renderPlanTables(root);
  await write(root, '.relay/features/cart/tasks/002-task.md', taskMd('cart', 2));
  const stale = await validate(root, DEFAULTS);
  assert.ok(stale.some((issue) => issue.message.includes('desincronizzata') && issue.message.includes('002')), 'REQ-VAL-002: riga del nuovo task mancante');

  await renderPlanTables(root);
  assert.deepEqual(await validate(root, DEFAULTS), [], 'REQ-VAL-002: dopo la rigenerazione è di nuovo valida');
});

// --- Schema (REQ-SCH) ---

test('REQ-SCH-002/REQ-SCH-003: schema dalle definizioni del validatore e --json coerente', async () => {
  const taskFields = SCHEMAS.task.fields;
  for (const section of REQUIRED_SECTIONS) {
    assert.ok(taskFields.includes(section), `REQ-SCH-002: sezione ${section} presente perché letta da REQUIRED_SECTIONS`);
  }
  assert.ok(taskFields.includes(STATES.join('|')), 'REQ-SCH-002: stati letti da STATES');
  assert.ok(SCHEMAS.config.fields.includes(Object.keys(DEFAULTS).join(', ')), 'REQ-SCH-002: chiavi lette da DEFAULTS');
  const root = await tempDir('sch');
  await fs.mkdir(path.join(root, '.relay'), { recursive: true });
  const markdown = await runMain(['schema', 'task', '--root', root]);
  assert.ok(markdown.out.join('\n').includes(REQUIRED_SECTIONS.join(', ')), 'REQ-SCH-002: l\'output usa le stesse definizioni');
  const json = await runMain(['schema', 'task', '--json', '--root', root]);
  const value = JSON.parse(json.out.join('\n'), 'REQ-SCH-003: JSON valido');
  assert.equal(value.name, 'task');
  assert.equal(value.fields, SCHEMAS.task.fields, 'REQ-SCH-003: stessa descrizione della versione Markdown');
  assert.equal(value.title, SCHEMAS.task.title);
  const direct = schema('task', true);
  assert.deepEqual(value, direct, 'REQ-SCH-003: identico all\'output diretto');
});

// --- Sicurezza (REQ-SEC) ---

test('REQ-SEC-001: l\'ambiente dei programmi esterni è filtrato', async () => {
  const previous = {};
  for (const name of ['MY_ALLOWED', 'MY_API_KEY', 'RELAY_OTHER']) {
    previous[name] = process.env[name];
    delete process.env[name];
  }
  try {
    process.env.MY_ALLOWED = 'visibile';
    process.env.MY_API_KEY = 'segreto-non-deve-passare';
    process.env.RELAY_OTHER = 'non-allowato';
    const env = filteredEnv({ env: { allow: ['MY_ALLOWED'] } }, { CI: '1' });
    const pathName = Object.keys(env).find((name) => name.toLowerCase() === 'path');
    assert.ok(pathName, 'REQ-SEC-001: PATH sempre presente');
    assert.equal(env.MY_ALLOWED, 'visibile', 'REQ-SEC-001: env.allow supera il filtro');
    assert.equal(env.MY_API_KEY, undefined, 'REQ-SEC-001: le chiavi di accesso non passano');
    assert.equal(env.RELAY_OTHER, undefined, 'REQ-SEC-001: le altre variabili non passano');
    assert.equal(env.CI, '1', 'REQ-SEC-001: gli extra richiesti passano');
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('REQ-SEC-003/REQ-SEC-004: test_cmd con caratteri vietati o senza prefisso è rifiutato', async () => {
  const root = await tempDir('sec3');
  await featureFixture(root, 'cart');
  const file = path.join(root, '.relay', 'features', 'cart', 'tasks', '001-task.md');
  const base = await fs.readFile(file, 'utf8');

  await fs.writeFile(file, base.replace('test_cmd: node --version', 'test_cmd: node ok; rm -rf .'), 'utf8');
  let issues = await validate(root, DEFAULTS);
  assert.ok(issues.some((issue) => issue.message === 'test_cmd contiene caratteri non ammessi'), 'REQ-SEC-003: ; rifiutato');

  await fs.writeFile(file, base.replace('test_cmd: node --version', 'test_cmd: curl https://esempio.it'), 'utf8');
  issues = await validate(root, DEFAULTS);
  assert.ok(issues.some((issue) => issue.message === 'test_cmd contiene una parola non ammessa'), 'REQ-SEC-003: deniedWords rifiutato');

  await fs.writeFile(file, base.replace('test_cmd: node --version', 'test_cmd: echo ciao'), 'utf8');
  issues = await validate(root, DEFAULTS);
  assert.ok(issues.some((issue) => issue.message === 'test_cmd non inizia con un prefisso ammesso'), 'REQ-SEC-004: prefisso mancante rifiutato');

  await fs.writeFile(file, base, 'utf8');
  issues = await validate(root, DEFAULTS);
  assert.deepEqual(issues, [], 'REQ-SEC-003/004: il test_cmd originale è accettato');
});

test('REQ-SEC-005: non viene eseguito testo da piani o risposte, solo test_cmd e gate', async () => {
  const offenders = mjsFiles('src').filter((file) => /\beval\s*\(|new Function\s*\(/.test(file.text));
  assert.deepEqual(offenders.map((file) => file.rel), [], 'REQ-SEC-005: nessun eval dinamico nel sorgente');
  const dir = await tempDir('sec5');
  const canary = path.join(dir, 'CANARY.txt');
  const task = {
    test_cmd: 'node -e "process.exit(0)"',
    body: `## Obiettivo\n\nnode -e "require('node:fs').writeFileSync('${canary}', 'x')"\n`,
  };
  const gates = await taskGates(task, { gates: { typecheck: null, lint: null } }, dir);
  assert.ok(gates.passed, 'REQ-SEC-005: il test_cmd verde fa passare il gate');
  assert.equal(existsSync(canary), false, 'REQ-SEC-005: il testo del corpo del task non viene eseguito');
});

test('REQ-SEC-007: al cloud si manda codice solo con opencode run', async () => {
  const files = mjsFiles('src');
  const usingCommand = files.filter((file) => file.text.includes('opencodeCommand')).map((file) => file.rel).sort();
  assert.deepEqual(usingCommand, ['cli/messages.mjs', 'core/config.mjs', 'integrations/opencode.mjs'], 'REQ-SEC-007: il comando di OpenCode è letto solo in un punto');
  const opencode = files.find((file) => file.rel === 'integrations/opencode.mjs').text;
  assert.ok(opencode.includes("['run',"), 'REQ-SEC-007: solo il sottocomando run');
  assert.ok(opencode.includes("'--version'"), 'REQ-SEC-007: solo la verifica di versione');
  const models = new Set();
  for (const file of files) for (const match of file.text.matchAll(/models\??\.(developer|reviewer|planner)\b/g)) models.add(match[1]);
  assert.deepEqual([...models].sort(), ['developer', 'planner', 'reviewer'], 'REQ-SEC-007: solo i ruoli previsti');
});

test('REQ-SEC-008: nessuna chiave di accesso letta, salvata o stampata', async () => {
  const files = mjsFiles('src');
  const allowed = new Set(['RELAY_POWERSHELL', 'RELAY_NOTIFY_TEXT']);
  const read = new Set();
  for (const file of files) {
    for (const match of file.text.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) read.add(match[1]);
  }
  for (const name of read) {
    assert.ok(allowed.has(name), `REQ-SEC-008: nessuna variabile di segreto letta (letta: ${name})`);
  }
  const entries = files.filter((file) => /Object\.entries\(\s*process\.env\s*\)/.test(file.text)).map((file) => file.rel);
  assert.deepEqual(entries, ['integrations/env.mjs'], 'REQ-SEC-008: l\'ambiente si legge solo nel filtro');
});

// --- Errori (REQ-ERR) ---

test('REQ-ERR-001: le classi di errore hanno i codici di uscita previsti', async () => {
  // Uso → 2
  const usage = await relayBin(['run', '--max-tasks', 'x']);
  assert.equal(usage.code, 2, 'REQ-ERR-001: classe Uso');
  assert.match(usage.stderr, /max-tasks/);
  // Ambiente → 5 con la correzione nel messaggio
  const bare = await tempDir('err-env');
  const environment = await relayBin(['init'], bare);
  assert.equal(environment.code, 5, 'REQ-ERR-001: classe Ambiente');
  assert.match(environment.stderr, /repository git/, 'REQ-ERR-001: messaggio con la correzione');
  // Dati → 1 con il percorso
  const dataRoot = await tempDir('err-data');
  await write(dataRoot, '.relay/config.json', '{ non è JSON');
  const data = await relayBin(['validate', '--root', dataRoot], dataRoot);
  assert.equal(data.code, 1, 'REQ-ERR-001: classe Dati');
  assert.ok(data.stderr.includes(path.join(dataRoot, '.relay', 'config.json')), 'REQ-ERR-001: percorso nel messaggio');
  // Interno → 1, messaggio breve su stderr e dettagli in .relay/relay-error.log
  const innerRoot = await tempDir('err-inner');
  await fs.mkdir(path.join(innerRoot, '.relay', 'locks'), { recursive: true });
  const inner = await relayBin(['approve', 'feature-inesistente'], innerRoot);
  assert.equal(inner.code, 1, 'REQ-ERR-001: classe Interno');
  assert.equal(inner.stderr.trim().split('\n').length, 1, 'REQ-ERR-001: messaggio breve');
  const log = await fs.readFile(path.join(innerRoot, '.relay', 'relay-error.log'), 'utf8');
  assert.match(log, /feature-inesistente/, 'REQ-ERR-001: dettagli nel log');
  assert.ok(log.includes('at '), 'REQ-ERR-001: stack nel log');
  // Blocco → 6: la mappa del binario
  const bin = await fs.readFile(path.join(repoRoot, 'bin', 'relay.mjs'), 'utf8');
  assert.match(bin, /error\.code === 'LOCK'\) process\.exitCode = 6/, 'REQ-ERR-001: classe Blocco');
});

test('REQ-ERR-005: ogni messaggio di errore dice cosa è successo e cosa fare', () => {
  const messages = [
    rootNotFound,
    approveActiveExists,
    taskNoHuman('cart/001'),
    gitDetachedHead,
    opencodeMissing('opencode', 1),
  ];
  const action = /(esegui|usa|passa|installa|imposta|correggi|configura)\b/i;
  for (const message of messages) {
    assert.match(message, action, `REQ-ERR-005: istruzione in "${message}"`);
    assert.ok(message.length > 20, 'REQ-ERR-005: descrive anche cosa è successo');
  }
});

// --- Gate (REQ-GAT, REQ-ALG-09x) ---

test('REQ-GAT-001: ogni gate gira con una shell, nella cartella del worktree, con CI=1', async () => {
  const dir = await tempDir('gat1');
  await write(dir, 'probe.cjs', "console.log('CWD=' + process.cwd()); console.log('CI=' + process.env.CI); console.log('ALLOW=' + (process.env.MY_KEY || 'no'));\n");
  const gate = await runGate('test', 'node probe.cjs && echo SHELL_OK', { config: { env: { allow: [] } }, cwd: dir, timeoutMs: 15000 });
  assert.ok(gate.ok, `REQ-GAT-001: gate verde (${gate.output})`);
  assert.ok(gate.output.includes(`CWD=${dir}`), 'REQ-GAT-001: cwd del worktree');
  assert.ok(gate.output.includes('CI=1'), 'REQ-GAT-001: CI=1 nell\'ambiente filtrato');
  assert.ok(gate.output.includes('SHELL_OK'), 'REQ-GAT-001: il comando passa per una shell');
});

test('REQ-ALG-090/REQ-ALG-095: gate del task in ordine, saltati se null, stop al primo rosso', async () => {
  const dir = await tempDir('alg90');
  await write(dir, 'mark.cjs', "require('node:fs').appendFileSync('order.log', process.argv[2] + '\\n');\n");
  const config = { gates: { typecheck: 'node mark.cjs typecheck', lint: null, timeoutSeconds: {} } };
  const ok = await taskGates({ test_cmd: 'node mark.cjs test' }, config, dir);
  assert.ok(ok.passed, 'REQ-ALG-090: gate verdi');
  assert.equal(await fs.readFile(path.join(dir, 'order.log'), 'utf8'), 'typecheck\ntest\n', 'REQ-ALG-090: typecheck, lint saltato, test_cmd');
  assert.equal(ok.output.includes('## lint'), false, 'REQ-ALG-090: un gate con comando nullo è saltato');

  const failing = await taskGates(
    { test_cmd: 'node mark.cjs non-dovuto-essere-eseguito' },
    { gates: { typecheck: 'node -e "process.exit(1)"', lint: null, timeoutSeconds: {} } },
    dir,
  );
  assert.equal(failing.passed, false, 'REQ-ALG-095: gate rosso');
  assert.equal(failing.failedGate, 'typecheck', 'REQ-ALG-095: la causa è il primo gate rosso');
  const order = await fs.readFile(path.join(dir, 'order.log'), 'utf8');
  assert.equal(order.includes('non-dovuto-essere-eseguito'), false, 'REQ-ALG-095: ci si ferma al primo gate rosso');
});

test('REQ-ALG-091: il gate di integrazione è typecheck e test completo', async () => {
  const dir = await tempDir('alg91');
  await write(dir, 'mark.cjs', "require('node:fs').appendFileSync('order.log', process.argv[2] + '\\n');\n");
  const config = { gates: { typecheck: 'node mark.cjs typecheck', lint: 'node mark.cjs lint', test: 'node mark.cjs test', timeoutSeconds: {} } };
  const gate = await integrationGate(config, dir);
  assert.ok(gate.passed, 'REQ-ALG-091: gate di integrazione verde');
  assert.equal(await fs.readFile(path.join(dir, 'order.log'), 'utf8'), 'typecheck\ntest\n', 'REQ-ALG-091: typecheck e test, mai lint');
});

test('REQ-GAT-002/REQ-ALG-094: output unito salvato nel log del tentativo', async () => {
  const dir = await tempDir('gat2');
  await write(dir, 'both.cjs', "console.log('RIGA-STDOUT'); console.error('RIGA-STDERR');\n");
  const gate = await runGate('test', 'node both.cjs', { config: {}, cwd: dir, timeoutMs: 15000 });
  assert.ok(gate.output.includes('RIGA-STDOUT'), 'REQ-GAT-002: stdout nel testo unito');
  assert.ok(gate.output.includes('RIGA-STDERR'), 'REQ-GAT-002: stderr nel testo unito');
  const logDir = path.join(dir, 'logs', '001');
  await appendGateLog(logDir, 2, gate.output);
  const log = await fs.readFile(path.join(logDir, 'attempt-2.gates.log'), 'utf8');
  assert.ok(log.includes('RIGA-STDOUT') && log.includes('RIGA-STDERR'), 'REQ-ALG-094: log del tentativo');
  await appendGateLog(logDir, 3, 'altro tentativo');
  const after = await fs.readFile(path.join(logDir, 'attempt-3.gates.log'), 'utf8');
  assert.equal(after, 'altro tentativo\n', 'REQ-ALG-094: un file per tentativo');
});

test('REQ-GAT-003/REQ-ALG-093: oltre il limite il gate è rosso e il processo con i figli è fermato', async () => {
  const dir = await tempDir('gat3');
  await write(dir, 'slow.cjs', [
    "const fs = require('node:fs');",
    'setTimeout(() => { fs.writeFileSync("late.txt", "x"); }, 1500);',
    'setTimeout(() => {}, 10000);',
    '',
  ].join('\n'));
  const started = Date.now();
  const gate = await runGate('test', 'node slow.cjs', { config: { gates: { timeoutSeconds: { test: 0.3 } } }, cwd: dir, timeoutMs: 300 });
  const elapsed = Date.now() - started;
  assert.equal(gate.ok, false, 'REQ-ALG-093: gate oltre il limite è rosso');
  assert.equal(gate.timedOut, true, 'REQ-GAT-003: limite di tempo raggiunto');
  assert.ok(elapsed < 3000, `REQ-GAT-003: il processo è fermato subito (${elapsed} ms)`);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(existsSync(path.join(dir, 'late.txt')), false, 'REQ-GAT-003: anche i figli sono fermati');
});

test('REQ-ALG-092: il gate finale esegue i controlli di definitionOfDone.checks', async () => {
  const dir = await tempDir('alg92');
  const config = {
    ...DEFAULTS,
    gates: { typecheck: null, lint: null, test: null, build: null, timeoutSeconds: {} },
    definitionOfDone: { checks: ['build', 'no-debug', 'no-secrets'] },
  };
  const { results } = await finalGate({ config, cwd: dir, baseCommit: 'HEAD' });
  assert.deepEqual(results.map((row) => row.name), ['build', 'no-debug', 'no-secrets'], 'REQ-ALG-092: tutti i controlli in ordine');
  assert.equal(results[0].status, 'skipped', 'REQ-ALG-092: gate senza comando');
  assert.equal(results[1].status, 'green', 'REQ-ALG-092: no-debug sul diff');
  assert.equal(results[2].status, 'green', 'REQ-ALG-092: no-secrets sul diff');
});
