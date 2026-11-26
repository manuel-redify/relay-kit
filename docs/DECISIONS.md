# Decisioni M1

- Il nucleo usa moduli ESM Node.js e `yaml`; gli schemi esposti da `relay schema` sono definiti in `src/core/schema.mjs`, condivisi dal validatore.
- Le operazioni di modifica del frontmatter sostituiscono solo la riga del campo e mantengono il resto del documento.
