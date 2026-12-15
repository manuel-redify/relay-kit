import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { substitute, composePrompt, externalMessage } from '../src/core/prompt.mjs';
import { planCommand } from '../src/cli/plan.mjs';
import { DEFAULTS } from '../src/core/config.mjs';

const FAKE = `import fs from 'node:fs/promises';
import path from 'node:path';
const [promptFile, root] = process.argv.slice(2);
const prompt = await fs.readFile(promptFile, 'utf8');
if (prompt.includes('{{')) { console.error('segnaposto non sostituito'); process.exit(3); }
const name = path.basename(promptFile, '.md');
const slug = name.replace(/^plan(-prd)?-/, '');
if (name.startsWith('plan-prd-')) {
  const file = path.join(root, '.relay', 'masterplans', slug + '.yaml');
  if (process.env.FAKE_DROP) {
    await fs.writeFile(file, 'prd: ' + slug + '\\ntitle: "PRD"\\nsources: [prd.md]\\nhash: deadbeef\\nstatus: draft\\nfeatures:\\n  - slug: gamma\\n    title: Gamma\\n', 'utf8');
  } else {
    const text = await fs.readFile(file, 'utf8');
    if (!text.includes('\\nfeatures:')) await fs.writeFile(file, text + 'features:\\n  - slug: alpha\\n    title: Alpha\\n  - slug: beta\\n    title: Beta\\n    closed: true\\n', 'utf8');
  }
} else {
  const dir = path.join(root, '.relay', 'features', slug);
  await fs.mkdir(path.join(dir, 'tasks'), { recursive: true });
  const acceptance = process.env.FAKE_INVALID ? '[]' : '\\n  - id: AC-1\\n    text: Criterio\\n    verify: auto';
  await fs.writeFile(path.join(dir, 'PLAN.md'), '---\\nfeature: ' + slug + '\\ntitle: "Piano"\\nstatus: draft\\nacceptance:' + acceptance + '\\n---\\n\\n## Obiettivo\\n\\nFine.\\n', 'utf8');
}
`;

async function project() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-m3-'));
  await mkdir(path.join(root, '.relay', 'masterplans'), { recursive: true });
  await mkdir(path.join(root, '.relay', 'prompts'), { recursive: true });
  await mkdir(path.join(root, '.relay', 'features'), { recursive: true });
  await writeFile(path.join(root, 'fake-planner.mjs'), FAKE, 'utf8');
  return root;
}

function fakeConfig(root) {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.cloud.plannerCommand = `"${process.execPath}" "${path.join(root, 'fake-planner.mjs')}" {promptFile} {cwd}`;
  return config;
}

function capture() {
  const out = [], err = [];
  const log = console.log, error = console.error;
  console.log = (...args) => out.push(args.join(' '));
  console.error = (...args) => err.push(args.join(' '));
  return { out, err, restore() { console.log = log; console.error = error; } };
}

async function run(root, config, command, arg, rest, opts) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try { return await planCommand(root, config, command, arg, rest, opts); }
  finally { box.restore(); process.exitCode = previousExit; }
}

async function jsonRun(root, config, command, arg, rest, opts) {
  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await planCommand(root, config, command, arg, rest, { ...opts, json: true });
    return { result: JSON.parse(box.out.join('\n')), err: box.err, exitCode: process.exitCode };
  } finally {
    box.restore();
    process.exitCode = previousExit;
  }
}

test('REQ-PLN-010: ogni segnaposto è sostituito e uno sconosciuto è un errore', () => {
  assert.equal(substitute('Ciao {{NOME}}', { NOME: 'Mondo' }), 'Ciao Mondo');
  assert.throws(() => substitute('Ciao {{ALTRO}}', { NOME: 'Mondo' }), (error) => error.code === 'USAGE' && /ALTRO/.test(error.message));
});

test('REQ-ALG-082: il messaggio esterno è una riga senza virgolette e senza %', () => {
  assert.equal(externalMessage('Esegui il task\n"descritto" al 100%'), 'Esegui il task descritto al 100');
  assert.ok(!externalMessage('a\nb').includes('\n'));
});

