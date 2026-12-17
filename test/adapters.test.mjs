import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, eav, hasEngine, json, sh, tmpDir, walkFiles } from './helpers/run.mjs';
import { keyEvents, looksLikeLog, parseLog, redactLog, summarizeLog } from '../cli/src/adapters/log.mjs';
import { chartColumns, makeTable, parseDelimited, parseMarkdownTables, parseNumber } from '../cli/src/lib/tables.mjs';
import { addSource, htmlToText, quoteInText } from '../cli/src/adapters/topic.mjs';
import { sceneLines, stripAnsi } from '../cli/src/adapters/terminal.mjs';
import { docsStatus } from '../cli/src/lib/docs.mjs';

const ADAPTERS = path.join(ROOT, 'examples', 'adapters');
const LOG = path.join(ADAPTERS, 'checkout.log');
const CSV = path.join(ADAPTERS, 'orders-by-month.csv');
const read = (run, f) => JSON.parse(fs.readFileSync(path.join(run, f), 'utf8'));
const write = (run, f, o) => fs.writeFileSync(path.join(run, f), JSON.stringify(o, null, 2) + '\n');
const errorsOf = (r) => (r.out.match(/error \[[a-z-]+\]/g) ?? []).map((x) => x.slice(7, -1));
// Fake secrets are built at run time, so the repository holds none (the CI scans it with gitleaks).
const fakeKey = ['sk', 'live', 'Q9x2Lm7Vb4Rt8Kp1Zs6Wd3Yh5Nc0Fg'].join('_');

test('log: parses timestamps, levels and continuation lines, and finds the key events', () => {
  const parsed = parseLog(fs.readFileSync(LOG, 'utf8'));
  const s = summarizeLog(parsed);
  assert.equal(s.events, 10);
  assert.deepEqual({ warn: s.counts.warn, error: s.counts.error, fatal: s.counts.fatal }, { warn: 3, error: 2, fatal: 1 });
  assert.equal(s.firstError.line, 7);
  assert.equal(s.firstError.clock, '10:02:19');
  assert.equal(s.spanSeconds, 19.9);
  const err = parsed.events.find((e) => e.line === 7);
  assert.equal(err.endLine, 9, 'the stack trace belongs to the error');
  const key = keyEvents(parsed);
  assert.ok(key.length <= 6);
  assert.ok(key.some((e) => e.line === 7 && e.highlight));
  assert.equal(key[0].line, 1);
  assert.equal(looksLikeLog(fs.readFileSync(LOG, 'utf8')), true);
  assert.equal(looksLikeLog('# Notes\nsome text\nmore text'), false);
});

test('log: masks secrets that plain text redaction misses', () => {
  const text = [
    `2026-12-17T10:00:00Z INFO token=${fakeKey}`,
    '2026-12-17T10:00:01Z INFO Authorization: Bearer abcDEF123456789012345678',
    '2026-12-17T10:00:02Z INFO GET https://api.example.com/v1?access_token=Zx81Lq0mPa77Ty2W&page=2',
    '2026-12-17T10:00:03Z INFO db postgres://svc:pa55w0rd-x9@db:5432/app',
  ].join('\n');
  const { text: out, count } = redactLog(text);
  assert.ok(count >= 4, out);
  for (const s of [fakeKey, 'abcDEF123456789012345678', 'Zx81Lq0mPa77Ty2W', 'pa55w0rd-x9']) assert.ok(!out.includes(s), `left ${s} in: ${out}`);
  assert.match(out, /page=2/);
});

