import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { featureDir, relayDir } from '../core/paths.mjs';
import { readFeatures, currentActions } from '../core/features.mjs';
import { readMasters, renderIndexes } from '../core/masterplan.mjs';
import { withLock } from '../core/lock.mjs';
import { appendLog, appendJsonl } from '../core/log.mjs';
import { recordEvent, serverParamsHash } from '../core/events.mjs';
import { notify } from '../core/notify.mjs';
import { replaceField } from '../core/frontmatter.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { composePrompt, externalMessage } from '../core/prompt.mjs';
import { executable, orderTasks, backlog, dependencyReasons } from '../core/calculations.mjs';
import { filteredEnv } from '../integrations/env.mjs';
import { killTree } from '../integrations/spawn.mjs';
import * as git from '../integrations/git.mjs';
import { checkServer, listModels, startServer, stopServer, resolveModelId, writeModelsJson, serverStartCommand } from '../integrations/server.mjs';
import { runPi } from '../integrations/pi.mjs';
import { runGate, taskGates, integrationGate, appendGateLog, rotateAttemptLogs } from '../integrations/gates.mjs';
import { takeLease, recoverLeases } from './lease.mjs';
import { interactiveEnabled } from '../cli/interactive.mjs';
import { createReporter } from '../core/ui.mjs';
import { applyFixImpact } from '../review/fix.mjs';
import { mapCommand } from '../cli/map.mjs';
import { evaluateAlarms } from '../stats/stats.mjs';
import * as M from '../cli/messages.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const environment = (message) => Object.assign(new Error(message), { code: 'ENVIRONMENT' });
const padded = (id) => String(id).padStart(3, '0');
const PI_HINT = '--mode json --no-session --no-extensions --no-skills --no-context-files --no-mcp';

export async function notifyRun(root, config, event, data = {}) {
  const actions = config.notify?.includes('file') ? await currentActions(root, config) : [];
  return notify(root, event, data, config, actions);
}

// REQ-RUN-044: Ctrl+C ferma Pi e riporta il task indietro.
// REQ-UX-053: l'interruzione ferma il timer e chiude la riga di avanzamento.
export function installInterrupt(holder, reporter) {
  const handler = () => {
    holder.interrupted = true;
    reporter?.finish();
    if (holder.child) killTree(holder.child);
  };
  process.on('SIGINT', handler);
  return () => process.removeListener('SIGINT', handler);
}

// Condizioni della tabella REQ-RUN-011 e stato delle notifiche (REQ-NTF-006).
function conditions(features, masters, config) {
  return {
    backlogFull: backlog(features) >= config.backlogCap,
    featureReady: features.find((feature) => feature.phase === 'pronta_per_chiusura')?.slug ?? null,
    waiting: features.some((feature) => (feature.tasks ?? []).some((task) =>
      (task.status === 'todo' && dependencyReasons(task, feature.tasks).length > 0)
      || ['escalate', 'paused'].includes(task.status)
      || (['todo', 'needs_update'].includes(task.status) && task.executor === 'cloud'))),
    masterDraft: masters.find((master) => master.status === 'draft' && master.features?.length)?.prd ?? null,
    planApproval: features.find((feature) => feature.phase === 'piano_da_approvare')?.slug ?? null,
  };
}

async function clearInactive(root, config, cond) {
  const checks = [
    ['backlog_full', cond.backlogFull],
    ['feature_ready_to_close', Boolean(cond.featureReady)],
    ['waiting_cloud', cond.waiting],
    ['masterplan_approval', Boolean(cond.masterDraft)],
    ['plan_approval', Boolean(cond.planApproval)],
  ];
  for (const [event, active] of checks) if (!active) await notify(root, event, { active: false }, config);
}

