// REQ-RUN-005: ai programmi esterni relay passa solo un ambiente filtrato.
// Su Windows le variabili arrivano con il nome originale (es. `Path`): il confronto è senza maiuscole.
const ALWAYS = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA'];
const ALWAYS_SET = new Set(ALWAYS.map((name) => name.toLowerCase()));
const SECRET = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i;

export function filteredEnv(config = {}, extra = {}) {
  const allow = new Set((config.env?.allow ?? []).map(String));
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (allow.has(name)) { env[name] = value; continue; }
    const lower = name.toLowerCase();
    if (ALWAYS_SET.has(lower) || lower.startsWith('node_') || name === 'PI_CODING_AGENT_DIR') { env[name] = value; continue; }
    if (SECRET.test(name)) continue;
    // ogni altra variabile non entra nell'ambiente filtrato
  }
  for (const [name, value] of Object.entries(extra)) if (value !== undefined) env[name] = String(value);
  return env;
}
