# Richiesta: pianificare una feature

Scrivi il piano di una feature e i suoi task. Un modello locale piccolo esegue i task. Ogni task deve essere piccolo, preciso e verificabile con un test.

## Dati

* Feature: {{FEATURE_SLUG}}
* Cartella della feature: {{FEATURE_DIR}}
* Voce del masterplan: {{MASTERPLAN_ENTRY}}
* Brief dell'utente: {{BRIEF}}
* Conoscenza del progetto: {{KNOWLEDGE_PATH}}
* Indice del codice: {{MAP_INDEX_PATH}}
* Ricerca nel codice: {{MAP_SHOW_COMMAND}}

Se un valore è `nessuno` o `nessuna`, quell'informazione non esiste.

relay ha già creato in `{{FEATURE_DIR}}` il file `PLAN.md` e la cartella `tasks/`. Scrivi solo in quella cartella.

## Limiti e comandi del progetto

Limiti:

{{LIMITS}}

File che vanno agli esecutori cloud:

{{CLOUD_ONLY_PATTERNS}}

Comandi di controllo del progetto (gate):

{{GATES}}

## Schema del piano

{{SCHEMA_PLAN}}

## Schema dei task

{{SCHEMA_TASK}}

In `PLAN.md` non cambiare `feature`, `prd` e `status`. Nei task scrivi solo i campi degli esempi. Ometti tutti gli altri: relay usa i valori predefiniti e scrive i propri campi. Nei task nuovi scrivi `status: todo`.

## Procedura

1. Leggi la voce del masterplan, oppure il brief. Leggi la conoscenza del progetto e l'indice del codice, se esistono.
2. Se il brief o la voce del masterplan è troppo vago per definire criteri verificabili, dillo all'utente e fermati. Non scrivere file.
3. Cerca il codice che la feature tocca con la ricerca nel codice (`{{MAP_SHOW_COMMAND}}`). Leggi per intero solo i file che un task modifica, oppure da cui devi copiare firme e tipi.
4. Controlla se in `{{FEATURE_DIR}}` esistono già un piano compilato o file in `tasks/` (caso `--replan`). Se esistono, segui la sezione `Se esiste un piano precedente`.
5. Scrivi in chat il riassunto della feature: che cosa consegna, che cosa esiste già nel codice, che cosa manca. Al massimo 8 righe.
6. Elenca le ambiguità che cambiano i criteri o i task. Al massimo 5 domande, con una risposta predefinita per ciascuna. Se non ce ne sono, scrivilo. Aspetta la risposta. Segui le regole sulle risposte libere del ruolo.
7. Se il progetto non ha uno strumento di test e il PRD non lo indica, chiedi quale usare. Proponi Vitest per un progetto TypeScript.
8. Proponi il piano in chat con tre tabelle. La prima elenca i criteri: id, testo, `auto` o `manual`. La seconda elenca i task: id, titolo, esecutore, rischio, dipende da, file, criteri coperti. La terza elenca le ondate di esecuzione. Chiedi conferma o modifiche. L'utente può rispondere "ok" o con un testo libero. Non scrivere file prima della conferma.
9. Dopo la conferma, scrivi `PLAN.md` e un file per ogni task in `tasks/`.
10. Esegui `relay status`: rigenera la sezione `## Task` di `PLAN.md`. Poi esegui `relay validate {{FEATURE_SLUG}}`. Se ci sono errori, correggi i file e rilancia. Un errore su `## Task` si risolve solo con `relay status`, non scrivendo la sezione. Ripeti fino a zero errori. Dopo 5 tentativi falliti, spiega l'errore all'utente.
11. Esegui i controlli dell'ultima sezione.
12. Scrivi il messaggio finale (formato in fondo).

## Regole per il piano

1. Parti dai criteri `outline` della voce del masterplan, se esistono. Raffinali. Se esiste un brief, ricava i criteri dal brief.
2. Gli id dei criteri sono `AC-1`, `AC-2` e così via, senza salti.
3. Ogni criterio è una frase che si può verificare. Usa `verify: auto` se un test automatico lo può controllare. Usa `verify: manual` solo per aspetto grafico, testi e usabilità.
4. Ogni flusso principale dell'utente ha almeno un criterio `auto` che lo percorre dall'inizio alla fine. Se il progetto non ha uno strumento per i test end-to-end, rendi quel criterio `manual` e dillo all'utente.
5. Il corpo di `PLAN.md` ha la sezione `## Obiettivo` con 2 a 4 frasi. Puoi aggiungere `## Decisioni` con una riga per ogni scelta presa con l'utente, e `## Fuori scope`. Non scrivere né modificare la sezione `## Task`: la tabella dei task la genera relay dai frontmatter di `tasks/`.

## Regole per i task

