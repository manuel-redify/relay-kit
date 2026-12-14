import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnLine } from '../integrations/spawn.mjs';
import { relayDir } from './paths.mjs';
import { writeAtomic } from './atomic.mjs';
import { notifyCatalog, consolePrefix } from '../cli/messages.mjs';
import { logVerbose, logExternalStart } from '../cli/verbose.mjs';

// REQ-NTF-007: catalogo degli eventi (testi in src/cli/messages.mjs, REQ-NFR-005).
const CATALOG = notifyCatalog();
async function readState(file) { try { const state = JSON.parse(await fs.readFile(file, 'utf8')); return { keys: state.keys ?? state, history: state.history ?? [] }; } catch { return { keys: {}, history: [] }; } }
function render(actions, history) { return ['# Azioni richieste', '', ...(actions.length ? actions.map((action) => `- ${action.text}${action.command ? `: \`${action.command}\`` : ''}`) : ['- Nessuna azione richiesta']), '', '## Ultime notifiche', '', ...(history.length ? history.map((item) => `- ${item.text}`) : ['- Nessuna notifica'])].join('\n') + '\n'; }

// REQ-NTF-003/004: fumetto di Windows con PowerShell, distaccato e non bloccante.
// Il testo passa in RELAY_NOTIFY_TEXT, mai nella riga di comando: niente apici doppi nello
// script, così la riga può passare per la shell (4.3-1) ed è anche un programma finto testabile.
const POWERSHELL_SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$icon = New-Object System.Windows.Forms.NotifyIcon',
  '$icon.Icon = [System.Drawing.SystemIcons]::Information',
  '$icon.Visible = $true',
  "$icon.ShowBalloonTip(5000, 'relay', $env:RELAY_NOTIFY_TEXT, [System.Windows.Forms.ToolTipIcon]::Info)",
  '$icon.Dispose()',
].join('; ');
function windowsChannel(text) {
  if (process.platform !== 'win32') return;
  try {
    // RELAY_POWERSHELL è l'aggancio dei test: il PRD impone i quattro argomenti, non il percorso.
    const program = process.env.RELAY_POWERSHELL || 'powershell';
    const child = spawnLine(program, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', POWERSHELL_SCRIPT], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, RELAY_NOTIFY_TEXT: text },
    });
    logExternalStart(`${program} -NoProfile -ExecutionPolicy Bypass -Command <script NotifyIcon>`);
    child.on('error', (error) => logVerbose(`notifica windows non riuscita: ${error.message}`));
    child.unref();
  } catch (error) {
    logVerbose(`notifica windows non riuscita: ${error.message}`);
  }
}

export async function notify(root, event, data = {}, config = {}, actions = []) {
  const [catalogMessage, catalogCommand] = CATALOG[event] ?? [event, ''];
  const message = data.message ?? catalogMessage;
  const command = data.command ?? catalogCommand;
  const discriminator = data.slug ?? data.ref ?? data.count ?? '';
  const key = `${event}:${discriminator}`;
  const file = path.join(relayDir(root), 'notify-state.json');
  const state = await readState(file);
  if (data.active === false) { delete state.keys[event]; await writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`); return false; }
  if (state.keys[event] === key) return false;
  state.keys[event] = key;
  // Il discriminante completa il comando solo quando il comando viene dal catalogo (REQ-NTF-005/006).
  const suffix = discriminator && data.command === undefined ? ` ${discriminator}` : '';
  const text = (command ? `${message}. Esegui: ${command}${suffix}` : message).slice(0, 200);
  state.history = [...state.history, { event, key, text }].slice(-10);
  await writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
  if (config.notify?.includes('console')) console.error(consolePrefix(text));
  if (config.notify?.includes('file')) await writeAtomic(path.join(relayDir(root), 'ATTENZIONE.md'), render(actions, state.history));
  if (config.notify?.includes('windows')) windowsChannel(text);
  return true;
}
