import fs from 'node:fs/promises'; import path from 'node:path';
export async function appendLog(file,ref,event,detail='') { await fs.mkdir(path.dirname(file),{recursive:true}); await fs.appendFile(file,`- ${new Date().toISOString()} | ${ref||'->'} | ${event} | ${detail}\n`); }
export async function appendJsonl(file,value) { await fs.mkdir(path.dirname(file),{recursive:true}); await fs.appendFile(file,JSON.stringify(value)+'\n'); }

// REQ-RES-006: l'ultima riga di LOG.md per un riferimento tra gli eventi indicati.
export async function lastLogEntry(file, ref, events) {
  try {
    const lines = (await fs.readFile(file, 'utf8')).split('\n');
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      if (!line.startsWith('- ')) continue;
      const parts = line.slice(2).split(' | ');
      if (parts.length < 4 || parts[1] !== ref || !events.includes(parts[2])) continue;
      return { event: parts[2], detail: parts.slice(3).join(' | ') };
    }
  } catch { /* nessun LOG */ }
  return null;
}
