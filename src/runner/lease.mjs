import os from 'node:os';
import path from 'node:path';
import { featureDir } from '../core/paths.mjs';
import { replaceField } from '../core/frontmatter.mjs';

export const leaseOwner = () => `${os.hostname()}:${process.pid}`;

// REQ-ALG-060: lease con owner, since e stato precedente.
export async function takeLease(file, from) {
  await replaceField(file, 'lease', { owner: leaseOwner(), since: new Date().toISOString(), from });
}

export async function releaseLease(file) {
  await replaceField(file, 'lease', null);
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// REQ-ALG-061: un lease è scaduto se sullo stesso computer il processo non esiste
// oppure se since è più vecchio di leaseTimeoutMinutes.
export function leaseExpired(lease, config, hostname = os.hostname()) {
  if (!lease) return false;
  const owner = String(lease.owner ?? '');
  const cut = owner.lastIndexOf(':');
  const host = cut > 0 ? owner.slice(0, cut) : owner;
  const pid = Number(owner.slice(cut + 1));
  if (host === hostname && Number.isFinite(pid) && !alive(pid)) return true;
  const age = Date.now() - Date.parse(lease.since);
  return Number.isFinite(age) && age > (config.leaseTimeoutMinutes ?? 30) * 60000;
}

// REQ-ALG-061/062: all'avvio di run, review e close i lease scaduti tornano indietro.
// REQ-ALG-063: il recupero non conta come tentativo.
export async function recoverLeases(root, config, features) {
  const recovered = [];
  for (const feature of features) {
    for (const task of feature.tasks ?? []) {
      if (task.status !== 'running' || !leaseExpired(task.lease, config)) continue;
      const file = path.join(featureDir(root, feature.slug), 'tasks', task.file);
      const target = task.executor === 'cloud' ? 'paused' : (task.lease?.from ?? 'todo');
      await replaceField(file, 'status', target);
      await replaceField(file, 'lease', null);
      recovered.push({ feature: feature.slug, task: `${feature.slug}/${task.id}`, status: target });
    }
  }
  return recovered;
}
