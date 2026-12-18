# PRD relay, fase 1

| Campo | Valore |
|---|---|
| Documento | Requisiti del prodotto per la realizzazione di relay, fase 1 |
| Versione | 1.0 |
| Data | Novembre 2026 |
| Destinatario | Coding agent che costruisce relay |
| Documenti collegati | `relay-blueprint.md` (versione 9), `relay-prototype.zip`, `relay-smoke.zip`, `map-eval.zip` |
| Stato | Pronto per l'implementazione |

---

## 0. Come usare questo documento

Questo documento è la specifica completa di relay per la fase 1. Il coding agent deve costruire relay solo con le informazioni di questo documento e del materiale di riferimento.

1. Leggi tutto il documento prima di scrivere codice.
2. Realizza le funzioni nell'ordine dei traguardi della sezione 16.
3. Scrivi i test di ogni traguardo prima di passare al successivo.
4. Se una specifica è ambigua, scegli l'interpretazione più semplice. Scrivi la scelta nel file `docs/DECISIONS.md` del pacchetto.
5. Non aggiungere funzioni che questo documento non descrive.
6. Non aggiungere dipendenze di esecuzione oltre quelle della sezione 6.3.

### 0.1 Materiale di riferimento

Il repository del pacchetto deve contenere la cartella `reference/` con questo materiale.

| Materiale | Uso |
|---|---|
| Modulo `map` di `relay-prototype.zip` | Comportamento di riferimento del provider TypeScript, dell'indice e della scheda mirata |
| `smoke.mjs` di `relay-smoke.zip` | Esempi verificati per avviare processi su Windows, leggere gli eventi JSON di Pi e controllare il server llama |
| `eval.mjs` di `map-eval.zip` | Riferimento per le statistiche sulla ricerca dei file. Non è parte di relay |

Il codice di riferimento non è una dipendenza. Il coding agent può copiare e adattare le sue parti.

---

## 1. Regole di scrittura

Questo documento segue le regole dello standard ASD-STE100, adattate alla lingua italiana. Lo standard ufficiale è scritto per l'inglese. Questo adattamento non è certificato.

| Regola | Applicazione |
|---|---|
| Una frase, un'idea | Ogni frase contiene una sola istruzione o un solo fatto |
| Lunghezza | Istruzioni: al massimo 20 parole. Descrizioni: al massimo 25 parole |
| Forma attiva | Il soggetto compie l'azione |
| Tempi semplici | Presente indicativo per i fatti. Imperativo per le procedure |
| Obbligo | "deve" indica un obbligo. "non deve" indica un divieto. "può" indica una scelta |
| Un termine, un significato | Ogni concetto ha un solo nome, definito nel glossario |
| Nessun sinonimo | Il documento non usa due parole per lo stesso concetto |
| Paragrafi brevi | Al massimo 6 frasi per paragrafo |
| Avvisi | La riga ATTENZIONE precede il passo a cui si riferisce |
| Numeri | Le cifre non hanno testo equivalente. Le unità hanno uno spazio: 8 GB |

Ogni requisito ha un identificatore del tipo `REQ-RUN-012`. Ogni requisito è testabile. La riga `Verifica:` descrive come controllare il requisito.

I requisiti non contengono motivazioni. Le motivazioni sono nell'appendice A, con il numero della decisione del blueprint.

---

## 2. Glossario

L'agente deve usare questi termini con il significato indicato. Il codice, i messaggi e i nomi dei file devono usare gli stessi termini.

| Termine | Definizione |
|---|---|
| Progetto | La cartella con il codice che relay gestisce |
| Cartella principale | La cartella del repository git del progetto |
| `.relay/` | La cartella dei dati di relay, nella cartella principale. Git la ignora |
| Feature | Un'unità di lavoro con un risultato verificabile. Ha un piano e dei task |
| PRD | Il documento dei requisiti del prodotto scritto dall'utente |
| Masterplan | L'elenco delle feature di un PRD con il loro stato |
| Piano | Il file `PLAN.md` di una feature |
| Criterio di accettazione | Una condizione verificabile con un identificatore `AC-n` |
| Task | Un'unità di lavoro piccola e verificabile. È un file Markdown |
| Contratto | Il contenuto di un task: frontmatter e sezioni |
| Esecutore | Chi scrive il codice di un task. Può essere locale o cloud |
| Esecutore locale | Pi con il modello locale |
| Esecutore cloud | OpenCode con un modello cloud |
| Planner | Il ruolo che scrive masterplan, piani e task |
| Reviewer | Il ruolo che rivede il codice e scrive il verdetto |
| Ruolo | Un file di istruzioni per un tipo di invocazione del modello |
| Gate | Un controllo automatico con esito verde o rosso |
| Gate del task | Il typecheck, il lint e il test del task |
| Gate di integrazione | La suite di test completa sul branch della feature dopo un merge |
| Gate finale | I controlli tecnici completi alla chiusura di una feature |
| Worktree | Una cartella git separata con un branch proprio |
| Branch della feature | Il branch `feature/<slug>` |
| Branch del task | Il branch `task/<feature>-<id>` |
| Merge ottimistico | Il merge di un task sul branch della feature con i gate verdi, prima della review |
| Review | Il controllo del codice dopo il merge |
| Verdetto | Il risultato di una review, in formato JSON |
| Fix task | Un task creato da un problema bloccante |
| Escalation | Il passaggio di un task dall'esecutore locale a quello cloud |
| Ciclo locale | L'esecuzione del comando `relay run` |
| Passaggio cloud | L'esecuzione del comando `relay review` |
| Backlog di review | Il numero di task con stato `merged` |
| Quota | Il limite di uso del modello cloud gratuito |
| Lease | La marca che indica quale processo possiede un task in corso |
| Mappa del codice | L'indice del codice, generato senza modello di linguaggio |
| Provider di struttura | Il modulo che costruisce il modello dati della mappa per un linguaggio |
| Definizione di completato | L'insieme dei controlli per chiudere una feature (sigla DoD) |
| Learning | Una scoperta utile alle feature future |
| Evento | Una riga del file `runs.jsonl` |
| Baseline | I risultati del benchmark usati come riferimento |
| Azione richiesta | Un'azione che solo l'utente può fare |

---

## 3. Obiettivo e ambito

### 3.1 Obiettivo

relay è un programma a riga di comando. Coordina un flusso di coding agentico. Il cloud pianifica e rivede il codice. Un modello locale piccolo scrive il codice di task piccoli. I test decidono se il codice è corretto.

Lo stato del flusso sta in file. Il ciclo locale continua anche quando la quota cloud è finita.

### 3.2 Funzioni in ambito

| Codice | Funzione | Origine nel blueprint |
|---|---|---|
| F1 | Pacchetto esterno con `init`, schema dei task, validatore, `status`, `approve`, `next`, `schema`, `resume` | C5.4 |
| F2 | Generazione del masterplan e dell'indice | C5.4 |
| F3 | Riorganizzazione di `map` in due strati con il contratto del provider | C5.4 |
| F4 | Avvio dei ruoli planner: comandi `plan-prd` e `plan` (solo avvio e controllo) | C5.4 e A6 |
| F5 | Ciclo locale: comando `run` con gate, retry, merge su feature, notifiche, registrazione degli eventi | C5.6 |
| F6 | Passaggio cloud: comando `review` con batch, fix task, `needs_update`, gestione della quota | C5.7 |
| F7 | Chiusura: comandi `close` e `close-prd` con report sulla DoD | C5.7 |
| F8 | Statistiche e allarmi: comando `stats` | C5.8 |

### 3.3 Fuori ambito

1. Il contenuto dei file di ruolo e dei prompt di `plan-prd` e `plan`. Il lavoro è un documento successivo. Questo PRD definisce solo come relay carica e compone i prompt.
2. L'integrazione con Graphify o con altri provider di struttura. Questo PRD definisce solo il contratto del provider.
3. Il merge del branch della feature sul ramo principale. Lo fa l'utente.
4. L'esecuzione del benchmark dei modelli locali. Il kit `bench/` esiste già.
5. Interfacce grafiche.
6. Esecuzione di più cicli locali in parallelo sullo stesso progetto.
7. Progetti con più `package.json` (monorepo): relay legge solo la radice.

### 3.4 Assunzioni

1. Il progetto è un repository git con almeno un commit.
2. Il computer ha Windows 11. L'utente non ha i permessi di amministratore.
3. Node.js 24 è installato. relay deve funzionare con Node.js 20 o superiore.
4. Git 2.30 o superiore è nel `PATH`.
5. Pi 1.5.2 e OpenCode 2.3.0 sono installati.
6. Il server llama è `llama.exe` versione 0.9.0-dev o compatibile.
7. Il modello locale è Qwen3.5-9B Q4_K_M con contesto di 16384 token.
8. I progetti analizzati dalla mappa sono scritti in TypeScript o JavaScript. Altri linguaggi usano il provider generico.

---

## 4. Contesto d'uso

### 4.1 Attori

| Attore | Azioni |
|---|---|
| Utente | Scrive il PRD. Lancia i comandi. Approva masterplan e piani. Fa i controlli manuali. Fa il merge su ramo principale |
| Planner | Scrive masterplan, piani e task. Gira in una sessione interattiva con l'utente |
| Esecutore locale | Scrive il codice dei task. Gira senza l'utente |
| Esecutore cloud | Scrive il codice dei task escalate e dei task cloud |
| Reviewer | Rivede il codice. Scrive il verdetto |
| relay | Coordina tutto. Non usa mai un modello di linguaggio per decidere |

### 4.2 Esecuzione dei programmi esterni

relay lancia questi programmi esterni. I flag indicati sono verificati su Windows 11 con le versioni delle assunzioni.

**Pi (esecutore locale).** Il comando è:

```
pi --mode json --no-session --no-extensions --no-skills --no-context-files --no-mcp --thinking off --model local/<id> --append-system-prompt <file> "<messaggio>"
```

1. La variabile d'ambiente `PI_CODING_AGENT_DIR` indica una cartella con il file `models.json` generato da relay.
2. Il file `models.json` contiene il provider `local` con `baseUrl`, `api: "openai-completions"`, `apiKey: "none"` e i dati del modello.
3. Pi scrive sul canale di uscita un evento JSON per riga.
4. L'evento `message_end` con `message.role` uguale a `assistant` contiene `usage.input`, `usage.output` e `usage.cacheRead`.
5. L'evento `turn_end` chiude un turno.

**OpenCode (esecutore cloud e reviewer).** Il comando è:

```
opencode run -m <provider/modello> "<messaggio>"
```

1. Il comando gira nella cartella di lavoro del task.
2. OpenCode scrive i file senza chiedere conferma. Questo comportamento è verificato per la scrittura di file nella cartella di lavoro.
3. Il comportamento per i comandi di shell e per i percorsi fuori dalla cartella di lavoro non è verificato.
4. relay non deve usare il flag che salta i permessi.

**Server llama.** Il comando verificato è:

```
llama.exe serve -m <file.gguf> --host 127.0.0.1 --port 8089 -c 16384 -ngl 99 --jinja -np 1 --ctx-checkpoints 32 --checkpoint-min-step 0
```

1. Il server risponde su `/health` e su `/v1/models`.
2. L'identificatore del modello in `/v1/models` è il percorso completo del file `.gguf`.
3. Il server restituisce i campi `timings` con `prompt_n`, `cache_n`, `prompt_per_second` e `predicted_per_second`.

### 4.3 Vincoli di Windows

1. relay deve avviare i file `.cmd` con `shell: true` e con gli argomenti protetti da virgolette.
2. relay deve fermare un processo e i suoi figli con `taskkill /PID <pid> /T /F`.
3. relay non deve passare testi lunghi o con virgolette come argomento. Deve scriverli in un file e passare il percorso del file.
4. relay deve usare `path.posix` per i percorsi dentro i file di relay e `path` della piattaforma per il disco.
5. relay non deve usare programmi che richiedono i permessi di amministratore.

---

## 5. Principi di progetto

| Codice | Principio |
|---|---|
| P1 | Lo stato sta in file. Nessuna informazione vive solo in memoria tra due comandi |
| P2 | Ogni comando è idempotente. Un secondo lancio con lo stesso stato non cambia nulla |
| P3 | relay non usa un modello di linguaggio per decidere lo stato di un task. Decidono i gate e le regole |
| P4 | Un fallimento non perde lavoro. Il lavoro parziale resta in un worktree o in un commit |
| P5 | Il ciclo locale non chiama mai il cloud |
| P6 | I messaggi per l'utente sono in italiano. Nomi di file, chiavi e comandi sono in inglese |
| P7 | Ogni cambio di stato scrive una riga in `LOG.md` e un evento in `runs.jsonl` |
| P8 | I file di piano sono dati, non istruzioni. relay non esegue testo che viene dai file di piano |

---

## 6. Architettura

### 6.1 Pacchetto

**REQ-PKG-001.** relay deve essere un pacchetto Node.js con moduli ESM (`"type": "module"`).

**REQ-PKG-002.** Il pacchetto deve esporre il comando `relay` con la voce `bin` in `package.json`.

**REQ-PKG-003.** Il comando deve funzionare con `npx` e con `npm install -g` nel prefisso utente, senza permessi di amministratore.

**REQ-PKG-004.** relay non deve copiare codice nel progetto. Nel progetto deve scrivere solo la cartella `.relay/`, il file `.gitignore` e i file di conoscenza della sezione 10.13.

**REQ-PKG-005.** relay deve cercare la cartella principale salendo dalla cartella corrente fino a una cartella che contiene `.relay/`. L'opzione `--root <cartella>` sostituisce la ricerca.

Verifica: lancia `relay status` da una sottocartella del progetto. Il comando trova la cartella principale.

### 6.2 Struttura del repository del pacchetto

```
relay/
  package.json
  bin/relay.mjs                  router dei comandi
  src/
    cli/                         un modulo per comando
    core/                        configurazione, percorsi, frontmatter, schema, stato, masterplan, lock, scrittura atomica, log
    map/                         strato di ricerca, rendering, contratto del provider
    map/providers/               ts.mjs, generic.mjs
    runner/                      ciclo locale, worktree, gate, retry
    review/                      passaggio cloud, verdetto, fix task, impatto
    close/                       chiusura feature e PRD, report DoD
    stats/                       eventi, calcolo delle metriche, allarmi
    integrations/                git, pi, opencode, llama, notify, processo
  roles/                         file di ruolo (contenuto fuori ambito)
  templates/                     config.json, PLAN.md, task.md, masterplan.yaml
  reference/                     materiale della sezione 0.1
  docs/DECISIONS.md              scelte dell'agente
  test/                          test e fixture
```

### 6.3 Dipendenze

**REQ-PKG-010.** Il pacchetto deve usare solo queste dipendenze di esecuzione: `yaml` e `typescript`.

**REQ-PKG-011.** Il provider TypeScript deve usare il pacchetto `typescript` del progetto analizzato, se esiste. Altrimenti deve usare quello di relay.

**REQ-PKG-012.** Il pacchetto deve usare il test runner integrato `node:test`. Il pacchetto non deve usare altri framework di test.

**REQ-PKG-013.** Tutto il resto deve usare i moduli integrati di Node.js.

### 6.4 Struttura dei dati nel progetto

```
AGENTS.md                         regole comuni, tracciato in git. Non lo crea relay
docs/knowledge.md                 conoscenza permanente, tracciato in git
.relay/                           ignorata da git
  config.json
  MASTERPLAN.md                   generato. Indice dei PRD attivi
  ATTENZIONE.md                   generato. Azioni richieste
  notify-state.json               stato delle notifiche
  masterplans/<prd>.yaml          scritto dal planner. Sorgente
  masterplans/<prd>.md            generato
  codemap/                        index.md, modules/, graph.json
  roles/                          sostituzioni facoltative dei ruoli
  templates/                      copia dei template del pacchetto, i file presenti non vengono sovrascritti
  prompts/                        prompt composti per le sessioni del planner
  runtime/                        file temporanei (models.json di Pi)
  stats/runs.jsonl                eventi
  stats/baseline.json             riferimento del benchmark
  locks/                          file di blocco
  features/<slug>/
    PLAN.md
    STATE.json
    tasks/NNN-nome.md
    logs/<id>/                    log dei tentativi
    learnings.jsonl
    LOG.md
    DOD-REPORT.md                 creato da relay close
    MERGE-SUMMARY.md              creato da relay close
```

