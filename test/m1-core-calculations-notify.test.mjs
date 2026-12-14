import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mergeConfig } from '../src/core/config.mjs';
import { replaceField } from '../src/core/frontmatter.mjs';
import { appendJsonl, appendLog } from '../src/core/log.mjs';
import { withLock } from '../src/core/lock.mjs';
import { actionsRequired, orderTasks } from '../src/core/calculations.mjs';
import { notify } from '../src/core/notify.mjs';

async function temporaryRoot() { return fs.mkdtemp(path.join(os.tmpdir(), 'relay-m1-')); }

test('REQ-CFG-001: il merge della configurazione preserva i predefiniti e sovrascrive i valori annidati', () => {
  const merged=mergeConfig({ gates:{test:null,timeoutSeconds:{test:600,lint:300}}, backlogCap:8 }, { gates:{test:'npm test',timeoutSeconds:{test:10}} });
  assert.deepEqual(merged, { gates:{test:'npm test',timeoutSeconds:{test:10,lint:300}}, backlogCap:8 });
});

test('REQ-FMT-004: sostituire un campo del frontmatter conserva corpo e altri campi', async () => {
  const root=await temporaryRoot(), file=path.join(root,'task.md');
  await fs.writeFile(file,'---\nstatus: todo\ntitle: Mantieni\n---\n\n## Obiettivo\nTesto invariato\n');
  await replaceField(file,'status','approved');
  assert.equal(await fs.readFile(file,'utf8'),'---\nstatus: approved\ntitle: Mantieni\n---\n\n## Obiettivo\nTesto invariato\n');
});

test('REQ-STS-010: appendJsonl aggiunge una riga JSON e appendLog una riga markdown', async () => {
  const root=await temporaryRoot(), log=path.join(root,'LOG.md'), jsonl=path.join(root,'runs.jsonl');
  await appendLog(log,'cart/001','approved','Piano approvato');
  await appendJsonl(jsonl,{event:'approved'});
  assert.match(await fs.readFile(log,'utf8'),/cart\/001 \| approved/);
  assert.deepEqual(JSON.parse(await fs.readFile(jsonl,'utf8')),{event:'approved'});
});

test('REQ-ALG-072: un blocco scaduto di un processo morto viene rimosso', async () => {
  const root=await temporaryRoot(), lock=path.join(root,'.relay','locks','state.lock');
  await fs.mkdir(lock,{recursive:true});
  await fs.writeFile(path.join(lock,'owner.json'),JSON.stringify({pid:99999999,at:'2000-01-01T00:00:00.000Z'}));
  assert.equal(await withLock(root,'state',async()=> 'locked'),'locked');
  await assert.rejects(fs.stat(lock));
});

test('REQ-ALG-020: l ordinamento usa priorità del task, dipendenti e priorità della feature', () => {
  const tasks=[{id:'002',priority:'normal',featurePriority:'low'},{id:'001',priority:'normal',featurePriority:'high'},{id:'003',priority:'normal',depends_on:['001'],featurePriority:'low'}];
  assert.deepEqual(orderTasks(tasks).map((task)=>task.id),['001','002','003']);
});

test('REQ-ALG-123/REQ-STA-002: le azioni richieste includono chiusura feature, code di lavoro e chiusura PRD', () => {
  const actions=actionsRequired({masters:[{prd:'shop',status:'approved',features:[{slug:'done',closed:true},{slug:'plan',closed:false}]}],features:[{slug:'ready',phase:'pronta_per_chiusura',plan:{status:'approved'},tasks:[]},{slug:'cloud',phase:'in_esecuzione',plan:{status:'approved'},tasks:[{id:'002',status:'escalate',executor:'local'}]}],config:{backlogCap:8}});
  assert(actions.some((item)=>item.command==='relay close ready'));
  assert(actions.some((item)=>item.command==='relay review'));
  const closePrd=actionsRequired({masters:[{prd:'done',features:[{closed:true}]}],features:[],config:{backlogCap:8}});
  assert(closePrd.some((item)=>item.command==='relay close-prd done'));
});

test('REQ-NTF-002: il canale file riscrive ATTENZIONE.md con le azioni e le ultime 10 notifiche', async () => {
  const root=await temporaryRoot(); await fs.mkdir(path.join(root,'.relay'),{recursive:true});
  const config={notify:['file']};
  for(let index=0;index<11;index++) await notify(root,'needs_human',{ref:`cart/${index}`},config,[{text:'Intervieni sul task',command:'relay resume cart/001'}]);
  const state=JSON.parse(await fs.readFile(path.join(root,'.relay','notify-state.json'),'utf8'));
  const attention=await fs.readFile(path.join(root,'.relay','ATTENZIONE.md'),'utf8');
  assert.equal(state.history.length,10);
  assert.match(attention,/Intervieni sul task: `relay resume cart\/001`/);
  assert.doesNotMatch(attention,/cart\/0\. Esegui/);
  assert.match(attention,/relay resume cart\/10/);
});
