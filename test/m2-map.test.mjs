import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { estimateTokens } from '../src/map/tokens.mjs';
import { index, moduleKey } from '../src/map/render.mjs';
import { slice, terms } from '../src/map/search.mjs';
import { impact } from '../src/map/impact.mjs';
import { selectProvider } from '../src/map/contract.mjs';
import { scan } from '../src/map/scan.mjs';
import * as tsProvider from '../src/map/providers/ts.mjs';
import * as genericProvider from '../src/map/providers/generic.mjs';
import { mapCommand } from '../src/cli/map.mjs';

const exec = promisify(execFile);
const created = [];
const CONFIG = { codemap: { provider: 'auto', tokenBudget: 8000 } };

after(async () => { for (const dir of created) await fs.rm(dir, { recursive: true, force: true }); });

async function temp(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `relay-m2-${name}-`));
  created.push(dir);
  return dir;
}

async function write(root, rel, content) {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

async function capture(fn) {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...args) => out.push(args.join(' '));
  console.error = (...args) => err.push(args.join(' '));
  try { await fn(); } finally { console.log = log; console.error = error; }
  return { out: out.join('\n'), err: err.join('\n') };
}

const pkg = (name) => JSON.stringify({
  name,
  scripts: { dev: 'next dev', build: 'next build', test: 'vitest run' },
  dependencies: { next: '15.0.0', react: '19.0.0', '@prisma/client': '6.0.0', prisma: '6.0.0', 'drizzle-orm': '0.36.0' },
  devDependencies: { typescript: '5.6.0', vitest: '2.0.0' },
}, null, 2);

