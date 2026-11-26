import fs from 'node:fs';
import path from 'node:path';
import { renderFile } from './render.mjs';
import { estimateTokens } from '../util/tokens.mjs';

const STOP = new Set('the and for with from that this into when not add use fix update make new now are was has have its all can via per out one set get got more less only also than then them they their onto over under about after before'.split(' '));

// Spezza identificatori e parole: camelCase, snake_case, kebab-case.
function terms(text) {
  const out = [];
  for (const w of text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 3 && !STOP.has(w)) out.push(w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
  }
  return out;
}

// Ricerca nel contenuto (stile BM25) con bonus per percorso e nomi esportati, poi espansione sul grafo degli import.
export function showSlice(root, query, { budget = 3000 } = {}) {
  const gfile = path.join(root, '.relay', 'codemap', 'graph.json');
  if (!fs.existsSync(gfile)) throw new Error('Mappa assente: esegui prima `relay map`.');
  const g = JSON.parse(fs.readFileSync(gfile, 'utf8'));
  const q = [...new Set(terms(query.join(' ')))];
  const entries = Object.entries(g.files).map(([p, f]) => ({ path: p, ...f }));

  // statistiche sul contenuto
  const docs = entries.map((f) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, f.path), 'utf8'); } catch { /* file mancante */ }
    const tf = new Map();
    let len = 0;
    for (const t of terms(text)) { tf.set(t, (tf.get(t) ?? 0) + 1); len++; }
    return { f, tf, len };
  });
  const N = docs.length;
  const avg = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, N);
  const idf = new Map(q.map((t) => {
    const df = docs.filter((d) => d.tf.has(t)).length;
    return [t, Math.log(1 + (N - df + 0.5) / (df + 0.5))];
  }));

  const scored = docs.map((d) => {
    let s = 0;
    const lp = d.f.path.toLowerCase();
    const pathTerms = new Set(terms(d.f.path));
    const expTerms = new Set(d.f.exports.flatMap((e) => terms(e.name)));
    for (const t of q) {
      const tf = d.tf.get(t) ?? 0;
      const w = idf.get(t);
      if (tf) s += w * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (d.len / avg))));
      if (pathTerms.has(t) || lp.includes(t)) s += 3 * w;
      if (expTerms.has(t)) s += 2 * w;
    }
    return { f: d.f, score: s };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);

  const L = [`# Scheda: ${query.join(' ')}`, ''];
  if (!scored.length) return { text: `${L.join('\n')}Nessun file corrisponde. Prova un'altra parola chiave o un percorso.\n`, tokens: 0, matched: 0 };
  const limit = budget * 4;
  let size = L.join('\n').length;
  const add = (line) => { if (size + line.length + 1 > limit) return false; L.push(line); size += line.length + 1; return true; };

  // livello 1: i migliori file con dettaglio
  const top = scored.slice(0, 4);
  add('## File pertinenti'); add('');
  let shownDetail = 0;
  for (const { f } of top) { if (!add(renderFile(f)) ) break; add(''); shownDetail++; }

  // livello 2: altri file per punteggio, una riga ciascuno
  const shown = new Set(top.slice(0, shownDetail).map((x) => x.f.path));
  add('## Altri file correlati per contenuto'); add('');
  let tier2 = 0;
  for (const { f } of scored.slice(top.length, top.length + 40)) {
    if (!add(`- ${f.path}: ${f.exports.filter((e) => e.name !== '*').slice(0, 4).map((e) => e.name).join(', ')}`)) break;
    shown.add(f.path); tier2++;
  }

  // livello 3: vicini nel grafo degli import dei file migliori
  const seeds = scored.slice(0, 6).map((x) => x.f.path);
  const nb = new Map();
  for (const sp of seeds) for (const n of [...g.files[sp].internal, ...g.files[sp].importedBy]) if (!shown.has(n) && g.files[n]) nb.set(n, (nb.get(n) ?? 0) + 1);
  add(''); add('## Vicini nel grafo degli import'); add('');
  let tier3 = 0;
  for (const [p] of [...nb].sort((a, b) => b[1] - a[1] || g.files[b[0]].importedBy.length - g.files[a[0]].importedBy.length)) {
    if (!add(`- ${p}: ${g.files[p].exports.filter((e) => e.name !== '*').slice(0, 3).map((e) => e.name).join(', ')}`)) break;
    tier3++;
  }
  const text = L.join('\n') + '\n';
  return { text, tokens: estimateTokens(text), matched: scored.length, shown: shownDetail + tier2, neighbors: tier3 };
}