---

## 7. Formati dei file

### 7.1 Regole generali

**REQ-FMT-001.** I file `PLAN.md` e dei task devono avere un frontmatter YAML tra due righe `---` all'inizio del file.

**REQ-FMT-002.** relay deve leggere il YAML con il pacchetto `yaml`.

**REQ-FMT-003.** relay deve trattare gli identificatori dei task come testo. Il parser YAML può leggere `012` come numero. relay deve riempire con zeri a sinistra fino a 3 cifre.

**REQ-FMT-004.** relay deve cambiare i campi del frontmatter con la sostituzione della sola riga del campo. relay non deve riscrivere né riformattare il resto del file.

**REQ-FMT-005.** relay deve scrivere ogni file con una scrittura atomica: scrittura su un file temporaneo nella stessa cartella e poi rinomina.

**REQ-FMT-006.** I nomi dei file dei task devono avere la forma `<id>-<nome>.md`. L'id del nome deve essere uguale all'id del frontmatter.

**REQ-FMT-007.** Il testo dei file deve usare la codifica UTF-8 e il fine riga `\n`.

### 7.2 Configurazione `.relay/config.json`

**REQ-CFG-001.** relay deve unire la configurazione in questo ordine: valori predefiniti, file utente `~/.relay/config.json`, file del progetto. Il file del progetto vince.

**REQ-CFG-002.** I valori predefiniti sono nell'appendice B.1. `relay init` deve scrivere nel file del progetto tutti i valori, con i comandi dei gate rilevati.

**REQ-CFG-003.** relay deve rifiutare un file di configurazione con JSON non valido. Il messaggio deve citare il percorso del file.

**REQ-CFG-004.** relay deve segnalare come avviso le chiavi sconosciute.

### 7.3 Sorgente del masterplan `.relay/masterplans/<prd>.yaml`

| Campo | Tipo | Obbligatorio | Regola |
|---|---|---|---|
| `prd` | testo | sì | Slug: lettere minuscole, cifre, trattini |
| `title` | testo | sì | |
| `sources` | lista di testi | sì | Percorsi dei file del PRD, relativi alla cartella principale |
| `hash` | testo | sì | SHA-256 in esadecimale del contenuto concatenato dei file in `sources`. Lo scrive relay |
| `status` | `draft` o `approved` | sì | Predefinito `draft` |
| `features` | lista | sì | Almeno una voce |

Ogni voce di `features` ha questi campi.

| Campo | Tipo | Obbligatorio | Regola |
|---|---|---|---|
| `slug` | testo | sì | Slug unico tra tutti i masterplan attivi |
| `title` | testo | sì | |
| `summary` | testo | no | Una o due frasi |
| `depends_on` | lista di slug | no | Slug di altre feature dello stesso masterplan |
| `priority` | `low`, `normal`, `high` | no | Predefinito `normal` |
| `closed` | booleano | no | Predefinito `false`. Lo scrive relay |

### 7.4 Piano `PLAN.md`

Campi del frontmatter.

| Campo | Tipo | Obbligatorio | Regola |
|---|---|---|---|
| `feature` | testo | sì | Uguale al nome della cartella |
| `prd` | testo | no | Slug del masterplan. Assente per le feature senza PRD |
| `title` | testo | sì | |
| `status` | `draft` o `approved` | sì | Lo cambia `relay approve` |
| `priority` | `low`, `normal`, `high` | no | Predefinito `normal` |
| `branch` | testo | no | Predefinito `feature/<feature>` |
| `acceptance` | lista | sì | Almeno una voce |

Ogni voce di `acceptance` ha `id` (formato `AC-n`, unico), `text` (testo) e `verify` (`auto` o `manual`).

Il corpo deve contenere la sezione `## Obiettivo`. Il corpo può contenere altre sezioni, ma deve contenere anche la sezione `## Task` con la tabella dei task: una riga per task con id, titolo, esecutore (`local` o `cloud`), rischio, dipendenze, file e criteri di accettazione (solo gli id `AC-n`). La sezione è generata da relay tra i marker `<!-- relay:tasks:begin -->` e `<!-- relay:tasks:end -->`, la riscrive dai frontmatter dei task e il planner non la modifica.

### 7.5 Task `tasks/NNN-nome.md`

| Campo | Tipo | Obbligatorio | Chi lo scrive | Regola |
|---|---|---|---|---|
| `id` | testo | sì | Planner | 3 o più cifre |
| `feature` | testo | sì | Planner | Uguale alla cartella |
| `title` | testo | sì | Planner | Al massimo 120 caratteri |
| `status` | enum | sì | relay | Vedi 8.1. Valore iniziale `todo` |
| `executor` | `local` o `cloud` | sì | Planner | |
| `risk` | `normal` o `high` | no | Planner | Predefinito `normal` |
| `kind` | `normal` o `fix` | no | Planner o relay | Predefinito `normal` |
| `priority` | `low`, `normal`, `high` | no | Planner o relay | Predefinito `normal` |
| `source` | `review`, `gate`, `final-review`, `manual` | no | relay | Solo per i task `fix` |
| `origin` | testo | no | relay | Id del task originale. Obbligatorio per `fix` con `source` uguale a `review` |
| `depends_on` | lista di id | no | Planner | Id della stessa feature. Predefinito lista vuota |
| `covers` | lista di `AC-n` | no | Planner | Ogni id deve esistere in `PLAN.md` |
| `files` | lista di testi | sì | Planner | Percorsi relativi alla cartella principale. Almeno 1 |
| `test_cmd` | testo | per `local` | Planner | Comando di test del task |
| `attempts` | intero | no | relay | Predefinito 0 |
| `quota_interruptions` | intero | no | relay | Predefinito 0 |
| `review_rounds` | intero | no | relay | Predefinito 0 |
| `needs_human` | booleano | no | relay | Predefinito `false` |
| `restore_status` | `merged`, `approved` o nullo | no | relay | Valido solo con stato `needs_update` |
| `branch` | testo o nullo | no | relay | Branch del task in corso |
| `lease` | mappa o nulla | no | relay | Campi `owner`, `since`, `from` |

Il corpo del task deve contenere queste sezioni di secondo livello: `## Obiettivo`, `## Contesto`, `## Accettazione`, `## Fuori scope`. Il corpo può contenere `## Firma` e `## Scoperte`.

### 7.6 Altri file generati da relay

**`STATE.json` di una feature.**

| Campo | Significato |
|---|---|
| `baseBranch` | Il ramo da cui parte il branch della feature |
| `baseCommit` | Il commit di partenza |
| `featureBranch` | Il nome del branch della feature |
| `startedAt` | Data e ora del primo `relay run` |
| `phase` | `executing`, `closing`, `ready_to_merge` |
| `learningsApproved` | Booleano |

**`LOG.md`.** Ogni riga ha la forma `- <data ISO> | <riferimento o -> | <evento> | <dettaglio>`. relay deve solo aggiungere righe.

**`learnings.jsonl`.** Ogni riga è un oggetto con `ref`, `text`, `source` (`review`, `developer`, `final-review`) e `ts`.

**`runs.jsonl`.** Ogni riga è un evento. I campi sono nella sezione 10.15.

**`baseline.json`.** Contiene `model`, `firstPass`, `finalPass`, `toolCall`, `genTps` e `importedAt`.

**`ATTENZIONE.md`.** Contiene l'elenco corrente delle azioni richieste. relay lo riscrive a ogni notifica.

### 7.7 Verdetto del reviewer

Il reviewer risponde con un solo oggetto JSON. Lo schema è nell'appendice B.2.

**REQ-FMT-020.** relay deve estrarre il JSON dal primo blocco di codice `json` della risposta. Se non c'è un blocco, deve usare il primo oggetto JSON bilanciato.

**REQ-FMT-021.** relay deve validare il JSON con lo schema. Se il JSON non è valido, relay deve fare una sola nuova richiesta con l'istruzione "Rispondi solo con JSON valido secondo lo schema".

**REQ-FMT-022.** Se la seconda risposta non è valida, relay non deve cambiare lo stato dei task. Deve registrare l'evento `review_parse_error` e deve inviare la notifica.

---

## 8. Macchine a stati

### 8.1 Stati del task

| Stato | Significato |
|---|---|
| `todo` | In coda |
| `running` | Un esecutore lavora al task. Il campo `lease` è valorizzato |
| `paused` | Il lavoro cloud è fermo per la quota. Il lavoro parziale è in un commit WIP |
| `escalate` | Il locale ha fallito. Il cloud deve eseguire il task |
| `merged` | Il codice è sul branch della feature. La review manca |
| `approved` | La review è positiva |
| `needs_update` | Un altro task ha cambiato codice da cui questo task dipende |

Lo stato "bloccato" non esiste nei file. Un task `todo` con dipendenze non soddisfatte è bloccato. relay deve calcolare questa condizione.

### 8.2 Transizioni del task

| Da | A | Condizione | Chi |
|---|---|---|---|
| (nuovo) | `todo` | Il planner crea il file | Planner |
| `todo` | `running` | Un esecutore prende il task. relay scrive il lease | relay |
| `needs_update` | `running` | Un esecutore riprende il task | relay |
| `running` | `merged` | I gate del task sono verdi, il merge riesce e il gate di integrazione è verde | relay |
| `running` | `escalate` | I tentativi locali sono finiti | relay |
| `running` | `todo` | L'utente interrompe il ciclo locale, oppure il lease è scaduto. L'esecutore era locale | relay |
| `running` | `paused` | La quota è finita durante un lavoro cloud. Oppure il lease cloud è scaduto | relay |
| `running` | `escalate` con `needs_human` vero | I tentativi cloud sono finiti | relay |
| `escalate` | `running` | Il passaggio cloud prende il task | relay |
| `paused` | `running` | Il passaggio cloud riprende il task | relay |
| `merged` | `approved` | Verdetto `approve`, oppure tutti i fix task del task sono `approved` | relay |
| `merged` o `approved` | `needs_update` | Un fix task ha un impatto sul task. relay scrive `restore_status` | relay |
| `needs_update` | `restore_status` | Il test del task è verde dopo il merge del fix task | relay |
| `needs_update` | `running` | Il test del task è rosso | relay |

### 8.3 Fasi della feature

relay deve calcolare la fase di una feature. La fase non si salva.

| Fase | Condizione |
|---|---|
| `da_pianificare` | La feature è nel masterplan, `closed` è falso e la cartella della feature non esiste |
| `piano_da_approvare` | `PLAN.md` ha `status: draft` |
| `in_esecuzione` | `PLAN.md` ha `status: approved` e almeno un task non è `approved` |
| `pronta_per_chiusura` | `PLAN.md` ha `status: approved` e tutti i task sono `approved` (almeno uno) |
| `in_chiusura` | `STATE.json` ha `phase` uguale a `closing` o `ready_to_merge` |
| `chiusa` | `closed` è vero nel masterplan |

---

## 9. Algoritmi

### 9.1 Riferimento a un task

**REQ-ALG-001.** Il riferimento di un task è `<feature>/<id>`, per esempio `checkout/012`.

### 9.2 Dipendenza soddisfatta

**REQ-ALG-010.** Una dipendenza è soddisfatta quando il task da cui dipende ha stato `merged` o `approved`.

**REQ-ALG-011.** Se il task da cui dipende ha `risk: high`, la dipendenza è soddisfatta solo con stato `approved`.

**REQ-ALG-012.** Un task da cui dipende con stato `needs_update`, `running`, `paused`, `escalate` o `todo` non soddisfa la dipendenza.

### 9.3 Task eseguibile dal ciclo locale

Un task è eseguibile dal ciclo locale quando tutte le condizioni sono vere.

1. Lo stato è `todo` o `needs_update`.
2. Il campo `executor` è `local`.
3. Il campo `needs_human` è falso.
4. Tutte le dipendenze sono soddisfatte.
5. La feature ha `PLAN.md` con `status: approved`.
6. Il backlog di review è minore di `backlogCap` (vedi 9.5).

### 9.4 Ordine di scelta

**REQ-ALG-020.** relay deve ordinare i task eseguibili con questa chiave, in questo ordine.

1. I task `fix` prima degli altri.
2. Il valore di `priority` del task (`high`, poi `normal`, poi `low`).
3. Il numero di task non `approved` che dipendono dal task, direttamente o indirettamente. Il numero più alto viene prima.
4. Il valore di `priority` della feature (`high`, poi `normal`, poi `low`).
5. L'id del task. L'id più piccolo viene prima.

Verifica: un test con 6 task di priorità diverse produce l'ordine atteso.

### 9.5 Tetto del backlog di review

**REQ-ALG-030.** Il backlog di review è il numero di task con stato `merged` in tutte le feature.

**REQ-ALG-031.** Se il backlog è maggiore o uguale a `backlogCap`, il ciclo locale non deve aprire nuovi task. Deve inviare l'evento di notifica `backlog_full` e deve terminare.

### 9.6 Task eseguibile dal passaggio cloud

Un task è eseguibile dal passaggio cloud in uno di questi casi.

1. Lo stato è `escalate` e `needs_human` è falso.
2. Lo stato è `paused`.
3. Lo stato è `todo` o `needs_update`, l'esecutore è `cloud`, `needs_human` è falso e tutte le dipendenze sono soddisfatte.

### 9.7 Analisi d'impatto

**REQ-ALG-040.** Dopo il merge di un fix task, relay deve calcolare l'insieme dei task impattati. Un task è impattato se una di queste condizioni è vera.

1. Il suo id è nel campo `impacted` del verdetto.
2. Un suo file in `files` è anche in `files` del fix task.
3. Un suo file in `files` importa, direttamente o con al massimo 2 passaggi, un file del fix task. relay deve usare la funzione `impact` della mappa del codice.

**REQ-ALG-041.** Lo stato del task impattato deve essere `merged` o `approved`. Il fix task e il suo task originale non sono impattati.

**REQ-ALG-042.** relay deve portare ogni task impattato a `needs_update`. Subito dopo deve eseguire il suo `test_cmd` sul branch della feature.

**REQ-ALG-043.** Se il test è verde, relay deve riportare il task a `restore_status`. Se il test è rosso, il task resta `needs_update` e il ciclo locale lo riprende con l'output del test.

### 9.8 Creazione dei fix task

**REQ-ALG-050.** Per ogni problema con gravità `blocking` relay deve creare un fix task. Il numero massimo di fix task per task rivisto è `review.maxFixTasksPerTask`. Gli altri problemi si aggiungono come elenco al corpo dell'ultimo fix task.

**REQ-ALG-051.** Il fix task deve avere questi campi.

1. `kind: fix`, `priority: high`, `source: review`.
2. `origin`: il task rivisto.
3. `covers` e `test_cmd`: gli stessi valori del task rivisto.
4. `files`: il file del problema e, se noto, il file di test del task rivisto.

**REQ-ALG-052.** L'esecutore del fix task è `local` se il fix task ha al massimo `limits.maxFilesLocalTask` file, `risk` è `normal` e nessun file corrisponde a `cloudOnlyPatterns`. Altrimenti l'esecutore è `cloud`.

**REQ-ALG-053.** Il corpo del fix task deve avere le sezioni obbligatorie. `Obiettivo` contiene il campo `fix` del problema. `Contesto` contiene il campo `problem` e le righe di diff del file. `Accettazione` richiede che `test_cmd` sia verde e che il problema sia risolto. `Fuori scope` elenca gli altri file.

**REQ-ALG-054.** L'id del nuovo task è il massimo id della feature più 1, con almeno 3 cifre.

**REQ-ALG-055.** Il task rivisto con verdetto `changes` resta `merged`. Il campo `review_rounds` aumenta di 1. Il task non entra in una nuova review finché un suo fix task non è `approved`.

