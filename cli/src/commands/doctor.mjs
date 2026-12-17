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

export const summary = 'Confere o ambiente (Node, FFmpeg, Chromium, fontes, instalação, .gitignore); --offline faz um render de teste sem rede';
export const usage = 'eav doctor [--offline] [--project] [--json]';
export const options = { offline: { type: 'boolean' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

const MIN_NODE = '22.19.0';

export async function run(v) {
  const checks = [];
  const add = (id, ok, detail, fix = null, required = true, version = null) => checks.push({ id, ok, required, version, detail, fix });

  const node = process.versions.node;
  add('node', compareVersions(node, MIN_NODE) >= 0, `Node ${node}`, `Instale o Node ${MIN_NODE} ou mais novo.`, true, node);

  for (const bin of ['ffmpeg', 'ffprobe']) {
    const r = exec(bin, ['-version']);
    const ver = r.status === 0 ? (r.stdout.match(/version\s+(\S+)/) ?? [])[1] ?? 'ok' : null;
    add(bin, Boolean(ver), ver ? `${bin} ${ver}` : `${bin} não encontrado`, 'Instale o FFmpeg (apt install ffmpeg, brew install ffmpeg ou winget install ffmpeg).', true, ver);
  }

  const inst = findInstall({ project: v.project, global: v.global });
  let self = null;
  try {
    self = locateSelf();
  } catch {}
  if (inst) {
    const ver = verifyInstall(inst.layout, inst.manifest);
    add('install', true, `${inst.manifest.scope} em ${inst.layout.root} (versão ${inst.manifest.version}, canal ${inst.manifest.channel}, agentes ${inst.manifest.providers.join(', ')})`, null, true, inst.manifest.version);
    const changed = [...ver.missing.map((k) => `faltando ${k}`), ...ver.modified.map((k) => `alterado ${k}`)];
    add('install-files', changed.length === 0, changed.length ? changed.slice(0, 8).join('; ') : `${Object.keys(inst.manifest.files).length} arquivos conferidos pelo hash`, 'eav validate --repair', true);
    const badIgnores = ver.gitignores.filter((g) => g.state !== 'ok');
    add('gitignore', badIgnores.length === 0, badIgnores.length ? badIgnores.map((g) => `${g.dir}/.gitignore ${g.state === 'missing' ? 'não existe' : 'foi alterado'}`).join('; ') : `${ver.gitignores.length} .gitignore no lugar`, 'eav validate --repair', true);
    if (inst.layout.scope === 'project') {
      const repo = gitRoot(inst.layout.projectDir);
      if (repo) {
        const tracked = trackedFiles(repo, ver.gitignores.map((g) => g.dir));
        const track = readJson(path.join(inst.layout.root, 'config.local.json'))?.git?.track ?? [];
        const unexpected = tracked.filter((f) => !track.some((t) => f.includes(`/${t.replace(/\/+$/, '')}`)));
        const dirs = [...new Set(unexpected.map((f) => f.split('/').slice(0, f.startsWith('.eav/') ? 1 : 3).join('/')))];
        add('git-tracked', unexpected.length === 0, unexpected.length ? `${unexpected.length} arquivos do eav já estão versionados no git (o .gitignore não tira esses)` : 'nenhum arquivo do eav versionado por engano', unexpected.length ? `git rm -r --cached ${dirs.join(' ')}   (o eav não roda isso por você)` : null, false);
      }
    }
  } else {
    add('install', self?.kind === 'repo', self?.kind === 'repo' ? `rodando do checkout em ${self.base} (sem instalação)` : 'nenhuma instalação encontrada', 'Rode install.sh (ou install.ps1) com --providers.', true);
  }

  const engine = resolveEngine({ project: v.project, global: v.global });
  if (!engine) {
    add('engine', false, 'dependências de render não instaladas', 'eav setup', true);
  } else {
    add('hyperframes', Boolean(engine.hyperframes.version), `hyperframes ${engine.hyperframes.version}`, 'eav setup', true, engine.hyperframes.version);
    add('shiki', Boolean(engine.shiki.version), `shiki ${engine.shiki.version}`, 'eav setup', true, engine.shiki.version);
    add('mermaid', Boolean(engine.mermaid.version), engine.mermaid.version ? `mermaid-cli ${engine.mermaid.version} (eav diagram)` : 'mermaid-cli ausente', 'eav setup', false, engine.mermaid.version);
    add('playwright', Boolean(engine.playwright.version), engine.playwright.version ? `playwright-core ${engine.playwright.version} (eav capture)` : 'playwright-core ausente (eav capture não funciona)', 'eav setup', false, engine.playwright.version);
    const f = fontFiles(engine);
    add('fonts', f.display.length > 0 && f.mono.length > 0, `${f.display.length + f.mono.length} arquivos de fonte locais (Inter, JetBrains Mono)`, 'eav setup', true);
    let browser = engine.browserPath;
    if (!browser) {
      const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' };
      if (engine.cacheDir) env.HYPERFRAMES_CACHE_DIR = engine.cacheDir;
      const r = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
      const line = r.stdout.trim().split('\n').pop() ?? '';
      if (r.status === 0 && exists(line)) browser = line;
    }
    add('chromium', Boolean(browser), browser ? `chrome-headless-shell em ${browser}` : 'Chromium do render não encontrado', 'eav setup', true);
  }
  const vs = voiceStatus({ project: v.project, global: v.global });
  add('voice', vs.ready, vs.ready ? `voz pronta: ${vs.detail}` : `voz Kokoro não instalada (${vs.detail}); specs com voice falham no render`, 'eav setup --voice', false);
  const ts = transcribeStatus({ project: v.project, global: v.global });
  add('transcribe', ts.ready, ts.ready ? `transcrição local pronta: ${ts.detail} (eav ingest)` : `transcrição local não instalada (${ts.detail}); eav ingest funciona com --transcript ou sem transcrição`, 'eav setup --transcribe', false);
  const ytdlp = which('yt-dlp');
  add('yt-dlp', true, ytdlp ? `yt-dlp em ${ytdlp} (opcional: eav ingest <url> --rights-confirmed)` : 'yt-dlp não está no PATH (opcional: só para eav ingest com URL; arquivo local não precisa)', null, false);
  const isolation = offlineWrapper();
  add('network-isolation', Boolean(isolation), isolation ? 'dá para renderizar com a rede bloqueada (eav render --offline)' : 'este sistema não permite isolar a rede (o render continua sem acessar a rede por padrão)', null, false);

  let offline = null;
  if (v.offline) {
    const ok = checks.filter((c) => c.required).every((c) => c.ok);
    if (!ok) offline = { ok: false, detail: 'pulei o render de teste: corrija os itens obrigatórios primeiro' };
    else {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-doctor-'));
      fs.writeFileSync(path.join(tmp, 'video.spec.json'), JSON.stringify(doctorSpec(), null, 2));
      const r = await renderRun(tmp, { offline: Boolean(isolation), quality: 'draft' });
      offline = { ok: r.status === 'done', networkIsolated: r.networkIsolated, detail: r.status === 'done' ? `render de teste ok em ${r.renderSeconds}s${r.networkIsolated ? ' com a rede bloqueada' : ' (sem isolar a rede)'}` : `${r.message}: ${(r.errors ?? []).map((e) => (typeof e === 'string' ? e : e.message)).join(' | ').slice(0, 600)}`, run: tmp };
      if (r.status === 'done') fs.rmSync(tmp, { recursive: true, force: true });
    }
    add('offline-render', offline.ok, offline.detail, offline.ok ? null : 'Rode "eav doctor" e corrija os itens com falha.', true);
  }
  const failed = checks.filter((c) => c.required && !c.ok);
  const result = { status: failed.length ? 'failed' : 'done', platform: `${process.platform}-${process.arch}`, checks };
  const text = [
    failed.length ? `${failed.length} item(ns) obrigatório(s) com problema:` : 'Tudo certo para renderizar.',
    ...checks.map((c) => `  ${c.ok ? 'ok   ' : c.required ? 'FALHA' : 'aviso'} ${c.id.padEnd(17)} ${c.detail}${!c.ok && c.fix ? `\n        como resolver: ${c.fix}` : ''}`),
  ].join('\n');
  return { result, text };
}

function doctorSpec() {
  return {
    schemaVersion: 1,
    meta: { title: 'eav doctor', language: 'pt-BR', recipe: 'demonstracao' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence: [{ id: 'ev', type: 'observed', claim: 'teste do doctor', ref: { label: 'eav doctor' } }],
    scenes: [
      { id: 'a', type: 'TitleScene', duration: 2, props: { kicker: 'eav doctor', title: 'Render de teste' } },
      { id: 'b', type: 'CodeDiffScene', duration: 2, evidenceIds: ['ev'], props: { file: 'ok.js', lines: [{ type: 'add', text: "console.log('ok');" }] } },
    ],
  };
}
