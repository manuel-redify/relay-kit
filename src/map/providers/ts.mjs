import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { scan, CODE_EXT, isSource } from '../scan.mjs';
import { detectDb, readPackage } from '../structure.mjs';

export const id = 'ts';

// Il provider TypeScript dà 0.9 se il progetto ha tsconfig.json o package.json
// e almeno la metà dei file di codice è TypeScript o JavaScript.
export function detect(root) {
  const marker = ['tsconfig.json', 'package.json'].find((f) => fs.existsSync(path.join(root, f)));
  if (!marker) return { score: 0, reason: 'mancano tsconfig.json e package.json' };
  const files = scan(root, isSource);
  const sources = files.filter((f) => f.code);
  const tsLike = files.filter((f) => f.code && CODE_EXT.has(f.ext));
  const ratio = sources.length ? tsLike.length / sources.length : 0;
  if (ratio < 0.5) return { score: 0, reason: `solo ${Math.round(ratio * 100)}% dei file di codice è TypeScript o JavaScript` };
  return { score: 0.9, reason: `${marker} presente, ${Math.round(ratio * 100)}% dei file di codice è TypeScript o JavaScript` };
}

// Usa il TypeScript del progetto analizzato se presente, altrimenti quello di relay.
export function loadTypeScript(root) {
  try {
    return { ts: createRequire(path.join(root, 'noop.js'))('typescript'), source: 'progetto' };
  } catch { /* nessun typescript nel progetto */ }
  return { ts: createRequire(import.meta.url)('typescript'), source: 'relay' };
}

const oneLine = (t, n = 110) => String(t).replace(/\s+/g, ' ').trim().slice(0, n);

function jsdocFirstLine(n) {
  const jd = n.jsDoc;
  if (!jd?.length) return '';
  const c = jd[jd.length - 1].comment;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text ?? '').join('') : '';
  return oneLine(text.split('\n')[0], 80);
}