**REQ-ALG-056.** Quando tutti i fix task di un task sono `approved`, relay deve portare il task originale a `approved`.

**REQ-ALG-057.** Se `review_rounds` è maggiore o uguale a `maxReviewRounds` e il verdetto è `changes`, relay deve fare tre azioni.

1. Impostare `needs_human` a vero.
2. Non creare nuovi fix task.
3. Inviare la notifica `needs_human`.

**REQ-ALG-058.** Quando relay scrive `needs_human` in `LOG.md` per un verdetto `changes` al giro massimo, la riga deve contenere l'elenco dei problemi bloccanti, uno per voce nel formato `file: problema`.

**REQ-ALG-059.** La riga `escalated` in `LOG.md` deve contenere la causa dell'ultimo tentativo (nome del gate rosso, `pi_error`, `timeout`, `merge_conflict`, `integration_gate`) e il percorso del log del tentativo `logs/<id>/attempt-<n>`.

### 9.9 Lease e recupero

**REQ-ALG-060.** Quando un esecutore prende un task, relay deve scrivere `lease` con `owner` (`<nome computer>:<pid>`), `since` (data ISO) e `from` (stato precedente).

**REQ-ALG-061.** All'avvio di `run`, `review` e `close`, relay deve cercare i task `running`. Un lease è scaduto se il processo non esiste più sullo stesso computer, oppure se `since` è più vecchio di `leaseTimeoutMinutes`.

**REQ-ALG-062.** Per un lease scaduto con esecutore locale relay deve riportare il task a `from`. Per un lease scaduto con esecutore cloud relay deve portare il task a `paused`.

**REQ-ALG-063.** Il recupero non deve contare come tentativo.

### 9.10 Blocchi

**REQ-ALG-070.** Ogni comando che cambia lo stato deve prendere il blocco globale `.relay/locks/state.lock` per la durata di una modifica di file.

**REQ-ALG-071.** Ogni comando che cambia un branch di feature deve prendere il blocco `.relay/locks/<feature>.lock` per la durata dell'operazione git e del gate di integrazione.

**REQ-ALG-072.** relay deve creare un blocco con la creazione atomica di una cartella. Il blocco deve contenere un file con `pid` e data. Un blocco più vecchio di 15 minuti con un `pid` non esistente è scaduto e relay deve rimuoverlo.

**REQ-ALG-073.** Se relay non ottiene un blocco entro 60 secondi, deve terminare con il codice di uscita 6.

### 9.11 Composizione del prompt

**REQ-ALG-080.** relay deve comporre il prompt di un ruolo con queste parti, in questo ordine, separate da una riga `---`.

1. Il file del ruolo. relay lo cerca in `.relay/roles/<ruolo>.md` e poi in `roles/<ruolo>.md` del pacchetto.
2. Il contenuto di `AGENTS.md` della cartella principale, se esiste. Il limite è `limits.agentsMdMaxTokens`. Oltre il limite, relay deve troncare il testo e scrivere un avviso.
3. Il contratto del task (file completo), per i ruoli `developer` e `reviewer`.
4. Il contesto della richiesta: output dei gate falliti, nota di ripresa, diff.

**REQ-ALG-081.** I file dei prompt dei modelli di sviluppo devono stare nella cartella `.relay-task/` dentro il worktree. relay deve aggiungere `.relay-task/` al file `info/exclude` del worktree.

**REQ-ALG-082.** Il messaggio passato al programma esterno deve essere una sola riga senza virgolette e senza `%`. Per esempio: "Esegui il task descritto nelle istruzioni di sistema".

**REQ-ALG-083.** Per l'esecutore locale il prompt deve stare nel file passato con `--append-system-prompt`. Per OpenCode il messaggio deve dire di leggere il file `.relay-task/prompt.md` e di eseguire le istruzioni.

**REQ-ALG-084.** Prima di passare un modello a OpenCode con `-m`, relay deve verificarne il riferimento: una sola barra che separa provider e modello, senza spazi, per esempio `opencode/mimo-v2.6-flash-free`. Un valore non valido (il nome display del modello, un id senza provider) è un errore di ambiente con codice 5 e un messaggio che indica il formato atteso. La verifica copre `cloud.models.developer`, `cloud.models.reviewer`, `cloud.providerPool`, `--model` e `cloud.models.planner` quando `cloud.plannerCommand` contiene il segnaposto `{model}`. Un modello nullo non viene passato a `-m` e non viene verificato.

### 9.12 Esecuzione dei gate

**REQ-ALG-090.** I gate del task sono, in questo ordine: `typecheck`, `lint`, `test_cmd` del task. relay deve saltare un gate con comando nullo.

**REQ-ALG-091.** Il gate di integrazione è: `typecheck` e `test` completo.

**REQ-ALG-092.** Il gate finale è l'elenco `definitionOfDone.checks` (vedi 10.13).

**REQ-ALG-093.** relay deve eseguire ogni gate nella cartella del worktree con il limite di tempo di `gates.timeoutSeconds`. Un gate oltre il limite è rosso e relay deve fermare il processo.

**REQ-ALG-094.** relay deve salvare l'output di ogni gate in `logs/<id>/attempt-<n>.gates.log`. Il testo di feedback per un retry è la coda dell'output, con al massimo `limits.gateOutputMaxChars` caratteri.

**REQ-ALG-095.** relay deve fermarsi al primo gate rosso. Il gate rosso è la causa del fallimento.

### 9.13 Quota

**REQ-ALG-100.** relay deve considerare un errore di quota in questo caso: l'uscita o il codice di uscita del programma cloud corrisponde a un modello di `quota.patterns`. I modelli sono espressioni regolari senza distinzione tra maiuscole e minuscole.

**REQ-ALG-101.** Su un errore di quota relay deve provare il modello successivo di `cloud.providerPool`. Se tutti i modelli falliscono, relay deve applicare la regola 9.14.

**REQ-ALG-102.** I modelli di quota sono una congettura iniziale. Il test deve usare programmi finti che producono questi messaggi.

### 9.14 Lavoro cloud interrotto

**REQ-ALG-110.** Se la quota finisce durante un task cloud, relay deve fare queste azioni in ordine.

1. Fermare il programma esterno.
2. Eseguire `git add -A` e un commit con il messaggio `WIP task <riferimento>` nel worktree.
3. Scrivere `logs/<id>/resume.md` con i file toccati (`git diff --stat`) e la coda dell'ultimo output.
4. Portare il task a `paused` e aumentare `quota_interruptions` di 1.
5. Registrare l'evento `quota_interruption`.
6. Inviare la notifica `quota_exhausted`.
7. Terminare il passaggio con il codice di uscita 3.

**REQ-ALG-111.** Alla ripresa il prompt deve includere il contenuto di `resume.md` e il worktree deve restare quello esistente.

### 9.15 Azioni richieste dell'utente

relay deve calcolare l'elenco delle azioni richieste con queste regole, in questo ordine. Ogni regola produce una riga con il testo e il comando.

| N | Condizione | Testo | Comando |
|---|---|---|---|
| 1 | Esistono errori di validazione | Correggi gli errori di validazione | `relay validate` |
| 2 | Un masterplan ha `status: draft` e ha almeno una feature | Approva il masterplan | `relay approve <prd>` |
| 3 | Una feature è `piano_da_approvare` | Approva il piano | `relay approve <slug>` |
| 4 | Un task ha `needs_human` vero | Intervieni sul task | `relay resume <riferimento>` |
| 5 | Una feature è `pronta_per_chiusura` | Chiudi la feature | `relay close <slug>` |
| 6 | Una feature è `in_chiusura` con `phase` uguale a `closing` | Leggi il report e approva i learnings | `relay close <slug> --approve` |
| 7 | Una feature è `in_chiusura` con `phase` uguale a `ready_to_merge` | Fai il merge e termina la chiusura | `relay close <slug> --finish` |
| 8 | Il backlog è maggiore o uguale a `backlogCap` | Backlog di review pieno | `relay review` |
| 9 | Esistono task eseguibili dal passaggio cloud | Esegui il passaggio cloud | `relay review` |
| 10 | Esistono task eseguibili dal ciclo locale | Esegui il ciclo locale | `relay run` |
| 11 | Esistono task `todo` con dipendenze non soddisfatte e nessun task eseguibile | In attesa del passaggio cloud | `relay review` |
| 12 | Nessuna feature è attiva e una feature `da_pianificare` ha le dipendenze chiuse | Pianifica la feature | `relay plan <slug>` |
| 13 | Tutte le feature di un masterplan sono `chiusa` | Chiudi il PRD | `relay close-prd <prd>` |
| 14 | Nessuna delle precedenti | Nessuna azione richiesta | |

Una feature è attiva se è `in_esecuzione`, `pronta_per_chiusura` o `in_chiusura`.

### 9.16 Generazione del masterplan e dell'indice

**REQ-ALG-120.** relay deve riscrivere `masterplans/<prd>.md` e `MASTERPLAN.md` dopo ogni comando che cambia lo stato.

**REQ-ALG-121.** Il file `masterplans/<prd>.md` deve iniziare con la riga `<!-- Generato da relay. Non modificare. -->`.

**REQ-ALG-122.** Il file `masterplans/<prd>.md` deve avere una riga per feature con: slug, fase, task `approved` su task totali, task `merged`, task bloccati, azione richiesta per quella feature.

**REQ-ALG-123.** Il file `MASTERPLAN.md` deve elencare i soli PRD attivi con il numero di feature chiuse su totali, e l'elenco delle azioni richieste della sezione 9.15.

**REQ-ALG-124.** relay deve riscrivere la sezione `## Task` di ogni `PLAN.md` negli stessi momenti di REQ-ALG-120 e REQ-STA-001. `relay status` deve riscriverla prima di validare.

---

## 10. Specifica dei comandi

### 10.1 Convenzioni dei comandi

**REQ-CLI-001.** La sintassi è `relay <comando> [argomenti] [opzioni]`.

**REQ-CLI-002.** Tutti i comandi devono accettare queste opzioni: `--root <cartella>`, `--json`, `--no-color`, `--verbose`, `--help`.

**REQ-CLI-003.** Con `--json` il comando deve scrivere sul canale di uscita solo JSON valido. I messaggi di avanzamento vanno sul canale degli errori.

**REQ-CLI-004.** I messaggi per l'utente devono essere in italiano. Gli errori vanno sul canale degli errori.

**REQ-CLI-005.** Il colore deve essere attivo solo se l'uscita è un terminale e `--no-color` non è presente.

**REQ-CLI-006.** I comandi `run`, `review`, `close` e `close-prd` devono accettare `--dry-run`. Con `--dry-run` il comando descrive le azioni, non cambia lo stato e non avvia modelli.

**REQ-CLI-007.** Ogni comando che cambia lo stato deve prendere i blocchi della sezione 9.10 e deve riscrivere il masterplan e l'indice (REQ-ALG-120).

**REQ-CLI-008.** Un comando sconosciuto o un'opzione non valida deve terminare con il codice 2 e deve mostrare l'uso.

**REQ-CLI-009.** Codici di uscita.

| Codice | Significato |
|---|---|
| 0 | Il comando ha finito senza errori |
| 1 | Errore generico o errori di validazione |
| 2 | Uso errato del comando |
| 3 | Quota cloud finita. Il lavoro parziale è salvato |
| 4 | È richiesto l'intervento dell'utente (`needs_human`, conflitto, feature tornata in esecuzione) |
| 5 | Ambiente non pronto (git, server locale, OpenCode, Pi mancanti) |
| 6 | Un blocco è occupato da un altro processo relay |
| 130 | Interruzione dell'utente (Ctrl+C) |

### 10.2 `relay init`

**REQ-INIT-001.** Il comando deve verificare che la cartella sia un repository git con almeno un commit. Altrimenti deve terminare con il codice 5.

**REQ-INIT-002.** Il comando deve creare la struttura `.relay/` della sezione 6.4 (cartelle vuote comprese) e copiare in `.relay/templates/` i file di `templates/` del pacchetto. Un file già presente in `.relay/templates/` non deve essere sovrascritto.

**REQ-INIT-003.** Il comando deve scrivere `.relay/config.json` con tutti i valori predefiniti e con i comandi dei gate rilevati.

**REQ-INIT-004.** Il comando deve aggiungere la riga `.relay/` a `.gitignore`. Se il file non esiste, deve crearlo. Se la riga esiste, non deve aggiungerla di nuovo.

**REQ-INIT-005.** Il comando non deve creare né cambiare `AGENTS.md`. Se il file non esiste, il comando deve scrivere un avviso.

**REQ-INIT-006.** Il comando deve rilevare il gestore di pacchetti dal file di blocco: `pnpm-lock.yaml` (pnpm), `yarn.lock` (yarn), `package-lock.json` (npm), `bun.lock` o `bun.lockb` (bun). Senza file di blocco il valore è npm.

**REQ-INIT-007.** Il comando deve rilevare i gate con queste regole.

| Gate | Regola |
|---|---|
| `typecheck` | Se `package.json` ha lo script `typecheck`: `<gestore> run typecheck`. Altrimenti, se esistono la dipendenza `typescript` e `tsconfig.json`: `pnpm exec tsc --noEmit`, `npx tsc --noEmit`, `yarn tsc --noEmit` o `bunx tsc --noEmit`. Altrimenti nullo |
| `lint` | Se esiste lo script `lint`: `<gestore> run lint`. Altrimenti nullo |
| `test` | Se esiste lo script `test`: `<gestore> run test`. Altrimenti nullo |
| `build` | Se esiste lo script `build`: `<gestore> run build`. Altrimenti nullo |

**REQ-INIT-008.** Il comando deve essere idempotente. Un secondo lancio non deve cambiare i valori già presenti in `config.json`. Deve aggiungere solo le chiavi mancanti.

**REQ-INIT-009.** Il comando deve stampare l'elenco di ciò che ha creato, i gate rilevati e il comando successivo (`relay plan-prd <file>`).

Verifica: in un repository di prova con `pnpm-lock.yaml` e script `test` e `lint`, `relay init` scrive `pnpm run test` e `pnpm run lint`. Un secondo `relay init` non cambia nessun file.

### 10.3 `relay validate [feature|prd]`

**REQ-VAL-001.** Il comando deve controllare tutti i file di relay del progetto. Se l'argomento è uno slug, deve controllare solo quella feature o quel masterplan.

**REQ-VAL-002.** Il comando deve applicare queste regole. Ogni violazione è un errore, salvo dove è scritto "avviso".

| Area | Regola |
|---|---|
| Configurazione | JSON valido. Chiavi sconosciute: avviso |
| Masterplan | Schema della sezione 7.3. Slug unici tra tutti i masterplan attivi. Le dipendenze esistono. Nessun ciclo tra feature. Se `status` è `approved` e l'hash non corrisponde ai file in `sources`: avviso |
| Piano | Schema della sezione 7.4. Il nome della cartella è uguale a `feature`. Gli id `AC-n` sono unici |
| Piano, tabella | La sezione `## Task` esiste e le sue righe corrispondono ai task della feature |
| Task, campi | Schema della sezione 7.5. L'id nel nome del file è uguale all'id nel frontmatter. `feature` è uguale alla cartella |
| Task, file | I percorsi sono relativi e non contengono `..`. Un task locale ha al massimo `limits.maxFilesLocalTask` file |
| Task, test | Un task locale ha `test_cmd` |
| Task, dimensione | Il corpo di un task locale ha al massimo `limits.maxTaskTokens` token stimati (caratteri diviso 4). Per un task cloud: avviso |
| Task, sezioni | Le sezioni obbligatorie esistono e non sono vuote. `Obiettivo` oltre 300 caratteri: avviso |
| Task, pattern | Un file che corrisponde a `cloudOnlyPatterns` in un task locale: avviso |
| Task, fix | Un task `fix` con `source: review` ha `origin`. `origin` esiste |
| Task, stato | `running` ha `lease`. Un altro stato con `lease`: avviso. `needs_update` ha `restore_status` |
| Tra task | Id unici nella feature. Le dipendenze esistono. Nessuna dipendenza da sé stesso. Nessun ciclo |
| Copertura | Se la feature ha almeno un task, ogni criterio con `verify: auto` è in `covers` di almeno un task |
| Feature attive | Più di una feature attiva: avviso |

