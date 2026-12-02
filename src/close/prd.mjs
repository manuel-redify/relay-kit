import fs from 'node:fs/promises';
import path from 'node:path';
import { masterplanDir, featureDir } from '../core/paths.mjs';
import { readMasters, renderIndexes } from '../core/masterplan.mjs';
import { recordEvent } from '../core/events.mjs';
import * as M from '../cli/messages.mjs';

// REQ-CPR-001: tutte le feature chiuse e senza cartella, altrimenti codice 1.
export async function closePrd(root, config, prd, opts = {}) {
  if (!prd) throw Object.assign(new Error(M.closePrdMissing), { code: 'USAGE' });
  const masters = await readMasters(root);
  const master = masters.find((item) => item.prd === prd);
  if (!master) throw new Error(M.closePrdUnknown(prd));

  const features = master.features ?? [];
  const open = features.filter((item) => !item.closed).map((item) => item.slug);
  const folders = [];
  for (const item of features) {
    const dir = featureDir(root, item.slug);
    if (await fs.stat(path.join(dir, 'PLAN.md')).then(() => true).catch(() => false)) folders.push(item.slug);
  }
  if (open.length || folders.length) {
    throw new Error(M.closePrdNotReady(open, folders));
  }

  const yamlFile = path.join(masterplanDir(root), `${prd}.yaml`);
  const mdFile = path.join(masterplanDir(root), `${prd}.md`);
  if (opts.dryRun) {
    const message = M.closePrdDryRun([path.relative(root, yamlFile), path.relative(root, mdFile)]);
    if (opts.json) console.log(JSON.stringify({ prd, wouldDelete: [yamlFile, mdFile], dryRun: true }, null, 2));
    else console.log(message);
    return { prd, closed: features.length, dryRun: true };
  }

  await fs.rm(yamlFile, { force: true });
  await fs.rm(mdFile, { force: true });
  await renderIndexes(root, []);
  await recordEvent(root, 'prd_closed', { feature: null, prd, features: features.length });

  const summary = { prd, closed: features.length };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else console.log(M.closePrdDone(prd, features.length));
  return summary;
}
