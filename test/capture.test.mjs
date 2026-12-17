import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, eav, hasEngine, json, sh, tmpDir, walkFiles } from './helpers/run.mjs';
import { validateCaptureScript } from '../cli/src/lib/capture.mjs';

const KIT = path.join(ROOT, 'kit', '.eav');
const DEMO = path.join(ROOT, 'examples', 'demo-app', 'capture.json');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'capture', 'externo', 'capture.json');
const skip = process.env.EAV_SKIP_E2E === '1' ? 'EAV_SKIP_E2E=1' : !hasEngine() ? 'sem dependências de render' : false;

function newRun() {
  const run = tmpDir('eav-cap-');
  const r = eav(['plan', path.join(ROOT, 'examples', 'demo-app', 'public', 'app.js'), '--title', 'Teste de captura', '--out', run]);
  assert.equal(r.code, 0, r.out);
  // um spec mínimo para o --add-to-spec juntar os assets
  fs.copyFileSync(path.join(ROOT, 'examples', 'specs', 'valid', 'ui-mock', 'video.spec.json'), path.join(run, 'video.spec.json'));
  return run;
}

function probe(file) {
  const r = sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,pix_fmt:format=duration', '-of', 'json', file]);
  assert.equal(r.code, 0, r.out);
  return JSON.parse(r.stdout);
}

/** Pixels RGB de um recorte do PNG, via ffmpeg. */
function crop(png, { x, y, w, h }) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', `crop=${w}:${h}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(r.stdout.length, w * h * 3);
  return r.stdout;
}

test('o esquema do roteiro de captura recusa o que não faz sentido', () => {
  const base = JSON.parse(fs.readFileSync(DEMO, 'utf8'));
  assert.equal(validateCaptureScript(base, KIT).ok, true);
  const bad = [
    { ...base, steps: [{ action: 'click' }] },
    { ...base, steps: [{ action: 'fill', selector: '#x' }] },
    { ...base, steps: [{ action: 'fill', selector: '#x', value: 'a', valueEnv: 'B' }] },
    { ...base, steps: [{ action: 'teleport', selector: '#x' }] },
    { ...base, viewport: { width: 10, height: 10 } },
    { ...base, network: 'tudo' },
    { ...base, app: {} },
  ];
  for (const s of bad) assert.equal(validateCaptureScript(s, KIT).ok, false, JSON.stringify(s.steps ?? s.app ?? s.viewport ?? s.network));
});

