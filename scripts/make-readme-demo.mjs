// Builds the project demo video shown on the README: what eav is, how an agent uses it, several
// kinds of input (a PR, a running app, a log, a spreadsheet), the voice and the checks, in one run,
// the way a planning session would do it:
// 1. eav plan with the README, the example PR, a log, a spreadsheet and a real terminal session;
// 2. eav diagram for the two sessions; 3. a spec skeleton and eav capture --add-to-spec on the sample app;
// 4. the scenes, written from what the adapters collected; 5. eav spec validate + eav render --offline.
// The video is not committed: it goes to demo-out/ (ignored by git) and is uploaded to GitHub by hand.
// Needs `eav setup` and `eav setup --voice` (unless --no-voice). POSIX only (the terminal session calls `eav`).
// Usage: node scripts/make-readme-demo.mjs [output-folder] [--quality draft|looks|delivery] [--no-offline] [--no-voice]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneLines } from '../cli/src/adapters/terminal.mjs';
import { makePrRepo } from '../test/fixtures/pr-repo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const offline = !args.includes('--no-offline');
const voice = !args.includes('--no-voice');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'readme-demo'));
if (process.platform === 'win32') throw new Error('make-readme-demo runs on Linux or macOS (the terminal session calls eav through a shell script).');

// The terminal session shows `eav ...` as a user types it: a small shim on PATH runs this checkout.
const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-shim-'));
fs.writeFileSync(path.join(shimDir, 'eav'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'cli', 'bin', 'eav.mjs')}" "$@"\n`, { mode: 0o755 });
const env = { ...process.env, PATH: `${shimDir}${path.delimiter}${process.env.PATH}`, NODE_NO_WARNINGS: '1' };
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit', env, cwd: ROOT });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const read = (f) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
const r2 = (x) => Math.round(x * 100) / 100;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.dirname(out), { recursive: true });

