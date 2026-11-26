#!/usr/bin/env node
// Smoke test di relay: server llama locale, Pi non interattivo, OpenCode non interattivo.
// Uso: node smoke.mjs [--config smoke.config.json] [--skip server,cache,pi,opencode] [--selftest]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IS_WIN = process.platform === 'win32';
const OUT = path.join(HERE, 'smoke-out', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(path.join(OUT, 'surface'), { recursive: true });

// ---------- utilita ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quote = (a) => (/^[\w@+=:,./\\-]+$/.test(String(a)) ? String(a) : `"${String(a).replace(/"/g, '\\"')}"`);
const flat = (t) => String(t).replace(/\s+/g, ' ').replace(/"/g, "'").replace(/%/g, ' percento').trim();
const tail = (t, n = 600) => String(t ?? '').trim().slice(-n);
const median = (xs) => { const a = xs.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
const fmt = (x, d = 1) => (x == null || !Number.isFinite(x) ? 'n/d' : x.toFixed(d));

function run(cmd, args, opts = {}) {
  const t0 = Date.now();
  const common = { encoding: 'utf8', timeout: opts.timeout ?? 60000, cwd: opts.cwd, env: opts.env ?? process.env, maxBuffer: 256 * 1024 * 1024 };
  const r = IS_WIN
    ? spawnSync([cmd, ...args].map(quote).join(' '), { ...common, shell: true })
    : spawnSync(cmd, args, common);
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', timedOut: r.error?.code === 'ETIMEDOUT', error: r.error?.message, ms: Date.now() - t0 };
}

// Versione asincrona: non blocca il processo (serve al mock del selftest e permette il timeout senza bloccare).
function runAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const o = { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true };
    const child = IS_WIN ? spawn([cmd, ...args].map(quote).join(' '), { ...o, shell: true }) : spawn(cmd, args, o);
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (IS_WIN) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
    }, opts.timeout ?? 60000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); resolve({ status: null, stdout: out, stderr: err, timedOut, error: e.message, ms: Date.now() - t0 }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout: out, stderr: err, timedOut, ms: Date.now() - t0 }); });
    child.stdin.end();
  });
}

const results = [];
function record(step, status, detail) {
  results.push({ step, status, detail });
  console.log(`[${status}] ${step}: ${detail.split('\n')[0]}`);
}
function surface(name, cmd, args) {
  const r = run(cmd, args, { timeout: 30000 });
  fs.writeFileSync(path.join(OUT, 'surface', `${name}.txt`), `${r.stdout}\n${r.stderr}`);
  return r;
}

// ---------- argomenti e configurazione ----------
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const SELFTEST = argv.includes('--selftest');
const SKIP = new Set((opt('--skip') ?? '').split(',').filter(Boolean));

let cfg;
if (SELFTEST) {
  cfg = {
    llama: { mode: 'external', baseUrl: 'http://127.0.0.1:8099/v1', ctx: 16384 },
    pi: { command: process.env.PI_BIN ?? 'pi', thinking: 'off', timeoutSec: Number(process.env.PI_TIMEOUT ?? 120) },
    opencode: { command: process.env.OPENCODE_BIN ?? 'opencode', model: null, modelMatch: 'mimo', timeoutSec: 60 },
  };
} else {
  const cfgPath = opt('--config') ?? path.join(HERE, 'smoke.config.json');
  cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
}

