import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter } from '../src/core/frontmatter.mjs';
import { dependencySatisfied, featurePhase, orderTasks } from '../src/core/calculations.mjs';
import { schema } from '../src/core/schema.mjs';

test('frontmatter parses YAML and preserves body', () => {
  const parsed = parseFrontmatter('---\nid: "001"\nstatus: todo\n---\n\n## Obiettivo\nX');
  assert.equal(parsed.data.id, '001');
  assert.match(parsed.body, /## Obiettivo/);
});
test('dependencies require approval for high risk', () => {
  assert.equal(dependencySatisfied('001', [{id:'001',risk:'high',status:'merged'}]), false);
  assert.equal(dependencySatisfied('001', [{id:'001',risk:'high',status:'approved'}]), true);
});
test('phase and task ordering follow M1 rules', () => {
  assert.equal(featurePhase({}, {status:'draft'}, []), 'piano_da_approvare');
  const ordered=orderTasks([{id:'002',priority:'high'},{id:'001',kind:'fix',priority:'normal'}]);
  assert.deepEqual(ordered.map(x=>x.id), ['001','002']);
});
test('schema is available to CLI and validator from one definition', () => {
  assert.match(schema('task'), /test_cmd/);
  assert.equal(schema('task', true).name, 'task');
});
