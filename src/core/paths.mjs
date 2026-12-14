import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rootNotFound } from '../cli/messages.mjs';

// Radice del pacchetto installato (dipendenza, link o checkout).
export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function findRoot(start = process.cwd(), explicit) {
  if (explicit) return path.resolve(explicit);
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '.relay'))) return current;
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) throw Object.assign(new Error(rootNotFound), { code: 'ENVIRONMENT' });
    current = parent;
  }
}
export function relayDir(root) { return path.join(root, '.relay'); }
export function featureDir(root, feature) { return path.join(relayDir(root), 'features', feature); }
export function taskDir(root, feature) { return path.join(featureDir(root, feature), 'tasks'); }
export function masterplanDir(root) { return path.join(relayDir(root), 'masterplans'); }
export function configPath(root) { return path.join(relayDir(root), 'config.json'); }
