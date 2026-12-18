import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { findRoot, featureDir, relayDir, masterplanDir } from '../core/paths.mjs';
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
import { createUi } from '../core/ui.mjs';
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

function parse(args){const opts={},pos=[];const VALUE_OPTS=new Set(['budget','provider','source','depth','prd','status','executor','mode','brief','brief-file','feature','max-tasks','only','model','learnings','baseline','since','from']);for(let i=0;i<args.length;i++){const a=args[i];if(a==='--root')opts.root=args[++i];else if(a.startsWith('--')){const key=a.slice(2);if(VALUE_OPTS.has(key)&&i+1<args.length&&!args[i+1].startsWith('--')){const value=args[++i];if(key==='from')opts.from=[...(Array.isArray(opts.from)?opts.from:[]),value];else opts[key]=value;}else opts[key]=true;}else pos.push(a);}return {cmd:pos[0]||'help',arg:pos[1],rest:pos.slice(2),opts};}
function output(value,json){if(json||typeof value==='object')console.log(JSON.stringify(value,null,2));else console.log(value);}
async function approveMaster(root,prd,config){const file=path.join(masterplanDir(root),`${prd}.yaml`);const m=YAML.parse(await fs.readFile(file,'utf8'));if(m.status==='approved')return M.approveMasterExists;if(!m.features?.length)throw new Error(M.approveMasterNoFeatures);const issues=await validate(root,config,prd);if(issues.some(x=>x.level==='error'))throw Object.assign(new Error(M.approveMasterInvalid),{code:'FAILURE'});const hash=crypto.createHash('sha256');for(const source of m.sources||[])hash.update(await fs.readFile(path.join(root,source)));m.hash=hash.digest('hex');m.status='approved';await writeAtomic(file,YAML.stringify(m));return M.approveMasterDone(prd);}
async function approveFeature(root,slug,config){const features=await readFeatures(root),f=features.find(x=>x.slug===slug);if(!f)throw new Error(M.featureNotFound(slug));if(f.plan.status==='approved')return M.approvePlanExists;const issues=await validate(root,config,slug);if(issues.some(x=>x.level==='error'))throw new Error(M.approvePlanInvalid);const masters=await readMasters(root),m=masters.find(x=>(x.features||[]).some(x=>x.slug===slug));if(m&&m.status!=='approved')throw new Error(M.approveMasterNotApproved);const feature=m?.features?.find(x=>x.slug===slug);for(const dep of feature?.depends_on||[]){const depF=masters.flatMap(x=>x.features||[]).find(x=>x.slug===dep);if(depF&&!depF.closed)throw new Error(M.approveDependencyOpen(dep));}const active=features.filter(x=>x.plan.status==='approved'&&x.slug!==slug&&x.phase==='in_esecuzione');if(active.length&&!config.force)throw new Error(M.approveActiveExists);await replaceField(path.join(featureDir(root,slug),'PLAN.md'),'status','approved');await appendLog(path.join(featureDir(root,slug),'LOG.md'),slug,'approved','Piano approvato');return M.approvePlanDone(slug);}
export async function main(args){const {cmd,arg,rest,opts}=parse(args);setVerbose(!!opts.verbose);
// REQ-RUN-047/REQ-REV-032: --mode interactive solo per run e review, e mai con --json.
const mode=opts.mode===undefined?undefined:String(opts.mode);
const badMode=(cmd==='run'||cmd==='review')&&mode!==undefined&&mode!=='interactive';
setInteractive(!opts.json&&mode==='interactive'&&(cmd==='run'||cmd==='review'));
if(badMode)throw Object.assign(new Error(M.runBadMode(mode)),{code:'USAGE'});
if(opts.help||cmd==='help'){console.log(M.usage);return;}const root=cmd==='init'?path.resolve(opts.root||process.cwd()):findRoot(process.cwd(),opts.root);if(cmd==='init'){const value=await init(root);if(opts.json)output(value,true);else console.log(M.initSummary(value));return;}const {config,warnings}=await loadConfig(root);if(warnings.length&&!opts.json)warnings.forEach(x=>console.error(M.warning(x)));
if(cmd==='schema'){output(schema(arg||'config',!!opts.json),opts.json);return;}
if(cmd==='map'){await mapCommand(root,config,arg,rest,opts);return;}
if(cmd==='plan-prd'||cmd==='plan'){await planCommand(root,config,cmd,arg,rest,opts);return;}
if(cmd==='run'){const raw=opts['max-tasks'];const maxTasks=raw===undefined?undefined:Number(raw);if(maxTasks!==undefined&&(!Number.isInteger(maxTasks)||maxTasks<0))throw Object.assign(new Error(M.runBadMaxTasks(raw)),{code:'USAGE'});await runCommand(root,config,{feature:opts.feature,watch:!!opts.watch,dryRun:!!opts['dry-run'],maxTasks,json:!!opts.json});return;}
if(cmd==='review'){const raw=opts['max-tasks'];const maxTasks=raw===undefined?undefined:Number(raw);if(maxTasks!==undefined&&(!Number.isInteger(maxTasks)||maxTasks<0))throw Object.assign(new Error(M.runBadMaxTasks(raw)),{code:'USAGE'});const only=opts.only===undefined?undefined:String(opts.only);if(only!==undefined&&!['cloud','review'].includes(only))throw Object.assign(new Error(M.reviewBadOnly(only)),{code:'USAGE'});await reviewCommand(root,config,{feature:opts.feature,only,model:opts.model===undefined?undefined:String(opts.model),maxTasks,dryRun:!!opts['dry-run'],json:!!opts.json});return;}
if(cmd==='close'){const learnings=opts.learnings===undefined?undefined:String(opts.learnings);await closeCommand(root,config,arg,{approve:!!opts.approve,finish:!!opts.finish,dryRun:!!opts['dry-run'],learnings,json:!!opts.json,help:false});return;}
if(cmd==='close-prd'){await closePrd(root,config,arg,{dryRun:!!opts['dry-run'],json:!!opts.json});return;}
if(cmd==='stats'){await statsCommand(root,config,{model:opts.model,feature:opts.feature,since:opts.since,from:opts.from,baseline:opts.baseline,json:!!opts.json,help:!!opts.help});return;}
if(cmd==='validate'){const issues=await validate(root,config,arg);if(opts.json)output(issues,true);else{const ui=createUi({stream:process.stdout,noColor:!!opts['no-color'],env:process.env});for(const x of issues){const label=ui.paint(M.issueLabel(x.level),x.level==='error'?'red':'yellow');console.log(M.issueLine(x,label));}console.log(M.totalsLine(issues.filter(x=>x.level==='error').length,issues.filter(x=>x.level==='warning').length));}if(issues.some(x=>x.level==='error'))process.exitCode=1;return;}
if(cmd==='approve'){if(!arg)throw Object.assign(new Error(M.approveMissing),{code:'USAGE'});const masters=await readMasters(root);const master=masters.find(x=>x.prd===arg),features=await readFeatures(root);const same=master&&features.some(x=>x.slug===arg);if(same)throw Object.assign(new Error(M.approveAmbiguous(arg)),{code:'USAGE'});const message=await withLock(root,'state',()=>master?approveMaster(root,arg,config):approveFeature(root,arg,{...config,force:!!opts.force}));if(!message.includes('già approvato'))await recordEvent(root,'approved',master?{target:'masterplan'}:{target:'plan',feature:arg});await renderIndexes(root,[]);output(message,opts.json);return;}
if(cmd==='resume'){if(!arg)throw Object.assign(new Error(M.resumeMissing),{code:'USAGE'});const [slug,id]=arg.split('/');const f=(await readFeatures(root)).find(x=>x.slug===slug);const t=f?.tasks.find(x=>String(x.id).padStart(3,'0')===String(id).padStart(3,'0'));if(!t)throw new Error(M.taskNotFound(arg));if(!t.needs_human&&!opts.force)throw new Error(M.taskNoHuman(arg));const ref=`${slug}/${String(t.id).padStart(3,'0')}`;const logFile=path.join(featureDir(root,slug),'LOG.md');const entry=await lastLogEntry(logFile,ref,['escalated','needs_human','quota_interruption','changes']);const file=path.join(featureDir(root,slug),'tasks',t.file);await withLock(root,'state',async()=>{await replaceField(file,'needs_human',false);await replaceField(file,'attempts',0);await replaceField(file,'review_rounds',0);await replaceField(file,'lease',null);await replaceField(file,'status',opts.status||'todo');if(opts.executor)await replaceField(file,'executor',opts.executor);});await rotateAttemptLogs(path.join(featureDir(root,slug),'logs',String(t.id).padStart(3,'0')));await appendLog(logFile,ref,'resumed','Task ripreso');await renderIndexes(root,[]);const executor=opts.executor||t.executor||'local';const value={ref,reason:entry?entry.detail:null,status:opts.status||'todo',next:executor==='cloud'?'relay review':'relay run'};if(opts.json)output({...value,reset:{needs_human:false,attempts:0,review_rounds:0,lease:null}},true);else console.log(M.resumeDone(value));return;}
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
if(cmd==='status'){await renderPlanTables(root);const issues=await validate(root,config),masters=await readMasters(root);const enriched=features.map(f=>({...f,masterFeature:masters.flatMap(m=>m.features||[]).find(x=>x.slug===f.slug)}));const actions=actionsRequired({validation:issues,masters,features:enriched,config});const value={prds:masters.filter(m=>m.status!=='closed').map(m=>({prd:m.prd,closed:(m.features||[]).filter(x=>x.closed).length,total:m.features?.length||0})),features:enriched.map(f=>({slug:f.slug,phase:f.phase,tasks:f.tasks.reduce((a,t)=>(a[t.status]=(a[t.status]||0)+1,a),{}),blocked:f.tasks.filter(t=>t.needs_human||t.status==='needs_update'||dependencyReasons(t,f.tasks).length).length,backlog:f.tasks.filter(t=>t.status==='merged').length})),actions,validation:issues};if(opts.json)output(value,true);else{for(const m of value.prds)console.log(M.statusPrd(m.prd,m.closed,m.total));for(const f of value.features)console.log(M.statusFeature({slug:f.slug,phase:f.phase,tasks:M.statusCounts(f.tasks),blocked:f.blocked,backlog:f.backlog}));console.log(M.statusValidation(issues.filter(x=>x.level==='error').length,issues.filter(x=>x.level==='warning').length));console.log(M.statusActions);for(const a of actions)console.log(M.statusAction(a));}await renderIndexes(root,actions);return;}
throw Object.assign(new Error(`${M.unknownCommand}\n${M.usage}`),{code:'USAGE'});}
