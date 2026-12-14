import fs from 'node:fs';
import path from 'node:path';
import { invalidPackageJson } from '../cli/messages.mjs';

// Database e package.json: lettura condivisa dai provider `ts` e `generic`.
export function detectDb(root, files, graph) {
  const db = { sql: [], prisma: null, drizzle: [], migrationDirs: [] };
  for (const f of files) {
    if (f.ext === '.sql') {
      const text = fs.readFileSync(path.join(root, f.path), 'utf8');
      const tables = [...text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([\w.]+)["`]?/gi)].map((m) => m[1]);
      db.sql.push({ file: f.path, tables: [...new Set(tables)] });
    }
    if (f.path.endsWith('schema.prisma')) {
      const text = fs.readFileSync(path.join(root, f.path), 'utf8');
      db.prisma = {
        file: f.path,
        provider: /provider\s*=\s*"(\w+)"/.exec(text.split('datasource')[1] ?? '')?.[1] ?? null,
        models: [...text.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]),
        enums: [...text.matchAll(/^enum\s+(\w+)\s*\{/gm)].map((m) => m[1]),
      };
    }
  }
  for (const f of Object.values(graph)) if (f.tables?.length) db.drizzle.push({ file: f.path, tables: f.tables });
  const dirs = new Map();
  for (const f of files) {
    const m = /^(.*\/)?(migrations|drizzle)\//.exec(f.path);
    if (m) dirs.set((m[1] ?? '') + m[2], (dirs.get((m[1] ?? '') + m[2]) ?? 0) + 1);
  }
  db.migrationDirs = [...dirs].map(([dir, count]) => ({ dir, count }));
  return db;
}

const NOTABLE = ['next', 'react', 'typescript', 'tailwindcss', 'prisma', '@prisma/client', 'drizzle-orm', 'pg', 'postgres', '@vercel/postgres', 'better-sqlite3', 'kysely', 'zod', '@trpc/server', 'next-auth', 'vitest', 'jest', '@playwright/test', 'eslint', 'prettier', 'swr', '@tanstack/react-query'];

export function readPackage(root) {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return null;
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw Object.assign(new Error(invalidPackageJson(root, error.message)), { code: 'DATA' }); }
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const lock = ['pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'bun.lockb', 'bun.lock'].find((l) => fs.existsSync(path.join(root, l)));
  return {
    name: pkg.name ?? path.basename(root),
    scripts: Object.fromEntries(Object.entries(pkg.scripts ?? {}).map(([k, v]) => [k, String(v).slice(0, 80)])),
    notable: Object.fromEntries(NOTABLE.filter((n) => deps[n]).map((n) => [n, deps[n]])),
    depCount: Object.keys(deps).length,
    packageManager: lock ? { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'package-lock.json': 'npm', 'bun.lockb': 'bun', 'bun.lock': 'bun' }[lock] : null,
    workspaces: !!pkg.workspaces || fs.existsSync(path.join(root, 'pnpm-workspace.yaml')),
  };
}
