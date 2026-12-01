import path from 'node:path';
import crypto from 'node:crypto';
import { appendJsonl } from './log.mjs';
import { relayDir } from './paths.mjs';

// REQ-STS-013: primi 8 caratteri esadecimali dello SHA-1 di local.server.args uniti da spazio.
export function serverParamsHash(args = []) {
  return crypto.createHash('sha1').update(args.map(String).join(' ')).digest('hex').slice(0, 8);
}

// REQ-STS-010/011: ogni evento aggiunge una riga a .relay/stats/runs.jsonl con i campi comuni.
export async function recordEvent(root, event, data = {}) {
  const record = {
    ts: new Date().toISOString(),
    event,
    project: path.basename(root),
    feature: data.feature ?? null,
    task: data.task ?? null,
    ...Object.fromEntries(Object.entries(data).filter(([key]) => !['feature', 'task'].includes(key))),
  };
  await appendJsonl(path.join(relayDir(root), 'stats', 'runs.jsonl'), record);
  return record;
}
