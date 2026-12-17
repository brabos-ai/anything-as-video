// Builds the phase 3 demo video with real screens, going through the planning session flow:
// eav plan (materials) -> eav capture --add-to-spec (sample app running) -> scenes from capture.json
// -> eav spec validate -> eav render --offline.
// Usage: node scripts/make-ui-demo.mjs [output-folder] [--quality draft|looks|delivery] [--no-offline] [--no-voice]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'examples', 'demo-app');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const offline = !args.includes('--no-offline');
const voice = !args.includes('--no-voice');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'ui-demo'));
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const r2 = (x) => Math.round(x * 100) / 100;

fs.rmSync(out, { recursive: true, force: true });
eav('plan', path.join(APP, 'public', 'app.js'), '--title', 'Orchard signup validates the email', '--out', out);

// Spec skeleton written by the agent; the capture merges in the assets and the observed evidence.
const specFile = path.join(out, 'video.spec.json');
const spec = {
  $schema: 'https://everything-as-video/schemas/video.spec.schema.json',
  schemaVersion: 1,
  meta: {
    title: 'Orchard signup validates the email',
    language: 'en-US',
    audience: 'people who test or maintain the signup',
    recipe: 'demo',
    recipeReason: 'Show the system running: the signup flow with an error and a fix, with real screens captured from the sample app.',
    sources: [{ kind: 'local app', ref: 'examples/demo-app', note: 'sample app running on localhost, fictional data' }],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: voice ? { engine: 'kokoro', voice: 'af_heart', speed: 1 } : null,
  assets: [],
  evidence: [
    {
      id: 'ev-code-email',
      type: 'code',
      claim: 'The browser checks the email format before sending the signup',
      ref: { path: 'examples/demo-app/public/app.js', lines: '13-18', label: 'public/app.js:13-18' },
    },
  ],
  scenes: [],
};
fs.writeFileSync(specFile, JSON.stringify(spec, null, 2) + '\n');
eav('capture', path.join(APP, 'capture.json'), '--run', out, '--add-to-spec');

// The agent reads capture.json and picks the recording segments.
const cap = JSON.parse(fs.readFileSync(path.join(out, 'capture', 'signup', 'capture.json'), 'utf8'));
const step = (label) => {
  const s = cap.steps.find((x) => x.label === label);
  if (!s) throw new Error(`step "${label}" is not in capture.json`);
  return s;
};
const rec = cap.recording.asset;
const s1 = r2(step('Name').t - 0.4);
const e1 = r2(cap.steps.find((x) => x.id === 'fix').t);
const s2 = r2(e1 - 0.2);
const e2 = r2(Math.min(cap.recording.duration, step('Account created').t + 3.2));
const at = (s, start) => r2(s.t - start);
const merged = JSON.parse(fs.readFileSync(specFile, 'utf8'));
merged.scenes = [
  {
    id: 'opening',
    type: 'TitleScene',
    duration: 4,
    transitionIn: 'fade',
    narration: "Let's watch the Orchard signup working for real.",
    props: { kicker: 'Demo', title: 'Orchard signup validates the email', subtitle: 'Real screens captured from the sample app' },
  },
  {
    id: 'start-screen',
    type: 'UIDemoScene',
    duration: 6,
    narration: 'This is the signup screen, running on the local computer with fictional data.',
    evidenceIds: ['ev-signup-start'],
    props: {
      media: 'signup-start',
      frame: 'browser',
      url: cap.screenshots[0].url,
      highlights: [{ at: 1.2, until: 5, box: cap.screenshots[0].highlights[0].box, kind: 'box', label: 'Form' }],
    },
  },
  {
    id: 'email-error',
    type: 'UIDemoScene',
    duration: r2(e1 - s1),
    narration: 'An email without a domain and a test password, which stays masked. On click, the error shows up right away.',
    evidenceIds: ['ev-signup-recording', 'ev-code-email'],
    props: {
      media: rec,
      mediaStart: s1,
      frame: 'browser',
      url: cap.app.url,
      highlights: [
        { at: at(step('Email without domain'), s1), until: at(step('Test password'), s1), box: step('Email without domain').box, kind: 'box', label: 'Email without domain' },
        { at: at(step('Test password'), s1), until: at(step('Create account'), s1), box: step('Test password').box, kind: 'box', label: 'Masked password' },
        { at: at(step('Create account'), s1), box: step('Create account').box, kind: 'click' },
      ],
      zoom: [{ at: r2(at(step('Email error'), s1) + 0.2), until: r2(e1 - s1 - 0.3), box: step('Email error').box }],
    },
  },
  {
    id: 'fix',
    type: 'UIDemoScene',
    duration: r2(e2 - s2),
    narration: 'With the domain fixed, the same click creates the account.',
    evidenceIds: ['ev-signup-recording', 'ev-signup-success'],
    props: {
      media: rec,
      mediaStart: s2,
      frame: 'browser',
      url: cap.app.url,
      highlights: [
        { at: at(step('Email fixed'), s2), until: at(step('Create account again'), s2), box: step('Email fixed').box, kind: 'box', label: 'Email fixed' },
        { at: at(step('Create account again'), s2), box: step('Create account again').box, kind: 'click' },
        { at: r2(at(step('Account created'), s2) + 0.3), box: cap.screenshots.find((x) => x.id === 'success').highlights[0].box, kind: 'box', label: 'Confirmation' },
      ],
    },
  },
  {
    id: 'result',
    type: 'ResultScene',
    duration: 8.5,
    transitionIn: 'fade',
    narration: 'The incomplete email stops in the browser, the password shows in no frame, and the signup finishes after the fix.',
    evidenceIds: ['ev-signup-error', 'ev-code-email', 'ev-signup-success'],
    props: {
      title: 'What the capture showed',
      points: ['Email without domain blocked right away', 'Password masked in every frame', 'Account created after the fix'],
    },
  },
];
fs.writeFileSync(specFile, JSON.stringify(merged, null, 2) + '\n');
eav('spec', 'validate', out);
eav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []), ...(voice ? [] : ['--no-voice']));
console.log(`\nDemo ready at ${path.join(out, 'video.mp4')}`);
