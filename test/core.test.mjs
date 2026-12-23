import test from 'node:test';
import assert from 'node:assert/strict';
import fsDefault, { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter } from '../src/core/frontmatter.mjs';
import { dependencySatisfied, featurePhase, orderTasks } from '../src/core/calculations.mjs';
import { schema } from '../src/core/schema.mjs';
import { validate } from '../src/core/validator.mjs';
import { DEFAULTS, loadConfig } from '../src/core/config.mjs';
import { writeAtomic } from '../src/core/atomic.mjs';
import { renderPlanTables } from '../src/core/planTable.mjs';
import { main } from '../src/cli/router.mjs';

test('REQ-FMT-001/REQ-FMT-002: frontmatter YAML letto e corpo preservato', () => {
  const parsed = parseFrontmatter('---\nid: "001"\nstatus: todo\n---\n\n## Obiettivo\nX');
  assert.equal(parsed.data.id, '001');
  assert.match(parsed.body, /## Obiettivo/);
});
test('REQ-ALG-011: la dipendenza con risk high richiede lo stato approved', () => {
  assert.equal(dependencySatisfied('001', [{id:'001',risk:'high',status:'merged'}]), false);
  assert.equal(dependencySatisfied('001', [{id:'001',risk:'high',status:'approved'}]), true);
});
test('REQ-ALG-020: la fase della feature e l ordinamento seguono le regole M1', () => {
  assert.equal(featurePhase({}, {status:'draft'}, []), 'piano_da_approvare');
  const ordered=orderTasks([{id:'002',priority:'high'},{id:'001',kind:'fix',priority:'normal'}]);
  assert.deepEqual(ordered.map(x=>x.id), ['001','002']);
});
test('REQ-SCH-001: descrizione Markdown dello schema del task', () => {
  assert.match(schema('task'), /test_cmd/);
  assert.equal(schema('task', true).name, 'task');
});

// REQ-VAL-002, riga "Task, sezioni": le sezioni obbligatorie esistono e non sono vuote.
async function sectionFixture(taskBody) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-val-'));
  const fdir = path.join(root, '.relay', 'features', 'cart');
  await mkdir(path.join(fdir, 'tasks'), { recursive: true });
  await writeFile(path.join(fdir, 'PLAN.md'),
    '---\nfeature: cart\ntitle: Carrello\nstatus: draft\nacceptance:\n  - id: AC-1\n    text: Test\n    verify: auto\n---\n\n## Obiettivo\n\nPiano.\n', 'utf8');
  await writeFile(path.join(fdir, 'tasks', '001-render.md'),
    `---\nid: 001\nfeature: cart\ntitle: Render\nstatus: todo\nexecutor: local\nfiles: [src/a.js]\ntest_cmd: npm test\ncovers: [AC-1]\n---\n\n${taskBody}`, 'utf8');
  await renderPlanTables(root);
  return root;
}
async function sectionIssues(taskBody) {
  const issues = await validate(await sectionFixture(taskBody), DEFAULTS);
  return issues.filter((issue) => issue.message.startsWith('sezione obbligatoria'));
}
test('REQ-VAL-002: sezioni obbligatorie ben formate non sono vuote', async () => {
  const body = '## Obiettivo\n\nDescrizione.\n\n## Contesto\n\nContesto.\n\n## Accettazione\n\nIl test è verde.\n\n## Fuori scope\n\nNient\'altro.\n';
  assert.deepEqual(await sectionIssues(body), []);
});
test('REQ-VAL-002: sezione obbligatoria senza contenuto è un errore', async () => {
  const body = '## Obiettivo\n\nDescrizione.\n\n## Contesto\n\n## Accettazione\n\nOk.\n\n## Fuori scope\n\nNo.\n';
  const issues = await sectionIssues(body);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'error');
});
test('REQ-VAL-002: sezione obbligatoria assente è un errore', async () => {
  const body = '## Obiettivo\n\nDescrizione.\n\n## Accettazione\n\nOk.\n\n## Fuori scope\n\nNo.\n';
  const issues = await sectionIssues(body);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'error');
  assert.equal(issues[0].message, 'sezione obbligatoria mancante');
});
test('REQ-VAL-002: Obiettivo oltre 300 caratteri è un avviso', async () => {
  const body = `## Obiettivo\n\n${'x'.repeat(301)}\n\n## Contesto\n\nC.\n\n## Accettazione\n\nA.\n\n## Fuori scope\n\nF.\n`;
  const root = await sectionFixture(body);
  const issues = await validate(root, DEFAULTS);
  assert.equal(issues.filter((issue) => issue.level === 'error').length, 0);
  const warning = issues.find((issue) => issue.message === 'Obiettivo oltre 300 caratteri');
  assert.equal(warning?.level, 'warning');
});
test('REQ-VAL-002: Obiettivo di 300 caratteri non è un avviso', async () => {
  const body = `## Obiettivo\n\n${'x'.repeat(300)}\n\n## Contesto\n\nC.\n\n## Accettazione\n\nA.\n\n## Fuori scope\n\nF.\n`;
  const issues = await validate(await sectionFixture(body), DEFAULTS);
  assert.equal(issues.filter((issue) => issue.message.includes('300')).length, 0);
});
// REQ-FMT-005: su Windows il temporaneo può restare bloccato un istante
// (antivirus): il rename riprova sui codici di errore transitori.
test('REQ-FMT-005: writeAtomic riprova il rename su EPERM transitorio', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'relay-atomic-'));
  const file = path.join(dir, 'file.md');
  const rename = fsDefault.rename;
  let attempts = 0;
  t.mock.method(fsDefault, 'rename', async (from, to) => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('file bloccato'), { code: 'EPERM' });
    return rename(from, to);
  });
  try {
    await writeAtomic(file, 'contenuto');
    assert.equal(attempts, 2, 'REQ-FMT-005: secondo tentativo dopo EPERM');
    assert.equal(await readFile(file, 'utf8'), 'contenuto');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('REQ-FMT-005: writeAtomic ripulisce il temporaneo dopo il fallimento definitivo', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'relay-atomic-'));
  const file = path.join(dir, 'file.md');
  let attempts = 0;
  t.mock.method(fsDefault, 'rename', async () => {
    attempts += 1;
    throw Object.assign(new Error('bloccato per sempre'), { code: 'EPERM' });
  });
  try {
    await assert.rejects(writeAtomic(file, 'contenuto'), { code: 'EPERM' });
    assert.equal(attempts, 3, 'REQ-FMT-005: tre tentativi su errore transitorio');
    assert.deepEqual(await readdir(dir), [], 'REQ-FMT-005: nessun .tmp orfano');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