**REQ-VAL-003.** Il comando deve scrivere una riga per violazione con questo formato: `ERRORE <file>: <messaggio>` o `AVVISO <file>: <messaggio>`. Il comando deve scrivere in fondo il numero di errori e di avvisi.

**REQ-VAL-004.** Con `--json` il comando deve scrivere una lista di oggetti con `level`, `file`, `message`.

**REQ-VAL-005.** Il comando deve terminare con il codice 1 se esiste almeno un errore. Altrimenti con il codice 0.

**REQ-VAL-006.** Il comando deve validare 200 task in meno di 1 secondo.

### 10.4 `relay status`

**REQ-STA-001.** Il comando deve leggere lo stato, riscrivere masterplan e indice e stampare un riepilogo.

**REQ-STA-002.** Il riepilogo deve contenere queste parti.

1. I PRD attivi, con le feature chiuse su totali.
2. Per ogni feature: la fase, i task per stato, i task bloccati e il backlog di review.
3. Il numero di errori di validazione.
4. L'elenco delle azioni richieste (sezione 9.15).

**REQ-STA-003.** Il comando non deve avviare modelli né processi esterni, salvo `git` in sola lettura.

**REQ-STA-004.** Con `--json` il comando deve scrivere un oggetto con le chiavi `prds`, `features`, `actions`, `validation`.

**REQ-STA-005.** Il comando deve finire in meno di 1 secondo con 200 task.

### 10.5 `relay approve <slug|prd>`

**REQ-APP-001.** Il comando deve cercare l'argomento prima tra i masterplan e poi tra le feature. Se lo slug esiste in entrambi, il comando deve terminare con il codice 2.

**REQ-APP-002.** Per un masterplan il comando deve validarlo. Se è valido e `status` è `draft`, deve scrivere `status: approved` e deve aggiornare `hash`.

**REQ-APP-003.** Per una feature il comando deve validare il piano e tutti i task. Con errori il comando non deve cambiare nulla e deve terminare con il codice 1.

**REQ-APP-004.** Per una feature con `prd` il comando deve verificare che il masterplan sia `approved` e che le feature da cui dipende (`depends_on`) siano `chiusa`. Altrimenti deve terminare con il codice 1 e deve spiegare il motivo.

**REQ-APP-005.** Se un'altra feature è attiva, il comando deve terminare con il codice 1. L'opzione `--force` permette di continuare.

**REQ-APP-006.** Il comando deve scrivere `status: approved` in `PLAN.md`, una riga in `LOG.md` e l'evento `approved`.

**REQ-APP-007.** Se l'argomento è già `approved`, il comando deve stampare un messaggio e terminare con il codice 0, senza cambiare nulla.

### 10.6 `relay next`

**REQ-NXT-001.** Il comando deve stampare il primo task eseguibile secondo le sezioni 9.3 e 9.4. L'opzione `--executor cloud` usa la sezione 9.6.

**REQ-NXT-002.** Se nessun task è eseguibile, il comando deve stampare il motivo: coda vuota, backlog pieno, dipendenze non soddisfatte, piano non approvato.

**REQ-NXT-003.** Con `--explain` il comando deve elencare tutti i task delle feature attive. Per ogni task deve scrivere se è eseguibile e il motivo. Per i task eseguibili deve scrivere la chiave di ordinamento.

**REQ-NXT-004.** Il comando non deve cambiare lo stato. Termina sempre con il codice 0.

### 10.7 `relay schema [task|plan|masterplan|verdict|config]`

**REQ-SCH-001.** Il comando deve stampare in Markdown la descrizione dello schema richiesto: campi, tipi, valori ammessi, valori predefiniti, regole.

**REQ-SCH-002.** La descrizione deve essere generata dalle stesse definizioni usate dal validatore. Il codice non deve avere due copie dello schema.

**REQ-SCH-003.** Con `--json` il comando deve scrivere la stessa descrizione in JSON.

### 10.8 `relay resume <riferimento>`

**REQ-RES-001.** Il comando deve accettare un task con `needs_human` vero. Con `--force` accetta un task qualsiasi.

**REQ-RES-002.** Il comando deve impostare `needs_human` a falso, `attempts` a 0, `review_rounds` a 0 e `lease` a nullo.

**REQ-RES-003.** Il comando deve impostare lo stato al valore di `--status` (`todo`, `escalate`, `merged`, `approved`). Il valore predefinito è `todo`.

**REQ-RES-004.** L'opzione `--executor local|cloud` deve cambiare il campo `executor`.

**REQ-RES-005.** Il comando deve scrivere una riga in `LOG.md`.

**REQ-RES-006.** Prima di resettare il comando deve leggere da `LOG.md` l'ultimo evento che ha causato il blocco (`escalated`, `needs_human`, `quota_interruption`, `changes`) e deve stampare: il motivo del blocco, i campi ripristinati (`needs_human`, `attempts`, `review_rounds`, `lease`, stato) e il prossimo comando da eseguire (`relay run` se l'esecutore è `local`, `relay review` se è `cloud`).

**REQ-RES-007.** All'avvio il comando deve ruotare i log dei tentativi del task nella cartella `logs/<id>/`: `attempt-N.gates.log` e `attempt-N.cloud.log` diventano `attempt-N.gates.log.old` e `attempt-N.cloud.log.old`. I nuovi tentativi ripartono da 1 senza accodarsi ai fallimenti precedenti e gli altri file della cartella restano invariati.

### 10.9 `relay map`

**REQ-MAP-001.** `relay map [--budget N] [--provider id] [--source cartella]` deve costruire `.relay/codemap/` con `index.md`, `modules/*.md` e `graph.json`. La cartella `--source` indica dove leggere il codice. Il valore predefinito è la cartella principale.

**REQ-MAP-002.** `relay map show <parola>... [--budget N]` deve stampare una scheda mirata. Il budget predefinito è 3000 token.

**REQ-MAP-003.** `relay map impact <file>... [--depth N]` deve stampare i file che importano, direttamente o indirettamente, i file indicati. Il valore predefinito di `--depth` è 2. Ogni riga ha il file e la distanza. Il comando usa `importedBy` di `graph.json`.

**REQ-MAP-004.** I token sono la lunghezza del testo in caratteri divisa per 4, arrotondata per eccesso.

#### Strati

**REQ-MAP-010.** La mappa deve avere due strati.

1. Lo strato di struttura: un provider costruisce il modello dati.
2. Lo strato comune: ricerca, rendering con budget e analisi d'impatto. Funziona su qualunque provider.

**REQ-MAP-011.** Un provider deve avere questa interfaccia.

| Membro | Descrizione |
|---|---|
| `id` | Testo. Valori iniziali: `ts`, `generic` |
| `detect(root)` | Restituisce un punteggio da 0 a 1 e un motivo |
| `build(root, opzioni)` | Restituisce il modello dati |

Il modello dati ha questi campi.

| Campo | Contenuto |
|---|---|
| `files` | Lista di `{path, size, ext, code}` |
| `graph` | Mappa da percorso a `{path, lines, directive, exports[], internal[], packages[], importedBy[]}` |
| `routes` | Lista di `{route, type, file, methods, client}` |
| `extra` | `{middleware, clientFiles, serverActionFiles[]}` |
| `db` | `{sql[], prisma, drizzle[], migrationDirs[]}` |
| `pkg` | Dati di `package.json` o nullo |
| `stats` | `{codeFiles, codeLines, sourceTokens, parseErrors}` |

Ogni voce di `exports` ha `name`, `kind`, `sig` e, se presente, `doc` e `isDefault`.

**REQ-MAP-012.** Le funzioni `index`, `slice` e `impact` devono stare nello strato comune. Devono lavorare solo sul modello dati.

**REQ-MAP-013.** Con `provider: auto` relay deve scegliere il provider con il punteggio più alto. Il provider `ts` ha punteggio 0.9 se esiste `tsconfig.json` o `package.json` e almeno il 50% dei file di codice ha estensione TypeScript o JavaScript. Altrimenti 0. Il provider `generic` ha punteggio 0.1.

**REQ-MAP-014.** Un id di provider sconosciuto deve terminare con il codice 5 e con un messaggio chiaro.

#### Provider `ts`

**REQ-MAP-020.** Il provider `ts` deve riprodurre il comportamento del modulo `map` di `relay-prototype.zip`.

**REQ-MAP-021.** Il provider deve ignorare queste cartelle: `node_modules`, `.git`, `.next`, `dist`, `build`, `out`, `coverage`, `.turbo`, `.vercel`, `.relay`, `.cache`, `.svelte-kit`, `.nuxt`, `.output`, `.pnpm-store`, `.yarn`, `storybook-static`, `graphify-out`. Deve ignorare i file di oltre 1 MB e il file `next-env.d.ts`.

**REQ-MAP-022.** Il provider deve leggere i file con estensione `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts`, `.cts` con l'analisi sintattica del compilatore TypeScript. Non deve usare il controllo dei tipi.

**REQ-MAP-023.** Il provider deve estrarre le esportazioni: funzioni, componenti (funzioni con nome maiuscolo in file `.tsx` o `.jsx`), classi, interfacce, tipi, enum, costanti, riesportazioni. Ogni voce ha una firma su una riga e, se esiste, la prima riga del commento JSDoc.

**REQ-MAP-024.** Il provider deve risolvere le importazioni relative, gli alias di `paths` e il `baseUrl` di `tsconfig.json`, anche con `extends`. Deve trattare `.js` come `.ts` o `.tsx` quando il file esiste.

**REQ-MAP-025.** Il provider deve riconoscere le direttive `use client` e `use server`.

**REQ-MAP-026.** Il provider deve riconoscere le rotte di Next.js: App Router (`app/` e `src/app/`) con `page`, `layout`, `route`, `loading`, `error`, `not-found`, `template`, `default`; Pages Router (`pages/` e `src/pages/`); il middleware. Deve togliere dal percorso i gruppi `(nome)` e le cartelle `@slot`.

**REQ-MAP-027.** Il provider deve riconoscere il database: modelli ed enum di `schema.prisma`, tabelle di `CREATE TABLE` nei file `.sql`, tabelle `pgTable`, `sqliteTable` e `mysqlTable`, cartelle `migrations` e `drizzle`.

**REQ-MAP-028.** Il provider deve leggere `package.json`: nome, script, dipendenze principali, gestore di pacchetti, presenza di `workspaces`.

#### Provider `generic`

**REQ-MAP-030.** Il provider `generic` deve elencare i file di testo di qualunque estensione, con le stesse cartelle ignorate del provider `ts`.

**REQ-MAP-031.** Il provider `generic` deve estrarre i simboli con espressioni regolari per queste famiglie: Python (`def`, `class`), Go (`func`, `type`), Java e Kotlin (`class`, `interface`, `fun`), Rust (`fn`, `struct`, `enum`, `trait`), PHP (`function`, `class`), Ruby (`def`, `class`), C# (`class`, `interface`). Le liste `internal` e `importedBy` sono vuote.

**REQ-MAP-032.** Il provider `generic` deve usare `readPackage` e il riconoscimento del database come il provider `ts`.

#### Indice e scheda

**REQ-MAP-040.** L'indice `index.md` deve avere queste sezioni, in questo ordine: intestazione, Progetto, Struttura, Rotte Next, Database, Moduli, File più usati, Dettaglio.

**REQ-MAP-041.** L'indice deve rispettare il budget. relay deve provare quattro livelli di compressione, dal più ricco al più povero. Il primo livello sotto il budget vince. Se anche l'ultimo livello supera il budget, relay deve segnalarlo nel messaggio.

| Livello | Profondità albero | Righe albero | Rotte | File più usati | Esportazioni per modulo | Moduli |
|---|---|---|---|---|---|---|
| 0 | 3 | 60 | 40 | 15 | 6 | 14 |
| 1 | 2 | 40 | 25 | 10 | 4 | 12 |
| 2 | 2 | 25 | 15 | 6 | 3 | 8 |
| 3 | 1 | 15 | 8 | 4 | 2 | 6 |

**REQ-MAP-042.** La chiave di modulo è: `(root)` per un file nella radice; `<cartella>/<nome>` per le cartelle `packages`, `apps`, `libs`, `modules`, `services`; `src/<cartella>` per un file sotto `src/`; altrimenti la prima cartella.

**REQ-MAP-043.** La scheda mirata deve usare una ricerca sul contenuto. Per ogni file il punteggio è la somma di tre parti.

1. Il punteggio del contenuto (stile BM25 con k1 uguale a 1.2 e b uguale a 0.75), con peso `idf` per parola.
2. Tre volte `idf` per ogni parola che compare nel percorso.
3. Due volte `idf` per ogni parola che compare in un nome esportato.

**REQ-MAP-044.** La ricerca deve preparare il testo con queste regole.

1. Dividere gli identificatori in parole (camelCase, snake_case, kebab-case).
2. Usare lettere minuscole.
3. Scartare le parole di meno di 3 lettere e le parole vuote inglesi.
4. Togliere i suffissi `ing`, `ed`, `es`, `s` dalle parole di più di 4 lettere.

**REQ-MAP-045.** La scheda deve avere tre livelli, nell'ordine, fino al budget.

1. I 4 file con il punteggio più alto, con il dettaglio completo.
2. Fino a 40 altri file con punteggio positivo, una riga ciascuno.
3. I vicini nel grafo degli import dei 6 file migliori, una riga ciascuno, in ordine di numero di collegamenti.

**REQ-MAP-046.** Se nessun file ha punteggio positivo, la scheda deve dirlo e non deve elencare file.

**REQ-MAP-047.** Il tempo di `relay map` deve essere inferiore a 5 secondi per 700 file di codice.

Verifica: usa un progetto Next.js di prova con 30 file o più. L'indice rispetta il budget di 8000 token e contiene le rotte e i modelli Prisma. `relay map show` per una parola del dominio restituisce i file attesi.

### 10.10 `relay plan-prd` e `relay plan`

**Ambito.** Questi comandi preparano e avviano la sessione del planner e controllano il risultato. Il contenuto dei prompt non è in questo PRD. I file `roles/planner.md`, `roles/plan-prd.md` e `roles/plan.md` sono un lavoro successivo.

**REQ-PLN-001.** `relay plan-prd <file>... [--prd <slug>] [--mode interactive|print] [--force]` deve fare queste azioni in ordine.

1. Verificare che i file esistano.
2. Calcolare l'hash dei file (REQ in 7.3).
3. Ricavare lo slug dal nome del primo file se `--prd` manca.
4. Se esiste un masterplan con lo stesso hash e manca `--force`, stampare "PRD invariato" e terminare con il codice 0.
5. Creare, o aggiornare, `masterplans/<prd>.yaml` con `prd`, `title`, `sources`, `hash`, `status: draft`.
6. Se il progetto ha file di codice, eseguire `relay map`. Un errore della mappa non ferma il comando.
7. Comporre il prompt (REQ-PLN-010) e avviare o stampare (REQ-PLN-020).
8. Dopo la sessione, eseguire `relay validate <prd>` e stampare il comando `relay approve <prd>`.

**REQ-PLN-002.** Se il hash è cambiato e il masterplan esiste, relay deve passare al planner il masterplan precedente (variabile `PREVIOUS_MASTERPLAN`). Dopo la sessione relay deve verificare che nessuna feature `chiusa` o con cartella esistente sia stata tolta dal file YAML. Se è stata tolta, relay deve segnalare un errore.

**REQ-PLN-003.** `relay plan <slug> [--brief "<testo>" | --brief-file <file>] [--prd <slug>] [--mode interactive|print] [--replan]` deve fare queste azioni in ordine.

1. Verificare che lo slug sia in un masterplan `approved`, oppure che esista un brief.
2. Se esiste la cartella della feature, terminare con il codice 1, salvo `--replan` con `PLAN.md` in `status: draft`.
3. Creare la cartella della feature con `PLAN.md` iniziale (`status: draft`) e la cartella `tasks/`.
4. Eseguire `relay map` con il codice più recente. Un errore della mappa non ferma il comando.
5. Comporre il prompt e avviare o stampare.
6. Dopo la sessione, eseguire `relay validate <slug>` e stampare `relay approve <slug>`.