test('log: eav plan detects the log, masks it and drafts a valid timeline', () => {
  const run = tmpDir('eav-log-');
  const src = path.join(run, '..', `${path.basename(run)}-app.log`);
  fs.writeFileSync(src, fs.readFileSync(LOG, 'utf8') + `2026-12-17 10:02:22,000 INFO  [main] key=${fakeKey}\n`);
  process.on('exit', () => fs.rmSync(src, { force: true }));
  const out = path.join(run, 'r');
  const r = eav(['plan', src, '--draft', '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  assert.ok(json(r).redactions >= 3);
  const mats = read(out, 'materials.json');
  assert.equal(mats[0].kind, 'log');
  for (const f of walkFiles(out)) assert.ok(!fs.readFileSync(f, 'utf8').includes(fakeKey), `secret in ${f}`);
  const spec = read(out, 'video.spec.json');
  assert.equal(spec.meta.recipe, 'timeline');
  assert.ok(spec.scenes.some((s) => s.type === 'LogTimelineScene'));
  const v = eav(['spec', 'validate', out]);
  assert.equal(v.code, 0, v.out);
  // A line that is not in the log is caught.
  const tl = spec.scenes.find((s) => s.type === 'LogTimelineScene');
  tl.props.events[0].text = 'checkout-api started without errors';
  write(out, 'video.spec.json', spec);
  const bad = eav(['spec', 'validate', out]);
  assert.equal(bad.code, 1, bad.out);
  assert.ok(errorsOf(bad).includes('log-provenance'), bad.out);
});

test('tables: numbers in en-US and pt-BR styles, CSV quotes and Markdown tables', () => {
  assert.equal(parseNumber('1,234.5'), 1234.5);
  assert.equal(parseNumber('1.234,5'), 1234.5);
  assert.equal(parseNumber('R$ 3,50'), 3.5);
  assert.equal(parseNumber('12%'), 12);
  assert.equal(parseNumber('(42)'), -42);
  assert.equal(parseNumber('-7'), -7);
  assert.equal(parseNumber('n/a'), null);
  assert.equal(parseNumber(''), null);
  const rows = parseDelimited('name,value\n"Doe, Jane","1,200.00"\nBob,3\n');
  assert.deepEqual(rows, [['name', 'value'], ['Doe, Jane', '1,200.00'], ['Bob', '3']]);
  assert.deepEqual(parseDelimited('a;b\n1;2\n'), [['a', 'b'], ['1', '2']]);
  const md = '## Sheet1\n| Region | Revenue |\n| --- | --- |\n| North | 10 |\n| South | 20 |\n\ntext\n';
  const tables = parseMarkdownTables(md);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].name, 'Sheet1');
  assert.deepEqual(chartColumns(tables[0]), { label: 'Region', value: 'Revenue' });
  const t = makeTable('t', [['month', 'orders'], ['2026-01', '10']]);
  assert.deepEqual(t.numericColumns, ['orders']);
});

test('spreadsheet: CSV becomes tables.json and a line chart whose numbers are checked', () => {
  const run = path.join(tmpDir('eav-csv-'), 'r');
  const r = eav(['plan', CSV, '--draft', '--out', run]);
  assert.equal(r.code, 0, r.out);
  const tables = read(run, 'inputs/doc/doc1/tables.json');
  assert.equal(tables.tables[0].rows.length, 6);
  const spec = read(run, 'video.spec.json');
  const chart = spec.scenes.find((s) => s.type === 'ChartScene');
  assert.equal(chart.props.kind, 'line');
  assert.equal(chart.props.items.find((i) => i.highlight).label, '2026-11');
  assert.equal(eav(['spec', 'validate', run]).code, 0);
  chart.props.items[1].value = 1400;
  write(run, 'video.spec.json', spec);
  const bad = eav(['spec', 'validate', run]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /chart-data-source.*"2026-08" shows 1400, the table says 1325/);
});

test('documents: without eav setup --docs the PDF stays as an input with a clear note', { skip: docsStatus().ready && 'MarkItDown is installed here' }, () => {
  const run = path.join(tmpDir('eav-doc-'), 'r');
  const pdf = path.join(tmpDir('eav-pdf-'), 'report.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4\n%%EOF\n');
  const r = eav(['plan', pdf, '--out', run], { env: { EAV_DOCS_DIR: tmpDir('eav-nodocs-') } });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /eav setup --docs/);
  assert.equal(read(run, 'materials.json')[0].kind, 'document');
});

test('documents: MarkItDown turns an Excel sheet into a chart draft', { skip: !docsStatus().ready && 'run eav setup --docs' }, () => {
  const dir = tmpDir('eav-xlsx-');
  const xlsx = path.join(dir, 'regions.xlsx');
  const py = docsStatus().python;
  const mk = sh(py, ['-I', '-c', `from openpyxl import Workbook\nwb=Workbook();ws=wb.active;ws.title='Regions'\nfor r in [('Region','Revenue'),('North',120.5),('South',98),('East',143.25)]: ws.append(r)\nwb.save(${JSON.stringify(xlsx)})`]);
  assert.equal(mk.code, 0, mk.out);
  const run = path.join(dir, 'r');
  const r = eav(['plan', xlsx, '--draft', '--out', run]);
  assert.equal(r.code, 0, r.out);
  const chart = read(run, 'video.spec.json').scenes.find((s) => s.type === 'ChartScene');
  assert.deepEqual(chart.props.items.map((i) => i.value), [120.5, 98, 143.25]);
  assert.equal(eav(['spec', 'validate', run]).code, 0);
});

