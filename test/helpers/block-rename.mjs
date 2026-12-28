// Preload (node --import) that makes chosen renames fail like a Windows lock, for the install tests.
// AAV_TEST_BLOCK lists the points: cache, runs, root (.aav -> .old), swap (.staging -> .aav) or orphan (runs in a leftover folder).
import fs from 'node:fs';
import path from 'node:path';

const points = (process.env.AAV_TEST_BLOCK ?? '').split(',').filter(Boolean);
let left = Number(process.env.AAV_TEST_BLOCK_TIMES || Infinity);
const inRoot = (p, name) => path.basename(p) === name && path.basename(path.dirname(p)) === '.aav';
const match = {
  cache: (from) => inRoot(from, 'cache'),
  runs: (from) => inRoot(from, 'runs'),
  orphan: (from) => path.basename(from) === 'runs' && path.basename(path.dirname(from)).startsWith('.aav.staging-'),
  root: (from) => path.basename(from) === '.aav',
  swap: (from, to) => path.basename(from).startsWith('.aav.staging-') && path.basename(to) === '.aav',
};
const renameSync = fs.renameSync;
fs.renameSync = (from, to) => {
  if (left > 0 && points.some((p) => match[p](String(from), String(to)))) {
    left--;
    throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM', path: String(from) });
  }
  return renameSync(from, to);
};
