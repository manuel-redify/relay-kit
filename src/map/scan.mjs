import fs from 'node:fs';
import path from 'node:path';

export const IGNORE_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.turbo', '.vercel', '.relay', '.cache', '.svelte-kit', '.nuxt', '.output', '.pnpm-store', '.yarn', 'storybook-static', 'graphify-out']);
export const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
export const LANG_EXT = new Set(['.py', '.pyw', '.pyi', '.go', '.java', '.kt', '.kts', '.rs', '.php', '.rb', '.cs', '.c', '.h', '.cpp', '.cc', '.hpp', '.swift', '.scala', '.sh', '.bash', '.pl', '.lua', '.dart', '.ex', '.exs']);
const MAX_SIZE = 1024 * 1024;

export function isSource(ext) { return CODE_EXT.has(ext) || LANG_EXT.has(ext); }

// Elenca i file del progetto con percorso relativo posix, dimensione e tipo.
// `codeTest` decide quali estensioni sono file di codice.
export function scan(root, codeTest = (ext) => CODE_EXT.has(ext)) {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs); continue; }
      if (!e.isFile()) continue;
      const st = fs.statSync(abs);
      if (st.size > MAX_SIZE) continue;
      if (e.name === 'next-env.d.ts') continue;
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const ext = path.extname(e.name).toLowerCase();
      files.push({ path: rel, size: st.size, ext, code: codeTest(ext) });
    }
  };
  walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
