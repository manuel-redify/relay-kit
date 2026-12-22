import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { main } from '../src/cli/router.mjs';
import { DEFAULTS } from '../src/core/config.mjs';
import { parseFrontmatter } from '../src/core/frontmatter.mjs';
import { renderPlanTables } from '../src/core/planTable.mjs';

const exec = promisify(execFile);
const repoRoot = process.cwd();
const roots = [];

after(async () => {
  for (const dir of roots) await fs.rm(dir, { recursive: true, force: true });
});

async function tempDir(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m8c-${name}-`));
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

// Esegue bin/relay.mjs come processo (REQ-APP: codici di uscita reali).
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

async function featureFixture(root, slug, { planStatus = 'approved', tasks = [{ id: 1 }] } = {}) {
  await write(root, `.relay/features/${slug}/PLAN.md`, [
    '---', `feature: ${slug}`, 'title: "Feature di prova"', `status: ${planStatus}`, 'priority: normal',
    'acceptance:', '  - id: AC-1', '    text: Criterio di prova', '    verify: auto', '---', '',
    '## Obiettivo', '', 'Portare a termine la feature di prova.', '',
  ].join('\n'));
  for (const task of tasks) {
    await write(root, `.relay/features/${slug}/tasks/${String(task.id).padStart(3, '0')}-task.md`,
      taskMd(slug, task.id, task.overrides ?? {}));
  }
  await renderPlanTables(root);
  await fs.mkdir(path.join(root, '.relay', 'locks'), { recursive: true });
  return root;
}

async function masterFixture(root, { prd = 'demo', status = 'draft', hash = null, features = [{ slug: 'cart', closed: false }] } = {}) {
  await write(root, `prd/${prd}.md`, `# PRD ${prd}\n\nContenuto del PRD.\n`);
  const lines = [`prd: ${prd}`, `title: "PRD ${prd}"`, 'sources:', `  - prd/${prd}.md`];
  if (hash) lines.push(`hash: ${hash}`);
  lines.push(`status: ${status}`, 'features:');
  for (const entry of features) {
    lines.push(`  - slug: ${entry.slug}`, `    closed: ${entry.closed}`);
    if (entry.depends_on?.length) {
      lines.push('    depends_on:');
      for (const dep of entry.depends_on) lines.push(`      - ${dep}`);
    }
  }
  await write(root, `.relay/masterplans/${prd}.yaml`, `${lines.join('\n')}\n`);
  await fs.mkdir(path.join(root, '.relay', 'locks'), { recursive: true });
  return root;
}

async function readTask(root, slug, id) {
  const file = path.join(root, '.relay', 'features', slug, 'tasks', `${String(id).padStart(3, '0')}-task.md`);
  return parseFrontmatter(await fs.readFile(file, 'utf8')).data;
}

// --- status (REQ-STA) ---

test('REQ-STA-001/REQ-STA-002: status riscrive gli indici e stampa il riepilogo completo', async () => {
  const root = await tempDir('sta1');
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'cart');
  await fs.rm(path.join(root, '.relay', 'MASTERPLAN.md'), { force: true });
  await fs.rm(path.join(root, '.relay', 'masterplans', 'demo.md'), { force: true });
  const result = await runMain(['status', '--root', root]);
  assert.equal(result.error, null, 'REQ-STA-001: status completato');
  assert.ok(existsSync(path.join(root, '.relay', 'MASTERPLAN.md')), 'REQ-STA-001: indice riscritto');
  assert.ok(existsSync(path.join(root, '.relay', 'masterplans', 'demo.md')), 'REQ-STA-001: masterplan riscritto');
  const text = result.out.join('\n');
  assert.match(text, /PRD demo: 0\/1 feature chiuse/, 'REQ-STA-002: PRD attivi con feature chiuse su totali');
  assert.match(text, /cart: in_esecuzione — 1 todo — bloccati 0 — backlog di review 0/, 'REQ-STA-002: fase, task per stato, bloccati, backlog');
  assert.match(text, /Validazione: 0 errori, 0 avvisi/, 'REQ-STA-002: numero di errori di validazione');
  assert.match(text, /Azioni richieste:/, 'REQ-STA-002: elenco delle azioni richieste');
});

test('REQ-STA-003: status non avvia modelli né processi esterni', async () => {
  const source = readFileSync(path.join(repoRoot, 'src', 'cli', 'router.mjs'), 'utf8');
  const start = source.indexOf("if(cmd==='status')");
  assert.ok(start >= 0, 'REQ-STA-003: ramo status presente');
  const end = source.indexOf('return;', start);
  const branch = source.slice(start, end);
  assert.ok(end > start, 'REQ-STA-003: ramo status delimitato');
  assert.doesNotMatch(branch, /spawn|runLine|opencode|execFile|execSync|child_process/, 'REQ-STA-003: nessun processo esterno nel ramo');
});

