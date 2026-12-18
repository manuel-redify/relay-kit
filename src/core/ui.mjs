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

export function progressBar(completed, total, { width = 12, ui = createUi() } = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const ratio = safeTotal === 0 ? 0 : Math.min(1, Math.max(0, Number(completed) / safeTotal));
  const filled = Math.round(ratio * width);
  return `${ui.symbol('filled').repeat(filled)}${ui.symbol('empty').repeat(width - filled)}`;
}

export function renderNextStep(actions = [], { ui = createUi(), separator = '', nextStep = '' } = {}) {
  const useful = actions.filter((action) => action?.command);
  if (!useful.length) return '';
  const [primary, secondary] = useful;
  const lines = [separator, `${nextStep} ${ui.symbol('arrow')} ${primary.command}`].filter(Boolean);
  if (secondary) lines.push(`${ui.symbol('bullet')} ${secondary.text}${secondary.command ? ` ${ui.symbol('arrow')} ${secondary.command}` : ''}`);
  return lines.join('\n');
}

export function createReporter({ stream = process.stderr, noColor = false, json = false, env = process.env, unicode, now = Date.now } = {}) {
  const ui = createUi({ stream, noColor, json, env, unicode });
  let active = false;
  let phase = '';
  let startedAt = 0;
  let frame = 0;

  const elapsed = () => {
    const seconds = Math.max(0, Math.floor((now() - startedAt) / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  };

  const render = () => {
    if (!active || json) return;
    if (!ui.color) {
      stream.write(`${phase}\n`);
      return;
    }
    const spinner = ui.unicode ? SPINNER[frame % SPINNER.length] : '-';
    frame += 1;
    stream.write(`\r${spinner} ${phase} ${elapsed()}`);
  };

  return {
    start(nextPhase) {
      phase = String(nextPhase ?? '');
      startedAt = now();
      active = true;
      render();
    },
    tick(nextPhase) {
      if (!active) return;
      if (nextPhase !== undefined) phase = String(nextPhase);
      render();
    },
    finish(summary = '') {
      if (json) return;
      if (active && ui.color) stream.write('\r\u001b[2K');
      if (summary) stream.write(`${summary}\n`);
      else if (active && ui.color) stream.write('\n');
      active = false;
    },
  };
}
