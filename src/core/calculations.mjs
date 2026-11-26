export const STATES = ['todo', 'running', 'paused', 'escalate', 'merged', 'approved', 'needs_update'];
const PRIORITY = { high: 0, normal: 1, low: 2 };

export function dependencySatisfied(id, tasks) {
  const task = tasks.find((item) => String(item.id) === String(id));
  return Boolean(task) && (task.risk === 'high' ? task.status === 'approved' : ['merged', 'approved'].includes(task.status));
}

export function dependencyReasons(task, tasks) {
  return (task.depends_on ?? []).filter((id) => !dependencySatisfied(id, tasks));
}

export function featurePhase(feature, plan, tasks = [], state) {
  if (feature?.closed) return 'chiusa';
  if (!plan) return 'da_pianificare';
  if (['closing', 'ready_to_merge'].includes(state?.phase)) return 'in_chiusura';
  if (plan.status === 'draft') return 'piano_da_approvare';
  return tasks.length > 0 && tasks.every((task) => task.status === 'approved') ? 'pronta_per_chiusura' : 'in_esecuzione';
}

export function backlog(features) {
  return features.flatMap((feature) => feature.tasks ?? []).filter((task) => task.status === 'merged').length;
}

export function executable(task, feature, tasks, config, executor = 'local', allFeatures = [feature]) {
  const reasons = [];
  const local = executor === 'local';
  const cloudState = ['escalate', 'paused'].includes(task.status) || (['todo', 'needs_update'].includes(task.status) && task.executor === 'cloud');
  if (local && !['todo', 'needs_update'].includes(task.status)) reasons.push('stato non eseguibile');
  if (!local && !cloudState) reasons.push('stato o executor non cloud');
  if (local && task.executor !== 'local') reasons.push('executor non locale');
  if (task.needs_human) reasons.push('richiede intervento umano');
  if (dependencyReasons(task, tasks).length) reasons.push('dipendenze non soddisfatte');
  if (local && feature.plan?.status !== 'approved') reasons.push('piano non approvato');
  if (local && backlog(allFeatures) >= config.backlogCap) reasons.push('backlog pieno');
  return { ok: reasons.length === 0, reasons };
}

function dependentCount(id, tasks, seen = new Set()) {
  return tasks.filter((task) => (task.depends_on ?? []).some((dependency) => String(dependency) === String(id))).reduce((count, task) => {
    if (seen.has(String(task.id))) return count;
    seen.add(String(task.id));
    return count + 1 + dependentCount(task.id, tasks, seen);
  }, 0);
}

export function orderTasks(tasks, allTasks = tasks) {
  return [...tasks].sort((left, right) => {
    const compare = (a, b) => a - b;
    return compare(left.kind === 'fix' ? 0 : 1, right.kind === 'fix' ? 0 : 1)
      || compare(PRIORITY[left.priority ?? 'normal'], PRIORITY[right.priority ?? 'normal'])
      || compare(dependentCount(right.id, allTasks), dependentCount(left.id, allTasks))
      || compare(PRIORITY[left.featurePriority ?? 'normal'], PRIORITY[right.featurePriority ?? 'normal'])
      || compare(Number(left.id), Number(right.id));
  });
}

function active(feature) {
  return ['in_esecuzione', 'pronta_per_chiusura', 'in_chiusura'].includes(feature.phase);
}

export function actionsRequired({ validation = [], masters = [], features = [], config = { backlogCap: 8 } }) {
  if (validation.some((item) => item.level === 'error')) return [{ text: 'Correggi gli errori di validazione', command: 'relay validate' }];
  const actions = [];
  for (const master of masters) if (master.status === 'draft' && master.features?.length) actions.push({ text: 'Approva il masterplan', command: `relay approve ${master.prd}` });
  for (const feature of features) {
    const phase = feature.phase ?? featurePhase(feature.masterFeature ?? {}, feature.plan, feature.tasks, feature.state);
    if (phase === 'piano_da_approvare') actions.push({ text: 'Approva il piano', command: `relay approve ${feature.slug}` });
    for (const task of feature.tasks ?? []) if (task.needs_human) actions.push({ text: 'Intervieni sul task', command: `relay resume ${feature.slug}/${String(task.id).padStart(3, '0')}` });
    if (phase === 'pronta_per_chiusura') actions.push({ text: 'Chiudi la feature', command: `relay close ${feature.slug}` });
    if (phase === 'in_chiusura' && feature.state?.phase === 'closing') actions.push({ text: 'Leggi il report e approva i learnings', command: `relay close ${feature.slug} --approve` });
    if (phase === 'in_chiusura' && feature.state?.phase === 'ready_to_merge') actions.push({ text: 'Fai il merge e termina la chiusura', command: `relay close ${feature.slug} --finish` });
  }
  if (backlog(features) >= config.backlogCap) actions.push({ text: 'Backlog di review pieno', command: 'relay review' });
  const cloud = features.some((feature) => (feature.tasks ?? []).some((task) => executable(task, feature, feature.tasks, config, 'cloud', features).ok));
  const local = features.some((feature) => (feature.tasks ?? []).some((task) => executable(task, feature, feature.tasks, config, 'local', features).ok));
  if (cloud) actions.push({ text: 'Esegui il passaggio cloud', command: 'relay review' });
  if (local) actions.push({ text: 'Esegui il ciclo locale', command: 'relay run' });
  if (!cloud && !local && features.some((feature) => (feature.tasks ?? []).some((task) => task.status === 'todo' && dependencyReasons(task, feature.tasks).length))) actions.push({ text: 'In attesa del passaggio cloud', command: 'relay review' });
  if (!features.some(active)) for (const master of masters) for (const feature of master.features ?? []) if (!feature.closed && !(feature.depends_on ?? []).some((dependency) => !master.features.some((item) => item.slug === dependency && item.closed))) actions.push({ text: 'Pianifica la feature', command: `relay plan ${feature.slug}` });
  for (const master of masters) if (master.features?.length && master.features.every((feature) => feature.closed)) actions.push({ text: 'Chiudi il PRD', command: `relay close-prd ${master.prd}` });
  return actions.length ? actions : [{ text: 'Nessuna azione richiesta', command: '' }];
}
