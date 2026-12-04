import fs from 'node:fs/promises';
import path from 'node:path';
import { relayDir } from '../core/paths.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { recordEvent } from '../core/events.mjs';
import { notify } from '../core/notify.mjs';
import { currentActions } from '../core/features.mjs';
import * as M from '../cli/messages.mjs';

const round = (value) => Number(value.toFixed(4));
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const firstAttempt = (list) => [...list].sort((left, right) => (left.attempt ?? 0) - (right.attempt ?? 0) || String(left.ts).localeCompare(String(right.ts)))[0];
const usageError = (message) => Object.assign(new Error(message), { code: 'USAGE' });

export function runsFile(root) { return path.join(relayDir(root), 'stats', 'runs.jsonl'); }
export function baselineFile(root) { return path.join(relayDir(root), 'stats', 'baseline.json'); }

async function readJsonl(file) {
  try {
    const text = await fs.readFile(file, 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// REQ-STS-022: i percorsi `--from` sono file o cartelle `.relay/stats`; i file mancanti si ignorano.
async function resolveSources(root, from) {
  if (!from?.length) return [runsFile(root)];
  const files = [];
  for (const source of from) {
    const stat = await fs.stat(source).catch(() => null);
    if (!stat) continue;
    files.push(stat.isDirectory() ? path.join(source, 'runs.jsonl') : source);
  }
  return files;
}

// REQ-STS-020/022: eventi uniti da più file, con i filtri di comando.
export async function loadEvents(root, opts = {}) {
  for (const name of ['model', 'since', 'feature', 'baseline', 'from']) {
    if (opts[name] === true) throw usageError(M.statsMissingValue(name));
  }
  let since = null;
  if (opts.since !== undefined && opts.since !== null) {
    since = Date.parse(opts.since);
    if (!Number.isFinite(since)) throw usageError(M.statsBadSince(opts.since));
  }
  const events = [];
  for (const file of await resolveSources(root, opts.from)) events.push(...(await readJsonl(file)));
  return events.filter((event) => {
    if (opts.feature && event.feature !== opts.feature) return false;
    if (since !== null && Date.parse(event.ts) < since) return false;
    return true;
  });
}

// REQ-STS-030/031: scelta dell'oggetto del summary e scrittura di baseline.json.
export async function importBaseline(root, file, model) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); }
  catch { throw usageError(M.statsBaselineMissing(file)); }
  let list;
  try { list = JSON.parse(text); } catch { throw usageError(M.statsBaselineInvalid); }
  if (!Array.isArray(list)) throw usageError(M.statsBaselineInvalid);
  let entry;
  if (model !== undefined && model !== null) entry = list.find((item) => item?.name === model);
  else if (list.length === 1) entry = list[0];
  else entry = list.find((item) => !(item?.rejected?.length));
  if (!entry) throw usageError(model ? M.statsBaselineNoModel(model) : M.statsBaselineInvalid);
  const baseline = {
    model: entry.name ?? null,
    firstPass: entry.passAt1 ?? null,
    finalPass: entry.passFinal ?? null,
    toolCall: entry.toolCall ?? null,
    genTps: entry.genTps ?? null,
    importedAt: new Date().toISOString(),
  };
  await writeAtomic(baselineFile(root), `${JSON.stringify(baseline, null, 2)}\n`);
  return baseline;
}

export async function readBaseline(root) {
  try { return JSON.parse(await fs.readFile(baselineFile(root), 'utf8')); } catch { return null; }
}

// REQ-STS-020: metriche per chiave `<model>|<server_params_hash>` sugli attempt locali.
export function computeGroups(events) {
  const escalations = new Set(events.filter((event) => event.event === 'escalation' && event.task).map((event) => event.task));
  const verdicts = new Map();
  for (const event of events) {
    if (event.event !== 'review_verdict' || !event.task) continue;
    if (!verdicts.has(event.task)) verdicts.set(event.task, []);
    verdicts.get(event.task).push(event);
  }
  const quotas = events.filter((event) => event.event === 'quota_interruption');
  const cloud = events.filter((event) => event.event === 'attempt' && event.executor === 'cloud' && event.task);

  const groups = new Map();
  for (const event of events) {
    if (event.event !== 'attempt' || event.executor !== 'local' || !event.task) continue;
    const model = event.model ?? null;
    const key = `${model ?? 'predefinito'}|${event.server_params_hash ?? 'nullo'}`;
    if (!groups.has(key)) groups.set(key, { key, model, hash: event.server_params_hash ?? null, tasks: new Map() });
    const group = groups.get(key);
    if (!group.tasks.has(event.task)) group.tasks.set(event.task, []);
    group.tasks.get(event.task).push(event);
  }

  return [...groups.values()].map((group) => {
    const refs = new Set(group.tasks.keys());
    const started = refs.size;
    let firstPass = 0;
    let retryPass = 0;
    let escalated = 0;
    let withVerdict = 0;
    let rejectedFirst = 0;
    const secondsPerTask = [];
    const tokPerS = [];
    for (const [ref, list] of group.tasks) {
      const attempts = [...list];
      if (firstAttempt(attempts)?.passed) firstPass += 1;
      if (attempts.some((item) => item.attempt >= 2 && item.attempt <= 3 && item.passed)) retryPass += 1;
      secondsPerTask.push(attempts.reduce((sum, item) => sum + (Number(item.seconds) || 0), 0));
      for (const item of attempts) if ((item.tokens_out ?? 0) >= 100 && item.tok_per_s != null) tokPerS.push(item.tok_per_s);
      if (escalations.has(ref)) escalated += 1;
      const verdictList = (verdicts.get(ref) ?? []).sort((left, right) => String(left.ts).localeCompare(String(right.ts)));
      if (verdictList.length) {
        withVerdict += 1;
        if ((verdictList[0].blocking ?? 0) > 0) rejectedFirst += 1;
      }
    }
    const cloudAttempts = cloud.filter((item) => refs.has(item.task));
    const withTokens = cloudAttempts.filter((item) => item.tokens_in != null || item.tokens_out != null);
    const approved = [...refs].filter((ref) => (verdicts.get(ref) ?? []).some((item) => item.verdict === 'approve' || (item.blocking ?? 0) === 0)).length;
    const tokenSum = withTokens.reduce((sum, item) => sum + (item.tokens_in ?? 0) + (item.tokens_out ?? 0), 0);
    return {
      key: group.key,
      model: group.model,
      serverParamsHash: group.hash,
      started,
      firstPass: started ? round(firstPass / started) : null,
      retryPass: started ? round(retryPass / started) : null,
      escalationRate: started ? round(escalated / started) : null,
      rejectionRate: withVerdict ? round(rejectedFirst / withVerdict) : null,
      medianSeconds: median(secondsPerTask),
      medianTokPerS: median(tokPerS),
      quotaInterruptions: quotas.filter((item) => (item.model ?? null) === group.model).length,
      cloudTokensPerApproved: approved > 0 && withTokens.length ? round(tokenSum / approved) : null,
    };
  });
}

