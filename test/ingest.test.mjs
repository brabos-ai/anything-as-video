import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, eav, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { cleanUrl, passages, shotsFromCuts } from '../cli/src/lib/ingest.mjs';
import { speechChunks, readTranscript } from '../cli/src/lib/transcribe.mjs';
import { clipSpan, frameFor } from '../cli/src/scenes/media-clip.mjs';
import { captionCues } from '../cli/src/lib/timing.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { lintDirection } from '../cli/src/lib/direction.mjs';
import { loadTheme } from '../cli/src/lib/theme.mjs';

const KIT = path.join(ROOT, 'kit', '.eav');
const STUB = { EAV_TRANSCRIBE_STUB: '1', EAV_TRANSCRIBE_DIR: '' };
const hasFfmpeg = sh('ffmpeg', ['-version']).code === 0;
const skipE2E = process.env.EAV_SKIP_E2E === '1' ? 'EAV_SKIP_E2E=1' : !hasEngine() ? 'sem dependências de render' : false;

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** Vídeo em pé de 8 s com dois planos bem diferentes e falas (tons) separadas por pausas. */
function makeReel(dir) {
  const out = path.join(dir, 'meu reel.mov');
  const r = sh('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=360x640:d=4',
    '-f', 'lavfi', '-i', 'color=c=white:s=360x640:d=4',
    '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)*lt(mod(t,2.5),1.6)':d=8:s=44100",
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
  assert.equal(r.code, 0, r.out);
  return out;
}

function newRun() {
  const run = tmpDir('eav-ing-');
  const r = eav(['plan', 'decupar um reel', '--title', 'Teste de ingestão', '--out', run]);
  assert.equal(r.code, 0, r.out);
  return run;
}

function decupagemSpec(media) {
  const s = media.suggested;
  const clip = { ...s.scenes[0], props: { ...s.scenes[0].props, title: 'O trecho', notes: [{ at: 1, text: 'Abre com o problema' }] } };
  return {
    schemaVersion: 1,
    meta: { title: 'Decupagem de teste', language: 'pt-BR', recipe: 'decupagem' },
    format: { preset: 'landscape', fps: 24 },
    theme: 'default',
    voice: null,
    assets: s.assets,
    evidence: s.evidence,
    scenes: [
      { id: 'abre', type: 'TitleScene', duration: 2, props: { kicker: 'decupagem', title: 'Como o reel funciona' } },
      clip,
      { id: 'explica', type: 'BulletScene', duration: 4, evidenceIds: [s.evidence[0].id], narration: 'O reel abre com o problema.', props: { title: 'O que ele faz', bullets: ['Problema logo no começo'] } },
    ],
  };
}

test('planos, trechos citáveis e URL limpa', () => {
  assert.deepEqual(shotsFromCuts([0.2, 4, 4.3, 7.9], 8), [{ start: 0, end: 4 }, { start: 4, end: 8 }]);
  const segs = [
    { start: 0, end: 2, text: 'Olha só.' },
    { start: 2.2, end: 4.5, text: 'Esse atalho' },
    { start: 4.6, end: 6, text: 'busca comandos.' },
    { start: 6.5, end: 20, text: 'Fala longa demais sem ponto' },
    { start: 20.5, end: 22, text: 'Fim.' },
  ];
  const p = passages(segs, [], 22);
  assert.equal(p[0].start, 0);
  assert.equal(p[0].end, 6);
  assert.match(p[0].text, /Olha só\. Esse atalho busca comandos\./);
  assert.ok(p.every((x) => x.end - x.start <= 19.5), JSON.stringify(p));
  // tempos das falas ficam relativos ao início do trecho
  assert.equal(p[1].segments[0].start, 0);
  // sem transcrição, os trechos seguem os planos
  assert.deepEqual(passages(null, [{ start: 0, end: 3 }, { start: 3, end: 9 }], 9).map((x) => [x.start, x.end]), [[0, 9]]);
  assert.equal(cleanUrl('https://user:pw@www.youtube.com/watch?v=abc_123&t=10&si=xyz#frag'), 'https://www.youtube.com/watch?v=abc_123');
  assert.equal(cleanUrl('https://www.instagram.com/reel/XYZ/?igsh=segredo'), 'https://www.instagram.com/reel/XYZ/');
});

test('fala cortada nas pausas em blocos curtos', () => {
  const rate = 100;
  const samples = new Float32Array(30 * rate).fill(0.2);
  const chunks = speechChunks(samples, rate, [{ start: 9.5, end: 10.5 }, { start: 22, end: 22.6 }]);
  assert.ok(chunks.length >= 3, JSON.stringify(chunks));
  for (const c of chunks) assert.ok(c.end - c.start <= 12.01, JSON.stringify(c));
  assert.equal(chunks[0].start, 0);
});

test('transcrição pronta: srt, vtt e txt', () => {
  const dir = tmpDir('eav-tr-');
  fs.writeFileSync(path.join(dir, 'a.srt'), '1\n00:00:01,000 --> 00:00:02,500\nOlá <i>mundo</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nTchau\n');
  fs.writeFileSync(path.join(dir, 'b.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nOi\n');
  fs.writeFileSync(path.join(dir, 'c.txt'), 'texto corrido sem tempos');
  assert.deepEqual(readTranscript(path.join(dir, 'a.srt')).segments, [{ start: 1, end: 2.5, text: 'Olá mundo' }, { start: 3, end: 4, text: 'Tchau' }]);
  assert.deepEqual(readTranscript(path.join(dir, 'b.vtt')).segments, [{ start: 1, end: 2, text: 'Oi' }]);
  assert.equal(readTranscript(path.join(dir, 'c.txt'), { duration: 9 }).segments[0].untimed, true);
});

test('cena de trecho: duração tocada, moldura e legenda da transcrição', () => {
  const scene = { id: 'c', type: 'MediaClipScene', duration: 6, props: { media: 'm', mediaStart: 2, mediaEnd: 10, transcript: [{ start: 0.5, end: 2, text: 'uma fala curta' }, { start: 5, end: 9, text: 'fala que passa do fim' }] } };
  assert.deepEqual(clipSpan(scene, 8), { start: 2, end: 8, length: 6 });
  assert.equal(frameFor({}, { kind: 'video', width: 1080, height: 1920 }), 'phone');
  assert.equal(frameFor({}, { kind: 'video', width: 1920, height: 1080 }), 'window');
  const cues = captionCues(scene);
  assert.equal(cues[0].text, 'uma fala curta');
  assert.equal(cues[cues.length - 1].end, 6);
  // com narração na cena, a legenda volta a ser a narração
  assert.equal(captionCues({ ...scene, narration: 'Outra coisa.' })[0].text, 'Outra coisa.');
});

test('eav ingest: vídeo local vira asset com origem, transcrição, planos e folha de contato', { skip: !hasFfmpeg && 'sem ffmpeg' }, () => {
  const src = tmpDir('eav-src-');
  const reel = makeReel(src);
  const run = newRun();
  const r = eav(['ingest', reel, '--run', run, '--add-to-spec', '--json'], { env: STUB });
  // sem spec, --add-to-spec falha com mensagem clara
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /--add-to-spec precisa de/);
  const ok = eav(['ingest', reel, '--run', run, '--json'], { env: STUB });
  assert.equal(ok.code, 0, ok.out);
  const m = json(ok);
  assert.equal(m.kind, 'video');
  assert.equal(m.asset.path, 'assets/ingest/meu-reel.mp4');
  assert.equal(m.asset.width, 360);
  assert.equal(m.asset.height, 640);
  assert.equal(m.asset.hasAudio, true);
  assert.equal(m.source.origin, 'file');
  assert.equal(m.source.sha256, sha(reel));
  assert.equal(m.source.rights, 'user-provided');
  assert.equal(m.shots.length, 2, JSON.stringify(m.shots));
  assert.ok(Math.abs(m.shots[1].start - 4) < 0.2);
  assert.ok(fs.existsSync(path.join(run, m.contactSheet)));
  assert.ok(m.keyframes.length >= 2 && m.keyframes.length <= 8, JSON.stringify(m.keyframes));
  assert.ok(m.keyframes.some((k) => k.start === 0) && m.keyframes.some((k) => k.start > 3), 'um quadro de cada plano');
  assert.equal(m.transcript.engine, 'stub');
  assert.ok(fs.existsSync(path.join(run, m.transcript.srt)));
  const probe = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'json', path.join(run, m.asset.path)]).stdout);
  assert.deepEqual(probe.streams.map((s) => s.codec_name).sort(), ['aac', 'h264']);
  const sug = m.suggested;
  assert.equal(sug.assets[0].provenance, 'user');
  assert.equal(sug.scenes[0].type, 'MediaClipScene');
  assert.equal(sug.scenes[0].props.audio, 'original');
  assert.match(sug.evidence[0].ref.time, /^\d+(\.\d+)?-\d+(\.\d+)?$/);
  const materials = JSON.parse(fs.readFileSync(path.join(run, 'materials.json'), 'utf8'));
  assert.ok(materials.some((x) => x.id === 'ingest-meu-reel' && x.kind === 'media'));
  // a pasta do run é toda ignorada pelo git (o .gitignore "*" do run cobre ingest/ e assets/)
  // e o spec sugerido valida
  const spec = decupagemSpec(m);
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec, null, 2));
  const v = validateSpec(spec, { kit: KIT, runDir: run });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const d = lintDirection(spec, { kit: KIT, theme: loadTheme(KIT, 'default') });
  assert.equal(d.ok, true, JSON.stringify(d.errors));
  // --add-to-spec junta asset e evidências no spec existente
  const again = eav(['ingest', reel, '--run', run, '--name', 'reel2', '--add-to-spec', '--json'], { env: STUB });
  assert.equal(again.code, 0, again.out);
  const merged = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  assert.ok(merged.assets.some((a) => a.id === 'media-reel2'));
});

