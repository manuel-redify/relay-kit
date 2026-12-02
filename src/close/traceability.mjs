import fs from 'node:fs/promises';
import path from 'node:path';
import { globToRegExp } from '../review/fix.mjs';

const SKIP = new Set(['.git', 'node_modules', '.relay-task', '.relay']);

// Tutti i file del worktree di integrazione che corrispondono a testGlobs.
async function testFiles(cwd, config) {
  const globs = (config.definitionOfDone?.testGlobs ?? [])
    .map((glob) => { try { return globToRegExp(glob); } catch { return null; } })
    .filter(Boolean);
  const found = [];
  const walk = async (dir, prefix) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
      else if (globs.some((glob) => glob.test(rel))) found.push(rel);
    }
  };
  await walk(cwd, '');
  return found;
}

// REQ-CLS-030: per ogni criterio auto la ricerca di `AC-<n>` con confini di parola.
export async function traceability({ config, cwd, plan }) {
  const files = await testFiles(cwd, config);
  const results = [];
  for (const ac of plan?.acceptance ?? []) {
    if (ac.verify !== 'auto') { results.push({ id: ac.id, verify: 'manual', files: [], found: null }); continue; }
    const pattern = new RegExp(`\\b${String(ac.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    const hits = [];
    for (const file of files) {
      const text = await fs.readFile(path.join(cwd, file), 'utf8').catch(() => '');
      if (pattern.test(text)) hits.push(file);
    }
    results.push({ id: ac.id, verify: 'auto', files: hits, found: hits.length > 0 });
  }
  return { results, missing: results.filter((row) => row.verify === 'auto' && !row.found), testFiles: files };
}
