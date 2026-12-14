import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DEFAULTS, mergeConfig, saveConfig } from './config.mjs';
import { configPath, relayDir, packageRoot } from './paths.mjs';
import { initNotGit } from '../cli/messages.mjs';

const exec = promisify(execFile);
// 6.4: cartelle vuote comprese (REQ-INIT-002).
const dirs = ['masterplans', 'features', 'codemap/modules', 'roles', 'prompts', 'runtime', 'stats', 'locks'];
const locks = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']];

async function command(root, args) { try { return (await exec('git', args, { cwd: root })).stdout.trim(); } catch { return null; } }
async function exists(file) { return fs.stat(file).then(() => true).catch(() => false); }

// REQ-INIT-006: gestore di pacchetti dal file di blocco; senza file di blocco è npm.
async function packageManager(root) {
  for (const [file, manager] of locks) if (await exists(path.join(root, file))) return manager;
  return 'npm';
}

// REQ-INIT-007: gate da package.json, con il fallback del typecheck su typescript + tsconfig.
function detectGates(pkg, manager, hasTsconfig) {
  const gates = {};
  for (const name of ['typecheck', 'lint', 'test', 'build']) {
    if (pkg.scripts?.[name]) gates[name] = `${manager} run ${name}`;
  }
  if (!gates.typecheck && hasTsconfig && (pkg.dependencies?.typescript || pkg.devDependencies?.typescript)) {
    gates.typecheck = manager === 'pnpm' ? 'pnpm exec tsc --noEmit'
      : manager === 'yarn' ? 'yarn tsc --noEmit'
      : manager === 'bun' ? 'bunx tsc --noEmit'
      : 'npx tsc --noEmit';
  }
  return gates;
}

// REQ-INIT-002/009: crea le cartelle e registra quelle davvero nuove.
async function makeDir(root, segments, created) {
  const target = path.join(root, segments);
  const before = await exists(target);
  await fs.mkdir(target, { recursive: true });
  if (!before) created.push(path.relative(root, target).split(path.sep).join('/') + '/');
}

// REQ-INIT-002: la cartella templates del pacchetto viene copiata in .relay/templates come
// punto di partenza del progetto; un file già presente non viene mai sovrascritto (REQ-INIT-008).
async function copyTemplates(root, created) {
  await makeDir(root, path.join('.relay', 'templates'), created);
  const source = path.join(packageRoot, 'templates');
  const entries = await fs.readdir(source, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const dest = path.join(relayDir(root), 'templates', entry.name);
    if (await exists(dest)) continue;
    await fs.copyFile(path.join(source, entry.name), dest);
    created.push(`.relay/templates/${entry.name}`);
  }
}

export async function init(root) {
  if (!(await command(root, ['rev-parse', '--is-inside-work-tree'])) || !(await command(root, ['rev-parse', 'HEAD']))) {
    throw Object.assign(new Error(initNotGit), { code: 'ENVIRONMENT' });
  }
  const created = [];
  await makeDir(root, '.relay', created);
  for (const dir of dirs) await makeDir(root, path.join('.relay', dir), created);
  await copyTemplates(root, created);

  // REQ-INIT-008: merge profondo, così un secondo lancio non cambia i valori già presenti.
  let config = mergeConfig({}, DEFAULTS);
  try { config = mergeConfig(config, JSON.parse(await fs.readFile(configPath(root), 'utf8'))); } catch {}
  let pkg = { scripts: {} };
  try { pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')); } catch {}
  const manager = await packageManager(root);
  const detected = detectGates(pkg, manager, await exists(path.join(root, 'tsconfig.json')));
  const configExisted = await exists(configPath(root));
  if (!configExisted) created.push('.relay/config.json');
  for (const [name, value] of Object.entries(detected)) if (!config.gates[name]) config.gates[name] = value;
  await saveConfig(root, config);

  // REQ-INIT-004: la riga `.relay/` in .gitignore, creando il file se manca.
  const gitignore = path.join(root, '.gitignore');
  const gitignoreExisted = await exists(gitignore);
  let text = await fs.readFile(gitignore, 'utf8').catch(() => '');
  if (!text.split(/\r?\n/).includes('.relay/')) {
    await fs.writeFile(gitignore, `${text}${text.endsWith('\n') || !text ? text : '\n'}.relay/\n`);
    if (!gitignoreExisted) created.push('.gitignore');
  }

  // REQ-INIT-005: AGENTS.md non viene creato né cambiato, solo segnalato se manca.
  const agentsMd = await exists(path.join(root, 'AGENTS.md'));
  return { created, manager, gates: config.gates, agentsMd, next: 'relay plan-prd <file>' };
}
