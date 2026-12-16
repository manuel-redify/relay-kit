import { spawn } from 'node:child_process';
import { logExternal, logExternalError } from '../cli/verbose.mjs';
import { interactiveEnabled } from '../cli/interactive.mjs';

// 4.3-1: su Windows i comandi passano per la shell con gli argomenti protetti da virgolette.
export function quote(arg) {
  const text = String(arg);
  return /^[\w@+=:,./\\-]+$/.test(text) ? text : `"${text.replace(/"/g, '\\"')}"`;
}

// Separa una riga di comando nei pezzi, rispettando le virgolette (POSIX, senza shell).
export function splitCommand(line) {
  const parts = [];
  let current = '';
  let quoted = false;
  let open = null;
  for (const char of String(line)) {
    if (open) {
      if (char === open) open = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") { open = char; quoted = true; continue; }
    if (/\s/.test(char)) { if (current || quoted) parts.push(current); current = ''; quoted = false; continue; }
    current += char;
  }
  if (current || quoted) parts.push(current);
  return parts;
}

// Avvia un programma con i suoi argomenti: su Windows con la shell, altrove in modo diretto.
// Con options.shell il `command` è già una riga di comando completa (i gate) e va usata com'è.
export function spawnLine(command, args = [], options = {}) {
  const { shell, ...rest } = options;
  if (shell) return spawn(String(command), { shell: true, ...rest });
  if (process.platform === 'win32') {
    const line = [command, ...args].map(quote).join(' ');
    return spawn(line, { shell: true, ...rest });
  }
  const [program, ...restArgs] = splitCommand(command);
  return spawn(program, [...restArgs, ...args], rest);
}

// 4.3-2: ferma un processo e i suoi figli.
export async function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      killer.on('close', resolve);
      killer.on('error', resolve);
    });
    return;
  }
  try { child.kill('SIGKILL'); } catch {}
}

// Avvia la linea di comando, unisce stdout e stderr e applica il limite di tempo.
// REQ-RUN-047/REQ-REV-032: in modalità interactive i chunk vengono anche mostrati
// sul terminale (stdout con il trasformatore `onData` se presente, stderr grezzo),
// senza cambiare l'accumulo: la cattura resta identica.
export function runLine(command, args, options = {}) {
  const { timeoutMs, env, cwd, shell, onSpawn, onData } = options;
  return new Promise((resolve) => {
    const started = Date.now();
    const line = [command, ...(args || [])].join(' ');
    const child = spawnLine(command, args, { cwd, env, shell, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const interactive = interactiveEnabled();
    const showOut = interactive ? (onData ?? ((text) => { process.stdout.write(text); })) : null;
    const showError = interactive ? (text) => { process.stdout.write(text); } : null;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const timer = timeoutMs ? setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs) : null;
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const seconds = (Date.now() - started) / 1000;
      if (error) logExternalError(line, error.message);
      else logExternal(line, seconds, code);
      resolve({ code, error, timedOut, stdout, stderr, output: `${stdout}${stderr}`, seconds, child });
    };
    if (onSpawn) onSpawn(child);
    child.stdout?.on('data', (chunk) => { const text = String(chunk); stdout += text; if (showOut) showOut(text); });
    child.stderr?.on('data', (chunk) => { const text = String(chunk); stderr += text; if (showError) showError(text); });
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code ?? null));
    if (child.stdin) child.stdin.end();
  });
}
