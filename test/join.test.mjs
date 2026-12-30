import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, sh, tmpDir } from './helpers/run.mjs';
import { loadTheme } from '../cli/src/lib/theme.mjs';
import { barHeight, joinSegments, partialName, readSegmentIndex, writeSegmentIndex } from '../cli/src/lib/segments.mjs';

// The join: barred segments cached and concatenated without encoding, and the whole video kept when
// nothing changed. Needs only ffmpeg: the scenes are test patterns.
const skip = sh('ffmpeg', ['-version']).code !== 0 && 'ffmpeg missing';
const KIT = path.join(ROOT, 'kit', '.aav');
const W = 320;
const H = 320;

const ffmpeg = (args, opts) => {
  const r = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], opts);
  assert.equal(r.code, 0, r.out);
  return r;
};

/** A silent scene segment like the ones HyperFrames writes, tagged bt709. */
function segment(dir, name, { frames, fps = 24, width = W, height = H, hue = 0 }) {
  const file = path.join(dir, `${name}.mp4`);
  ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=${fps},hue=h=${hue},format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv`, '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', file]);
  return { id: name, file, frames, rendered: true };
}

const sound = (file, seconds, frequency = 440) => ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=${seconds}`, '-c:a', 'pcm_s16le', file]);

const probe = (file) => JSON.parse(sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration:packet=codec_type,pts_time', '-of', 'json', file]).stdout);
const videoTimes = (info) => info.packets.filter((p) => p.codec_type === 'video').map((p) => Number(p.pts_time));

function minPsnr(a, b) {
  const dir = tmpDir('aav-psnr-');
  ffmpeg(['-i', a, '-i', b, '-lavfi', 'psnr=stats_file=psnr.log', '-f', 'null', '-'], { cwd: dir });
  const values = fs.readFileSync(path.join(dir, 'psnr.log'), 'utf8').trim().split('\n').map((l) => l.match(/psnr_avg:(\S+)/)[1]);
  return Math.min(...values.map((x) => (x === 'inf' ? 100 : Number(x))));
}

/** The join as it was: every frame decoded and encoded in one pass. */
function singlePass({ segments, out, wav, theme, fps }) {
  const dir = tmpDir('aav-ref-');
  const frames = segments.reduce((n, s) => n + s.frames, 0);
  const h = barHeight(W, H);
  const list = path.join(dir, 'list.txt');
  // forward slashes: the concat list reads a backslash as an escape
  fs.writeFileSync(list, segments.map((s) => `file '${s.file.replace(/\\/g, '/')}'\n`).join(''));
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [a, b] = [rgb(theme.colors.accent), rgb(theme.colors.accent2)];
  const row = Buffer.alloc(W * 3);
  for (let x = 0; x < W; x++) for (let j = 0; j < 3; j++) row[x * 3 + j] = Math.round(a[j] + (b[j] - a[j]) * ((x + 0.5) / W));
  const ppm = path.join(dir, 'bar.ppm');
  fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6\n${W} ${h}\n255\n`), ...Array(h).fill(row)]));
  const at = `round(t*${fps})`;
  const graph = `[0:v]setpts=N/(${fps}*TB)[main];`
    + `[1:v]scale=w='min(${W},max(2,trunc(${W}*${at}/${frames}/2)*2))':h=${h}:eval=frame:out_color_matrix=bt709:out_range=tv,format=yuva420p,pad=${W}:${h}:0:0:color=black@0:eval=frame[bar];`
    + `[main][bar]overlay=x=0:y=${H - h}:eval=frame:enable='gt(${at},0)':format=yuv420[v]`;
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-loop', '1', '-framerate', String(fps), '-i', ppm, '-i', wav, '-filter_complex', graph, '-map', '[v]', '-map', '2:a:0', '-c:a', 'aac',
    '-frames:v', String(frames), '-t', (frames / fps).toFixed(6), '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-bf', '0', '-pix_fmt', 'yuv420p', out]);
}

test('the joined video has the frames, times and progress bar of a single pass', { skip, timeout: 300000 }, async () => {
  const theme = loadTheme(KIT);
  for (const fps of [24, 30]) {
    const dir = tmpDir('aav-join-');
    const segments = [37, 25, 61, 24].map((frames, i) => segment(dir, `s${i}`, { frames, fps, hue: i * 80 }));
    const frames = 147;
    const wav = path.join(dir, 'a.wav');
    sound(wav, frames / fps);
    const out = path.join(dir, 'out.mp4');
    // at 24 fps every segment is encoded at once, at 30 one after the other
    await joinSegments({ segments, out, wav, theme, width: W, height: H, fps, concurrency: fps === 24 ? 4 : 1 });
    const info = probe(out);
    const times = videoTimes(info);
    assert.equal(times.length, frames);
    for (const [i, t] of times.entries()) assert.ok(Math.abs(t - i / fps) < 0.0005, `${fps} fps, frame ${i} at ${t}`);
    for (const s of info.streams) assert.ok(Math.abs(Number(s.duration) - frames / fps) < (s.codec_type === 'video' ? 0.001 : 0.05), `${s.codec_type}: ${s.duration}`);
    assert.equal(info.streams.length, 2);
    const ref = path.join(dir, 'ref.mp4');
    singlePass({ segments, out: ref, wav, theme, fps });
    const psnr = minPsnr(out, ref);
    assert.ok(psnr >= 35, `${fps} fps: PSNR ${psnr}`);
    // and the bar itself, which is too thin to weigh in the PSNR of a whole frame
    const strip = (file) => {
      const raw = path.join(dir, 'strip.gray');
      ffmpeg(['-i', file, '-vf', `crop=${W}:${barHeight(W, H)}:0:${H - barHeight(W, H)},format=gray`, '-f', 'rawvideo', raw]);
      return fs.readFileSync(raw);
    };
    const [mine, theirs] = [strip(out), strip(ref)];
    const rowBytes = W * barHeight(W, H);
    assert.equal(mine.length, theirs.length);
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (let k = i * rowBytes; k < (i + 1) * rowBytes; k++) sum += Math.abs(mine[k] - theirs[k]);
      assert.ok(sum / rowBytes < 6, `${fps} fps, frame ${i}: the bar differs by ${sum / rowBytes}`);
    }
    // the codec headers are the same in every barred segment: stream copy needs it
    const headers = fs.readdirSync(dir).filter((f) => f.startsWith('bar-')).map((f) => sh('ffprobe', ['-v', 'error', '-show_data_hash', 'sha256', '-show_entries', 'stream=extradata_hash,time_base', '-of', 'csv=p=0', path.join(dir, f)]).stdout);
    assert.equal(headers.length, segments.length);
    assert.equal(new Set(headers).size, 1, headers.join(''));
  }
});

test('the progress bar grows on every frame, across the scenes', { skip, timeout: 300000 }, async () => {
  const dir = tmpDir('aav-bar-');
  const counts = [37, 25, 61];
  const total = 123;
  // black scenes: whatever is bright in the bottom row is the bar
  const segments = counts.map((frames, i) => {
    const file = path.join(dir, `s${i}.mp4`);
    ffmpeg(['-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=24,format=yuv420p`, '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', file]);
    return { id: `s${i}`, file, frames };
  });
  // the whole video, and a preview of its second scene at its place
  const cases = [[segments, 0, null], [[segments[1]], 37, total]];
  for (const [list, startFrame, totalFrames] of cases) {
    const out = path.join(dir, 'out.mp4');
    await joinSegments({ segments: list, out, theme: loadTheme(KIT), width: W, height: H, fps: 24, startFrame, totalFrames });
    const raw = path.join(dir, 'row.gray');
    ffmpeg(['-i', out, '-vf', `format=gray,crop=${W}:1:0:${H - 1}`, '-f', 'rawvideo', raw]);
    const rows = fs.readFileSync(raw);
    assert.equal(rows.length / W, list.reduce((n, s) => n + s.frames, 0));
    for (let i = 0; i < rows.length / W; i++) {
      const lit = rows.subarray(i * W, (i + 1) * W).filter((v) => v > 100).length;
      const want = (W * (startFrame + i)) / total;
      assert.ok(Math.abs(lit - want) <= 4, `frame ${startFrame + i}: bar of ${lit} px, expected ${Math.round(want)}`);
    }
  }
});

