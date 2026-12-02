// REQ-FMT-020: il JSON viene dal primo blocco ```json, in caso contrario dal primo oggetto bilanciato.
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
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['il verdetto deve essere un oggetto'];
  if (!Array.isArray(data.tasks) || !data.tasks.length) return ['tasks deve essere una lista non vuota'];
  for (const item of data.tasks) {
    const label = typeof item?.ref === 'string' && item.ref ? item.ref : '(riferimento mancante)';
    if (typeof item?.ref !== 'string' || !item.ref.trim()) errors.push(`${label}: ref mancante`);
    if (!['approve', 'changes'].includes(item?.verdict)) errors.push(`${label}: verdict non valido`);
    if (!Array.isArray(item?.issues)) errors.push(`${label}: issues deve essere una lista`);
    else if (item.verdict === 'changes' && !item.issues.length) errors.push(`${label}: changes richiede almeno un problema`);
    for (const issue of Array.isArray(item?.issues) ? item.issues : []) {
      if (!['blocking', 'minor'].includes(issue?.severity)) errors.push(`${label}: severity non valida`);
    }
    if (item?.impacted !== undefined && !Array.isArray(item.impacted)) errors.push(`${label}: impacted deve essere una lista`);
    if (item?.learnings !== undefined && !Array.isArray(item.learnings)) errors.push(`${label}: learnings deve essere una lista`);
  }
  return errors;
}

// REQ-FMT-021/022: estrazione e validazione in un solo passaggio.
export function parseVerdict(text) {
  const raw = extractJson(text);
  if (raw === null) return { ok: false, error: 'Nessun oggetto JSON nella risposta' };
  let data;
  try { data = JSON.parse(raw); }
  catch (error) { return { ok: false, error: `JSON non valido: ${error.message}` }; }
  const errors = validateVerdict(data);
  if (errors.length) return { ok: false, error: errors.join('; ') };
  return { ok: true, verdict: data };
}
