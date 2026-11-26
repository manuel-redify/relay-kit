import fs from 'node:fs';
import path from 'node:path';
import { scanProject } from './scan.mjs';
import { loadTypeScript, parseFile, loadAliases } from './ts-adapter.mjs';
import { buildGraph, detectRoutes, detectDb, readPackage } from './graph.mjs';
import { renderIndex, renderModuleCard, moduleKey } from './render.mjs';
import { estimateTokens } from '../util/tokens.mjs';

export function buildMap(root, { budget = 8000 } = {}) {
  const t0 = Date.now();
  const files = scanProject(root);
  const { ts, source } = loadTypeScript(root);
  const parsed = [];
  const errors = [];
  for (const f of files.filter((x) => x.code)) {
    try { parsed.push(parseFile(ts, root, f)); } catch (e) { errors.push(`${f.path}: ${e.message}`); }
  }
  const aliases = loadAliases(ts, root);
  const graph = buildGraph(parsed, aliases);
  const { routes, extra } = detectRoutes(graph);
  const db = detectDb(root, files, graph);
  const pkg = readPackage(root);
  const codeSize = files.filter((x) => x.code).reduce((s, x) => s + x.size, 0);
  const stats = { codeFiles: parsed.length, codeLines: parsed.reduce((s, f) => s + f.lines, 0), sourceTokens: Math.ceil(codeSize / 4), parseErrors: errors.length, tsSource: source };
  const model = { root, files, graph, routes, extra, db, pkg, stats, date: new Date().toISOString().slice(0, 10) };

  const outDir = path.join(root, '.relay', 'codemap');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'modules'), { recursive: true });
  const index = renderIndex(model, budget);
  fs.writeFileSync(path.join(outDir, 'index.md'), index.text);

  const mods = new Map();
  for (const f of graph.values()) mods.set(moduleKey(f.path), [...(mods.get(moduleKey(f.path)) ?? []), f]);
  let cardTokens = 0;
  for (const [key, list] of mods) {
    const card = renderModuleCard(key, list.sort((a, b) => a.path.localeCompare(b.path)));
    cardTokens += estimateTokens(card);
    fs.writeFileSync(path.join(outDir, 'modules', `${key.replace(/[\\/()]/g, '_')}.md`), card);
  }
  const graphJson = {
    generated: model.date,
    files: Object.fromEntries([...graph].map(([p, f]) => [p, { lines: f.lines, directive: f.directive, exports: f.exports, internal: f.internal, packages: f.packages, importedBy: f.importedBy }])),
    routes, db, pkg,
  };
  fs.writeFileSync(path.join(outDir, 'graph.json'), JSON.stringify(graphJson));
  return { outDir, index, cardTokens, stats: { ...stats, ms: Date.now() - t0, modules: mods.size }, errors };
}
