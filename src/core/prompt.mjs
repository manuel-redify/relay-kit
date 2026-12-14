import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { relayDir } from './paths.mjs';
import { estimateTokens } from '../map/tokens.mjs';
import { unknownPlaceholder, roleMissing, agentsTruncated } from '../cli/messages.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// REQ-PLN-010: ogni segnaposto {{NOME}} del modello va sostituito. Un segnaposto sconosciuto è un errore.
export function substitute(template, variables) {
  return String(template).replace(/\{\{([^{}]+)\}\}/g, (whole, name) => {
    const key = name.trim();
    if (!Object.prototype.hasOwnProperty.call(variables ?? {}, key)) {
      throw Object.assign(new Error(unknownPlaceholder(key)), { code: 'USAGE' });
    }
    return String(variables[key]);
  });
}

// REQ-ALG-080.1: il file del ruolo sta in .relay/roles/<ruolo>.md, poi in roles/<ruolo>.md del pacchetto.
export async function loadRole(root, role) {
  const candidates = [path.join(relayDir(root), 'roles', `${role}.md`), path.join(packageRoot, 'roles', `${role}.md`)];
  for (const file of candidates) {
    try { return await fs.readFile(file, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  throw Object.assign(new Error(roleMissing(role)), { code: 'ENVIRONMENT' });
}

// REQ-ALG-080.2: AGENTS.md della cartella principale, oltre limits.agentsMdMaxTokens si tronca con avviso.
export async function agentsRules(root, limits = {}) {
  let text;
  try { text = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return { text: null, truncated: false }; throw error; }
  const max = limits.agentsMdMaxTokens ?? 1000;
  if (estimateTokens(text) <= max) return { text, truncated: false, limit: max };
  return { text: text.slice(0, max * 4), truncated: true, limit: max };
}

// REQ-ALG-080: le parti del prompt sono ruolo, regole del progetto, contratto e contesto, separate da ---.
export async function composePrompt(root, role, variables, options = {}) {
  const parts = [substitute(await loadRole(root, role), variables)];
  const warnings = [];
  const agents = await agentsRules(root, options.limits);
  if (agents.text !== null) {
    if (agents.truncated) warnings.push(agentsTruncated(agents.limit));
    parts.push(`# Regole del progetto\n\n${agents.text}`);
  }
  if (options.contract) parts.push(String(options.contract).trimEnd());
  if (options.context) parts.push(String(options.context).trimEnd());
  return { text: `${parts.join('\n---\n')}\n`, warnings };
}

// REQ-ALG-082: una sola riga, senza virgolette e senza %.
export function externalMessage(text) {
  return String(text).replace(/["%]/g, ' ').split(/\r?\n/).map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean).join(' ');
}
