# Decisioni M1

- Il nucleo usa moduli ESM Node.js e `yaml`; gli schemi esposti da `relay schema` sono definiti in `src/core/schema.mjs`, condivisi dal validatore.
- Le operazioni di modifica del frontmatter sostituiscono solo la riga del campo e mantengono il resto del documento.

# Decisioni M2

- Il modello dati aggiunge `root`, `date` e `provider` ai campi della sezione 10.9. Servono all'intestazione dell'indice e al messaggio di sintesi.
- I testi dei file entrano nel modello in `files[].text`. Così `index`, `slice` e `impact` lavorano solo sui dati e non rileggono il disco.
- `relay map show` ricostruisce il modello con il provider scelto. Non legge `graph.json` e non dipende da un `relay map` precedente.
- `relay map impact` legge `importedBy` da `graph.json`, come chiede REQ-MAP-003.
- `relay map` non prende i blocchi della sezione 9.10. Il comando non cambia lo stato di feature, di task o di masterplan.
- Il provider `generic` non rileva le rotte Next. La sezione 10.9 le richiede al provider `ts`.
- La soglia del 50% di REQ-MAP-013 conta i file con estensione di linguaggio in `src/map/scan.mjs`. I file `.md`, `.json` e `.css` non contano.
- Il provider `ts` legge solo le estensioni di REQ-MAP-022. Il provider `generic` marca come codice le estensioni delle famiglie di REQ-MAP-031.

# Decisioni M3

- Il modello viene sostituito prima della composizione: un `{{...}}` non presente nelle variabili del comando è un errore `USAGE` (REQ-PLN-010).
- Le regole del progetto entrano nel prompt sotto il titolo `# Regole del progetto`, come li descrive `roles/planner.md`.
- `PREVIOUS_MASTERPLAN` punta allo stesso file: all'aggiornamento relay riscrive solo `prd`, `title`, `sources`, `hash` e `status` e conserva `features`, così il planner legge la versione precedente (REQ-PLN-002).
- `ACTIVE_FEATURES` è l'insieme degli slug non chiusi dei masterplan più le cartelle di `.relay/features/`; quando è vuoto vale `nessuno`, come gli altri valori mancanti.
- `PRD_PATHS`, `ACTIVE_FEATURES` e `CLOUD_ONLY_PATTERNS` sono elenchi separati da virgola: nel modello compaiono accanto a un'etichetta su una riga sola.
- `MASTERPLAN_ENTRY` vale `nessuna` e `BRIEF` vale `nessuno`, come indicato nella tabella REQ-PLN-012.
- La modalità `print` non ha una sessione: relay stampa `relay validate` e `relay approve` nei passi successivi, mentre la validazione e il controllo REQ-PLN-002 partono solo dopo una sessione interattiva.
- Il `PLAN.md` iniziale ha `acceptance: []`: il validatore lo segnala come `piano incompleto` finché il planner non lo completa.
- `--prd` di `relay plan` sceglie il masterplan in cui cercare lo slug; il campo `prd` del `PLAN.md` è scritto solo quando la feature è in un masterplan `approved`.
- Il `title` di un nuovo masterplan è lo stem del primo file del PRD; il `title` del `PLAN.md` iniziale viene dalla voce del masterplan, oppure è lo slug.
- Un masterplan esistente che non è YAML valido è considerato assente e riscritto.
- `relay map` è richiamato in silenzio: il riepilogo entra nel risultato di `--json` e l'errore è solo un avviso (REQ-PLN-001.6, REQ-PLN-003.4).
- I messaggi dei comandi `plan-prd` e `plan` stanno in `src/cli/messages.mjs`, come gli altri.
