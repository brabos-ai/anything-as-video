#!/usr/bin/env node
// Draws the small media files that the example specs point to (a sample reel and a mocked
// screen) with FFmpeg, so the repository holds no video, audio or raster images.
// The files are ignored by git and created again whenever they are missing.
//
//   node scripts/make-fixtures.mjs           # creates what is missing
//   node scripts/make-fixtures.mjs --force   # draws everything again
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPECS = path.join(ROOT, 'examples', 'specs');

/** File name in a spec's assets folder -> FFmpeg arguments that draw it (output path last). */
const RECIPES = {
  // 6 s portrait clip, 180x320 at 12 fps, a plain dark screen with a 440 Hz tone (H.264 + AAC)
  'reel.mp4': (out) => [
    '-f', 'lavfi', '-i', 'color=c=0x223347:s=180x320:r=12:d=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-ac', '1',
    '-shortest', '-movflags', '+faststart', out,
  ],
  // 960x540 sign-in screen drawn with boxes: header, two text lines, a card with two fields and a button
  'screen-mock.png': (out) => [
    '-f', 'lavfi', '-i', 'color=c=0xf3f4f8:s=960x540:d=1',
    '-vf', [
      'drawbox=x=0:y=0:w=960:h=56:color=white:t=fill',
      'drawbox=x=80:y=180:w=360:h=40:color=0x1e2336:t=fill',
      'drawbox=x=80:y=240:w=280:h=40:color=0x1e2336:t=fill',
      'drawbox=x=540:y=110:w=340:h=330:color=white:t=fill',
      'drawbox=x=570:y=200:w=280:h=40:color=0xd9d9e6:t=2',
      'drawbox=x=570:y=270:w=280:h=40:color=0xd9d9e6:t=2',
      'drawbox=x=570:y=350:w=280:h=44:color=0x2e7d4f:t=fill',
    ].join(','),
    '-frames:v', '1', out,
  ],
};

/** Every file the example specs need that a recipe can draw. */
export function fixtureTargets() {
  const targets = [];
  for (const kind of fs.readdirSync(SPECS)) {
    const kindDir = path.join(SPECS, kind);
    if (!fs.statSync(kindDir).isDirectory()) continue;
    for (const name of fs.readdirSync(kindDir)) {
      const specFile = path.join(kindDir, name, 'video.spec.json');
      if (!fs.existsSync(specFile)) continue;
      const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
      for (const a of spec.assets ?? []) {
        const file = path.basename(a.path ?? '');
        if (RECIPES[file] && a.path === `assets/${file}`) targets.push({ file, out: path.join(kindDir, name, a.path) });
      }
    }
  }
  return targets;
}

/** Creates the missing fixtures. Returns the files it drew. Throws when FFmpeg is missing or fails. */
export function makeFixtures({ force = false, quiet = false } = {}) {
  const todo = fixtureTargets().filter((t) => force || !fs.existsSync(t.out));
  if (!todo.length) return [];
  const probe = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (probe.status !== 0) throw new Error('FFmpeg is needed to draw the example media (reel.mp4, screen-mock.png).');
  for (const t of todo) {
    fs.mkdirSync(path.dirname(t.out), { recursive: true });
    const tmp = `${t.out}.tmp${path.extname(t.out)}`;
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...RECIPES[t.file](tmp)], { encoding: 'utf8' });
    if (r.status !== 0) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`FFmpeg could not draw ${path.relative(ROOT, t.out)}:\n${r.stderr}`);
    }
    fs.renameSync(tmp, t.out);
    if (!quiet) console.log(`drew ${path.relative(ROOT, t.out)}`);
  }
  return todo.map((t) => t.out);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const made = makeFixtures({ force: process.argv.includes('--force') });
    if (!made.length) console.log('example media already in place');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
