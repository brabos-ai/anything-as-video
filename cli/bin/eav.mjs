#!/usr/bin/env node
import { main } from '../src/main.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  process.stderr.write(`eav: precisa de Node 22.19 ou mais (encontrado ${process.versions.node}).\n`);
  process.exit(1);
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
