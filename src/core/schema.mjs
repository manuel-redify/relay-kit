import { DEFAULTS } from './config.mjs';
import { STATES } from './calculations.mjs';
import { REQUIRED_SECTIONS } from './validator.mjs';

// REQ-SCH-002: la descrizione deriva dalle stesse definizioni del validatore
// (DEFAULTS, STATES, REQUIRED_SECTIONS): non ci sono due copie dello schema.
export const SCHEMAS = {
  config:{title:'Configurazione',fields:`Valori predefiniti dell’appendice B.1; oggetto JSON con chiavi: ${Object.keys(DEFAULTS).join(', ')}.`},
  masterplan:{title:'Masterplan',fields:'prd: slug; title: testo; sources: lista di testi; hash: SHA-256; status: draft|approved; features: lista non vuota.'},
  plan:{title:'Piano feature',fields:'feature: testo; prd: slug opzionale; title: testo; status: draft|approved; priority: low|normal|high; acceptance: lista di AC-n con text e verify auto|manual. Sezioni del corpo: Obiettivo (obbligatoria) e Task (tabella dei task, generata da relay: non scriverla né modificarla).'},
  task:{title:'Task',fields:`id: testo di almeno 3 cifre; feature: testo; title: testo; status: ${STATES.join('|')}; executor: local|cloud; files: lista; test_cmd obbligatorio per local; sezioni del corpo: ${REQUIRED_SECTIONS.join(', ')}.`},
  verdict:{title:'Verdetto',fields:'Verdetto JSON del reviewer secondo appendice B.'}
};
export function schema(name, json=false) { const item=SCHEMAS[name]||SCHEMAS.config; return json ? {name:name||'config',...item} : `# ${item.title}\n\n${item.fields}\n`; }