async function nextFixture() {
  const root = await temp('next');
  await write(root, 'package.json', pkg('shop-demo'));
  await write(root, 'package-lock.json', '{}');
  await write(root, 'tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }, null, 2));
  await write(root, 'README.md', '# shop demo\n');
  await write(root, 'next.config.js', 'module.exports = {};\n');
  await write(root, 'src/app/layout.tsx', 'export default function RootLayout({ children }: { children: unknown }) {\n  return children;\n}\n');
  await write(root, 'src/app/page.tsx', "'use client';\n\nimport { Cart } from '@/lib/cart';\n\n/** Pagina principale. */\nexport default function HomePage() {\n  return null;\n}\n");
  await write(root, 'src/app/about/page.tsx', 'export default function AboutPage() {\n  return null;\n}\n');
  await write(root, 'src/app/(marketing)/promo/page.tsx', 'export default function PromoPage() {\n  return null;\n}\n');
  await write(root, 'src/app/dashboard/@modal/page.tsx', 'export default function ModalPage() {\n  return null;\n}\n');
  await write(root, 'src/app/api/users/route.ts', 'export async function GET() {\n  return Response.json([]);\n}\n\nexport async function POST() {\n  return Response.json({ ok: true });\n}\n');
  await write(root, 'src/app/loading.tsx', 'export default function Loading() {\n  return null;\n}\n');
  await write(root, 'src/middleware.ts', 'export function middleware() {\n  return undefined;\n}\n');
  await write(root, 'src/components/Button.tsx', 'import { formatName } from "@/lib/utils";\n\n/** Bottone del negozio. */\nexport function Button({ label }: { label: string }) {\n  return formatName(label);\n}\n');
  await write(root, 'src/components/Card.tsx', 'export function Card({ title }: { title: string }) {\n  return title;\n}\n');
  await write(root, 'src/components/Input.tsx', 'export function Input() {\n  return null;\n}\n');
  await write(root, 'src/lib/utils.ts', '/** Formatta un nome. */\nexport function formatName(name: string): string {\n  return name.trim().toLowerCase();\n}\nexport function formatPrice(cents: number): string {\n  return (cents / 100).toFixed(2);\n}\nexport const MAX_ITEMS = 20;\nexport interface CartLine { sku: string; qty: number }\nexport type CartId = string;\nexport enum CartState { Empty, Full }\nexport class CartBox {}\n');
  await write(root, 'src/lib/user.ts', "import { formatName } from '@/lib/utils';\n\nexport function loadUser(id: string) {\n  return formatName(id);\n}\n");
  await write(root, 'src/lib/cart.ts', "'use server';\n\nimport { formatPrice } from '@/lib/utils';\n\n/** Carrello della spesa. */\nexport class Cart {\n  total(cents: number) {\n    return formatPrice(cents);\n  }\n}\n");
  await write(root, 'src/lib/db.ts', "import { pgTable } from 'drizzle-orm/pg-core';\n\nexport const accounts = pgTable('accounts', { id: 1 });\n");
  await write(root, 'src/lib/api.ts', "import { helper } from './helper.js';\nexport * from './utils';\nexport function fetchItems() {\n  return helper();\n}\n");
  await write(root, 'src/lib/helper.ts', 'export function helper() {\n  return 1;\n}\n');
  for (const name of ['orders', 'products', 'inventory', 'checkout', 'payment', 'session', 'format', 'validate', 'logger', 'config', 'types', 'storage', 'auth', 'notify', 'queue', 'retry']) {
    await write(root, `src/lib/${name}.ts`, `import { formatName } from '@/lib/utils';\n\nexport function ${name}Item(value: string): string {\n  return formatName(value);\n}\n`);
  }
  for (let i = 1; i <= 10; i++) {
    await write(root, `src/lib/gen${i}.ts`, `import { formatName } from '@/lib/utils';\n\nexport function gen${i}(value: string): string {\n  return formatName(value);\n}\n`);
  }
  await write(root, 'prisma/schema.prisma', 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel User {\n  id Int @id\n}\n\nmodel Order {\n  id Int @id\n}\n\nenum Role {\n  user\n  admin\n}\n');
  await write(root, 'db/migrations/0001_init.sql', 'CREATE TABLE IF NOT EXISTS users (id int primary key);\nCREATE TABLE orders (id int primary key);\n');
  await write(root, 'styles/globals.css', 'body { margin: 0; }\n');
  return root;
}

async function pythonFixture() {
  const root = await temp('python');
  await write(root, 'package.json', JSON.stringify({ name: 'py-demo', scripts: { test: 'pytest' }, dependencies: {} }, null, 2));
  await write(root, 'README.md', '# demo python\n');
  await write(root, 'app.py', 'def create_app():\n    return Application()\n\n\nclass Application:\n    def run(self):\n        return 1\n');
  await write(root, 'main.py', 'def main():\n    create_app()\n');
  await write(root, 'utils/helpers.py', 'def format_name(value):\n    return value.strip()\n\n\nclass Formatter:\n    pass\n');
  await write(root, 'models/user.py', 'class User:\n    pass\n');
  await write(root, 'db/migrations/001_init.sql', 'CREATE TABLE users (id int primary key);\n');
  await write(root, 'node_modules/ignored/dep.py', 'def hidden():\n    pass\n');
  return root;
}

const syntheticModel = () => ({
  root: '/nessuna',
  date: '2026-11-27',
  provider: 'ts',
  files: [
    { path: 'a.ts', size: 12, ext: '.ts', code: true, text: 'export function alpha() {}\n' },
    { path: 'b.ts', size: 12, ext: '.ts', code: true, text: 'import "./a";\n' },
  ],
  graph: {
    'a.ts': { path: 'a.ts', lines: 1, directive: null, exports: [{ name: 'alpha', kind: 'function', sig: 'alpha()' }], internal: [], packages: [], importedBy: ['b.ts'] },
    'b.ts': { path: 'b.ts', lines: 1, directive: null, exports: [], internal: ['a.ts'], packages: [], importedBy: [] },
  },
  routes: [],
  extra: { middleware: null, clientFiles: 0, serverActionFiles: [] },
  db: { sql: [], prisma: null, drizzle: [], migrationDirs: [] },
  pkg: null,
  stats: { codeFiles: 2, codeLines: 2, sourceTokens: 3, parseErrors: 0 },
});

test('REQ-MAP-013/REQ-MAP-014: auto sceglie il provider con il punteggio più alto', async () => {
  const next = await nextFixture();
  const python = await pythonFixture();
  const autoNext = selectProvider(next, 'auto');
  const autoPython = selectProvider(python, 'auto');
  assert.equal(autoNext.provider.id, 'ts');
  assert.equal(autoNext.score, 0.9);
  assert.equal(autoPython.provider.id, 'generic');
  assert.equal(autoPython.score, 0.1);
  assert.equal(selectProvider(next, 'generic').provider.id, 'generic');
  assert.throws(() => selectProvider(next, 'inesistente'), (error) => error.code === 'ENVIRONMENT' && /inesistente/.test(error.message));
});

test('REQ-MAP-010/REQ-MAP-012: index, slice e impact lavorano solo sul modello dati', () => {
  const model = syntheticModel();
  const rendered = index(model, { budget: 8000 });
  assert.match(rendered.text, /# Mappa del codice: nessuna/i);
  assert.equal(rendered.overBudget, false);
  assert.equal(slice(model, ['alpha'], { budget: 3000 }).matched, 1);
  assert.deepEqual(impact(model, ['a.ts'], { depth: 2 }).map((x) => [x.path, x.distance]), [['b.ts', 1]]);
});

test('REQ-MAP-001/REQ-MAP-040: relay map scrive codemap con le sezioni nell\'ordine', async () => {
  const root = await nextFixture();
  const summary = await capture(() => mapCommand(root, CONFIG, undefined, [], {}));
  const text = await fs.readFile(path.join(root, '.relay', 'codemap', 'index.md'), 'utf8');
  const graph = JSON.parse(await fs.readFile(path.join(root, '.relay', 'codemap', 'graph.json'), 'utf8'));
  const cards = await fs.readdir(path.join(root, '.relay', 'codemap', 'modules'));
  assert.ok(summary.out.includes('provider ts'), summary.out);
  assert.ok(cards.length > 0);
  assert.ok(graph.files['src/lib/cart.ts']);
  const sections = ['# Mappa del codice', '## Progetto', '## Struttura', '## Rotte Next', '## Database', '## Moduli', '## File più usati', '## Dettaglio'];
  let position = -1;
  for (const section of sections) {
    const found = text.indexOf(section);
    assert.ok(found > position, `sezione mancante o fuori ordine: ${section}`);
    position = found;
  }
  assert.ok(estimateTokens(text) <= 8000);
  assert.match(text, /- \/:(.*)page/);
  assert.match(text, /User/);
  assert.match(text, /Role/);
});

test('REQ-MAP-041: l\'indice prova quattro livelli e segnala il budget superato', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  const rich = index(model, { budget: 100000 });
  const poor = index(model, { budget: 1 });
  assert.equal(rich.level, 0);
  assert.equal(rich.overBudget, false);
  assert.equal(poor.level, 3);
  assert.equal(poor.overBudget, true);
  assert.ok(estimateTokens(poor.text) < estimateTokens(rich.text));
  const summary = await capture(() => mapCommand(root, CONFIG, undefined, [], { budget: '1' }));
  assert.match(summary.err, /supera il budget/);
});

test('REQ-MAP-002/REQ-MAP-043/REQ-MAP-045/REQ-MAP-046: la scheda mirata ordina i file e rispetta il budget', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  const card = slice(model, ['cart'], { budget: 3000 });
  assert.ok(card.matched > 0);
  assert.ok(card.tokens <= 3000);
  assert.ok(card.text.split('\n').find((line) => line.startsWith('#### ')).startsWith('#### src/lib/cart.ts'));
  assert.ok((card.text.match(/^#### /gm) ?? []).length <= 4);
  assert.match(card.text, /## Altri file correlati per contenuto/);
  assert.match(card.text, /## Vicini nel grafo degli import/);
  const empty = slice(model, ['zzzqqqxyz'], { budget: 3000 });
  assert.equal(empty.matched, 0);
  assert.match(empty.text, /Nessun file corrisponde/);
  assert.equal((empty.text.match(/^#### /gm) ?? []).length, 0);
  const tiny = slice(model, ['cart'], { budget: 40 });
  assert.ok(tiny.tokens <= 40);
});

test('REQ-MAP-003: relay map impact legge importedBy da graph.json', async () => {
  const root = await nextFixture();
  await capture(() => mapCommand(root, CONFIG, undefined, [], {}));
  const shown = await capture(() => mapCommand(root, CONFIG, 'impact', ['src/lib/utils.ts'], {}));
  assert.match(shown.out, /- src\/lib\/user\.ts \(distanza 1\)/);
  assert.match(shown.out, /- src\/lib\/gen1\.ts \(distanza 1\)/);
  const depthOne = await capture(() => mapCommand(root, CONFIG, 'impact', ['src/lib/utils.ts'], { depth: '1' }));
  assert.ok(!depthOne.out.includes('distanza 2'));
  const json = await capture(() => mapCommand(root, CONFIG, 'impact', ['src/lib/utils.ts'], { json: true }));
  const parsed = JSON.parse(json.out);
  assert.equal(parsed.depth, 2);
  assert.ok(parsed.results.some((row) => row.path === 'src/lib/user.ts' && row.distance === 1));
  await fs.rm(path.join(root, '.relay', 'codemap', 'graph.json'));
  await assert.rejects(() => mapCommand(root, CONFIG, 'impact', ['src/lib/utils.ts'], {}), /esegui prima/);
});

test('REQ-MAP-004: i token sono i caratteri divisi per 4 arrotondati per eccesso', () => {
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('abcde'), 2);
  assert.equal(estimateTokens(''), 0);
});

test('REQ-MAP-021: la scansione ignora cartelle, file oltre 1 MB e next-env.d.ts', async () => {
  const root = await temp('scan');
  await write(root, 'node_modules/pkg/a.ts', 'export const a = 1;\n');
  await write(root, '.next/server/b.ts', 'export const b = 1;\n');
  await write(root, 'graphify-out/c.ts', 'export const c = 1;\n');
  await write(root, 'dist/d.ts', 'export const d = 1;\n');
  await write(root, 'next-env.d.ts', '/// <reference types="next" />\n');
  await write(root, 'big.ts', 'x'.repeat(1024 * 1024 + 1));
  await write(root, 'src/ok.ts', 'export const ok = 1;\n');
  const files = scan(root);
  assert.deepEqual(files.map((f) => f.path), ['src/ok.ts']);
  assert.equal(files[0].code, true);
});

test('REQ-MAP-022/REQ-MAP-023: il provider ts estrae esportazioni, componenti e documentazione', async () => {
  const root = await temp('exports');
  await write(root, 'src/feature.ts', '/** Funzione documentata. */\nexport function doWork(n: number): number {\n  return n + 1;\n}\n\nexport interface Shape { name: string }\nexport type Id = string;\nexport enum Kind { One, Two }\nexport const LIMIT = 3;\nexport class Runner { run() {} }\n');
  await write(root, 'src/Widget.tsx', '/** Componente documentata. */\nexport function Widget() {\n  return null;\n}\n');
  await write(root, 'src/barrel.ts', "export * from './feature';\nexport { doWork as work } from './feature';\n");
  const model = tsProvider.build(root, {});
  const feature = model.graph['src/feature.ts'];
  const kinds = Object.fromEntries(feature.exports.map((e) => [e.name, e]));
  assert.equal(kinds.doWork.kind, 'function');
  assert.equal(kinds.doWork.doc, 'Funzione documentata.');
  assert.equal(kinds.Shape.kind, 'interface');
  assert.equal(kinds.Id.kind, 'type');
  assert.equal(kinds.Kind.kind, 'enum');
  assert.equal(kinds.LIMIT.kind, 'const');
  assert.equal(kinds.Runner.kind, 'class');
  assert.equal(model.graph['src/Widget.tsx'].exports[0].kind, 'component');
  const barrel = model.graph['src/barrel.ts'].exports;
  assert.ok(barrel.some((e) => e.kind === 'reexport' && e.name === '*'));
  assert.ok(barrel.some((e) => e.kind === 'reexport' && e.name === 'work'));
  assert.equal(model.stats.parseErrors, 0);
});

test('REQ-MAP-024: le importazioni risolvono alias, baseUrl e suffissi .js', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  assert.deepEqual(model.graph['src/lib/user.ts'].internal, ['src/lib/utils.ts']);
  assert.deepEqual(model.graph['src/lib/api.ts'].internal, ['src/lib/helper.ts', 'src/lib/utils.ts']);
  assert.ok(model.graph['src/lib/utils.ts'].importedBy.includes('src/lib/user.ts'));
  assert.ok(model.graph['src/lib/db.ts'].packages.includes('drizzle-orm'));
});

test('REQ-MAP-025/REQ-MAP-026: direttive e rotte Next con gruppi e slot', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  const routes = Object.fromEntries(model.routes.map((r) => [r.route, r]));
  assert.equal(routes['/'].type, 'page');
  assert.equal(routes['/about'].file, 'src/app/about/page.tsx');
  assert.equal(routes['/promo'].file, 'src/app/(marketing)/promo/page.tsx');
  assert.equal(routes['/dashboard'].file, 'src/app/dashboard/@modal/page.tsx');
  assert.deepEqual(routes['/api/users'].methods, ['GET', 'POST']);
  assert.equal(model.extra.middleware, 'src/middleware.ts');
  assert.ok(model.extra.clientFiles >= 1);
  assert.deepEqual(model.extra.serverActionFiles, ['src/lib/cart.ts']);
  assert.equal(model.graph['src/app/page.tsx'].directive, 'use client');
});

test('REQ-MAP-027: il riconoscimento del database copre Prisma, SQL, Drizzle e migrazioni', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  assert.equal(model.db.prisma.provider, 'postgresql');
  assert.deepEqual(model.db.prisma.models, ['User', 'Order']);
  assert.deepEqual(model.db.prisma.enums, ['Role']);
  assert.deepEqual(model.db.sql, [{ file: 'db/migrations/0001_init.sql', tables: ['users', 'orders'] }]);
  assert.deepEqual(model.db.drizzle, [{ file: 'src/lib/db.ts', tables: ['accounts'] }]);
  assert.deepEqual(model.db.migrationDirs, [{ dir: 'db/migrations', count: 1 }]);
});

test('REQ-MAP-028: package.json alimenta la sezione Progetto', async () => {
  const root = await nextFixture();
  const model = tsProvider.build(root, {});
  assert.equal(model.pkg.name, 'shop-demo');
  assert.deepEqual(Object.keys(model.pkg.scripts), ['dev', 'build', 'test']);
  assert.equal(model.pkg.notable.next, '15.0.0');
  assert.equal(model.pkg.notable['@prisma/client'], '6.0.0');
  assert.equal(model.pkg.packageManager, 'npm');
  assert.equal(model.pkg.workspaces, false);
  assert.equal(model.pkg.depCount, 7);
});

test('REQ-MAP-030/REQ-MAP-031/REQ-MAP-032: il provider generic elenca file e simboli', async () => {
  const root = await pythonFixture();
  const model = genericProvider.build(root, {});
  const paths = model.files.map((f) => f.path);
  assert.ok(paths.includes('app.py'));
  assert.ok(paths.includes('README.md'));
  assert.ok(!paths.some((p) => p.startsWith('node_modules/')));
  assert.deepEqual(model.graph['app.py'].exports.map((e) => [e.name, e.kind]), [['create_app', 'function'], ['Application', 'class'], ['run', 'function']]);
  assert.deepEqual(model.graph['utils/helpers.py'].exports.map((e) => e.name), ['format_name', 'Formatter']);
  assert.deepEqual(model.graph['models/user.py'].exports.map((e) => [e.name, e.kind]), [['User', 'class']]);
  assert.deepEqual(model.graph['app.py'].internal, []);
  assert.deepEqual(model.graph['app.py'].importedBy, []);
  assert.deepEqual(model.routes, []);
  assert.equal(model.pkg.name, 'py-demo');
  assert.deepEqual(model.db.sql, [{ file: 'db/migrations/001_init.sql', tables: ['users'] }]);
  assert.equal(model.stats.codeFiles, 4);
});

test('REQ-MAP-042: la chiave di modulo segue la regola della sezione 10.9', () => {
  assert.equal(moduleKey('file.ts'), '(root)');
  assert.equal(moduleKey('packages/api/index.ts'), 'packages/api');
  assert.equal(moduleKey('src/core/paths.mjs'), 'src/core');
  assert.equal(moduleKey('scripts/build.ts'), 'scripts');
});

test('REQ-MAP-044: la ricerca spezza gli identificatori e tronca i suffissi', () => {
  assert.deepEqual(terms('userCartItems'), ['user', 'cart', 'item']);
  assert.deepEqual(terms('the running dog'), ['runn', 'dog']);
  assert.deepEqual(terms('a b cd'), []);
  assert.deepEqual(terms('login_status'), ['login', 'statu']);
});

test('REQ-MAP-047/REQ-NFR-002: relay map termina in meno di 5 secondi con 700 file', async () => {
  const root = await temp('perf');
  for (let i = 1; i <= 700; i++) {
    await write(root, `src/gen/f${i}.ts`, `export function work${i}(value: string): string {\n  const padded = value.padStart(8, '0');\n  return padded + '${i}';\n}\nexport const id${i} = ${i};\n`);
  }
  const started = Date.now();
  await capture(() => mapCommand(root, CONFIG, undefined, [], {}));
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `relay map ha impiegato ${elapsed} ms`);
  const text = await fs.readFile(path.join(root, '.relay', 'codemap', 'index.md'), 'utf8');
  assert.ok(estimateTokens(text) <= 8000);
});

test('S-25 REQ-MAP-030/REQ-MAP-031: map su progetto Next.js e progetto Python con provider generic', async () => {
  const next = await nextFixture();
  const python = await pythonFixture();
  await capture(() => mapCommand(next, CONFIG, undefined, [], {}));
  await capture(() => mapCommand(python, { codemap: { provider: 'generic', tokenBudget: 8000 } }, undefined, [], {}));
  const nextIndex = await fs.readFile(path.join(next, '.relay', 'codemap', 'index.md'), 'utf8');
  const pythonIndex = await fs.readFile(path.join(python, '.relay', 'codemap', 'index.md'), 'utf8');
  assert.match(nextIndex, /## Rotte Next/);
  assert.match(nextIndex, /- \//);
  assert.match(nextIndex, /modelli User, Order/);
  assert.ok(!/## Rotte Next/.test(pythonIndex));
  assert.match(pythonIndex, /create_app/);
  const card = await capture(() => mapCommand(python, { codemap: { provider: 'generic', tokenBudget: 8000 } }, 'show', ['formatter'], {}));
  assert.match(card.out, /utils\/helpers\.py/);
  const pythonGraph = JSON.parse(await fs.readFile(path.join(python, '.relay', 'codemap', 'graph.json'), 'utf8'));
  assert.deepEqual(pythonGraph.files['app.py'].importedBy, []);
});

test('REQ-MAP-014/REQ-CLI-009: un provider sconosciuto esce con il codice 5', async () => {
  const root = await nextFixture();
  const bin = path.join(process.cwd(), 'bin', 'relay.mjs');
  await assert.rejects(
    () => exec(process.execPath, [bin, 'map', '--provider', 'nope', '--root', root]),
    (error) => error.code === 5 && /Provider sconosciuto/.test(error.stderr),
  );
});
