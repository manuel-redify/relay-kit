#!/usr/bin/env node
import { main } from '../src/cli/router.mjs';
main(process.argv.slice(2)).catch((error) => {
  if (error.code === 'USAGE') process.exitCode = 2;
  else if (error.code === 'ENVIRONMENT') process.exitCode = 5;
  else if (error.code === 'LOCK') process.exitCode = 6;
  else process.exitCode = 1;
  console.error(error.message);
});
