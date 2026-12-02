import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { filteredEnv } from './env.mjs';

const environment = (message) => Object.assign(new Error(message), { code: 'ENVIRONMENT' });

// REQ-GIT-001: git è un processo figlio con gli argomenti in lista, senza shell e con GIT_TERMINAL_PROMPT=0.
function runGit(cwd, args, { config = {}, allowFail = false, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      env: filteredEnv(config, { GIT_TERMINAL_PROMPT: '0' }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const result = { code, stdout, stderr, output: `${stdout}${stderr}` };
      if (error || (code !== 0 && !allowFail)) {
        const message = error ? `Git non avviato: ${error.message}` : `Git non riuscito (git ${args.join(' ')}): ${result.output.trim()}`;
        const failure = error && (error.code === 'ENOENT' || error.code === 'EACCES')
          ? environment(`Git non trovato: installa git 2.30 o superiore. ${message}`)
          : new Error(message);
        if (allowFail) resolve(result);
        else reject(failure);
        return;
      }
      resolve(result);
    };
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code ?? null));
  });
}

export const git = runGit;

// REQ-GIT-001: la versione minima è 2.30.
export async function verifyRepository(root, config) {
  const version = await runGit(root, ['--version'], { config, allowFail: true });
  if (version.code !== 0) throw environment('Git non trovato: installa git 2.30 o superiore e rilancia il comando.');
  const found = /(\d+)\.(\d+)/.exec(version.stdout);
  if (!found || Number(found[1]) < 2 || (Number(found[1]) === 2 && Number(found[2]) < 30)) {
    throw environment(`Git troppo vecchio: serve la versione 2.30 o superiore. Trovata: ${version.stdout.trim()}`);
  }
  const inside = await runGit(root, ['rev-parse', '--is-inside-work-tree'], { config, allowFail: true });
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    throw environment('La cartella non è un repository git: esegui git init e relay init.');
  }
  return version.stdout.trim();
}

// REQ-GIT-011: `auto` è la cartella padre della cartella principale.
export function worktreeRoot(root, config) {
  const base = config.worktree?.baseDir ?? 'auto';
  if (base === 'auto') return path.join(path.dirname(root), '.relay-worktrees', path.basename(root));
  return path.resolve(root, base);
}

export async function currentBranch(root, config) {
  return (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { config })).stdout.trim();
}

export async function headOf(cwd, config) {
  return (await runGit(cwd, ['rev-parse', 'HEAD'], { config })).stdout.trim();
}

// REQ-GIT-002: senza identità configurata i commit e i merge usano relay.
async function identityArgs(cwd, config) {
  const name = await runGit(cwd, ['config', 'user.name'], { config, allowFail: true });
  const email = await runGit(cwd, ['config', 'user.email'], { config, allowFail: true });
  if (name.stdout.trim() && email.stdout.trim()) return [];
  return ['-c', 'user.name=relay', '-c', 'user.email=relay@localhost'];
}

// REQ-GIT-040: commit con `git add -A`, --no-verify se git.noVerify è vero.
export async function commit(cwd, message, config) {
  await runGit(cwd, ['add', '-A'], { config });
  const args = ['commit', '-m', message];
  if (config.git?.noVerify !== false) args.push('--no-verify');
  args.unshift(...(await identityArgs(cwd, config)));
  const result = await runGit(cwd, args, { config, allowFail: true });
  if (result.code !== 0 && !/nothing to commit|nothing added/i.test(result.output)) {
    throw new Error(`Commit non riuscito: ${result.output.trim()}`);
  }
  return headOf(cwd, config);
}

// REQ-GIT-010: alla prima esecuzione relay crea il branch della feature e il worktree di integrazione.
// Branch o worktree già presenti (esecuzione interrotta prima di STATE.json) vengono riusati.
export async function createFeatureBranch(root, config, feature, plan) {
  const current = await currentBranch(root, config);
  if (current === 'HEAD') throw environment('Testa staccata: passa al ramo principale prima di eseguire relay run.');
  const baseBranch = config.baseBranch !== 'auto' ? config.baseBranch : current;
  const baseCommit = (await runGit(root, ['rev-parse', baseBranch], { config })).stdout.trim();
  const featureBranch = plan?.branch || `feature/${feature}`;
  if (!(await hasBranch(root, config, featureBranch))) {
    const created = await runGit(root, ['branch', featureBranch, baseCommit], { config, allowFail: true });
    if (created.code !== 0) throw new Error(`Branch della feature non creato: ${created.output.trim()}`);
  }
  const dir = path.join(worktreeRoot(root, config), feature, '_feature');
  const added = await runGit(root, ['worktree', 'add', dir, featureBranch], { config, allowFail: true });
  if (added.code !== 0) {
    const present = await fs.stat(path.join(dir, '.git')).then(() => true).catch(() => false);
    if (!present) throw new Error(`Worktree di integrazione non creato: ${added.output.trim()}`);
  }
  return { featureBranch, dir, baseBranch, baseCommit };
}

// REQ-GIT-021: rimozione di un worktree e del suo branch.
export async function removeTaskWorktree(root, config, feature, id) {
  const dir = path.join(worktreeRoot(root, config), feature, id);
  const branch = `task/${feature}-${id}`;
  await runGit(root, ['worktree', 'remove', '--force', dir], { config, allowFail: true });
  await runGit(root, ['branch', '-D', branch], { config, allowFail: true });
  await runGit(root, ['worktree', 'prune'], { config, allowFail: true });
}

