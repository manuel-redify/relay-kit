import fs from 'node:fs';
import path from 'node:path';

const IGNORE_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.turbo', '.vercel', '.relay', '.cache', '.svelte-kit', '.nuxt', '.output', '.pnpm-store', '.yarn', 'storybook-static']);
export const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const MAX_SIZE = 1024 * 1024;

// Elenca i file del progetto con percorso relativo (posix), dimensione e tipo.
export function scanProject(root) {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs); continue; }
      if (!e.isFile()) continue;
      const st = fs.statSync(abs);
      if (st.size > MAX_SIZE) continue;
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const ext = path.extname(e.name).toLowerCase();
      files.push({ path: rel, size: st.size, ext, code: CODE_EXT.has(ext) && e.name !== 'next-env.d.ts' });
    }
  };
  walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
