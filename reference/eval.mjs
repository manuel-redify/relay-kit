#!/usr/bin/env node
// Valutazione automatica di strumenti di mappa del codice con la storia git del progetto.
// Per ogni commit recente: la richiesta e' il messaggio del commit, la verita' sono i file di codice modificati.
// Metrica: quanti di quei file compaiono nella risposta dello strumento, entro un budget di token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const repo = path.resolve(opt('--repo', '.'));
const N = Number(opt('--commits', 30));
const budgets = opt('--budgets', '1000,3000').split(',').map(Number);
const tools = opt('--tools', 'relay,graphify,grep').split(',');
const relayBin = path.resolve(opt('--relay', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'relay', 'bin', 'relay.mjs')));
const graphifyBin = opt('--graphify', 'graphify');
const outDir = path.resolve(opt('--out', path.join('eval-out', `${path.basename(repo)}-${Date.now()}`)));
fs.mkdirSync(outDir, { recursive: true });

const sh = (cmd, args, o = {}) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: o.cwd ?? repo, encoding: 'utf8', timeout: o.timeout ?? 120000, maxBuffer: 256 * 1024 * 1024 });
  return { out: r.stdout ?? '', err: r.stderr ?? '', status: r.status, ms: Date.now() - t0 };
};
const tokens = (t) => Math.ceil(t.length / 4);
const CODE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|prisma|sql)$/i;
const SKIP_SUBJECT = /^(bump|chore|merge|release|update (deps|dependencies)|format|lint|typo|revert|wip|fix typo|docs?:?\s|ci:?\s|build\(deps)/i;
const STOP = new Set('the and for with from that this into when not add use fix update make new now are was has have its all can via per out one set get got more less only also than then them they their into onto over under about after before'.split(' '));

// ---------- selezione dei commit ----------
const files = new Set(sh('git', ['ls-files']).out.split('\n').filter(Boolean));
const log = sh('git', ['log', '--no-merges', '-n', '400', '--pretty=%H%x09%s']).out.split('\n').filter(Boolean);
const cases = [];
for (const line of log) {
  const [sha, ...rest] = line.split('\t');
  const subject = rest.join('\t').trim();
  if (subject.length < 15 || SKIP_SUBJECT.test(subject)) continue;
  const changed = sh('git', ['show', '--name-only', '--diff-filter=AM', '--pretty=format:', sha]).out.split('\n').filter(Boolean);
  const gt = changed.filter((f) => CODE.test(f) && files.has(f) && !/lock|\.min\./.test(f));
  if (gt.length < 1 || gt.length > 6) continue;
  cases.push({ sha, subject, gt });
  if (cases.length >= N) break;
}
console.log(`Commit selezionati: ${cases.length} su ${log.length} esaminati`);
if (!cases.length) { console.error('Nessun commit utilizzabile (storia troppo corta?).'); process.exit(1); }

const keywords = (s) => [...new Set(s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length >= 3 && !STOP.has(w)))];

// ---------- adattatori ----------
const adapters = {};
const buildMs = {};

adapters.relay = {
  prepare() {
    const r = sh(process.execPath, [relayBin, 'map', '--root', repo]);
    buildMs.relay = r.ms;
  },
  query(c, budget) {
    const kw = keywords(c.subject);
    if (!kw.length) return '';
    return sh(process.execPath, [relayBin, 'map', 'show', ...kw, '--root', repo, '--budget', String(budget)]).out;
  },
};

adapters.graphify = {
  prepare() {
    fs.writeFileSync(path.join(repo, '.graphifyignore'), '.relay\ngraphify-out\n');
    const r = sh(graphifyBin, ['update', '.'], { timeout: 600000 });
    buildMs.graphify = r.ms;
    if (r.status !== 0) console.error(`graphify update: codice ${r.status}\n${r.err.slice(-300)}`);
  },
  query(c, budget) {
    return sh(graphifyBin, ['query', c.subject, '--budget', String(budget)]).out;
  },
};