**REQ-PLN-004.** Una feature con brief e senza PRD non ha masterplan. Il campo `prd` di `PLAN.md` è assente.

**REQ-PLN-010.** relay deve comporre il prompt con la regola 9.11 e con un modello di testo del file `roles/plan-prd.md` o `roles/plan.md`. Il modello contiene segnaposto del tipo `{{NOME}}`. relay deve sostituire ogni segnaposto. Un segnaposto sconosciuto è un errore.

**REQ-PLN-011.** Variabili per `plan-prd`.

| Variabile | Valore |
|---|---|
| `PRD_PATHS` | Percorsi dei file del PRD |
| `PRD_SLUG` | Slug del PRD |
| `MASTERPLAN_PATH` | Percorso del file YAML |
| `PREVIOUS_MASTERPLAN` | Percorso del masterplan precedente, oppure `nessuno` |
| `KNOWLEDGE_PATH` | Percorso di `docs/knowledge.md`, oppure `nessuno` |
| `MAP_INDEX_PATH` | Percorso di `.relay/codemap/index.md`, oppure `nessuno` |
| `SCHEMA_MASTERPLAN` | Uscita di `relay schema masterplan` |
| `ACTIVE_FEATURES` | Elenco delle feature attive |

**REQ-PLN-012.** Variabili per `plan`.

| Variabile | Valore |
|---|---|
| `FEATURE_SLUG` | Slug della feature |
| `FEATURE_DIR` | Percorso della cartella della feature |
| `MASTERPLAN_ENTRY` | Voce YAML della feature, oppure `nessuna` |
| `BRIEF` | Testo del brief, oppure `nessuno` |
| `KNOWLEDGE_PATH` | Come sopra |
| `MAP_INDEX_PATH` | Come sopra |
| `MAP_SHOW_COMMAND` | Il testo `relay map show <parole>` |
| `SCHEMA_PLAN` | Uscita di `relay schema plan` |
| `SCHEMA_TASK` | Uscita di `relay schema task` |
| `LIMITS` | Valori di `limits` |
| `CLOUD_ONLY_PATTERNS` | Elenco di `cloudOnlyPatterns` |
| `GATES` | Comandi dei gate configurati |

**REQ-PLN-020.** Con `--mode print` relay deve scrivere il prompt in `.relay/prompts/<comando>-<slug>.md` e deve stampare il percorso e le istruzioni per usarlo in OpenCode. Questa modalità è quella predefinita.

**REQ-PLN-021.** Con `--mode interactive` relay deve avviare il comando del file di configurazione `cloud.plannerCommand`. Il comando è un modello di testo con i segnaposto `{model}`, `{promptFile}` e `{cwd}`. Se `cloud.plannerCommand` è nullo, relay deve usare la modalità `print` e deve scrivere un avviso.

**REQ-PLN-022.** relay non deve leggere né analizzare la conversazione del planner.

**REQ-PLN-023.** `relay plan` deve creare il `PLAN.md` con la sezione `## Task` e deve riscriverla dopo la sessione, prima di `relay validate`.

Verifica: con un programma finto come `plannerCommand`, `relay plan` crea la cartella della feature, scrive il prompt con tutti i segnaposto sostituiti, e al ritorno esegue la validazione.

### 10.11 `relay run`

**REQ-RUN-001.** `relay run [--feature <slug>] [--max-tasks N] [--watch] [--dry-run] [--mode interactive]` deve eseguire il ciclo locale. Il ciclo locale non deve chiamare mai il cloud.

#### Avvio

**REQ-RUN-002.** All'avvio il comando deve fare queste azioni in ordine.

1. Leggere la configurazione e verificare il repository git.
2. Recuperare i lease scaduti (sezione 9.9).
3. Verificare il server locale: richiesta GET a `<local.server.baseUrl>/health`. Se la richiesta fallisce, usare GET a `<local.server.baseUrl>/models`.
4. Se il server non risponde e `local.server.autostart` è vero, avviare `local.server.exe` con `local.server.args` e attendere fino a `local.server.startTimeoutSeconds`. Se `autostart` è falso, terminare con il codice 5 e stampare il comando da usare per avviare il server.
5. Determinare l'identificatore del modello: `local.modelId`, oppure il primo `id` di `/models` se il valore è `auto`.
6. Scrivere `.relay/runtime/pi-agent/models.json` (REQ-RUN-003).
7. Portare la priorità del processo a "sotto la norma" con `os.setPriority`, se `lowPriority` è vero.

**REQ-RUN-003.** Il file `models.json` deve avere questa forma.

```json
{
  "providers": {
    "local": {
      "baseUrl": "<local.server.baseUrl>",
      "api": "openai-completions",
      "apiKey": "none",
      "models": [{ "id": "<id del modello>", "contextWindow": 16384, "maxTokens": 4096 }]
    }
  }
}
```

I valori `contextWindow` e `maxTokens` vengono da `local.contextWindow` e `local.maxTokens`.

**REQ-RUN-004.** Se relay ha avviato il server, deve fermarlo alla fine del comando. Se il server era già attivo, relay non deve fermarlo.

**REQ-RUN-005.** relay deve passare ai programmi esterni solo un ambiente filtrato. L'ambiente contiene `PATH`, `SystemRoot`, `TEMP`, `TMP`, `USERPROFILE`, `HOME`, `APPDATA`, `LOCALAPPDATA`, le variabili `NODE_*`, le variabili elencate in `env.allow` e `PI_CODING_AGENT_DIR`. relay non deve passare le variabili il cui nome contiene `KEY`, `TOKEN`, `SECRET`, `PASSWORD` o `CREDENTIAL`, salvo se sono in `env.allow`.

#### Ciclo

**REQ-RUN-010.** Il ciclo deve ripetere questi passi finché una condizione di fine è vera.

1. Rileggere lo stato.
2. Calcolare i task eseguibili (9.3) e ordinarli (9.4).
3. Se il backlog è pieno, inviare `backlog_full` e finire con il codice 0.
4. Se nessun task è eseguibile, scegliere l'evento di notifica secondo REQ-RUN-011 e finire con il codice 0. Con `--watch`, attendere 60 secondi e ripartire dal passo 1.
5. Eseguire il primo task (REQ-RUN-020).

**REQ-RUN-011.** Eventi di notifica quando non c'è lavoro.

| Condizione | Evento |
|---|---|
| Una feature è `pronta_per_chiusura` | `feature_ready_to_close` |
| Esistono task `todo` con dipendenze non soddisfatte, `escalate`, `paused` o cloud | `waiting_cloud` |
| Un masterplan è in `status: draft` | `masterplan_approval` |
| Una feature è `piano_da_approvare` | `plan_approval` |
| Nessuna delle precedenti | Nessuna notifica. Messaggio "Coda vuota" |

**REQ-RUN-012.** Condizioni di fine: coda vuota, backlog pieno, `--max-tasks` raggiunto, interruzione dell'utente, server non disponibile.

#### Preparazione di un task

**REQ-RUN-020.** Per eseguire un task il ciclo deve fare queste azioni.

1. Se la feature non ha `STATE.json`, creare il branch della feature, il worktree di integrazione e `STATE.json` (REQ-GIT-010).
2. Prendere il lease e portare il task a `running`.
3. Creare il worktree del task (REQ-GIT-020).
4. Per un task `needs_update`, eseguire `test_cmd` nel worktree di integrazione e salvare l'output come contesto del primo tentativo.

#### Tentativi

**REQ-RUN-030.** Il numero massimo di tentativi locali è `maxRetries` più 1.

**REQ-RUN-031.** Per ogni tentativo il ciclo deve fare queste azioni.

1. Comporre il prompt (9.11). Dal secondo tentativo il contesto contiene la coda dell'output del gate rosso.
2. Scrivere il prompt in `.relay-task/prompt.md` del worktree e il file di sistema.
3. Eseguire Pi con il comando della sezione 4.2, nella cartella del worktree, con il limite di tempo `local.taskTimeoutSeconds`.
4. Salvare gli eventi di Pi in `logs/<id>/attempt-<n>.pi.jsonl`.
5. Leggere i dati d'uso dagli eventi (4.2). Calcolare i token al secondo come `usage.output` diviso per i secondi di esecuzione.
6. Se esiste `.relay-task/discoveries.md` e non è vuoto, aggiungere il testo alla sezione `## Scoperte` del task e una riga a `learnings.jsonl` con `source` uguale a `developer`.
7. Eseguire i gate del task (9.12).
8. Registrare l'evento `attempt`.

**REQ-RUN-032.** Un tentativo è fallito se un gate è rosso, se Pi supera il limite di tempo, o se Pi termina con codice diverso da 0 senza alcun messaggio dell'assistente.

**REQ-RUN-033.** Se l'uscita di Pi contiene `ECONNREFUSED`, `ECONNRESET` o `fetch failed`, relay deve controllare il server. Se il server non risponde, relay deve fermare il ciclo, riportare il task allo stato `from` del lease, non contare il tentativo, inviare `server_down` e terminare con il codice 5.

**REQ-RUN-034.** Il ciclo non deve modificare i file del worktree tra un tentativo e il successivo. Il nuovo tentativo parte dallo stato lasciato dal precedente.

#### Esito

**REQ-RUN-040.** Se i gate del task sono verdi, il ciclo deve fare queste azioni.

1. Eseguire `git add -A` e un commit nel worktree del task con il messaggio `task <riferimento>: <titolo>`.
2. Prendere il blocco della feature.
3. Nel worktree di integrazione, eseguire il merge del branch del task (REQ-GIT-030).
4. Eseguire il gate di integrazione nel worktree di integrazione.
5. Se tutto è verde, portare il task a `merged` e registrare l'evento `merge`.
6. Togliere il worktree e il branch del task.
7. Ricostruire la mappa del codice con `--source` uguale al worktree di integrazione.
8. Rilasciare il blocco.

**REQ-RUN-041.** Se il merge ha un conflitto, il ciclo deve fare queste azioni.

1. Annullare il merge.
2. Contare un tentativo fallito con causa `merge_conflict`.
3. Se restano tentativi, ricreare il worktree del task dal branch aggiornato della feature.

**REQ-RUN-042.** Se il gate di integrazione è rosso, il ciclo deve fare queste azioni.

1. Riportare il branch della feature al commit precedente al merge.
2. Contare un tentativo fallito con causa `integration_gate`.
3. Aggiornare il worktree del task con il merge del branch della feature.
4. Riprovare. Se il merge di aggiornamento ha un conflitto, ricreare il worktree.

**REQ-RUN-043.** Se i tentativi sono finiti, il ciclo deve fare queste azioni.

1. Portare il task a `escalate`.
2. Togliere il worktree e il branch del task. Mantenere i log.
3. Registrare l'evento `escalation`.
4. Inviare la notifica `task_escalated`.

**REQ-RUN-044.** Con l'interruzione dell'utente il ciclo deve fare queste azioni.

1. Fermare Pi con il suo processo figlio.
2. Riportare il task allo stato `from` del lease e togliere il lease.
3. Non contare il tentativo.
4. Terminare con il codice 130.

**REQ-RUN-045.** Alla fine del comando relay deve valutare gli allarmi (10.15) e deve stampare un riepilogo: task `merged`, task `escalate`, tentativi, tempo totale.

**REQ-RUN-046.** Con `--dry-run` il comando deve stampare il task scelto, il worktree e i comandi che eseguirebbe, senza eseguirli.

**REQ-RUN-047.** Con `--mode interactive` il comando deve mostrare in tempo reale sull'uscita standard l'output dell'agente locale reso in forma leggible (una riga per evento di Pi) e l'output dei gate, annotando l'inizio di ogni tentativo con riferimento, numero di tentativo ed esecutore. Senza `--mode` il comportamento resta quello attuale. La cattura dell'output non cambia: gli eventi grezzi restano in `logs/<id>/attempt-<n>.pi.jsonl`, il rilevamento di `server_down` e il conteggio dei token sono identici.

Verifica (con un Pi finto che modifica i file in modo controllato e un server finto): un test per ogni scenario: percorso felice con 3 task e una dipendenza; successo al secondo tentativo; escalation dopo 3 fallimenti; conflitto di merge; gate di integrazione rosso; backlog pieno; server non disponibile; interruzione.

**REQ-RUN-048.** All'avvio di un ciclo per un task, relay deve ruotare i log dei tentativi precedenti nella cartella `logs/<id>/`: `attempt-N.gates.log` e `attempt-N.cloud.log` diventano `attempt-N.gates.log.old` e `attempt-N.cloud.log.old`, così i numeri di tentativo ripartono da 1 senza accodarsi ai file del ciclo precedente. Gli altri file della cartella restano invariati.

### 10.12 `relay review`

**REQ-REV-001.** `relay review [--only cloud|review] [--feature <slug>] [--max-tasks N] [--model <modello>] [--dry-run] [--mode interactive]` deve eseguire il passaggio cloud in due fasi: lavoro cloud e review. Con `--only` il comando esegue una sola fase.

**REQ-REV-002.** All'avvio il comando deve verificare `opencode --version`. Se il programma manca, deve terminare con il codice 5. Deve anche recuperare i lease scaduti e portare la priorità del processo a "sotto la norma".

#### Fase 1: lavoro cloud

**REQ-REV-010.** relay deve elaborare i task eseguibili dal passaggio cloud (9.6) in questo ordine: prima i task `paused`, poi i task `escalate`, poi gli altri secondo la sezione 9.4.

**REQ-REV-011.** Per ogni task relay deve fare queste azioni.

1. Prendere il lease. Per un task `paused` riusare il worktree esistente. Per un altro task creare il worktree con REQ-GIT-020.
2. Comporre il prompt con il ruolo `developer`. Il contesto contiene, se esistono: la coda dell'ultimo output dei gate dei tentativi locali e il contenuto di `resume.md`.
3. Eseguire `opencode run -m <modello> "<messaggio>"` nella cartella del worktree, con il limite di tempo `cloud.taskTimeoutSeconds`. Il modello è `cloud.models.developer`, oppure il valore di `--model`.
4. Eseguire i gate del task, il commit, il merge e il gate di integrazione con le stesse regole di REQ-RUN-040, REQ-RUN-041 e REQ-RUN-042.
5. Registrare l'evento `attempt` con `executor` uguale a `cloud`.

**REQ-REV-012.** Il numero massimo di tentativi cloud per task è `maxCloudRetries` più 1. Se i tentativi sono finiti, relay deve impostare `needs_human` a vero, lasciare lo stato `escalate`, togliere il worktree e inviare la notifica `needs_human`.

**REQ-REV-013.** Se un errore di quota compare, relay deve applicare le regole 9.13 e 9.14.

#### Fase 2: review

**REQ-REV-020.** I task da rivedere sono i task `merged` senza fix task aperto e con `needs_human` falso.

**REQ-REV-021.** relay deve raggruppare i task in batch. Un batch ha al massimo `review.batchMaxTasks` task e al massimo `review.batchMaxDiffTokens` token di diff. Un task da solo con un diff più grande occupa un batch.

**REQ-REV-022.** Il diff di un task è la differenza tra il primo genitore e il commit di merge del task: `git diff <merge>^1 <merge>`. relay deve salvare il commit di merge del task in `LOG.md` all'evento `merge`.

**REQ-REV-023.** Per ogni batch relay deve comporre il prompt con il ruolo `reviewer` (modalità `batch`). Il contesto contiene, per ogni task: id, titolo, `files`, `test_cmd`, le sezioni del contratto escluse `Scoperte`, il diff e l'esito dei gate.

**REQ-REV-024.** relay deve eseguire `opencode run` con `cloud.models.reviewer` (o `cloud.models.developer` se manca) nella cartella del worktree di integrazione della feature.

**REQ-REV-025.** Dopo la risposta relay deve controllare `git status --porcelain` nel worktree di integrazione. Se ci sono modifiche, relay deve annullarle con `git checkout -- .` e `git clean -fd`, deve scrivere una riga `reviewer_modified_files` in `LOG.md` e non deve cambiare altro.

