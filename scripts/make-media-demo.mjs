// Gera o vídeo de demonstração da fase 4 (mídia como entrada), pelo fluxo da sessão de planejamento:
// 1. cria um reel de exemplo (vertical, narrado, feito pelo próprio eav, conteúdo nosso);
// 2. eav plan + eav ingest do reel (transcrição local, cortes, quadros, trechos);
// 3. decupagem: cada trecho citado com o som original e explicado em seguida, voz pf_dora;
// 4. eav spec validate + eav render --offline.
// Precisa de `eav setup --voice` e `eav setup --transcribe` (ou --transcript com a legenda do reel).
// Uso: node scripts/make-media-demo.mjs [pasta-de-saida] [--quality draft|looks|delivery] [--no-offline] [--transcript legenda.srt]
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
const reelRun = path.join(out, 'reel-de-exemplo');
const run = path.join(out, 'decupagem');
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const r2 = (x) => Math.round(x * 100) / 100;
const write = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, '.gitignore'), '*\n');

// 1. O reel de exemplo: quatro planos curtos, narrados com outra voz (pm_alex).
const roteiro = [
  { id: 'gancho', type: 'TitleScene', narration: 'Três dicas para revisar um pull request mais rápido.', props: { kicker: 'Revisão de código', title: '3 dicas para revisar um PR' } },
  { id: 'dica-1', type: 'BulletScene', narration: 'Primeira dica: leia a descrição antes do código. Ela conta o que mudou e por quê.', props: { title: '1. Leia a descrição', bullets: ['O que mudou', 'Por que mudou'] } },
  { id: 'dica-2', type: 'BulletScene', narration: 'Segunda dica: comece pelos testes. Eles mostram o comportamento esperado.', props: { title: '2. Comece pelos testes', bullets: ['Comportamento esperado'] } },
  { id: 'dica-3', type: 'BulletScene', narration: 'Terceira dica: em cada comentário, sugira a correção, não aponte só o problema.', props: { title: '3. Sugira a correção', bullets: ['Não só o problema'] } },
];
eav('plan', 'Reel de exemplo com três dicas de revisão de código', '--title', 'Reel de exemplo', '--out', reelRun);
write(path.join(reelRun, 'video.spec.json'), {
  schemaVersion: 1,
  meta: {
    title: '3 dicas para revisar um PR',
    language: 'pt-BR',
    recipe: 'explainer',
    recipeReason: 'Reel de exemplo criado para a demonstração da fase 4; o conteúdo é nosso.',
    sources: [{ kind: 'roteiro', ref: 'scripts/make-media-demo.mjs', note: 'texto escrito para o exemplo' }],
  },
  format: { preset: 'vertical', fps: 30 },
  theme: 'default',
  voice: { engine: 'kokoro', voice: 'pm_alex', speed: 1.05 },
  assets: [],
  evidence: [{ id: 'ev-roteiro', type: 'inference', claim: 'Dicas escritas para o reel de exemplo', ref: { path: 'scripts/make-media-demo.mjs', label: 'roteiro do reel' } }],
  scenes: roteiro.map((s, i) => ({ ...s, duration: 4, ...(i ? { evidenceIds: ['ev-roteiro'] } : {}) })),
});
eav('render', reelRun, '--quality', 'looks', ...(offline ? ['--offline'] : []));
const reel = path.join(out, 'reel-3-dicas.mp4');
fs.copyFileSync(path.join(reelRun, 'video.mp4'), reel);

// 2. A decupagem começa como começaria com um reel recebido: plan, depois ingest.
eav('plan', reel, 'Explique como esse reel prende a atenção, citando os trechos', '--title', 'Como um reel de dicas prende a atenção', '--out', run);
eav('ingest', reel, '--run', run, '--name', 'reel-dicas', ...(transcript ? ['--transcript', transcript] : []));
const media = JSON.parse(fs.readFileSync(path.join(run, 'ingest', 'reel-dicas', 'media.json'), 'utf8'));
// A transcrição automática erra termo técnico e uma palavra ou outra. O agente confere ouvindo o trecho
// e corrige o texto que vai para a tela; o media.json guarda o que o Whisper ouviu.
const fixes = [
  [/pool\s*requeste?s?|pul\s*request/gi, 'pull request'],
  [/\blei a descri/gi, 'leia a descri'],
  [/\bsurgir a corre[cç][aã]o/gi, 'sugira a correção,'],
  [/\bpor que\?/gi, 'por quê.'],
  [/^eles /, 'Eles '],
  [/(Primeira|Segunda|Terceira) dica,/g, '$1 dica:'],
];
const fix = (t) => fixes.reduce((acc, [re, to]) => acc.replace(re, to), t);
const raw = media.transcript ? JSON.parse(fs.readFileSync(path.join(run, media.transcript.file), 'utf8')).segments : [];
const segs = raw.map((s) => ({ ...s, text: fix(s.text) }));
if (!segs.length) {
  console.error('A transcrição do reel veio vazia. Rode "eav setup --transcribe" ou passe --transcript com a legenda.');
  process.exit(1);
}

