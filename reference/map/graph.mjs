import fs from 'node:fs';
import path from 'node:path';

const EXTS = ['', '.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.d.ts', '/index.js', '/index.jsx'];
const posix = (p) => path.posix.normalize(p).replace(/^\.\//, '');

function makeResolver(fileSet, aliases) {
  const tryFile = (cand) => {
    cand = posix(cand);
    const swapped = /\.(js|jsx|mjs|cjs)$/.test(cand) ? [cand.replace(/\.(js|jsx|mjs|cjs)$/, '.ts'), cand.replace(/\.(js|jsx|mjs|cjs)$/, '.tsx')] : [];
    for (const c of [cand, ...swapped]) for (const e of EXTS) if (fileSet.has(c + e)) return c + e;
    return null;
  };
  const patterns = Object.entries(aliases.paths ?? {}).map(([key, targets]) => {
    const star = key.indexOf('*');
    return { prefix: star < 0 ? key : key.slice(0, star), suffix: star < 0 ? '' : key.slice(star + 1), exact: star < 0, targets };
  });
  return (from, spec) => {
    if (spec.startsWith('.')) return { file: tryFile(path.posix.join(path.posix.dirname(from), spec)) };
    for (const pt of patterns) {
      if (pt.exact ? spec !== pt.prefix : !(spec.startsWith(pt.prefix) && spec.endsWith(pt.suffix) && spec.length >= pt.prefix.length + pt.suffix.length)) continue;
      const mid = pt.exact ? '' : spec.slice(pt.prefix.length, spec.length - pt.suffix.length);
      for (const t of pt.targets) {
        const f = tryFile(path.posix.join(aliases.baseDir || '.', t.replace('*', mid)));
        if (f) return { file: f };
      }
    }
    if (aliases.baseDir !== null) {
      const f = tryFile(path.posix.join(aliases.baseDir || '.', spec));
      if (f) return { file: f };
    }
    if (spec.startsWith('node:')) return { pkg: spec };
    return { pkg: spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0] };
  };
}

export function buildGraph(parsed, aliases) {
  const fileSet = new Set(parsed.map((f) => f.path));
  const resolve = makeResolver(fileSet, aliases);
  const byPath = new Map(parsed.map((f) => [f.path, { ...f, internal: [], packages: [], importedBy: [] }]));
  for (const f of byPath.values()) {
    const internal = new Set();
    const packages = new Set();
    for (const imp of f.imports) {
      const r = resolve(f.path, imp.spec);
      if (r.file && r.file !== f.path) internal.add(r.file);
      else if (r.pkg) packages.add(r.pkg);
    }
    f.internal = [...internal].sort();
    f.packages = [...packages].sort();
  }
  for (const f of byPath.values()) for (const t of f.internal) byPath.get(t)?.importedBy.push(f.path);
  return byPath;
}

// ---------- Next.js ----------
const SPECIAL = new Set(['page', 'layout', 'route', 'loading', 'error', 'not-found', 'template', 'default', 'global-error']);
const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export function detectRoutes(graph) {
  const routes = [];
  const extra = { middleware: null, clientFiles: 0, serverActionFiles: [] };
  for (const f of graph.values()) {
    if (f.directive === 'use client') extra.clientFiles++;
    if (f.directive === 'use server') extra.serverActionFiles.push(f.path);
    if (/^(src\/)?middleware\.(ts|js)$/.test(f.path)) extra.middleware = f.path;
    const app = /^(?:src\/)?app\/(.*)$/.exec(f.path);
    if (app) {
      const parts = app[1].split('/');
      const base = parts.pop().replace(/\.(tsx|ts|jsx|js)$/, '');
      if (!SPECIAL.has(base)) continue;
      const segs = parts.filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@'));
      routes.push({ route: '/' + segs.join('/'), type: base, file: f.path, methods: base === 'route' ? f.exports.map((e) => e.name).filter((n) => HTTP.has(n)) : undefined, client: f.directive === 'use client' });
      continue;
    }
    const pg = /^(?:src\/)?pages\/(.*)\.(tsx|ts|jsx|js)$/.exec(f.path);
    if (pg) {
      let r = pg[1].replace(/\/index$/, '').replace(/^index$/, '');
      const isApi = r.startsWith('api/') || r === 'api';
      if (/^_(app|document|error)$/.test(r)) { routes.push({ route: '/' + r, type: 'special', file: f.path }); continue; }
      routes.push({ route: '/' + r, type: isApi ? 'api' : 'page', file: f.path });
    }
  }
  return { routes, extra };
}

// ---------- database e package.json ----------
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
  for (const f of graph.values()) if (f.tables.length) db.drizzle.push({ file: f.path, tables: f.tables });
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
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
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