test('terminal: records the real output, hides the home folder and checks the scene against it', () => {
  const run = path.join(tmpDir('eav-term-'), 'r');
  const cmd = `node -e "console.log('step one'); console.error('warn: ' + require('os').homedir() + '/x'); console.log('token=${fakeKey}')"`;
  const r = eav(['plan', '--terminal', cmd, '--terminal', 'node -e "process.exit(3)"', '--draft', '--out', run]);
  assert.equal(r.code, 0, r.out);
  const session = read(run, 'inputs/terminal/session.json');
  assert.equal(session.commands.length, 2);
  assert.equal(session.commands[1].exitCode, 3);
  const lines = session.commands[0].lines.map((l) => `${l.stream}:${l.text}`);
  assert.ok(lines.includes('out:step one'), lines.join('\n'));
  assert.ok(lines.includes('err:warn: ~/x'), lines.join('\n'));
  assert.ok(!JSON.stringify(session).includes(fakeKey));
  assert.ok(!JSON.stringify(session).includes(os.homedir() + '/'));
  const spec = read(run, 'video.spec.json');
  assert.equal(spec.meta.recipe, 'cli-demo');
  assert.equal(eav(['spec', 'validate', run]).code, 0);
  const scene = spec.scenes.find((s) => s.type === 'TerminalScene');
  scene.props.lines.push({ kind: 'out', text: 'All 42 tests passed' });
  write(run, 'video.spec.json', spec);
  const bad = eav(['spec', 'validate', run]);
  assert.equal(bad.code, 1);
  assert.ok(errorsOf(bad).includes('terminal-provenance'), bad.out);
  assert.equal(stripAnsi('\u001b[32mok\u001b[0m'), 'ok');
  const many = { cmd: 'x', lines: Array.from({ length: 30 }, (_, i) => ({ stream: 'out', text: `line ${i}` })) };
  const shown = sceneLines(many, { max: 8 });
  assert.equal(shown.length, 8);
  assert.equal(shown.find((l) => l.kind === 'skip').text, '⋯ 24');
});

test('terminal: --tape runs the VHS the user installed, never "vhs publish"', { skip: sh('ffmpeg', ['-version']).code !== 0 && 'no ffmpeg' }, () => {
  const dir = tmpDir('eav-vhs-');
  const fake = path.join(dir, 'vhs.mjs');
  const calls = path.join(dir, 'calls.txt');
  // A stand-in for VHS: answers --version, refuses "publish" and writes the Output with ffmpeg.
  fs.writeFileSync(
    fake,
    `#!/usr/bin/env node
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
if (a[0] === '--version') { console.log('vhs version v2.0.1'); process.exit(0); }
if (a[0] === 'publish') process.exit(9);
const tape = fs.readFileSync(a[0], 'utf8');
const out = tape.match(/^Output "(.+)"$/m)[1];
const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=1.5', '-pix_fmt', 'yuv420p', out]);
process.exit(r.status);
`,
  );
  fs.chmodSync(fake, 0o755);
  const run = path.join(dir, 'r');
  const r = eav(['plan', '--tape', path.join(ADAPTERS, 'version.tape'), '--draft', '--out', run], { env: { EAV_VHS: fake } });
  assert.equal(r.code, 0, r.out);
  const spec = read(run, 'video.spec.json');
  const asset = spec.assets[0];
  assert.equal(asset.provenance, 'captured');
  assert.equal(asset.path, 'assets/terminal/version.mp4');
  assert.ok(fs.existsSync(path.join(run, asset.path)));
  assert.ok(spec.scenes.some((s) => s.type === 'MediaClipScene' && s.props.media === asset.id));
  const tape = fs.readFileSync(path.join(run, 'inputs', 'terminal', 'version.tape'), 'utf8');
  assert.match(tape, /^Output "assets\/terminal\/version\.mp4"$/m);
  assert.ok(!fs.readFileSync(calls, 'utf8').includes('publish'));
  const missing = eav(['plan', '--tape', path.join(ADAPTERS, 'version.tape'), '--out', path.join(dir, 'r2')], { env: { EAV_VHS: path.join(dir, 'nope') } });
  assert.equal(missing.code, 1);
  assert.match(missing.out, /eav neither installs nor bundles VHS/);
});