test('eav ingest: legenda pronta no lugar da transcrição; imagem; áudio com forma de onda', { skip: !hasFfmpeg && 'sem ffmpeg' }, () => {
  const src = tmpDir('eav-src-');
  const reel = makeReel(src);
  const srt = path.join(src, 'legenda.srt');
  fs.writeFileSync(srt, '1\n00:00:00,500 --> 00:00:02,000\nPrimeira frase.\n\n2\n00:00:02,500 --> 00:00:05,000\nSegunda frase.\n');
  const run = newRun();
  const a = json(eav(['ingest', reel, '--run', run, '--transcript', srt, '--json'], { env: STUB }));
  assert.equal(a.transcript.engine, 'arquivo');
  assert.equal(a.passages[0].text, 'Primeira frase. Segunda frase.');

  const png = path.join(src, 'print.png');
  assert.equal(sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x336699:s=800x600:d=1', '-frames:v', '1', png]).code, 0);
  const img = json(eav(['ingest', png, '--run', run, '--json'], { env: STUB }));
  assert.equal(img.kind, 'image');
  assert.equal(img.asset.path, 'assets/ingest/print.png');
  assert.equal(img.transcript, null);
  assert.equal(img.suggested.scenes[0].props.media, 'media-print');

  const mp3 = path.join(src, 'podcast.m4a');
  assert.equal(sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*300*t)*lt(mod(t,3),2)':d=7:s=44100", '-c:a', 'aac', mp3]).code, 0);
  const au = json(eav(['ingest', mp3, '--run', run, '--json'], { env: STUB }));
  assert.equal(au.kind, 'audio');
  assert.equal(au.asset.width, null);
  assert.ok(au.waveform && fs.existsSync(path.join(run, au.waveform.path)));
  assert.equal(au.suggested.scenes[0].props.visual, au.waveform.id);
  assert.equal(au.suggested.assets[1].provenance, 'generated');

  const bad = eav(['ingest', path.join(src, 'legenda.srt'), '--run', run]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /Formato não suportado/);
});

test('eav ingest com URL: só com --rights-confirmed e pelo yt-dlp do usuário; URL guardada sem query', { skip: (!hasFfmpeg || process.platform === 'win32') && 'sem ffmpeg ou Windows' }, () => {
  const src = tmpDir('eav-src-');
  const reel = makeReel(src);
  const run = newRun();
  const url = 'https://www.example.com/videos/reel-42?utm_source=x&token=abc';
  const refused = eav(['ingest', url, '--run', run], { env: STUB });
  assert.equal(refused.code, 1);
  assert.match(refused.out, /--rights-confirmed/);
  // sem yt-dlp no PATH, explica e não tenta baixar de outro jeito
  const noTool = eav(['ingest', url, '--run', run, '--rights-confirmed'], { env: { ...STUB, PATH: path.dirname(sh('which', ['ffmpeg']).stdout.trim()) + path.delimiter + path.dirname(process.execPath), EAV_YTDLP: '' } });
  assert.equal(noTool.code, 1, noTool.out);
  assert.match(noTool.out, /yt-dlp precisa estar instalado/);
  // yt-dlp falso: copia o vídeo local para o destino pedido
  const bin = path.join(src, 'yt-dlp');
  fs.writeFileSync(bin, `#!/bin/sh\nfor a in "$@"; do case "$prev" in -o) out="$a";; esac; prev="$a"; done\ndest=$(echo "$out" | sed 's/%(ext)s/mp4/')\ncp "${reel}" "$dest"\necho "$dest"\n`);
  fs.chmodSync(bin, 0o755);
  const r = eav(['ingest', url, '--run', run, '--rights-confirmed', '--json'], { env: { ...STUB, EAV_YTDLP: bin } });
  assert.equal(r.code, 0, r.out);
  const m = json(r);
  assert.equal(m.source.origin, 'url');
  assert.equal(m.source.url, 'https://www.example.com/videos/reel-42');
  assert.equal(m.source.rights, 'confirmed');
  assert.equal(m.source.tool, 'yt-dlp');
  assert.equal(m.suggested.assets[0].provenance, 'downloaded');
  assert.equal(fs.existsSync(path.join(run, 'ingest', m.name, 'download')), false);
  assert.ok(!fs.readFileSync(path.join(run, m.file), 'utf8').includes('token=abc'));
});

test('regras de direção da mídia: origem registrada, sem narração por cima do som original, trecho curto', () => {
  const run = tmpDir('eav-ing-');
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(run, 'assets', 'v.mp4'), 'x');
  const source = { origin: 'file', sha256: 'a'.repeat(64), rights: 'user-provided' };
  const base = (asset, scene) => ({
    schemaVersion: 1,
    meta: { title: 't', language: 'pt-BR', recipe: 'decupagem' },
    format: { preset: 'landscape' },
    assets: [{ id: 'v', path: 'assets/v.mp4', provenance: 'user', hasAudio: true, duration: 60, source, ...asset }],
    evidence: [{ id: 'e', type: 'observed', claim: 'c', ref: { material: 'v', time: '0-5' } }],
    scenes: [{ id: 's', type: 'MediaClipScene', duration: 6, evidenceIds: ['e'], props: { media: 'v', mediaStart: 0, mediaEnd: 5 }, ...scene }],
  });
  const lint = (spec) => lintDirection(spec, { kit: KIT, theme: null });
  const rules = (spec) => [...lint(spec).errors, ...lint(spec).warnings].map((x) => x.rule);
  assert.equal(validateSpec(base({}, {}), { kit: KIT, runDir: run }).ok, true);
  assert.ok(!rules(base({}, {})).includes('media-provenance'));
  assert.ok(rules(base({ source: undefined }, {})).includes('media-provenance'));
  assert.ok(rules(base({ provenance: 'downloaded' }, {})).includes('media-provenance'));
  assert.ok(!rules(base({ provenance: 'downloaded', source: { ...source, origin: 'url', url: 'https://x.com/v', rights: 'confirmed' } }, {})).includes('media-provenance'));
  assert.ok(rules(base({ provenance: 'generated' }, {})).includes('media-provenance'));
  assert.ok(rules(base({}, { narration: 'Falo por cima.' })).includes('clip-audio-narration'));
  assert.ok(!rules(base({}, { narration: 'Falo por cima.', props: { media: 'v', audio: 'muted', mediaEnd: 5 } })).includes('clip-audio-narration'));
  assert.ok(rules(base({}, { duration: 25, props: { media: 'v', mediaStart: 0, mediaEnd: 25 } })).includes('quote-length'));
  assert.ok(rules(base({}, { props: { media: 'v', frame: 'tv' } })).includes('effect-vocabulary'));
  assert.ok(rules(base({}, { evidenceIds: [] })).includes('evidence-required'));
  // sentido: fim antes do início, fim depois da mídia
  const bad = validateSpec(base({}, { props: { media: 'v', mediaStart: 4, mediaEnd: 3 } }), { kit: KIT, runDir: run });
  assert.ok(bad.errors.some((e) => e.code === 'media-end'));
  const late = validateSpec(base({}, { props: { media: 'v', mediaStart: 10, mediaEnd: 70 } }), { kit: KIT, runDir: run });
  assert.ok(late.errors.some((e) => e.code === 'media-end'));
  // schema: URL com query na origem é recusada
  const q = validateSpec(base({ provenance: 'downloaded', source: { ...source, origin: 'url', url: 'https://x.com/v?token=1' } }, {}), { kit: KIT, runDir: run });
  assert.equal(q.ok, false);
});

test('render de decupagem: trecho com som original entra na trilha, selo e legenda do trecho', { skip: skipE2E || (!hasFfmpeg && 'sem ffmpeg'), timeout: 600000 }, () => {
  const src = tmpDir('eav-src-');
  const reel = makeReel(src);
  const run = newRun();
  const m = json(eav(['ingest', reel, '--run', run, '--json'], { env: STUB }));
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(decupagemSpec(m), null, 2));
  const r = eav(['render', run, '--quality', 'draft', '--json']);
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done', r.out);
  assert.equal(res.clipAudio.length, 1);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /trecho original/);
  assert.match(html, /eav-mc-time/);
  assert.match(html, /data-media-start="0"/);
  const srt = fs.readFileSync(path.join(run, 'captions.srt'), 'utf8');
  assert.match(srt, /fala de teste 1/);
  const qa = JSON.parse(fs.readFileSync(path.join(run, 'qa', 'qa-report.json'), 'utf8'));
  const audio = qa.checks.find((c) => c.id === 'audio');
  assert.equal(audio.ok, true);
  assert.match(audio.detail, /som original/);
  assert.equal(qa.checks.find((c) => c.id === 'audio-level').ok, true);
});