// 1. One run with every input. The PR is the example repository from the tests (fictional signup code).
const repo = makePrRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'eav-fixture-')));
const runsDir = path.join(ROOT, '.eav', 'runs');
const runsBefore = new Set(fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []);
try {
  eav(
    'plan',
    'README.md',
    'examples/adapters/checkout.log',
    'examples/adapters/orders-by-month.csv',
    '--pr',
    repo.range,
    '--repo',
    repo.dir,
    '--terminal',
    'eav spec validate examples/specs/valid/tour',
    '--terminal',
    'eav qa examples/specs/valid/tour --spec-only',
    '--terminal',
    'eav qa examples/specs/bad-direction/too-much-text --spec-only',
    '--cwd',
    ROOT,
    '--title',
    'everything-as-video',
    '--lang',
    'en-US',
    '--out',
    out,
  );
} finally {
  for (const d of fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []) if (!runsBefore.has(d)) fs.rmSync(path.join(runsDir, d), { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
}

// 2. The two sessions, as a diagram generated locally.
const mmd = path.join(shimDir, 'sessions.mmd');
fs.writeFileSync(
  mmd,
  `flowchart LR
  subgraph plan["Planning session (network on)"]
    direction TB
    read["Read the material"] --> evidence["Collect evidence"] --> capture["Capture screens and data"]
  end
  subgraph render["Render session (network off)"]
    direction TB
    compose["Compose the scenes"] --> mp4["Render the MP4"] --> qa["Run QA"]
  end
  capture --> spec[("video.spec.json + local assets")] --> compose
`,
);
eav('diagram', mmd, '--run', out, '--id', 'sessions');

// Evidence from the README copy in the run: the line where a sentence of the README sits.
const materials = read('materials.json');
const readme = materials.find((m) => m.source && path.basename(m.source) === 'README.md');
const readmeLines = fs.readFileSync(path.join(out, readme.path), 'utf8').split('\n');
const lineOf = (text) => {
  const i = readmeLines.findIndex((l) => l.includes(text));
  if (i < 0) throw new Error(`README no longer says: ${text}`);
  return String(i + 1);
};
const fromReadme = (id, claim, text) => ({ id, type: 'code', claim, ref: { material: readme.id, path: readme.path, lines: lineOf(text), label: `README.md:${lineOf(text)}` } });

const analysis = read('analysis.json');
const claim = (id) => {
  const c = analysis.claims.find((x) => x.id === id);
  if (!c) throw new Error(`claim ${id} is not in analysis.json`);
  return c;
};
const evFrom = (id) => ({ id: `ev-${id}`, type: claim(id).type, claim: claim(id).statement, ref: claim(id).refs[0] });
const prRef = (p, lines) => ({ material: 'pr', path: p, lines, label: `example PR: ${p}:${lines}` });

// 3. Spec skeleton; the capture merges in the screens and the evidence it observed.
const specFile = path.join(out, 'video.spec.json');
const spec = {
  schemaVersion: 1,
  meta: {
    title: 'everything-as-video',
    language: 'en-US',
    audience: 'developers who use a coding agent and land on the repository page',
    recipe: 'explainer',
    recipeReason: 'Project demo for the README: what eav is, how an agent uses it, a tour of the inputs with real data, the voice and the checks.',
    sources: [
      { kind: 'repository', ref: 'README.md', note: 'what the project does, from its README' },
      { kind: 'pr', ref: repo.range, note: 'example repository created by test/fixtures/pr-repo.mjs' },
      { kind: 'local app', ref: 'examples/demo-app', note: 'sample app running on localhost, fictional data' },
      { kind: 'log', ref: 'inputs/log/log1/checkout.log' },
      { kind: 'spreadsheet', ref: 'inputs/doc/doc1/tables.json' },
      { kind: 'terminal', ref: 'inputs/terminal/session.json' },
    ],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: voice ? { engine: 'kokoro', voice: 'af_heart', speed: 1 } : null,
  assets: [{ id: 'sessions', path: 'assets/sessions.svg', provenance: 'generated', note: 'generated with eav diagram from sessions.mmd' }],
  evidence: [],
  scenes: [],
};
fs.writeFileSync(specFile, JSON.stringify(spec, null, 2) + '\n');
eav('capture', path.join(ROOT, 'examples', 'demo-app', 'capture.json'), '--run', out, '--add-to-spec');

// 4. The scenes.
const cap = JSON.parse(fs.readFileSync(path.join(out, 'capture', 'signup', 'capture.json'), 'utf8'));
const step = (label) => {
  const s = cap.steps.find((x) => x.label === label);
  if (!s) throw new Error(`step "${label}" is not in capture.json`);
  return s;
};
const rec = cap.recording.asset;
const uiStart = r2(step('Email without domain').t - 0.4);
const uiEnd = r2(Math.min(cap.recording.duration, step('Account created').t + 2.2));
const at = (s) => r2(s.t - uiStart);

const events = read('inputs/log/log1/events.json');
const table = read('inputs/doc/doc1/tables.json').tables[0];
const session = read('inputs/terminal/session.json');
const termLines = session.commands.flatMap((c, i) =>
  sceneLines(c, { max: 4 }).map((l) => ({ ...l, ...(i === 2 && l.kind !== 'cmd' && /error/.test(l.text) ? { highlight: true } : {}) })),
);

const merged = JSON.parse(fs.readFileSync(specFile, 'utf8'));
merged.evidence.push(
  fromReadme('ev-evidence', 'The agent analyzes the material and gathers evidence for everything the video will say.', '**Evidence-based analysis:**'),
  fromReadme('ev-flow', 'The plan becomes a JSON spec that a separate session renders with the tools in the repository.', '**Isolated rendering:**'),
  fromReadme('ev-sessions', 'The analysis runs with network access; rendering runs in a separate session that reads only the spec and local assets.', 'Rendering happens in a separate session'),
  fromReadme('ev-skill', 'In the agent, the video is requested with the /eav-explain skill.', 'ask for the video with the `/eav-explain` skill'),
  fromReadme('ev-ingest', 'eav ingest brings in a video, reel, image or audio with local transcription.', '`eav ingest` brings into the run'),
  fromReadme('ev-adapters', 'Adapters read documents and spreadsheets, websites and researched topics.', 'eav plan --site https://example.com'),
  fromReadme('ev-voice', 'With voice in the spec, Kokoro narrates the video and the voice must match the language.', 'in the spec, the video is narrated'),
  fromReadme('ev-languages', 'The same spec renders with or without voice, in en-US and pt-BR.', 'the same spec renders with or without voice'),
  fromReadme('ev-install', 'One command installs eav and the skills for Claude Code and Codex.', 'curl -fsSL https://raw.githubusercontent.com/brabos-ai/everything-as-video/main/install.sh'),
  fromReadme('ev-output', 'The render delivers video.mp4, captions.srt, a contact sheet and a QA report.', 'The render delivers'),
  { id: 'ev-pr-validate', type: 'code', claim: 'In the example PR, signup returns 422 when isValidEmail fails.', ref: prRef('src/signup.js', '5-7') },
  { id: 'ev-pr-normalize', type: 'code', claim: 'In the example PR, the email is trimmed and lowercased before saving.', ref: prRef('src/signup.js', '8') },
  { id: 'ev-pr-duplicate', type: 'code', claim: 'In the example PR, signup returns 409 when the email already exists.', ref: prRef('src/signup.js', '9-11') },
  evFrom('log1-counts'),
  evFrom('log1-first-error'),
  evFrom('doc1-t1'),
  evFrom('terminal-1'),
  evFrom('terminal-2'),
  evFrom('terminal-3'),
);
merged.scenes = [
  {
    id: 'opening',
    type: 'TitleScene',
    duration: 6,
    transitionIn: 'fade',
    narration: 'This is everything-as-video. Ask your coding agent to explain anything, and watch the video.',
    props: { kicker: 'Skills and a CLI for coding agents', title: 'everything-as-video', subtitle: 'Explain anything. Get a narrated video.' },
  },
  {
    id: 'why',
    type: 'BeforeAfterScene',
    duration: 11,
    narration: 'Long pull requests, noisy logs and silent recordings are hard to follow. eav turns them into a short video, and every claim comes from evidence.',
    evidenceIds: ['ev-evidence'],
    props: {
      title: 'From a wall of text to a video',
      before: { label: 'Hard to follow', points: ['A long PR description', 'A log nobody reads', 'A silent screen recording'] },
      after: { label: 'A short video', points: ['Every claim backed by evidence', 'Real screens and real data', 'Narrated, with captions'] },
      afterAt: 5,
    },
  },
  {
    id: 'how',
    type: 'DataFlowScene',
    duration: 15.5,
    chapter: true,
    transitionIn: 'push-left',
    narration: 'You ask your agent with the eav explain skill. It reads the material, writes down evidence for every claim, picks a format, and describes the whole video as a JSON spec. Then eav renders it and checks the result.',
    evidenceIds: ['ev-skill', 'ev-evidence', 'ev-flow', 'ev-output'],
    props: {
      title: 'How it works',
      nodes: [
        { id: 'ask', label: 'Request', sub: '/eav-explain', at: 0.4 },
        { id: 'evidence', label: 'Evidence', sub: 'analysis.json', at: 3 },
        { id: 'plan', label: 'Plan', sub: 'format and scenes', at: 5.5 },
        { id: 'spec', label: 'Spec', sub: 'video.spec.json', tone: 'accent', at: 8 },
        { id: 'render', label: 'Render', sub: 'MP4, offline', at: 11 },
        { id: 'qa', label: 'QA', sub: 'report and contact sheet', tone: 'good', at: 13 },
      ],
      edges: [
        { from: 'ask', to: 'evidence' },
        { from: 'evidence', to: 'plan' },
        { from: 'plan', to: 'spec' },
        { from: 'spec', to: 'render' },
        { from: 'render', to: 'qa' },
      ],
    },
  },
  {
    id: 'sessions',
    type: 'DiagramScene',
    duration: 10.5,
    narration: 'Planning runs with network access. Rendering runs in a separate session that reads only the spec and local files, with the network blocked.',
    evidenceIds: ['ev-sessions'],
    props: { title: 'Two sessions', asset: 'sessions', effect: 'zoom-in', caption: 'Diagram generated with eav diagram' },
  },
  {
    id: 'pr',
    type: 'CodeDiffScene',
    duration: 14,
    chapter: true,
    transitionIn: 'push-left',
    narration: 'Give it a pull request, and the diff becomes focused code scenes. In this example, signup rejects a bad email with 422, normalizes it, and returns 409 for a duplicate.',
    evidenceIds: ['ev-pr-validate', 'ev-pr-normalize', 'ev-pr-duplicate'],
    props: {
      title: 'A pull request',
      file: 'src/signup.js',
      language: 'javascript',
      startLine: 4,
      lines: [
        { type: 'ctx', text: 'export async function signup(input) {' },
        { type: 'del', text: '  const email = input.email;' },
        { type: 'add', text: '  if (!isValidEmail(input.email)) {' },
        { type: 'add', text: "    return { status: 422, error: 'invalid email' };" },
        { type: 'add', text: '  }' },
        { type: 'add', text: '  const email = input.email.trim().toLowerCase();' },
        { type: 'add', text: '  if (await db.users.findByEmail(email)) {' },
        { type: 'add', text: "    return { status: 409, error: 'email already registered' };" },
        { type: 'add', text: '  }' },
        { type: 'ctx', text: '  const user = await db.users.insert({ email, name: input.name });' },
        { type: 'ctx', text: '  return { status: 201, user };' },
      ],
      steps: [
        { at: 4.5, lines: [3, 4, 5], note: 'Bad email: 422' },
        { at: 8, lines: [6], note: 'Normalized' },
        { at: 10.5, lines: [7, 8, 9], note: 'Duplicate: 409' },
      ],
    },
  },
  {
    id: 'app',
    type: 'UIDemoScene',
    duration: r2(uiEnd - uiStart),
    transitionIn: 'push-left',
    narration: 'Give it a running app, and eav capture clicks through it in a local browser. It records real screens, highlights each click and masks the password.',
    evidenceIds: ['ev-signup-recording', 'ev-signup-error', 'ev-signup-success'],
    props: {
      title: 'A running app',
      media: rec,
      mediaStart: uiStart,
      frame: 'browser',
      url: cap.app.url,
      highlights: [
        { at: at(step('Email without domain')), until: at(step('Test password')), box: step('Email without domain').box, kind: 'box', label: 'Email without domain' },
        { at: at(step('Test password')), until: at(step('Create account')), box: step('Test password').box, kind: 'box', label: 'Masked password' },
        { at: at(step('Create account')), box: step('Create account').box, kind: 'click' },
        { at: at(step('Email fixed')), until: at(step('Create account again')), box: step('Email fixed').box, kind: 'box', label: 'Email fixed' },
        { at: at(step('Create account again')), box: step('Create account again').box, kind: 'click' },
      ],
      zoom: [{ at: r2(at(step('Email error')) + 0.2), until: r2(at(step('Email fixed')) - 0.3), box: step('Email error').box }],
    },
  },
  {
    id: 'log',
    type: 'LogTimelineScene',
    duration: 11,
    transitionIn: 'push-left',
    narration: 'Give it a log, and you get a timeline. Secrets are masked, and the first error is highlighted with the line it came from.',
    evidenceIds: ['ev-log1-counts', 'ev-log1-first-error'],
    props: {
      title: 'A log',
      source: 'inputs/log/log1/checkout.log',
      events: events.keyEvents.map((e) => ({ time: e.clock, level: e.level, text: e.message.split(/\s+/).slice(0, 8).join(' '), line: e.line, ...(e.highlight ? { highlight: true } : {}) })),
    },
  },
  {
    id: 'chart',
    type: 'ChartScene',
    duration: 9,
    transitionIn: 'push-left',
    narration: "Give it a spreadsheet, and every number in the chart is checked against the file, so a wrong value stops the render.",
    evidenceIds: ['ev-doc1-t1'],
    props: {
      title: 'A spreadsheet',
      kind: 'line',
      source: { path: 'inputs/doc/doc1/tables.json', table: 0, labelColumn: 'month', valueColumn: 'orders' },
      items: table.rows.map((r) => ({ label: r[0], value: Number(r[1]), ...(r[0] === '2026-11' ? { highlight: true } : {}) })),
    },
  },
  {
    id: 'more',
    type: 'BulletScene',
    duration: 10,
    transitionIn: 'push-left',
    narration: 'It also takes videos and reels, websites, PDF and office documents, and researched topics that must show their sources.',
    evidenceIds: ['ev-ingest', 'ev-adapters'],
    props: {
      title: 'And more inputs',
      bullets: [
        { text: 'Videos and reels, transcribed locally', at: 0.5 },
        { text: 'Websites, with real screenshots', at: 2.8 },
        { text: 'PDF, Word and Excel documents', at: 4.6 },
        { text: 'Researched topics, with their sources', at: 6.4 },
      ],
    },
  },
  {
    id: 'voice',
    type: 'BulletScene',
    duration: 14.5,
    chapter: true,
    transitionIn: 'fade',
    narration: 'The voice you are hearing was made by Kokoro, on the same machine, with no cloud service. Scenes stretch to fit the speech, the captions follow the voice, and the same spec renders in English or Portuguese.',
    evidenceIds: ['ev-voice', 'ev-languages'],
    props: {
      title: 'Voice and captions, on your machine',
      bullets: [
        { text: 'Kokoro voices, matched to the language', at: 0.5 },
        { text: 'Scenes stretch to fit the speech', at: 5.5 },
        { text: 'Captions synced to the voice', at: 8 },
        { text: 'One spec in English or Portuguese', at: 10.5 },
      ],
    },
  },
  {
    id: 'checks',
    type: 'TerminalScene',
    duration: 12,
    transitionIn: 'push-left',
    narration: 'Before anything renders, eav checks the spec. Every factual scene needs evidence, and the direction rules catch problems like too much text on screen.',
    evidenceIds: ['ev-terminal-1', 'ev-terminal-2', 'ev-terminal-3'],
    props: { title: 'Checked before it renders', source: 'inputs/terminal/session.json', window: 'everything-as-video', lines: termLines },
  },
  {
    id: 'result',
    type: 'ResultScene',
    duration: 6,
    transitionIn: 'fade',
    narration: 'Install it, ask your agent, get the video. This one was made with eav.',
    evidenceIds: ['ev-install', 'ev-skill', 'ev-output'],
    props: {
      title: 'Try it',
      points: ['One command installs the skills', 'Ask your agent for a video', 'Get the MP4, captions and QA report'],
      footer: 'github.com/brabos-ai/everything-as-video',
    },
  },
];
fs.writeFileSync(specFile, JSON.stringify(merged, null, 2) + '\n');
fs.rmSync(shimDir, { recursive: true, force: true });
eav('spec', 'validate', out);
eav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []), ...(voice ? [] : ['--no-voice']));
console.log(`\nDemo ready at ${path.join(out, 'video.mp4')}`);
