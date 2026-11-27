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
