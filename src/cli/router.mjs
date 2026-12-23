import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { findRoot, findRelayRoot, featureDir, relayDir, masterplanDir } from '../core/paths.mjs';
import { init } from '../core/init.mjs';
import { loadConfig } from '../core/config.mjs';
import { validate } from '../core/validator.mjs';
import { schema } from '../core/schema.mjs';
import { replaceField } from '../core/frontmatter.mjs';
import { withLock } from '../core/lock.mjs';
import { renderIndexes, readMasters } from '../core/masterplan.mjs';
import { renderPlanTables } from '../core/planTable.mjs';
import { executable, orderTasks, orderKey, noExecutableReason, actionsRequired, backlog, dependencyReasons } from '../core/calculations.mjs';
import { readFeatures } from '../core/features.mjs';
import { appendLog, lastLogEntry } from '../core/log.mjs';
import { rotateAttemptLogs } from '../integrations/gates.mjs';
import { recordEvent } from '../core/events.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { createUi, breadcrumb, progressBar, barTone, padded, nextStepFooter } from '../core/ui.mjs';
import * as M from './messages.mjs';
import { setVerbose, verboseEnabled } from './verbose.mjs';
import { setInteractive } from './interactive.mjs';
import { mapCommand } from './map.mjs';
import { planCommand } from './plan.mjs';
import { runCommand } from '../runner/run.mjs';
import { reviewCommand } from './review.mjs';
import { closeCommand } from './close.mjs';
import { closePrd } from '../close/prd.mjs';
import { statsCommand } from '../stats/stats.mjs';

