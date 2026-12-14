import fs from 'node:fs/promises';
import path from 'node:path';
import { composePrompt, externalMessage } from '../core/prompt.mjs';
import { runOpenCode, quotaHit } from '../integrations/opencode.mjs';
import { extractJson } from '../review/verdict.mjs';
import { jsonMissing, jsonInvalid, distillNotObject, distillItemsList, distillItemsRange, distillItemNoText, distillDestinationInvalid, distillInvalid } from '../cli/messages.mjs';

// REQ-CLS-050: le sezioni `## Scoperte` dei file di task.
export function scoperteOf(text) {
  const match = /^## Scoperte\s*$/m.exec(text);
  if (!match) return [];
  const rest = String(text).slice(match.index + match[0].length);
  const next = /^## /m.exec(rest);
  const section = next ? rest.slice(0, next.index) : rest;
  return section.split(/\r?\n/).map((line) => line.trim().replace(/^[-*]\s*/, '')).filter(Boolean);
}

// REQ-CLS-050: learnings.jsonl, sezioni Scoperte e learnings del verdetto finale.
export async function collectLearnings(dir, finalLearnings = []) {
  const texts = [];
  try {
    const raw = await fs.readFile(path.join(dir, 'learnings.jsonl'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (row.text) texts.push(String(row.text));
      } catch { /* riga non valida: la salto */ }
    }
  } catch { /* nessun file */ }
  const names = await fs.readdir(path.join(dir, 'tasks')).catch(() => []);
  for (const name of names.filter((item) => item.endsWith('.md'))) {
    const text = await fs.readFile(path.join(dir, 'tasks', name), 'utf8').catch(() => '');
    texts.push(...scoperteOf(text));
  }
  for (const item of finalLearnings ?? []) if (item) texts.push(String(item));
  return [...new Set(texts.map((text) => text.trim()).filter(Boolean))];
}

// Regole dell'appendice B.4: da 3 a 10 voci oppure la lista vuota.
export function parseDistill(text) {
  const raw = extractJson(text);
  if (raw === null) return { ok: false, error: jsonMissing };
  let data;
  try { data = JSON.parse(raw); }
  catch (error) { return { ok: false, error: jsonInvalid(error.message) }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: distillNotObject };
  if (!Array.isArray(data.items)) return { ok: false, error: distillItemsList };
  const items = data.items;
  if (items.length && (items.length < 3 || items.length > 10)) {
    return { ok: false, error: distillItemsRange(items.length) };
  }
  for (const item of items) {
    if (typeof item?.text !== 'string' || !item.text.trim()) return { ok: false, error: distillItemNoText };
    if (!['knowledge', 'agents'].includes(item.destination)) {
      return { ok: false, error: distillDestinationInvalid(String(item.destination)) };
    }
  }
  return { ok: true, items };
}

// REQ-CLS-050/051/052: prompt reviewer in modalità distill, una sola ripetizione,
// poi lista vuota con avviso. Con nessun learnings il passo è saltato.
export async function distillLearnings({ root, config, cwd, slug, dir, finalLearnings }) {
  const learnings = await collectLearnings(dir, finalLearnings);
  if (!learnings.length) return { items: [], warning: null, runs: 0, quota: false, skipped: true };

  const context = [
    '## Modalità', '', 'distill', '',
    '## Learnings raccolti', '',
    ...learnings.map((text) => `- ${text}`),
    '',
    '## Formato della risposta', '',
    'Rispondi solo con JSON secondo lo schema della distillazione:',
    '{"items":[{"text":"...","destination":"knowledge"|"agents"}]}',
    'Da 3 a 10 voci, oppure {"items":[]}.',
  ].join('\n');
  const composed = await composePrompt(root, 'reviewer',
    { FEATURE: slug, TASKS: 'distillazione' },
    { limits: config.limits, context });
  const promptFile = path.join(cwd, '.relay-task', 'distill.md');
  await fs.mkdir(path.dirname(promptFile), { recursive: true });
  await fs.writeFile(promptFile, composed.text, 'utf8');

  const message = externalMessage('Leggi il file .relay-task/distill.md ed esegui le istruzioni');
  const model = config.cloud?.models?.reviewer ?? config.cloud?.models?.developer ?? null;
  const timeoutMs = (config.cloud?.taskTimeoutSeconds ?? 1800) * 1000;
  const run = await runOpenCode({ config, cwd, model, message, timeoutMs });
  if (quotaHit(run.output, run.code, config)) return { items: [], warning: null, runs: 1, quota: true };
  let parsed = parseDistill(run.output);
  let runs = 1;
  if (!parsed.ok) {
    const retry = await runOpenCode({
      config, cwd, model,
      message: externalMessage('Rispondi solo con JSON valido secondo loschema della distillazione'),
      timeoutMs,
    });
    runs += 1;
    if (quotaHit(retry.output, retry.code, config)) return { items: [], warning: null, runs, quota: true };
    parsed = parseDistill(retry.output);
  }
  if (!parsed.ok) {
    return {
      items: [],
      warning: distillInvalid(parsed.error),
      runs,
      quota: false,
    };
  }
  return { items: parsed.items, warning: null, runs, quota: false };
}
