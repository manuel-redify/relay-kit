import fs from 'node:fs/promises';
import path from 'node:path';
import { lockBusy } from '../cli/messages.mjs';
function alive(pid){try{process.kill(Number(pid),0);return true;}catch{return false;}}
async function stale(dir){try{const info=JSON.parse(await fs.readFile(path.join(dir,'owner.json'),'utf8'));const age=Date.now()-Date.parse(info.at);return age>15*60*1000&&!alive(info.pid);}catch{return false;}}
export async function withLock(root,name,fn){const dir=path.join(root,'.relay','locks',`${name}.lock`),started=Date.now();while(true){try{await fs.mkdir(dir,{recursive:false});await fs.writeFile(path.join(dir,'owner.json'),JSON.stringify({pid:process.pid,at:new Date().toISOString()}));try{return await fn();}finally{await fs.rm(dir,{recursive:true,force:true});}}catch(e){if(e.code!=='EEXIST')throw e;if(await stale(dir)){await fs.rm(dir,{recursive:true,force:true});continue;}if(Date.now()-started>60000)throw Object.assign(new Error(lockBusy(name)),{code:'LOCK'});await new Promise(r=>setTimeout(r,100));}}}
