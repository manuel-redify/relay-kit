import fs from 'node:fs/promises'; import path from 'node:path';
export async function appendLog(file,ref,event,detail='') { await fs.mkdir(path.dirname(file),{recursive:true}); await fs.appendFile(file,`- ${new Date().toISOString()} | ${ref||'->'} | ${event} | ${detail}\n`); }
export async function appendJsonl(file,value) { await fs.mkdir(path.dirname(file),{recursive:true}); await fs.appendFile(file,JSON.stringify(value)+'\n'); }