test('REQ-STA-004: con --json lo standard output contiene prds, features, actions e validation', async () => {
  const root = await tempDir('sta4');
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'cart');
  const result = await runMain(['status', '--json', '--root', root]);
  assert.equal(result.error, null);
  const value = JSON.parse(result.out.join('\n'), 'REQ-STA-004: JSON valido');
  assert.deepEqual(Object.keys(value).sort(), ['actions', 'features', 'prds', 'validation'], 'REQ-STA-004: le quattro chiavi');
  assert.equal(value.prds[0].prd, 'demo');
  assert.equal(value.features[0].slug, 'cart');
  assert.ok(Array.isArray(value.actions) && Array.isArray(value.validation));
});

test('REQ-STA-005: status finisce in meno di 1 secondo con 200 task', async () => {
  const root = await tempDir('sta5');
  await write(root, '.relay/config.json', `${JSON.stringify(DEFAULTS, null, 2)}\n`);
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'demo');
  for (let id = 2; id <= 200; id += 1) {
    await write(root, `.relay/features/demo/tasks/${String(id).padStart(3, '0')}-task.md`, taskMd('demo', id));
  }
  const started = Date.now();
  const result = await runMain(['status', '--root', root]);
  const elapsed = Date.now() - started;
  assert.equal(result.error, null, 'REQ-STA-005: status completato');
  assert.ok(elapsed < 1000, `REQ-STA-005: ${elapsed} ms per 200 task`);
});

// REQ-ALG-124: la sezione ## Task di PLAN.md è riscritta dai comandi che riscrivono gli indici.
test('REQ-ALG-124: status riscrive la sezione ## Task e la riscrittura è idempotente', async () => {
  const root = await tempDir('alg124');
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'cart');
  const planFile = path.join(root, '.relay', 'features', 'cart', 'PLAN.md');
  const generated = await fs.readFile(planFile, 'utf8');
  assert.match(generated, /\| 001 \| Task di prova \| local \| normal \|/, 'REQ-ALG-124: la riga del task è presente');
  await fs.writeFile(planFile, generated.replace(/\n## Task[\s\S]*$/, '\n'), 'utf8');
  const result = await runMain(['status', '--root', root]);
  assert.equal(result.error, null, 'REQ-ALG-124: status completato');
  assert.ok(result.out.some((line) => line.includes('Validazione: 0 errori')), 'REQ-ALG-124: status valida dopo la riscrittura');
  const restored = await fs.readFile(planFile, 'utf8');
  assert.match(restored, /\| 001 \| Task di prova \| local \| normal \|/, 'REQ-ALG-124: sezione riscritta');
  await runMain(['status', '--root', root]);
  assert.equal(await fs.readFile(planFile, 'utf8'), restored, 'REQ-ALG-124: la seconda riscrittura non cambia il file');
});

// --- approve (REQ-APP) ---

test('REQ-APP-001: slug presente sia nel masterplan sia nelle feature → codice 2', async () => {
  const root = await tempDir('app1');
  await masterFixture(root, { prd: 'demo', status: 'approved', features: [{ slug: 'demo', closed: false }] });
  await featureFixture(root, 'demo');
  const result = await relayBin(['approve', 'demo', '--root', root]);
  assert.equal(result.code, 2, 'REQ-APP-001: codice 2 per slug ambiguo');
  assert.match(result.stderr, /sia un masterplan sia una feature/, 'REQ-APP-001: spiega l ambiguita');
});

test('REQ-APP-002: approve del masterplan scrive status approved e aggiorna hash', async () => {
  const root = await tempDir('app2');
  await masterFixture(root, { status: 'draft', hash: 'a'.repeat(64), features: [{ slug: 'cart', closed: false }] });
  await featureFixture(root, 'cart');
  const result = await relayBin(['approve', 'demo', '--root', root]);
  assert.equal(result.code, 0, 'REQ-APP-002: approve completato');
  const master = await fs.readFile(path.join(root, '.relay', 'masterplans', 'demo.yaml'), 'utf8');
  assert.match(master, /status: approved/, 'REQ-APP-002: stato approvato');
  const hash = master.match(/hash: ([0-9a-f]{64})/)?.[1];
  assert.ok(hash, 'REQ-APP-002: hash SHA-256 presente');
  assert.notEqual(hash, 'a'.repeat(64), 'REQ-APP-002: hash aggiornato');
});

test('REQ-APP-003: con errori di validazione il comando non cambia nulla e esce con 1', async () => {
  const root = await tempDir('app3');
  await featureFixture(root, 'cart', { planStatus: 'draft' });
  const dirty = path.join(root, '.relay', 'features', 'cart', 'tasks', '001-task.md');
  await fs.writeFile(dirty, (await fs.readFile(dirty, 'utf8')).replace('## Contesto', '## Contesto Rimossa'), 'utf8');
  const planBefore = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), 'utf8');
  const result = await relayBin(['approve', 'cart', '--root', root]);
  assert.equal(result.code, 1, 'REQ-APP-003: codice 1 con errori');
  assert.match(result.stderr, /Il piano non è valido/, 'REQ-APP-003: motivo nel messaggio');
  assert.equal(await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), 'utf8'), planBefore, 'REQ-APP-003: PLAN.md invariato');
  assert.equal(existsSync(path.join(root, '.relay', 'features', 'cart', 'LOG.md')), false, 'REQ-APP-003: nessuna riga di log');
});