// O agente lê a transcrição e acha onde cada parte começa.
const norm = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const marks = [/dicas para/, /primeira/, /segunda/, /terceira/].map((re) => segs.findIndex((s) => re.test(norm(s.text))));
if (marks.some((i) => i < 0)) {
  console.error('Não achei as quatro partes na transcrição:\n' + segs.map((s) => `${s.start}-${s.end} ${s.text}`).join('\n'));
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
  id: `ev-trecho-${k + 1}`,
  type: 'observed',
  claim: `No trecho ${clock(p.start)} a ${clock(p.end)}, o reel diz: "${p.text}"`,
  ref: { material: 'ingest-reel-dicas', time: `${p.start}-${p.end}`, label: 'reel-3-dicas.mp4' },
}));
const clip = (k, notes) => ({
  id: `trecho-${k + 1}`,
  type: 'MediaClipScene',
  duration: r2(parts[k].end - parts[k].start + 0.4),
  evidenceIds: [evidence[k].id],
  props: {
    title: k === 0 ? 'O gancho' : `Dica ${k}`,
    media: asset.id,
    mediaStart: parts[k].start,
    mediaEnd: parts[k].end,
    audio: 'original',
    frame: 'auto',
    notes,
    transcript: parts[k].transcript,
  },
});

// 3. O spec da decupagem: trecho, pausa, explicação.
const specFile = path.join(run, 'video.spec.json');
write(specFile, {
  schemaVersion: 1,
  meta: {
    title: 'Como um reel de dicas prende a atenção',
    language: 'pt-BR',
    audience: 'quem grava vídeos curtos',
    recipe: 'decupagem',
    recipeReason: 'A entrada é um reel: cada trecho é citado com o som original e a mecânica é explicada em seguida.',
    sources: [{ kind: 'mídia', ref: 'ingest/reel-dicas/media.json', note: 'reel de exemplo ingerido com eav ingest' }],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: { engine: 'kokoro', voice: 'pf_dora', speed: 1 },
  assets: media.suggested.assets,
  evidence,
  scenes: [
    {
      id: 'abertura',
      type: 'TitleScene',
      duration: 5.5,
      transitionIn: 'fade',
      narration: `Um reel de ${Math.round(asset.duration)} segundos que prende até o fim. Vamos ver como.`,
      props: { kicker: 'Decupagem', title: 'Como um reel de dicas prende a atenção', subtitle: 'Trechos originais, com o som do vídeo' },
    },
    clip(0, [{ at: 0.6, text: 'Número na promessa' }, { at: 1.8, text: 'Tema no primeiro segundo' }]),
    {
      id: 'explica-gancho',
      type: 'BulletScene',
      duration: 8,
      narration: 'O gancho promete um número exato de dicas. Quem assiste sabe quanto vai investir e espera a terceira.',
      evidenceIds: [evidence[0].id],
      props: { title: 'Por que o gancho funciona', bullets: ['Promessa com número', 'Assunto dito de cara'] },
    },
    clip(1, [{ at: 0.5, text: 'A dica vem numerada' }, { at: 2.4, text: 'O motivo vem junto' }]),
    {
      id: 'explica-dica-1',
      type: 'BulletScene',
      duration: 9,
      narration: 'Cada dica abre com o número e fecha com o motivo. A pessoa sabe onde está e por que aquilo importa.',
      evidenceIds: [evidence[1].id],
      props: { title: 'Ordem e motivo', bullets: ['Número marca o progresso', 'Motivo na mesma frase'] },
    },
    clip(2, [{ at: 0.5, text: 'Ação concreta' }]),
    {
      id: 'explica-dica-2',
      type: 'BulletScene',
      duration: 6.5,
      narration: 'A segunda dica é uma ação que dá para fazer hoje, sem ferramenta nova.',
      evidenceIds: [evidence[2].id],
      props: { title: 'Ação, não teoria', bullets: ['Dá para fazer hoje'] },
    },
    clip(3, [{ at: 0.6, text: 'Diz o que fazer' }, { at: 2.6, text: 'Não só o que evitar' }]),
    {
      id: 'explica-dica-3',
      type: 'BulletScene',
      duration: 8,
      narration: 'A última dica fecha com uma troca: em vez de só apontar o erro, sugerir a correção. É a frase que a pessoa leva embora.',
      evidenceIds: [evidence[3].id],
      props: { title: 'Fecho com uma troca', bullets: ['Apontar vira sugerir', 'Frase fácil de lembrar'] },
    },
    {
      id: 'resumo',
      type: 'ResultScene',
      duration: 9,
      transitionIn: 'fade',
      narration: `Promessa com número, dicas numeradas com o motivo e ações que dá para fazer hoje. Nenhum trecho passa de ${longest} segundos.`,
      evidenceIds: evidence.map((e) => e.id),
      props: { title: 'A mecânica do reel', points: ['Promessa com número', 'Dica numerada com motivo', 'Ação concreta em cada dica'] },
    },
  ],
});
eav('spec', 'validate', run);
eav('render', run, '--quality', quality, ...(offline ? ['--offline'] : []));
console.log(`\nDemo pronta em ${path.join(run, 'video.mp4')}`);