adapters.grep = {
  prepare() {
    const t0 = Date.now();
    this.docs = [...files].filter((f) => CODE.test(f)).map((f) => ({ f, text: fs.readFileSync(path.join(repo, f), 'utf8').split('\n') }));
    buildMs.grep = Date.now() - t0;
  },
  query(c, budget) {
    const kw = keywords(c.subject);
    const scored = this.docs.map((d) => {
      let s = 0;
      const lines = [];
      for (const k of kw) {
        if (d.f.toLowerCase().includes(k)) s += 3;
        for (const l of d.text) if (l.toLowerCase().includes(k)) { s += 1; if (lines.length < 2) lines.push(l.trim().slice(0, 100)); }
      }
      return { d, s: s > 0 ? s : 0, lines };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    let out = '';
    for (const x of scored) {
      const block = `${x.d.f}\n${x.lines.map((l) => `  ${l}`).join('\n')}\n`;
      if (tokens(out + block) > budget) break;
      out += block;
    }
    return out;
  },
};

// ---------- esecuzione ----------
const results = [];
for (const name of tools) {
  const a = adapters[name];
  if (!a) { console.error(`Strumento sconosciuto: ${name}`); continue; }
  process.stdout.write(`${name}: preparazione ... `);
  a.prepare();
  console.log(`${(buildMs[name] / 1000).toFixed(1)} s`);
  for (const budget of budgets) {
    const rows = [];
    for (const c of cases) {
      const t0 = Date.now();
      const text = a.query(c, budget);
      const ms = Date.now() - t0;
      const found = c.gt.filter((f) => text.includes(f));
      const listed = [...files].filter((f) => CODE.test(f) && text.includes(f)).length;
      rows.push({ sha: c.sha.slice(0, 8), subject: c.subject, gt: c.gt.length, found: found.length, listed, tokens: tokens(text), ms });
    }
    results.push({ tool: name, budget, rows });
  }
}

// ---------- report ----------
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const pct = (x) => `${(100 * x).toFixed(0)}%`;
const L = [`# Valutazione strumenti di mappa del codice`, '', `Repository: ${path.basename(repo)}. Commit valutati: ${cases.length}. Data: ${new Date().toISOString().slice(0, 10)}.`, ''];
for (const budget of budgets) {
  L.push(`## Budget ${budget} token per richiesta`, '', '| Strumento | Preparazione (s) | Recall file | Commit con almeno 1 file | File elencati (media) | Precisione | Token (media) | Tempo per richiesta (ms) |', '|---|---|---|---|---|---|---|---|');
  for (const r of results.filter((x) => x.budget === budget)) {
    const recall = mean(r.rows.map((x) => x.found / x.gt));
    const hit = mean(r.rows.map((x) => (x.found > 0 ? 1 : 0)));
    const prec = mean(r.rows.map((x) => (x.listed ? x.found / x.listed : 0)));
    L.push(`| ${r.tool} | ${(buildMs[r.tool] / 1000).toFixed(1)} | ${pct(recall)} | ${pct(hit)} | ${mean(r.rows.map((x) => x.listed)).toFixed(1)} | ${pct(prec)} | ${Math.round(mean(r.rows.map((x) => x.tokens)))} | ${Math.round(mean(r.rows.map((x) => x.ms)))} |`);
  }
  L.push('');
}
L.push('## Come leggere', '',
  '- Recall file: quota dei file davvero modificati dal commit che compaiono nella risposta dello strumento.',
  '- Precisione: quota dei file elencati che erano davvero da modificare (alta = meno rumore nel contesto del planner).',
  '- `grep` è il riferimento semplice: ricerca per parole chiave senza grafo. Uno strumento che non lo supera non aggiunge valore.',
  '- Limiti: la mappa è costruita sullo stato attuale del repository mentre i commit sono passati; la richiesta è il messaggio del commit, più breve di una vera descrizione di feature; non misura la capacità del planner di scegliere i file leggendo la mappa.', '');
fs.writeFileSync(path.join(outDir, 'report.md'), L.join('\n'));
fs.writeFileSync(path.join(outDir, 'details.json'), JSON.stringify({ cases, results, buildMs }, null, 2));
console.log(L.join('\n'));
console.log(`\nReport: ${path.join(outDir, 'report.md')}`);
