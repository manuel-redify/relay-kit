#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../src/cli/router.mjs';
import { findRoot } from '../src/core/paths.mjs';

main(process.argv.slice(2)).catch((error) => {
  if (error.code === 'USAGE') process.exitCode = 2;
  else if (error.code === 'ENVIRONMENT') process.exitCode = 5;
  else if (error.code === 'LOCK') process.exitCode = 6;
  else {
    process.exitCode = 1;
    // REQ-ERR-001 (classe Interno): il messaggio resta breve, lo stack finisce nel log.
    try {
      const root = findRoot(process.cwd());
      const dir = path.join(root, '.relay');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'relay-error.log'), `${new Date().toISOString()} | ${error.message}\n${error.stack}\n`);
    } catch {}
  }
  console.error(error.message);
});
