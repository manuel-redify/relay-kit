import fs from 'node:fs/promises';
import path from 'node:path';
import { relayDir } from './paths.mjs';
import { writeAtomic } from './atomic.mjs';

const CATALOG = {
  masterplan_approval: ['Masterplan da approvare', 'relay approve'], plan_approval: ['Piano da approvare', 'relay approve'],
  backlog_full: ['Backlog di review pieno', 'relay review'], waiting_cloud: ['In attesa del passaggio cloud', 'relay review'],
  task_escalated: ['Task passato al cloud', 'relay review'], needs_human: ['Task che richiede il tuo intervento', 'relay resume'],
  quota_exhausted: ['Quota cloud finita. Lavoro salvato', 'relay review'], server_down: ['Server locale non raggiungibile', ''],
  review_parse_error: ['Verdetto non valido. Task invariati', 'relay review'], feature_ready_to_close: ['Feature pronta per la chiusura', 'relay close'],
  feature_closing_ready: ['Report pronto: leggi e approva', 'relay close'], close_conflict: ['Conflitto con il ramo di base', 'Risolvi a mano nel worktree'],
  model_below_expectations: ['Modello locale sotto le attese', 'Riesegui il benchmark']
};
async function readState(file) { try { const state = JSON.parse(await fs.readFile(file, 'utf8')); return { keys: state.keys ?? state, history: state.history ?? [] }; } catch { return { keys: {}, history: [] }; } }
function render(actions, history) { return ['# Azioni richieste', '', ...(actions.length ? actions.map((action) => `- ${action.text}${action.command ? `: \`${action.command}\`` : ''}`) : ['- Nessuna azione richiesta']), '', '## Ultime notifiche', '', ...(history.length ? history.map((item) => `- ${item.text}`) : ['- Nessuna notifica'])].join('\n') + '\n'; }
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
  if (config.notify?.includes('console')) console.error(`[relay] ${text}`);
  if (config.notify?.includes('file')) await writeAtomic(path.join(relayDir(root), 'ATTENZIONE.md'), render(actions, state.history));
  return true;
}