test('REQ-APP-004: masterplan non approvato o dipendenza aperta → codice 1 con il motivo', async () => {
  // Masterplan ancora draft.
  const draft = await tempDir('app4a');
  await masterFixture(draft, { status: 'draft', features: [{ slug: 'cart', closed: false }] });
  await featureFixture(draft, 'cart', { planStatus: 'draft' });
  const first = await relayBin(['approve', 'cart', '--root', draft]);
  assert.equal(first.code, 1, 'REQ-APP-004: codice 1 se il masterplan non e approvato');
  assert.match(first.stderr, /Il masterplan non è approvato/, 'REQ-APP-004: motivo esplicito');

  // Dipendenza su una feature non chiusa.
  const open = await tempDir('app4b');
  await masterFixture(open, {
    status: 'approved',
    features: [{ slug: 'cart', closed: false, depends_on: ['altro'] }, { slug: 'altro', closed: false }],
  });
  await featureFixture(open, 'cart', { planStatus: 'draft' });
  const second = await relayBin(['approve', 'cart', '--root', open]);
  assert.equal(second.code, 1, 'REQ-APP-004: codice 1 con dipendenza aperta');
  assert.match(second.stderr, /La feature dipendente altro non è chiusa/, 'REQ-APP-004: dipendente nel messaggio');
});

test('REQ-APP-005: un altra feature attiva blocca, --force permette di continuare', async () => {
  const root = await tempDir('app5');
  await featureFixture(root, 'attiva', { planStatus: 'approved' });
  await featureFixture(root, 'cart', { planStatus: 'draft' });
  const blocked = await relayBin(['approve', 'cart', '--root', root]);
  assert.equal(blocked.code, 1, 'REQ-APP-005: codice 1 con feature attiva');
  assert.match(blocked.stderr, /Esiste già una feature attiva/, 'REQ-APP-005: motivo nel messaggio');
  const forced = await relayBin(['approve', 'cart', '--root', root, '--force']);
  assert.equal(forced.code, 0, 'REQ-APP-005: --force continua');
  const plan = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), 'utf8');
  assert.match(plan, /status: approved/, 'REQ-APP-005: piano approvato con --force');
});

test('REQ-APP-006: approve della feature scrive PLAN.md, LOG.md e l evento approved', async () => {
  const root = await tempDir('app6');
  await featureFixture(root, 'cart', { planStatus: 'draft' });
  const result = await relayBin(['approve', 'cart', '--root', root]);
  assert.equal(result.code, 0, 'REQ-APP-006: approve completato');
  const plan = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'PLAN.md'), 'utf8');
  assert.match(plan, /status: approved/, 'REQ-APP-006: status approved in PLAN.md');
  const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
  assert.match(log, /\| approved \| Piano approvato/, 'REQ-APP-006: riga in LOG.md');
  const events = await fs.readFile(path.join(root, '.relay', 'stats', 'runs.jsonl'), 'utf8');
  const rows = events.trim().split('\n').map((line) => JSON.parse(line));
  const approved = rows.find((row) => row.event === 'approved');
  assert.ok(approved, 'REQ-APP-006: evento approved registrato');
  assert.equal(approved.target, 'plan', 'REQ-APP-006: evento sul piano');
  assert.equal(approved.feature, 'cart', 'REQ-APP-006: evento sulla feature');
});