// REQ-STS-041: ultimi `size` task avviati in locale; niente valutazione sotto la metà.
export function windowStats(events, size) {
  const starts = new Map();
  for (const event of events) {
    if (event.event !== 'attempt' || event.executor !== 'local' || !event.task) continue;
    const ts = String(event.ts ?? '');
    if (!starts.has(event.task) || ts < starts.get(event.task)) starts.set(event.task, ts);
  }
  const ordered = [...starts.entries()].sort((left, right) => left[1].localeCompare(right[1])).map(([ref]) => ref);
  const window = ordered.slice(-size);
  if (window.length < size / 2) return { evaluated: false, started: window.length, firstPassRate: null, escalationRate: null };
  const set = new Set(window);
  const attempts = new Map();
  for (const event of events) {
    if (event.event !== 'attempt' || event.executor !== 'local' || !set.has(event.task)) continue;
    if (!attempts.has(event.task)) attempts.set(event.task, []);
    attempts.get(event.task).push(event);
  }
  let passed = 0;
  for (const ref of window) if (firstAttempt(attempts.get(ref) ?? [])?.passed) passed += 1;
  const escalated = new Set(events.filter((event) => event.event === 'escalation' && set.has(event.task)).map((event) => event.task)).size;
  return { evaluated: true, started: window.length, firstPassRate: round(passed / window.length), escalationRate: round(escalated / window.length) };
}

// REQ-STS-040/042/043: allarme `model_below_expectations` su finestra e baseline.
export async function evaluateAlarms(root, config, opts = {}) {
  const events = opts.events ?? await loadEvents(root);
  const size = config.stats?.window ?? 20;
  const window = windowStats(events, size);
  if (!window.evaluated) return { evaluated: false, alarm: null, window: null };
  const baseline = opts.baseline !== undefined ? opts.baseline : await readBaseline(root);
  const escalationRate = config.stats?.alarms?.escalationRate ?? 0.4;
  const firstPassDrop = config.stats?.alarms?.firstPassDrop ?? 0.2;
  let alarm = null;
  if (window.escalationRate > escalationRate) {
    alarm = { name: 'model_below_expectations', value: window.escalationRate, threshold: escalationRate };
  } else if (baseline?.firstPass != null && window.firstPassRate < round(baseline.firstPass - firstPassDrop)) {
    alarm = { name: 'model_below_expectations', value: window.firstPassRate, threshold: round(baseline.firstPass - firstPassDrop) };
  }
  if (alarm) {
    await recordEvent(root, 'alarm', alarm);
    const actions = config.notify?.includes('file') ? await currentActions(root, config) : [];
    await notify(root, 'model_below_expectations', { message: 'Modello locale sotto le attese: riesegui il benchmark', command: '' }, config, actions);
  } else {
    await notify(root, 'model_below_expectations', { active: false }, config);
  }
  return { evaluated: true, alarm, window };
}

// REQ-STS-001/021: comando `relay stats`.
export async function statsCommand(root, config, opts = {}) {
  if (opts.help) { console.log(M.statsUsage); return { reason: 'help' }; }
  const events = await loadEvents(root, opts);
  if (opts.baseline) await importBaseline(root, opts.baseline, opts.model);
  let groups = computeGroups(events);
  if (opts.model !== undefined && opts.model !== null) groups = groups.filter((group) => group.model === opts.model);
  const baseline = await readBaseline(root);
  const alarms = await evaluateAlarms(root, config, { events, baseline });
  const comparison = baseline && alarms.window && baseline.firstPass != null ? {
    current: alarms.window.firstPassRate,
    baseline: baseline.firstPass,
    delta: round(alarms.window.firstPassRate - baseline.firstPass),
  } : null;
  const result = { groups, baseline, window: alarms.window, comparison, alarm: alarms.alarm, evaluated: alarms.evaluated };
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else console.log(M.statsTable(result));
  return result;
}