1. I task sono numerati `001`, `002` e così via. Il nome del file è `NNN-nome-breve.md`, con lettere minuscole ASCII e trattini.
2. Un task ha un solo comportamento. Il diff atteso è di al massimo 150 righe.
3. `files` elenca tutti i file che l'esecutore crea o modifica, compreso il file di test, con percorsi dalla radice del repository. Un task locale ha al massimo il numero di file di `maxFilesLocalTask`.
4. `executor` è `local`, salvo questi casi in cui è `cloud`:
   * un file del task corrisponde a un pattern dei file cloud;
   * il task richiede più file del limite locale;
   * il task installa dipendenze o cambia la configurazione di build;
   * il task richiede una scelta di progettazione;
   * non riesci a descrivere il test con precisione.
5. `risk: high` se il task crea o cambia un'interfaccia usata da almeno 2 altri task: un tipo, una funzione esportata, lo schema dei dati. Un task `risk: high` blocca i suoi dipendenti fino all'approvazione della review cloud: mettilo sempre nella prima ondata.
6. `depends_on` elenca solo dipendenze reali di codice. Se un task usa codice o tipi creati da un altro task della feature, dichiaralo in `depends_on`: il task successivo non può iniziare finché la dipendenza non è pronta. Metti per prime le ondate di fondazione (tipi, interfacce, schema, configurazione), di solito cloud, poi i task locali che le usano. Evita catene di più di 4 task: il ciclo locale si ferma quando aspetta il cloud.
7. `covers` elenca i criteri che il task aiuta a verificare. Ogni criterio `auto` deve essere in `covers` di almeno un task e comparire in almeno un caso di test nella sezione `Accettazione`.
8. `test_cmd` esegue solo il file di test del task (o il comando di verifica per i task cloud). Costruiscilo dai comandi di controllo del progetto. Per esempio: `pnpm exec vitest run <file di test>`.
   * Non usare `;`, `|`, `>`, `<`, accenti gravi, `$(` e le parole `rm`, `del`, `curl`, `wget`, `powershell`.
   * Il primo comando deve essere un gestore di pacchetti o uno strumento di test noto, per esempio `pnpm`, `npm`, `npx`, `node`, `vitest`, `jest`.
9. Ogni task locale ha un test. Se un task non ha un test naturale, aggiungi un test oppure assegnalo al cloud.
10. Se il progetto non ha uno strumento di test, il primo task della prima feature lo installa. È un task cloud.
11. Tu non scrivi il codice dei test né il codice dell'implementazione. Scrivi i casi di test nella sezione `Accettazione`. L'esecutore scrive il codice del test, lo esegue, vede che fallisce, poi scrive l'implementazione.
12. Ogni caso di test ha la forma "Dato <input>, atteso <risultato>". Il nome di ogni test inizia con l'id del criterio che copre, per esempio `AC-1`. Scrivilo nel task.
13. Tutti i task (locali e cloud) usano la stessa struttura di sezioni:
    * `Obiettivo`: una frase, al massimo 300 caratteri.
    * `Contesto`: ciò che l'esecutore deve sapere. Copia dal codice reale solo i percorsi dalla radice, gli alias usati dal progetto, le firme e i tipi strettamente necessari (non incollare file interi). Se il task dipende da un altro task della feature, incolla le firme e i tipi esatti che quel task avrà creato.
    * `Firma`: la firma della funzione, del componente o della classe da creare, se esiste.
    * `Accettazione`: i casi di test e le condizioni che devono essere vere.
    * `Fuori scope`: i file e i comportamenti che l'esecutore non deve toccare.
    Non scrivere la sezione `## Scoperte`: la aggiunge l'esecutore.
14. Il corpo di un task ha di solito da 300 a 800 token. Non supera `maxTaskTokens`.
15. Il task non contiene codice di implementazione. Puoi scrivere firme, tipi e brevi esempi d'uso.

## Se esiste un piano precedente

Questo vale quando in `{{FEATURE_DIR}}` esistono già un `PLAN.md` compilato o dei task in `tasks/`.

1. Leggi `PLAN.md` e i task esistenti e confrontali con la richiesta attuale.
2. Proponi in chat solo le differenze: criteri o task aggiunti, cambiati, rimossi.
3. Lascia identici i task che non cambiano e non cambiare l'`id` di un task esistente.
4. Non modificare e non eliminare task con stato `merged` o `approved`. Se un cambiamento impatta un task già unito, crea un nuovo task oppure segnalalo all'utente.

## Esempio

`PLAN.md` della feature `cart` (il campo `status` lo ha scritto relay).

