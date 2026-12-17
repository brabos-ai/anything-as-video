import path from 'node:path';
import { EavError, exists, readJson } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { addMaterial, clock, ingestMedia, isUrl, mergeIntoSpec } from '../lib/ingest.mjs';

export const summary = 'Ingere um vídeo, imagem ou áudio seu no run: proveniência, transcrição, cortes e quadros-chave (sessão de planejamento)';
export const usage = 'eav ingest <arquivo|url> --run <pasta-do-run> [--name <nome>] [--transcript <arquivo.srt>] [--no-transcribe] [--rights-confirmed] [--add-to-spec] [--json]';
export const details = `Copia a mídia para dentro do run e grava o que o plano precisa para citá-la:
  assets/ingest/<nome>.mp4|.m4a|.png     a mídia normalizada (vídeo em MP4 H.264 30 fps, áudio em AAC)
  ingest/<nome>/media.json               origem, sha256, direitos, planos, trechos, assets/evidências/cenas sugeridos
  ingest/<nome>/transcript.json|.srt     transcrição com tempos (local, sem rede, depois do "eav setup --transcribe")
  ingest/<nome>/folha-de-contato.jpg     um quadro por plano (vídeo)
Arquivo local é o caminho preferido. URL passa pelo yt-dlp instalado por você (no PATH) e só com
--rights-confirmed, que registra que você tem direito de reaproveitar o vídeo. A URL fica no spec sem query.
--transcript usa uma legenda pronta (.srt, .vtt, .json ou .txt) no lugar da transcrição local.
--language (pt-BR ou en-US) escolhe o idioma da transcrição; padrão: o do spec do run, ou pt-BR.
Com --add-to-spec, junta o asset e as evidências sugeridos no video.spec.json do run. As cenas
MediaClipScene sugeridas ficam em media.json para o agente escolher os trechos.`;
export const options = {
  run: { type: 'string' },
  name: { type: 'string' },
  transcript: { type: 'string' },
  noTranscribe: { type: 'boolean' },
  rightsConfirmed: { type: 'boolean' },
  addToSpec: { type: 'boolean' },
  language: { type: 'string' },
  threshold: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new EavError(`Uso: ${usage}`);
  if (!v.run) throw new EavError('Passe --run <pasta-do-run> (crie o run com "eav plan").');
  const runDir = path.resolve(v.run);
  if (!exists(runDir)) throw new EavError(`Pasta do run não existe: ${runDir}`);
  if (!isUrl(pos[0]) && !exists(pos[0])) throw new EavError(`Arquivo não encontrado: ${pos[0]}`);
  if (v.transcript && !exists(v.transcript)) throw new EavError(`Transcrição não encontrada: ${v.transcript}`);
  const kit = kitDir(v);
  const specFile = path.join(runDir, 'video.spec.json');
  const spec = readJson(specFile);
  const language = v.language ?? spec?.meta?.language ?? 'pt-BR';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError(`--language ${language}: use pt-BR ou en-US.`);
  const threshold = v.threshold ? Number(v.threshold) : 0.3;
  if (!(threshold > 0 && threshold < 1)) throw new EavError('--threshold vai de 0 a 1 (padrão 0.3).');
  const logs = [];
  const m = ingestMedia({
    input: pos[0],
    runDir,
    kit,
    name: v.name,
    language,
    transcript: v.transcript ? path.resolve(v.transcript) : null,
    transcribe: !v.noTranscribe,
    rightsConfirmed: Boolean(v.rightsConfirmed),
    threshold,
    opts: v,
    log: (x) => logs.push(x),
  });
  addMaterial(runDir, m);
  let merged = null;
  if (v.addToSpec) {
    if (!spec) throw new EavError(`--add-to-spec precisa de ${specFile}.`);
    merged = mergeIntoSpec(specFile, m.suggested);
  }
  const a = m.asset;
  const lines = [`Mídia ingerida: ${m.kind} ${m.source.name}${a.duration ? `, ${a.duration}s` : ''}${a.width ? `, ${a.width}x${a.height}` : ''}${m.kind !== 'image' ? (a.hasAudio ? ', com áudio' : ', sem áudio') : ''}`];
  lines.push(`  asset ${a.id}: ${a.path} (origem ${m.source.origin}, sha256 ${m.source.sha256.slice(0, 12)}…)`);
  if (m.transcript) lines.push(`  transcrição (${m.transcript.engine}): ${m.transcript.segments} trecho(s) em ${m.transcript.srt}`);
  if (m.shots.length) lines.push(`  ${m.shots.length} plano(s); folha de contato: ${m.contactSheet ?? 'não gerada'}`);
  if (m.passages.length) {
    lines.push('  trechos para citar:');
    for (const p of m.passages.slice(0, 8)) lines.push(`    ${p.id} ${clock(p.start)} a ${clock(p.end)}${p.text ? `: ${p.text.slice(0, 70)}${p.text.length > 70 ? '…' : ''}` : ''}`);
  }
  lines.push(`  detalhes e cenas sugeridas: ${m.file}`);
  if (merged) lines.push(`  spec: ${merged.assets} asset(s) e ${merged.evidence} evidência(s) juntados`);
  for (const w of m.warnings) lines.push(`  aviso: ${w}`);
  return { result: { ...m, merged, run: runDir }, text: lines.join('\n'), exit: 0 };
}
