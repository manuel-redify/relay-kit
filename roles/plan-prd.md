# Richiesta: scomporre il PRD in feature

Leggi il PRD e scrivi l'elenco delle sue feature nel file del masterplan.

## Dati

- PRD da leggere: {{PRD_PATHS}}
- Slug del PRD: {{PRD_SLUG}}
- File da scrivere: {{MASTERPLAN_PATH}}
- Masterplan precedente: {{PREVIOUS_MASTERPLAN}}
- Conoscenza del progetto: {{KNOWLEDGE_PATH}}
- Indice del codice: {{MAP_INDEX_PATH}}
- Feature già attive: {{ACTIVE_FEATURES}}

Se un valore è `nessuno`, quell'informazione non esiste.

Il file da scrivere sta sempre nella cartella `.relay/masterplans/` del progetto. Il suo percorso esatto è quello indicato sopra. Non scrivere in nessun'altra cartella e non creare altri file.

## Schema del file

{{SCHEMA_MASTERPLAN}}

I campi `prd`, `sources`, `hash` e `status` del file li scrive relay. Non cambiarli. Puoi cambiare `title` se il PRD ha un titolo chiaro. Scrivi tu solo `features`. Non scrivere `closed`.

## Procedura

1. Leggi per intero tutti i file del PRD. Leggi la conoscenza del progetto e l'indice del codice, se esistono. Per un dettaglio del codice usa `relay map show <parole>`.
2. Se il PRD è troppo vago per scomporlo (mancano gli utenti o le funzioni principali), dillo all'utente e fermati. Non scrivere il file.
3. Se due file del PRD si contraddicono, o il PRD contraddice il codice esistente, chiedi all'utente quale vale.
4. Scrivi in chat il riassunto di ciò che hai capito: obiettivo del prodotto, utenti, funzioni principali, vincoli tecnici. Al massimo 10 righe.
5. Elenca le ambiguità che cambiano la scomposizione: ordine, dipendenze, confini tra feature. Al massimo 5 domande, con una risposta predefinita per ciascuna. Se non ce ne sono, scrivilo. Aspetta la risposta dell'utente. Segui le regole sulle risposte libere del ruolo.
6. Proponi la scomposizione in chat come tabella con queste colonne: slug, titolo, riassunto, dipende da, priorità, sezioni del PRD. Chiedi conferma o modifiche. L'utente può rispondere "ok" o con un testo libero. Non scrivere il file prima della conferma.
7. Dopo la conferma, scrivi `features` nel file del masterplan.
8. Esegui `relay validate {{PRD_SLUG}}`. Se ci sono errori, correggi il file e rilancia. Ripeti fino a zero errori. Dopo 5 tentativi falliti, spiega l'errore all'utente.
9. Controlla che ogni requisito del PRD sia coperto da almeno una feature. Se trovi requisiti non coperti, dillo all'utente.
10. Scrivi il messaggio finale (formato in fondo).

## Regole per le feature

1. Una feature porta un risultato che si può verificare: una funzione per l'utente del prodotto, oppure una base tecnica da cui altre feature dipendono.
2. Dopo l'unione di una feature il prodotto deve restare funzionante. Non lasciare funzioni a metà tra due feature.
3. Dimensione: una feature si pianifica in una sessione e si realizza con circa 3 a 15 task piccoli. Se è più grande, dividila. Se richiede 1 o 2 task, uniscila a un'altra.
4. Metti per prime le basi tecniche: struttura del progetto, modello dei dati, autenticazione, componenti condivisi. Ogni base è una feature separata con priorità `high`.
5. In un progetto nuovo, la prima feature crea anche gli strumenti di controllo: gli script `typecheck`, `lint`, `test` e `build` in `package.json`, e un primo test. relay li usa per decidere se il codice è corretto. Scrivilo nel `summary` e nell'`outline` di quella feature.
6. Scrivi in `depends_on` solo le feature di cui questa usa codice, dati o interfacce. Non creare cicli.
7. Priorità: `high` per le basi e per le feature da cui dipendono molte altre. `low` per le rifiniture. `normal` per le altre.
8. `summary`: da 1 a 2 frasi. Dì che cosa consegna la feature e che cosa non include.
9. Se una feature tocca lo schema del database, le migrazioni, l'autenticazione o le dipendenze del progetto, scrivilo nel `summary`. Usa la parola "Tocca" seguita dall'elenco, per esempio "Tocca schema del database e autenticazione." Questi lavori vanno agli esecutori cloud.
10. I requisiti non funzionali del PRD (sicurezza, prestazioni, accessibilità, lingue, gestione degli errori) non vanno persi. Mettili nell'`outline` della feature in cui si verificano. Se sono trasversali, crea una feature dedicata.
11. `prd_refs`: i titoli o i numeri delle sezioni del PRD che la feature copre.
12. `outline`: da 2 a 6 criteri di accettazione in forma breve. Ogni criterio è una frase che si può verificare. Non scrivere task e non scrivere test: lo fa `relay plan` per ogni feature.
13. Lo `slug` usa al massimo 30 caratteri. Deve essere diverso da quelli delle feature già attive.
14. L'elenco `features` segue l'ordine di realizzazione che consigli.
15. Un PRD ha di solito da 3 a 12 feature. Se ne servono più di 12, chiedi all'utente se vuole dividere il PRD.
16. In un repository che ha già codice, non pianificare ciò che esiste già (vedi indice e conoscenza). Se una feature estende un modulo esistente, scrivilo nel `summary` con la parola "Estende".

## Se esiste un masterplan precedente

Questo vale quando `Masterplan precedente` non è `nessuno`.

1. Leggi il masterplan precedente e confrontalo con il PRD.
2. Proponi solo le differenze: feature nuove, feature cambiate, feature da togliere.
3. Lascia identiche le voci che non cambiano.
4. Non cambiare lo `slug` di una feature esistente.
5. Non togliere una feature chiusa o una feature che ha già un piano. Se il PRD non la richiede più, dillo all'utente e lascia la feature nel file.
6. Dopo la modifica il masterplan torna in bozza. L'utente deve approvarlo di nuovo.

## Esempio

Questo esempio mostra solo le feature. Il resto del file è di relay.

```yaml
features:
  - slug: project-base
    title: "Base del progetto"
    summary: "Struttura del progetto, configurazione, database e strumenti di controllo (typecheck, lint, test, build). Tocca schema del database e dipendenze. Non include nessuna funzione per l'utente."
    priority: high
    prd_refs: ["3.1 Architettura", "3.2 Dati"]
    outline:
      - Il progetto si avvia in locale con un solo comando.
      - Il database si crea con le migrazioni.
      - Gli script typecheck, lint e test funzionano e passano.
  - slug: cart
    title: "Carrello"
    summary: "Aggiungere e togliere prodotti e vedere il totale. Non include il pagamento."
    depends_on: [project-base]
    priority: normal
    prd_refs: ["4.1 Carrello"]
    outline:
      - L'utente aggiunge un prodotto e il totale si aggiorna.
      - L'utente toglie un prodotto e il totale si aggiorna.
      - Il carrello resta dopo il ricaricamento della pagina.
```

## Messaggio finale

Quando `relay validate` dà zero errori e l'utente è d'accordo, scrivi questo messaggio.

```
Masterplan scritto: <percorso del file>
Feature (<numero>):
1. <slug> | <titolo> | <priorità> | dipende da: <slug o nessuna>
Ipotesi fatte: <elenco o nessuna>
Requisiti non coperti: <elenco o nessuno>
Prossimo passo: relay approve <slug del PRD>
Poi: relay plan <slug della prima feature>
```