async function announceNoWork(root, config, cond) {
  await clearInactive(root, config, cond);
  const actions = config.notify?.includes('file') ? await currentActions(root, config) : [];
  if (cond.featureReady) { await notify(root, 'feature_ready_to_close', { slug: cond.featureReady }, config, actions); return 'feature_ready_to_close'; }
  if (cond.waiting) { await notify(root, 'waiting_cloud', {}, config, actions); return 'waiting_cloud'; }
  if (cond.masterDraft) { await notify(root, 'masterplan_approval', { slug: cond.masterDraft }, config, actions); return 'masterplan_approval'; }
  if (cond.planApproval) { await notify(root, 'plan_approval', { slug: cond.planApproval }, config, actions); return 'plan_approval'; }
  return null;
}

// 9.3 e 9.4: task eseguibili in locale, ordinati.
function pickTasks(features, config, opts) {
  const all = features.flatMap((feature) => feature.tasks ?? []);
  const candidates = [];
  for (const feature of features) {
    if (opts.feature && feature.slug !== opts.feature) continue;
    for (const task of feature.tasks ?? []) {
      if (!executable(task, feature, feature.tasks, config, 'local', features).ok) continue;
      candidates.push({ ...task, featurePriority: feature.plan?.priority ?? 'normal' });
    }
  }
  return orderTasks(candidates, all);
}

async function dryRun(root, config, opts) {
  const candidates = pickTasks(await readFeatures(root), config, opts);
  if (!candidates.length) {
    if (!opts.json) console.log(M.runQueueEmpty);
    return { reason: 'empty' };
  }
  const task = candidates[0];
  const id = padded(task.id);
  const ref = `${task.feature}/${id}`;
  const worktree = path.join(git.worktreeRoot(root, config), task.feature, id);
  const message = externalMessage('Esegui il task descritto nelle istruzioni di sistema');
  const commands = [
    `${config.local.piCommand} ${PI_HINT} --thinking ${config.local.thinking} --model local/<modello> --append-system-prompt ${path.join(worktree, '.relay-task', 'prompt.md')} "${message}"`,
    ...(config.gates.typecheck ? [config.gates.typecheck] : []),
    ...(config.gates.lint ? [config.gates.lint] : []),
    task.test_cmd ?? '',
    `git add -A && git commit -m "task ${ref}: ${task.title}"`,
    `git merge --no-ff --no-edit -m "merge task ${ref}" task/${task.feature}-${id}`,
    ...(config.gates.test ? [config.gates.test] : []),
  ].filter(Boolean);
  return { reason: 'dry_run', ref, worktree, commands };
}

// REQ-RUN-002: server, modello, models.json e priorità bassa.
async function prepareServer(root, config) {
  const baseUrl = config.local.server.baseUrl;
  const up = await checkServer(baseUrl);
  let child = null;
  if (up) {
    await notify(root, 'server_down', { active: false }, config);
  } else if (!config.local.server.autostart) {
    const command = serverStartCommand(config);
    await notifyRun(root, config, 'server_down', command ? { command } : {});
    throw environment(command ? M.runServerDown(baseUrl, command) : M.runServerDownNoExe(baseUrl));
  } else {
    child = await startServer(config);
  }
  const modelId = await resolveModelId(config, await listModels(baseUrl));
  await writeModelsJson(root, config, modelId);
  if (config.lowPriority) {
    try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
  }
  return { child, modelId };
}