```markdown
---
feature: cart
prd: prd-v1
title: "Carrello"
status: draft
priority: normal
acceptance:
  - id: AC-1
    text: "L'utente aggiunge un prodotto e il totale si aggiorna."
    verify: auto
  - id: AC-2
    text: "L'utente toglie un prodotto e il totale si aggiorna."
    verify: auto
  - id: AC-3
    text: "Il carrello è leggibile su telefono."
    verify: manual
---
## Obiettivo
Permettere di aggiungere e togliere prodotti e di vedere il totale. Il carrello resta dopo il ricaricamento della pagina.

## Decisioni
- Il totale usa euro con 2 decimali.

## Task

<!-- relay:tasks:begin -->
| Id | Titolo | Esecutore | Rischio | Dipende da | File | Criteri |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | Funzione che calcola il totale del carrello | local | normal |  | src/lib/cart-total.ts, src/lib/cart-total.test.ts | AC-1, AC-2 |
| 002 | Aggiungere la tabella delle righe del carrello al database | cloud | high |  | prisma/schema.prisma, prisma/migrations | AC-1 |
<!-- relay:tasks:end -->
```

Un task locale, `tasks/001-cart-total.md`.

```markdown
---
id: "001"
feature: cart
title: "Funzione che calcola il totale del carrello"
status: todo
executor: local
depends_on: []
covers: [AC-1, AC-2]
files:
  - src/lib/cart-total.ts
  - src/lib/cart-total.test.ts
test_cmd: pnpm exec vitest run src/lib/cart-total.test.ts
---
## Obiettivo
Creare la funzione `cartTotal` che somma prezzo per quantità delle righe del carrello.

## Contesto
Il progetto usa TypeScript e Vitest. Il tipo `CartLine` esiste in `src/lib/types.ts`:

    export interface CartLine { sku: string; price: number; qty: number }

Il prezzo è in euro. Il totale va arrotondato a 2 decimali.

## Firma
cartTotal(lines: CartLine[]): number

## Accettazione
Scrivi il file `src/lib/cart-total.test.ts`. Il nome di ogni test inizia con l'id del criterio.
- AC-1 totale di una riga: dato una riga con prezzo 10 e quantità 2, atteso 20.
- AC-1 arrotondamento: dato una riga con prezzo 0.1 e quantità 3, atteso 0.3.
- AC-2 carrello vuoto: dato una lista vuota, atteso 0.
- AC-2 totale dopo la rimozione: dato la lista senza la riga rimossa, atteso il totale delle righe rimaste.

## Fuori scope
Non toccare `src/lib/types.ts`. Non creare componenti grafici.
```

Un task cloud, `tasks/002-cart-schema.md`.

```markdown
---
id: "002"
feature: cart
title: "Aggiungere la tabella delle righe del carrello al database"
status: todo
executor: cloud
risk: high
depends_on: []
covers: [AC-1]
files:
  - prisma/schema.prisma
  - prisma/migrations
test_cmd: pnpm exec prisma validate
---
## Obiettivo
Aggiungere il modello `CartItem` allo schema Prisma e generare la migrazione per salvare le righe del carrello.

## Contesto
Il progetto usa Prisma con SQLite. Lo schema attuale è in `prisma/schema.prisma` e contiene già il modello `Product` con chiave primaria `sku: String @id`.

## Accettazione
- AC-1 schema valido: dato lo schema aggiornato, atteso che `pnpm exec prisma validate` termini con codice 0.
- AC-1 migrazione applicabile: dato un database vuoto, atteso che la migrazione crei la tabella `CartItem` con `id`, `sku`, `qty` e relazione verso `Product`.

## Fuori scope
Non modificare i modelli esistenti oltre alla relazione inversa su `Product`. Non scrivere query o endpoint API.
```

## Controlli prima di dire che hai finito

Controlla ogni punto. Correggi ciò che non va e rilancia `validate`.

1. Ogni criterio `auto` è in `covers` di almeno un task e compare in almeno un caso di test nella sezione `Accettazione`.
2. Ogni task locale ha al massimo `maxFilesLocalTask` file, ha `test_cmd` e ha il suo file di test in `files`.
3. Nessun task locale tocca un file dei pattern cloud.
4. Nessun ciclo nelle dipendenze. Nessuna catena di più di 4 task.
5. Ogni task (locale e cloud) ha le sezioni `Obiettivo`, `Contesto`, `Accettazione` e `Fuori scope`, e non contiene `Scoperte`.
6. Ogni caso di test indica l'id di un criterio.
7. Nessun task contiene codice di implementazione.
8. Non hai scritto né modificato la sezione `## Task` di `PLAN.md`.
9. `relay validate {{FEATURE_SLUG}}` dà zero errori.

## Messaggio finale

Quando `validate` dà zero errori e l'utente è d'accordo, scrivi questo messaggio.

```
Piano scritto in: <cartella della feature>
Criteri (<numero>): <numero> auto, <numero> manual
Task (<numero>): <numero> locali, <numero> cloud
Ondate: 1) <id dei task> 2) <id dei task>
Ipotesi fatte: <elenco o nessuna>
Da verificare a mano alla chiusura: <criteri manuali o nessuno>
Prossimo passo: relay approve <slug della feature>
Poi: relay run
```