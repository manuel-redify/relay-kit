import fs from 'node:fs/promises';
import path from 'node:path';
export async function writeAtomic(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, String(content).replaceAll('\r\n', '\n'), 'utf8');
  await fs.rename(tmp, file);
}