// ---------- chiamate API ----------
async function chat(baseUrl, model, messages, extra = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer local' },
      body: JSON.stringify({ model, messages, max_tokens: 256, temperature: 0.2, stream: false, chat_template_kwargs: { enable_thinking: false }, ...extra }),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${text.slice(0, 200)}` };
    const d = JSON.parse(text);
    const m = d.choices?.[0]?.message ?? {};
    return { ok: true, content: m.content ?? '', toolCalls: m.tool_calls ?? [], usage: d.usage ?? {}, timings: d.timings ?? {}, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String(e.message ?? e) };
  }
}

const TOOLS = [
  { type: 'function', function: { name: 'read_file', description: 'Legge un file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'write_file', description: 'Scrive un file.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'run_tests', description: 'Esegue i test di un file.', parameters: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] } } },
];
const TRIALS = [
  { prompt: 'Leggi il contenuto del file src/index.ts.', name: 'read_file', args: { path: 'src/index.ts' } },
  { prompt: 'Crea il file notes.txt con dentro il testo: ciao mondo', name: 'write_file', args: { path: 'notes.txt' }, contains: { content: 'ciao mondo' } },
  { prompt: 'Esegui i test contenuti in math.test.mjs.', name: 'run_tests', args: { file: 'math.test.mjs' } },
];

// ---------- server llama ----------
function stopServer(s) {
  if (!s?.child) return;
  if (IS_WIN) spawnSync('taskkill', ['/PID', String(s.child.pid), '/T', '/F']);
  else s.child.kill();
}

async function tryStart(l, prefix, extraArgs, label) {
  const root = l.baseUrl.replace(/\/v1\/?$/, '');
  const args = [...prefix, '-m', l.gguf, '--host', '127.0.0.1', '--port', String(l.port), '-c', String(l.ctx), ...(l.args ?? []), ...extraArgs];
  const logPath = path.join(OUT, `server-${label}.log`);
  const log = fs.createWriteStream(logPath);
  const child = spawn(l.exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  let exited = null;
  child.on('exit', (c) => { exited = `uscito con codice ${c}`; });
  child.on('error', (e) => { exited = `errore di avvio: ${e.message}`; });
  const t0 = Date.now();
  while (Date.now() - t0 < 300000 && !exited) {
    for (const u of [`${root}/health`, `${l.baseUrl}/models`]) {
      try { if ((await fetch(u)).ok) return { child, ready: true, ms: Date.now() - t0, args, logPath, label }; } catch { /* non pronto */ }
    }
    await sleep(1500);
  }
  stopServer({ child });
  return { child, ready: false, exited: exited ?? 'timeout 300s', args, logPath, label };
}

async function startServer(l) {
  const attempts = [
    ['serve+checkpoint', l.prefixArgs ?? [], l.checkpointArgs ?? []],
    ['diretto+checkpoint', [], l.checkpointArgs ?? []],
    ['serve', l.prefixArgs ?? [], []],
    ['diretto', [], []],
  ];
  const seen = new Set();
  const failures = [];
  for (const [label, prefix, extra] of attempts) {
    const key = JSON.stringify([prefix, extra]);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = await tryStart(l, prefix, extra, label);
    if (r.ready) return { ...r, failures };
    failures.push(`${label}: ${r.exited}\n${tail(fs.readFileSync(r.logPath, 'utf8'), 400)}`);
  }
  return { ready: false, failures };
}

// ---------- mock (solo per --selftest) ----------
function startMock(port) {
  let last = '';
  const readSolution = (id) => {
    const dir = path.join(HERE, 'tasks', id, 'solution');
    const f = fs.readdirSync(dir).filter((x) => !x.endsWith('.test.mjs'))[0];
    return { file: f, content: fs.readFileSync(path.join(dir, f), 'utf8') };
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/health') { res.end('ok'); return; }
    if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'mock-qwen' }] })); return; }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const msgs = body.messages ?? [];
      if (process.env.SMOKE_DEBUG) console.error('MOCK', req.url, 'stream=' + body.stream, 'tools=' + (body.tools ?? []).map((t) => t.function?.name).join(','), 'last=' + (msgs.at(-1)?.role), 'keys=' + Object.keys(body).join(','));
      const prompt = JSON.stringify(msgs);
      let common = 0;
      while (common < Math.min(prompt.length, last.length) && prompt[common] === last[common]) common++;
      last = prompt;
      const pt = Math.round(prompt.length / 4);
      const cached = Math.round(common / 4);
      const timings = { prompt_n: Math.max(1, pt - cached), cache_n: cached, prompt_per_second: 300, predicted_per_second: 20, predicted_n: 20 };
      const tools = body.tools ?? [];
      const names = tools.map((t) => t.function?.name);
      const lastMsg = msgs.at(-1) ?? {};
      const userText = JSON.stringify(msgs.filter((m) => m.role === 'user').map((m) => m.content));
      let message = { role: 'assistant', content: 'OK' };
      const mkCall = (name, args) => ({ id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } });
      if (names.includes('write') && lastMsg.role !== 'tool') {
        const id = /Task: ([\w-]+)/.exec(userText)?.[1] ?? 'discount';
        const sol = readSolution(id);
        const props = tools.find((t) => t.function.name === 'write').function.parameters?.properties ?? {};
        const pk = ['path', 'file_path', 'filePath'].find((k) => k in props) ?? 'path';
        message = { role: 'assistant', content: '', tool_calls: [mkCall('write', { [pk]: sol.file, content: sol.content })] };
      } else if (names.includes('read_file')) {
        const t = TRIALS.find((x) => x.prompt === lastMsg.content);
        const args = { ...t.args, ...(t.contains ?? {}) };
        message = { role: 'assistant', content: '', tool_calls: [mkCall(t.name, args)] };
      } else if (tools.length && lastMsg.role === 'tool') {
        message = { role: 'assistant', content: 'Fatto.' };
      }
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        const base = { id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'mock-qwen' };
        send({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: message.content ?? '', ...(message.tool_calls ? { tool_calls: message.tool_calls.map((tc, i) => ({ index: i, ...tc })) } : {}) }, finish_reason: null }] });
        send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
        send({ ...base, choices: [], usage: { prompt_tokens: pt, completion_tokens: 20, total_tokens: pt + 20 }, timings });
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: pt, completion_tokens: 20, total_tokens: pt + 20 }, timings }));
      }
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

// ---------- Pi ----------
function parsePiEvents(stdout) {
  const out = { events: 0, turns: 0, toolResults: 0, input: 0, output: 0, cacheRead: 0, err: null };
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let e;
    try { e = JSON.parse(t); } catch { continue; }
    out.events++;
    if (e.type === 'turn_end') { out.turns++; out.toolResults += e.toolResults?.length ?? 0; }
    if (e.type === 'message_end' && e.message?.role === 'assistant') {
      const u = e.message.usage ?? {};
      out.input += u.input ?? 0; out.output += u.output ?? 0; out.cacheRead += u.cacheRead ?? 0;
      if (e.message.stopReason === 'error') out.err = e.message.errorMessage ?? 'errore';
    }
  }
  return out;
}

function loadTasks() {
  const dir = path.join(HERE, 'tasks');
  return fs.readdirSync(dir).sort().map((id) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, id, 'task.json'), 'utf8'));
    return { ...meta, dir: path.join(dir, id), prompt: fs.readFileSync(path.join(dir, id, 'prompt.md'), 'utf8') };
  });
}

async function piTest(modelId, baseUrl, ctx) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-pi-'));
  const agentDir = path.join(tmp, 'agent');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify({
    providers: { local: { baseUrl, api: 'openai-completions', apiKey: 'none', models: [{ id: modelId, contextWindow: ctx, maxTokens: 4096 }] } },
  }, null, 2));
  const role = path.join(tmp, 'developer.md');
  fs.writeFileSync(role, 'Sei lo sviluppatore. Modifica solo i file indicati nel task. Dopo le modifiche esegui il test indicato e correggi finche passa. Non spiegare.');
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir };
  const ver = run(cfg.pi.command, ['--version'], { env, timeout: 30000 });
  surface('pi-help', cfg.pi.command, ['--help']);
  const rows = [];
  for (const task of loadTasks()) {
    const work = path.join(tmp, task.id);
    fs.cpSync(path.join(task.dir, 'starter'), work, { recursive: true });
    const prompt = flat(`Task: ${task.id}. ${task.prompt} File modificabili: ${task.editable.join(', ')}. Test: node --test ${task.tests.join(' ')}. Esegui il test dopo la modifica.`);
    const args = ['--mode', 'json', '--no-session', '--no-extensions', '--no-skills', '--no-context-files', '--no-mcp', '--thinking', cfg.pi.thinking ?? 'off', '--model', `local/${modelId}`, '--append-system-prompt', role, prompt];
    const r = await runAsync(cfg.pi.command, args, { cwd: work, env, timeout: (cfg.pi.timeoutSec ?? 900) * 1000 });
    fs.writeFileSync(path.join(OUT, `pi-${task.id}.jsonl`), r.stdout);
    fs.writeFileSync(path.join(OUT, `pi-${task.id}.stderr.txt`), r.stderr);
    const ev = parsePiEvents(r.stdout);
    const t = run(process.execPath, ['--test', ...task.tests], { cwd: work, timeout: 30000 });
    rows.push({ id: task.id, pass: t.status === 0, sec: r.ms / 1000, ev, status: r.status, timedOut: r.timedOut, stderr: tail(r.stderr, 400) });
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { version: ver.stdout.trim() || tail(ver.stderr, 100), rows };
}

// ---------- OpenCode ----------
async function opencodeTest() {
  const c = cfg.opencode;
  const ver = run(c.command, ['--version'], { timeout: 30000 });
  surface('opencode-help', c.command, ['--help']);
  surface('opencode-run-help', c.command, ['run', '--help']);
  const info = { version: ver.stdout.trim() || tail(ver.stderr, 100) };
  let model = c.model;
  const list = run(c.command, ['models'], { timeout: 60000 });
  fs.writeFileSync(path.join(OUT, 'surface', 'opencode-models.txt'), `${list.stdout}\n${list.stderr}`);
  if (!model) {
    const lines = list.stdout.split('\n').map((x) => x.trim()).filter(Boolean);
    model = lines.find((x) => x.toLowerCase().includes(c.modelMatch) && x.toLowerCase().includes('free')) ?? lines.find((x) => x.toLowerCase().includes(c.modelMatch)) ?? null;
  }
  info.model = model;
  if (!model) return { info, skipped: 'nessun modello corrispondente a "' + c.modelMatch + '" in `opencode models` (vedi surface/opencode-models.txt)' };
  const t1 = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-oc1-'));
  const r1 = await runAsync(c.command, ['run', '-m', model, 'Rispondi solo con la parola OK'], { cwd: t1, timeout: (c.timeoutSec ?? 180) * 1000 });
  info.ok = { pass: /\bok\b/i.test(r1.stdout), sec: r1.ms / 1000, status: r1.status, timedOut: r1.timedOut, out: tail(r1.stdout, 200), err: tail(r1.stderr, 300) };
  const t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-oc2-'));
  const r2 = await runAsync(c.command, ['run', '-m', model, 'Crea il file ciao.txt contenente la parola ciao, poi termina.'], { cwd: t2, timeout: (c.timeoutSec ?? 180) * 1000 });
  info.perm = { created: fs.existsSync(path.join(t2, 'ciao.txt')), sec: r2.ms / 1000, status: r2.status, timedOut: r2.timedOut, err: tail(r2.stderr, 300), out: tail(r2.stdout, 300) };
  fs.rmSync(t1, { recursive: true, force: true });
  fs.rmSync(t2, { recursive: true, force: true });
  return { info };
}

// ---------- main ----------
(async () => {
  const L = cfg.llama;
  const env = [];
  env.push(`- Sistema: ${process.platform} ${os.release()}, Node ${process.version}`);
  const gpu = run('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader'], { timeout: 15000 });
  env.push(`- GPU: ${gpu.status === 0 ? gpu.stdout.trim() : 'nvidia-smi non disponibile'}`);

  let server = null;
  let modelId = null;
  let baseUrl = L.baseUrl;

  if (!SKIP.has('server')) {
    if (SELFTEST) {
      server = { mock: await startMock(8099), ready: true, label: 'mock' };
    } else if (L.mode === 'external') {
      server = { ready: true, label: 'esterno' };
    } else {
      surface('llama-help', L.exe, ['--help']);
      surface('llama-serve-help', L.exe, ['serve', '--help']);
      const lv = run(L.exe, ['--version'], { timeout: 20000 });
      env.push(`- llama: ${tail(lv.stdout || lv.stderr, 150).replace(/\n/g, ' ')}`);
      server = await startServer(L);
    }
    if (!server.ready) {
      record('1 Server llama', 'FAIL', `non avviato con nessuna variante.\n${(server.failures ?? []).join('\n---\n')}\nControlla smoke-out/surface/llama-serve-help.txt e llama-help.txt`);
    } else {
      record('1 Server llama', 'PASS', `pronto (variante: ${server.label}${server.ms ? `, ${Math.round(server.ms / 1000)}s per il caricamento` : ''})${server.args ? `\nComando: ${L.exe} ${server.args.join(' ')}` : ''}`);
      try {
        const models = await (await fetch(`${baseUrl}/models`)).json();
        const ids = (models.data ?? []).map((m) => m.id);
        modelId = ids.find((x) => /qwen/i.test(x)) ?? ids[0] ?? 'default';
      } catch { modelId = 'default'; }
    }
  }

  if (server?.ready && modelId) {
    // 2 API grezza
    const r = await chat(baseUrl, modelId, [{ role: 'user', content: 'Rispondi con la sola parola OK.' }], { max_tokens: 32 });
    if (!r.ok) record('2 Chiamata API', 'FAIL', r.error);
    else {
      const gen = r.timings.predicted_per_second ?? (r.usage.completion_tokens && r.ms ? r.usage.completion_tokens / (r.ms / 1000) : null);
      record('2 Chiamata API', r.content.trim() ? 'PASS' : 'FAIL', `modello ${modelId}, generazione ${fmt(gen)} tok/s, risposta: ${tail(r.content, 60)}`);
    }

    // 3 tool calling grezzo
    let ok = 0; const bad = [];
    for (const t of TRIALS) {
      const x = await chat(baseUrl, modelId, [{ role: 'system', content: 'Usa gli strumenti disponibili.' }, { role: 'user', content: t.prompt }], { tools: TOOLS, max_tokens: 512 });
      let problem = null;
      if (!x.ok) problem = x.error;
      else if (!x.toolCalls[0]) problem = 'nessuna tool call strutturata';
      else {
        const f = x.toolCalls[0].function;
        let a = f.arguments;
        try { if (typeof a === 'string') a = JSON.parse(a); } catch { problem = 'argomenti non JSON'; }
        if (!problem && f.name !== t.name) problem = `tool errato: ${f.name}`;
        if (!problem) for (const [k, v] of Object.entries(t.args)) if (String(a?.[k] ?? '').replace(/^\.\//, '') !== v) problem = `argomento ${k}: ${a?.[k]}`;
        if (!problem) for (const [k, v] of Object.entries(t.contains ?? {})) if (!String(a?.[k] ?? '').includes(v)) problem = `${k} non contiene "${v}"`;
      }
      if (problem) bad.push(`${t.name}: ${problem}`); else ok++;
    }
    record('3 Tool calling (API)', ok === TRIALS.length ? 'PASS' : 'FAIL', `${ok}/${TRIALS.length} valide${bad.length ? '\n' + bad.join('\n') : ''}`);

    // 4 cache del prompt
    if (!SKIP.has('cache')) {
      const prefix = Array.from({ length: 220 }, (_, i) => `function helper${i}(x) { return x * ${i} + 1; }`).join('\n');
      const msgs = [{ role: 'system', content: 'Rispondi in modo brevissimo.' }, { role: 'user', content: `${prefix}\nRispondi solo OK.` }];
      const fr = [];
      let totalFirst = null;
      for (let turn = 1; turn <= 3; turn++) {
        const x = await chat(baseUrl, modelId, msgs, { max_tokens: 16 });
        if (!x.ok) { fr.push({ turn, err: x.error }); break; }
        const total = x.usage.prompt_tokens ?? null;
        const cached = x.timings.cache_n;
        const processed = x.timings.prompt_n ?? total;
        const frac = cached != null && processed != null ? processed / (processed + cached) : total && processed ? processed / total : null;
        if (turn === 1) totalFirst = x.ms;
        fr.push({ turn, ms: x.ms, processed, cached, frac, promptTps: x.timings.prompt_per_second });
        msgs.push({ role: 'assistant', content: x.content || 'OK' }, { role: 'user', content: `Turno ${turn + 1}: rispondi solo con un numero.` });
      }
      const later = fr.slice(1).filter((f) => f.frac != null);
      const reuse = later.length && later.every((f) => f.frac < 0.5);
      const slower = fr[1] && totalFirst ? fr[1].ms / totalFirst : null;
      const verdict = later.length ? (reuse ? 'PASS' : 'FAIL') : 'INFO';
      record('4 Riuso cache del prompt', verdict, `${fr.map((f) => (f.err ? `turno ${f.turn}: ${f.err}` : `turno ${f.turn}: ${fmt(f.ms / 1000)}s, elaborati ${f.processed ?? 'n/d'}, in cache ${f.cached ?? 'n/d'}`)).join('; ')}${later.length ? '' : `. Timings assenti: tempo turno 2 / turno 1 = ${fmt(slower, 2)}`}\n${reuse ? 'La cache funziona: i turni successivi elaborano meno della metà del prompt.' : later.length ? 'La cache non riduce il lavoro: il prompt viene rielaborato. Con Qwen3.5 verifica i flag --ctx-checkpoints.' : ''}`);
    }

    // 5 Pi
    if (!SKIP.has('pi')) {
      try {
        const p = await piTest(modelId, baseUrl, L.ctx ?? 16384);
        const pass = p.rows.filter((x) => x.pass).length;
        const lines = p.rows.map((x) => `- ${x.id}: test ${x.pass ? 'verdi' : 'rossi'}, ${fmt(x.sec, 0)}s, turni ${x.ev.turns}, tool eseguiti ${x.toolResults ?? x.ev.toolResults}, token in ${x.ev.input} (cache ${x.ev.cacheRead}) out ${x.ev.output}${x.ev.err ? `, errore: ${x.ev.err}` : ''}${x.timedOut ? ', TIMEOUT' : ''}${x.ev.events === 0 ? `, nessun evento JSON. stderr: ${x.stderr}` : ''}`);
        record('5 Pi non interattivo', pass === p.rows.length ? 'PASS' : 'FAIL', `Pi ${p.version}: ${pass}/${p.rows.length} task con test verdi\n${lines.join('\n')}`);
      } catch (e) {
        record('5 Pi non interattivo', 'FAIL', String(e.message ?? e));
      }
    }
  } else if (!SKIP.has('server')) {
    record('2-5 Prove dipendenti dal server', 'SKIP', 'server non disponibile');
  }

  // 6 OpenCode
  if (!SKIP.has('opencode')) {
    try {
      const o = await opencodeTest();
      if (o.skipped) record('6 OpenCode non interattivo', 'SKIP', `versione ${o.info.version}. ${o.skipped}`);
      else {
        const ok = o.info.ok; const pm = o.info.perm;
        record('6a OpenCode run', ok.pass ? 'PASS' : 'FAIL', `versione ${o.info.version}, modello ${o.info.model}, ${fmt(ok.sec, 0)}s, codice ${ok.status}${ok.timedOut ? ', TIMEOUT' : ''}. Uscita: ${ok.out || '(vuota)'} ${ok.err ? '| stderr: ' + ok.err : ''}`);
        record('6b OpenCode permessi senza flag', 'INFO', `${pm.created ? 'file creato senza chiedere conferma' : 'file NON creato'} (${fmt(pm.sec, 0)}s, codice ${pm.status}${pm.timedOut ? ', TIMEOUT: probabile attesa di permesso' : ''}). ${pm.err ? 'stderr: ' + pm.err : ''}`);
      }
    } catch (e) {
      record('6 OpenCode non interattivo', 'FAIL', String(e.message ?? e));
    }
  }

  // chiusura
  if (SELFTEST) server?.mock?.close(); else stopServer(server);

  const failed = results.filter((r) => r.status === 'FAIL').length;
  const md = [
    '# Report smoke test relay', '',
    `Data: ${new Date().toISOString()}`, '', ...env, '',
    `## Esito: ${failed === 0 ? 'nessun fallimento' : `${failed} prove fallite`}`, '',
    '| Prova | Esito |', '|---|---|', ...results.map((r) => `| ${r.step} | ${r.status} |`), '',
    '## Dettagli', '', ...results.flatMap((r) => [`### ${r.step}: ${r.status}`, '', '```', r.detail, '```', '']),
    '## File salvati', '', `Cartella: ${OUT}`, '(surface/ contiene gli help dei comandi, server-*.log i log del server, pi-*.jsonl gli eventi di Pi)', '',
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'smoke-report.md'), md);
  fs.writeFileSync(path.join(HERE, 'smoke-report.md'), md);
  console.log(`\nReport: ${path.join(HERE, 'smoke-report.md')}`);
  if (SELFTEST) {
    const need = ['1 Server llama', '2 Chiamata API', '3 Tool calling (API)', '4 Riuso cache del prompt', '5 Pi non interattivo'];
    const ok = need.every((n) => results.find((r) => r.step === n)?.status === 'PASS');
    console.log(ok ? 'SELFTEST OK' : 'SELFTEST FALLITO');
    process.exit(ok ? 0 : 1);
  }
})().catch((e) => { console.error(e); process.exit(1); });