test('REQ-ALG-080: ruolo, regole del progetto e limite di AGENTS.md', async () => {
  const root = await project();
  await mkdir(path.join(root, '.relay', 'roles'), { recursive: true });
  await writeFile(path.join(root, '.relay', 'roles', 'test.md'), 'Ruolo {{NOME}}\n', 'utf8');
  await writeFile(path.join(root, 'AGENTS.md'), 'x'.repeat(100), 'utf8');
  const { text, warnings } = await composePrompt(root, 'test', { NOME: 'planner' }, { limits: { agentsMdMaxTokens: 10 } });
  const parts = text.split('\n---\n');
  assert.equal(parts[0], 'Ruolo planner\n');
  assert.match(parts[1], /^# Regole del progetto/);
  assert.equal(warnings.length, 1);
  assert.ok(!text.includes('{{'));
  await writeFile(path.join(root, 'AGENTS.md'), 'breve', 'utf8');
  const short = await composePrompt(root, 'test', { NOME: 'planner' }, { limits: { agentsMdMaxTokens: 1000 } });
  assert.equal(short.warnings.length, 0);
});

test('S-24 REQ-PLN-001: plan-prd con planner finto scrive il prompt e valida alla fine', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, 'prd.md'), '# PRD\n', 'utf8');

  const first = await jsonRun(root, config, 'plan-prd', 'prd.md', [], { mode: 'interactive' });
  assert.equal(first.result.unchanged, undefined);
  assert.equal(first.result.session, true);
  assert.equal(first.result.exitCode, 0);
  assert.equal(first.err.length, 0);
  const master = await readFile(path.join(root, '.relay', 'masterplans', 'prd.yaml'), 'utf8');
  assert.match(master, /status: draft/);
  assert.match(master, /- slug: alpha/);
  const prompt = await readFile(path.join(root, '.relay', 'prompts', 'plan-prd-prd.md'), 'utf8');
  assert.ok(!prompt.includes('{{'));
  assert.match(prompt, /prd\.md/);
  assert.ok(Array.isArray(first.result.validation));
  assert.equal(first.result.approve, 'relay approve prd');
  assert.equal(process.exitCode ?? 0, 0);
});

test('REQ-PLN-001.4: con lo stesso hash il comando termina con PRD invariato', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, 'prd.md'), '# PRD\n', 'utf8');
  await run(root, config, 'plan-prd', 'prd.md', [], { mode: 'print' });

  const box = capture();
  try { await planCommand(root, config, 'plan-prd', 'prd.md', [], { mode: 'print' }); }
  finally { box.restore(); }
  assert.equal(box.out.join('\n'), 'PRD invariato.');
});

test('REQ-PLN-002: una feature chiusa tolta dopo la sessione è un errore', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, 'prd.md'), '# PRD\n', 'utf8');
  await writeFile(path.join(root, '.relay', 'masterplans', 'prd.yaml'), [
    'prd: prd', 'title: PRD', 'sources:', '  - prd.md', 'hash: vecchio', 'status: draft', 'features:',
    '  - slug: alpha', '    title: Alpha', '  - slug: beta', '    title: Beta', '    closed: true', '',
  ].join('\n'), 'utf8');
  await mkdir(path.join(root, '.relay', 'features', 'alpha'), { recursive: true });
  await writeFile(path.join(root, '.relay', 'features', 'alpha', 'PLAN.md'), '---\nfeature: alpha\ntitle: A\nstatus: draft\nacceptance:\n  - id: AC-1\n    text: T\n    verify: auto\n---\n\n## Obiettivo\n\nx\n', 'utf8');

  process.env.FAKE_DROP = '1';
  try {
    await assert.rejects(run(root, config, 'plan-prd', 'prd.md', [], { mode: 'interactive' }), /tolta dal masterplan/);
  } finally { delete process.env.FAKE_DROP; }
});

test('S-24 REQ-PLN-003/REQ-PLN-021: plan con planner finto crea la cartella e valida', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, 'prd.md'), '# PRD\n', 'utf8');
  await writeFile(path.join(root, '.relay', 'masterplans', 'shop.yaml'), [
    'prd: shop', 'title: Shop', 'sources:', '  - prd.md', 'hash: x', 'status: approved', 'features:',
    '  - slug: cart', '    title: Carrello', '',
  ].join('\n'), 'utf8');

  const result = await jsonRun(root, config, 'plan', 'cart', [], { mode: 'interactive' });
  assert.equal(result.err.length, 0);
  assert.equal(result.result.prd, 'shop');
  assert.equal(result.result.session, true);
  const plan = await readFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), 'utf8');
  assert.match(plan, /feature: cart/);
  assert.match(plan, /status: draft/);
  const prompt = await readFile(path.join(root, '.relay', 'prompts', 'plan-cart.md'), 'utf8');
  assert.ok(!prompt.includes('{{'));
  assert.match(prompt, /relay map show/);
  assert.equal(result.result.validation.filter((issue) => issue.level === 'error').length, 0);
  assert.equal(result.result.approve, 'relay approve cart');
});

