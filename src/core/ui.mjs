const ANSI = {
  red: '\u001b[31m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  cyan: '\u001b[36m',
  gray: '\u001b[90m',
  reset: '\u001b[0m',
};

const SYMBOLS = {
  success: ['\u2713', '[ok]'],
  failure: ['\u2717', '[x]'],
  current: ['\u25cf', '*'],
  future: ['\u25cb', '-'],
  filled: ['\u2588', '#'],
  empty: ['\u2591', '.'],
  arrow: ['\u2192', '->'],
  bullet: ['\u00b7', '|'],
};

const SPINNER = ['\u25d0', '\u25d3', '\u25d1', '\u25d2'];

export function supportsUtf8({ env = {} } = {}) {
  const locale = [env.LC_ALL, env.LC_CTYPE, env.LANG].find((value) => typeof value === 'string' && value);
  return !locale || /utf-?8/i.test(locale);
}

export function createUi({ stream = process.stdout, noColor = false, json = false, env = process.env, unicode } = {}) {
  const color = Boolean(stream?.isTTY) && !noColor && !env.NO_COLOR && !json;
  const unicodeEnabled = color && (unicode ?? supportsUtf8({ env }));

  return {
    color,
    unicode: unicodeEnabled,
    symbol(name) {
      const pair = SYMBOLS[name];
      if (!pair) return '';
      return pair[unicodeEnabled ? 0 : 1];
    },
    paint(text, colorName) {
      const code = ANSI[colorName];
      return color && code ? `${code}${text}${ANSI.reset}` : text;
    },
  };
}

export function progressBar(completed, total, { width = 12, ui = createUi(), tone } = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const ratio = safeTotal === 0 ? 0 : Math.min(1, Math.max(0, Number(completed) / safeTotal));
  const filledCount = Math.round(ratio * width);
  const filled = ui.symbol('filled').repeat(filledCount);
  const empty = ui.symbol('empty').repeat(width - filledCount);
  const head = tone && ui.color ? ui.paint(filled, tone) : filled;
  return `${head}${empty}`;
}

// REQ-UX-021: scala della barra del backlog cloud.
export function barTone(ratio) {
  const value = Number(ratio);
  if (value >= 0.85) return 'red';
  if (value >= 0.6) return 'yellow';
  return 'green';
}

// REQ-UX-020: breadcrumb a 4 tappe con completata, corrente e future.
export function breadcrumb(stages = [], { ui = createUi() } = {}) {
  const arrow = ui.symbol('arrow');
  return stages.map(({ label, state }) => {
    const text = ui.paint(`[${label}]`, state === 'current' ? 'cyan' : state === 'done' ? 'green' : 'gray');
    if (state === 'done') return `${ui.symbol('success')} ${text}`;
    if (state === 'current') return `${ui.symbol('current')} ${text}`;
    return text;
  }).join(` ${arrow} `);
}

// REQ-UX-020: etichetta allineata delle barre del cruscotto.
export function padded(text, width) {
  const value = String(text ?? '');
  return value + ' '.repeat(Math.max(0, Number(width) - value.length));
}

export function renderNextStep(actions = [], { ui = createUi(), separator = '---', nextStep = '' } = {}) {
  const useful = actions.filter((action) => action?.command);
  if (!useful.length) return '';
  const [primary, secondary] = useful;
  const lines = [separator, `${nextStep} ${ui.symbol('arrow')} ${primary.command}`].filter(Boolean);
  if (secondary) lines.push(`${ui.symbol('bullet')} ${secondary.text}${secondary.command ? ` ${ui.symbol('arrow')} ${secondary.command}` : ''}`);
  return lines.join('\n');
}

// REQ-UX-032: footer con il comando successivo su stdout, con il colore del terminale.
export function nextStepFooter(actions = [], { noColor = false, env = process.env, nextStep = '' } = {}) {
  return renderNextStep(actions, { ui: createUi({ stream: process.stdout, noColor, env }), nextStep });
}

// REQ-UX-051: riga permanente di esito, con la catena sintetica dei passi.
export function attemptLine({ ref, ok = false, parts = [], retry, note } = {}, { ui = createUi() } = {}) {
  const mark = ui.paint(ui.symbol(ok ? 'success' : 'failure'), ok ? 'green' : 'red');
  const chain = parts
    .map((part) => `${part.label} ${ui.paint(ui.symbol(part.ok ? 'success' : 'failure'), part.ok ? 'green' : 'red')}`)
    .join(` ${ui.symbol('bullet')} `);
  const tail = [retry ? ` (${retry})` : '', note ? ` (${note})` : ''].join('');
  return `${mark} ${ref}${chain ? `  ${chain}` : ''}${tail}`;
}

// REQ-UX-050/052/053: riga di avanzamento su stderr. Con il colore la riga si
// aggiorna sul posto con spinner e timer, senza colore sono righe normali di
// inizio fase; con --json non viene scritto nulla.
export function createReporter({ stream = process.stderr, noColor = false, json = false, env = process.env, unicode, now = Date.now, intervalMs = 250 } = {}) {
  const ui = createUi({ stream, noColor, json, env, unicode });
  let active = false;
  let phase = '';
  let startedAt = 0;
  let frame = 0;
  let timer = null;
  const steps = [];

  const elapsed = () => {
    const seconds = Math.max(0, Math.floor((now() - startedAt) / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  };

  const render = () => {
    if (!active || json || !ui.color) return;
    const spinner = ui.unicode ? SPINNER[frame % SPINNER.length] : '-';
    frame += 1;
    stream.write(`\r${spinner} ${phase} ${elapsed()}\u001b[K`);
  };

  // REQ-UX-053: il timer dello spinner vive solo finché la riga è attiva.
  const startTimer = () => {
    if (!ui.color || timer) return;
    timer = setInterval(render, intervalMs);
    timer.unref?.();
  };
  const stopTimer = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  };

  const finish = (summary = '') => {
    stopTimer();
    steps.length = 0;
    const wasActive = active;
    active = false;
    if (json) return;
    if (wasActive && ui.color) stream.write('\r\u001b[2K');
    if (summary) stream.write(`${summary}\n`);
    else if (wasActive && ui.color) stream.write('\n');
  };

  return {
    start(nextPhase) {
      phase = String(nextPhase ?? '');
      startedAt = now();
      frame = 0;
      active = true;
      if (json) return;
      if (ui.color) { render(); startTimer(); return; }
      stream.write(`${phase}\n`);
    },
    tick(nextPhase) {
      if (!active) return;
      const changed = nextPhase !== undefined && String(nextPhase) !== phase;
      if (changed) phase = String(nextPhase);
      if (json) return;
      if (ui.color) { render(); return; }
      if (changed) stream.write(`${phase}\n`);
    },
    // REQ-UX-051: un passo eseguito entra nella catena del tentativo.
    step(label, ok) {
      if (!active) return;
      steps.push({ label: String(label), ok: Boolean(ok) });
    },
    // REQ-UX-051: la riga live diventa la riga permanente di esito.
    finishAttempt({ ref, ok = false, retry, note } = {}) {
      finish(attemptLine({ ref, ok, parts: steps, retry, note }, { ui }));
    },
    finish,
  };
}
