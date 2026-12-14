import fs from 'node:fs/promises';
import path from 'node:path';
import { composePrompt, externalMessage } from '../core/prompt.mjs';
import { runOpenCode, quotaHit } from '../integrations/opencode.mjs';
import { extractJson } from '../review/verdict.mjs';
import { estimateTokens } from '../map/tokens.mjs';
import { jsonMissing, jsonInvalid, finalVerdictNotObject, finalVerdictErrors, finalVerdictInvalid } from '../cli/messages.mjs';

// Regole dell'appendice B.3 (verdetto finale).
export function parseFinalVerdict(text) {
  const raw = extractJson(text);
  if (raw === null) return { ok: false, error: jsonMissing };
  let data;
  try { data = JSON.parse(raw); }
  catch (error) { return { ok: false, error: jsonInvalid(error.message) }; }
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: finalVerdictNotObject };
  if (!['approve', 'changes'].includes(data.verdict)) errors.push(finalVerdictErrors.verdictInvalid);
  if (!Array.isArray(data.issues)) errors.push(finalVerdictErrors.issuesList);
  else if (data.verdict === 'changes' && !data.issues.length) errors.push(finalVerdictErrors.changesNeedsIssue);
  for (const issue of Array.isArray(data.issues) ? data.issues : []) {
    if (!['blocking', 'minor'].includes(issue?.severity)) errors.push(finalVerdictErrors.severityInvalid);
  }
  if (data.test_quality !== undefined && !Array.isArray(data.test_quality)) errors.push(finalVerdictErrors.testQualityList);
  if (data.learnings !== undefined && !Array.isArray(data.learnings)) errors.push(finalVerdictErrors.learningsList);
  if (errors.length) return { ok: false, error: errors.join('; ') };
  return {
    ok: true,
    verdict: {
      verdict: data.verdict,
      issues: data.issues,
      test_quality: data.test_quality ?? [],
      learnings: data.learnings ?? [],
    },
  };
}

// REQ-CLS-041: il diff diviso per cartella di primo livello; un gruppo troppo
// grande viene spezzato file per file.
export function splitDiff(diff, maxTokens) {
  const lines = String(diff ?? '').split('\n');
  const files = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith('diff --git')) {
      current = { file: / b\/(.+)$/.exec(line)?.[1] ?? '', lines: [line] };
      files.push(current);
    } else if (current) current.lines.push(line);
  }
  const folderOf = (file) => (file.includes('/') ? file.split('/')[0] : '(radice)');
  const groups = new Map();
  for (const item of files) {
    const folder = folderOf(item.file);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(item);
  }
  const out = [];
  for (const [folder, items] of groups) {
    let chunk = [];
    let tokens = 0;
    for (const item of items) {
      const itemTokens = estimateTokens(item.lines.join('\n'));
      if (chunk.length && tokens + itemTokens > maxTokens) {
        out.push({ folder, diff: chunk.join('\n') });
        chunk = [];
        tokens = 0;
      }
      chunk.push(...item.lines);
      tokens += itemTokens;
    }
    if (chunk.length) out.push({ folder, diff: chunk.join('\n') });
  }
  return out;
}

// Unione dei verdetti dei gruppi: un solo problema bloccante rende changes.
export function mergeVerdicts(verdicts) {
  const issues = verdicts.flatMap((item) => item.issues ?? []);
  const learnings = verdicts.flatMap((item) => item.learnings ?? []);
  const testQuality = verdicts.flatMap((item) => item.test_quality ?? []);
  return {
    verdict: verdicts.some((item) => item.verdict === 'changes') ? 'changes' : 'approve',
    issues,
    learnings,
    test_quality: testQuality,
  };
}

// REQ-CLS-040/041/042: prompt reviewer in modalità final, una richiesta per
// gruppo, parsing con una sola ripetizione.
export async function finalReview({ root, config, cwd, plan, baseCommit, state }) {
  const diffResult = await import('../integrations/git.mjs').then((git) =>
    git.git(cwd, ['diff', `${baseCommit}...HEAD`], { config, allowFail: true }));
  const diff = diffResult.stdout;
  const limit = config.review?.finalMaxDiffTokens ?? 30000;
  const groups = splitDiff(diff, limit);
  const model = config.cloud?.models?.reviewer ?? config.cloud?.models?.developer ?? null;
  const timeoutMs = (config.cloud?.taskTimeoutSeconds ?? 1800) * 1000;
  const criteria = (plan?.acceptance ?? [])
    .map((ac) => `- ${ac.id}: ${ac.text} (verify: ${ac.verify})`).join('\n');
  const verdicts = [];
  let quota = false;
  let runs = 0;

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const context = [
      '## Piano',
      '',
      `- Titolo: ${plan?.title ?? ''}`,
      `- Obiettivo: ${firstParagraph(plan?.body)}`,
      '',
      '## Criteri di accettazione',
      '',
      criteria || '(nessuno)',
      '',
      `## Diff del gruppo ${i + 1}/${groups.length} (${group.folder})`,
      '',
      '```diff',
      group.diff || '(diff vuoto)',
      '```',
      '',
      '## Formato della risposta',
      '',
      'Rispondi solo con JSON secondo lo schema del verdetto finale:',
      '{"verdict":"approve"|"changes","issues":[{"file":"...","problem":"...","fix":"...","severity":"blocking"|"minor"}],"test_quality":[{"file":"...","comment":"..."}],"learnings":["..."]}',
    ].join('\n');
    const composed = await composePrompt(root, 'reviewer',
      { FEATURE: plan?.feature ?? '', TASKS: 'review finale' },
      { limits: config.limits, context });
    const promptFile = path.join(cwd, '.relay-task', 'review.md');
    await fs.mkdir(path.dirname(promptFile), { recursive: true });
    await fs.writeFile(promptFile, composed.text, 'utf8');
    const message = externalMessage('Leggi il file .relay-task/review.md ed esegui le istruzioni');
    const run = await runOpenCode({ config, cwd, model, message, timeoutMs });
    runs += 1;
    if (quotaHit(run.output, run.code, config)) { quota = true; break; }
    let parsed = parseFinalVerdict(run.output);
    if (!parsed.ok) {
      const retry = await runOpenCode({
        config, cwd, model,
        message: externalMessage('Rispondi solo con JSON valido secondo lo schema del verdetto finale'),
        timeoutMs,
      });
      runs += 1;
      if (quotaHit(retry.output, retry.code, config)) { quota = true; break; }
      parsed = parseFinalVerdict(retry.output);
      if (!parsed.ok) {
        // REQ-FMT: dopo il secondo errore il problema bloccante sintetico
        // porta la feature fuori dalla chiusura con il codice 4.
        verdicts.push({
          verdict: 'changes',
          issues: [{
            file: null,
            problem: finalVerdictInvalid(parsed.error),
            fix: 'Riesegui la review finale e produci un JSON valido.',
            severity: 'blocking',
          }],
          learnings: [],
          test_quality: [],
        });
        continue;
      }
    }
    verdicts.push(parsed.verdict);
  }

  return { diff, groups: groups.length, runs, quota, verdict: mergeVerdicts(verdicts) };
}

// Primo paragrafo del corpo del piano (l'obiettivo).
function firstParagraph(body) {
  const text = String(body ?? '').trim();
  if (!text) return '';
  const match = /## Obiettivo\s*\n+([\s\S]*?)(?=\n## |\n*$)/.exec(text);
  const chunk = match ? match[1] : text;
  return chunk.split(/\n\s*\n/)[0].trim().replace(/\s+/g, ' ');
}