test('the video is kept when nothing changed, and only what changed is encoded', { skip, timeout: 600000 }, async () => {
  const dir = tmpDir('aav-reuse-');
  const theme = loadTheme(KIT);
  const [a, b, c] = ['a', 'b', 'c'].map((n, i) => segment(dir, n, { frames: 24, hue: i * 90 }));
  const wav = path.join(dir, 'a.wav');
  sound(wav, 3);
  const out = path.join(dir, 'video.mp4');
  const base = { segments: [a, b, c], out, wav, theme, width: W, height: H, fps: 24 };
  const stamps = () => Object.fromEntries(fs.readdirSync(dir).filter((f) => f.startsWith('bar-')).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]));
  const first = await joinSegments(base);
  assert.equal(first.reused, false);
  const written = fs.statSync(out).mtimeMs;
  const again = await joinSegments({ ...base, previous: first.record });
  assert.equal(again.reused, true);
  assert.deepEqual(again.record, first.record);
  assert.deepEqual(again.bars, first.bars);
  assert.equal(fs.statSync(out).mtimeMs, written);

  // one scene's content, same duration: only its barred segment is made
  const before = stamps();
  const b2 = segment(dir, 'b2', { frames: 24, hue: 200 });
  const edited = await joinSegments({ ...base, segments: [a, b2, c], previous: first.record });
  assert.equal(edited.reused, false);
  assert.deepEqual([edited.bars[0], edited.bars[2]], [first.bars[0], first.bars[2]]);
  assert.notEqual(edited.bars[1], first.bars[1]);
  for (const f of [first.bars[0], first.bars[2]]) assert.equal(stamps()[f], before[f], 'an unchanged segment was encoded again');
  const cold = path.join(dir, 'cold.mp4');
  await joinSegments({ ...base, segments: [a, b2, c], out: cold, noCache: true });
  assert.ok(minPsnr(out, cold) >= 35);

  // everything that makes the video makes another one, also from the record of the video on disk
  const current = (await joinSegments(base)).record;
  const wav2 = path.join(dir, 'b.wav');
  sound(wav2, 3, 880);
  const longer = segment(dir, 'long', { frames: 30 });
  const small = ['x', 'y', 'z'].map((n) => segment(dir, n, { frames: 24, width: 240 }));
  const colors = (patch) => ({ theme: { ...theme, colors: { ...theme.colors, ...patch } } });
  const changes = {
    'scene content': { segments: [a, b2, c] },
    'scene order': { segments: [b, a, c] },
    'fewer scenes': { segments: [a, b] },
    'total duration': { segments: [a, b, longer] },
    audio: { wav: wav2 },
    'no audio': { wav: null },
    accent: colors({ accent: '#FF0000' }),
    accent2: colors({ accent2: '#00FF00' }),
    quality: { quality: 'draft' },
    fps: { fps: 30 },
    size: { segments: small, width: 240 },
    'aav version': { version: '99.0.0' },
    'output file': { out: path.join(dir, 'other.mp4') },
    'place on the bar': { startFrame: 10, totalFrames: 200 },
  };
  let record = current;
  for (const [what, change] of Object.entries(changes)) {
    const changed = await joinSegments({ ...base, ...change, previous: record });
    assert.equal(changed.reused, false, what);
    assert.notEqual(changed.record.key, record.key, what);
    // and back again: the video on disk is no longer the recorded one
    const back = await joinSegments({ ...base, previous: changed.record });
    assert.equal(back.reused, false, `back from ${what}`);
    record = back.record;
  }

  const damage = {
    deleted: () => fs.rmSync(out),
    truncated: () => fs.truncateSync(out, Math.floor(fs.statSync(out).size / 2)),
    'modified, same size': () => {
      const data = fs.readFileSync(out);
      data[data.length - 100] ^= 0xff;
      fs.writeFileSync(out, data);
    },
    // killed after the new video took its place and before the record was written
    'replaced by another video': () => fs.copyFileSync(cold, out),
  };
  for (const [what, hit] of Object.entries(damage)) {
    hit();
    const rebuilt = await joinSegments({ ...base, previous: record });
    assert.equal(rebuilt.reused, false, what);
    assert.equal(videoTimes(probe(out)).length, 72, what);
    record = rebuilt.record;
  }

  // a damaged barred segment is encoded again
  fs.truncateSync(path.join(dir, first.bars[0]), 100);
  fs.rmSync(out);
  await joinSegments({ ...base, previous: record });
  assert.equal(videoTimes(probe(out)).length, 72);

  const old = stamps();
  const forced = await joinSegments({ ...base, previous: (await joinSegments(base)).record, noCache: true });
  assert.equal(forced.reused, false);
  for (const f of forced.bars) assert.notEqual(stamps()[f], old[f], '--no-cache encodes every segment');
});

