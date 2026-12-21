import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, readJson, run as exec, runNpm, sha256File, which, writeJson } from '../lib/util.mjs';
import { findInstall, locateSelf } from '../lib/paths.mjs';
import { describeEngine, hyperframesEnv } from '../lib/engine.mjs';
import { setupVoice } from '../lib/voice.mjs';
import { setupTranscribe } from '../lib/transcribe.mjs';
import { setupDocs } from '../lib/docs.mjs';
import { kitDir } from '../lib/paths.mjs';

export const summary = 'Downloads and pins the render dependencies (npm ci with lock + Chromium) in a local cache';
export const usage = 'aav setup [--profile minimal|full] [--voice [--piper]] [--transcribe] [--docs] [--skip-browser] [--project] [--json]';
export const details = 'Reads deps/deps.lock.json and refuses an engine/package-lock.json with a different hash. With --voice (or --profile full), also installs the Kokoro voice: Python with pinned hashes and the Kokoro model (kokoro-onnx release on GitHub; Hugging Face as an alternative). With --voice --piper, also downloads the optional Piper voices (piper_faber, pt-BR with a native accent, non-commercial license; sherpa-onnx tts-models release on GitHub, pinned sha256). With --transcribe (or --profile full), installs local transcription for aav ingest: sherpa-onnx-node from the kit package-lock and the Whisper small ONNX model (sherpa-onnx asr-models release on GitHub, pinned sha256; AAV_TRANSCRIBE_MODEL=base downloads the smaller model). With --docs (or --profile full), installs MarkItDown for aav plan (PDF, Word, PowerPoint and Excel to text and data tables), Python with pinned hashes. After setup, render, narration, transcription and document conversion work offline.';
export const options = {
  profile: { type: 'string', env: 'AAV_SETUP_PROFILE' },
  skipBrowser: { type: 'boolean' },
  voice: { type: 'boolean' },
  piper: { type: 'boolean' },
  transcribe: { type: 'boolean' },
  docs: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v) {
  const profile = v.profile ?? 'minimal';
  if (!['minimal', 'full'].includes(profile)) throw new AavError('--profile accepts minimal or full.');
  const inst = findInstall({ project: v.project, global: v.global });
  const steps = [];
  let engineDir;
  let root = null;
  if (inst) {
    root = inst.layout.root;
    engineDir = path.join(root, 'engine');
    const lock = readJson(path.join(root, 'deps', 'deps.lock.json'));
    const lockFile = path.join(engineDir, 'package-lock.json');
    const want = lock?.items?.engine?.sha256;
    const got = exists(lockFile) ? sha256File(lockFile) : null;
    if (!want || want !== got) {
      throw new AavError('engine/package-lock.json does not match deps/deps.lock.json.', { hint: 'Run "aav validate --repair" or "aav update" to restore the kit.' });
    }
    const state = readJson(path.join(engineDir, '.setup.json')) ?? {};
    const installed = exists(path.join(engineDir, 'node_modules', 'hyperframes', 'package.json'));
    if (installed && state.lockSha === got) steps.push({ step: 'engine', status: 'skipped', detail: 'already installed with this lock' });
    else {
      const npm = which('npm');
      if (!npm) throw new AavError('Setup needs npm to install the pinned dependencies.', { hint: 'Install Node 22.19+ with npm.' });
      const r = runNpm(['ci', '--no-audit', '--no-fund', '--loglevel=error'], {
        cwd: engineDir,
        env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1', PUPPETEER_SKIP_CHROMIUM_DOWNLOAD: '1' },
      });
      if (r.status !== 0) throw new AavError(`npm ci failed: ${(r.stderr || r.stdout).slice(-1200)}`);
      steps.push({ step: 'engine', status: 'done', detail: 'npm ci with pinned versions' });
    }
    fs.mkdirSync(path.join(root, 'cache', 'hyperframes'), { recursive: true, mode: 0o700 });
  } else {
    const self = locateSelf();
    if (self.kind !== 'repo') throw new AavError('No installation found.', { hint: 'Install first with install.sh/install.ps1.' });
    engineDir = self.base;
    if (!exists(path.join(engineDir, 'node_modules', 'hyperframes'))) throw new AavError('In the repository, run "npm install" before setup.');
    steps.push({ step: 'engine', status: 'skipped', detail: 'repository checkout: uses the repo node_modules' });
  }
  const engine = describeEngine(engineDir, root);
  let browserPath = null;
  if (!v.skipBrowser) {
    const env = hyperframesEnv(engine);
    delete env.HYPERFRAMES_BROWSER_PATH;
    const ens = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'ensure'], { env });
    if (ens.status !== 0) throw new AavError(`hyperframes browser ensure failed: ${(ens.stderr || ens.stdout).slice(-800)}`);
    const p = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
    browserPath = p.stdout.trim().split('\n').filter((l) => l.startsWith('/') || /^[A-Za-z]:\\/.test(l)).pop() ?? null;
    steps.push({ step: 'chrome', status: 'done', detail: browserPath ?? 'downloaded' });
  }
  const state = {
    profile,
    lockSha: exists(path.join(engineDir, 'package-lock.json')) ? sha256File(path.join(engineDir, 'package-lock.json')) : null,
    browserPath,
    cacheDir: root ? path.join(root, 'cache', 'hyperframes') : null,
    versions: { hyperframes: engine.hyperframes.version, shiki: engine.shiki.version, mermaidCli: engine.mermaid.version },
    at: new Date().toISOString(),
  };
  if (v.piper && !(profile === 'full' || v.voice)) throw new AavError('--piper goes with --voice (or --profile full).');
  if (profile === 'full' || v.voice) {
    const vs = setupVoice({ kit: kitDir({ project: v.project, global: v.global }), opts: { project: v.project, global: v.global }, piper: Boolean(v.piper), log: (m) => process.stderr.write(`aav setup: ${m}\n`) });
    steps.push(...vs.steps);
    state.voice = { dir: vs.dir, revision: vs.state.model.revision, voices: vs.state.voices, piper: Object.keys(vs.state.piper?.voices ?? {}) };
  }
  if (profile === 'full' || v.transcribe) {
    const ts = setupTranscribe({ kit: kitDir({ project: v.project, global: v.global }), opts: { project: v.project, global: v.global }, log: (m) => process.stderr.write(`aav setup: ${m}\n`) });
    steps.push(...ts.steps);
    state.transcribe = { dir: ts.dir, package: ts.state.package.version, model: ts.state.model.name };
  }
  if (profile === 'full' || v.docs) {
    const ds = setupDocs({ kit: kitDir({ project: v.project, global: v.global }), opts: { project: v.project, global: v.global }, log: (m) => process.stderr.write(`aav setup: ${m}\n`) });
    steps.push(...ds.steps);
    state.docs = { dir: ds.dir, markitdown: ds.state.markitdown };
  }
  writeJson(path.join(engineDir, '.setup.json'), state);
  const result = { status: 'done', profile, engine: engineDir, steps, versions: state.versions, browserPath };
  const text = [`Setup (${profile}) ready in ${engineDir}`, ...steps.map((s) => `  ${s.step}: ${s.status} (${s.detail})`), 'Check with: aav doctor --offline'].join('\n');
  return { result, text };
}
