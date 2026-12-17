import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, readJson, run as exec, sha256File, which, writeJson } from '../lib/util.mjs';
import { findInstall, locateSelf } from '../lib/paths.mjs';
import { describeEngine, hyperframesEnv } from '../lib/engine.mjs';
import { setupVoice } from '../lib/voice.mjs';
import { setupTranscribe } from '../lib/transcribe.mjs';
import { kitDir } from '../lib/paths.mjs';

export const summary = 'Baixa e fixa as dependências de render (npm ci com lock + Chromium) num cache local';
export const usage = 'eav setup [--profile minimal|full] [--voice] [--transcribe] [--skip-browser] [--project] [--json]';
export const details = 'Lê deps/deps.lock.json e recusa um engine/package-lock.json com hash diferente. Com --voice (ou --profile full), instala também a voz Kokoro: Python com hashes fixos e o modelo Kokoro (release do kokoro-onnx no GitHub; Hugging Face como alternativa). Com --transcribe (ou --profile full), instala a transcrição local do eav ingest: sherpa-onnx-node pelo package-lock do kit e o modelo Whisper small em ONNX (release asr-models do sherpa-onnx no GitHub, sha256 fixo; EAV_TRANSCRIBE_MODEL=base baixa o modelo menor). Depois do setup, o render, a narração e a transcrição funcionam sem rede.';
export const options = {
  profile: { type: 'string', env: 'EAV_SETUP_PROFILE' },
  skipBrowser: { type: 'boolean' },
  voice: { type: 'boolean' },
  transcribe: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v) {
  const profile = v.profile ?? 'minimal';
  if (!['minimal', 'full'].includes(profile)) throw new EavError('--profile aceita minimal ou full.');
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
      throw new EavError('engine/package-lock.json não confere com deps/deps.lock.json.', { hint: 'Rode "eav validate --repair" ou "eav update" para restaurar o kit.' });
    }
    const state = readJson(path.join(engineDir, '.setup.json')) ?? {};
    const installed = exists(path.join(engineDir, 'node_modules', 'hyperframes', 'package.json'));
    if (installed && state.lockSha === got) steps.push({ step: 'engine', status: 'skipped', detail: 'já instalado com este lock' });
    else {
      const npm = which('npm');
      if (!npm) throw new EavError('O setup precisa de npm para instalar as dependências fixadas.', { hint: 'Instale o Node 22.19+ com npm.' });
      const r = exec('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], {
        cwd: engineDir,
        env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1', PUPPETEER_SKIP_CHROMIUM_DOWNLOAD: '1' },
        shell: process.platform === 'win32',
      });
      if (r.status !== 0) throw new EavError(`npm ci falhou: ${(r.stderr || r.stdout).slice(-1200)}`);
      steps.push({ step: 'engine', status: 'done', detail: 'npm ci com versões fixadas' });
    }
    fs.mkdirSync(path.join(root, 'cache', 'hyperframes'), { recursive: true, mode: 0o700 });
  } else {
    const self = locateSelf();
    if (self.kind !== 'repo') throw new EavError('Nenhuma instalação encontrada.', { hint: 'Instale primeiro com install.sh/install.ps1.' });
    engineDir = self.base;
    if (!exists(path.join(engineDir, 'node_modules', 'hyperframes'))) throw new EavError('No repositório, rode "npm install" antes do setup.');
    steps.push({ step: 'engine', status: 'skipped', detail: 'checkout do repositório: usa o node_modules do repo' });
  }
  const engine = describeEngine(engineDir, root);
  let browserPath = null;
  if (!v.skipBrowser) {
    const env = hyperframesEnv(engine);
    delete env.HYPERFRAMES_BROWSER_PATH;
    const ens = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'ensure'], { env });
    if (ens.status !== 0) throw new EavError(`hyperframes browser ensure falhou: ${(ens.stderr || ens.stdout).slice(-800)}`);
    const p = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
    browserPath = p.stdout.trim().split('\n').filter((l) => l.startsWith('/') || /^[A-Za-z]:\\/.test(l)).pop() ?? null;
    steps.push({ step: 'chrome', status: 'done', detail: browserPath ?? 'baixado' });
  }
  const state = {
    profile,
    lockSha: exists(path.join(engineDir, 'package-lock.json')) ? sha256File(path.join(engineDir, 'package-lock.json')) : null,
    browserPath,
    cacheDir: root ? path.join(root, 'cache', 'hyperframes') : null,
    versions: { hyperframes: engine.hyperframes.version, shiki: engine.shiki.version, mermaidCli: engine.mermaid.version },
    at: new Date().toISOString(),
  };
  if (profile === 'full' || v.voice) {
    const vs = setupVoice({ kit: kitDir({ project: v.project, global: v.global }), opts: { project: v.project, global: v.global }, log: (m) => process.stderr.write(`eav setup: ${m}\n`) });
    steps.push(...vs.steps);
    state.voice = { dir: vs.dir, revision: vs.state.model.revision, voices: vs.state.voices };
  }
  if (profile === 'full' || v.transcribe) {
    const ts = setupTranscribe({ kit: kitDir({ project: v.project, global: v.global }), opts: { project: v.project, global: v.global }, log: (m) => process.stderr.write(`eav setup: ${m}\n`) });
    steps.push(...ts.steps);
    state.transcribe = { dir: ts.dir, package: ts.state.package.version, model: ts.state.model.name };
  }
  writeJson(path.join(engineDir, '.setup.json'), state);
  const result = { status: 'done', profile, engine: engineDir, steps, versions: state.versions, browserPath };
  const text = [`Setup (${profile}) pronto em ${engineDir}`, ...steps.map((s) => `  ${s.step}: ${s.status} (${s.detail})`), 'Confira com: eav doctor --offline'].join('\n');
  return { result, text };
}
