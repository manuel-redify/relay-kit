# relay

relay è un pacchetto Node.js a riga di comando che guida un ciclo di sviluppo assistito: il planner scrive il piano, l'utente lo approva, i task vengono eseguiti in locale con Pi, verificati in cloud con OpenCode e chiusi con un report di accettazione. Tutti i dati del progetto vivono in `.relay/`, tracciati solo da `AGENTS.md` e `docs/knowledge.md`.

## Requisiti

- Node.js 20 o superiore (testato con Node.js 24)
- git 2.30 o superiore nel `PATH`
- un repository git con almeno un commit
- Windows 11 è la piattaforma target; la suite di test gira anche su Linux

Per il ciclo completo servono inoltre Pi, OpenCode e un server locale llama (vedi le assunzioni del PRD, `prd/prd-relay.md` sezione 3.4).

## Installazione

### In un progetto

Dal repository del progetto, installa relay come dipendenza di sviluppo:

```bash
npm install -D https://github.com/manuel-redify/relay-kit   # es. github:manuel-redify/relay-kit
npx relay init                    # crea .relay/, config.json, .gitignore
```

L'installazione aggiunge `"relay"` a `package.json` e `package-lock.json` del progetto e porta con sé le sole dipendenze runtime di relay (`yaml` e `typescript`): tutto il resto usa i moduli integrati di Node.js.

Il comando `relay` non viene messo sul `PATH`: usalo con `npx relay <comando>` (come sopra) oppure aggiungi uno script in `package.json`, per esempio `"relay": "relay"`, e invocalo con `npm run relay -- <comando>`.

### Aggiornamento in un progetto

Quando esce una versione più recente di relay, dal repository del progetto rilancia l'installazione con lo stesso URL: npm risolve di nuovo l'HEAD del repository e aggiorna `package.json` e `package-lock.json`.

```bash
npm install -D https://github.com/manuel-redify/relay-kit   # es. github:manuel-redify/relay-kit
npx relay init                    # allinea config e template alla nuova versione
```

`npm update relay` **non** funziona per le dipendenze da URL git (lascia il commit già installato): usa sempre il `npm install -D <url>` sopra. Per fermarti a un commit o a un tag preciso, aggiungi `#<ref>` in coda all'URL.

Il secondo passo è consigliato e sicuro: `relay init` non ricrea nulla da zero: fa un merge profondo tra i predefiniti della nuova versione e `.relay/config.json` esistente, quindi:

- i valori che hai già impostato in `config.json` **non cambiano**;
- le chiavi introdotte dalla nuova versione vengono aggiunte con il loro valore predefinito;
- i file già presenti in `.relay/templates/` non vengono sovrascritti, nemmeno se li hai modificati;
- `.gitignore` riceve la riga `.relay/` solo se manca, `AGENTS.md` non viene creato né toccato.

Se una versione nuova contiene un file aggiornato in `templates/`, la copia in `.relay/templates/` resta quella vecchia: per allinearti, elimina quel file (o quella cartella) e rilancia `npx relay init`, che lo ricopierà dal pacchetto.

### Sviluppo di relay stesso

Dal repository di relay:

```bash
npm install        # installa le sole dipendenze: yaml e typescript
npm link           # collega il comando `relay` sul PATH (oppure usa `node bin/relay.mjs`)
```

Verifica:

```bash
relay --help
```

