import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, eav, hasEngine, json } from './helpers/run.mjs';

test('compose do tour gera a composição HyperFrames, assets locais e legendas', { skip: !hasEngine() && 'sem dependências de render' }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour'));
  const r = eav(['compose', run, '--json']);
  assert.equal(r.code, 0, r.out);
  const index = path.join(run, 'composition', 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  assert.match(html, /data-composition-id="main"/);
  assert.match(html, /data-width="1920"/);
  assert.match(html, /data-duration="49"/);
  // uma clip por cena na trilha 1
  assert.equal((html.match(/class="clip eav-scene/g) ?? []).length, 7);
  // nada vem da rede: só caminhos locais (os xmlns de SVG não são carregados)
  const urls = (html.match(/https?:\/\/[^"' )]+/g) ?? []).filter((u) => !u.startsWith('http://www.w3.org/'));
  assert.deepEqual(urls, []);
  assert.match(html, /Content-Security-Policy/);
  assert.ok(fs.existsSync(path.join(run, 'composition', 'assets', 'pipeline.svg')));
  const srt = fs.readFileSync(path.join(run, 'captions.srt'), 'utf8');
  assert.match(srt, /^1\n00:00:00,\d{3} --> /);
});
