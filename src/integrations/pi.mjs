import { runLine } from './spawn.mjs';

// REQ-RUN-047: gli eventi JSONL di Pi (`--mode json`) resi leggibili per
// `--mode interactive`. La cattura non cambia: l'output grezzo continua ad
// accumularsi in attempt-N.pi.jsonl e viene passato qui come chunk.
export function createPiRenderer(write = (text) => { process.stdout.write(text); }) {
  let buffer = '';
  let atLineStart = true;
  const line = (value) => { if (!atLineStart) write('\n'); write(`${value}\n`); atLineStart = true; };
  const text = (value) => { if (value) { write(value); atLineStart = false; } };
  const endLine = () => { if (!atLineStart) { write('\n'); atLineStart = true; } };
  // Argomento del tool in forma breve: comando, percorso o JSON troncato.
  const brief = (args) => {
    if (!args || typeof args !== 'object') return '';
    const value = args.command ?? args.file_path ?? args.path ?? args.filePath ?? args.pattern ?? null;
    if (value !== null && value !== undefined) return String(value).replace(/\s+/g, ' ').slice(0, 80);
    try {
      const json = JSON.stringify(args);
      if (!json) return '';
      return json.length > 80 ? `${json.slice(0, 77)}...` : json;
    } catch { return ''; }
  };
  const render = (event) => {
    switch (event.type) {
      case 'session':
        line(`sessione ${event.id ?? ''}`.trimEnd());
        break;
      case 'message_update': {
        const sub = event.assistantMessageEvent ?? {};
        if (sub.type === 'text_delta') text(sub.delta);
        else if (sub.type === 'text_end') endLine();
        else if (sub.type === 'thinking_start') { endLine(); text('[pensa] '); }
        else if (sub.type === 'thinking_delta') text(sub.delta);
        else if (sub.type === 'thinking_end') endLine();
        else if (sub.type === 'toolcall_start') { endLine(); line(`tool ${sub.toolName}`); }
        else if (sub.type === 'error') { endLine(); line(`errore dello stream: ${sub.reason ?? sub.error ?? ''}`); }
        break;
      }
      case 'message_end':
        if (event.message?.role === 'assistant') endLine();
        break;
      case 'turn_end': {
        endLine();
        const usage = event.message?.usage;
        if (usage && (usage.input || usage.output)) line(`token: in ${usage.input ?? 0} out ${usage.output ?? 0}`);
        break;
      }
      case 'tool_execution_start': {
        endLine();
        const args = brief(event.args);
        line(`→ ${event.toolName}${args ? ` ${args}` : ''}`);
        break;
      }
      case 'tool_execution_end':
        endLine();
        line(`← ${event.toolName} ${event.isError ? 'errore' : 'ok'}${event.durationMs !== undefined ? ` (${event.durationMs}ms)` : ''}`);
        break;
      case 'auto_retry_start':
        line(`retry ${event.attempt}/${event.maxAttempts}: ${event.errorMessage ?? ''}`);
        break;
      case 'auto_retry_end':
        if (!event.success) line(`retry fallito: ${event.finalError ?? ''}`);
        break;
      case 'compaction_start':
        line(`compaction (${event.reason})`);
        break;
      case 'compaction_end':
        line(event.aborted ? 'compaction annullata' : event.result ? 'compaction completata' : `compaction fallita${event.errorMessage ? `: ${event.errorMessage}` : ''}`);
        break;
      case 'agent_settled':
        if (event.aborted) line('esecuzione abortita');
        break;
      default:
        break;
    }
  };
  const handle = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('{')) {
      try {
        const event = JSON.parse(trimmed);
        if (event && typeof event === 'object') { render(event); return; }
      } catch { /* riga non valida: la mostriamo così com'è */ }
    }
    line(raw);
  };
  return (chunk) => {
    buffer += String(chunk);
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const raw = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handle(raw);
      index = buffer.indexOf('\n');
    }
  };
}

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
  const result = await runLine(config.local.piCommand ?? 'pi', args, { cwd, env, timeoutMs, onSpawn: onChild, onData: createPiRenderer() });
  return { ...result, ...parsePiEvents(result.stdout) };
}
