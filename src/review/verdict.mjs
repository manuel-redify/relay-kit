// REQ-FMT-020: il JSON viene dal primeiro blocco ```json, in caso contrario dal primo oggetto bilanciato.
import { jsonMissing, jsonInvalid, verdictNotObject, verdictTasksRequired, verdictLabelMissing, verdictItemErrors } from '../cli/messages.mjs';

export function extractJson(text) {
  const source = String(text ?? '');
  const fence = /```json\s*([\s\S]*?)```/i.exec(source);
  if (fence) return fence[1].trim();
  return balancedObject(source);
}

function balancedObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (char === '\\') escape = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// Regole dell'appendice B.2.
export function validateVerdict(data) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [verdictNotObject];
  if (!Array.isArray(data.tasks) || !data.tasks.length) return [verdictTasksRequired];
  for (const item of data.tasks) {
    const label = typeof item?.ref === 'string' && item.ref ? item.ref : verdictLabelMissing;
    if (typeof item?.ref !== 'string' || !item.ref.trim()) errors.push(verdictItemErrors.refMissing(label));
    if (!['approve', 'changes'].includes(item?.verdict)) errors.push(verdictItemErrors.verdictInvalid(label));
    if (!Array.isArray(item?.issues)) errors.push(verdictItemErrors.issuesList(label));
    else if (item.verdict === 'changes' && !item.issues.length) errors.push(verdictItemErrors.changesNeedsIssue(label));
    for (const issue of Array.isArray(item?.issues) ? item.issues : []) {
      if (!['blocking', 'minor'].includes(issue?.severity)) errors.push(verdictItemErrors.severityInvalid(label));
    }
    if (item?.impacted !== undefined && !Array.isArray(item.impacted)) errors.push(verdictItemErrors.impactedList(label));
    if (item?.learnings !== undefined && !Array.isArray(item.learnings)) errors.push(verdictItemErrors.learningsList(label));
  }
  return errors;
}

// REQ-FMT-021/022: estrazione e validazione in un solo passaggio.
export function parseVerdict(text) {
  const raw = extractJson(text);
  if (raw === null) return { ok: false, error: jsonMissing };
  let data;
  try { data = JSON.parse(raw); }
  catch (error) { return { ok: false, error: jsonInvalid(error.message) }; }
  const errors = validateVerdict(data);
  if (errors.length) return { ok: false, error: errors.join('; ') };
  return { ok: true, verdict: data };
}