Con `npm link` (o un'installazione globale `npm install -g <url>`) il comando `relay` è disponibile direttamente, senza `npx`.

## Comandi

Sintassi generale: `relay <comando> [argomenti] [opzioni]`.

| Comando | Cosa fa |
|---|---|
| `relay init` | Crea la struttura `.relay/`, scrive `config.json` con i gate rilevati e aggiorna `.gitignore` |
| `relay validate [feature\|prd]` | Controlla configurazione, masterplan, piani e task; codice 1 se ci sono errori |
| `relay status` | Riepilogo di PRD, feature, code, validazioni e azioni richieste; riscrive gli indici |
| `relay approve <slug>` | Approva un masterplan (`relay approve <prd>`) o il piano di una feature |
| `relay next` | Stampa il prossimo task eseguibile; `--explain` motiva ogni task |
| `relay schema <tipo>` | Descrizione dello schema (`config`, `masterplan`, `plan`, `task`) |
| `relay resume <feature>/<id>` | Ripristina un task che richiede intervento umano (`--force` per qualsiasi task); ruota i log dei tentativi in `.old`; stampa motivo del blocco, campi ripristinati e prossimo passo |
| `relay map` | Costruisce la mappa del codice; `map show <parola>` e `map impact <file>` la interrogano |
| `relay plan-prd <file>...` | Trasforma i PRD in masterplan (`masterplans/<prd>.yaml`) e scrive il prompt del planner |
| `relay plan <slug>` | Pianifica una feature (o ripianifica con `--replan`) |
| `relay run` | Ciclo locale: sceglie i task eseguibili, li esegue con Pi, fa merge e gate; ruota i log dei tentativi precedenti in `.old` |
| `relay review` | Passaggio cloud: lavoro con OpenCode e review dei diff (`--only cloud\|review`); ruota i log dei tentativi precedenti in `.old`; alla fine elenca i task con "Intervento richiesto" (motivo e file da consultare) |
| `relay close <slug>` | Chiusura della feature: gate finali, review finale, report DOD, `--approve`, `--finish` |
| `relay close-prd <slug>` | Chiude un PRD quando tutte le sue feature sono chiuse |
| `relay stats` | Metriche degli eventi in `.relay/stats/runs.jsonl`, baseline e allarmi |

Opzioni comuni (tutti i comandi): `--root <cartella>`, `--json`, `--no-color`, `--verbose`, `--help`.

Con `--verbose` relay scrive ogni comando esterno che lancia, con durata e codice di uscita. Con `--json` lo stdout contiene solo JSON: i messaggi di avanzamento vanno sul canale degli errori.

### Modalità interactive (`--mode interactive`)

Con `--mode interactive` relay mostra in tempo reale ciò che sta succedendo. I comandi ammessi sono `plan-prd`, `plan`, `run` e `review`.

**Piano (`plan-prd`, `plan`):** di default generano il prompt del planner e lo salvano in `.relay/prompts/<comando>-<slug>.md`, poi ti dicono come usarlo a mano (modalità `print`, predefinita). Con `--mode interactive` relay scrive lo stesso prompt e poi **avvia subito il planner**, così la sessione parte da solo:

```bash
relay plan-prd prd.md --mode interactive
relay plan <slug> --mode interactive
relay plan <slug> --brief "descrizione" --mode interactive
```

- **Prerequisito:** `cloud.plannerCommand` in `.relay/config.json` (default `null`). Senza, relay avvisa (`cloud.plannerCommand non è configurato: uso la modalità print.`) e continua in modalità `print`.
- **Segnaposto:** il comando può usare `{model}` (sostituito da `cloud.models.planner`), `{promptFile}` (file del prompt scritto) e `{cwd}` (cartella del progetto). Esempio: `opencode run --model {model} {promptFile}`.
- **Alla fine:** il processo del planner è ereditato in `stdio` e il suo codice di uscita viene riferito (`La sessione del planner è terminata con il codice N.`). Poi relay valida subito il risultato: se ci sono errori esce con codice 1, altrimenti stampa il comando di `relay approve` da eseguire.

In `--json` il risultato include `mode` e `session: true` quando la sessione è partita, più `exitCode` del planner.

**Esecuzione (`run`, `review`):** l'output dei programmi esterni (Pi, OpenCode, i gate) viene mostrato sul terminale man mano che arriva, mentre la cattura interna resta invariata: verdetto, quota, token e log vengono interpretati come in modalità `print`. Inoltre relay annuncia gli step:

- `attemptHeader` — `[relay] <ref> — tentativo N (locale|cloud)` all'inizio di ogni tentativo;
- `gateHeader` — `[relay] gate <nome>` prima di ogni gate;
- `reviewHeader` — `[relay] review di <ref>` all'inizio di ogni lotto di review.

```bash
relay run --mode interactive
relay review --mode interactive
```

- **Limiti:** solo per `run` e `review`; un valore diverso da `interactive` termina con codice 2 (`Valore non valido per --mode: ...`). Non si combina con `--json` (con `--json` il flag resta spento e l'output è solo JSON).
- **Pi:** gli eventi JSONL vengono resi leggibili (testo dell'assistente, tool, token); il file grezzo resta in `logs/<id>/attempt-N.pi.jsonl`.

In `--json` il risultato di `review` include anche `interventions`, l'elenco dei task con `needs_human` (motivo, `LOG.md` e file dei gate da consultare).

### Codici di uscita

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

## Esempio completo

Da un repository nuovo fino alla chiusura di una feature. Gli esempi usano `relay` sul `PATH` (installazione globale o `npm link`): con l'installazione locale nel progetto sostituisci `relay` con `npx relay`.

```bash
# 1. Progetto git con almeno un commit
git init -b main
echo "# mio progetto" > README.md
git add . && git commit -m init

# 2. Inizializzazione: crea .relay/, config.json, .gitignore
relay init

# 3. Piano dei PRD: genera .relay/masterplans/<prd>.yaml e il prompt del planner
relay plan-prd prd.md

# 4. Pianificazione della feature: apri una sessione di OpenCode nel progetto
#    e chiedi di leggere il file del prompt stampato (oppure usa --mode interactive,
#    che avvia il planner subito: vedi "Modalità interactive" sopra);
#    poi controlla e approva
relay validate
relay approve <prd>          # approva il masterplan
relay plan <slug>            # scrive .relay/features/<slug>/PLAN.md e i task
relay status                 # rigenera indici e la tabella dei task di PLAN.md
relay validate
relay approve <slug>         # approva il piano: i task diventano eseguibili

# 5. Ciclo locale: prossimo task, esecuzione con Pi, gate e merge
relay next
relay next --explain         # perché un task non è eseguibile
relay run --max-tasks 2

# 6. Passaggio cloud: lavoro di OpenCode sui task cloud e review dei diff
relay review

# 7. Statistiche del ciclo
relay stats

# 8. Chiusura: gate finali, review finale, report, merge dell'utente, --finish
relay close <slug> --dry-run # descrive le azioni senza cambiarle
relay close <slug>           # genera DOD-REPORT.md e passa a closing
relay close <slug> --approve # dopo aver letto il report: learnings e merge summary
git merge <branch-feature>   # il merge sul ramo principale lo fai tu
relay close <slug> --finish  # verifica il merge, pulisce worktree e ramo, chiude la feature

# 9. Chiusura del PRD quando tutte le sue feature sono chiuse
relay close-prd <prd>
```

I file prodotti lungo il percorso:

```
.relay/
  MASTERPLAN.md                indice dei PRD attivi
  ATTENZIONE.md                azioni richieste e ultime notifiche
  masterplans/<prd>.yaml       sorgente scritta da plan-prd
  masterplans/<prd>.md         generato
  codemap/                     index.md, modules/, graph.json
  templates/                   copia dei template del pacchetto (init non sovrascrive)
  features/<slug>/PLAN.md      piano: obiettivo e tabella dei task (generata da relay)
  features/<slug>/tasks/NNN-nome.md
  features/<slug>/LOG.md       storico del task
  stats/runs.jsonl             eventi delle esecuzioni
  locks/                       blocchi dei comandi che cambiano lo stato
```

(`AGENTS.md` e `docs/knowledge.md` stanno fuori da `.relay/`: li crei tu e li tracci in git.)

## Test e tracciabilità

```bash
npm test        # suite node:test: unitari, integrazione con git reale e programmi finti
npm run trace   # elenca i requisiti del PRD senza test; esce con codice 1 se la lista non è vuota
```

Ogni test nomina nel proprio nome almeno un identificatore `REQ-...` del PRD: `npm run trace` è quindi la verifica della copertura. All'accettazione la lista dei requisiti senza test deve essere vuota, salvo quelli marcati come verifica manuale.

## Configurazione

`relay init` scrive `.relay/config.json` con tutti i valori predefiniti (appendice B.1 del PRD). I valori si uniscono in questo ordine: predefiniti, file utente `~/.relay/config.json`, file del progetto. I campi principali: `gates` (comandi e tempi di typecheck/lint/test/build), `local` (Pi e server llama), `cloud` (OpenCode e modelli), `backlogCap`, `notify` (`console`, `file`, `windows`).

I riferimenti di `cloud.models` (`planner`, `developer`, `reviewer`) e di `cloud.providerPool` devono avere il formato `<provider>/<model>` che OpenCode si aspetta, per esempio `opencode/mimo-v2.6-flash-free`: l'elenco dei valori validi è in `opencode models`. Un valore non valido (il nome display del modello, un id senza provider) termina con il codice 5 e il messaggio `Riferimento modello non valido: ...` quando relay deve lanciare OpenCode, o quando `cloud.plannerCommand` usa il segnaposto `{model}`.