test('REQ-PLN-023: il piano iniziale ha la sezione ## Task e la sessione la riscrive', async () => {
  const root = await project();
  const config = fakeConfig(root);

  // Il scaffold creato da relay contiene già la sezione, senza task.
  await jsonRun(root, config, 'plan', 'solo-brief', [], { brief: 'descrizione' });
  const scaffold = await readFile(path.join(root, '.relay', 'features', 'solo-brief', 'PLAN.md'), 'utf8');
  assert.match(scaffold, /## Task/, 'REQ-PLN-023: sezione presente nel piano iniziale');
  assert.match(scaffold, /<!-- relay:tasks:begin -->/, 'REQ-PLN-023: marker presenti');
  assert.match(scaffold, /_Nessun task\._/, 'REQ-PLN-023: nessun task ancora');

  // Dopo la sessione la tabella è riscritta con i task della feature.
  await writeFile(path.join(root, '.relay', 'masterplans', 'shop.yaml'), [
    'prd: shop', 'title: Shop', 'sources:', '  - prd.md', 'hash: x', 'status: approved', 'features:',
    '  - slug: cart', '    title: Carrello', '',
  ].join('\n'), 'utf8');
  const dir = path.join(root, '.relay', 'features', 'cart');
  await mkdir(path.join(dir, 'tasks'), { recursive: true });
  await writeFile(path.join(dir, 'PLAN.md'), [
    '---', 'feature: cart', 'title: "Piano"', 'status: draft', 'acceptance:',
    '  - id: AC-1', '    text: Criterio', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Fine.', '',
  ].join('\n'), 'utf8');
  await writeFile(path.join(dir, 'tasks', '001-total.md'), [
    '---', 'id: "001"', 'feature: cart', 'title: "Totale"', 'status: todo', 'executor: local',
    'risk: normal', 'depends_on: []', 'covers: [AC-1]', 'files: [src/total.js]', 'test_cmd: node --version', '---', '',
    '## Obiettivo', '', 'Calcolare il totale.', '',
    '## Contesto', '', 'Contesto.', '',
    '## Accettazione', '', '- AC-1 totale: dato 1, atteso 1.', '',
    '## Fuori scope', '', 'Resto.', '',
  ].join('\n'), 'utf8');

  const result = await jsonRun(root, config, 'plan', 'cart', [], { mode: 'interactive', replan: true });
  const plan = await readFile(path.join(dir, 'PLAN.md'), 'utf8');
  assert.match(plan, /\| 001 \| Totale \| local \| normal \|  \| src\/total\.js \| AC-1 \|/, 'REQ-PLN-023: riga del task dopo la sessione');
  assert.equal(result.result.validation.filter((issue) => issue.level === 'error').length, 0, 'REQ-PLN-023: validazione pulita');
});

test('S-24 REQ-PLN-003: la validazione dopo la sessione segnala un piano non valido', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, '.relay', 'masterplans', 'shop.yaml'), [
    'prd: shop', 'title: Shop', 'sources:', '  - prd.md', 'hash: x', 'status: approved', 'features:',
    '  - slug: cart', '    title: Carrello', '',
  ].join('\n'), 'utf8');

  process.env.FAKE_INVALID = '1';
  try {
    const result = await jsonRun(root, config, 'plan', 'cart', [], { mode: 'interactive' });
    assert.ok(result.result.validation.some((issue) => issue.level === 'error'));
    assert.equal(result.exitCode, 1);
  } finally { delete process.env.FAKE_INVALID; }
});

test('REQ-PLN-004: una feature con brief e senza PRD non ha il campo prd', async () => {
  const root = await project();
  const config = fakeConfig(root);
  const result = await jsonRun(root, config, 'plan', 'solo-brief', [], { mode: 'interactive', brief: 'descrizione' });
  assert.equal(result.result.prd, null);
  const plan = await readFile(path.join(root, '.relay', 'features', 'solo-brief', 'PLAN.md'), 'utf8');
  assert.ok(!plan.includes('prd:'));
  assert.equal(result.result.validation.filter((issue) => issue.level === 'error').length, 0);
});

test('REQ-PLN-003.2: la cartella esistente termina con codice 1', async () => {
  const root = await project();
  const config = fakeConfig(root);
  await writeFile(path.join(root, '.relay', 'masterplans', 'shop.yaml'), [
    'prd: shop', 'title: Shop', 'sources:', '  - prd.md', 'hash: x', 'status: approved', 'features:',
    '  - slug: cart', '    title: Carrello', '',
  ].join('\n'), 'utf8');
  await mkdir(path.join(root, '.relay', 'features', 'cart', 'tasks'), { recursive: true });
  await writeFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), '---\nfeature: cart\ntitle: C\nstatus: approved\nacceptance:\n  - id: AC-1\n    text: T\n    verify: auto\n---\n\n## Obiettivo\n\nx\n', 'utf8');

  const box = capture();
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  try {
    await assert.rejects(planCommand(root, config, 'plan', 'cart', [], {}), /esiste già/);
    assert.equal(process.exitCode ?? 0, 0);
    await assert.rejects(planCommand(root, config, 'plan', 'cart', [], { replan: true }), /status draft/);
  } finally { box.restore(); process.exitCode = previousExit; }
});

test('REQ-PLN-020: la modalità print è predefinita e scrive il prompt', async () => {
  const root = await project();
  const config = fakeConfig(root);
  const result = await jsonRun(root, config, 'plan', 'solo-brief', [], { brief: 'descrizione' });
  assert.equal(result.result.mode, 'print');
  assert.equal(result.result.session, false);
  assert.equal(result.result.promptFile, '.relay/prompts/plan-solo-brief.md');
  assert.equal(result.result.validate, 'relay validate solo-brief');
  assert.equal(result.result.approve, 'relay approve solo-brief');
  const box = capture();
  try { await planCommand(root, config, 'plan', 'solo-brief-2', [], { brief: 'x' }); }
  finally { box.restore(); }
  assert.match(box.out.join('\n'), /Per usarlo in OpenCode/);
});
