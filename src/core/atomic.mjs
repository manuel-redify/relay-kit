import fs from 'node:fs/promises';
import path from 'node:path';

// REQ-FMT-005: su Windows il temporaneo può restare bloccato per un istante
// (antivirus): pochi tentativi con backoff corto sui codici transitori.
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY', 'EAGAIN']);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function renameWithRetry(tmp, file) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (error) {
      if (attempt >= 3 || !TRANSIENT.has(error?.code)) throw error;
      await delay(10 * attempt);
    }
  }
}

export async function writeAtomic(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, String(content).replaceAll('\r\n', '\n'), 'utf8');
    await renameWithRetry(tmp, file);
  } catch (error) {
    // REQ-FMT-005: al fallimento definitivo il temporaneo non resta orfano.
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
}