test('eav capture recusa roteiro inválido antes de abrir o navegador', () => {
  const run = tmpDir('eav-cap-');
  const file = path.join(run, 'roteiro.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, app: { url: 'http://localhost:1/' }, steps: [{ action: 'click' }] }));
  const r = eav(['capture', file, '--run', run]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Roteiro de captura inválido/);
});

test('captura do app de exemplo: prints, gravação, caixas dos cliques e senha mascarada', { skip, timeout: 240000 }, () => {
  const run = newRun();
  // mesmo roteiro do exemplo, com a caixa do campo de senha medida no print de erro
  // (a mensagem de erro empurra o campo para baixo, então a caixa do passo de digitação não serve)
  const script = JSON.parse(fs.readFileSync(DEMO, 'utf8'));
  script.app.start.cwd = path.dirname(DEMO);
  const erroStep = script.steps.find((st) => st.action === 'screenshot' && st.id === 'erro');
  erroStep.highlight = [...(erroStep.highlight ?? []), '#senha'];
  const scriptFile = path.join(tmpDir('eav-roteiro-'), 'capture.json');
  fs.writeFileSync(scriptFile, JSON.stringify(script));
  const r = eav(['capture', scriptFile, '--run', run, '--add-to-spec', '--json']);
  assert.equal(r.code, 0, r.out);
  const cap = json(r);
  assert.equal(cap.status, 'done');
  assert.deepEqual(cap.screenshots.map((s) => s.asset), ['cadastro-inicio', 'cadastro-erro', 'cadastro-sucesso']);
  for (const s of cap.screenshots) assert.ok(fs.existsSync(path.join(run, s.path)), s.path);
  assert.equal(cap.media.width, 1920);
  assert.equal(cap.media.height, 1080);

  // gravação: h264, 1920x1080, com duração
  const rec = probe(path.join(run, cap.recording.path));
  assert.equal(rec.streams[0].codec_name, 'h264');
  assert.equal(rec.streams[0].pix_fmt, 'yuv420p');
  assert.equal(rec.streams[0].width, 1920);
  assert.ok(Number(rec.format.duration) > 5);

  // cada clique tem caixa e tempo dentro da gravação
  const clicks = cap.steps.filter((s) => s.action === 'click');
  assert.equal(clicks.length, 2);
  for (const c of clicks) {
    assert.ok(c.box && c.box.w > 0 && c.box.h > 0, JSON.stringify(c));
    assert.ok(c.t > 0 && c.t < cap.recording.duration, JSON.stringify(c));
  }
  const tempos = cap.steps.map((s) => s.t);
  assert.deepEqual([...tempos].sort((a, b) => a - b), tempos);

  // a senha de teste não sai em nenhum arquivo do run
  const secret = 'senha-de-teste-123';
  for (const f of walkFiles(run)) assert.ok(!fs.readFileSync(f).includes(secret), `senha em ${f}`);
  assert.ok(cap.masked.includes('input[type="password"]'));

  // o campo de senha sai coberto: no print de erro, a caixa do campo não tem os pontos pretos da senha
  const erroShot = cap.screenshots.find((s) => s.id === 'erro');
  const senha = erroShot.highlights.find((h) => h.selector === '#senha');
  assert.ok(senha, 'caixa do campo de senha no print de erro');
  const erro = path.join(run, erroShot.path);
  const b = senha.box;
  const px = crop(erro, { x: Math.round(b.x + b.w * 0.1), y: Math.round(b.y + b.h * 0.3), w: Math.round(b.w * 0.6), h: Math.round(b.h * 0.4) });
  let dark = 0;
  for (let i = 0; i < px.length; i += 3) if (px[i] + px[i + 1] + px[i + 2] < 150) dark++;
  assert.equal(dark, 0, 'pixels escuros dentro do campo de senha');

  // evidências e assets entraram no spec, marcados como captura real
  const spec = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  const gravacao = spec.assets.find((a) => a.id === 'cadastro-gravacao');
  assert.equal(gravacao.provenance, 'captured');
  assert.notEqual(gravacao.simulated, true);
  assert.ok(spec.evidence.some((e) => e.type === 'observed' && /^gravação de localhost\//.test(e.ref.label)));
  assert.ok(!/localhost:\d+|127\.0\.0\.1:\d+/.test(JSON.stringify(spec.evidence)), 'porta nas evidências');
  const materials = JSON.parse(fs.readFileSync(path.join(run, 'materials.json'), 'utf8'));
  assert.ok(JSON.stringify(materials).includes('capture'));

  // a cena sugerida da gravação vira vídeo de verdade na composição, com selo de captura real
  const fluxo = cap.suggested.scenes.find((sc) => sc.props.media === 'cadastro-gravacao');
  assert.ok(fluxo, 'cena sugerida para a gravação');
  spec.assets = spec.assets.filter((a) => a.id !== 'tela-mock');
  spec.scenes = [spec.scenes[0], fluxo];
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec, null, 2));
  const v = eav(['spec', 'validate', run]);
  assert.equal(v.code, 0, v.out);
  const c = eav(['compose', run, '--json']);
  assert.equal(c.code, 0, c.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /<video[^>]*data-media-start="[\d.]+"/);
  assert.match(html, /captura real/);
  assert.doesNotMatch(html, /eav-badge[^"]*"[^>]*>simulação/);
  const poster = html.match(/src="(assets\/[^"]*poster[^"]*\.jpg)"/);
  assert.ok(poster && fs.existsSync(path.join(run, 'composition', poster[1])), 'pôster da gravação');
});

test('captura bloqueia rede externa, mascara [data-eav-mask] e funciona sem gravação', { skip, timeout: 180000 }, () => {
  const run = newRun();
  const r = eav(['capture', FIXTURE, '--run', run, '--no-record', '--json']);
  assert.equal(r.code, 0, r.out);
  const cap = json(r);
  assert.equal(cap.recording, null);
  assert.deepEqual(cap.network.blocked.map((b) => b.host), ['example.com']);
  const shot = path.join(run, cap.screenshots[0].path);
  // o campo marcado não mostra o texto: a área do input fica sem preto
  const px = crop(shot, { x: 50, y: 130, w: 380, h: 40 });
  let dark = 0;
  for (let i = 0; i < px.length; i += 3) if (px[i] + px[i + 1] + px[i + 2] < 150) dark++;
  assert.equal(dark, 0, 'texto do campo mascarado apareceu');
  assert.ok(!fs.readFileSync(path.join(run, 'capture', 'externo', 'capture.json'), 'utf8').includes('VALOR-VISIVEL'));
});

test('captura que falha aponta o passo e guarda a tela do momento', { skip, timeout: 180000 }, () => {
  const run = newRun();
  const script = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  script.app.start.args = [path.join(ROOT, 'examples', 'demo-app', 'server.mjs'), path.join(path.dirname(FIXTURE), 'public')];
  script.steps = [{ action: 'goto', url: '/' }, { action: 'waitFor', selector: '#nao-existe', timeoutMs: 1500 }];
  const file = path.join(run, 'falha.json');
  fs.writeFileSync(file, JSON.stringify(script));
  const r = eav(['capture', file, '--run', run, '--no-record', '--json']);
  assert.equal(r.code, 1, r.out);
  const cap = json(r);
  assert.equal(cap.status, 'failed');
  assert.equal(cap.failure.step, 1);
  assert.equal(cap.failure.selector, '#nao-existe');
  assert.ok(fs.existsSync(path.join(run, cap.failure.screenshot)), cap.failure.screenshot);
});

test('UIDemoScene com tela simulada leva o selo de simulação, não o de captura', { skip }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'ui-mock'));
  const c = eav(['compose', run, '--json']);
  assert.equal(c.code, 0, c.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /simulação/);
  assert.doesNotMatch(html, /captura real/);
  assert.match(html, /exemplo\.local\/cadastro/);
});
