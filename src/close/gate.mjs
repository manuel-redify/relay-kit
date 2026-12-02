import fs from 'node:fs/promises';
import path from 'node:path';
import { runGate } from '../integrations/gates.mjs';
import * as git from '../integrations/git.mjs';
import { isTestFile } from '../review/fix.mjs';

const normalize = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');

// REQ-CLS-020: testi cercati nelle righe aggiunte dal diff.
const DEBUG_PATTERNS = [/console\.log\(/, /\bdebugger\b/, /\bTODO\b/, /\bFIXME\b/];
const SECRET_PATTERNS = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(api[_-]?key|secret|token|password)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i,
];

// Righe aggiunte dal diff (`+` ma non `+++`) con il file di appartenenza.
export function addedLines(diff) {
  const out = [];
  let file = null;
  for (const line of String(diff ?? '').split('\n')) {
    const head = /^diff --git a\/.+ b\/(.+)$/.exec(line);
    if (head) { file = normalize(head[1]); continue; }
    if (!line.startsWith('+') || line.startsWith('+++') || file === null) continue;
    out.push({ file, text: line.slice(1) });
  }
  return out;
}

// REQ-CLS-021.2: per `no-debug` e `no-secrets` un comando di ricerca.
export function searchCommand(kind) {
  const win = process.platform === 'win32';
  if (kind === 'debug') {
    return win
      ? 'findstr /s /n /c:"console.log(" /c:"debugger" /c:"TODO" /c:"FIXME" *.js *.mjs *.ts *.tsx *.jsx'
      : 'grep -rnE "console\\.log\\(|debugger|TODO|FIXME" --include="*.js" --include="*.mjs" --include="*.ts" --include="*.tsx" .';
  }
  return win
    ? 'findstr /s /n /c:"AKIA" /c:"PRIVATE KEY" /c:"api_key" /c:"secret" /c:"token" /c:"password" *.*'
    : 'grep -rnE "AKIA[0-9A-Z]{16}|PRIVATE KEY|(api[_-]?key|secret|token|password)[[:space:]]*[:=]" .';
}

// REQ-CLS-020: gestore di pacchetti dal file di blocco, poi `audit --omit=dev`.
export async function depsCommand(cwd) {
  const manager = await fs.stat(path.join(cwd, 'pnpm-lock.yaml')).then(() => 'pnpm')
    .catch(() => fs.stat(path.join(cwd, 'yarn.lock')).then(() => 'yarn')
      .catch(() => fs.stat(path.join(cwd, 'bun.lock')).then(() => 'bun')
        .catch(() => fs.stat(path.join(cwd, 'bun.lockb')).then(() => 'bun')
          .catch(() => 'npm'))));
  return `${manager} audit --omit=dev`;
}

// I percorsi dell'uscita che esistono tra i file modificati dalla feature.
export function pathsInOutput(output, changed) {
  const set = new Set(changed);
  const found = [];
  const pattern = /(?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/g;
  for (const match of String(output ?? '').matchAll(pattern)) {
    const file = normalize(match[0]);
    if (set.has(file) && !found.includes(file)) found.push(file);
  }
  return found;
}

async function runNamed(name, command, config, cwd) {
  const timeoutMs = (config.gates?.timeoutSeconds?.[name] ?? 300) * 1000;
  const gate = await runGate(name, command, { config, cwd, timeoutMs });
  return { status: gate.ok ? 'green' : 'red', output: gate.output, seconds: gate.seconds ?? 0 };
}

// REQ-CLS-020: tutti i controlli di `definitionOfDone.checks`, anche dopo un rosso.
export async function finalGate({ config, cwd, baseCommit }) {
  const checks = config.definitionOfDone?.checks ?? [];
  const diffResult = await git.git(cwd, ['diff', `${baseCommit}...HEAD`], { config, allowFail: true });
  const namesResult = await git.git(cwd, ['diff', '--name-only', `${baseCommit}...HEAD`], { config, allowFail: true });
  const diff = diffResult.stdout;
  const changed = namesResult.stdout.split(/\r?\n/).map(normalize).filter(Boolean);
  const added = addedLines(diff);
  const results = [];

  for (const name of checks) {
    const started = Date.now();
    const row = { name, status: 'skipped', command: null, output: '', seconds: 0 };
    if (['build', 'typecheck', 'lint', 'test'].includes(name)) {
      const command = config.gates?.[name] ?? null;
      row.command = command;
      if (command) Object.assign(row, await runNamed(name, command, config, cwd));
    } else if (name === 'no-debug') {
      row.command = searchCommand('debug');
      const hits = added.filter((line) => !line.file.endsWith('.md')
        && !isTestFile(line.file, config) && DEBUG_PATTERNS.some((pattern) => pattern.test(line.text)));
      row.status = hits.length ? 'red' : 'green';
      row.output = hits.map((hit) => `${hit.file}: ${hit.text.trim()}`).join('\n');
    } else if (name === 'no-secrets') {
      row.command = searchCommand('secrets');
      const envFiles = changed.filter((file) => file.startsWith('.env') && file !== '.env.example');
      const hits = added.filter((line) => SECRET_PATTERNS.some((pattern) => pattern.test(line.text)));
      row.status = hits.length || envFiles.length ? 'red' : 'green';
      row.output = [
        ...hits.map((hit) => `${hit.file}: ${hit.text.trim()}`),
        ...envFiles.map((file) => `${file}: file .env aggiunto`),
      ].join('\n');
    } else if (name === 'migrations') {
      const command = config.definitionOfDone?.migrationsCheck ?? null;
      const touched = changed.some((file) => /(^|\/)(migrations|drizzle)(\/|$)/.test(file));
      row.command = command;
      if (command && touched) Object.assign(row, await runNamed(name, command, config, cwd));
    } else if (name === 'deps') {
      const touched = changed.some((file) => file === 'package.json' || file.endsWith('/package.json'));
      if (touched) {
        row.command = await depsCommand(cwd);
        Object.assign(row, await runNamed(name, row.command, config, cwd));
      }
    }
    if (!row.seconds) row.seconds = Number(((Date.now() - started) / 1000).toFixed(1));
    results.push(row);
  }
  return { results, changed, diff };
}
