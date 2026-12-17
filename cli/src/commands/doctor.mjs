import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, exists, readJson, run as exec, which } from '../lib/util.mjs';
import { findInstall, locateSelf } from '../lib/paths.mjs';
import { verifyInstall } from '../lib/installer.mjs';
import { gitRoot, trackedFiles } from '../lib/gitignore.mjs';
import { resolveEngine, fontFiles } from '../lib/engine.mjs';
import { offlineWrapper } from '../lib/isolate.mjs';
import { renderRun } from '../lib/pipeline.mjs';
import { voiceStatus } from '../lib/voice.mjs';
import { transcribeStatus } from '../lib/transcribe.mjs';
import { docsStatus } from '../lib/docs.mjs';
import { vhsStatus } from '../adapters/terminal.mjs';

export const summary = 'Checks the environment (Node, FFmpeg, Chromium, fonts, installation, .gitignore); --offline does a test render without network';
export const usage = 'eav doctor [--offline] [--project] [--json]';
export const options = { offline: { type: 'boolean' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

const MIN_NODE = '22.19.0';

export async function run(v) {
  const checks = [];
  const add = (id, ok, detail, fix = null, required = true, version = null) => checks.push({ id, ok, required, version, detail, fix });

  const node = process.versions.node;
  add('node', compareVersions(node, MIN_NODE) >= 0, `Node ${node}`, `Install Node ${MIN_NODE} or newer.`, true, node);

  for (const bin of ['ffmpeg', 'ffprobe']) {
    const r = exec(bin, ['-version']);
    const ver = r.status === 0 ? (r.stdout.match(/version\s+(\S+)/) ?? [])[1] ?? 'ok' : null;
    add(bin, Boolean(ver), ver ? `${bin} ${ver}` : `${bin} not found`, 'Install FFmpeg (apt install ffmpeg, brew install ffmpeg or winget install ffmpeg).', true, ver);
  }

  const inst = findInstall({ project: v.project, global: v.global });
  let self = null;
  try {
    self = locateSelf();
  } catch {}
  if (inst) {
    const ver = verifyInstall(inst.layout, inst.manifest);
    add('install', true, `${inst.manifest.scope} in ${inst.layout.root} (version ${inst.manifest.version}, channel ${inst.manifest.channel}, agents ${inst.manifest.providers.join(', ')})`, null, true, inst.manifest.version);
    const changed = [...ver.missing.map((k) => `missing ${k}`), ...ver.modified.map((k) => `modified ${k}`)];
    add('install-files', changed.length === 0, changed.length ? changed.slice(0, 8).join('; ') : `${Object.keys(inst.manifest.files).length} files checked by hash`, 'eav validate --repair', true);
    const badIgnores = ver.gitignores.filter((g) => g.state !== 'ok');
    add('gitignore', badIgnores.length === 0, badIgnores.length ? badIgnores.map((g) => `${g.dir}/.gitignore ${g.state === 'missing' ? 'does not exist' : 'was modified'}`).join('; ') : `${ver.gitignores.length} .gitignore in place`, 'eav validate --repair', true);
    if (inst.layout.scope === 'project') {
      const repo = gitRoot(inst.layout.projectDir);
      if (repo) {
        const tracked = trackedFiles(repo, ver.gitignores.map((g) => g.dir));
        const track = readJson(path.join(inst.layout.root, 'config.local.json'))?.git?.track ?? [];
        const unexpected = tracked.filter((f) => !track.some((t) => f.includes(`/${t.replace(/\/+$/, '')}`)));
        const dirs = [...new Set(unexpected.map((f) => f.split('/').slice(0, f.startsWith('.eav/') ? 1 : 3).join('/')))];
        add('git-tracked', unexpected.length === 0, unexpected.length ? `${unexpected.length} eav files are already tracked by git (the .gitignore does not remove those)` : 'no eav file tracked by mistake', unexpected.length ? `git rm -r --cached ${dirs.join(' ')}   (eav does not run this for you)` : null, false);
      }
    }
  } else {
    add('install', self?.kind === 'repo', self?.kind === 'repo' ? `running from the checkout in ${self.base} (no installation)` : 'no installation found', 'Run install.sh (or install.ps1) with --providers.', true);
  }

  const engine = resolveEngine({ project: v.project, global: v.global });
  if (!engine) {
    add('engine', false, 'render dependencies not installed', 'eav setup', true);
  } else {
    add('hyperframes', Boolean(engine.hyperframes.version), `hyperframes ${engine.hyperframes.version}`, 'eav setup', true, engine.hyperframes.version);
    add('shiki', Boolean(engine.shiki.version), `shiki ${engine.shiki.version}`, 'eav setup', true, engine.shiki.version);
    add('mermaid', Boolean(engine.mermaid.version), engine.mermaid.version ? `mermaid-cli ${engine.mermaid.version} (eav diagram)` : 'mermaid-cli missing', 'eav setup', false, engine.mermaid.version);
    add('playwright', Boolean(engine.playwright.version), engine.playwright.version ? `playwright-core ${engine.playwright.version} (eav capture)` : 'playwright-core missing (eav capture does not work)', 'eav setup', false, engine.playwright.version);
    const f = fontFiles(engine);
    add('fonts', f.display.length > 0 && f.mono.length > 0, `${f.display.length + f.mono.length} local font files (Inter, JetBrains Mono)`, 'eav setup', true);
    let browser = engine.browserPath;
    if (!browser) {
      const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' };
      if (engine.cacheDir) env.HYPERFRAMES_CACHE_DIR = engine.cacheDir;
      const r = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
      const line = r.stdout.trim().split('\n').pop() ?? '';
      if (r.status === 0 && exists(line)) browser = line;
    }
    add('chromium', Boolean(browser), browser ? `chrome-headless-shell at ${browser}` : 'render Chromium not found', 'eav setup', true);
  }
  const vs = voiceStatus({ project: v.project, global: v.global });
  add('voice', vs.ready, vs.ready ? `voice ready: ${vs.detail}` : `Kokoro voice not installed (${vs.detail}); specs with voice fail at render`, 'eav setup --voice', false);
  const ts = transcribeStatus({ project: v.project, global: v.global });
  add('transcribe', ts.ready, ts.ready ? `local transcription ready: ${ts.detail} (eav ingest)` : `local transcription not installed (${ts.detail}); eav ingest works with --transcript or without transcription`, 'eav setup --transcribe', false);
  const ds = docsStatus({ project: v.project, global: v.global });
  add('docs', ds.ready, ds.ready ? `document conversion ready: ${ds.detail} (eav plan with PDF, Word, PowerPoint, Excel)` : 'document conversion not installed; eav plan still reads CSV/TSV and copies other documents as they are', 'eav setup --docs', false);
  const vh = vhsStatus();
  add('vhs', vh.ready, vh.ready ? `VHS found: ${vh.detail} (eav plan --tape)` : `VHS not found (${vh.detail}); eav plan --terminal works without it`, 'install VHS from github.com/charmbracelet/vhs (optional)', false);
  const ytdlp = which('yt-dlp');
  add('yt-dlp', true, ytdlp ? `yt-dlp at ${ytdlp} (optional: eav ingest <url> --rights-confirmed)` : 'yt-dlp is not on PATH (optional: only for eav ingest with a URL; a local file does not need it)', null, false);
  const isolation = offlineWrapper();
  add('network-isolation', Boolean(isolation), isolation ? 'can render with the network blocked (eav render --offline)' : 'this system does not allow isolating the network (the render still does not access the network by default)', null, false);

  let offline = null;
  if (v.offline) {
    const ok = checks.filter((c) => c.required).every((c) => c.ok);
    if (!ok) offline = { ok: false, detail: 'skipped the test render: fix the required items first' };
    else {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-doctor-'));
      fs.writeFileSync(path.join(tmp, 'video.spec.json'), JSON.stringify(doctorSpec(), null, 2));
      const r = await renderRun(tmp, { offline: Boolean(isolation), quality: 'draft' });
      offline = { ok: r.status === 'done', networkIsolated: r.networkIsolated, detail: r.status === 'done' ? `test render ok in ${r.renderSeconds}s${r.networkIsolated ? ' with the network blocked' : ' (network not isolated)'}` : `${r.message}: ${(r.errors ?? []).map((e) => (typeof e === 'string' ? e : e.message)).join(' | ').slice(0, 600)}`, run: tmp };
      if (r.status === 'done') fs.rmSync(tmp, { recursive: true, force: true });
    }
    add('offline-render', offline.ok, offline.detail, offline.ok ? null : 'Run "eav doctor" and fix the failing items.', true);
  }
  const failed = checks.filter((c) => c.required && !c.ok);
  const result = { status: failed.length ? 'failed' : 'done', platform: `${process.platform}-${process.arch}`, checks };
  const text = [
    failed.length ? `${failed.length} required item(s) with problems:` : 'All set to render.',
    ...checks.map((c) => `  ${c.ok ? 'ok   ' : c.required ? 'FAIL ' : 'warn '} ${c.id.padEnd(17)} ${c.detail}${!c.ok && c.fix ? `\n        how to fix: ${c.fix}` : ''}`),
  ].join('\n');
  return { result, text };
}

function doctorSpec() {
  return {
    schemaVersion: 1,
    meta: { title: 'eav doctor', language: 'en-US', recipe: 'demo' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence: [{ id: 'ev', type: 'observed', claim: 'doctor test', ref: { label: 'eav doctor' } }],
    scenes: [
      { id: 'a', type: 'TitleScene', duration: 2, props: { kicker: 'eav doctor', title: 'Test render' } },
      { id: 'b', type: 'CodeDiffScene', duration: 2, evidenceIds: ['ev'], props: { file: 'ok.js', lines: [{ type: 'add', text: "console.log('ok');" }] } },
    ],
  };
}