**REQ-REV-026.** relay deve estrarre e validare il verdetto (7.7). Per ogni task del verdetto relay deve applicare queste regole.

| Verdetto | Azioni |
|---|---|
| `approve` | Portare il task a `approved`. Registrare `review_verdict` |
| `changes` con almeno un problema `blocking` | Creare i fix task (9.8). Aumentare `review_rounds`. Calcolare l'impatto dopo il merge di ciascun fix (9.7) |
| `changes` con soli problemi `minor` | Trattare come `approve`. Scrivere i problemi in `LOG.md` |

**REQ-REV-027.** relay deve scrivere i problemi `minor` in `LOG.md` e ogni voce di `learnings` in `learnings.jsonl` con `source` uguale a `review`.

**REQ-REV-028.** Se un task del batch manca nel verdetto, relay non deve cambiare il suo stato e deve scrivere una riga in `LOG.md`.

**REQ-REV-029.** Se tutti i task di una feature sono `approved`, relay deve inviare `feature_ready_to_close`.

**REQ-REV-030.** Il comando deve terminare con uno di questi codici.

- 4, se un task ha `needs_human` dopo il passaggio.
- 3, se la quota è finita.
- 0, negli altri casi.

Se esistono più condizioni, il codice 4 prevale sul codice 3.

**REQ-REV-031.** Con `--dry-run` il comando deve stampare i task cloud scelti e i batch di review, senza eseguirli.

**REQ-REV-032.** Con `--mode interactive` il comando deve mostrare in tempo reale sull'uscita standard l'output di `opencode run` (lavoro cloud e review) e l'output dei gate, annotando l'inizio di ogni tentativo con riferimento, numero di tentativo ed esecutore. Senza `--mode` il comportamento resta quello attuale. La cattura dell'output non cambia: il rilevamento della quota, il parsing del verdetto e i log in `logs/<id>/attempt-<n>.cloud.log` sono identici.

**REQ-REV-033.** Al termine del comando, se esistono task con `needs_human`, relay deve stampare prima del riepilogo una sezione `Intervento richiesto`. Per ogni task la sezione indica il riferimento, il motivo (tentativi cloud finiti, problemi bloccanti in review, quota finita) e il file da consultare (`LOG.md` e, se presente, `logs/<id>/attempt-<n>.gates.log`).

Verifica: usa un OpenCode finto che produce testi controllati. Scrivi un test per ogni caso.

1. Verdetto `approve`.
2. Verdetto `changes` con fix task.
3. Soli problemi `minor`.
4. JSON non valido due volte.
5. Quota finita durante un task cloud.
6. Task cloud che fallisce due volte.
7. Reviewer che modifica i file.
8. Batch diviso per il limite di token.

**REQ-REV-034.** Quando il verdetto crea fix task, relay deve inviare la notifica `review_changes` con un messaggio che indica il riferimento del task, il numero di problemi bloccanti e il numero di fix task creati, e con il comando `relay review`. La chiave della notifica deve cambiare a ogni giro di review, così la deduplica (REQ-NTF-006) non sopprime il giro successivo. Il numero dei fix task creati deve comparire anche nel riepilogo finale del comando.

**REQ-REV-035.** All'avvio del passaggio cloud per un task, relay deve prima comporre il contesto del primo tentativo con i log del ciclo precedente (REQ-REV-011.2) e poi ruotare `attempt-N.gates.log` e `attempt-N.cloud.log` in `.old`, così i numeri di tentativo ripartono da 1 senza accodarsi ai file vecchi.

### 10.13 `relay close <slug>`

**REQ-CLS-001.** `relay close <slug> [--approve [--learnings all|none|<n,n,...>]] [--finish] [--dry-run]` deve avere tre fasi: preparazione (predefinita), approvazione (`--approve`), fine (`--finish`).

**REQ-CLS-002.** Ogni fase deve essere idempotente.

#### Fase di preparazione

**REQ-CLS-010.** La fase richiede che la feature sia `pronta_per_chiusura` o `in_chiusura`. Altrimenti il comando deve terminare con il codice 1.

**REQ-CLS-011.** La fase di preparazione deve fare queste azioni in ordine.

1. Nel worktree di integrazione, eseguire `git merge <baseBranch>`. Con un conflitto: `git merge --abort`, evento `close_conflict`, notifica e codice 4.
2. Eseguire il gate finale (REQ-CLS-020).
3. Eseguire il controllo di tracciabilità (REQ-CLS-030).
4. Eseguire la review finale (REQ-CLS-040).
5. Distillare i learnings (REQ-CLS-050).
6. Scrivere `DOD-REPORT.md` (REQ-CLS-060).
7. Portare `phase` di `STATE.json` a `closing`. Inviare la notifica `feature_closing_ready`. Terminare con il codice 0.

**REQ-CLS-012.** Se un passo crea fix task, relay deve fermare la fase, riportare la feature a `in_esecuzione`, inviare la notifica e terminare con il codice 4. Il comando `relay run` esegue i fix task.

#### Gate finale

**REQ-CLS-020.** Il gate finale deve eseguire i controlli di `definitionOfDone.checks` nel worktree di integrazione. Ogni controllo ha un esito verde o rosso. relay deve eseguire tutti i controlli anche dopo un esito rosso.

| Controllo | Definizione |
|---|---|
| `build` | Esegue `gates.build`. Se nullo: saltato |
| `typecheck` | Esegue `gates.typecheck`. Se nullo: saltato |
| `lint` | Esegue `gates.lint`. Se nullo: saltato |
| `test` | Esegue `gates.test`. Se nullo: saltato |
| `no-debug` | Cerca nelle righe aggiunte dal diff (`git diff <baseCommit>...HEAD`) i testi `console.log(`, `debugger`, `TODO`, `FIXME`. Ignora i file di test e i file con `.md` |
| `no-secrets` | Cerca nelle righe aggiunte le espressioni: `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`, `(api[_-]?key\|secret\|token\|password)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]`. Segnala come rosso i file `.env` aggiunti, esclusi `.env.example` |
| `migrations` | Se i file sotto `migrations` o `drizzle` sono cambiati e `definitionOfDone.migrationsCheck` non è nullo, esegue quel comando. Altrimenti: saltato |
| `deps` | Se `package.json` è cambiato, esegue `<gestore> audit --omit=dev`. Controllo facoltativo, non presente nell'elenco predefinito |

**REQ-CLS-021.** Per ogni controllo rosso relay deve creare un fix task con questi campi.

1. `source: gate`, `executor: cloud`, `priority: high`.
2. `test_cmd`: il comando del controllo. Per `no-debug` e `no-secrets`: un comando di ricerca.
3. `files`: i percorsi trovati nell'uscita che esistono nel diff.
4. Se l'uscita non ha percorsi: i file modificati dalla feature, al massimo 10.

#### Tracciabilità

**REQ-CLS-030.** Per ogni criterio di accettazione con `verify: auto`, relay deve cercare il testo `AC-<n>` (con confini di parola) nei file che corrispondono a `definitionOfDone.testGlobs` nel worktree di integrazione. Il valore predefinito di `testGlobs` è nell'appendice B.1.

**REQ-CLS-031.** Per ogni criterio senza test relay deve creare un fix task con `source: gate`, `executor: cloud`, `covers` uguale al criterio. Il corpo deve chiedere di scrivere un test con `AC-<n>` nel nome.

**REQ-CLS-032.** Il controllo è statico. relay non verifica che il test indicato sia stato eseguito. Il gate `test` verde copre l'esecuzione.

#### Review finale

**REQ-CLS-040.** relay deve comporre il prompt con il ruolo `reviewer` (modalità `final`). Il contesto contiene il piano (obiettivo e criteri) e il diff `git diff <baseCommit>...HEAD`.

**REQ-CLS-041.** Se il diff supera `review.finalMaxDiffTokens`, relay deve dividerlo in gruppi per cartella di primo livello. Ogni gruppo non supera il limite. relay deve eseguire una review per gruppo e deve unire i verdetti.

**REQ-CLS-042.** Il verdetto finale ha lo schema B.3. Per ogni problema `blocking` relay deve creare un fix task con `source: final-review`.

#### Distillazione

**REQ-CLS-050.** Se esistono learnings (file `learnings.jsonl`, sezioni `Scoperte` dei task, learnings del verdetto finale), relay deve comporre il prompt con il ruolo `reviewer` (modalità `distill`) e deve eseguire `opencode run`. Il risultato ha lo schema B.4: da 3 a 10 voci, ciascuna con `text` e `destination` (`knowledge` o `agents`).

**REQ-CLS-051.** Se non esistono learnings, relay deve saltare il passo e deve scrivere una lista vuota.

**REQ-CLS-052.** Se il risultato non è valido (schema B.4), relay deve ripetere una volta la richiesta. Dopo il secondo errore deve scrivere una lista vuota e un avviso nel report.

#### Report

**REQ-CLS-060.** `DOD-REPORT.md` deve contenere queste sezioni, in questo ordine.

1. Intestazione: feature, data, branch, commit.
2. Gate finali: tabella con controllo, esito, durata.
3. Criteri di accettazione: tabella con id, testo, `verify`, file di test trovati, esito.
4. Controlli manuali: elenco con casella per ogni criterio `manual`.
5. Review finale: riepilogo del verdetto e problemi `minor`.
6. Numeri: task totali, task passati dall'escalation, fix task, tentativi totali.
7. Learnings proposti: elenco numerato con `destination`.
8. Differenze: `git diff --stat <baseCommit>...HEAD`.

#### Fase di approvazione

**REQ-CLS-070.** `--approve` richiede `phase` uguale a `closing`. Altrimenti codice 1.

**REQ-CLS-071.** relay deve applicare i learnings scelti con `--learnings`. Il valore predefinito è `all`. Il valore `none` non applica nulla. Il valore `1,3` applica le voci 1 e 3.

**REQ-CLS-072.** Per le voci con `destination: knowledge` relay deve aggiungere una riga a `docs/knowledge.md`: `- <testo> (feature <slug>, <data>)`. Se il file non esiste, relay deve crearlo con l'intestazione `# Conoscenza del progetto`.

**REQ-CLS-073.** Per le voci con `destination: agents` relay deve aggiungere una riga alla sezione `## Convenzioni apprese` di `AGENTS.md`. Se la sezione non esiste, relay deve crearla. Se l'aggiunta supera `limits.agentsMdMaxTokens`, relay deve scrivere la voce in `docs/knowledge.md` e deve scrivere un avviso.

**REQ-CLS-074.** relay deve fare il commit di queste modifiche sul branch della feature, nel worktree di integrazione, con il messaggio `relay: learnings di <slug>`.

**REQ-CLS-075.** relay deve scrivere `MERGE-SUMMARY.md` con: titolo della feature, obiettivo, elenco dei task, criteri di accettazione, numeri e una proposta di messaggio per il commit di merge.

**REQ-CLS-076.** relay deve portare `phase` a `ready_to_merge` e `learningsApproved` a vero. Deve stampare i comandi git che l'utente esegue per il merge: `git checkout <baseBranch>` e `git merge --no-ff feature/<slug>`. Deve stampare il comando successivo: `relay close <slug> --finish`.

**REQ-CLS-077.** relay non deve eseguire il merge sul ramo di base.

#### Fase finale

**REQ-CLS-080.** `--finish` richiede `phase` uguale a `ready_to_merge`. Altrimenti codice 1.

**REQ-CLS-081.** relay deve verificare con `git merge-base --is-ancestor feature/<slug> <baseBranch>`. Se la risposta è negativa, relay deve terminare con il codice 4 e il messaggio "Il merge non risulta eseguito".

**REQ-CLS-082.** Se la verifica è positiva, relay deve fare queste azioni.

1. Togliere il worktree di integrazione e tutti i worktree della feature.
2. Cancellare i branch `task/<feature>-*` rimasti.
3. Cancellare il branch della feature se `deleteFeatureBranch` è vero (valore predefinito).
4. Cancellare la cartella `.relay/features/<slug>/`.
5. Se la feature ha un PRD, scrivere `closed: true` nella voce del masterplan.
6. Registrare l'evento `feature_closed` con i numeri della feature.
7. Riscrivere masterplan e indice.

**REQ-CLS-083.** Le statistiche in `.relay/stats/` non devono essere cancellate.

Verifica: un test completo con i programmi finti percorre le tre fasi. Un test controlla che `--finish` rifiuti se il merge manca. Un test controlla che un criterio senza test crei un fix task.

### 10.14 `relay close-prd <prd>`

**REQ-CPR-001.** Il comando deve verificare che tutte le feature del masterplan abbiano `closed: true` e che non esistano cartelle di quelle feature. Altrimenti deve terminare con il codice 1.

**REQ-CPR-002.** Il comando deve cancellare `masterplans/<prd>.yaml` e `masterplans/<prd>.md`, riscrivere `MASTERPLAN.md`, registrare l'evento `prd_closed` e stampare un riepilogo (numero di feature chiuse).

**REQ-CPR-003.** Con `--dry-run` il comando deve stampare ciò che cancellerebbe.

### 10.15 `relay stats`

**REQ-STS-001.** `relay stats [--model <nome>] [--since <data>] [--feature <slug>] [--from <percorso>...] [--baseline <summary.json> [--model <nome>]] [--json]`.

#### Registrazione degli eventi

**REQ-STS-010.** relay deve aggiungere una riga JSON a `.relay/stats/runs.jsonl` per ogni evento. Il file è solo in aggiunta.

**REQ-STS-011.** Campi comuni a tutti gli eventi.

| Campo | Tipo | Significato |
|---|---|---|
| `ts` | testo | Data e ora ISO in UTC |
| `event` | testo | Tipo di evento |
| `project` | testo | Nome della cartella principale |
| `feature` | testo o nullo | Slug |
| `task` | testo o nullo | Riferimento `<feature>/<id>` |

**REQ-STS-012.** Eventi e campi specifici.

| Evento | Campi specifici |
|---|---|
| `attempt` | `executor` (`local` o `cloud`), `model`, `server_params_hash` (solo locale), `attempt` (numero), `passed` (booleano), `fail_reason` (`gate:<nome>`, `timeout`, `pi_error`, `merge_conflict`, `integration_gate` o nullo), `tokens_in`, `tokens_out`, `cache_read`, `seconds`, `tok_per_s`, `turns` |
| `escalation` | `attempts` (numero di tentativi locali) |
| `merge` | `commit` (commit di merge), `executor` |
| `review_verdict` | `verdict`, `blocking` (numero), `minor` (numero), `round`, `executed_by` (`local` o `cloud`) |
| `needs_update` | `cause` (riferimento del fix task) |
| `quota_interruption` | `model` |
| `review_parse_error` | `batch` (riferimenti) |
| `approved` | `target` (`masterplan` o `plan`) |
| `feature_closed` | `tasks`, `escalations`, `fix_tasks`, `attempts` |
| `prd_closed` | `features` |
| `alarm` | `name`, `value`, `threshold` |

I campi non disponibili hanno valore nullo. I token di OpenCode possono mancare.

**REQ-STS-013.** Il valore di `server_params_hash` è i primi 8 caratteri esadecimali dello SHA-1 di `local.server.args` uniti da uno spazio.

#### Metriche

**REQ-STS-020.** relay deve raggruppare gli eventi `attempt` locali per chiave `<model>|<server_params_hash>`. Per ogni gruppo relay deve calcolare queste metriche.

| Metrica | Formula |
|---|---|
| Task avviati | Numero di task con almeno un evento `attempt` locale |
| Pass al primo tentativo | Task il cui primo tentativo ha `passed` vero, diviso i task avviati |
| Pass dopo retry | Task passati al tentativo 2 o 3, diviso i task avviati |
| Tasso di escalation | Task con evento `escalation`, diviso i task avviati |
| Tasso di rigetto in review | Task eseguiti in locale con almeno un evento `review_verdict` con `blocking` maggiore di 0 al primo giro, diviso i task eseguiti in locale con almeno un verdetto |
| Mediana dei secondi per task | Somma dei `seconds` dei tentativi di un task; mediana tra i task |
| Mediana dei token al secondo | Mediana di `tok_per_s` sui tentativi con `tokens_out` di almeno 100 |
| Interruzioni per quota | Numero di eventi `quota_interruption` |
| Token cloud per task approvato | Somma di `tokens_in` più `tokens_out` degli eventi `attempt` cloud, diviso i task `approved`. Nullo se i token mancano |