export function parseFile(ts, root, file) {
  const abs = path.join(root, file.path);
  const text = fs.readFileSync(abs, 'utf8');
  const kind = file.ext === '.tsx' ? ts.ScriptKind.TSX : file.ext === '.jsx' ? ts.ScriptKind.JSX : file.ext === '.ts' || file.ext === '.mts' || file.ext === '.cts' ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file.path, text, ts.ScriptTarget.Latest, false, kind);
  const out = { path: file.path, lines: text.split('\n').length, directive: null, imports: [], exports: [], tables: [], text };
  const hasExport = (n) => n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const isDefault = (n) => n.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
  const paramText = (p) => {
    let nm;
    if (ts.isObjectBindingPattern(p.name)) {
      const els = p.name.elements.map((e) => (e.dotDotDotToken ? '...' : '') + e.name.getText(sf));
      nm = `{ ${els.slice(0, 4).join(', ')}${els.length > 4 ? ', ...' : ''} }`;
    } else if (ts.isArrayBindingPattern(p.name)) nm = '[...]';
    else nm = p.name.getText(sf);
    return `${nm}${p.questionToken ? '?' : ''}${p.type ? `: ${oneLine(p.type.getText(sf), 36)}` : ''}`;
  };
  const fnSig = (name, fn) => {
    const params = fn.parameters.map(paramText).join(', ');
    const ret = fn.type ? `: ${oneLine(fn.type.getText(sf), 40)}` : '';
    return oneLine(`${name}(${params})${ret}`, 120);
  };
  const isComponent = (name) => (file.ext === '.tsx' || file.ext === '.jsx' ? /^[A-Z]/.test(name) : false);

  // direttive "use client" / "use server"
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) {
      const v = st.expression.text;
      if (v === 'use client' || v === 'use server') out.directive = v;
    } else break;
  }

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      out.imports.push({ spec: st.moduleSpecifier.text, typeOnly: !!st.importClause?.isTypeOnly });
      continue;
    }
    if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        out.imports.push({ spec: st.moduleSpecifier.text, typeOnly: !!st.isTypeOnly });
        if (!st.exportClause) out.exports.push({ name: '*', kind: 'reexport', sig: `* from ${st.moduleSpecifier.text}` });
        else if (ts.isNamedExports(st.exportClause)) for (const el of st.exportClause.elements) out.exports.push({ name: el.name.text, kind: 'reexport', sig: `from ${st.moduleSpecifier.text}` });
      } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) out.exports.push({ name: el.name.text, kind: 'local', sig: '' });
      }
      continue;
    }
    if (ts.isExportAssignment(st)) {
      out.exports.push({ name: 'default', kind: 'default', sig: oneLine(st.expression.getText(sf), 60), doc: jsdocFirstLine(st), isDefault: true });
      continue;
    }
    if (!hasExport(st)) continue;
    const def = isDefault(st);
    if (ts.isFunctionDeclaration(st)) {
      const name = st.name?.text ?? 'default';
      out.exports.push({ name, kind: isComponent(name) ? 'component' : 'function', sig: fnSig(name, st), doc: jsdocFirstLine(st), isDefault: def });
    } else if (ts.isClassDeclaration(st)) {
      const name = st.name?.text ?? 'default';
      const methods = st.members.filter((m) => ts.isMethodDeclaration(m) && m.name).map((m) => m.name.getText(sf)).slice(0, 6);
      out.exports.push({ name, kind: 'class', sig: methods.length ? `{ ${methods.join(', ')} }` : '', doc: jsdocFirstLine(st), isDefault: def });
    } else if (ts.isInterfaceDeclaration(st)) {
      const props = st.members.map((m) => m.name?.getText(sf)).filter(Boolean).slice(0, 8);
      out.exports.push({ name: st.name.text, kind: 'interface', sig: props.length ? `{ ${props.join(', ')} }` : '', doc: jsdocFirstLine(st), isDefault: def });
    } else if (ts.isTypeAliasDeclaration(st)) {
      out.exports.push({ name: st.name.text, kind: 'type', sig: oneLine(st.type.getText(sf), 100), doc: jsdocFirstLine(st) });
    } else if (ts.isEnumDeclaration(st)) {
      out.exports.push({ name: st.name.text, kind: 'enum', sig: `{ ${st.members.map((m) => m.name.getText(sf)).slice(0, 6).join(', ')} }`, doc: jsdocFirstLine(st) });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const name = d.name.text;
        const init = d.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          out.exports.push({ name, kind: isComponent(name) ? 'component' : 'function', sig: fnSig(name, init), doc: jsdocFirstLine(st) });
        } else if (init && ts.isCallExpression(init)) {
          out.exports.push({ name, kind: 'const', sig: oneLine(`= ${init.expression.getText(sf)}(...)`, 80), doc: jsdocFirstLine(st) });
        } else {
          out.exports.push({ name, kind: 'const', sig: d.type ? `: ${oneLine(d.type.getText(sf), 60)}` : '', doc: jsdocFirstLine(st) });
        }
      }
    }
  }

  // import dinamici e require con stringa letterale, ovunque nel file
  const visit = (n) => {
    if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0])) {
      const callee = n.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        out.imports.push({ spec: n.arguments[0].text, typeOnly: false, dynamic: true });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  // tabelle drizzle
  for (const m of text.matchAll(/\b(pgTable|sqliteTable|mysqlTable)\(\s*['"]([\w]+)['"]/g)) out.tables.push(m[2]);
  return out;
}

// Legge alias e baseUrl da tsconfig.json (con extends) usando il compilatore.
export function loadAliases(ts, root) {
  const file = path.join(root, 'tsconfig.json');
  if (!fs.existsSync(file)) return { paths: null, baseDir: '' };
  try {
    const cfg = ts.readConfigFile(file, ts.sys.readFile);
    if (cfg.error) return { paths: null, baseDir: '' };
    const o = ts.parseJsonConfigFileContent(cfg.config, ts.sys, root).options;
    const base = o.baseUrl ?? root;
    return { paths: o.paths ?? null, baseDir: path.relative(root, base).split(path.sep).join('/') };
  } catch {
    return { paths: null, baseDir: '' };
  }
}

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
    const f = tryFile(path.posix.join(aliases.baseDir || '.', spec));
    if (f) return { file: f };
    if (spec.startsWith('node:')) return { pkg: spec };
    return { pkg: spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0] };
  };
}

export function buildGraph(parsed, aliases) {
  const fileSet = new Set(parsed.map((f) => f.path));
  const resolve = makeResolver(fileSet, aliases);
  const byPath = Object.fromEntries(parsed.map((f) => [f.path, { ...f, internal: [], packages: [], importedBy: [] }]));
  for (const f of Object.values(byPath)) {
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
  for (const f of Object.values(byPath)) for (const t of f.internal) byPath[t]?.importedBy.push(f.path);
  return byPath;
}

// ---------- Next.js ----------
const SPECIAL = new Set(['page', 'layout', 'route', 'loading', 'error', 'not-found', 'template', 'default', 'global-error']);
const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export function detectRoutes(graph) {
  const routes = [];
  const extra = { middleware: null, clientFiles: 0, serverActionFiles: [] };
  for (const f of Object.values(graph)) {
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

const GRAPH_FIELDS = ['path', 'lines', 'directive', 'exports', 'internal', 'packages', 'importedBy'];

export function build(root, options = {}) {
  const files = scan(root);
  const { ts } = loadTypeScript(root);
  const parsed = [];
  const errors = [];
  for (const f of files.filter((x) => x.code)) {
    try { parsed.push(parseFile(ts, root, f)); } catch (error) { errors.push(`${f.path}: ${error.message}`); }
  }
  const aliases = loadAliases(ts, root);
  const graph = buildGraph(parsed, aliases);
  const { routes, extra } = detectRoutes(graph);
  const db = detectDb(root, files, graph);
  const pkg = readPackage(root);
  const texts = new Map(parsed.map((f) => [f.path, f.text]));
  const entries = files.map((f) => (f.code ? { ...f, text: texts.get(f.path) ?? '' } : f));
  const codeSize = files.filter((x) => x.code).reduce((s, x) => s + x.size, 0);
  const stats = {
    codeFiles: parsed.length,
    codeLines: parsed.reduce((s, f) => s + f.lines, 0),
    sourceTokens: Math.ceil(codeSize / 4),
    parseErrors: errors.length,
  };
  const model = {
    root,
    date: new Date().toISOString().slice(0, 10),
    provider: id,
    files: entries,
    graph: Object.fromEntries(Object.entries(graph).map(([p, f]) => [p, Object.fromEntries(GRAPH_FIELDS.map((k) => [k, f[k]]))])),
    routes,
    extra,
    db,
    pkg,
    stats,
  };
  return model;
}
