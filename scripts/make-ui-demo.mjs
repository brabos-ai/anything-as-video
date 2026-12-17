// Gera o vídeo de demonstração da fase 3 com telas reais, passando pelo fluxo da sessão de planejamento:
// eav plan (materiais) -> eav capture --add-to-spec (app de exemplo rodando) -> cenas a partir do capture.json
// -> eav spec validate -> eav render --offline.
// Uso: node scripts/make-ui-demo.mjs [pasta-de-saida] [--quality draft|looks|delivery] [--no-offline] [--no-voice]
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
eav('plan', path.join(APP, 'public', 'app.js'), '--title', 'Cadastro do Pomar valida o e-mail', '--out', out);

// Esqueleto do spec escrito pelo agente; a captura junta os assets e as evidências observadas.
const specFile = path.join(out, 'video.spec.json');
const spec = {
  $schema: 'https://everything-as-video/schemas/video.spec.schema.json',
  schemaVersion: 1,
  meta: {
    title: 'Cadastro do Pomar valida o e-mail',
    language: 'pt-BR',
    audience: 'quem testa ou mantém o cadastro',
    recipe: 'demonstracao',
    recipeReason: 'Mostrar o sistema rodando: o fluxo de cadastro com erro e correção, com telas reais capturadas do app de exemplo.',
    sources: [{ kind: 'app local', ref: 'examples/demo-app', note: 'app de exemplo rodando em localhost, dados fictícios' }],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: voice ? { engine: 'kokoro', voice: 'pf_dora', speed: 1 } : null,
  assets: [],
  evidence: [
    {
      id: 'ev-codigo-email',
      type: 'code',
      claim: 'O navegador confere o formato do e-mail antes de enviar o cadastro',
      ref: { path: 'examples/demo-app/public/app.js', lines: '13-18', label: 'public/app.js:13-18' },
    },
  ],
  scenes: [],
};
fs.writeFileSync(specFile, JSON.stringify(spec, null, 2) + '\n');
eav('capture', path.join(APP, 'capture.json'), '--run', out, '--add-to-spec');

// O agente lê o capture.json e escolhe os trechos da gravação.
const cap = JSON.parse(fs.readFileSync(path.join(out, 'capture', 'cadastro', 'capture.json'), 'utf8'));
const step = (label) => {
  const s = cap.steps.find((x) => x.label === label);
  if (!s) throw new Error(`passo "${label}" não está no capture.json`);
  return s;
};
const rec = cap.recording.asset;
const s1 = r2(step('Nome').t - 0.4);
const e1 = r2(cap.steps.find((x) => x.id === 'correcao').t);
const s2 = r2(e1 - 0.2);
const e2 = r2(Math.min(cap.recording.duration, step('Conta criada').t + 3.2));
const at = (s, start) => r2(s.t - start);
const merged = JSON.parse(fs.readFileSync(specFile, 'utf8'));
merged.scenes = [
  {
    id: 'abertura',
    type: 'TitleScene',
    duration: 4,
    transitionIn: 'fade',
    narration: 'Vamos ver o cadastro do Pomar funcionando de verdade.',
    props: { kicker: 'Demonstração', title: 'Cadastro do Pomar valida o e-mail', subtitle: 'Telas reais capturadas do app de exemplo' },
  },
  {
    id: 'tela-inicial',
    type: 'UIDemoScene',
    duration: 6,
    narration: 'Esta é a tela de cadastro, rodando no computador local com dados fictícios.',
    evidenceIds: ['ev-cadastro-inicio'],
    props: {
      media: 'cadastro-inicio',
      frame: 'browser',
      url: cap.screenshots[0].url,
      highlights: [{ at: 1.2, until: 5, box: cap.screenshots[0].highlights[0].box, kind: 'box', label: 'Formulário' }],
    },
  },
  {
    id: 'erro-email',
    type: 'UIDemoScene',
    duration: r2(e1 - s1),
    narration: 'Um e-mail sem domínio e uma senha de teste, que fica mascarada. No clique, o erro aparece na hora.',
    evidenceIds: ['ev-cadastro-gravacao', 'ev-codigo-email'],
    props: {
      media: rec,
      mediaStart: s1,
      frame: 'browser',
      url: cap.app.url,
      highlights: [
        { at: at(step('E-mail sem domínio'), s1), until: at(step('Senha de teste'), s1), box: step('E-mail sem domínio').box, kind: 'box', label: 'E-mail sem domínio' },
        { at: at(step('Senha de teste'), s1), until: at(step('Criar conta'), s1), box: step('Senha de teste').box, kind: 'box', label: 'Senha mascarada' },
        { at: at(step('Criar conta'), s1), box: step('Criar conta').box, kind: 'click' },
      ],
      zoom: [{ at: r2(at(step('Erro no e-mail'), s1) + 0.2), until: r2(e1 - s1 - 0.3), box: step('Erro no e-mail').box }],
    },
  },
  {
    id: 'correcao',
    type: 'UIDemoScene',
    duration: r2(e2 - s2),
    narration: 'Com o domínio corrigido, o mesmo clique cria a conta.',
    evidenceIds: ['ev-cadastro-gravacao', 'ev-cadastro-sucesso'],
    props: {
      media: rec,
      mediaStart: s2,
      frame: 'browser',
      url: cap.app.url,
      highlights: [
        { at: at(step('E-mail corrigido'), s2), until: at(step('Criar conta de novo'), s2), box: step('E-mail corrigido').box, kind: 'box', label: 'E-mail corrigido' },
        { at: at(step('Criar conta de novo'), s2), box: step('Criar conta de novo').box, kind: 'click' },
        { at: r2(at(step('Conta criada'), s2) + 0.3), box: cap.screenshots.find((x) => x.id === 'sucesso').highlights[0].box, kind: 'box', label: 'Confirmação' },
      ],
    },
  },
  {
    id: 'resultado',
    type: 'ResultScene',
    duration: 8.5,
    transitionIn: 'fade',
    narration: 'O e-mail incompleto para no navegador, a senha não aparece em nenhum quadro, e o cadastro termina depois da correção.',
    evidenceIds: ['ev-cadastro-erro', 'ev-codigo-email', 'ev-cadastro-sucesso'],
    props: {
      title: 'O que a captura mostrou',
      points: ['E-mail sem domínio barrado na hora', 'Senha mascarada em todos os quadros', 'Conta criada depois da correção'],
    },
  },
];
fs.writeFileSync(specFile, JSON.stringify(merged, null, 2) + '\n');
eav('spec', 'validate', out);
eav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []), ...(voice ? [] : ['--no-voice']));
console.log(`\nDemo pronta em ${path.join(out, 'video.mp4')}`);