**REQ-STS-021.** Il comando deve stampare una tabella per gruppo e una riga di confronto con la baseline se esiste.

**REQ-STS-022.** Con `--from` il comando deve leggere più file `runs.jsonl` e deve unire gli eventi. I file indicati sono percorsi di file o cartelle `.relay/stats`.

#### Baseline

**REQ-STS-030.** `--baseline <summary.json>` deve leggere il file `summary.json` del benchmark: una lista di oggetti con `name`, `score`, `passAt1`, `passFinal`, `toolCall`, `genTps`. Il comando deve scegliere l'oggetto con il nome di `--model`. Senza `--model` deve scegliere l'unico oggetto, o il primo oggetto con la lista `rejected` vuota.

**REQ-STS-031.** Il comando deve scrivere `.relay/stats/baseline.json` con `model`, `firstPass` (uguale a `passAt1`), `finalPass` (uguale a `passFinal`), `toolCall`, `genTps` e `importedAt`.

#### Allarmi

**REQ-STS-040.** relay deve valutare gli allarmi alla fine di `relay run` e a ogni `relay stats`.

**REQ-STS-041.** La finestra è formata dagli ultimi `stats.window` task avviati in locale (valore predefinito 20). Se i task sono meno della metà della finestra, relay non deve valutare gli allarmi.

**REQ-STS-042.** L'allarme `model_below_expectations` scatta se una di queste condizioni è vera.

1. Il tasso di escalation nella finestra è maggiore di `stats.alarms.escalationRate` (valore predefinito 0.4).
2. Esiste la baseline e il pass al primo tentativo nella finestra è minore di `firstPass` della baseline meno `stats.alarms.firstPassDrop` (valore predefinito 0.2).

**REQ-STS-043.** Quando l'allarme scatta, relay deve registrare l'evento `alarm` e deve inviare la notifica `model_below_expectations` con il messaggio "Modello locale sotto le attese: riesegui il benchmark".

### 10.16 Notifiche

**REQ-NTF-001.** relay deve avere una funzione interna `notify(evento, dati)`. Non esiste un comando per l'utente.

**REQ-NTF-002.** La funzione deve usare i canali di `notify` della configurazione: `console`, `file`, `windows`.

| Canale | Comportamento |
|---|---|
| `console` | Scrive il messaggio sul canale degli errori con il prefisso `[relay]` |
| `file` | Riscrive `.relay/ATTENZIONE.md` con le azioni richieste correnti (9.15) e con le ultime 10 notifiche |
| `windows` | Mostra una notifica a fumetto di Windows con PowerShell |

**REQ-NTF-003.** Il canale `windows` deve avviare `powershell -NoProfile -ExecutionPolicy Bypass -Command` con un testo che usa `System.Windows.Forms.NotifyIcon` e il metodo `ShowBalloonTip`. Il titolo è `relay`. Il testo del messaggio deve passare nella variabile d'ambiente `RELAY_NOTIFY_TEXT`, non nella riga di comando.

**REQ-NTF-004.** Il processo del canale `windows` deve essere distaccato e non deve bloccare relay. Un errore del canale deve essere ignorato e registrato con `--verbose`. Su un sistema diverso da Windows il canale non fa nulla.

**REQ-NTF-005.** Il messaggio deve contenere il comando che l'utente esegue. Il testo del fumetto ha al massimo 200 caratteri.

**REQ-NTF-006.** relay deve notificare solo al cambio di stato. Il file `.relay/notify-state.json` conserva, per ogni evento, l'ultima chiave inviata. La chiave è l'evento più un discriminante (per esempio lo slug della feature o il numero di task in backlog). relay non deve inviare di nuovo la stessa chiave. relay deve togliere la chiave quando la condizione finisce.

**REQ-NTF-007.** Catalogo degli eventi.

| Evento | Messaggio | Comando |
|---|---|---|
| `masterplan_approval` | Masterplan da approvare | `relay approve <prd>` |
| `plan_approval` | Piano da approvare | `relay approve <slug>` |
| `backlog_full` | Backlog di review pieno (n su N) | `relay review` |
| `waiting_cloud` | In attesa del passaggio cloud | `relay review` |
| `task_escalated` | Task passato al cloud | `relay review` |
| `needs_human` | Task che richiede il tuo intervento | `relay resume <riferimento>` |
| `quota_exhausted` | Quota cloud finita. Lavoro salvato | `relay review` (più tardi) |
| `server_down` | Server locale non raggiungibile | Comando di avvio del server |
| `review_parse_error` | Verdetto non valido. Task invariati | `relay review` |
| `review_changes` | Review: problemi bloccanti, fix task creati | `relay review` |
| `feature_ready_to_close` | Feature pronta per la chiusura | `relay close <slug>` |
| `feature_closing_ready` | Report pronto: leggi e approva | `relay close <slug> --approve` |
| `close_conflict` | Conflitto con il ramo di base | Risolvi a mano nel worktree |
| `model_below_expectations` | Modello locale sotto le attese | Riesegui il benchmark |

---

## 11. Integrazioni esterne

### 11.1 Git

**REQ-GIT-001.** relay deve eseguire git come processo figlio, con gli argomenti in lista e senza shell. Deve impostare `GIT_TERMINAL_PROMPT=0`. La versione minima è 2.30.

**REQ-GIT-002.** Se `git config user.name` o `user.email` sono vuoti, relay deve aggiungere ai comandi `commit` e `merge` le opzioni `-c user.name=relay -c user.email=relay@localhost`.

**REQ-GIT-003.** relay deve eseguire i commit con `--no-verify` se `git.noVerify` è vero (valore predefinito).

**REQ-GIT-010.** Creazione del branch della feature. Al primo `relay run` di una feature relay deve fare queste azioni.

1. Leggere il ramo corrente con `git rev-parse --abbrev-ref HEAD`. Se il risultato è `HEAD` (testa staccata), terminare con il codice 5. Se `baseBranch` della configurazione non è `auto`, usare quel valore.
2. Leggere il commit con `git rev-parse <baseBranch>`.
3. Creare il branch con `git branch <branch della feature> <commit>`.
4. Creare il worktree di integrazione in `<worktree.baseDir>/<feature>/_feature` con `git worktree add <percorso> <branch della feature>`.
5. Scrivere `STATE.json`.

**REQ-GIT-011.** Il valore `auto` di `worktree.baseDir` è `<cartella padre della cartella principale>/.relay-worktrees/<nome della cartella principale>`.

**REQ-GIT-020.** Creazione del worktree di un task.

1. Se il branch `task/<feature>-<id>` esiste (resto di un lavoro precedente) e il task non è `paused`, rimuovere il worktree e il branch.
2. Eseguire `git worktree add -b task/<feature>-<id> <worktree.baseDir>/<feature>/<id> <branch della feature>`.
3. Aggiungere la riga `.relay-task/` al file `info/exclude` della cartella comune di git, una sola volta.
4. Applicare `worktree.nodeModules`.
   - Valore `junction`: creare un collegamento `node_modules` verso `node_modules` della cartella principale. Su Windows il tipo è `junction` e non richiede permessi di amministratore.
   - Valore `install`: eseguire `npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile` o `bun install --frozen-lockfile`.
   - Valore `none`: non fare nulla.
5. Copiare i file di `worktree.copyFiles` dalla cartella principale.

**REQ-GIT-021.** Rimozione di un worktree: `git worktree remove --force <percorso>`, poi `git branch -D <branch>`, poi `git worktree prune`.

**REQ-GIT-030.** Merge di un task. Nel worktree di integrazione relay deve registrare `git rev-parse HEAD` come commit precedente, poi eseguire `git merge --no-ff --no-edit -m "merge task <riferimento>" <branch del task>`. Con un conflitto relay deve eseguire `git merge --abort`.

**REQ-GIT-031.** Ripristino dopo un gate di integrazione rosso: `git reset --hard <commit precedente>` nel worktree di integrazione.

**REQ-GIT-032.** Se il merge non crea nessun commit (il branch del task è già integrato e HEAD non cambia), relay non deve registrare alcun commit di merge: l'evento `merge` ha `commit` nullo e la riga di `LOG.md` non contiene un hash.

**REQ-GIT-040.** Commit di un task: `git add -A` e `git commit -m "task <riferimento>: <titolo>"`. Commit di lavoro interrotto: `git add -A` e `git commit -m "WIP task <riferimento>"`.

### 11.2 Esecuzione dei gate

**REQ-GAT-001.** relay deve eseguire ogni comando di gate con una shell, nella cartella del worktree, con `CI=1` nell'ambiente filtrato.

**REQ-GAT-002.** relay deve unire l'uscita standard e l'uscita degli errori in un solo testo e deve salvarlo nel log del tentativo.

**REQ-GAT-003.** Al superamento del limite di tempo relay deve fermare il processo con i suoi figli.

### 11.3 Server llama, Pi e OpenCode

Valgono le regole della sezione 4.2. Il comando di Pi e di OpenCode deve essere sostituibile con `local.piCommand` e `cloud.opencodeCommand`. I test usano programmi finti.

---

## 12. Gestione degli errori e recupero

**REQ-ERR-001.** relay deve distinguere queste classi di errore.

| Classe | Esempio | Azione |
|---|---|---|
| Uso | Opzione sconosciuta | Messaggio e codice 2 |
| Ambiente | Git, server, OpenCode mancanti | Messaggio con la correzione e codice 5 |
| Dati | File YAML non valido | Messaggio con il percorso e codice 1 |
| Fallimento del task | Gate rosso | Regole di retry della sezione 10.11 |
| Quota | Risposta 429 | Sezione 9.13 e 9.14 |
| Blocco | Blocco occupato | Codice 6 |
| Interno | Eccezione non prevista | Messaggio breve, codice 1, dettaglio in `.relay/relay-error.log` |

**REQ-ERR-002.** Un'eccezione non prevista durante un task non deve lasciare il task in `running`. relay deve riportare il task allo stato `from` del lease e deve togliere il lease.

**REQ-ERR-003.** Se `relay` si ferma in modo brusco, il lease resta. Il recupero della sezione 9.9 sistema il task al prossimo avvio.

**REQ-ERR-004.** relay non deve cancellare mai un worktree di un task `paused`.

**REQ-ERR-005.** Ogni messaggio di errore deve dire che cosa è successo e che cosa fare.

---

## 13. Sicurezza e privacy

**REQ-SEC-001.** relay deve filtrare l'ambiente dei programmi esterni (REQ-RUN-005).

**REQ-SEC-002.** relay deve eseguire gli esecutori solo dentro un worktree dedicato. Pi non ha protezioni attive. ATTENZIONE: Pi ha lo strumento `bash` e può eseguire qualunque comando.

**REQ-SEC-003.** Il validatore deve rifiutare un `test_cmd` che contiene `;`, `|`, un accento grave, `$(`, `>`, `<`, oppure una parola di `security.deniedWords` (`rm`, `del`, `curl`, `wget`, `Invoke-WebRequest`, `powershell`). Il carattere `&&` è ammesso.

**REQ-SEC-004.** Il validatore deve rifiutare un `test_cmd` che non inizia con un prefisso di `security.testCmdPrefixes`.

**REQ-SEC-005.** relay non deve eseguire testo che viene da file di piano o da risposte dei modelli. Fanno eccezione `test_cmd` e i comandi di `gates`, che l'utente approva con `relay approve`.

**REQ-SEC-006.** relay non deve scrivere codice sorgente nei file delle statistiche né nei messaggi di notifica.

**REQ-SEC-007.** relay deve mandare codice al cloud solo con `opencode run` e solo per i ruoli `developer` e `reviewer` e per il planner.

**REQ-SEC-008.** relay non deve leggere, salvare né stampare chiavi di accesso. La configurazione dei provider è di OpenCode.

---

## 14. Requisiti non funzionali

| Codice | Requisito |
|---|---|
| REQ-NFR-001 | `status`, `validate` e `next` terminano in meno di 1 secondo con 200 task |
| REQ-NFR-002 | `relay map` termina in meno di 5 secondi con 700 file di codice |
| REQ-NFR-003 | relay funziona su Windows 11 con Node.js 20 o superiore e git 2.30 o superiore |
| REQ-NFR-004 | I test funzionano su Windows e su Linux. I test specifici di Windows sono marcati e saltati su Linux |
| REQ-NFR-005 | Tutti i messaggi per l'utente sono in un solo modulo (`messages.mjs`) |
| REQ-NFR-006 | Ogni scrittura di file è atomica (REQ-FMT-005) |
| REQ-NFR-007 | Con `--verbose` relay scrive ogni comando esterno, la durata e il codice di uscita |
| REQ-NFR-008 | relay non fa richieste di rete, salvo verso il server locale. I programmi esterni fanno le loro |
| REQ-NFR-009 | Il pacchetto contiene un `README.md` con installazione, comandi e un esempio completo |

---

## 15. Strategia di test e accettazione

### 15.1 Livelli

**REQ-TST-001.** Il pacchetto deve avere test unitari per: frontmatter, validatore, calcolo della fase, eseguibilità, ordinamento, impatto, composizione del prompt, generazione di masterplan, metriche delle statistiche, canali di notifica.

**REQ-TST-002.** Il pacchetto deve avere test di integrazione con git reale in cartelle temporanee e con programmi finti.

**REQ-TST-003.** Programmi finti richiesti.

| Programma finto | Comportamento |
|---|---|
| Pi finto | Legge uno scenario JSON dalla variabile `FAKE_SCENARIO`. Modifica i file indicati. Scrive eventi JSON nel formato di Pi (4.2). Può fallire, bloccarsi o produrre errori di connessione |
| OpenCode finto | Legge uno scenario. Scrive testi controllati: codice, verdetti JSON, JSON non valido, messaggi di quota |
| Server llama finto | Risponde a `/health` e `/v1/models` |
| PowerShell finto | Registra le notifiche |

**REQ-TST-004.** Ogni test deve contenere nel nome almeno un identificatore `REQ-...`. Lo script `npm run trace` deve elencare i requisiti senza test. Per l'accettazione la lista deve essere vuota, salvo i requisiti marcati "verifica manuale".

### 15.2 Scenari di integrazione obbligatori

| Id | Scenario |
|---|---|
| S-01 | `init` in un repository nuovo e secondo `init` senza cambiamenti |
| S-02 | `validate` con ogni tipo di errore della tabella di REQ-VAL-002 |
| S-03 | `approve` del masterplan e di una feature, con i rifiuti dei requisiti 003, 004, 005 |
| S-04 | `run` con 3 task e una dipendenza: ordine corretto, merge, stati finali `merged` |
| S-05 | `run` con successo al secondo tentativo |
| S-06 | `run` con escalation dopo 3 tentativi falliti |
| S-07 | `run` con conflitto di merge |
| S-08 | `run` con gate di integrazione rosso |
| S-09 | `run` con backlog pieno e notifica una sola volta |
| S-10 | `run` con server non disponibile |
| S-11 | `run` interrotto e recupero del lease |
| S-12 | `review` con `approve` |
| S-13 | `review` con `changes`, fix task, impatto e `needs_update` con test verde e con test rosso |
| S-14 | `review` con JSON non valido due volte |
| S-15 | `review` con quota finita durante un task cloud, stato `paused` e ripresa |
| S-16 | `review` con task cloud che fallisce due volte e `needs_human` |
| S-17 | Secondo giro di review con `changes` e `needs_human` |
| S-18 | `close` completo: gate finali, tracciabilità, review finale, report, `--approve`, `--finish` |
| S-19 | `close` con criterio senza test, gate rosso e review finale con problemi |
| S-20 | `close --finish` senza merge |
| S-21 | `close-prd` |
| S-22 | `stats` con metriche, baseline e allarme |
| S-23 | Due comandi relay insieme: un blocco occupato dà il codice 6 |
| S-24 | `plan-prd` e `plan` con programma finto, sostituzione dei segnaposto, controllo dopo la sessione |
| S-25 | `map` su un progetto Next.js di prova e su un progetto Python di prova (provider `generic`) |

