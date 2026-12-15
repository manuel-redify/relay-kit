import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnLine, killTree } from './spawn.mjs';
import { filteredEnv } from './env.mjs';
import { logExternal, logExternalStart } from '../cli/verbose.mjs';
import { serverStartFailed, serverStoppedEarly, serverNotReady, serverNoModels, serverNoExe } from '../cli/messages.mjs';

const environment = (message) => Object.assign(new Error(message), { code: 'ENVIRONMENT' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url, timeoutMs = 3000) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: response.ok, response };
  } catch {
    return { ok: false, response: null };
  }
}

// REQ-RUN-002.3: prima <baseUrl>/health, poi <baseUrl>/models.
// Con un baseUrl che finisce per /v1 relay prova anche /health alla radice, dove sta il server llama.
export async function checkServer(baseUrl) {
  const root = String(baseUrl).replace(/\/v1\/?$/, '');
  for (const url of [`${baseUrl}/health`, `${root}/health`]) {
    if ((await get(url)).ok) return true;
  }
  return (await get(`${baseUrl}/models`)).ok;
}

// REQ-RUN-002.5: elenco dei modelli da /models.
export async function listModels(baseUrl) {
  const root = String(baseUrl).replace(/\/v1\/?$/, '');
  for (const url of [`${baseUrl}/models`, `${root}/models`]) {
    const result = await get(url);
    if (!result.ok) continue;
    try {
      const data = await result.response.json();
      return Array.isArray(data?.data) ? data.data : [];
    } catch {
      return [];
    }
  }
  return null;
}

export function serverStartCommand(config) {
  const server = config.local?.server ?? {};
  if (!server.exe) return null;
  return [server.exe, ...(server.args ?? [])].join(' ');
}

// REQ-RUN-002.4: avvio del server e attesa fino a local.server.startTimeoutSeconds.
export async function startServer(config) {
  const server = config.local.server;
  if (!server.exe) throw environment(serverNoExe);
  const child = spawnLine(server.exe, server.args ?? [], {
    env: filteredEnv(config),
    stdio: ['ignore', 'ignore', 'ignore'],
    windowsHide: true,
  });
  logExternalStart(serverStartCommand(config));
  let spawnError = null;
  child.on('error', (error) => { spawnError = error; });
  const deadline = Date.now() + (server.startTimeoutSeconds ?? 300) * 1000;
  while (Date.now() < deadline) {
    if (spawnError) throw environment(serverStartFailed(spawnError.message, serverStartCommand(config)));
    if (child.exitCode !== null) {
      throw environment(serverStoppedEarly(child.exitCode, serverStartCommand(config)));
    }
    if (await checkServer(server.baseUrl)) return child;
    await sleep(500);
  }
  await killTree(child);
  throw environment(serverNotReady(server.startTimeoutSeconds, serverStartCommand(config)));
}

// REQ-RUN-004: relay ferma solo il server che ha avviato lui.
export async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const started = Date.now();
  await killTree(child);
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('close', resolve);
    setTimeout(resolve, 5000);
  });
  logExternal(child.spawnargs?.join(' ') ?? 'server locale', (Date.now() - started) / 1000, child.exitCode);
}

// REQ-RUN-002.5: local.modelId, oppure il primo id di /models se è auto.
export async function resolveModelId(config, models) {
  const wanted = config.local?.modelId;
  if (wanted && wanted !== 'auto') return wanted;
  const id = models?.[0]?.id;
  if (!id) throw environment(serverNoModels);
  return id;
}

// REQ-RUN-003: models.json di Pi.
export async function writeModelsJson(root, config, modelId) {
  const file = path.join(root, '.relay', 'runtime', 'pi-agent', 'models.json');
  const value = {
    providers: {
      local: {
        baseUrl: config.local.server.baseUrl,
        api: 'openai-completions',
        apiKey: 'none',
        models: [{
          id: modelId,
          contextWindow: config.local.contextWindow ?? 16384,
          maxTokens: config.local.maxTokens ?? 4096,
        }],
      },
    },
  };
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return file;
}
