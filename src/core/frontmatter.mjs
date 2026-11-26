import YAML from 'yaml';
import fs from 'node:fs/promises';
import { writeAtomic } from './atomic.mjs';
export function parseFrontmatter(text, file = '<testo>') {
  const match = String(text).match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) throw new Error(`Frontmatter YAML mancante: ${file}`);
  try { return { data: YAML.parse(match[1]) ?? {}, body: text.slice(match[0].length), raw: match[1] }; }
  catch (e) { throw new Error(`YAML non valido in ${file}: ${e.message}`); }
}
export async function readFrontmatter(file) { return parseFrontmatter(await fs.readFile(file, 'utf8'), file); }
export async function replaceField(file, field, value) {
  const text = await fs.readFile(file, 'utf8');
  const line = `${field}: ${typeof value === 'string' ? value : YAML.stringify(value).trim()}`;
  const re = new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*$`, 'm');
  const next = re.test(text) ? text.replace(re, line) : text.replace(/^---\n/, `---\n${line}\n`);
  await writeAtomic(file, next);
}
