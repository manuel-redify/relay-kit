import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// REQ-NFR-005: tutti i messaggi per l'utente stanno in src/cli/messages.mjs.
// Regola: in ogni altro modulo src/** non devono esserci letterali (con parole)
// passati a console.*, new Error, environment, usageError, warnings.push,
// reasons.push o errors.push. Restano fuori i corpi dei documenti generati
// (mappa, masterplan, prompt, fix, report), gli identificatori dati (fasi,
// eventi) e i comandi shell: non sono messaggi per l'utente.
async function sourceFiles(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await sourceFiles(file, out);
    else if (entry.name.endsWith('.mjs')) out.push(file);
  }
  return out;
}

const CALL = /(?:console\.(?:log|error|warn|info)|new Error|environment|usageError|warnings\.push|reasons\.push|errors\.push)\s*\(\s*([`'])/g;

function literalWords(literal) {
  // togli le interpolazioni ${...} e cerca parole vere
  return /[A-Za-zÀ-ÿ]{2,}/.test(literal.replace(/\$\{[^}]*\}/g, ''));
}

test('REQ-NFR-005: nessun messaggio utente fuori da messages.mjs', async () => {
  const root = path.resolve('src');
  const files = await sourceFiles(root);
  const offenders = [];
  for (const file of files) {
    if (file.endsWith(path.join('cli', 'messages.mjs'))) continue;
    const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
    lines.forEach((line, index) => {
      CALL.lastIndex = 0;
      let match;
      while ((match = CALL.exec(line)) !== null) {
        // un `console.log(` dentro una stringa (es. il findstr dei gate) non è una chiamata
        if (match.index > 0 && (line[match.index - 1] === '"' || line[match.index - 1] === '/')) continue;
        const quote = match[1];
        const start = match.index + match[0].length;
        const end = line.indexOf(quote, start);
        if (end < 0) continue;
        const literal = line.slice(start, end);
        if (literalWords(literal)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `messaggi fuori da messages.mjs:\n${offenders.join('\n')}`);
});

test('REQ-NFR-005: messages.mjs espone i messaggi dei moduli spostati', async () => {
  const messages = await import('../src/cli/messages.mjs');
  for (const name of ['frontmatterMissing', 'rootNotFound', 'lockBusy', 'initNotGit', 'gitMergeFailed', 'serverNotReady', 'opencodeMissing', 'invalidConfig', 'unknownConfigKey', 'invalidPackageJson', 'reasonDepsUnsatisfied', 'actionApprovePlan', 'validatorMessages', 'verdictItemErrors', 'finalVerdictErrors', 'distillInvalid']) {
    assert.ok(messages[name] !== undefined, `manca ${name} in messages.mjs`);
  }
});
