# AGENTS.md

Regole e convenzioni specifiche di questo progetto. Valgono per tutti i ruoli (planner, developer, reviewer) e non modificano le istruzioni di ruolo di relay.

## Stack
- Framework: <es. Next.js (App Router), React, TypeScript strict>
- Database / ORM: <es. SQLite / Postgres, Prisma / Drizzle>
- Test: <es. Vitest, Playwright>
- Gestore pacchetti: <es. pnpm>

## Comandi
- Typecheck: `<es. pnpm run typecheck>`
- Lint: `<es. pnpm run lint>`
- Test: `<es. pnpm run test>`
- Build: `<es. pnpm run build>`

## Struttura e alias
- `src/app/`: rotte e pagine
- `src/lib/`: logica di dominio e utility pure
- `src/components/`: componenti UI
- Alias: `@/` punta a `src/`

## Convenzioni del codice
- Niente `any` espliciti; valida gli input esterni ai confini del sistema.
- Mantieni la logica di dominio in funzioni piccole e pure, separata dalla UI.
- Nomi file in `kebab-case`, componenti React in `PascalCase`.
- Gestione errori esplicita (niente blocchi `catch` vuoti o errori silenziati).
- Nessun `console.log`, `debugger`, `TODO` o `FIXME` nel codice di produzione.

## Convenzioni apprese
<!-- Sezione aggiornata automaticamente da relay close --approve -->