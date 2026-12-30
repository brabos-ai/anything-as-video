/**
 * Stands in for the HyperFrames CLI in tests, with no Chrome: `render <compDir> -o <out> ... --fps <n>`
 * draws a test pattern of the composition's size and length with FFmpeg. Like HyperFrames on Linux, it
 * keeps a work-* folder next to the output while it runs.
 *
 * AAV_TEST_GATE=<prefix> holds the render in the middle: writes <prefix>.ready (its pid) and waits for <prefix>.go.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [command, compDir, ...rest] = process.argv.slice(2);
if (command !== 'render') process.exit(1); // "browser path": there is no browser
const value = (flag) => rest[rest.indexOf(flag) + 1];
const out = value('-o');
const fps = Number(value('--fps'));
const html = fs.readFileSync(path.join(compDir, 'index.html'), 'utf8');
const attr = (name) => Number(html.match(new RegExp(`data-${name}="([\\d.]+)"`))[1]);

const work = fs.mkdtempSync(path.join(path.dirname(out), 'work-fake-'));
fs.writeFileSync(out, 'half a video');
const gate = process.env.AAV_TEST_GATE;
if (gate) {
  fs.writeFileSync(`${gate}.tmp`, String(process.pid));
  fs.renameSync(`${gate}.tmp`, `${gate}.ready`);
  for (const end = Date.now() + 120000; !fs.existsSync(`${gate}.go`); ) {
    if (Date.now() > end) process.exit(1);
    await new Promise((r) => setTimeout(r, 20));
  }
}
// what a real render still needs at the end: its composition and its own temporary folder
fs.accessSync(path.join(compDir, 'index.html'));
fs.accessSync(work);
// a tint from the composition, so that a change of content changes the picture. Tagged bt709 like a real
// render: with untagged input the join converts the colors and the frames no longer match
const hue = createHash('sha256').update(html).digest().readUInt16BE(0) % 360;
const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${attr('width')}x${attr('height')}:r=${fps},hue=h=${hue},format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv`,
  '-frames:v', String(Math.round(attr('duration') * fps)), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', out], { stdio: 'inherit' });
fs.rmSync(work, { recursive: true, force: true });
process.exit(r.status ?? 1);
