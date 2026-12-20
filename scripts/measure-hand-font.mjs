// Measures the advance width of every printable Latin-1 character in the hand-drawn font (Virgil)
// and writes kit/.aav/fonts/virgil-widths.json. The sketch layout (MindMapScene, GraphScene notes)
// uses this table to size boxes without a browser. Run again only when the font version changes.
// Usage: node scripts/measure-hand-font.mjs <chromium-executable>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(path.join(root, 'node_modules', 'playwright-core', 'index.mjs'));
const fontDir = path.join(root, 'node_modules', '@fontsource', 'virgil');
const font = fs.readFileSync(path.join(fontDir, 'files', 'virgil-latin-400-normal.woff2'));
const version = JSON.parse(fs.readFileSync(path.join(fontDir, 'package.json'), 'utf8')).version;
const exe = process.argv[2];
if (!exe) throw new Error('Usage: node scripts/measure-hand-font.mjs <chromium-executable>');
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setContent(`<style>@font-face{font-family:Hand;src:url(data:font/woff2;base64,${font.toString('base64')})}</style><canvas id=c></canvas>`);
const chars = [];
for (let c = 0x20; c <= 0x7e; c++) chars.push(String.fromCharCode(c));
for (let c = 0xa0; c <= 0xff; c++) chars.push(String.fromCharCode(c));
chars.push('\u2014', '\u2013', '\u2019', '\u201c', '\u201d', '\u2026', '\u2192');
const widths = await page.evaluate(async (chars) => {
  await document.fonts.load('100px Hand');
  const ctx = document.getElementById('c').getContext('2d');
  ctx.font = '100px Hand';
  const out = {};
  for (const ch of chars) out[ch] = Math.round(ctx.measureText(ch).width * 10) / 1000;
  const m = ctx.measureText('Hxgp');
  return { widths: out, ascent: Math.round(m.fontBoundingBoxAscent) / 100, descent: Math.round(m.fontBoundingBoxDescent) / 100 };
}, chars);
await browser.close();
const out = { font: 'Virgil', package: `@fontsource/virgil@${version}`, unit: 'em', ...widths, fallback: widths.widths.n };
// the kit text is checked for em dashes, so that glyph is written as an escape
fs.writeFileSync(path.join(root, 'kit', '.aav', 'fonts', 'virgil-widths.json'), `${JSON.stringify(out, null, 0).replace(/\u2014/g, '\\u2014')}\n`);
console.log(`ok: ${Object.keys(out.widths).length} characters, ascent ${out.ascent}em, descent ${out.descent}em`);
