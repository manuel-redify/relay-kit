import fs from 'node:fs/promises';
import path from 'node:path';
import { runLine } from './spawn.mjs';
import { filteredEnv } from './env.mjs';
import { interactiveEnabled } from '../cli/interactive.mjs';
import * as M from '../cli/messages.mjs';

// REQ-GAT-001/002/003: ogni gate gira con una shell, CI=1, output unito e kill dei figli al timeout.
export async function runGate(name, command, { config, cwd, timeoutMs, onChild }) {
  const env = filteredEnv(config, { CI: '1' });
  const result = await runLine(command, [], { cwd, env, shell: true, timeoutMs, onSpawn: onChild });
  return {
    name,
    command,
    ok: !result.timedOut && !result.error && result.code === 0,
    timedOut: result.timedOut,
    output: result.output,
    seconds: result.seconds,
  };
}

// REQ-ALG-090: typecheck, lint, test_cmd del task; un gate con comando nullo è saltato.
// REQ-ALG-095: ci si ferma al primo gate rosso.
export async function taskGates(task, config, cwd, onChild, reporter) {
  const gates = [
    ['typecheck', config.gates?.typecheck],
    ['lint', config.gates?.lint],
    ['test', task.test_cmd],
  ];
  return collect(gates, config, cwd, onChild, reporter, true);
}

// REQ-ALG-091: il gate di integrazione è typecheck e test completo.
// REQ-UX-051: i singoli gate di integrazione non entrano nella catena del
// tentativo: l'esito è il passo `integrazione` registrato da mergeSequence.
export async function integrationGate(config, cwd, onChild, reporter) {
  const gates = [
    ['typecheck', config.gates?.typecheck],
    ['test', config.gates?.test],
  ];
  return collect(gates, config, cwd, onChild, reporter, false);
}

async function collect(gates, config, cwd, onChild, reporter, recordSteps) {
  const logs = [];
  let failed = null;
  let timedOut = false;
  for (const [name, command] of gates) {
    if (!command) continue;
    // REQ-RUN-047: in modalità interactive ogni gate è annunciato.
    if (interactiveEnabled()) console.log(M.gateHeader(name));
    // REQ-UX-050: la fase del gate è visibile sulla riga di avanzamento.
    reporter?.tick(M.phaseGate(name));
    const timeoutMs = (config.gates?.timeoutSeconds?.[name] ?? 300) * 1000;
    const gate = await runGate(name, command, { config, cwd, timeoutMs, onChild });
    if (recordSteps) reporter?.step(name, gate.ok);
    logs.push(`## ${name}\n$ ${command}\n${gate.output}`);
    if (!gate.ok) { failed = name; timedOut = gate.timedOut; break; }
  }
  const output = logs.join('\n');
  const limit = config.limits?.gateOutputMaxChars ?? 3000;
  return { passed: failed === null, failedGate: failed, timedOut, output, tail: output.slice(-limit) };
}

// REQ-ALG-094: l'output dei gate finisce nel log del tentativo.
export async function appendGateLog(logDir, attempt, text) {
  await fs.mkdir(logDir, { recursive: true });
  await fs.appendFile(path.join(logDir, `attempt-${attempt}.gates.log`), `${text}\n`, 'utf8');
}

// REQ-RES-007: al resume i log dei tentativi precedenti diventano .old, così i
// numeri di tentativo ripartono da 1 senza accodarsi ai fallimenti pre-fix.
export async function rotateAttemptLogs(logDir) {
  const names = await fs.readdir(logDir).catch(() => []);
  for (const name of names) {
    if (!/^attempt-\d+\.(gates|cloud)\.log$/.test(name)) continue;
    await fs.rename(path.join(logDir, name), path.join(logDir, `${name}.old`));
  }
}
