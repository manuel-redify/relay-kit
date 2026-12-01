import { runLine } from './spawn.mjs';

// 4.2: gli eventi di Pi arrivano sul canale di uscita, uno JSON per riga.
export function parsePiEvents(stdout) {
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let turns = 0;
  let hasAssistant = false;
  for (const line of String(stdout).split('\n')) {
    const text = line.trim();
    if (!text.startsWith('{')) continue;
    let event;
    try { event = JSON.parse(text); } catch { continue; }
    if (event.type === 'turn_end') turns += 1;
    if (event.type === 'message_end' && event.message?.role === 'assistant') {
      hasAssistant = true;
      const value = event.message.usage ?? {};
      usage.input += value.input ?? 0;
      usage.output += value.output ?? 0;
      usage.cacheRead += value.cacheRead ?? 0;
    }
  }
  return { usage, turns, hasAssistant };
}

// 4.2: il comando di Pi con i flag verificati, nella cartella del worktree.
export async function runPi({ config, cwd, env, promptFile, message, modelId, timeoutMs, onChild }) {
  const args = [
    '--mode', 'json', '--no-session', '--no-extensions', '--no-skills', '--no-context-files', '--no-mcp',
    '--thinking', config.local.thinking ?? 'off',
    '--model', `local/${modelId}`,
    '--append-system-prompt', promptFile,
    message,
  ];
  const result = await runLine(config.local.piCommand ?? 'pi', args, { cwd, env, timeoutMs, onSpawn: onChild });
  return { ...result, ...parsePiEvents(result.stdout) };
}