// REQ-RUN-031.6: le scoperte finiscono nel task e in learnings.jsonl.
async function collectDiscoveries({ root, feature, ref, taskFile, wt }) {
  let text = '';
  try { text = (await fs.readFile(path.join(wt.dir, '.relay-task', 'discoveries.md'), 'utf8')).trim(); } catch {}
  if (!text) return false;
  const current = await fs.readFile(taskFile, 'utf8');
  const updated = /^## Scoperte\s*$/m.test(current)
    ? current.replace(/^## Scoperte\s*$/m, (line) => `${line}\n\n${text}`)
    : `${current.trimEnd()}\n\n## Scoperte\n\n${text}\n`;
  await writeAtomic(taskFile, updated);
  await appendJsonl(path.join(featureDir(root, feature.slug), 'learnings.jsonl'), { ref, text, source: 'developer', ts: new Date().toISOString() });
  return true;
}

// REQ-RUN-031: un tentativo = prompt, Pi, eventi, scoperte, gate e evento `attempt`.
async function runAttempt(ctx) {
  const { root, config, task, feature, ref, taskFile, logDir, attempt, context, wt, state, modelId, reporter } = ctx;
  const composed = await composePrompt(root, 'developer',
    { TASK_REF: ref, TASK_TITLE: task.title, WORKTREE: wt.dir },
    { limits: config.limits, contract: await fs.readFile(taskFile, 'utf8'), context });
  const promptFile = path.join(wt.dir, '.relay-task', 'prompt.md');
  await writeAtomic(promptFile, composed.text);

  const env = filteredEnv(config, { PI_CODING_AGENT_DIR: path.join(relayDir(root), 'runtime', 'pi-agent') });
  const message = externalMessage('Esegui il task descritto nelle istruzioni di sistema');
  // REQ-RUN-047: in modalità interactive l'inizio del tentativo è evidente.
  if (interactiveEnabled()) console.log(M.attemptHeader(ref, attempt, 'locale'));
  // REQ-UX-050: la fase corrente resta visibile su stderr per tutta l'esecuzione.
  reporter?.start(M.phasePi);
  const pi = await runPi({
    config, cwd: wt.dir, env, promptFile, message, modelId,
    timeoutMs: (config.local.taskTimeoutSeconds ?? 1200) * 1000,
    onChild: (child) => { state.child = child; },
  });
  state.child = null;
  await fs.mkdir(logDir, { recursive: true });
  await fs.writeFile(path.join(logDir, `attempt-${attempt}.pi.jsonl`), pi.stdout, 'utf8');
  if (state.interrupted) return { interrupted: true };

  // REQ-RUN-033: se l'uscita parla di connessione rifiutata, relay controlla il server.
  if (/ECONNREFUSED|ECONNRESET|fetch failed/i.test(pi.output) && !(await checkServer(config.local.server.baseUrl))) return { serverDown: true };

  // REQ-UX-051: il passo Pi apre la catena sintetica del tentativo.
  reporter?.step(M.stepPi(Math.round(pi.seconds)), !pi.timedOut && !(pi.code !== 0 && !pi.hasAssistant));
  await collectDiscoveries({ root, feature, ref, taskFile, wt });

  let gates = { passed: true, failedGate: null, output: '', tail: '' };
  if (pi.timedOut) {
    await appendGateLog(logDir, attempt, '## test\nIl limite di tempo del task è scaduto.');
  } else {
    gates = await taskGates(task, config, wt.dir, (child) => { state.child = child; }, reporter);
    state.child = null;
    await appendGateLog(logDir, attempt, gates.output || '(nessun gate)');
    if (state.interrupted) return { interrupted: true };
  }

  let failReason = null;
  if (pi.timedOut) failReason = 'timeout';
  else if (!gates.passed) failReason = `gate:${gates.failedGate}`;
  else if (pi.code !== 0 && !pi.hasAssistant) failReason = 'pi_error';

  const seconds = Number(pi.seconds.toFixed(2));
  const tokPerS = pi.seconds > 0 && pi.usage.output ? Number((pi.usage.output / pi.seconds).toFixed(2)) : null;
  const limit = config.limits?.gateOutputMaxChars ?? 3000;
  const tail = failReason?.startsWith('gate:') ? gates.tail : pi.output.slice(-limit);
  // L'evento `attempt` si registra in executeTask, quando l'esito finale (gate, merge o integrazione) è noto.
  return { ok: failReason === null, failReason, tail, usage: pi.usage, seconds, tokPerS, turns: pi.turns };
}

// REQ-STS-012: un evento `attempt` per tentativo, con l'esito finale.
async function recordAttempt(ctx, outcome, failReason) {
  const { root, config, feature, ref, attempt, modelId } = ctx;
  await recordEvent(root, 'attempt', {
    feature: feature.slug, task: ref, executor: 'local', model: modelId ?? null,
    server_params_hash: serverParamsHash(config.local.server.args ?? []),
    attempt, passed: failReason === null, fail_reason: failReason,
    tokens_in: outcome.usage?.input ?? 0, tokens_out: outcome.usage?.output ?? 0, cache_read: outcome.usage?.cacheRead ?? 0,
    seconds: outcome.seconds ?? 0, tok_per_s: outcome.tokPerS ?? null, turns: outcome.turns ?? 0,
  });
}

// REQ-RUN-020.1: branch della feature, worktree di integrazione e STATE.json.
export async function ensureFeatureState(root, config, feature, ref) {
  const dir = featureDir(root, feature.slug);
  const created = await withLock(root, feature.slug, async () => {
    const branch = await git.createFeatureBranch(root, config, feature.slug, feature.plan);
    const value = {
      baseBranch: branch.baseBranch,
      baseCommit: branch.baseCommit,
      featureBranch: branch.featureBranch,
      startedAt: new Date().toISOString(),
      phase: 'executing',
      learningsApproved: false,
    };
    await writeAtomic(path.join(dir, 'STATE.json'), `${JSON.stringify(value, null, 2)}\n`);
    return value;
  });
  await appendLog(path.join(dir, 'LOG.md'), ref, 'feature_branch', `Creato il branch ${created.featureBranch}`);
  return created;
}

// REQ-RUN-040: commit, merge, gate di integrazione, stato merged e mappa.
export async function mergeSequence(ctx) {
  const { root, config, task, feature, ref, taskFile, logDir, attempt, wt, state, summary, reporter } = ctx;
  const integrationDir = path.join(git.worktreeRoot(root, config), feature.slug, '_feature');
  return withLock(root, feature.slug, async () => {
    // REQ-UX-050: merge e integrazione sono due fasi della riga di avanzamento.
    reporter?.tick(M.phaseMerge);
    await git.commit(wt.dir, `task ${ref}: ${task.title}`, config);
    const merge = await git.mergeTask(integrationDir, config, { ref, branch: wt.branch });
    reporter?.step(M.stepMerge, !merge.conflict);
    if (merge.conflict) return { cause: 'merge_conflict' };
    reporter?.tick(M.phaseIntegration);
    const gate = await integrationGate(config, integrationDir, (child) => { state.child = child; }, reporter);
    state.child = null;
    reporter?.step(M.stepIntegration, gate.passed);
    await appendGateLog(logDir, attempt, `\n## integration\n${gate.output || '(nessun gate)'}`);
    if (state.interrupted) return { interrupted: true };
    if (!gate.passed) {
      await git.resetHard(integrationDir, config, merge.previous);
      return { cause: 'integration_gate', tail: gate.tail };
    }
    await withLock(root, 'state', async () => {
      await replaceField(taskFile, 'status', 'merged');
      await replaceField(taskFile, 'lease', null);
      await replaceField(taskFile, 'branch', null);
    });
    // REQ-GIT-032: un merge senza commit non registra il HEAD come commit di merge.
    const mergeDetail = merge.noop ? 'Nessun commit di merge: il branch del task è già integrato' : `Commit di merge ${String(merge.commit).slice(0, 7)}`;
    await appendLog(path.join(featureDir(root, feature.slug), 'LOG.md'), ref, 'merged', mergeDetail);
    summary.merged += 1;
    // REQ-ALG-040..043: il merge di un fix task avvia l'analisi di impatto.
    if (task.kind === 'fix') {
      try { await applyFixImpact(root, config, feature.slug, task); }
      catch (error) { console.error(M.warning(M.planMapFailed(error.message))); }
    }
    await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
    try { await mapCommand(root, config, undefined, [], { silent: true, source: integrationDir }); }
    catch (error) { console.error(M.warning(M.planMapFailed(error.message))); }
    return { done: true, commit: merge.commit };
  });
}

// REQ-RUN-043: tentativi finiti. REQ-ALG-059: la riga indica la causa
// dell'ultimo tentativo e il file di log da consultare.
async function escalateTask(ctx, attempt, cause) {
  const { root, config, feature, ref, taskFile, task } = ctx;
  const label = M.failCause(cause);
  await withLock(root, feature.slug, async () => {
    await withLock(root, 'state', async () => {
      await replaceField(taskFile, 'status', 'escalate');
      await replaceField(taskFile, 'lease', null);
      await replaceField(taskFile, 'branch', null);
      await replaceField(taskFile, 'attempts', attempt);
    });
    await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
  });
  await recordEvent(root, 'escalation', { feature: feature.slug, task: ref, attempts: attempt });
  await appendLog(path.join(featureDir(root, feature.slug), 'LOG.md'), ref, 'escalated',
    `${attempt} tentativi falliti (${label}): log in logs/${padded(task.id)}/attempt-${attempt}`);
  await notifyRun(root, config, 'task_escalated', { ref, command: 'relay review' });
}

// REQ-RUN-020..043: esecuzione di un singolo task.
async function executeTask(ctx) {
  const { root, config, task, feature, state, summary, reporter } = ctx;
  const ref = `${feature.slug}/${padded(task.id)}`;
  const dir = featureDir(root, feature.slug);
  const taskFile = path.join(dir, 'tasks', task.file);
  const logDir = path.join(dir, 'logs', padded(task.id));
  const from = task.status;
  let counted = 0;
  let lastCause = null;
  let featureState = feature.state;

  const restore = (status) => withLock(root, 'state', async () => {
    await replaceField(taskFile, 'status', status);
    await replaceField(taskFile, 'lease', null);
    await replaceField(taskFile, 'attempts', counted);
  });
  const interrupted = async () => {
    // REQ-UX-051/053: la riga live si chiude e resta la riga di esito "interrotto".
    reporter?.finishAttempt({ ref, ok: false, note: M.attemptInterrupted });
    await restore(from);
    await appendLog(path.join(dir, 'LOG.md'), ref, 'interrupted', 'Ciclo interrotto dall\'utente');
    return { interrupted: true };
  };

  // REQ-RUN-020.1: branch della feature, worktree di integrazione e STATE.json.
  if (!featureState) featureState = await ensureFeatureState(root, config, feature, ref);
  const featureBranch = featureState.featureBranch;

  // REQ-RUN-020.2: lease e stato running.
  await withLock(root, 'state', async () => {
    await takeLease(taskFile, from);
    await replaceField(taskFile, 'status', 'running');
  });
  await appendLog(path.join(dir, 'LOG.md'), ref, 'running', 'Task avviato dal ciclo locale');
  // REQ-RUN-048: ogni ciclo riparte da attempt-1, i log del ciclo precedente diventano .old.
  await rotateAttemptLogs(logDir);

  try {
    // REQ-RUN-020.3: worktree del task. Un worktree esistente con il suo branch viene riusato,
    // così il lavoro parziale di un tentativo interrotto non si perde (principio P4).
    const makeWorktree = () => git.createTaskWorktree(root, config, {
      feature: feature.slug, id: padded(task.id), featureBranch,
    });
    const wt = { ...(await withLock(root, feature.slug, makeWorktree)) };
    await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));

    // REQ-RUN-020.4: per un task needs_update il test di partenza fa da contesto del primo tentativo.
    let context = '';
    if (from === 'needs_update' && task.test_cmd) {
      const gate = await runGate('test', task.test_cmd, {
        config,
        cwd: path.join(git.worktreeRoot(root, config), feature.slug, '_feature'),
        timeoutMs: (config.gates?.timeoutSeconds?.test ?? 600) * 1000,
      });
      context = gate.output.slice(-(config.limits?.gateOutputMaxChars ?? 3000));
    }

    const attemptCtx = { root, config, task, feature, ref, taskFile, logDir, wt, state, summary, modelId: ctx.modelId, reporter };
    const maxAttempts = (config.maxRetries ?? 2) + 1;
    let attempt = 0;
    // REQ-RUN-041.2/042.2: il tentativo si conta solo quando il suo esito è definitivo.
    const commitAttempt = async () => {
      if (counted === attempt) return;
      counted = attempt;
      summary.attempts += 1;
      await withLock(root, 'state', () => replaceField(taskFile, 'attempts', attempt));
    };
    // REQ-UX-051: ogni tentativo finisce con una riga permanente di esito.
    const reportAttempt = (ok) => reporter?.finishAttempt({
      ref, ok, retry: ok || attempt >= maxAttempts ? null : M.stepRetry(attempt, maxAttempts),
    });
    while (attempt < maxAttempts) {
      if (state.interrupted) return interrupted();
      attempt += 1;
      const outcome = await runAttempt({ ...attemptCtx, attempt, context });
      if (outcome.interrupted) return interrupted();
      if (outcome.serverDown) {
        reporter?.finish();
        await restore(from);
        await appendLog(path.join(dir, 'LOG.md'), ref, 'server_down', 'Server locale non raggiungibile');
        await notifyRun(root, config, 'server_down', { command: serverStartCommand(config) });
        return { serverDown: true };
      }
      if (!outcome.ok) {
        reportAttempt(false);
        await commitAttempt();
        await recordAttempt({ ...attemptCtx, attempt }, outcome, outcome.failReason);
        lastCause = outcome.failReason;
        context = outcome.tail;
        continue;
      }

      const merged = await mergeSequence({ ...attemptCtx, attempt });
      if (merged.interrupted) return interrupted();
      if (merged.done) {
        reportAttempt(true);
        await commitAttempt();
        await recordAttempt({ ...attemptCtx, attempt }, outcome, null);
        await recordEvent(root, 'merge', { feature: feature.slug, task: ref, commit: merged.commit, executor: 'local' });
        return { merged: true };
      }
      await commitAttempt();
      lastCause = merged.cause;
      if (merged.cause === 'merge_conflict') {
        // REQ-RUN-041: merge annullato, tentativo contato, worktree ricreato dal branch aggiornato.
        reportAttempt(false);
        await recordAttempt({ ...attemptCtx, attempt }, outcome, 'merge_conflict');
        await withLock(root, feature.slug, async () => {
          await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
          Object.assign(wt, await makeWorktree());
          await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));
        });
        context = 'Il merge del branch del task è entrato in conflitto con il branch della feature. Rivedi il file in conflitto.';
        continue;
      }
      // REQ-RUN-042: branch riportato indietro e worktree del task aggiornato.
      reportAttempt(false);
      await recordAttempt({ ...attemptCtx, attempt }, outcome, 'integration_gate');
      context = merged.tail;
      const updated = await withLock(root, feature.slug, () => git.mergeBranch(wt.dir, config, featureBranch, `merge ${featureBranch}`));
      if (updated.conflict) {
        await withLock(root, feature.slug, async () => {
          await git.removeTaskWorktree(root, config, feature.slug, padded(task.id));
          Object.assign(wt, await makeWorktree());
          await withLock(root, 'state', () => replaceField(taskFile, 'branch', wt.branch));
        });
      }
    }
    await escalateTask({ ...attemptCtx, task }, attempt, lastCause);
    summary.escalated += 1;
    return { escalated: true };
  } catch (error) {
    // REQ-ERR-002: un errore non previsto non lascia il task in running.
    try { await restore(from); await appendLog(path.join(dir, 'LOG.md'), ref, 'failed', error.message); } catch {}
    throw error;
  }
}