test('a join that fails leaves the last video and record, and the index keeps only what is used', { skip, timeout: 300000 }, async () => {
  const run = tmpDir('aav-index-');
  const dir = path.join(run, 'segments', 'square');
  fs.mkdirSync(dir, { recursive: true });
  const theme = loadTheme(KIT);
  const [a, b] = ['a', 'b'].map((n, i) => segment(dir, n, { frames: 24, hue: i * 90 }));
  const out = path.join(run, 'video.mp4');
  const base = { out, theme, width: W, height: H, fps: 24 };
  const index = (segments, join) => writeSegmentIndex({ runDir: run, formatName: 'square', segments, fps: 24, width: W, height: H, join });
  const join = await joinSegments({ ...base, segments: [a, b] });
  index([a, b], join);
  assert.deepEqual(readSegmentIndex(run, 'square').join, join.record);
  const video = fs.readFileSync(out);
  await assert.rejects(joinSegments({ ...base, segments: [a, b], wav: path.join(run, 'a.wav') }));
  fs.writeFileSync(path.join(run, 'a.wav'), 'not a sound');
  await assert.rejects(joinSegments({ ...base, segments: [a, b], wav: path.join(run, 'a.wav'), previous: join.record }), /ffmpeg failed to join/);
  // one segment of several encoded at once cannot be read: the others end before the join fails
  const bad = { id: 'bad', file: path.join(dir, 'bad.mp4'), frames: 24 };
  fs.writeFileSync(bad.file, 'not a video');
  await assert.rejects(joinSegments({ ...base, segments: [a, bad, b], noCache: true, concurrency: 3 }), /ffmpeg failed to join/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.partial-') && !f.startsWith('hold.')), []);
  fs.rmSync(bad.file);
  assert.deepEqual(fs.readFileSync(out), video);
  assert.ok(!fs.existsSync(partialName(out)));
  assert.equal((await joinSegments({ ...base, segments: [a, b], previous: join.record })).reused, true);
  // a scene that leaves the video takes its segments with it
  const one = await joinSegments({ ...base, segments: [a] });
  index([a], one);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.mp4', one.bars[0], 'index.json'].sort());
});

// ---------------------------------------------------------------- aav render, with HyperFrames replaced

function fakeEngine() {
  const dir = tmpDir('aav-engine-');
  const pkg = path.join(dir, 'node_modules', 'hyperframes');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.0.0-test' }));
  fs.copyFileSync(path.join(ROOT, 'test', 'helpers', 'fake-hyperframes.mjs'), path.join(pkg, 'bin', 'hyperframes.mjs'));
  return dir;
}

test('aav render keeps each size that did not change, and QA still runs', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-cli-join-');
  const env = { AAV_ENGINE_DIR: fakeEngine(), AAV_VOICE_STUB: '1', AAV_TEST_GATE: '' };
  const spec = {
    schemaVersion: 1,
    meta: { title: 'Join', language: 'en-US', recipe: 'demo' },
    format: { width: 320, height: 320, fps: 24 },
    theme: 'default',
    voice: { voice: 'af_heart' },
    assets: [],
    evidence: [],
    scenes: ['First', 'Second', 'Third'].map((title, i) => ({ id: `s${i + 1}`, type: 'TitleScene', duration: 1, narration: `Scene ${i + 1} speaks.`, props: { title } })),
  };
  const save = () => fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec));
  const render = (...args) => {
    const r = aav(['render', run, '--force', '--quality', 'draft', '--formats', '320x320,480x320', ...args], { env });
    assert.equal(r.code, 0, r.out);
    return JSON.parse(fs.readFileSync(path.join(run, 'result.json'), 'utf8'));
  };
  const state = (result) => result.formats.map((f) => {
    const dir = path.join(run, 'segments', f.name);
    const index = readSegmentIndex(run, f.name);
    const report = JSON.parse(fs.readFileSync(f.qaReport, 'utf8'));
    for (const id of ['scene-boundaries', 'speech-sync']) assert.equal(report.checks.find((x) => x.id === id)?.ok, true, `${f.name} ${id}`);
    return {
      video: f.video,
      mtime: fs.statSync(f.video).mtimeMs,
      qaAt: fs.statSync(f.qaReport).mtimeMs,
      join: index.join,
      bars: Object.fromEntries(fs.readdirSync(dir).filter((x) => x.startsWith('bar-')).map((x) => [x, fs.statSync(path.join(dir, x)).mtimeMs])),
    };
  });

  save();
  const first = state(render());
  for (const f of first) assert.equal(Object.keys(f.bars).length, 3);

  const result = render();
  const second = state(result);
  assert.equal(result.status, 'done');
  for (const [i, f] of second.entries()) {
    assert.equal(f.mtime, first[i].mtime, 'the video was written again');
    assert.deepEqual(f.join, first[i].join);
    assert.deepEqual(f.bars, first[i].bars);
    assert.ok(f.qaAt > first[i].qaAt, 'QA did not run');
    assert.ok(result.timings.formats[i].join > 0);
  }
  for (const command of [['qa', run], ['review', run, '--no-scan']]) {
    const r = aav(command, { env });
    assert.equal(r.code, 0, r.out);
  }

  // a preview leaves the records of the full render alone
  const records = () => first.map((_, i) => fs.readFileSync(path.join(run, 'segments', result.formats[i].name, 'index.json'), 'utf8'));
  const kept = records();
  assert.equal(aav(['render', run, '--force', '--quality', 'draft', '--scene', 's2'], { env }).code, 0);
  assert.deepEqual(records(), kept);

  // one size damaged: only that one is joined again, from its cached segments
  fs.truncateSync(second[1].video, 1000);
  const third = state(render());
  assert.equal(third[0].mtime, second[0].mtime);
  assert.notEqual(third[1].mtime, second[1].mtime);
  assert.deepEqual(third[1].bars, second[1].bars);

  // a half-written index does not stop the next render
  const indexFile = path.join(run, 'segments', result.formats[0].name, 'index.json');
  fs.writeFileSync(indexFile, '{"fps":');
  const repaired = state(render());
  assert.notEqual(repaired[0].mtime, third[0].mtime);
  assert.equal(repaired[1].mtime, third[1].mtime);
  third[0] = repaired[0];

  // one scene changed, same duration
  spec.scenes[1].props.title = 'Changed';
  save();
  const edited = state(render());
  for (const [i, f] of edited.entries()) {
    assert.notEqual(f.mtime, third[i].mtime);
    const unchanged = Object.keys(f.bars).filter((x) => f.bars[x] === third[i].bars[x]);
    assert.equal(unchanged.length, 2);
    assert.equal(Object.keys(f.bars).length, 3, 'the old barred segment is removed');
  }

  const forced = render('--no-cache');
  for (const f of forced.formats) assert.deepEqual(f.scenes.reused, []);
  for (const [i, f] of state(forced).entries()) {
    assert.notEqual(f.mtime, edited[i].mtime);
    for (const [name, mtime] of Object.entries(f.bars)) assert.notEqual(mtime, edited[i].bars[name], name);
  }
});
