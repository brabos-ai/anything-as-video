// Builds the phase 4 demo video (media as input), following the planning session flow:
// 1. creates a sample reel (vertical, narrated, made by eav itself, our own content);
// 2. eav plan + eav ingest of the reel (local transcription, cuts, frames, passages);
// 3. clip breakdown: each quoted passage plays with its original sound and is explained right after, voice af_heart;
// 4. eav spec validate + eav render --offline.
// Needs `eav setup --voice` and `eav setup --transcribe` (or --transcript with the reel's captions).
// Usage: node scripts/make-media-demo.mjs [output-folder] [--quality draft|looks|delivery] [--no-offline] [--transcript captions.srt]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const offline = !args.includes('--no-offline');
const transcript = flag('--transcript');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'media-demo'));
const reelRun = path.join(out, 'sample-reel');
const run = path.join(out, 'clip-breakdown');
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const r2 = (x) => Math.round(x * 100) / 100;
const write = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, '.gitignore'), '*\n');

// 1. The sample reel: four short shots, narrated with another voice (am_michael).
const script = [
  { id: 'hook', type: 'TitleScene', narration: 'Three tips to review a pull request faster.', props: { kicker: 'Code review', title: '3 tips to review a PR' } },
  { id: 'tip-1', type: 'BulletScene', narration: 'First tip: read the description before the code. It tells you what changed and why.', props: { title: '1. Read the description', bullets: ['What changed', 'Why it changed'] } },
  { id: 'tip-2', type: 'BulletScene', narration: 'Second tip: start with the tests. They show the expected behavior.', props: { title: '2. Start with the tests', bullets: ['Expected behavior'] } },
  { id: 'tip-3', type: 'BulletScene', narration: 'Third tip: in every comment, suggest the fix, not just the problem.', props: { title: '3. Suggest the fix', bullets: ['Not just the problem'] } },
];
eav('plan', 'Sample reel with three code review tips', '--title', 'Sample reel', '--out', reelRun);
write(path.join(reelRun, 'video.spec.json'), {
  schemaVersion: 1,
  meta: {
    title: '3 tips to review a PR',
    language: 'en-US',
    recipe: 'explainer',
    recipeReason: 'Sample reel made for the phase 4 demo; the content is our own.',
    sources: [{ kind: 'script', ref: 'scripts/make-media-demo.mjs', note: 'text written for the sample' }],
  },
  format: { preset: 'vertical', fps: 30 },
  theme: 'default',
  voice: { engine: 'kokoro', voice: 'am_michael', speed: 1.05 },
  assets: [],
  evidence: [{ id: 'ev-script', type: 'inference', claim: 'Tips written for the sample reel', ref: { path: 'scripts/make-media-demo.mjs', label: 'reel script' } }],
  scenes: script.map((s, i) => ({ ...s, duration: 4, ...(i ? { evidenceIds: ['ev-script'] } : {}) })),
});
eav('render', reelRun, '--quality', 'looks', ...(offline ? ['--offline'] : []));
const reel = path.join(out, 'reel-3-tips.mp4');
fs.copyFileSync(path.join(reelRun, 'video.mp4'), reel);

// 2. The clip breakdown starts the way it would with a reel someone sent: plan, then ingest.
eav('plan', reel, 'Explain how this reel holds attention, quoting its passages', '--title', 'How a tips reel holds attention', '--out', run);
eav('ingest', reel, '--run', run, '--name', 'reel-tips', '--language', 'en-US', ...(transcript ? ['--transcript', transcript] : []));
const media = JSON.parse(fs.readFileSync(path.join(run, 'ingest', 'reel-tips', 'media.json'), 'utf8'));
// Automatic transcription gets a technical term or a word wrong now and then. The agent checks by listening
// to the passage and fixes the on-screen text; media.json keeps what Whisper heard.
const fixes = [
  [/pool\s*requests?|pul\s*request/gi, 'pull request'],
  [/^they /, 'They '],
  [/(First|Second|Third) tip,/g, '$1 tip:'],
];
const fix = (t) => fixes.reduce((acc, [re, to]) => acc.replace(re, to), t);
const raw = media.transcript ? JSON.parse(fs.readFileSync(path.join(run, media.transcript.file), 'utf8')).segments : [];
const segs = raw.map((s) => ({ ...s, text: fix(s.text) }));
if (!segs.length) {
  console.error('The reel transcript came back empty. Run "eav setup --transcribe" or pass --transcript with the captions.');
  process.exit(1);
}

