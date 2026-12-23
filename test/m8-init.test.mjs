import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { main } from '../src/cli/router.mjs';
import { init } from '../src/core/init.mjs';
import { DEFAULTS } from '../src/core/config.mjs';

const exec = promisify(execFile);
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8i-${name}-`));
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

// Repository git con almeno un commit (REQ-INIT-001).
async function gitRepo(name) {
  const root = await tempDir(name);
  await exec('git', ['init'], { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  await exec('git', ['-c', 'user.name=relay-test', '-c', 'user.email=relay@test.invalid', 'commit', '--allow-empty', '-m', 'inizio'], { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return root;
}

// Albero dei file con i contenuti, per confrontare due stati (S-01, REQ-INIT-008).
async function snapshot(root) {
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true });
  const value = {};
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = entry.parentPath ?? entry.path;
    const rel = path.relative(root, path.join(file, entry.name)).split(path.sep).join('/');
    if (rel.startsWith('.git/')) continue;
    value[rel] = await fs.readFile(path.join(root, rel), 'utf8');
  }
  return value;
}

const expectedDirs = ['masterplans', 'features', 'codemap/modules', 'roles', 'prompts', 'runtime', 'stats', 'locks', 'templates'];

test('REQ-INIT-001: init richiede un repository git con almeno un commit', async () => {
  const bare = await tempDir('init1');
  await assert.rejects(() => init(bare), (error) => error.code === 'ENVIRONMENT', 'REQ-INIT-001: cartella non git → codice 5');
  const repo = await gitRepo('init1b');
  const value = await init(repo);
  assert.ok(Array.isArray(value.created), 'REQ-INIT-001: repository valido accettato');
});

test('REQ-INIT-002: crea la struttura .relay della sezione 6.4 con le cartelle vuote', async () => {
  const root = await gitRepo('init2');
  await init(root);
  for (const dir of expectedDirs) {
    const stat = await fs.stat(path.join(root, '.relay', dir));
    assert.ok(stat.isDirectory(), `REQ-INIT-002: cartella .relay/${dir}`);
  }
});

test('REQ-INIT-002/REQ-INIT-008: init copia i template del pacchetto senza sovrascrivere', async () => {
  const source = path.join(import.meta.dirname, '..', 'templates');
  const names = (await fs.readdir(source, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.ok(names.length >= 1, 'REQ-INIT-002: il pacchetto contiene template');
  const root = await gitRepo('init-tpl');
  const first = await init(root);
  for (const name of names) {
    const dest = path.join(root, '.relay', 'templates', name);
    const stat = await fs.stat(dest);
    assert.ok(stat.isFile(), `REQ-INIT-002: file .relay/templates/${name}`);
    assert.equal(await fs.readFile(dest, 'utf8'), await fs.readFile(path.join(source, name), 'utf8'), `REQ-INIT-002: contenuto di ${name}`);
    assert.ok(first.created.includes(`.relay/templates/${name}`), `REQ-INIT-002: ${name} elencato tra le creazioni`);
  }
  // REQ-INIT-008: il secondo init non tocca i file già presenti, anche se modificati.
  const dest = path.join(root, '.relay', 'templates', names[0]);
  await fs.writeFile(dest, 'personale\n', 'utf8');
  const second = await init(root);
  assert.equal(await fs.readFile(dest, 'utf8'), 'personale\n', 'REQ-INIT-008: il template modificato resta');
  assert.ok(!second.created.some((entry) => entry.startsWith('.relay/templates/')), 'REQ-INIT-008: nessun template rielencato');
});

test('REQ-INIT-003/REQ-CFG-002: config.json con tutti i valori e i gate rilevati', async () => {
  const root = await gitRepo('init3');
  await write(root, 'package.json', JSON.stringify({ name: 'prova', scripts: { typecheck: 'tsc --noEmit', test: 'vitest run', lint: 'eslint .' } }, null, 2));
  await write(root, 'tsconfig.json', '{}\n');
  await init(root);
  const config = JSON.parse(await fs.readFile(path.join(root, '.relay', 'config.json'), 'utf8'));
  for (const key of Object.keys(DEFAULTS)) {
    assert.ok(key in config, `REQ-CFG-002: chiave predefinita ${key} nel file del progetto`);
  }
  assert.equal(config.gates.typecheck, 'npm run typecheck', 'REQ-INIT-007: gate da script del progetto');
  assert.equal(config.gates.test, 'npm run test', 'REQ-INIT-007: gate test');
  assert.equal(config.gates.lint, 'npm run lint', 'REQ-INIT-007: gate lint');
  assert.equal(config.backlogCap, DEFAULTS.backlogCap, 'REQ-CFG-002: valore predefinito');
});

test('REQ-INIT-004: la riga .relay/ in .gitignore, creata e senza duplicati', async () => {
  const root = await gitRepo('init4');
  await init(root);
  const first = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
  assert.ok(first.split(/\r?\n/).includes('.relay/'), 'REQ-INIT-004: riga presente');
  await init(root);
  const second = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
  assert.equal(second.split(/\r?\n/).filter((line) => line === '.relay/').length, 1, 'REQ-INIT-004: non aggiunta due volte');
  // Un .gitignore esistente viene solo completato.
  const other = await gitRepo('init4b');
  await write(other, '.gitignore', 'node_modules\n');
  await init(other);
  const completed = await fs.readFile(path.join(other, '.gitignore'), 'utf8');
  assert.ok(completed.startsWith('node_modules\n'), 'REQ-INIT-004: il contenuto esistente resta');
  assert.ok(completed.split(/\r?\n/).includes('.relay/'), 'REQ-INIT-004: riga aggiunta in fondo');
});

test('REQ-INIT-005: AGENTS.md non viene creato né cambiato, solo avvisato', async () => {
  const root = await gitRepo('init5');
  const value = await init(root);
  assert.equal(value.agentsMd, false, 'REQ-INIT-005: file assente segnalato');
  assert.equal(existsSync(path.join(root, 'AGENTS.md')), false, 'REQ-INIT-005: relay non crea AGENTS.md');
  const result = await runMain(['init', '--root', root]);
  assert.ok(result.out.some((line) => line.includes('AVVISO: AGENTS.md non esiste')), 'REQ-INIT-005: avviso all\'utente');
  await write(root, 'AGENTS.md', '# Convenzioni\n\nTesto esistente.\n');
  const before = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8');
  const second = await init(root);
  assert.equal(second.agentsMd, true, 'REQ-INIT-005: file presente');
  assert.equal(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8'), before, 'REQ-INIT-005: contenuto invariato');
});

test('REQ-INIT-006: gestore di pacchetti dal file di blocco', async () => {
  const cases = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
  ];
  for (const [lockfile, manager] of cases) {
    const root = await gitRepo(`init6-${manager}`);
    await write(root, lockfile, '');
    const value = await init(root);
    assert.equal(value.manager, manager, `REQ-INIT-006: ${lockfile} → ${manager}`);
  }
  const plain = await gitRepo('init6-plain');
  const value = await init(plain);
  assert.equal(value.manager, 'npm', 'REQ-INIT-006: senza file di blocco è npm');
});

test('REQ-INIT-007: rilevamento dei gate con fallback del typecheck', async () => {
  const root = await gitRepo('init7');
  await write(root, 'package.json', JSON.stringify({ name: 'prova', dependencies: { typescript: '^5.0.0' } }, null, 2));
  await write(root, 'tsconfig.json', '{}\n');
  const value = await init(root);
  assert.equal(value.gates.typecheck, 'npx tsc --noEmit', 'REQ-INIT-007: typecheck da typescript + tsconfig');
  assert.equal(value.gates.test ?? null, null, 'REQ-INIT-007: gate assente senza script');
  const pnpm = await gitRepo('init7b');
  await write(pnpm, 'pnpm-lock.yaml', '');
  await write(pnpm, 'package.json', JSON.stringify({ name: 'prova', devDependencies: { typescript: '^5.0.0' } }, null, 2));
  await write(pnpm, 'tsconfig.json', '{}\n');
  const pnpmValue = await init(pnpm);
  assert.equal(pnpmValue.gates.typecheck, 'pnpm exec tsc --noEmit', 'REQ-INIT-007: typecheck con il gestore rilevato');
});

test('REQ-INIT-008: il secondo init non cambia i valori presenti e aggiunge solo le chiavi mancanti', async () => {
  const root = await gitRepo('init8');
  await write(root, 'package.json', JSON.stringify({ name: 'prova', scripts: { test: 'vitest run' } }, null, 2));
  await init(root);
  const configFile = path.join(root, '.relay', 'config.json');
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
  config.gates.test = 'mio-comando-personale';
  delete config.backlogCap;
  await fs.writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  await init(root);
  const after = JSON.parse(await fs.readFile(configFile, 'utf8'));
  assert.equal(after.gates.test, 'mio-comando-personale', 'REQ-INIT-008: il valore presente non è cambiato');
  assert.equal(after.backlogCap, DEFAULTS.backlogCap, 'REQ-INIT-008: la chiave mancante è aggiunta');
});

test('REQ-INIT-009: stampa ciò che ha creato, i gate e il comando successivo', async () => {
  const root = await gitRepo('init9');
  await write(root, 'package.json', JSON.stringify({ name: 'prova', scripts: { test: 'vitest run' } }, null, 2));
  const result = await runMain(['init', '--root', root]);
  assert.equal(result.error, null, 'REQ-INIT-009: init completato');
  const text = result.out.join('\n');
  assert.match(text, /Creato:/, 'REQ-INIT-009: elenco delle creazioni');
  assert.ok(text.includes('- .relay/config.json'), 'REQ-INIT-009: file creati elencati');
  assert.match(text, /Gestore di pacchetti: npm/, 'REQ-INIT-009: gestore rilevato');
  assert.match(text, /test: npm run test/, 'REQ-INIT-009: gate rilevati');
  assert.match(text, /Prossimo passo (?:→|->) relay plan-prd <file>/, 'REQ-INIT-009: comando successivo');
  const json = await runMain(['init', '--root', root, '--json']);
  const value = JSON.parse(json.out.join('\n'), 'REQ-INIT-009: --json produce JSON');
  assert.ok(Array.isArray(value.created) && value.next, 'REQ-INIT-009: stesse informazioni in JSON');
});

test('REQ-UX-032: init chiude con il footer del comando successivo', async () => {
  const root = await gitRepo('ux32init');
  await write(root, 'package.json', JSON.stringify({ name: 'prova', scripts: { test: 'vitest run' } }, null, 2));
  const result = await runMain(['init', '--root', root]);
  assert.equal(result.error, null, 'REQ-UX-032: init completato');
  const lines = result.out.join('\n').trim().split(/\r?\n/);
  assert.equal(lines[lines.length - 2], '---', 'REQ-UX-031: separatore sopra il prossimo passo');
  assert.match(lines[lines.length - 1], /^Prossimo passo (?:→|->) relay plan-prd <file>$/, 'REQ-UX-032: footer in fondo con il comando esatto');
  const json = await runMain(['init', '--root', root, '--json']);
  assert.doesNotMatch(json.out.join('\n'), /Prossimo passo/, 'REQ-UX-032: nessun footer con --json');
});

test('S-01 REQ-INIT-002/REQ-INIT-008/REQ-PKG-004: init in un repository nuovo e secondo init senza cambiamenti', async () => {
  const root = await gitRepo('s01');
  await write(root, 'src', '// sorgente del progetto\n');
  await write(root, 'docs/README.md', '# Progetto\n');
  const before = await snapshot(root);
  const first = await init(root);
  assert.ok(first.created.length >= 1, 'S-01: il primo init crea la struttura');
  const afterFirst = await snapshot(root);
  const createdFiles = Object.keys(afterFirst).filter((rel) => !(rel in before));
  for (const rel of createdFiles) {
    assert.ok(rel.startsWith('.relay/') || rel === '.gitignore', `S-01/REQ-PKG-004: init scrive solo .relay/ e .gitignore (scritto: ${rel})`);
  }
  // REQ-PKG-004: nessun sorgente copiato nel progetto.
  assert.equal(afterFirst['src'], before['src'], 'REQ-PKG-004: i file del progetto non cambiano');
  await init(root);
  const afterSecond = await snapshot(root);
  assert.deepEqual(afterSecond, afterFirst, 'S-01: il secondo init non cambia nulla');
});