test('REQ-APP-007: se il piano e gia approvato → codice 0 e nessun cambiamento', async () => {
  const root = await tempDir('app7');
  await featureFixture(root, 'cart', { planStatus: 'approved' });
  const planFile = path.join(root, '.relay', 'features', 'cart', 'PLAN.md');
  const planBefore = await fs.readFile(planFile, 'utf8');
  const result = await relayBin(['approve', 'cart', '--root', root]);
  assert.equal(result.code, 0, 'REQ-APP-007: codice 0');
  assert.match(result.stdout, /Piano già approvato/, 'REQ-APP-007: messaggio');
  assert.equal(await fs.readFile(planFile, 'utf8'), planBefore, 'REQ-APP-007: PLAN.md invariato');
  assert.equal(existsSync(path.join(root, '.relay', 'features', 'cart', 'LOG.md')), false, 'REQ-APP-007: nessuna riga aggiunta');
});

// --- next (REQ-NXT) ---

test('REQ-NXT-001: stampa il primo task eseguibile, con executor locale o cloud', async () => {
  const root = await tempDir('nxt1');
  await featureFixture(root, 'cart', { tasks: [{ id: 1 }, { id: 2 }] });
  const local = await runMain(['next', '--root', root]);
  assert.equal(local.error, null, 'REQ-NXT-001: termina senza errore');
  assert.equal(local.out.join('\n'), 'cart/001', 'REQ-NXT-001: primo task eseguibile per ordinamento');
  const cloud = await runMain(['next', '--executor', 'cloud', '--root', root]);
  assert.equal(cloud.error, null);
  assert.match(cloud.out.join('\n'), /^Nessun task eseguibile:/, 'REQ-NXT-001: executor cloud usa la sezione 9.6');
});

test('REQ-NXT-002: se nessun task e eseguibile stampa il motivo', async () => {
  const cases = [
    {
      expected: 'coda vuota',
      setup: async (root) => {
        await fs.mkdir(path.join(root, '.relay', 'features'), { recursive: true });
        await fs.mkdir(path.join(root, '.relay', 'locks'), { recursive: true });
      },
    },
    {
      expected: 'backlog pieno',
      setup: async (root) => {
        await featureFixture(root, 'cart');
        await write(root, '.relay/config.json', `${JSON.stringify({ ...DEFAULTS, backlogCap: 0 }, null, 2)}\n`);
      },
    },
    {
      expected: 'dipendenze non soddisfatte',
      setup: async (root) => {
        await featureFixture(root, 'cart', {
          tasks: [
            { id: 1, overrides: { needs_human: 'true' } },
            { id: 2, overrides: { depends_on: '["001"]' } },
          ],
        });
      },
    },
    {
      expected: 'piano non approvato',
      setup: async (root) => { await featureFixture(root, 'cart', { planStatus: 'draft' }); },
    },
  ];
  for (const item of cases) {
    const root = await tempDir(`nxt2-${item.expected.slice(0, 4)}`);
    await item.setup(root);
    const result = await runMain(['next', '--root', root]);
    assert.equal(result.error, null, `REQ-NXT-002: ${item.expected} senza errore`);
    assert.equal(result.out.join('\n'), `Nessun task eseguibile: ${item.expected}`, `REQ-NXT-002: motivo ${item.expected}`);
  }
});

test('REQ-NXT-003: --explain elenca ogni task con eseguibilita, motivo e chiave', async () => {
  const root = await tempDir('nxt3');
  await featureFixture(root, 'cart', {
    tasks: [{ id: 1 }, { id: 2, overrides: { needs_human: 'true' } }],
  });
  const result = await runMain(['next', '--explain', '--root', root]);
  assert.equal(result.error, null, 'REQ-NXT-003: termina senza errore');
  const text = result.out.join('\n');
  assert.match(text, /cart\/001 — eseguibile — chiave di ordinamento: .+id=001/, 'REQ-NXT-003: task eseguibile con chiave');
  assert.match(text, /cart\/002 — non eseguibile: richiede intervento umano/, 'REQ-NXT-003: task non eseguibile con motivo');
  assert.equal(result.out.length, 2, 'REQ-NXT-003: tutti i task della feature');
});

test('REQ-NXT-004: next non cambia lo stato e termina sempre con codice 0', async () => {
  const root = await tempDir('nxt4');
  await featureFixture(root, 'cart', { planStatus: 'draft', tasks: [{ id: 1 }] });
  const featureDir = path.join(root, '.relay', 'features', 'cart');
  const snapshot = {};
  for (const name of await fs.readdir(featureDir, { recursive: true })) {
    const file = path.join(featureDir, name);
    if ((await fs.stat(file)).isFile()) snapshot[name] = await fs.readFile(file, 'utf8');
  }
  for (const args of [['next'], ['next', '--explain'], ['next', '--executor', 'cloud']]) {
    const result = await runMain([...args, '--root', root]);
    assert.equal(result.error, null, `REQ-NXT-004: ${args.join(' ')} senza errore`);
    assert.equal(result.exitCode, 0, 'REQ-NXT-004: codice 0');
  }
  const after = {};
  for (const name of await fs.readdir(featureDir, { recursive: true })) {
    const file = path.join(featureDir, name);
    if ((await fs.stat(file)).isFile()) after[name] = await fs.readFile(file, 'utf8');
  }
  assert.deepEqual(after, snapshot, 'REQ-NXT-004: stato invariato');
});