// The agent reads the transcript and finds where each part starts.
const norm = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const marks = [/tips to/, /\bfirst\b/, /\bsecond\b/, /\bthird\b/].map((re) => segs.findIndex((s) => re.test(norm(s.text))));
if (marks.some((i) => i < 0)) {
  console.error('Could not find the four parts in the transcript:\n' + segs.map((s) => `${s.start}-${s.end} ${s.text}`).join('\n'));
  process.exit(1);
}
const asset = media.suggested.assets[0];
const parts = marks.map((first, k) => {
  const last = (marks[k + 1] ?? segs.length) - 1;
  const start = r2(Math.max(0, segs[first].start - 0.25));
  const end = r2(Math.min(asset.duration, segs[last].end + 0.35));
  const own = segs.slice(first, last + 1);
  return {
    start,
    end,
    text: own.map((s) => s.text).join(' '),
    transcript: own.map((s) => ({ start: r2(s.start - start), end: r2(Math.min(s.end, end) - start), text: s.text })),
  };
});
const longest = Math.ceil(Math.max(...parts.map((p) => p.end - p.start)));
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const evidence = parts.map((p, k) => ({
  id: `ev-clip-${k + 1}`,
  type: 'observed',
  claim: `From ${clock(p.start)} to ${clock(p.end)}, the reel says: "${p.text}"`,
  ref: { material: 'ingest-reel-tips', time: `${p.start}-${p.end}`, label: 'reel-3-tips.mp4' },
}));
const clip = (k, notes) => ({
  id: `clip-${k + 1}`,
  type: 'MediaClipScene',
  duration: r2(parts[k].end - parts[k].start + 0.4),
  evidenceIds: [evidence[k].id],
  props: {
    title: k === 0 ? 'The hook' : `Tip ${k}`,
    media: asset.id,
    mediaStart: parts[k].start,
    mediaEnd: parts[k].end,
    audio: 'original',
    frame: 'auto',
    notes,
    transcript: parts[k].transcript,
  },
});

// 3. The clip breakdown spec: passage, pause, explanation.
const specFile = path.join(run, 'video.spec.json');
write(specFile, {
  schemaVersion: 1,
  meta: {
    title: 'How a tips reel holds attention',
    language: 'en-US',
    audience: 'people who make short videos',
    recipe: 'clip-breakdown',
    recipeReason: 'The input is a reel: each passage is quoted with its original sound and the mechanism is explained right after.',
    sources: [{ kind: 'media', ref: 'ingest/reel-tips/media.json', note: 'sample reel ingested with eav ingest' }],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: { engine: 'kokoro', voice: 'af_heart', speed: 1 },
  assets: media.suggested.assets,
  evidence,
  scenes: [
    {
      id: 'opening',
      type: 'TitleScene',
      duration: 5.5,
      transitionIn: 'fade',
      narration: `A ${Math.round(asset.duration)} second reel that holds you to the end. Let's see how.`,
      props: { kicker: 'Clip breakdown', title: 'How a tips reel holds attention', subtitle: 'Original passages, with the video sound' },
    },
    clip(0, [{ at: 0.6, text: 'A number in the promise' }, { at: 1.8, text: 'Topic in the first second' }]),
    {
      id: 'explain-hook',
      type: 'BulletScene',
      duration: 8,
      narration: 'The hook promises an exact number of tips. Viewers know how much time it takes and wait for the third one.',
      evidenceIds: [evidence[0].id],
      props: { title: 'Why the hook works', bullets: ['A promise with a number', 'Topic stated up front'] },
    },
    clip(1, [{ at: 0.5, text: 'The tip is numbered' }, { at: 2.4, text: 'The reason comes with it' }]),
    {
      id: 'explain-tip-1',
      type: 'BulletScene',
      duration: 9,
      narration: 'Each tip opens with its number and closes with its reason. Viewers know where they are and why it matters.',
      evidenceIds: [evidence[1].id],
      props: { title: 'Order and reason', bullets: ['The number marks progress', 'Reason in the same sentence'] },
    },
    clip(2, [{ at: 0.5, text: 'A concrete action' }]),
    {
      id: 'explain-tip-2',
      type: 'BulletScene',
      duration: 6.5,
      narration: 'The second tip is an action you can take today, with no new tool.',
      evidenceIds: [evidence[2].id],
      props: { title: 'Action, not theory', bullets: ['You can do it today'] },
    },
    clip(3, [{ at: 0.6, text: 'Says what to do' }, { at: 2.6, text: 'Not just what to avoid' }]),
    {
      id: 'explain-tip-3',
      type: 'BulletScene',
      duration: 8,
      narration: 'The last tip closes with a swap: instead of just pointing out the mistake, suggest the fix. That is the line viewers take away.',
      evidenceIds: [evidence[3].id],
      props: { title: 'Closing with a swap', bullets: ['Pointing becomes suggesting', 'An easy line to remember'] },
    },
    {
      id: 'summary',
      type: 'ResultScene',
      duration: 9,
      transitionIn: 'fade',
      narration: `A promise with a number, numbered tips with their reason, and actions you can take today. No passage runs longer than ${longest} seconds.`,
      evidenceIds: evidence.map((e) => e.id),
      props: { title: 'The reel mechanism', points: ['A promise with a number', 'Numbered tip with a reason', 'A concrete action in each tip'] },
    },
  ],
});
eav('spec', 'validate', run);
eav('render', run, '--quality', quality, ...(offline ? ['--offline'] : []));
console.log(`\nDemo ready at ${path.join(run, 'video.mp4')}`);
