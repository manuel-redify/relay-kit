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

# Decisioni M4

- REQ-RUN-002.3 indica solo `<local.server.baseUrl>/health`, ma il server llama espone `/health` e `/models` alla radice: `checkServer` e `listModels` provano prima l'`baseUrl` e poi la radice quando l'`baseUrl` finisce per `/v1`.
- Il merge conflittuale di REQ-RUN-041 annulla il merge, elimina worktree e branch del task e li ricrea dal branch della feature aggiornato: i commit del tentativo conflittuale si perdono, tradeoff scelto per non lasciare worktree in stati intermedi.
- Su Windows le variabili d'ambiente arrivano con il nome originale (`Path`): il confronto con l'elenco chiuso di REQ-RUN-005 e il prefisso `NODE_*` sono senza maiuscole, altrimenti `PATH` non passa ai programmi figli.
- `env.allow` è l'unico modo per far passare una variabile il cui nome contiene `KEY`, `TOKEN`, `SECRET`, `PASSWORD` o `CREDENTIAL`; `PATHEXT` non è aggiunto all'elenco: la shell Windows risolve `node` e `git` anche senza, come verificato a runtime.
- Gli allarmi di REQ-RUN-045 e REQ-STS-040..043 sono rimandati a M7: `run` stampa il riepilogo ma non valuta ancora gli allarmi. (Supersita in M7: la valutazione alla fine di `run` è implementata, vedi "Decisioni M7".)
- Il recupero dei lease scaduti (sezione 9.9) scrive solo la riga in `LOG.md`: non registra eventi in `runs.jsonl` e non conta come tentativo (REQ-ALG-063).
- L'evento `attempt` si registra quando l'esito è definitivo (gate rosso, merge conflittuale, gate di integrazione rosso, merge riuscito): su interruzione o server non disponibile il tentativo non viene contato.
- `integrationGate` restituisce `passed` (come `taskGates`): il ciclo controlla `gate.passed`; un controllo su `gate.ok`, proprietà inesistente, segnava sempre rosso il gate di integrazione.
- Nei test `local.piCommand` punta a un `pi.cmd` finto che lancia lo script Node con `%*`: `runPi` costruisce la riga di comando con i flag verificati e la shell la passa intera allo script.
- Quando `local.server.exe` manca, `serverStartCommand` restituisce `null` e `run` stampa come avviare il server manualmente invece di presentare il suggerimento di configurazione come se fosse il comando (REQ-ERR-005); `startServer` rifiuta `autostart` senza `exe` con un errore di ambiente.

# Decisioni M5

