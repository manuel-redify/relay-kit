import fs from 'node:fs/promises';
import path from 'node:path';
import { featureDir, relayDir } from './paths.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { featurePhase, actionsRequired } from './calculations.mjs';
import { readMasters } from './masterplan.mjs';
import { validate } from './validator.mjs';
import { renderPlanTables } from './planTable.mjs';

// Legge una feature con piano, stato e task. Usato da status, approve, next e run.
export async function readFeatures(root) {
  const base = path.join(relayDir(root), 'features');
  let dirs = [];
  try { dirs = (await fs.readdir(base, { withFileTypes: true })).filter((x) => x.isDirectory()); } catch {}
  const result = [];
  for (const d of dirs) {
    const dir = featureDir(root, d.name);
    let plan;
    try { plan = parseFrontmatter(await fs.readFile(path.join(dir, 'PLAN.md'), 'utf8')).data; } catch { continue; }
    let state = null;
    const tasks = [];
    try { state = JSON.parse(await fs.readFile(path.join(dir, 'STATE.json'), 'utf8')); } catch {}
    try {
      for (const name of (await fs.readdir(path.join(dir, 'tasks'))).filter((x) => x.endsWith('.md'))) {
        tasks.push({ ...parseFrontmatter(await fs.readFile(path.join(dir, 'tasks', name), 'utf8')).data, file: name });
      }
    } catch {}
    result.push({ slug: d.name, plan, state, tasks, phase: featurePhase({}, plan, tasks, state) });
  }
  return result;
}

// Azioni richieste correnti (sezione 9.15) per il file ATTENZIONE.md.
export async function currentActions(root, config) {
  // REQ-ALG-124: le tabelle vanno aggiornate prima di validare, altrimenti i fix task
  // appena creati sembrano una tabella desincronizzata.
  await renderPlanTables(root);
  const validation = await validate(root, config);
  const masters = await readMasters(root);
  const features = (await readFeatures(root)).map((feature) => ({
    ...feature,
    masterFeature: masters.flatMap((master) => master.features || []).find((item) => item.slug === feature.slug),
  }));
  return actionsRequired({ validation, masters, features, config });
}
