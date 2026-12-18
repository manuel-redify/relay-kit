import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import YAML from 'yaml';
import { relayDir, masterplanDir, featureDir } from '../core/paths.mjs';
import { composePrompt } from '../core/prompt.mjs';
import { schema } from '../core/schema.mjs';
import { validate } from '../core/validator.mjs';
import { writeAtomic } from '../core/atomic.mjs';
import { createUi } from '../core/ui.mjs';
import { parseFrontmatter } from '../core/frontmatter.mjs';
import { renderPlanTables, taskSection } from '../core/planTable.mjs';
import { readMasters } from '../core/masterplan.mjs';
import { scan, isSource } from '../map/scan.mjs';
import { mapCommand } from './map.mjs';
import { assertModelReference } from '../integrations/opencode.mjs';
import { logExternal, logExternalStart } from './verbose.mjs';
import * as M from './messages.mjs';

const NESSUNO = 'nessuno';
const MODES = new Set(['print', 'interactive']);
const usageError = (message) => Object.assign(new Error(message), { code: 'USAGE' });
const normalize = (root, target) => path.relative(root, target).split(path.sep).join('/');
const listValue = (items) => (items.length ? items.join(', ') : NESSUNO);

function slugify(name) {
  return path.basename(name).replace(/\.[^.]+$/, '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// REQ-ALG-121: SHA-256 del contenuto concatenato dei file in sources.
async function sourcesHash(root, sources) {
  const hash = crypto.createHash('sha256');
  for (const source of sources) hash.update(await fs.readFile(path.join(root, source)));
  return hash.digest('hex');
}

async function optionalFile(root, ...segments) {
  const file = path.join(root, ...segments);
  try { await fs.access(file); return normalize(root, file); } catch { return NESSUNO; }
}

async function activeFeatures(root) {
  const slugs = new Set();
  for (const master of await readMasters(root)) for (const feature of master?.features || []) if (!feature.closed) slugs.add(feature.slug);
  try {
    const entries = await fs.readdir(path.join(relayDir(root), 'features'), { withFileTypes: true });
    for (const entry of entries) if (entry.isDirectory()) slugs.add(entry.name);
  } catch {}
  return [...slugs].sort();
}

function gatesText(gates) {
  const rows = Object.entries(gates || {}).filter(([, value]) => typeof value === 'string' && value.trim()).map(([name, value]) => `${name}: ${value}`);
  return rows.length ? rows.join('\n') : NESSUNO;
}

// REQ-PLN-001.6 e REQ-PLN-003.4: la mappa non ferma il comando.
async function runMap(root, config) {
  if (!scan(root, isSource).some((file) => file.code)) return { ran: false, ok: true };
  try { await mapCommand(root, config, undefined, [], { silent: true }); return { ran: true, ok: true }; }
  catch (error) { return { ran: true, ok: false, error: error.message }; }
}

// REQ-PLN-021: cloud.plannerCommand con i segnaposto {model}, {promptFile} e {cwd}.
function launchPlanner(root, config, promptFile) {
  const template = String(config.cloud.plannerCommand);
  // REQ-ALG-084: il modello entra nel comando solo con il segnaposto {model}.
  const model = config.cloud?.models?.planner ?? '';
  if (template.includes('{model}')) assertModelReference(model);
  const command = template
    .replaceAll('{model}', String(model))
    .replaceAll('{promptFile}', promptFile)
    .replaceAll('{cwd}', root);
  return new Promise((resolve, reject) => {
    logExternalStart(command);
    const started = Date.now();
    const child = spawn(command, { cwd: root, shell: true, stdio: 'inherit' });
    child.on('error', (error) => reject(Object.assign(new Error(M.plannerStartFailed(error.message)), { code: 'ENVIRONMENT' })));
    child.on('close', (code) => { logExternal(command, (Date.now() - started) / 1000, code ?? 0); resolve(code ?? 0); });
  });
}

// REQ-PLN-020 e REQ-PLN-021: scrive sempre il prompt, poi avvia o stampa.
async function deliver(root, config, opts, command, slug, text) {
  const promptFile = path.join(relayDir(root), 'prompts', `${command}-${slug}.md`);
  await writeAtomic(promptFile, text);
  let mode = opts.mode ?? 'print';
  if (mode === 'interactive' && !config.cloud?.plannerCommand) {
    console.error(M.warning(M.planNoPlanner));
    mode = 'print';
  }
  const exitCode = mode === 'interactive' ? await launchPlanner(root, config, promptFile) : 0;
  return { promptFile, mode, session: mode === 'interactive', exitCode };
}

function report(result, opts) {
  const ui = createUi({ stream: process.stdout, noColor: !!opts['no-color'], env: process.env });
  if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
  if (result.unchanged) { console.log(M.planUnchanged); return; }
  if (result.map && !result.map.ok) console.error(M.warning(M.planMapFailed(result.map.error)));
  for (const warning of result.warnings || []) console.error(M.warning(warning));
  if (!result.session) { console.log(M.planPrintInstructions(result.promptFile, result.validate, result.approve)); return; }
  if (result.exitCode) console.error(M.warning(M.planSessionFailed(result.exitCode)));
  for (const issue of result.validation) {
    const label = ui.paint(M.issueLabel(issue.level), issue.level === 'error' ? 'red' : 'yellow');
    console.log(M.issueLine(issue, label));
  }
  const errors = result.validation.filter((issue) => issue.level === 'error').length;
  const warnings = result.validation.filter((issue) => issue.level === 'warning').length;
  console.log(M.totalsLine(errors, warnings));
  console.log(result.approve);
}

function checkMode(opts) {
  const mode = opts.mode ?? 'print';
  if (!MODES.has(mode)) throw usageError(M.planBadMode(mode));
  return mode;
}

async function readMaster(file) {
  try { return { exists: true, data: YAML.parse(await fs.readFile(file, 'utf8')) }; }
  catch (error) { if (error.code === 'ENOENT') return { exists: false, data: null }; return { exists: true, data: null }; }
}

// REQ-PLN-002: dopo la sessione nessuna feature chiusa o con cartella può essere tolta.
async function assertFeaturesKept(root, file, before) {
  const keep = [];
  for (const feature of before?.features || []) {
    if (feature.closed) { keep.push(feature.slug); continue; }
    try { await fs.access(path.join(featureDir(root, feature.slug), 'PLAN.md')); keep.push(feature.slug); } catch {}
  }
  let after;
  try { after = YAML.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { throw new Error(M.planMasterUnreadable(normalize(root, file), error.message)); }
  for (const slug of keep) if (!(after?.features || []).some((feature) => feature.slug === slug)) throw new Error(M.planFeatureRemoved(slug));
}

async function planPrd(root, config, files, opts) {
  if (!files.length) throw usageError(M.planMissingFiles);
  const sources = [];
  for (const file of files) {
    const target = path.resolve(root, file);
    try { await fs.access(target); } catch { throw new Error(M.planFileMissing(file)); }
    sources.push(normalize(root, target));
  }
  const hash = await sourcesHash(root, sources);
  const prd = opts.prd || slugify(files[0]);
  if (!/^[a-z0-9-]+$/.test(prd)) throw usageError(M.planBadSlug(prd));

  const masterFile = path.join(masterplanDir(root), `${prd}.yaml`);
  const previous = await readMaster(masterFile);
  if (previous.data && previous.data.hash === hash && !opts.force) {
    return { command: 'plan-prd', prd, unchanged: true, hash };
  }

  const master = { prd, title: previous.data?.title || slugify(files[0]), sources, hash, status: 'draft' };
  if (previous.data?.features) master.features = previous.data.features;
  await writeAtomic(masterFile, YAML.stringify(master));

  const map = await runMap(root, config);
  const variables = {
    PRD_PATHS: listValue(sources),
    PRD_SLUG: prd,
    MASTERPLAN_PATH: normalize(root, masterFile),
    PREVIOUS_MASTERPLAN: previous.exists ? normalize(root, masterFile) : NESSUNO,
    KNOWLEDGE_PATH: await optionalFile(root, 'docs', 'knowledge.md'),
    MAP_INDEX_PATH: await optionalFile(root, '.relay', 'codemap', 'index.md'),
    SCHEMA_MASTERPLAN: schema('masterplan'),
    ACTIVE_FEATURES: listValue(await activeFeatures(root)),
  };
  const { text, warnings } = await composePrompt(root, 'plan-prd', variables, { limits: config.limits });
  const delivery = await deliver(root, config, opts, 'plan-prd', prd, text);
  const result = { command: 'plan-prd', prd, hash, sources, map, ...delivery, promptFile: normalize(root, delivery.promptFile), warnings };
  result.validate = `relay validate ${prd}`;
  result.approve = M.planApprove(prd);

  if (delivery.session) {
    await assertFeaturesKept(root, masterFile, previous.data);
    result.validation = await validate(root, config, prd);
  }
  return result;
}

async function briefOf(root, opts) {
  if (opts.brief && opts['brief-file']) throw usageError(M.planBriefBoth);
  if (opts['brief-file']) {
    const file = path.resolve(root, opts['brief-file']);
    try { return await fs.readFile(file, 'utf8'); } catch { throw new Error(M.planFileMissing(opts['brief-file'])); }
  }
  return opts.brief;
}

async function planFeature(root, config, slug, opts) {
  if (!slug) throw usageError(M.planUsage);
  if (!/^[a-z0-9-]+$/.test(slug)) throw usageError(M.planBadSlug(slug));
  const brief = await briefOf(root, opts);

  // REQ-PLN-003.1: masterplan approvato, oppure brief.
  const masters = opts.prd ? (await readMasters(root)).filter((master) => master.prd === opts.prd) : await readMasters(root);
  const approved = masters.find((master) => master.status === 'approved' && (master.features || []).some((feature) => feature.slug === slug));
  if (!approved && !brief) throw new Error(M.planNoApproval(slug));
  const entry = approved?.features.find((feature) => feature.slug === slug);
  const prd = approved?.prd;

  const dir = featureDir(root, slug);
  const planFile = path.join(dir, 'PLAN.md');
  let exists = false;
  try { await fs.access(planFile); exists = true; } catch {}
  if (exists && !opts.replan) throw new Error(M.planFeatureExists(slug));
  if (exists) {
    const current = parseFrontmatter(await fs.readFile(planFile, 'utf8'), planFile).data;
    if (current.status !== 'draft') throw new Error(M.planReplanNeedsDraft(slug));
  }
  if (!exists) {
    await fs.mkdir(path.join(dir, 'tasks'), { recursive: true });
    const title = entry?.title || slug;
    const lines = ['---', `feature: ${slug}`];
    if (prd) lines.push(`prd: ${prd}`);
    lines.push(`title: ${JSON.stringify(title)}`, 'status: draft', 'acceptance: []', '---', '', '## Obiettivo', '', 'Da definire dal planner.', '', taskSection([]), '');
    await writeAtomic(planFile, lines.join('\n'));
  }

  const map = await runMap(root, config);
  const variables = {
    FEATURE_SLUG: slug,
    FEATURE_DIR: normalize(root, dir),
    MASTERPLAN_ENTRY: entry ? YAML.stringify(entry).trimEnd() : 'nessuna',
    BRIEF: brief ?? NESSUNO,
    KNOWLEDGE_PATH: await optionalFile(root, 'docs', 'knowledge.md'),
    MAP_INDEX_PATH: await optionalFile(root, '.relay', 'codemap', 'index.md'),
    MAP_SHOW_COMMAND: 'relay map show <parole>',
    SCHEMA_PLAN: schema('plan'),
    SCHEMA_TASK: schema('task'),
    LIMITS: JSON.stringify(config.limits ?? {}, null, 2),
    CLOUD_ONLY_PATTERNS: listValue(config.cloudOnlyPatterns ?? []),
    GATES: gatesText(config.gates),
  };
  const { text, warnings } = await composePrompt(root, 'plan', variables, { limits: config.limits });
  const delivery = await deliver(root, config, opts, 'plan', slug, text);
  const result = { command: 'plan', feature: slug, prd: prd ?? null, map, ...delivery, promptFile: normalize(root, delivery.promptFile), warnings };
  result.validate = `relay validate ${slug}`;
  result.approve = M.planApprove(slug);
  if (delivery.session) {
    // REQ-PLN-023: la sezione ## Task è scritta da relay prima di validare.
    await renderPlanTables(root, slug);
    result.validation = await validate(root, config, slug);
  }
  return result;
}

// Sezione 10.10: plan-prd e plan preparano e avviano la sessione del planner e controllano il risultato.
export async function planCommand(root, config, command, arg, rest, opts) {
  if (opts.help) { console.log(command === 'plan' ? M.planUsage : M.planPrdUsage); return; }
  checkMode(opts);
  const result = command === 'plan'
    ? await planFeature(root, config, arg, opts)
    : await planPrd(root, config, [arg, ...rest].filter((value) => value !== undefined), opts);
  report(result, opts);
  if (result.session && result.validation?.some((issue) => issue.level === 'error')) process.exitCode = 1;
}