- REQ-REV-025 "non deve cambiare altro": se il reviewer modifica i file, relay li riporta allo stato precedente (`checkout -- .` + `clean -fd`), scrive `reviewer_modified_files` in `LOG.md` e applica comunque il verdetto estratto.
- `attempts` torna a 0 quando il passaggio cloud prende in carico un task (anche `paused`): lo storico resta in `runs.jsonl`, dove conta l'evento `attempt`.
- REQ-ALG-100: `quota.patterns` viene confrontato con l'uscita del programma e con il codice di uscita come stringa, senza distinzione tra maiuscole e minuscole.
- Con `--model` assente non viene passato il flag `-m`: il programma cloud usa il suo modello predefinito.
- La quota durante la fase di review termina il comando con il codice 3 senza cambiare lo stato dei task: la regola 9.14 si applica solo al lavoro cloud.
- `--max-tasks` vale per ciascuna fase separatamente: con `--only cloud` non limita la review e viceversa.
- `review_rounds` aumenta prima del confronto con `maxReviewRounds`: il secondo verdetto `changes` consecutivo porta a `needs_human` (S-17).
- Un fix task è "aperto" se il suo stato non è `merged` né `approved`; un task rivisto rientra in review solo se ha almeno un fix `approved` e nessuno aperto (REQ-ALG-055 + REQ-REV-020).
- L'impatto di 9.7 viene calcolato dentro `mergeSequence` quando si fonde un fix task: la lista `impacted` del verdetto resta nel frontmatter del fix task.
- Il diff per `resume.md` si legge prima del commit WIP (`git add -A` + `diff --cached`), così anche i file nuovi finiscono nell'elenco.
- Il lease viene azzerato quando il task va in `paused`: alla ripresa il worktree esistente viene riusato.
- L'esito negativo del programma cloud riusa `fail_reason: pi_error`, lo stesso della sezione 9.9.
- Il prompt del reviewer viene scritto in `<integration>/.relay-task/review.md` e il messaggio è "Leggi il file .relay-task/review.md ed esegui le istruzioni": supera i limiti di lunghezza della riga di comando.
- Quando i tentativi cloud di un task sono finiti (S-16), il comando porta il task a `escalate` con `needs_human`, elimina il worktree, notifica `needs_human` ed esce con il codice 4.
- Nei test S-17 lo stato dei fix task viene imposto a mano (uno `approved`, l'altro `merged` con `needs_human`): così il task originale rientra in review senza attivare la promozione automatica di REQ-ALG-056.

# Decisioni M6

- Il codice 4 di `close`/`close-prd` è imposto con `process.exitCode`: il bin mappa solo le classi `USAGE`/`ENVIRONMENT`/`LOCK` su 2/5/6, gli altri comandi restituiscono il valore numerico.
- Una fase errata (prepare senza `pronta_per_chiusura`, `--approve` senza `closing`, `--finish` senza `ready_to_merge`) lancia un `Error` semplice → codice 1; `--approve` e `--finish` insieme e lo slug mancante → `USAGE` (codice 2).
- La preparazione è idempotente: con fase già `closing` o `ready_to_merge` termina con messaggio e codice 0 senza chiamare i modelli.
- `STATE.json` mancante viene ricreato con `ensureFeatureState`; il worktree di integrazione mancante viene ricreato con `createFeatureBranch` (riuso del branch esistente).
- Il verdetto finale (B.3) usa `verdict: approve|changes` e `severity: blocking|minor`; dopo l'unico retry una risposta non valida diventa un problema bloccante sintetico per ciascun gruppo di diff → codice 4.
- La distillazione (B.4) accetta da 3 a 10 voci oppure la lista vuota; dopo due risposte non valide la lista resta vuota con avviso nel report e non blocca la chiusura; senza learnings il passo è saltato.
- La quota durante la chiusura termina con codice 3 senza scrivere lo stato (`quotaStop`), come la review.
- I fix task di tracciabilità e review finale prendono `test_cmd` da `config.gates.test` quando presente; i file seguono la catena: percorsi nell'uscita → file dei `testGlobs` → file dei task → `PLAN.md` (il frontmatter richiede `files` non vuoto).
- Il `test_cmd` del fix `no-debug`/`no-secrets` è il comando di ricerca della piattaforma (`findstr` su win32, `grep` altrove), perché `test_cmd` ammette solo i prefissi di `security.testCmdPrefixes`.
- Le fasi di chiusura usano `withLock(root, slug)` per le operazioni git e `withLock(root, 'state')` per la scrittura di `STATE.json`.
- `featurePhase` deriva da `plan.status` più gli stati dei task: `closing`/`ready_to_merge` → `in_chiusura`, tutti `approved` → `pronta_per_chiusura`, altrimenti `in_esecuzione`.
- Un passo che crea fix task riporta la feature in `executing`, notifica `close_fix_tasks` (messaggio più comando `relay run`) ed esce con codice 4: sono `relay run` a eseguirli.
- `DOD-REPORT.md` e `MERGE-SUMMARY.md` stanno nella cartella della feature, la distillazione in `distill.json`: non sono file git.
- `close` non esegue mai il merge (REQ-CLS-077): `--approve` stampa i tre comandi e `--finish` verifica `git merge-base --is-ancestor` prima di ripulire.
- Il messaggio `closeFixTasks` non contiene il suffisso "Esegui:": lo aggiunge `notify` con il `command` passato (`relay run`).
- Il `git add -A` di `--approve` precede `git.excludeTaskFolder`, così i prompt di `.relay-task/` non finiscono nel commit dei learnings.
- Nei test M6 i fix task non vengono sottoposti a `validate()`: la regex del controllo `sezione obbligatoria vuota` (`/## Obiettivo\s*$/m`) segnala come vuota ogni intestazione seguita da riga vuota, cioè lo stile di `templates/task.md`. Difetto latente del validatore M1, non corretto in M6. Corretto in seguito: il controllo verifica il corpo della sezione dalla riga dell'intestazione alla successiva (`sectionText` in `src/core/validator.mjs`), così un task ben formato non viene più segnalato.

# Decisioni successivi a M6

- `validate` applica ora l'intera riga "Task, sezioni" di REQ-VAL-002: oltre alle sezioni vuote, segnala come errore una sezione obbligatoria assente (`sezione obbligatoria mancante`) e come avviso un `Obiettivo` oltre 300 caratteri. L'avviso non blocca `relay approve`, che reagisce solo agli errori.
- I controlli nuovi usano `sectionText`, che restituisce `null` se la sezione manca: da lì derivano sia "mancante" sia "vuota", con un solo punto che legge il corpo della sezione.
- I test M4/M5 costruiscono task con la sola sezione `Obiettivo` e passano comunque: quei fixture hanno già altri errori di validazione, quindi `actionsRequired` restituisce già "Correggi gli errori di validazione". `close` non chiama `validate()` (vedi la nota sopra).

# Decisioni M7

- `--from` è ripetibile: `parse` accumula i valori in una lista. Le sorgenti sono file `runs.jsonl` o cartelle `.relay/stats`; un percorso mancante viene ignorato (REQ-STS-022 non specifica il comportamento, scelta più semplice). Con `--from` la sorgente predefinita del progetto non viene letta.
- Le metriche di REQ-STS-020 si raggruppano per `<model>|<server_params_hash>` sugli `attempt` locali; gli eventi che non hanno modello (escalation, review_verdict, attempt cloud) si associano ai task del gruppo, e `quota_interruption` si conta per uguaglianza di `model` (l'evento non ha hash).
- "Task approvato" vale il task con un verdetto `approve` o un `changes` senza problemi bloccanti, la stessa regola di `applyVerdict`; se i token cloud mancano (OpenCode non li riporta ancora) la metrica è nulla, come da tabella.
- Il tasso di rigetto usa il primo verdetto del task (ordinato per `ts`) con `blocking > 0`, sul totale dei task con almeno un verdetto.
- La finestra dell'allarme ordina i task locali per il primo `attempt` (ts) e prende gli ultimi `stats.window`: sotto la metà non si valuta e non si tocca la notifica. `--model` filtra i gruppi ma non la finestra.
- La notifica dell'allarme usa il messaggio esatto di REQ-STS-043 passato con `command: ''`: `notify` non appende ". Esegui: " quando il comando è vuoto (per gli altri eventi il testo resta invariato, hanno tutti un comando). Quando l'allarme non scatta si cancella la chiave con `active: false` (REQ-NTF-006); l'evento `alarm` si registra invece a ogni scatto, la notifica resta deduplicata.
- Gli allarmi alla fine di `run` (REQ-RUN-045) si valutano prima del riepilogo; il `--dry-run` è escluso perché non esegue task.
- L'evento `approved` (REQ-APP-006) si registra solo al primo approvamento, riconosciuto dal messaggio senza "già approvato", con `target` `masterplan` o `plan`.
- L'evento `feature_closed` usa i campi di REQ-STS-012 (`escalations`, `fix_tasks`); report e riepilogo di `close` tengono i nomi `escalation`/`fixes` di `numbersOf`.
- Con `--baseline` gli eventi di `--from` partecipano anche alla finestra dell'allarme, ma evento e notifica si scrivono sempre nella radice corrente.
- La riga di confronto della baseline (REQ-STS-021) mette a confronto il pass al primo tentativo della finestra con `firstPass` della baseline.

# Decisioni successive a M7 — contesto del reviewer come parte separata

- Il contesto della review (batch, final, distill) passa da `options.context` di `composePrompt` e non più dalla variabile `{{CONTEXT}}`: il prompt diventa ruolo `---` regole `---` contesto, come chiede REQ-ALG-080, e riscrivere un file di ruolo non può più perdere i dati in modo silenzioso (le variabili non usate non danno errore; era la causa dei 8 fallimenti M5 dopo la riscrittura di `roles/reviewer.md`).
- I call site restano tre: `composeBatchPrompt` (REQ-REV-023), `finalReview` (REQ-CLS-040) e `distillLearnings` (REQ-CLS-050). `FEATURE` e `TASKS` restano passate come variabili (inutilizzate dai ruoli attuali, come per `TASK_REF`/`WORKTREE` del developer).
- I ruoli `developer` e `plan`/`plan-prd` non richiedono modifiche: il developer riceve contratto e contesto già come parti separate, i planner hanno conservato tutti i loro segnaposto.
- La modalità batch è dichiarata nel contesto con `## Modalità` + `batch`, stesso formato della distillazione; `final` non la dichiara (i dati — piano e diff — la fanno comunque distinguere), marker opzionale se servisse.

# Decisioni M8

- REQ-NFR-005 (messaggi utente): coprono solo le stringhe che relay stampa davvero — letterali di `console`, di `new Error`/`environmentError`/`usageError`, `warnings`/`reasons`/`actionsRequired` e i problemi del validatore. Restano escluse: i corpi dei documenti generati (DOD-REPORT, MERGE-SUMMARY, masterplan, prompt), gli identificatori interni, gli array di errore mai stampati e i comandi shell (per esempio `findstr` in `src/close/gate.mjs`), che non sono messaggi utente. La copertura è verificata da `test/m8-messages.test.mjs`.
- Notifiche su Windows: `spawnLine` lancia via shell su `win32` e PowerShell altrove, con le stringhe racchiuse tra singoli apici; `RELAY_POWERSHELL` permette di sovrascrivere l'interprete nei test e `RELAY_NOTIFY_TEXT` inietta il testo. Il processo figlio è staccato (`detached` + `unref`) perché la notifica non deve bloccare relay (REQ-NFR-004, test in `test/m8-notify.test.mjs`).
- Convenzione dei test Windows: `const skipWindows = process.platform !== 'win32' ? 'richiede Windows' : false;` passato come `{ skip: skipWindows }`: la suite gira anche su Linux e i test che richiedono Windows vengono saltati con un motivo leggibile (REQ-NFR-004).
- REQ-SCH-002: `src/core/schema.mjs` costruisce `SCHEMAS` da `DEFAULTS` (config), `STATES` (calculations) ed `REQUIRED_SECTIONS` (validator): una sola copia dello schema, condivisa da `relay schema` e dal validatore.
- REQ-ERR-001: `bin/relay.mjs` accoda messaggio e stack in `<root>/.relay/relay-error.log` (best effort) e tiene su stderr solo il messaggio breve; la mappa dei codici resta USAGE→2, ENVIRONMENT→5, LOCK→6, default→1.
- REQ-ALG-122: `featureActions(feature, config)` è estratto da `actionsRequired` in `src/core/calculations.mjs` e usato da `renderIndexes` quando `approve` passa la lista delle azioni vuota: il masterplan per PRD riporta comunque fase, percentuali, bloccati e azione di ciascuna feature.
- Init e template: `relay init` crea `.relay/templates/` e vi copia i file di `templates/` del pacchetto. Un file già presente non viene mai sovrascritto, come per `config.json` (REQ-INIT-008), così l'utente può personalizzare i template; la sezione 6.4 e REQ-INIT-002 del PRD sono state aggiornate di conseguenza. La radice del pacchetto è ora `packageRoot` in `src/core/paths.mjs`, condivisa da `init` e `prompt`.

# Decisioni successive a M8 — tabella dei task in PLAN.md

- La sezione `## Task` di `PLAN.md` è generata da relay (`src/core/planTable.mjs`) tra i marker `<!-- relay:tasks:begin -->` e `<!-- relay:tasks:end -->`, a partire dai frontmatter dei task: id, titolo, esecutore, rischio, dipendenze, file e id dei criteri coperti. Il planner non la scrive (REQ-PLN-023).
- La riscrittura è agganciata a `renderIndexes`, quindi vale per status, approve, resume, run, review, close e close-prd (REQ-ALG-124), e avviene anche a fine sessione di `relay plan`. `relay status` e `currentActions` rigenerano prima di validare, così i fix task appena creati non appaiono come tabella desincronizzata.
- `validate` segnala come errore la sezione assente o le righe che non corrispondono ai task, con l'istruzione di eseguire `relay status`: il validatore resta in sola lettura e nessun comando ripara i propri errori.
- La sezione `## Task` viene sempre riscritta in fondo al corpo: `close` e `finalReview` leggono `## Obiettivo` con una regex che si ferma alla prossima intestazione, e l'ordine delle sezioni scritte dal planner non deve dipendere da relay.
- I fixture dei test che costruiscono una feature chiamano `renderPlanTables` dopo aver scritto i task: la tabella è un prodotto del codice reale, non una copia scritta a mano da mantenere.

# Decisioni successive a M8 — riferimento modello

- REQ-ALG-084: la verifica è in `assertModelReference` (`src/integrations/opencode.mjs`) e viene chiamata al punto d'uso, dentro `runOpenCode` e in `launchPlanner` solo quando il template contiene `{model}`. Così `--dry-run` e i comandi che non lanciano OpenCode non vedono errori, e `relay review` termina con codice 5 al primo uso del modello invece di farlo respingere da OpenCode e proseguire con i gate.
- `cloud.plannerCommand` resta un template dell'utente: relay non inserisce `-m {model}` nel comando, perché un wrapper personalizzato potrebbe non accettare il flag. Il segnaposto `{model}` esiste già (REQ-PLN-021); se il comando non lo usa, `cloud.models.planner` non ha effetto.
- I riferimenti validi hanno una sola barra (`provider/model`, per esempio `opencode/mimo-v2.6-flash-free`): OpenCode rifiuta sia il nome display sia l'id senza provider, come verificato con `opencode run -m`. I fixture dei test usano `fake/<modello>` di conseguenza.