test('topic: sources are recorded with the quote checked, and the video must cite them', async () => {
  assert.equal(quoteInText('“Python utility for converting … to Markdown”', 'MarkItDown is a lightweight Python utility for converting various files to Markdown for use'), true);
  assert.equal(quoteInText('Educação é básica', 'a educacao e basica para todos'), true);
  assert.equal(quoteInText('not on the page', 'some other text'), false);
  assert.equal(htmlToText('<p>A&amp;B <script>x()</script><b>bold</b>&#33;</p>'), 'A&B bold !');

  const run = path.join(tmpDir('eav-topic-'), 'r');
  const r = eav(['plan', '--topic', 'Why render video offline?', '--draft', '--out', run]);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(run, 'inputs', 'topic', 'research.md')));
  const before = eav(['spec', 'validate', run]);
  assert.ok(errorsOf(before).includes('cited-sources'), before.out);

  const page = { ok: true, status: 200, text: 'Rendering offline means the same input gives the same video, with no network at render time.' };
  const fetchText = async () => page;
  await assert.rejects(addSource({ runDir: run, url: 'http://example.com/a', title: 'A', fetchText }), /https/);
  await assert.rejects(addSource({ runDir: run, url: 'https://example.com/a', title: 'A', quote: 'something else entirely', check: true, fetchText }), /not found on the page/);
  const ok = await addSource({ runDir: run, url: 'https://example.com/offline?utm=x#top', title: 'Offline rendering notes', claim: 'Offline renders are reproducible.', quote: 'the same input gives the same video', check: true, accessed: '2026-12-17', fetchText });
  assert.equal(ok.source.verified, true);
  assert.equal(ok.source.url, 'https://example.com/offline?utm=x');
  const spec = read(run, 'video.spec.json');
  const sources = spec.scenes.find((s) => s.type === 'SourcesScene');
  assert.deepEqual(sources.props.items, [{ evidence: 'ev-src-1' }]);
  const ev = spec.evidence.find((e) => e.id === 'ev-src-1');
  assert.deepEqual(ev.ref, { url: 'https://example.com/offline?utm=x', label: 'Offline rendering notes', accessed: '2026-12-17', quote: 'the same input gives the same video' });
  assert.ok(read(run, 'analysis.json').claims.some((c) => c.id === 'src-1' && c.type === 'web'));
  const after = eav(['spec', 'validate', run]);
  assert.ok(!errorsOf(after).includes('cited-sources'), after.out);
  // Same address again updates the entry instead of adding a second one.
  await addSource({ runDir: run, url: 'https://example.com/offline?utm=x', title: 'Offline rendering', fetchText });
  assert.equal(read(run, 'inputs/topic/sources.json').sources.length, 1);
  const list = eav(['source', 'list', run, '--json']);
  assert.equal(list.code, 0, list.out);
  assert.equal(json(list).sources[0].title, 'Offline rendering');
});

test('direction: web evidence used by the scenes needs an https url, the day it was read and a SourcesScene', () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'adapters'));
  assert.equal(eav(['spec', 'validate', run]).code, 0);
  const spec = read(run, 'video.spec.json');
  spec.scenes = spec.scenes.filter((s) => s.type !== 'SourcesScene');
  spec.meta.sources.push({ kind: 'topic', ref: 'inputs/topic/question.md' });
  delete spec.evidence.find((e) => e.id === 'ev-src-1').ref.accessed;
  write(run, 'video.spec.json', spec);
  const bad = eav(['spec', 'validate', run]);
  assert.equal(bad.code, 1);
  assert.ok(errorsOf(bad).includes('web-evidence'), bad.out);
  assert.ok(errorsOf(bad).includes('cited-sources'), bad.out);
});

test('compose: the new scenes become HTML with no network address', { skip: !hasEngine() && 'render dependencies missing' }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'adapters'));
  const r = eav(['compose', run]);
  assert.equal(r.code, 0, r.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  for (const cls of ['eav-log', 'eav-term-win', 'eav-chart', 'eav-srcs']) assert.ok(html.includes(cls), `missing ${cls}`);
  assert.match(html, /connection pool at 100%/);
  assert.match(html, /acesso em|accessed 2026-12-17/);
  const urls = (html.match(/https?:\/\/[^"' )<]+/g) ?? []).filter((u) => !u.startsWith('http://www.w3.org/'));
  assert.deepEqual(urls, []);
});

async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

test('site: reads the sample app, masks the password and drafts a tour with real screenshots', { skip: process.env.EAV_SKIP_E2E === '1' ? 'EAV_SKIP_E2E=1' : !hasEngine() && 'render dependencies missing' }, async () => {
  const port = await freePort();
  const app = spawn(process.execPath, [path.join(ROOT, 'examples', 'demo-app', 'server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 700));
    const run = path.join(tmpDir('eav-site-'), 'r');
    const r = await new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), 'plan', '--site', `http://localhost:${port}/?session=abc123#x`, '--draft', '--out', run], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('close', (code) => resolve({ code, out }));
    });
    assert.equal(r.code, 0, r.out);
    const site = read(run, 'site/site1/site.json');
    assert.equal(site.url, `http://localhost:${port}/`, 'query and fragment are dropped');
    assert.ok(site.headings.some((h) => h.level === 1));
    assert.ok(site.screenshots.length >= 1);
    const spec = read(run, 'video.spec.json');
    assert.equal(spec.meta.recipe, 'site-tour');
    assert.ok(spec.assets.every((a) => a.provenance === 'captured'));
    assert.ok(!JSON.stringify(spec).includes('abc123'));
    assert.equal(eav(['spec', 'validate', run]).code, 0);
  } finally {
    app.kill();
  }
});
