import { runLine } from './spawn.mjs';
import { filteredEnv } from './env.mjs';
import { opencodeMissing, opencodeStartFailed, badModelReference } from '../cli/messages.mjs';

const environment = (message) => Object.assign(new Error(message), { code: 'ENVIRONMENT' });

// REQ-ALG-084: OpenCode accetta solo riferimenti <provider>/<model>.
export function assertModelReference(model) {
  if (model === null || model === undefined || model === '') return;
  if (!/^[^\s/]+\/[^\s/]+$/.test(String(model))) throw environment(badModelReference(model));
}

// REQ-ALG-084: i modelli configurati si verificano prima di toccare lo stato del progetto.
export function assertConfigModels(config) {
  const configured = [config.cloud?.models?.developer, config.cloud?.models?.reviewer, ...(config.cloud?.providerPool ?? [])];
  for (const model of configured) assertModelReference(model);
}

// REQ-REV-002: all'avvio relay verifica che il programma opencode ci sia.
export async function verifyOpenCode(config) {
  assertConfigModels(config);
  const command = config.cloud?.opencodeCommand ?? 'opencode';
  const result = await runLine(command, ['--version'], { env: filteredEnv(config), timeoutMs: 30000 });
  if (result.error || result.code !== 0) {
    throw environment(opencodeMissing(command, result.code));
  }
  return (result.stdout || result.output).trim();
}

// 4.2: `opencode run -m <modello> "<messaggio>"` nella cartella di lavoro.
// REQ-ALG-083: il messaggio dice di leggere il file dei prompt, è una riga sola.
export async function runOpenCode({ config, cwd, model, message, timeoutMs, onChild }) {
  assertModelReference(model);
  const command = config.cloud?.opencodeCommand ?? 'opencode';
  const args = ['run', ...(model ? ['-m', model] : []), message];
  const result = await runLine(command, args, { cwd, env: filteredEnv(config), timeoutMs, onSpawn: onChild });
  if (result.error) throw environment(opencodeStartFailed(result.error.message));
  return result;
}

// REQ-ALG-100: errore di quota se l'uscita o il codice di uscita corrisponde a un modello di quota.patterns.
export function quotaHit(output, code, config) {
  const patterns = config.quota?.patterns ?? [];
  const text = String(output ?? '');
  const exit = String(code ?? '');
  return patterns.some((pattern) => {
    let re;
    try { re = new RegExp(pattern, 'i'); } catch { return false; }
    return re.test(text) || re.test(exit);
  });
}

// REQ-ALG-101: il modello richiesto e poi i modelli di cloud.providerPool, senza duplicati.
export function modelPool(config, primary) {
  const pool = [primary ?? null];
  for (const item of config.cloud?.providerPool ?? []) if (item && !pool.includes(item)) pool.push(item);
  return pool;
}