// Sezione 10.11: ciclo locale. Non chiama mai il cloud (P5).
export async function runCommand(root, config, opts = {}) {
  if (opts.help) { console.log(M.runUsage); return { reason: 'help' }; }
  const started = Date.now();
  await git.verifyRepository(root, config);
  if (opts.feature && !(await readFeatures(root)).some((feature) => feature.slug === opts.feature)) {
    throw new Error(M.runNoFeature(opts.feature));
  }
  const summary = { merged: 0, escalated: 0, attempts: 0, executed: 0, reason: null, seconds: 0 };

  if (opts.dryRun) {
    const result = await dryRun(root, config, opts);
    summary.reason = result.reason;
    if (opts.json) console.log(JSON.stringify({ ...summary, ...result }, null, 2));
    else if (result.reason !== 'empty') console.log(M.runDryRun(result));
    return summary;
  }

  // REQ-RUN-002.2: recupero dei lease scaduti.
  await withLock(root, 'state', async () => {
    const features = await readFeatures(root);
    for (const item of await recoverLeases(root, config, features)) {
      await appendLog(path.join(featureDir(root, item.feature), 'LOG.md'), item.task, 'lease_expired', `Lease scaduto: task portato a ${item.status}`);
    }
  });

  // REQ-UX-050: avanzamento live su stderr, silenzioso con --json.
  const reporter = createReporter({ stream: process.stderr, noColor: !!opts.noColor, json: !!opts.json });
  const server = await prepareServer(root, config);
  const holder = { interrupted: false, child: null };
  const removeInterrupt = installInterrupt(holder, reporter);
  let exitCode = 0;
  try {
    while (true) {
      if (holder.interrupted) { summary.reason = 'interrupted'; exitCode = 130; break; }
      const features = await readFeatures(root);
      const masters = await readMasters(root);
      const cond = conditions(features, masters, config);
      if (cond.backlogFull) {
        const count = backlog(features);
        await notifyRun(root, config, 'backlog_full', {
          count, total: config.backlogCap,
          message: `Backlog di review pieno (${count} su ${config.backlogCap})`,
          command: 'relay review',
        });
        summary.reason = 'backlog_full';
        break;
      }
      const candidates = pickTasks(features, config, opts);
      if (!candidates.length) {
        const event = await announceNoWork(root, config, cond);
        if (!event && !opts.json) console.log(M.runQueueEmpty);
        if (opts.watch && !holder.interrupted) { await sleep(60000); continue; }
        summary.reason = summary.reason ?? 'empty';
        break;
      }
      if (opts.maxTasks !== undefined && summary.executed >= opts.maxTasks) { summary.reason = 'max_tasks'; break; }
      const feature = features.find((item) => item.slug === candidates[0].feature);
      const outcome = await executeTask({ root, config, task: candidates[0], feature, state: holder, summary, modelId: server.modelId, reporter });
      summary.executed += 1;
      if (outcome.interrupted) { summary.reason = 'interrupted'; exitCode = 130; break; }
      if (outcome.serverDown) { summary.reason = 'server_down'; exitCode = 5; break; }
    }
  } finally {
    // REQ-UX-053: timer fermato e riga chiusa prima del riepilogo.
    reporter.finish();
    removeInterrupt();
    // REQ-RUN-004: relay ferma solo il server che ha avviato lui.
    await stopServer(server.child);
  }

  summary.seconds = Math.round((Date.now() - started) / 1000);
  // REQ-RUN-045/REQ-STS-040: alla fine del comando relay valuta gli allarmi.
  await evaluateAlarms(root, config);
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else console.log(M.runSummary(summary));
  await renderIndexes(root, await currentActions(root, config));
  if (exitCode) process.exitCode = exitCode;
  return summary;
}