function parse(args){const opts={},pos=[];const VALUE_OPTS=new Set(['budget','provider','source','depth','prd','status','executor','mode','brief','brief-file','feature','max-tasks','only','model','learnings','baseline','since','from']);for(let i=0;i<args.length;i++){const a=args[i];if(a==='--root')opts.root=args[++i];else if(a==='-h')opts.help=true;else if(a.startsWith('--')){const key=a.slice(2);if(VALUE_OPTS.has(key)&&i+1<args.length&&!args[i+1].startsWith('--')){const value=args[++i];if(key==='from')opts.from=[...(Array.isArray(opts.from)?opts.from:[]),value];else opts[key]=value;}else opts[key]=true;}else pos.push(a);}return {cmd:pos[0],arg:pos[1],rest:pos.slice(2),opts};}
function output(value,json){if(json||typeof value==='object')console.log(JSON.stringify(value,null,2));else console.log(value);}
async function approveMaster(root,prd,config){const file=path.join(masterplanDir(root),`${prd}.yaml`);const m=YAML.parse(await fs.readFile(file,'utf8'));if(m.status==='approved')return M.approveMasterExists;if(!m.features?.length)throw new Error(M.approveMasterNoFeatures);const issues=await validate(root,config,prd);if(issues.some(x=>x.level==='error'))throw Object.assign(new Error(M.approveMasterInvalid),{code:'FAILURE'});const hash=crypto.createHash('sha256');for(const source of m.sources||[])hash.update(await fs.readFile(path.join(root,source)));m.hash=hash.digest('hex');m.status='approved';await writeAtomic(file,YAML.stringify(m));return M.approveMasterDone(prd);}
async function approveFeature(root,slug,config){const features=await readFeatures(root),f=features.find(x=>x.slug===slug);if(!f)throw new Error(M.featureNotFound(slug));if(f.plan.status==='approved')return M.approvePlanExists;const issues=await validate(root,config,slug);if(issues.some(x=>x.level==='error'))throw new Error(M.approvePlanInvalid);const masters=await readMasters(root),m=masters.find(x=>(x.features||[]).some(x=>x.slug===slug));if(m&&m.status!=='approved')throw new Error(M.approveMasterNotApproved);const feature=m?.features?.find(x=>x.slug===slug);for(const dep of feature?.depends_on||[]){const depF=masters.flatMap(x=>x.features||[]).find(x=>x.slug===dep);if(depF&&!depF.closed)throw new Error(M.approveDependencyOpen(dep));}const active=features.filter(x=>x.plan.status==='approved'&&x.slug!==slug&&x.phase==='in_esecuzione');if(active.length&&!config.force)throw new Error(M.approveActiveExists);await replaceField(path.join(featureDir(root,slug),'PLAN.md'),'status','approved');await appendLog(path.join(featureDir(root,slug),'LOG.md'),slug,'approved','Piano approvato');return M.approvePlanDone(slug);}
// REQ-UX-041: comando più vicino con distanza di Levenshtein minore o uguale a 2.
const COMMANDS=['init','plan-prd','plan','approve','map','run','review','resume','close','close-prd','status','next','validate','stats','schema','help'];
function distance(a,b){const rows=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)]);for(let j=0;j<=b.length;j++)rows[0][j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)rows[i][j]=Math.min(rows[i-1][j]+1,rows[i][j-1]+1,rows[i-1][j-1]+(a[i-1]===b[j-1]?0:1));return rows[a.length][b.length];}
function closestCommand(input){const word=String(input??'').toLowerCase();let best=null,bestDistance=3;for(const command of COMMANDS){const value=distance(word,command);if(value<bestDistance){best=command;bestDistance=value;}}return best;}
// REQ-UX-020: tappa corrente del breadcrumb in base alla fase della feature.
const ACTIVE_PHASES=['in_esecuzione','pronta_per_chiusura','in_chiusura'];
function stageState(phase,index){const current=['da_pianificare','piano_da_approvare'].includes(phase)?0:phase==='in_esecuzione'?1:['pronta_per_chiusura','in_chiusura'].includes(phase)?3:-1;if(current<0)return 'done';return index<current?'done':index===current?'current':'future';}
// REQ-UX-020: nome del progetto dall'eventuale package.json, altrimenti la cartella.
async function projectName(root){try{const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));if(pkg?.name)return String(pkg.name);}catch{}return path.basename(root);}
// REQ-UX-032: footer con le azioni della sezione 9.15, mai con --json o --dry-run.
async function printFooter(root,config,opts,validation){
  if(opts.json||opts['dry-run'])return;
  const masters=await readMasters(root);
  const features=(await readFeatures(root)).map(f=>({...f,masterFeature:masters.flatMap(m=>m.features||[]).find(x=>x.slug===f.slug)}));
  const actions=actionsRequired({validation:validation??await validate(root,config),masters,features,config});
  const footer=nextStepFooter(actions,{noColor:!!opts['no-color'],nextStep:M.nextStepLabel});
  if(footer)console.log(footer);
}
// REQ-UX-020: cruscotto visivo di status, senza processi esterni (REQ-STA-003/REQ-UX-022).
async function renderDashboard(root,config,opts,issues,features,value,actions){
  const ui=createUi({stream:process.stdout,noColor:!!opts['no-color'],env:process.env});
  const errors=issues.filter(x=>x.level==='error').length;
  const warnings=issues.filter(x=>x.level==='warning').length;
  const prds=value.prds.map(m=>M.statusPrd(m.prd,m.closed,m.total));
  const project=await projectName(root);
  console.log(prds.length?`${project} — ${prds[0]}`:project);
  for(const line of prds.slice(1))console.log(line);
  const active=features.find(f=>ACTIVE_PHASES.includes(f.phase));
  if(active){
    const row=value.features.find(f=>f.slug===active.slug);
    console.log(M.statusActiveFeature(active.slug));
    console.log(breadcrumb(M.statusStages.map((label,index)=>({label,state:stageState(active.phase,index)})),{ui}));
    console.log(`${padded(M.statusTaskLabel,9)} ${progressBar(row.tasks.approved??0,active.tasks.length,{ui})} ${M.statusProgress({merged:row.backlog,todo:row.tasks.todo??0,blocked:row.blocked})}`);
    const cap=config.backlogCap||0;
    console.log(`${padded(M.statusBacklogLabel,9)} ${progressBar(row.backlog,cap,{ui,tone:barTone(cap?row.backlog/cap:0)})} ${M.statusBacklogCounts({escalate:row.tasks.escalate??0,needsHuman:active.tasks.filter(t=>t.needs_human).length})}`);
  }
  console.log(M.statusFeaturesHeader);
  for(const f of value.features)console.log(M.statusFeature({slug:f.slug,phase:f.phase,tasks:M.statusCounts(f.tasks),blocked:f.blocked,backlog:f.backlog}));
  console.log(errors?ui.paint(M.statusValidation(errors,warnings),'red'):M.statusValidation(errors,warnings));
  console.log(M.statusActions);
  for(const a of actions)console.log(M.statusAction(a));
  const footer=nextStepFooter(actions,{noColor:!!opts['no-color'],nextStep:M.nextStepLabel});
  if(footer)console.log(footer);
}
export async function main(args){let {cmd,arg,rest,opts}=parse(args);setVerbose(!!opts.verbose);
// REQ-RUN-047/REQ-REV-032: --mode interactive solo per run e review, e mai con --json.
const mode=opts.mode===undefined?undefined:String(opts.mode);
const badMode=(cmd==='run'||cmd==='review')&&mode!==undefined&&mode!=='interactive';
setInteractive(!opts.json&&mode==='interactive'&&(cmd==='run'||cmd==='review'));
if(badMode)throw Object.assign(new Error(M.runBadMode(mode)),{code:'USAGE'});
if(opts.help||cmd==='help'){console.log(M.helpText);return;}
// REQ-UX-010: senza sottocomando relay delega a status o mostra la guida iniziale.
const solo=cmd===undefined;
const detected=solo?findRelayRoot(process.cwd(),opts.root):null;
if(solo&&!detected){console.log(M.quickStart);return;}
const root=cmd==='init'?path.resolve(opts.root||process.cwd()):(solo?detected:findRoot(process.cwd(),opts.root));
if(solo)cmd='status';if(cmd==='init'){const value=await init(root);if(opts.json)output(value,true);else{console.log(M.initSummary(value));const footer=nextStepFooter([{command:value.next}],{noColor:!!opts['no-color'],nextStep:M.nextStepLabel});if(footer)console.log(footer);}return;}const {config,warnings}=await loadConfig(root);if(warnings.length&&!opts.json)warnings.forEach(x=>console.error(M.warning(x)));
if(cmd==='schema'){output(schema(arg||'config',!!opts.json),opts.json);return;}
if(cmd==='map'){await mapCommand(root,config,arg,rest,opts);return;}
if(cmd==='plan-prd'||cmd==='plan'){await planCommand(root,config,cmd,arg,rest,opts);return;}
if(cmd==='run'){const raw=opts['max-tasks'];const maxTasks=raw===undefined?undefined:Number(raw);if(maxTasks!==undefined&&(!Number.isInteger(maxTasks)||maxTasks<0))throw Object.assign(new Error(M.runBadMaxTasks(raw)),{code:'USAGE'});await runCommand(root,config,{feature:opts.feature,watch:!!opts.watch,dryRun:!!opts['dry-run'],maxTasks,json:!!opts.json,noColor:!!opts['no-color']});await printFooter(root,config,opts);return;}
if(cmd==='review'){const raw=opts['max-tasks'];const maxTasks=raw===undefined?undefined:Number(raw);if(maxTasks!==undefined&&(!Number.isInteger(maxTasks)||maxTasks<0))throw Object.assign(new Error(M.runBadMaxTasks(raw)),{code:'USAGE'});const only=opts.only===undefined?undefined:String(opts.only);if(only!==undefined&&!['cloud','review'].includes(only))throw Object.assign(new Error(M.reviewBadOnly(only)),{code:'USAGE'});await reviewCommand(root,config,{feature:opts.feature,only,model:opts.model===undefined?undefined:String(opts.model),maxTasks,dryRun:!!opts['dry-run'],json:!!opts.json,noColor:!!opts['no-color']});await printFooter(root,config,opts);return;}
if(cmd==='close'){const learnings=opts.learnings===undefined?undefined:String(opts.learnings);await closeCommand(root,config,arg,{approve:!!opts.approve,finish:!!opts.finish,dryRun:!!opts['dry-run'],learnings,json:!!opts.json,help:false});await printFooter(root,config,opts);return;}
if(cmd==='close-prd'){await closePrd(root,config,arg,{dryRun:!!opts['dry-run'],json:!!opts.json});await printFooter(root,config,opts);return;}
if(cmd==='stats'){await statsCommand(root,config,{model:opts.model,feature:opts.feature,since:opts.since,from:opts.from,baseline:opts.baseline,json:!!opts.json,help:!!opts.help});return;}
if(cmd==='validate'){const issues=await validate(root,config,arg);if(opts.json)output(issues,true);else{const ui=createUi({stream:process.stdout,noColor:!!opts['no-color'],env:process.env});for(const x of issues){const label=ui.paint(M.issueLabel(x.level),x.level==='error'?'red':'yellow');console.log(M.issueLine(x,label));}console.log(M.totalsLine(issues.filter(x=>x.level==='error').length,issues.filter(x=>x.level==='warning').length));}if(issues.some(x=>x.level==='error'))process.exitCode=1;await printFooter(root,config,opts,arg?undefined:issues);return;}
if(cmd==='approve'){if(!arg)throw Object.assign(new Error(M.approveMissing),{code:'USAGE'});const masters=await readMasters(root);const master=masters.find(x=>x.prd===arg),features=await readFeatures(root);const same=master&&features.some(x=>x.slug===arg);if(same)throw Object.assign(new Error(M.approveAmbiguous(arg)),{code:'USAGE'});const message=await withLock(root,'state',()=>master?approveMaster(root,arg,config):approveFeature(root,arg,{...config,force:!!opts.force}));if(!message.includes('già approvato'))await recordEvent(root,'approved',master?{target:'masterplan'}:{target:'plan',feature:arg});await renderIndexes(root,[]);output(message,opts.json);await printFooter(root,config,opts);return;}
if(cmd==='resume'){if(!arg)throw Object.assign(new Error(M.resumeMissing),{code:'USAGE'});const [slug,id]=arg.split('/');const f=(await readFeatures(root)).find(x=>x.slug===slug);const t=f?.tasks.find(x=>String(x.id).padStart(3,'0')===String(id).padStart(3,'0'));if(!t)throw new Error(M.taskNotFound(arg));if(!t.needs_human&&!opts.force)throw new Error(M.taskNoHuman(arg));const ref=`${slug}/${String(t.id).padStart(3,'0')}`;const logFile=path.join(featureDir(root,slug),'LOG.md');const entry=await lastLogEntry(logFile,ref,['escalated','needs_human','quota_interruption','changes']);const file=path.join(featureDir(root,slug),'tasks',t.file);await withLock(root,'state',async()=>{await replaceField(file,'needs_human',false);await replaceField(file,'attempts',0);await replaceField(file,'review_rounds',0);await replaceField(file,'lease',null);await replaceField(file,'status',opts.status||'todo');if(opts.executor)await replaceField(file,'executor',opts.executor);});await rotateAttemptLogs(path.join(featureDir(root,slug),'logs',String(t.id).padStart(3,'0')));await appendLog(logFile,ref,'resumed','Task ripreso');await renderIndexes(root,[]);const executor=opts.executor||t.executor||'local';const value={ref,reason:entry?entry.detail:null,status:opts.status||'todo',next:executor==='cloud'?'relay review':'relay run'};if(opts.json)output({...value,reset:{needs_human:false,attempts:0,review_rounds:0,lease:null}},true);else console.log(M.resumeDone(value));await printFooter(root,config,opts);return;}
const features=await readFeatures(root);if(cmd==='next'){
  const executor=opts.executor==='cloud'?'cloud':'local';
  const all=features.flatMap((f)=>f.tasks??[]);
  const rows=[];
  for(const f of features){if(f.closed)continue;for(const t of f.tasks??[]){
    rows.push({...t,feature:f.slug,featurePriority:f.plan?.priority??'normal',evaluation:executable(t,f,f.tasks,config,executor,features)});
  }}
  const ordered=orderTasks(rows.filter((r)=>r.evaluation.ok),all);
  if(opts.explain){
    const explained=rows.map((r)=>({ref:`${r.feature}/${String(r.id).padStart(3,'0')}`,executable:r.evaluation.ok,reasons:r.evaluation.reasons,key:r.evaluation.ok?orderKey(r,all):null}));
    if(opts.json)output(explained,true);
    else if(!explained.length)console.log(M.nextNothing(noExecutableReason(rows,features,config)));
    else for(const row of explained)console.log(M.nextExplainLine(row));
    return;
  }
  if(ordered[0])output(`${ordered[0].feature}/${String(ordered[0].id).padStart(3,'0')}`,opts.json);
  else output(M.nextNothing(noExecutableReason(rows,features,config)),opts.json);
  return;}
if(cmd==='status'){await renderPlanTables(root);const issues=await validate(root,config),masters=await readMasters(root);const enriched=features.map(f=>({...f,masterFeature:masters.flatMap(m=>m.features||[]).find(x=>x.slug===f.slug)}));const actions=actionsRequired({validation:issues,masters,features:enriched,config});const value={prds:masters.filter(m=>m.status!=='closed').map(m=>({prd:m.prd,closed:(m.features||[]).filter(x=>x.closed).length,total:m.features?.length||0})),features:enriched.map(f=>({slug:f.slug,phase:f.phase,tasks:f.tasks.reduce((a,t)=>(a[t.status]=(a[t.status]||0)+1,a),{}),blocked:f.tasks.filter(t=>t.needs_human||t.status==='needs_update'||dependencyReasons(t,f.tasks).length).length,backlog:f.tasks.filter(t=>t.status==='merged').length})),actions,validation:issues};if(opts.json)output(value,true);else await renderDashboard(root,config,opts,issues,enriched,value,actions);await renderIndexes(root,actions);return;}
const suggestion=closestCommand(cmd);
throw Object.assign(new Error(`${suggestion?M.unknownCommandSuggest(cmd,suggestion):M.unknownCommand}\n${M.usage}`),{code:'USAGE'});}
