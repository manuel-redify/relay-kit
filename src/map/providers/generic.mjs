import fs from 'node:fs';
import path from 'node:path';
import { scan, isSource } from '../scan.mjs';
import { detectDb, readPackage } from '../structure.mjs';

export const id = 'generic';

// Il provider generico dà sempre 0.1: elenca i file di testo di qualunque estensione.
export function detect(root) {
  return { score: 0.1, reason: 'elenco di file di testo di qualunque estensione' };
}

// Simboli con espressioni regolari per le famiglie di linguaggi richieste.
const PATTERNS = [
  [/(?:^|\s)def\s+(?:self\.)?([A-Za-z_]\w*)/, 'function'],
  [/(?:^|\s)class\s+([A-Za-z_]\w*)/, 'class'],
  [/(?:^|\s)interface\s+([A-Za-z_]\w*)/, 'interface'],
  [/(?:^|\s)fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/, 'function'],
  [/(?:^|\s)func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, 'function'],
  [/(?:^|\s)fn\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/, 'function'],
  [/(?:^|\s)function\s+([A-Za-z_]\w*)/, 'function'],
  [/(?:^|\s)type\s+([A-Za-z_]\w*)/, 'type'],
  [/(?:^|\s)struct\s+([A-Za-z_]\w*)/, 'struct'],
  [/(?:^|\s)enum\s+([A-Za-z_]\w*)/, 'enum'],
  [/(?:^|\s)trait\s+([A-Za-z_]\w*)/, 'trait'],
];

const oneLine = (t, n = 120) => String(t).replace(/\s+/g, ' ').trim().slice(0, n);

export function extractSymbols(text) {
  const out = [];
  for (const line of text.split('\n')) {
    for (const [re, kind] of PATTERNS) {
      const m = re.exec(line);
      if (!m) continue;
      out.push({ name: m[1], kind, sig: oneLine(line) });
      break;
    }
  }
  return out;
}

export function build(root, options = {}) {
  const files = scan(root, isSource);
  const graph = {};
  const kept = [];
  const errors = [];
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(path.join(root, f.path), 'utf8'); }
    catch (error) { errors.push(`${f.path}: ${error.message}`); continue; }
    if (text.includes(String.fromCharCode(0))) continue;
    kept.push({ ...f, text });
    graph[f.path] = {
      path: f.path,
      lines: text.split('\n').length,
      directive: null,
      exports: f.code ? extractSymbols(text) : [],
      internal: [],
      packages: [],
      importedBy: [],
      tables: [],
    };
  }
  const db = detectDb(root, kept, graph);
  const pkg = readPackage(root);
  const codeFiles = kept.filter((f) => f.code);
  const codeSize = codeFiles.reduce((s, f) => s + f.size, 0);
  const stats = {
    codeFiles: codeFiles.length,
    codeLines: codeFiles.reduce((s, f) => s + (graph[f.path]?.lines ?? 0), 0),
    sourceTokens: Math.ceil(codeSize / 4),
    parseErrors: errors.length,
  };
  return {
    root,
    date: new Date().toISOString().slice(0, 10),
    provider: id,
    files: kept,
    graph,
    routes: [],
    extra: { middleware: null, clientFiles: 0, serverActionFiles: [] },
    db,
    pkg,
    stats,
  };
}
