import path from 'node:path';
import { estimateTokens } from './tokens.mjs';

const LEVELS = [
  { treeDepth: 3, treeMax: 60, routes: 40, hubs: 15, dirExports: 6, dirs: 14 },
  { treeDepth: 2, treeMax: 40, routes: 25, hubs: 10, dirExports: 4, dirs: 12 },
  { treeDepth: 2, treeMax: 25, routes: 15, hubs: 6, dirExports: 3, dirs: 8 },
  { treeDepth: 1, treeMax: 15, routes: 8, hubs: 4, dirExports: 2, dirs: 6 },
];

// Chiave di modulo: (root), <cartella>/<nome>, src/<cartella> o la prima cartella.
export function moduleKey(p) {
  const parts = p.split('/');
  if (parts.length === 1) return '(root)';
  if (['packages', 'apps', 'libs', 'modules', 'services'].includes(parts[0]) && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  if (parts[0] === 'src' && parts.length > 2) return `src/${parts[1]}`;
  return parts[0];
}

const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const names = (f, n) => f.exports.filter((e) => e.name !== '*').slice(0, n).map((e) => (e.name === 'default' ? `default(${path.basename(f.path).replace(/\.[^.]+$/, '')})` : e.name));

function renderTree(model, lv) {
  const agg = new Map();
  for (const f of model.files) {
    const parts = f.path.split('/');
    parts.pop();
    for (let d = 1; d <= Math.min(lv.treeDepth, parts.length); d++) {
      const key = parts.slice(0, d).join('/');
      const a = agg.get(key) ?? { code: 0, other: 0, lines: 0 };
      if (f.code) { a.code++; a.lines += model.graph[f.path]?.lines ?? 0; } else a.other++;
      agg.set(key, a);
    }
  }
  let rows = [...agg].filter(([, a]) => a.code > 0 || a.other > 2);
  if (rows.length > lv.treeMax) rows = rows.sort((a, b) => b[1].lines + b[1].other - (a[1].lines + a[1].other)).slice(0, lv.treeMax).sort((a, b) => a[0].localeCompare(b[0]));
  return rows.map(([dir, a]) => `${'  '.repeat(dir.split('/').length - 1)}${dir.split('/').pop()}/  ${a.code} codice, ${k(a.lines)} righe${a.other ? `, ${a.other} altri` : ''}`);
}

function renderRoutes(model, lv) {
  const grouped = new Map();
  for (const r of model.routes) {
    const g = grouped.get(r.route) ?? { types: [], methods: [] };
    g.types.push(r.type);
    if (r.methods?.length) g.methods.push(...r.methods);
    grouped.set(r.route, g);
  }
  const rows = [...grouped].sort((a, b) => a[0].localeCompare(b[0]));
  const typeList = (types) => [...new Set(types)].map((t) => { const n = types.filter((x) => x === t).length; return n > 1 ? `${t} x${n}` : t; }).join(', ');
  const shown = rows.slice(0, lv.routes).map(([route, g]) => `- ${route}: ${typeList(g.types)}${g.methods.length ? ` [${g.methods.join(', ')}]` : ''}`);
  if (rows.length > lv.routes) shown.push(`- ... altre ${rows.length - lv.routes} rotte`);
  return shown;
}

function renderDb(model) {
  const { db, pkg } = model;
  const out = [];
  const libs = Object.keys(pkg?.notable ?? {}).filter((n) => ['prisma', '@prisma/client', 'drizzle-orm', 'pg', 'postgres', '@vercel/postgres', 'better-sqlite3', 'kysely'].includes(n));
  if (libs.length) out.push(`- librerie: ${libs.join(', ')}`);
  if (db.prisma) out.push(`- Prisma (${db.prisma.provider ?? 'provider n/d'}) in ${db.prisma.file}: modelli ${db.prisma.models.join(', ') || 'nessuno'}${db.prisma.enums.length ? `; enum ${db.prisma.enums.join(', ')}` : ''}`);
  for (const d of db.drizzle) out.push(`- Drizzle in ${d.file}: tabelle ${d.tables.join(', ')}`);
  for (const s of db.sql) out.push(`- SQL ${s.file}${s.tables.length ? `: tabelle ${s.tables.join(', ')}` : ''}`);
  for (const m of db.migrationDirs) out.push(`- migrazioni in ${m.dir}/ (${m.count} file)`);
  return out;
}

export function renderFile(f) {
  const L = [`#### ${f.path} (${f.lines} righe)${f.directive ? `, ${f.directive}` : ''}`];
  const exps = f.exports.slice(0, 25);
  if (exps.length) L.push(`- esporta: ${exps.map((e) => `${e.kind} ${e.name}${e.sig ? ` ${e.sig}` : ''}${e.doc ? ` (${e.doc})` : ''}`).join('; ')}`);
  if (f.internal.length) L.push(`- importa: ${f.internal.join(', ')}`);
  if (f.packages.length) L.push(`- pacchetti: ${f.packages.join(', ')}`);
  L.push(`- importato da: ${f.importedBy.length}${f.importedBy.length && f.importedBy.length <= 6 ? ` (${f.importedBy.join(', ')})` : ''}`);
  return L.join('\n');
}

export function moduleCard(key, files) {
  return [`# Modulo ${key}`, '', ...files.map(renderFile).flatMap((x) => [x, ''])].join('\n');
}

// Le schede dei moduli, una per chiave di modulo.
export function moduleCards(model) {
  const mods = new Map();
  for (const f of Object.values(model.graph)) {
    const key = moduleKey(f.path);
    mods.set(key, [...(mods.get(key) ?? []), f]);
  }
  return new Map([...mods].map(([key, list]) => [key, moduleCard(key, list.sort((a, b) => a.path.localeCompare(b.path)))]));
}

function composeIndex(model, lv) {
  const { pkg, graph, stats, extra, root, date } = model;
  const L = [];
  L.push(`# Mappa del codice: ${pkg?.name ?? path.basename(root)}`, '');
  L.push(`Generata il ${date}. ${stats.codeFiles} file di codice, ${k(stats.codeLines)} righe. Gestore pacchetti: ${pkg?.packageManager ?? 'n/d'}.${pkg?.workspaces ? ' Monorepo (workspaces): la mappa copre solo la radice.' : ''}`, '');
  if (pkg) {
    L.push('## Progetto', '');
    L.push(`- script: ${Object.keys(pkg.scripts).join(', ') || 'nessuno'}`);
    L.push(`- dipendenze principali: ${Object.entries(pkg.notable).map(([n, v]) => `${n}@${v}`).join(', ') || 'nessuna rilevata'} (totale ${pkg.depCount})`);
    L.push('');
  }
  L.push('## Struttura', '', ...renderTree(model, lv), '');
  if (model.routes.length || extra.middleware) {
    L.push('## Rotte Next', '', ...renderRoutes(model, lv));
    if (extra.middleware) L.push(`- middleware: ${extra.middleware}`);
    L.push(`- file client (use client): ${extra.clientFiles}; file con server actions (use server): ${extra.serverActionFiles.length}`, '');
  }
  const db = renderDb(model);
  if (db.length) L.push('## Database', '', ...db, '');
  const mods = new Map();
  for (const f of Object.values(graph)) {
    const key = moduleKey(f.path);
    const m = mods.get(key) ?? { files: [], lines: 0 };
    m.files.push(f);
    m.lines += f.lines;
    mods.set(key, m);
  }
  L.push('## Moduli', '');
  const modRows = [...mods].sort((a, b) => b[1].lines - a[1].lines).slice(0, lv.dirs);
  for (const [key, m] of modRows) {
    const top = m.files.slice().sort((a, b) => b.importedBy.length - a.importedBy.length).flatMap((f) => names(f, 2)).filter((n, i, a) => a.indexOf(n) === i).slice(0, lv.dirExports);
    L.push(`- ${key}: ${m.files.length} file, ${k(m.lines)} righe${top.length ? `; esporta ${top.join(', ')}` : ''}`);
  }
  L.push('');
  const hubs = Object.values(graph).filter((f) => f.importedBy.length >= 2).sort((a, b) => b.importedBy.length - a.importedBy.length).slice(0, lv.hubs);
  if (hubs.length) {
    L.push('## File più usati', '');
    for (const f of hubs) L.push(`- ${f.path} (importato da ${f.importedBy.length}): ${names(f, 4).join(', ')}`);
    L.push('');
  }
  L.push('## Dettaglio', '', 'Usa `relay map show <parola chiave o percorso>` per la scheda di un argomento. Le schede complete per modulo sono in `.relay/codemap/modules/`.', '');
  return L.join('\n');
}

// L'indice con quattro livelli di compressione, dal più ricco al più povero.
export function index(model, { budget = 8000 } = {}) {
  let text = '';
  let level = 0;
  for (let i = 0; i < LEVELS.length; i++) {
    text = composeIndex(model, LEVELS[i]);
    level = i;
    if (estimateTokens(text) <= budget) break;
  }
  const tokens = estimateTokens(text);
  return { text, level, tokens, overBudget: tokens > budget };
}
