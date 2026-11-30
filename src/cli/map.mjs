import fs from 'node:fs/promises';
import path from 'node:path';
import { selectProvider } from '../map/contract.mjs';
import { index, moduleCards } from '../map/render.mjs';
import { slice } from '../map/search.mjs';
import { impact } from '../map/impact.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { relayDir } from '../core/paths.mjs';
import * as M from './messages.mjs';

const usageError = (message) => Object.assign(new Error(message), { code: 'USAGE' });

function intOption(value, fallback, name) {
  if (value === undefined) return fallback;
  if (value === true) throw usageError(M.mapMissingValue(name));
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw usageError(M.mapBadNumber(name, String(value)));
  return Number(value);
}

function stringOption(value, fallback, name) {
  if (value === undefined) return fallback;
  if (value === true) throw usageError(M.mapMissingValue(name));
  return String(value);
}

function print(value, json) {
  console.log(json ? JSON.stringify(value, null, 2) : value);
}

const normalize = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');

async function runMap(root, config, opts) {
  const budget = intOption(opts.budget, config.codemap?.tokenBudget ?? 8000, '--budget');
  const requested = stringOption(opts.provider, config.codemap?.provider ?? 'auto', '--provider');
  const source = stringOption(opts.source, root, '--source');
  const sourceRoot = path.resolve(root, source);
  const selection = selectProvider(sourceRoot, requested);
  const model = selection.provider.build(sourceRoot, {});
  const rendered = index(model, { budget });

  const outDir = path.join(relayDir(root), 'codemap');
  await fs.mkdir(path.join(outDir, 'modules'), { recursive: true });
  await writeAtomic(path.join(outDir, 'index.md'), rendered.text);
  const cards = moduleCards(model);
  const wanted = new Set();
  for (const [key, text] of cards) {
    const name = `${key.replace(/[\\/()]/g, '_')}.md`;
    wanted.add(name);
    await writeAtomic(path.join(outDir, 'modules', name), text);
  }
  const existing = await fs.readdir(path.join(outDir, 'modules')).catch(() => []);
  for (const name of existing) if (name.endsWith('.md') && !wanted.has(name)) await fs.rm(path.join(outDir, 'modules', name), { force: true });
  await writeAtomic(path.join(outDir, 'graph.json'), JSON.stringify({
    generated: model.date,
    files: model.graph,
    routes: model.routes,
    db: model.db,
    pkg: model.pkg,
  }));

  const summary = {
    provider: model.provider,
    source: normalize(path.relative(root, sourceRoot) || '.'),
    outDir: normalize(path.relative(root, outDir)),
    budget,
    level: rendered.level,
    tokens: rendered.tokens,
    overBudget: rendered.overBudget,
    modules: cards.size,
    stats: model.stats,
  };
  if (opts.silent) return summary;
  if (opts.json) print(summary, true);
  else {
    print(M.mapWritten({ ...summary, outDir: summary.outDir, codeFiles: model.stats.codeFiles, codeLines: model.stats.codeLines, tokens: rendered.tokens, level: rendered.level }), false);
    if (rendered.overBudget) console.error(M.mapOverBudget(rendered.tokens, budget));
  }
}

async function runShow(root, config, words, opts) {
  if (!words.length) throw usageError(M.mapMissingQuery);
  const budget = intOption(opts.budget, 3000, '--budget');
  const requested = stringOption(opts.provider, config.codemap?.provider ?? 'auto', '--provider');
  const selection = selectProvider(root, requested);
  const model = selection.provider.build(root, {});
  const card = slice(model, words, { budget });
  if (opts.json) print({ query: words.join(' '), provider: model.provider, ...card }, true);
  else print(card.text, false);
}

async function runImpact(root, words, opts) {
  if (!words.length) throw usageError(M.mapMissingTarget);
  const depth = intOption(opts.depth, 2, '--depth');
  const file = path.join(relayDir(root), 'codemap', 'graph.json');
  let data;
  try { data = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { throw new Error(M.mapMissing); }
  const graph = data.files ?? {};
  const targets = words.map(normalize);
  for (const target of targets) if (!graph[target]) console.error(M.mapUnknownFile(target));
  const rows = impact({ graph }, targets, { depth });
  if (opts.json) print({ depth, targets: targets.filter((t) => graph[t]), results: rows }, true);
  else {
    if (!rows.length) print(M.mapNoImpact(depth), false);
    for (const row of rows) print(`- ${row.path} (distanza ${row.distance})`, false);
  }
}

// Comandi della sezione 10.9: map, map show e map impact.
export async function mapCommand(root, config, sub, words = [], opts = {}) {
  if (opts.help) { console.log(M.mapUsage); return; }
  if (sub === undefined) return runMap(root, config, opts);
  if (sub === 'show') return runShow(root, config, words, opts);
  if (sub === 'impact') return runImpact(root, words, opts);
  throw usageError(M.mapUsage);
}
