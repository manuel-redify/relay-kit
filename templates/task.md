---
id: "001"
feature: "{{FEATURE_SLUG}}"
title: "Titolo breve del task"
status: todo
executor: local
risk: normal
priority: normal
depends_on: []
covers: [AC-1]
files:
  - src/percorso/file.ts
  - src/percorso/file.test.ts
test_cmd: pnpm exec vitest run src/percorso/file.test.ts
---
## Obiettivo
Una frase che descrive il singolo comportamento da realizzare (max 300 caratteri).

## Contesto
Percorsi dalla radice, alias, firme e tipi strettamente necessari.

## Firma
nomeFunzione(parametro: Tipo): Risultato

## Accettazione
Scrivi il file di test indicato in `files`. Il nome di ogni test inizia con l'id del criterio.
- AC-1 caso principale: dato <input>, atteso <risultato>.

## Fuori scope
File e comportamenti da non toccare.