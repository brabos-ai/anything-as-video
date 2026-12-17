import path from 'node:path';
import { EavError, exists } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { requireEngine } from '../lib/engine.mjs';
import { addMaterial, loadCaptureScript, mergeIntoSpec, runCapture } from '../lib/capture.mjs';

export const summary = 'Captura a tela de um sistema rodando com o Playwright: prints, gravação e caixas dos cliques (sessão de planejamento)';
export const usage = 'eav capture <roteiro.json> --run <pasta-do-run> [--add-to-spec] [--no-record] [--json]';
export const details = `Sobe o app do roteiro (app.start) ou abre app.url, segue os passos num Chromium local com viewport fixo e grava:
  assets/capture/<nome>-<id>.png        um print por passo "screenshot"
  assets/capture/<nome>-gravacao.mp4   o fluxo inteiro (sem --no-record)
  capture/<nome>/capture.json          passos, tempos, caixas dos cliques e assets, evidências e cenas sugeridas
Por padrão só fala com o próprio app (network: "local"); o resto é bloqueado e listado. Campos de senha,
[data-eav-mask], os seletores de "mask" e os passos com "secret" saem mascarados nos prints e na gravação.
Use dados de teste; para um valor que não pode ficar no roteiro, use "valueEnv". Esquema: schemas/capture.schema.json.
Com --add-to-spec, junta os assets e as evidências sugeridos no video.spec.json do run.`;
export const options = {
  run: { type: 'string' },
  addToSpec: { type: 'boolean' },
  noRecord: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new EavError(`Uso: ${usage}`);
  if (!exists(pos[0])) throw new EavError(`Roteiro não encontrado: ${pos[0]}`);
  if (!v.run) throw new EavError('Passe --run <pasta-do-run> (crie o run com "eav plan").');
  const runDir = path.resolve(v.run);
  if (!exists(runDir)) throw new EavError(`Pasta do run não existe: ${runDir}`);
  const kit = kitDir(v);
  const engine = requireEngine(v);
  const { script, scriptFile, scriptDir } = loadCaptureScript(pos[0], kit);
  const logs = [];
  const cap = await runCapture({ script, scriptFile, scriptDir, runDir, engine, record: !v.noRecord, log: (m) => logs.push(m) });
  addMaterial(runDir, cap);
  let merged = null;
  const specFile = path.join(runDir, 'video.spec.json');
  if (v.addToSpec && cap.status === 'done') {
    if (!exists(specFile)) throw new EavError(`--add-to-spec precisa de ${specFile}.`);
    merged = mergeIntoSpec(specFile, cap.suggested);
  }
  const lines = [];
  if (cap.status === 'done') {
    lines.push(`Captura pronta: ${cap.screenshots.length} print(s)${cap.recording ? `, gravação de ${cap.recording.duration}s` : ''} (${cap.media.width}x${cap.media.height})`);
    for (const s of cap.screenshots) lines.push(`  print ${s.asset}: ${s.path}`);
    if (cap.recording) lines.push(`  gravação ${cap.recording.asset}: ${cap.recording.path}`);
    lines.push(`  detalhes e cenas sugeridas: ${path.join(cap.file)}`);
    if (merged) lines.push(`  spec: ${merged.assets} asset(s) e ${merged.evidence} evidência(s) juntados`);
  } else {
    lines.push(`Captura falhou no passo ${cap.failure.step + 1} (${cap.failure.action}${cap.failure.selector ? ` ${cap.failure.selector}` : ''}): ${cap.failure.message}`);
    if (cap.failure.screenshot) lines.push(`  tela no momento da falha: ${cap.failure.screenshot}`);
  }
  for (const b of cap.network.blocked) lines.push(`  bloqueado (rede): ${b.host} x${b.count}`);
  return { result: { ...cap, merged, run: runDir }, text: lines.join('\n'), exit: cap.status === 'done' ? 0 : 1 };
}