### 15.3 Criteri di accettazione della fase 1

1. Tutti i test passano su Linux e su Windows 11.
2. `npm run trace` non elenca requisiti senza test, salvo quelli marcati "verifica manuale".
3. Un'esecuzione manuale su Windows 11 completa questo percorso con Pi, llama.exe e OpenCode reali: `init`, `plan` con un piano scritto a mano, `approve`, `run` con almeno 2 task, `review`, `close`.
4. Il comando `relay map` su un repository di prova produce un indice entro il budget.

---

## 16. Piano di realizzazione

Il coding agent deve completare i traguardi nell'ordine indicato. Ogni traguardo ha test propri.

| Traguardo | Contenuto | Requisiti | Criterio di uscita |
|---|---|---|---|
| M1 | Nucleo: pacchetto, configurazione, percorsi, frontmatter, schema, validatore, `init`, `validate`, `status`, `approve`, `next`, `schema`, `resume`, generazione di masterplan e indice, blocchi, scrittura atomica, log | 6, 7, 8, 9.1 a 9.5, 9.9, 9.10, 9.15, 9.16, 10.1 a 10.8, 13 (regole del validatore) | S-01, S-02, S-03, S-23 passano |
| M2 | Mappa in due strati: contratto del provider, provider `ts` e `generic`, indice, scheda, `impact` | 10.9 | S-25 passa |
| M3 | Avvio del planner: `plan-prd`, `plan`, composizione dei prompt, controlli dopo la sessione | 9.11, 10.10 | S-24 passa |
| M4 | Ciclo locale: git, worktree, gate, Pi, retry, merge, escalation, lease, notifiche, registrazione degli eventi | 9.3 a 9.5, 9.12, 10.11, 10.16, 11 | S-04 a S-11 passano |
| M5 | Passaggio cloud: lavoro cloud, review, fix task, impatto, quota, ripresa | 9.6 a 9.8, 9.13, 9.14, 10.12 | S-12 a S-17 passano |
| M6 | Chiusura: `close` in tre fasi, report DoD, `close-prd` | 10.13, 10.14 | S-18 a S-21 passano |
| M7 | Statistiche e allarmi | 10.15 | S-22 passa |
| M8 | Rifinitura: test su Windows, README, `trace`, controllo dei messaggi | 14, 15 | Criteri di accettazione 15.3 |

---

## 17. Rischi e punti aperti

| N | Punto | Effetto | Azione |
|---|---|---|---|
| 1 | I permessi di OpenCode 2.3.0 per `bash` e per percorsi fuori dalla cartella di lavoro non sono verificati | Un esecutore cloud potrebbe bloccarsi o agire fuori dal worktree | Usare solo worktree isolati. Il coding agent deve prevedere un'opzione `cloud.extraArgs` |
| 2 | Il comando per avviare OpenCode in modo interattivo con un prompt iniziale non è verificato | `plan` in modalità `interactive` può non funzionare | La modalità predefinita è `print`. `cloud.plannerCommand` è un modello configurabile |
| 3 | I modelli dei messaggi di quota sono una congettura | relay può non riconoscere la quota finita | `quota.patterns` è configurabile. I test usano messaggi finti |
| 4 | OpenCode può non riportare i token usati | Le metriche sui token cloud sono nulle | I campi sono nulli e la metrica mostra "n/d" |
| 5 | Qwen3.5 richiede i flag dei checkpoint per riusare la cache del prompt | Senza i flag il server rielabora tutto il prompt | I flag sono nella riga di avvio verificata |
| 6 | I task che cambiano `package.json` o i file di blocco rompono il collegamento a `node_modules` | I gate dei task successivi usano dipendenze sbagliate | `cloudOnlyPatterns` include questi file. Il validatore avvisa se un task locale li tocca |
| 7 | I modelli gratuiti possono produrre JSON non valido | Review ferme | Una ripetizione, poi notifica. I task restano invariati |
| 8 | I gate possono essere lenti su un computer condiviso | Cicli più lunghi | Limiti di tempo configurabili. Priorità del processo "sotto la norma" |
| 9 | Percorsi lunghi e antivirus su Windows possono rallentare o bloccare i worktree | Errori su git | `worktree.baseDir` è configurabile. Il messaggio di errore indica la causa probabile |
| 10 | La regola "una feature alla volta" riduce il lavoro in parallelo | Il locale può restare fermo in attesa della review | Scelta voluta. `approve --force` la sposta |
| 11 | Il controllo di tracciabilità è statico | Un test può citare `AC-n` senza coprirlo | La review finale controlla la qualità dei test |
| 12 | I monorepo non sono supportati | La mappa e i gate coprono solo la radice | Fuori ambito per la fase 1 |
| 13 | L'adattamento di ASD-STE100 all'italiano non è certificato | Possibili frasi non conformi | Il coding agent segnala le ambiguità in `docs/DECISIONS.md` |

---

## Appendice A. Motivazioni delle scelte

Questa appendice non contiene requisiti. I numeri sono quelli del registro delle decisioni del blueprint.

| Decisione del blueprint | Requisiti collegati | Motivazione |
|---|---|---|
| 5. Orchestrazione con script senza LLM, stato nei file | P1, P3, 9.3 a 9.9 | Lo stato resta verificabile e riprendibile dopo un'interruzione |
| 7. `.relay/` ignorata da git, stati nella cartella principale | 6.4, REQ-INIT-004 | Evita conflitti di merge e file temporanei nel repository |
| 11. Merge ottimistico, review dopo il merge | REQ-RUN-040 | Il locale non aspetta la quota cloud |
| 12. Una feature alla volta | REQ-APP-005 | Evita di costruire su codice non rivisto |
| 13. Task impattati aggiornati | 9.7 | Mantiene la coerenza dopo le correzioni |
| 14. `risk: high` blocca i dipendenti | REQ-ALG-011 | Contiene il rischio sulle interfacce condivise |
| 15. Review in batch, massimo 2 giri, solo problemi bloccanti | REQ-REV-021, REQ-ALG-057 | Risparmia quota ed evita cicli infiniti |
| 16. Tetto al backlog di review con notifica | 9.5 | Il debito di review non supera la quota disponibile |
| 17. Quota finita: review atomica, commit WIP, pool | 9.13, 9.14 | Nessun lavoro perso |
| 18, 19. Nessun file findings per feature, cancellazione a fine feature | REQ-CLS-050 a 083 | I file non si accumulano. I learnings utili restano |
| 20. Merge su ramo di base fatto dall'utente | REQ-CLS-077 | Unico controllo umano nel flusso di vibecoding |
| 23. relay come pacchetto esterno | 6.1 | Non serve portare codice nel progetto per usarlo |
| 28. Gate finale a tre livelli | 10.13 | I soli controlli tecnici non certificano la DoD |
| 29. Statistiche nel progetto | 10.15 | Sono raccolte lì e sopravvivono alla pulizia delle feature |
| 32. Architettura a due strati per la mappa | 10.9 | Un solo strato di ricerca funziona su ogni stack |

**Aggiunte di questo PRD rispetto al blueprint.** Il campo `priority` del task è un criterio di ordinamento (REQ-ALG-020). Il campo `needs_human` e il comando `resume` evitano blocchi senza uscita. Il campo `restore_status` permette di tornare allo stato precedente dopo `needs_update`. I blocchi e il lease evitano due esecuzioni sullo stesso task. Le regole di sicurezza della sezione 13 sono nuove.

---

## Appendice B. Formati

### B.1 Valori predefiniti della configurazione

```json
{
  "backlogCap": 8,
  "maxRetries": 2,
  "maxCloudRetries": 1,
  "maxReviewRounds": 2,
  "leaseTimeoutMinutes": 30,
  "baseBranch": "auto",
  "lowPriority": true,
  "deleteFeatureBranch": true,
  "env": { "allow": [] },
  "git": { "noVerify": true },
  "gates": {
    "typecheck": null,
    "lint": null,
    "test": null,
    "build": null,
    "timeoutSeconds": { "typecheck": 300, "lint": 300, "test": 600, "build": 900 }
  },
  "local": {
    "piCommand": "pi",
    "thinking": "off",
    "taskTimeoutSeconds": 1200,
    "modelId": "auto",
    "contextWindow": 16384,
    "maxTokens": 4096,
    "server": {
      "baseUrl": "http://127.0.0.1:8089/v1",
      "autostart": false,
      "exe": null,
      "args": [],
      "startTimeoutSeconds": 300
    }
  },
  "cloud": {
    "opencodeCommand": "opencode",
    "plannerCommand": null,
    "extraArgs": [],
    "models": { "planner": null, "developer": null, "reviewer": null },
    "providerPool": [],
    "taskTimeoutSeconds": 1800
  },
  "quota": {
    "patterns": ["429", "rate.?limit", "quota", "too many requests", "usage limit", "resource.?exhausted"]
  },
  "worktree": { "baseDir": "auto", "nodeModules": "junction", "copyFiles": [] },
  "review": {
    "batchMaxTasks": 5,
    "batchMaxDiffTokens": 12000,
    "finalMaxDiffTokens": 30000,
    "maxFixTasksPerTask": 3
  },
  "limits": {
    "maxFilesLocalTask": 3,
    "maxTaskTokens": 10000,
    "agentsMdMaxTokens": 1000,
    "gateOutputMaxChars": 3000
  },
  "cloudOnlyPatterns": [
    "**/schema.prisma", "**/migrations/**", "**/drizzle/**", "**/auth/**",
    "package.json", "**/package.json", "pnpm-lock.yaml", "package-lock.json", "yarn.lock"
  ],
  "definitionOfDone": {
    "checks": ["build", "typecheck", "lint", "test", "no-debug", "no-secrets"],
    "testGlobs": ["**/*.test.{ts,tsx,js,jsx}", "**/*.spec.{ts,tsx,js,jsx}", "e2e/**", "tests/**"],
    "migrationsCheck": null
  },
  "codemap": { "provider": "auto", "tokenBudget": 8000 },
  "stats": { "window": 20, "alarms": { "escalationRate": 0.4, "firstPassDrop": 0.2 } },
  "security": {
    "testCmdPrefixes": ["pnpm", "npm", "yarn", "bun", "npx", "node", "vitest", "jest", "playwright", "tsc"],
    "deniedWords": ["rm", "del", "curl", "wget", "Invoke-WebRequest", "powershell"]
  },
  "notify": ["console", "file"]
}
```

### B.2 Verdetto di un batch di review

```json
{
  "tasks": [
    {
      "ref": "checkout/012",
      "verdict": "approve",
      "issues": [],
      "impacted": [],
      "learnings": []
    },
    {
      "ref": "checkout/013",
      "verdict": "changes",
      "issues": [
        { "file": "src/lib/price.ts", "problem": "Il totale negativo non lancia errore.", "fix": "Lancia TypeError se total è minore di 0.", "severity": "blocking" }
      ],
      "impacted": ["014"],
      "learnings": ["Le funzioni di prezzo validano i parametri all'ingresso."]
    }
  ]
}
```

| Campo | Regola |
|---|---|
| `tasks` | Lista non vuota |
| `ref` | Testo. Riferimento di un task del batch |
| `verdict` | `approve` o `changes` |
| `issues` | Lista. Con `changes` contiene almeno un problema |
| `issues[].severity` | `blocking` o `minor` |
| `impacted` | Lista di id della stessa feature. Predefinito lista vuota |
| `learnings` | Lista di testi. Predefinito lista vuota |

### B.3 Verdetto finale

```json
{
  "verdict": "approve",
  "issues": [],
  "test_quality": [{ "file": "src/lib/price.test.ts", "comment": "I casi limite sono coperti." }],
  "learnings": []
}
```

Le regole di `verdict`, `issues` e `learnings` sono quelle di B.2. Il campo `test_quality` è una lista di oggetti con `file` e `comment`.

### B.4 Risultato della distillazione

```json
{
  "items": [
    { "text": "Le validazioni stanno nel modulo condiviso `lib/validate`.", "destination": "agents" },
    { "text": "Il pagamento usa il webhook `stripe` con firma verificata.", "destination": "knowledge" }
  ]
}
```

`items` ha da 3 a 10 voci, oppure è vuota. `destination` è `knowledge` o `agents`.

### B.5 Struttura di `DOD-REPORT.md`

```markdown
# Report sulla definizione di completato: <feature>

Data: <data>. Branch: <branch>. Commit: <commit>.

## Gate finali
| Controllo | Esito | Durata |
|---|---|---|

## Criteri di accettazione
| Id | Testo | Verifica | File di test | Esito |
|---|---|---|---|---|

## Controlli manuali
- [ ] AC-n: <testo>

## Review finale
<riepilogo del verdetto e problemi minor>

## Numeri
Task: <n>. Escalation: <n>. Fix task: <n>. Tentativi: <n>.

## Learnings proposti
1. [knowledge] <testo>
2. [agents] <testo>

## Differenze
<uscita di git diff --stat>
```

### B.6 Esempi di file

**Masterplan `.relay/masterplans/prd-v1.yaml`.**

```yaml
prd: prd-v1
title: Negozio online
sources:
  - docs/PRD.md
hash: 4f2a9c0d1e...
status: approved
features:
  - slug: cart
    title: Carrello
    summary: Aggiungere e togliere prodotti.
    priority: high
    closed: false
  - slug: checkout
    title: Pagamento
    depends_on: [cart]
    priority: normal
    closed: false
```

**Piano `.relay/features/cart/PLAN.md`.**

```markdown
---
feature: cart
prd: prd-v1
title: Carrello
status: draft
priority: high
acceptance:
  - id: AC-1
    text: L'utente aggiunge un prodotto e il totale si aggiorna.
    verify: auto
  - id: AC-2
    text: Il carrello è leggibile su telefono.
    verify: manual
---
## Obiettivo
Permettere di aggiungere e togliere prodotti e di vedere il totale.
```

**Task `.relay/features/cart/tasks/001-cart-class.md`.**

```markdown
---
id: "001"
feature: cart
title: Classe Cart con add, remove e total
status: todo
executor: local
risk: normal
priority: normal
depends_on: []
covers: [AC-1]
files:
  - src/lib/cart.ts
  - src/lib/cart.test.ts
test_cmd: pnpm exec vitest run src/lib/cart.test.ts
attempts: 0
quota_interruptions: 0
review_rounds: 0
needs_human: false
---
## Obiettivo
Creare la classe Cart con i metodi add, remove e total.

## Contesto
Il progetto usa TypeScript. Il prezzo è in euro con 2 decimali.

## Firma
add(sku: string, price: number, qty?: number): void

## Accettazione
- Il test `AC-1 il totale si aggiorna` passa.
- total() arrotonda a 2 decimali.

## Fuori scope
Interfaccia grafica. Pagamento.
```

### B.7 Esempi di uscita

**`relay status`.**

```
PRD prd-v1: 0 feature chiuse su 2
  cart       in_esecuzione   task: 3 approved, 2 merged, 1 todo (0 bloccati)   backlog: 2 su 8
  checkout   da_pianificare

Azioni richieste:
  1. Esegui il ciclo locale: relay run
```

**`relay validate`.**

```
ERRORE .relay/features/cart/tasks/002-total.md: sezione mancante o vuota: ## Fuori scope
AVVISO .relay/features/cart/tasks/003-schema.md: file tipicamente da cloud assegnati al locale: prisma/schema.prisma

1 errore, 1 avviso
```

**`relay next --explain`.**

```
Prossimo task: cart/004 (fix, priority high, sblocca 2 task)

cart/005  non eseguibile: dipende da cart/004 (todo)
cart/006  non eseguibile: executor cloud
cart/007  eseguibile: chiave (fix no, priority normal, sblocca 0, feature high, id 007)
```
