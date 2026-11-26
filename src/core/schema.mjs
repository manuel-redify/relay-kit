export const SCHEMAS = {
  config:{title:'Configurazione',fields:'Valori predefiniti dell’appendice B.1; oggetto JSON con backlogCap, gates, local, cloud, limits, security e notify.'},
  masterplan:{title:'Masterplan',fields:'prd: slug; title: testo; sources: lista di testi; hash: SHA-256; status: draft|approved; features: lista non vuota.'},
  plan:{title:'Piano feature',fields:'feature: testo; prd: slug opzionale; title: testo; status: draft|approved; priority: low|normal|high; acceptance: lista di AC-n con text e verify auto|manual.'},
  task:{title:'Task',fields:'id: testo di almeno 3 cifre; feature: testo; title: testo; status: todo|running|paused|escalate|merged|approved|needs_update; executor: local|cloud; files: lista; test_cmd obbligatorio per local.'},
  verdict:{title:'Verdetto',fields:'Verdetto JSON del reviewer secondo appendice B.'}
};
export function schema(name, json=false) { const item=SCHEMAS[name]||SCHEMAS.config; return json ? {name:name||'config',...item} : `# ${item.title}\n\n${item.fields}\n`; }