// --- resume (REQ-RES) ---

test('REQ-RES-001: accetta un task con needs_human e rifiuta gli altri senza --force', async () => {
  const human = await tempDir('res1');
  await featureFixture(human, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true' } }] });
  const ok = await relayBin(['resume', 'cart/001', '--root', human]);
  assert.equal(ok.code, 0, 'REQ-RES-001: task con needs_human accettato');

  const plain = await tempDir('res1b');
  await featureFixture(plain, 'cart', { tasks: [{ id: 1 }] });
  const refused = await relayBin(['resume', 'cart/001', '--root', plain]);
  assert.equal(refused.code, 1, 'REQ-RES-001: senza needs_human rifiutato');
  assert.match(refused.stderr, /Usa --force/, 'REQ-RES-001: istruzione nel messaggio');
  const forced = await relayBin(['resume', 'cart/001', '--root', plain, '--force']);
  assert.equal(forced.code, 0, 'REQ-RES-001: --force accetta un task qualsiasi');
});

test('REQ-RES-002/REQ-RES-003/REQ-RES-004: reset dei campi, stato da --status ed executor', async () => {
  const root = await tempDir('res2');
  await featureFixture(root, 'cart', {
    tasks: [{ id: 1, overrides: { needs_human: 'true', attempts: '2', review_rounds: '1', lease: 'lease-vecchio' } }],
  });
  const result = await relayBin(['resume', 'cart/001', '--status', 'escalate', '--executor', 'cloud', '--root', root]);
  assert.equal(result.code, 0, 'REQ-RES-003: resume con opzioni completato');
  const data = await readTask(root, 'cart', 1);
  assert.equal(data.needs_human, false, 'REQ-RES-002: needs_human falso');
  assert.equal(data.attempts, 0, 'REQ-RES-002: attempts a 0');
  assert.equal(data.review_rounds, 0, 'REQ-RES-002: review_rounds a 0');
  assert.equal(data.lease, null, 'REQ-RES-002: lease nullo');
  assert.equal(data.status, 'escalate', 'REQ-RES-003: stato da --status');
  assert.equal(data.executor, 'cloud', 'REQ-RES-004: executor da --executor');

  // Senza --status lo stato torna al predefinito todo, l executor resta.
  const second = await relayBin(['resume', 'cart/001', '--force', '--root', root]);
  assert.equal(second.code, 0, 'REQ-RES-003: secondo resume');
  const after = await readTask(root, 'cart', 1);
  assert.equal(after.status, 'todo', 'REQ-RES-003: valore predefinito todo');
  assert.equal(after.executor, 'cloud', 'REQ-RES-004: executor invariato senza opzione');
});

test('REQ-RES-005: resume scrive una riga in LOG.md', async () => {
  const root = await tempDir('res5');
  await featureFixture(root, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true' } }] });
  const result = await relayBin(['resume', 'cart/001', '--root', root]);
  assert.equal(result.code, 0, 'REQ-RES-005: resume completato');
  const log = await fs.readFile(path.join(root, '.relay', 'features', 'cart', 'LOG.md'), 'utf8');
  assert.match(log, /\| cart\/001 \| resumed \| Task ripreso/, 'REQ-RES-005: riga di log con riferimento ed evento');
});

test('REQ-RES-006: resume stampa motivo del blocco, reset e prossimo passo', async () => {
  const root = await tempDir('res6');
  await featureFixture(root, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true', executor: 'cloud' } }] });
  await write(root, '.relay/features/cart/LOG.md',
    `- 2026-12-15T10:00:00.000Z | cart/001 | escalated | 2 tentativi cloud falliti (gate test rosso): serve un intervento umano — log in logs/001/attempt-2\n`);
  const cloud = await relayBin(['resume', 'cart/001', '--root', root]);
  assert.equal(cloud.code, 0, 'REQ-RES-006: resume completato');
  assert.match(cloud.stdout, /Motivo del blocco: 2 tentativi cloud falliti \(gate test rosso\)/, 'REQ-RES-006: motivo letto da LOG.md');
  assert.match(cloud.stdout, /Campi ripristinati: needs_human=false, attempts=0, review_rounds=0, lease=nullo, stato=todo/, 'REQ-RES-006: campi ripristinati');
  assert.match(cloud.stdout, /Prossimo passo: relay review/, 'REQ-RES-006: executor cloud → relay review');

  const local = await tempDir('res6b');
  await featureFixture(local, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true' } }] });
  const locale = await relayBin(['resume', 'cart/001', '--root', local]);
  assert.equal(locale.code, 0);
  assert.match(locale.stdout, /Prossimo passo: relay run/, 'REQ-RES-006: executor locale → relay run');
  assert.doesNotMatch(locale.stdout, /Motivo del blocco/, 'REQ-RES-006: nessun LOG → nessun motivo');

  const json = await relayBin(['resume', 'cart/001', '--force', '--json', '--root', local]);
  const value = JSON.parse(json.stdout);
  assert.equal(value.ref, 'cart/001');
  assert.equal(value.next, 'relay run');
  assert.deepEqual(value.reset, { needs_human: false, attempts: 0, review_rounds: 0, lease: null });
});

test('REQ-RES-007: resume ruota i log dei tentativi in .old', async () => {
  const root = await tempDir('res7');
  await featureFixture(root, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true' } }] });
  const logDir = path.join(root, '.relay', 'features', 'cart', 'logs', '001');
  await write(root, '.relay/features/cart/logs/001/attempt-1.gates.log', 'gate rosso pre-fix 1');
  await write(root, '.relay/features/cart/logs/001/attempt-2.gates.log', 'gate rosso pre-fix 2');
  await write(root, '.relay/features/cart/logs/001/attempt-1.cloud.log', 'output cloud pre-fix');
  await write(root, '.relay/features/cart/logs/001/attempt-2.pi.jsonl', '{"turn_end":true}');
  await write(root, '.relay/features/cart/logs/001/resume.md', 'nota di ripresa');
  const result = await relayBin(['resume', 'cart/001', '--root', root]);
  assert.equal(result.code, 0, 'REQ-RES-007: resume completato');
  const names = (await fs.readdir(logDir)).sort();
  assert.deepEqual(names, [
    'attempt-1.cloud.log.old',
    'attempt-1.gates.log.old',
    'attempt-2.gates.log.old',
    'attempt-2.pi.jsonl',
    'resume.md',
  ], 'REQ-RES-007: solo i log di gate e cloud ruotati, gli altri file restano');
  assert.equal(await fs.readFile(path.join(logDir, 'attempt-1.gates.log.old'), 'utf8'),
    'gate rosso pre-fix 1', 'REQ-RES-007: contenuto storico conservato');
  assert.ok(names.every((name) => !/^attempt-\d+\.(gates|cloud)\.log$/.test(name)),
    'REQ-RES-007: nessun log pre-fix leggibile da lastGatesLog e lastGatesFile');
  // Un secondo resume non deve rinomina due volte.
  const again = await relayBin(['resume', 'cart/001', '--force', '--root', root]);
  assert.equal(again.code, 0, 'REQ-RES-007: secondo resume completato');
  assert.deepEqual((await fs.readdir(logDir)).sort(), names, 'REQ-RES-007: nessun .old.old');
});

// --- UX della CLI (REQ-UX) ---

test('REQ-UX-010: relay senza sottocomando delega a status o mostra la guida', async () => {
  const root = await tempDir('ux10a');
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'cart');
  const ready = await relayBin([], root);
  assert.equal(ready.code, 0, 'REQ-UX-010: codice 0 in una cartella inizializzata');
  assert.match(ready.stdout, /PRD demo: 0\/1 feature chiuse/, 'REQ-UX-010: esegue relay status');

  const empty = await tempDir('ux10b');
  const nested = path.join(empty, 'a', 'b');
  await fs.mkdir(nested, { recursive: true });
  const guide = await relayBin([], nested);
  assert.equal(guide.code, 0, 'REQ-UX-010: codice 0 in una cartella vuota');
  assert.equal(guide.stderr, '', 'REQ-UX-010: nessun errore di root su stderr');
  const lines = guide.stdout.trim().split(/\r?\n/);
  assert.ok(lines.length >= 3 && lines.length <= 5, `REQ-UX-010: guida di 3-5 righe (${lines.length})`);
  assert.match(guide.stdout, /Inizia con: relay init/, 'REQ-UX-010: invito a relay init');
  assert.match(guide.stdout, /relay --help/, 'REQ-UX-010: riferimento a relay --help');
});

test('REQ-UX-020: il cruscotto di status mostra intestazione, breadcrumb, barre, tabella e footer', async () => {
  const root = await tempDir('ux20');
  await write(root, 'package.json', `${JSON.stringify({ name: 'progetto-ux' }, null, 2)}\n`);
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'cart', { tasks: [{ id: 1, overrides: { status: 'merged' } }, { id: 2 }] });
  const result = await runMain(['status', '--root', root]);
  assert.equal(result.error, null, 'REQ-UX-020: status completato');
  const out = result.out;
  assert.ok(out.some((line) => line.includes('progetto-ux') && line.includes('PRD demo: 0/1 feature chiuse')),
    'REQ-UX-020: intestazione con nome progetto e PRD attivo');
  assert.ok(out.some((line) => /\[Piano\].*\[Run\].*\[Review\].*\[Close\]/.test(line)),
    'REQ-UX-020: breadcrumb a 4 tappe');
  assert.ok(out.some((line) => /^Task\s+[#.]{12}\s/.test(line)), 'REQ-UX-020: barra task da 12 caratteri');
  assert.ok(out.some((line) => /^Backlog\s+[#.]{12}\s/.test(line)), 'REQ-UX-020: barra backlog da 12 caratteri');
  assert.ok(out.some((line) => line.startsWith('Feature (stato')), 'REQ-UX-020: tabella delle feature');
  assert.ok(out.some((line) => /^cart: in_esecuzione/.test(line)), 'REQ-UX-020: riga della feature');
  assert.ok(out.some((line) => /Prossimo passo -> relay /.test(line)), 'REQ-UX-020: footer con il comando');
});

test('REQ-UX-020: il cruscotto gestisce feature assenti ed errori di validazione', async () => {
  // Nessuna feature attiva: nessun blocco, ma header, tabella e footer restano.
  const empty = await tempDir('ux20b');
  await masterFixture(empty, { status: 'draft' });
  const withoutFeatures = await runMain(['status', '--root', empty]);
  assert.equal(withoutFeatures.error, null, 'REQ-UX-020: status senza feature completato');
  assert.ok(withoutFeatures.out.some((line) => line.includes('PRD demo: 0/1 feature chiuse')), 'REQ-UX-020: intestazione presente');
  assert.ok(!withoutFeatures.out.some((line) => line.startsWith('Feature attiva')), 'REQ-UX-020: nessun blocco senza feature attiva');
  assert.ok(withoutFeatures.out.some((line) => /Prossimo passo -> relay /.test(line)), 'REQ-UX-020: footer presente');

  // Errori di validazione: conteggio in evidenza nel riepilogo.
  const broken = await tempDir('ux20c');
  await featureFixture(broken, 'cart');
  await write(broken, '.relay/features/cart/tasks/002-task.md', taskMd('cart', 1));
  const withErrors = await runMain(['status', '--root', broken]);
  assert.equal(withErrors.error, null, 'REQ-UX-020: status con errori completato');
  assert.ok(withErrors.out.some((line) => /^Validazione: [1-9]\d* errori/.test(line)),
    'REQ-UX-020: conteggio degli errori di validazione');
  assert.ok(withErrors.out.some((line) => /Prossimo passo -> relay validate/.test(line)),
    'REQ-UX-020: footer verso la validazione');
});

test('REQ-UX-022: il cruscotto resta sotto 1 secondo con 200 task e senza processi', async () => {
  const root = await tempDir('ux22');
  await write(root, '.relay/config.json', `${JSON.stringify(DEFAULTS, null, 2)}\n`);
  await masterFixture(root, { status: 'approved' });
  await featureFixture(root, 'demo');
  for (let id = 2; id <= 200; id += 1) {
    await write(root, `.relay/features/demo/tasks/${String(id).padStart(3, '0')}-task.md`, taskMd('demo', id));
  }
  const started = Date.now();
  const result = await runMain(['status', '--root', root]);
  const elapsed = Date.now() - started;
  assert.equal(result.error, null, 'REQ-UX-022: status completato');
  assert.ok(elapsed < 1000, `REQ-UX-022: ${elapsed} ms per 200 task`);
  const source = readFileSync(path.join(repoRoot, 'src', 'cli', 'router.mjs'), 'utf8');
  const start = source.indexOf('async function renderDashboard');
  const end = source.indexOf('export async function main');
  assert.ok(start >= 0 && end > start, 'REQ-UX-022: cruscotto delimitato');
  assert.doesNotMatch(source.slice(start, end), /spawn|execFile|execSync|child_process|opencode/,
    'REQ-UX-022: nessun processo esterno nel rendering');
});

test('REQ-UX-032: validate, status, approve e resume stampano il footer', async () => {
  const valid = await tempDir('ux32a');
  await featureFixture(valid, 'cart');
  const validated = await runMain(['validate', '--root', valid]);
  assert.equal(validated.error, null, 'REQ-UX-032: validate completato');
  assert.ok(validated.out.some((line) => /Prossimo passo -> relay /.test(line)), 'REQ-UX-032: footer su validate');

  const json = await runMain(['status', '--json', '--root', valid]);
  assert.equal(json.error, null);
  assert.doesNotMatch(json.out.join('\n'), /Prossimo passo/, 'REQ-UX-032: nessun footer con --json');

  const approving = await tempDir('ux32b');
  await featureFixture(approving, 'cart', { planStatus: 'draft' });
  const approved = await runMain(['approve', 'cart', '--root', approving]);
  assert.equal(approved.error, null, 'REQ-UX-032: approve completato');
  assert.ok(approved.out.some((line) => /Prossimo passo -> relay /.test(line)), 'REQ-UX-032: footer su approve');

  const resuming = await tempDir('ux32c');
  await featureFixture(resuming, 'cart', { tasks: [{ id: 1, overrides: { needs_human: 'true' } }] });
  const resumed = await runMain(['resume', 'cart/001', '--root', resuming]);
  assert.equal(resumed.error, null, 'REQ-UX-032: resume completato');
  assert.ok(resumed.out.some((line) => /Prossimo passo -> relay /.test(line)), 'REQ-UX-032: footer su resume');
});

test('REQ-UX-032: run, review, close e close-prd richiamano il footer senza --json né --dry-run', () => {
  const source = readFileSync(path.join(repoRoot, 'src', 'cli', 'router.mjs'), 'utf8');
  for (const command of ['run', 'review', 'close', 'close-prd']) {
    const start = source.indexOf(`if(cmd==='${command}')`);
    assert.ok(start >= 0, `REQ-UX-032: ramo ${command} presente`);
    const end = source.indexOf('return;', start);
    assert.ok(end > start, `REQ-UX-032: ramo ${command} terminato`);
    assert.match(source.slice(start, end), /printFooter\(/, `REQ-UX-032: footer nel ramo ${command}`);
  }
  const guard = source.slice(source.indexOf('async function printFooter'), source.indexOf('async function renderDashboard'));
  assert.match(guard, /opts\.json\|\|opts\['dry-run'\]/, 'REQ-UX-032: footer escluso con --json e --dry-run');
});

test('REQ-UX-040: aiuto raggruppato in 4 fasi e uso con relay senza argomenti', async () => {
  const help = await relayBin(['--help']);
  assert.equal(help.code, 0, 'REQ-UX-040: --help termina con 0');
  assert.match(help.stdout, /relay senza argomenti esegue relay status/, 'REQ-UX-040: uso con relay senza argomenti');
  assert.match(help.stdout, /1\. Preparazione: init, plan-prd, plan, approve, map/, 'REQ-UX-040: sezione 1');
  assert.match(help.stdout, /2\. Esecuzione: run, review, resume/, 'REQ-UX-040: sezione 2');
  assert.match(help.stdout, /3\. Chiusura: close, close-prd/, 'REQ-UX-040: sezione 3');
  assert.match(help.stdout, /4\. Ispezione: status, next, validate, stats, schema/, 'REQ-UX-040: sezione 4');
  const short = await relayBin(['-h']);
  assert.equal(short.code, 0, 'REQ-UX-040: -h termina con 0');
  assert.match(short.stdout, /1\. Preparazione/, 'REQ-UX-040: -h mostra le sezioni');
});

test('REQ-UX-041: suggerimento di Levenshtein su stderr con codice 2', async () => {
  const review = await relayBin(['revie']);
  assert.equal(review.code, 2, 'REQ-UX-041: codice 2 per revie');
  assert.match(review.stderr, /Comando sconosciuto "revie"\. Forse intendevi: relay review\?/, 'REQ-UX-041: suggerimento review');
  assert.equal(review.stdout.trim(), '', 'REQ-UX-041: nulla sullo standard output');

  const status = await relayBin(['staus']);
  assert.equal(status.code, 2, 'REQ-UX-041: codice 2 per staus');
  assert.match(status.stderr, /Comando sconosciuto "staus"\. Forse intendevi: relay status\?/, 'REQ-UX-041: suggerimento status');

  const far = await relayBin(['comando-inesistente']);
  assert.equal(far.code, 2, 'REQ-UX-041: codice 2 senza suggerimento');
  assert.doesNotMatch(far.stderr, /Forse intendevi/, 'REQ-UX-041: nessun suggerimento oltre la distanza 2');
});
