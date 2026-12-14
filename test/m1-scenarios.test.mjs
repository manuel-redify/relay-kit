import test from 'node:test';
import assert from 'node:assert/strict';
import { actionsRequired, featurePhase, executable } from '../src/core/calculations.mjs';
import { notify } from '../src/core/notify.mjs';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('S-02/S-03 REQ-ALG-123: actions expose validation and approval gates', () => {
  const actions=actionsRequired({validation:[],masters:[{prd:'shop',status:'draft',features:[{slug:'cart'}]}],features:[{slug:'cart',plan:{status:'draft'},tasks:[],phase:'piano_da_approvare'}],config:{backlogCap:8}});
  assert.deepEqual(actions.slice(0,2).map(x=>x.command),['relay approve shop','relay approve cart']);
  assert.equal(featurePhase({}, {status:'draft'}, []), 'piano_da_approvare');
});
test('S-02 REQ-VAL-002: local test commands and executable conditions are explicit', () => {
  const result=executable({status:'todo',executor:'local',depends_on:[]},{plan:{status:'approved'}},[],{backlogCap:8},'local');
  assert.equal(result.ok,true);
  assert.equal(executable({status:'todo',executor:'local',needs_human:true},{plan:{status:'approved'}},[],{backlogCap:8},'local').ok,false);
});
test('S-23 REQ-NTF-006: notification deduplicates and clears condition', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'relay-m1-'));await import('node:fs/promises').then(fs=>fs.mkdir(path.join(root,'.relay'),{recursive:true}));
  const config={notify:['file']};assert.equal(await notify(root,'plan_approval',{slug:'cart'},config),true);assert.equal(await notify(root,'plan_approval',{slug:'cart'},config),false);await notify(root,'plan_approval',{slug:'cart',active:false},config);assert.equal(await notify(root,'plan_approval',{slug:'cart'},config),true);assert.match(await readFile(path.join(root,'.relay','ATTENZIONE.md'),'utf8'),/Piano da approvare/);
});
