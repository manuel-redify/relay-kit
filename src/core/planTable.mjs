import fs from 'node:fs/promises';
import path from 'node:path';
import { featureDir } from './paths.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { writeAtomic } from './atomic.mjs';

// REQ-PLN-023: la sezione ## Task di PLAN.md è generata da relay dai frontmatter dei task.
export const TASKS_BEGIN = '<!-- relay:tasks:begin -->';
export const TASKS_END = '<!-- relay:tasks:end -->';

// Una sezione `## name` va dalla sua intestazione alla prossima intestazione di livello 1 o 2.
const taskSectionRe = /^##[ \t]+Task[ \t]*\r?\n[\s\S]*?(?=^#{1,2}[ \t]+|(?![\s\S]))/gm;
const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
const list = (values) => (Array.isArray(values) ? values.map(cell).filter(Boolean).join(', ') : '');
const normId = (id) => String(id ?? '').padStart(3, '0');

// Id delle righe della tabella: la prima cella di ogni riga della sezione.
export function tableRowIds(text) {
  const section = /^##[ \t]+Task[ \t]*\r?\n([\s\S]*?)(?=^#{1,2}[ \t]+|(?![\s\S]))/m.exec(String(text ?? ''));
  if (!section) return null;
  return new Set([...section[1].matchAll(/^\|[ \t]*(\d+)[ \t]*\|/gm)].map((m) => normId(m[1])));
}

export function taskSection(tasks) {
  const rows = [...(tasks || [])].sort((a, b) => Number(normId(a.id)) - Number(normId(b.id)));
  const table = rows.length
    ? [
      '| Id | Titolo | Esecutore | Rischio | Dipende da | File | Criteri |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...rows.map((t) => `| ${cell(normId(t.id))} | ${cell(t.title)} | ${cell(t.executor)} | ${cell(t.risk || 'normal')} | ${list(t.depends_on)} | ${list(t.files)} | ${list(t.covers)} |`),
    ].join('\n')
    : '_Nessun task._';
  return ['## Task', '', TASKS_BEGIN, table, TASKS_END].join('\n');
}

// Rimuove ogni sezione `## Task` esistente e aggiunge quella generata in fondo.
export function renderPlanBody(body, tasks) {
  const stripped = String(body ?? '').replace(taskSectionRe, '').replace(/\s+$/, '');
  return stripped ? `${stripped}\n\n${taskSection(tasks)}\n` : `${taskSection(tasks)}\n`;
}

// REQ-ALG-124: riscrive la sezione ## Task di ogni feature. Restituisce i slug modificati.
export async function renderPlanTables(root, scope) {
  const relay = path.join(root, '.relay', 'features');
  let entries = [];
  try { entries = (await fs.readdir(relay, { withFileTypes: true })).filter((entry) => entry.isDirectory()); } catch { return []; }
  const changed = [];
  for (const entry of entries) {
    if (scope && entry.name !== scope) continue;
    const planFile = path.join(featureDir(root, entry.name), 'PLAN.md');
    let text;
    try { text = await fs.readFile(planFile, 'utf8'); } catch { continue; }
    let parsed;
    try { parsed = parseFrontmatter(text, planFile); } catch { continue; }
    const tasks = [];
    try {
      const names = (await fs.readdir(path.join(featureDir(root, entry.name), 'tasks'))).filter((name) => name.endsWith('.md')).sort();
      for (const name of names) {
        try { tasks.push(parseFrontmatter(await fs.readFile(path.join(featureDir(root, entry.name), 'tasks', name), 'utf8')).data); } catch { /* un task illeggibile è un errore di validate */ }
      }
    } catch { /* nessuna cartella tasks */ }
    const next = text.slice(0, text.length - parsed.body.length) + renderPlanBody(parsed.body, tasks);
    if (next !== text) { await writeAtomic(planFile, next); changed.push(entry.name); }
  }
  return changed;
}
