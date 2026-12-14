import YAML from 'yaml';
import fs from 'node:fs/promises';
import { writeAtomic } from './atomic.mjs';
import { frontmatterMissing, frontmatterInvalid } from '../cli/messages.mjs';
export function parseFrontmatter(text, file = '<testo>') {
  const match = String(text).match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) throw new Error(frontmatterMissing(file));
  try { return { data: YAML.parse(match[1]) ?? {}, body: text.slice(match[0].length), raw: match[1] }; }
  catch (e) { throw new Error(frontmatterInvalid(file, e.message)); }
}
export async function readFrontmatter(file) { return parseFrontmatter(await fs.readFile(file, 'utf8'), file); }
export async function replaceField(file, field, value) {
  const text = await fs.readFile(file, 'utf8');
  // Un valore complesso (mappa o lista) va sulle righe successive, indentato.
  const line = value !== null && typeof value === 'object'
    ? `${field}:\n${YAML.stringify(value).trimEnd().split('\n').map((row) => `  ${row}`).join('\n')}`
    : `${field}: ${typeof value === 'string' ? value : YAML.stringify(value).trim()}`;
  // Il valore vecchio può essere multi-riga (un lease è una mappa): le righe indeterminate seguono il campo.
  const re = new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*(?:\\n[ \\t]+.*)*`, 'm');
  const next = re.test(text) ? text.replace(re, () => line) : text.replace(/^---\n/, `---\n${line}\n`);
  await writeAtomic(file, next);
}
