// REQ-TST-004: elenca i requisiti del PRD senza test.
// Uscita 0 = ogni requisito (salvo quelli marcati "verifica manuale") ha almeno
// un test che lo nomina; uscita 1 = la lista dei requisiti senza test non è vuota.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const prdDir = path.join(root, 'prd');
const testDir = here;

// Requisiti che per natura non sono automatizzabili in questa suite.
// Motivo obbligatorio: la lista di "senza test" li esclude solo se hanno una ragione.
const manual = {
  'REQ-NFR-003': 'verifica manuale: runtime reale Windows 11 con git e Node dichiarati',
  'REQ-NFR-004': 'verifica manuale: esecuzione della suite su Linux (i test Windows sono marcati con skip)'
};

const idRe = /REQ-([A-Z]+)-(\d{3})(?:\.\d+)?((?:\/\d{3})*)/g;
const scenarioRe = /\bS-\d{2}\b/g;

/** Tutti gli identificatori definiti nel PRD. */
export function prdIdentifiers(text) {
  const reqs = new Set();
  const scenarios = new Set();
  for (const m of text.matchAll(/\bREQ-[A-Z]+-\d{3}\b/g)) reqs.add(m[0]);
  for (const m of text.matchAll(/\bS-\d{2}\b/g)) scenarios.add(m[0]);
  return { reqs, scenarios };
}

/** Nomi dei test (primo argomento letterale) di un file sorgente di test. */
export function testNames(source) {
  const names = [];
  const re = /(?<![.\w$])(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const m of source.matchAll(re)) names.push(m[2].replace(/\\(['"`])/g, '$1').replace(/\s+/g, ' '));
  return names;
}

/**
 * Identificatori citati in un nome di test.
 * `REQ-CLS-011/020/030` vale per i tre id di REQ-CLS, come da uso corrente della suite.
 */
export function identifiersIn(name) {
  const reqs = new Set();
  for (const m of name.matchAll(idRe)) {
    reqs.add(`REQ-${m[1]}-${m[2]}`);
    for (const extra of m[3].split('/').filter(Boolean)) reqs.add(`REQ-${m[1]}-${extra}`);
  }
  const scenarios = new Set(name.match(scenarioRe) || []);
  return { reqs, scenarios };
}

export function coverage({ prd, files }) {
  const defined = prdIdentifiers(prd);
  const byId = new Map(); // identificatore -> [file]
  const testsWithoutId = [];
  let testCount = 0;
  for (const [file, source] of files) {
    for (const name of testNames(source)) {
      testCount += 1;
      const { reqs, scenarios } = identifiersIn(name);
      if (reqs.size === 0) testsWithoutId.push(`${file}: ${name}`);
      for (const id of [...reqs, ...scenarios]) {
        if (!byId.has(id)) byId.set(id, []);
        if (!byId.get(id).includes(file)) byId.get(id).push(file);
      }
    }
  }
  const missing = [...defined.reqs].filter((id) => !byId.has(id)).sort();
  const scenariosMissing = [...defined.scenarios].filter((id) => !byId.has(id)).sort();
  const unknown = [...byId.keys()].filter((id) => !defined.reqs.has(id) && !defined.scenarios.has(id)).sort();
  return { defined, byId, missing, scenariosMissing, unknown, testsWithoutId, testCount };
}

function main() {
  const prd = fs.readdirSync(prdDir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => fs.readFileSync(path.join(prdDir, file), 'utf8'))
    .join('\n');
  const files = fs
    .readdirSync(testDir)
    .filter((f) => f.endsWith('.test.mjs'))
    .map((f) => [f, fs.readFileSync(path.join(testDir, f), 'utf8')]);
  const result = coverage({ prd, files });

  for (const [id, where] of [...result.byId.entries()].sort()) {
    console.log(`${id} -> ${where.join(', ')}`);
  }

  const untested = [
    ...result.missing.map((id) => ({ id, kind: 'REQ' })),
    ...result.scenariosMissing.map((id) => ({ id, kind: 'S' }))
  ];
  const manualOnes = untested.filter((x) => manual[x.id]);
  const blocking = untested.filter((x) => !manual[x.id]);

  if (result.testsWithoutId.length) {
    console.log('\nTest senza identificatore REQ- nel nome (REQ-TST-004):');
    for (const line of result.testsWithoutId) console.log(`  ${line}`);
  }
  if (manualOnes.length) {
    console.log('\nSenza test, ammessi come verifica manuale:');
    for (const x of manualOnes) console.log(`  ${x.id} — ${manual[x.id]}`);
  }
  if (result.unknown.length) {
    console.log('\nIdentificatori dei test assenti dal PRD:');
    for (const id of result.unknown) console.log(`  ${id}`);
  }
  if (blocking.length) {
    console.log('\nRequisiti senza test:');
    for (const x of blocking) console.log(`  ${x.id}`);
    console.log(`\n${blocking.length} requisito/i senza test. Per l'accettazione la lista deve essere vuota.`);
    process.exitCode = 1;
  } else {
    console.log(`\nNessun requisito senza test (${result.testCount} test, ${result.defined.reqs.size} requisiti, ${result.defined.scenarios.size} scenari).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();
