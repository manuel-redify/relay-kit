import fs from 'node:fs/promises';
import path from 'node:path';
import { featureDir } from '../core/paths.mjs';
import { writeAtomic } from '../core/atomic.mjs';

const padded = (id) => String(id).padStart(3, '0');
const normalize = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');

// Prossimo id numerico tra i file di task della feature.
export async function nextTaskId(dir) {
  const names = await fs.readdir(path.join(dir, 'tasks')).catch(() => []);
  let max = 0;
  for (const name of names) {
    const id = Number.parseInt(name, 10);
    if (Number.isFinite(id)) max = Math.max(max, id);
  }
  return max + 1;
}

// REQ-CLS-021.3/4: percorsi trovati nell'uscita che esistono nel diff, poi i file
// modificati dalla feature (al massimo 10), poi i file dei task.
export function fixFiles(candidates, fallbacks = []) {
  const clean = (list, cap) => {
    const files = [...new Set((list ?? []).filter(Boolean).map(normalize))]
      .filter((file) => !path.isAbsolute(file) && !file.split(/[\\/]/).includes('..'));
    return cap ? files.slice(0, cap) : files;
  };
  const found = clean(candidates);
  if (found.length) return found;
  for (const list of fallbacks) {
    const files = clean(list, 10);
    if (files.length) return files;
  }
  return ['PLAN.md'];
}

// REQ-CLS-021/031/042: un fix task con i campi richiesti e il corpo a sezioni.
export async function writeCloseFix({
  root, slug, source, suffix, title, objective, problem, output,
  testCmd, files, otherFiles = [], covers, acceptance,
}) {
  const dir = featureDir(root, slug);
  const id = await nextTaskId(dir);
  const frontmatter = [
    '---',
    `id: ${id}`,
    `feature: ${slug}`,
    `title: ${JSON.stringify(String(title).slice(0, 120))}`,
    'status: todo',
    'executor: cloud',
    'kind: fix',
    'priority: high',
    `source: ${source}`,
    ...(covers?.length ? [`covers: [${covers.join(', ')}]`] : []),
    `files: [${files.map((file) => JSON.stringify(file)).join(', ')}]`,
    ...(testCmd ? [`test_cmd: ${JSON.stringify(String(testCmd))}`] : []),
    'attempts: 0',
    'quota_interruptions: 0',
    'review_rounds: 0',
    'needs_human: false',
    '---',
  ];
  const body = [
    '## Obiettivo',
    '',
    objective,
    '',
    '## Contesto',
    '',
    problem,
    '',
    ...(output ? ['```', String(output).trimEnd(), '```', ''] : []),
    '## Accettazione',
    '',
    acceptance ?? (testCmd ? `\`${testCmd}\` verde e il problema è risolto.` : 'Il problema è risolto.'),
    '',
    '## Fuori scope',
    '',
    ...(otherFiles.length ? otherFiles.map((file) => `- ${file}`) : ['- nessun altro file']),
  ];
  const file = `${padded(id)}-fix-${suffix}.md`;
  await writeAtomic(path.join(dir, 'tasks', file), `${frontmatter.join('\n')}\n\n${body.join('\n')}\n`);
  return { id, file };
}
