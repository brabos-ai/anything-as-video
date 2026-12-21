import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav } from './helpers/run.mjs';

test('aav --help lists the commands and --version matches package.json', () => {
  const h = aav(['--help']);
  assert.equal(h.code, 0, h.out);
  for (const c of ['install', 'setup', 'plan', 'spec', 'render', 'qa', 'review', 'diagram']) assert.match(h.out, new RegExp(`\\b${c}\\b`));
  const v = aav(['--version']);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(v.out, new RegExp(pkg.version.replace(/\./g, '\\.')));
});

test('an unknown command exits with an error', () => {
  const r = aav(['does-not-exist']);
  assert.notEqual(r.code, 0);
});

test('no kit text uses an em dash', () => {
  const bad = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|json|mjs)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('\u2014')) bad.push(path.relative(ROOT, p));
    }
  };
  walk(path.join(ROOT, 'kit'));
  walk(path.join(ROOT, 'cli'));
  assert.deepEqual(bad, []);
});