async function hasBranch(root, config, branch) {
  const result = await runGit(root, ['branch', '--list', branch], { config, allowFail: true });
  return result.stdout.trim().length > 0;
}

export async function excludeTaskFolder(root, config) {
  const common = (await runGit(root, ['rev-parse', '--git-common-dir'], { config })).stdout.trim();
  const file = path.resolve(root, common, 'info', 'exclude');
  let text = '';
  try { text = await fs.readFile(file, 'utf8'); } catch {}
  if (text.split(/\r?\n/).includes('.relay-task/')) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${text}${text.endsWith('\n') || !text ? '' : '\n'}.relay-task/\n`, 'utf8');
}

async function applyNodeModules(root, config, dir) {
  const mode = config.worktree?.nodeModules ?? 'junction';
  if (mode === 'none') return;
  if (mode === 'junction') {
    const source = path.join(root, 'node_modules');
    try { await fs.access(source); } catch { return; }
    try { await fs.symlink(source, path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'); } catch {}
    return;
  }
  if (mode === 'install') {
    const manager = await fs.stat(path.join(root, 'pnpm-lock.yaml')).then(() => 'pnpm')
      .catch(() => fs.stat(path.join(root, 'yarn.lock')).then(() => 'yarn').catch(() => fs.stat(path.join(root, 'bun.lock')).then(() => 'bun').catch(() => 'npm')));
    const args = manager === 'npm' ? ['ci'] : manager === 'pnpm' ? ['install', '--frozen-lockfile'] : manager === 'yarn' ? ['install', '--frozen-lockfile'] : ['install', '--frozen-lockfile'];
    await new Promise((resolve, reject) => {
      const child = spawn(manager, args, { cwd: dir, env: filteredEnv(config), stdio: 'ignore', windowsHide: true });
      child.on('error', (error) => reject(environment(`${manager} non riuscito: ${error.message}`)));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${manager} install è terminato con il codice ${code}`))));
    });
  }
}

async function copyFiles(root, config, dir) {
  for (const item of config.worktree?.copyFiles ?? []) {
    const source = path.resolve(root, item);
    const target = path.resolve(dir, item);
    try { await fs.cp(source, target, { recursive: true, force: true }); } catch {}
  }
}

// REQ-GIT-020: worktree del task. Un worktree esistente con il suo branch viene riusato:
// il lavoro parziale di un tentativo interrotto non si perde (principio P4).
export async function createTaskWorktree(root, config, { feature, id, featureBranch }) {
  const dir = path.join(worktreeRoot(root, config), feature, id);
  const branch = `task/${feature}-${id}`;
  const dirExists = await fs.stat(dir).then(() => true).catch(() => false);
  const branchExists = await hasBranch(root, config, branch);
  if (dirExists && branchExists) return { dir, branch };
  if (branchExists) await removeTaskWorktree(root, config, feature, id);
  else if (dirExists) await fs.rm(dir, { recursive: true, force: true });
  const added = await runGit(root, ['worktree', 'add', '-b', branch, dir, featureBranch], { config, allowFail: true });
  if (added.code !== 0) throw new Error(`Worktree del task non creato: ${added.output.trim()}`);
  await excludeTaskFolder(root, config);
  await applyNodeModules(root, config, dir);
  await copyFiles(root, config, dir);
  return { dir, branch };
}

// REQ-GIT-030: merge nel worktree di integrazione; un conflitto viene annullato.
export async function mergeTask(cwd, config, { ref, branch }) {
  const previous = await headOf(cwd, config);
  const args = ['merge', '--no-ff', '--no-edit', '-m', `merge task ${ref}`, ...(await identityArgs(cwd, config)), branch];
  const result = await runGit(cwd, args, { config, allowFail: true });
  if (result.code === 0) return { conflict: false, previous, commit: await headOf(cwd, config) };
  const mergeHead = await runGit(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { config, allowFail: true });
  if (mergeHead.code === 0) {
    await runGit(cwd, ['merge', '--abort'], { config, allowFail: true });
    return { conflict: true, previous, commit: null };
  }
  throw new Error(`Merge non riuscito: ${result.output.trim()}`);
}

// REQ-GIT-031: ripristino dopo un gate di integrazione rosso.
export async function resetHard(cwd, config, commitId) {
  await runGit(cwd, ['reset', '--hard', commitId], { config });
}

// REQ-RUN-042.3: aggiorna il worktree del task con il merge del branch della feature.
export async function mergeBranch(cwd, config, branch, message) {
  const args = ['merge', '--no-ff', '--no-edit', '-m', message, ...(await identityArgs(cwd, config)), branch];
  const result = await runGit(cwd, args, { config, allowFail: true });
  if (result.code === 0) return { conflict: false };
  if (/Already up to date|nothing to merge/i.test(result.output)) return { conflict: false };
  const mergeHead = await runGit(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { config, allowFail: true });
  if (mergeHead.code === 0) {
    await runGit(cwd, ['merge', '--abort'], { config, allowFail: true });
    return { conflict: true };
  }
  throw new Error(`Merge non riuscito: ${result.output.trim()}`);
}
