import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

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
  const out = { path: file.path, lines: text.split('\n').length, directive: null, imports: [], exports: [], tables: [] };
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
  const isComponent = (name) => file.ext === '.tsx' || file.ext === '.jsx' ? /^[A-Z]/.test(name) : false;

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
      out.exports.push({ name: st.name.text, kind: 'interface', sig: props.length ? `{ ${props.join(', ')} }` : '', doc: jsdocFirstLine(st) });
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
