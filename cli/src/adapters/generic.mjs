import fs from 'node:fs';
import path from 'node:path';
import { copyFile, exists, listFiles, slugify, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';

const TEXT_EXT = new Set(['.txt', '.md', '.log', '.json', '.csv', '.tsv', '.yml', '.yaml', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.cs', '.php', '.sh', '.sql', '.html', '.css', '.xml', '.toml', '.ini', '.env', '.srt', '.vtt', '.patch', '.diff']);
const MAX_BYTES = 20 * 1024 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.eav', 'dist', 'build', '.venv', '__pycache__']);

function kindOf(p) {
  const ext = path.extname(p).toLowerCase();
  if (TEXT_EXT.has(ext)) return 'text';
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) return 'image';
  if (['.mp4', '.mov', '.webm', '.mkv'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.ogg'].includes(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  return 'file';
}

/** Copia um arquivo para inputs/, mascarando segredo nos arquivos de texto. */
function bring(src, dest) {
  const kind = kindOf(src);
  if (kind === 'text') {
    const { text, count } = redact(fs.readFileSync(src, 'utf8'));
    writeText(dest, text);
    return { kind, redactions: count };
  }
  copyFile(src, dest);
  return { kind, redactions: 0 };
}

/**
 * Caminho genérico: aceita qualquer coisa (arquivo, pasta, URL ou texto)
 * e registra em materials.json. Quem entende o conteúdo é o agente.
 */
export function collectGeneric(inputs, runDir) {
  const materials = [];
  let n = 0;
  let budget = MAX_BYTES;
  for (const raw of inputs) {
    n++;
    if (/^https?:\/\//i.test(raw)) {
      materials.push({ id: `m${n}`, kind: 'url', ref: raw, note: 'abrir na sessão de planejamento (Playwright) e salvar capturas em assets/' });
      continue;
    }
    const abs = path.resolve(raw);
    if (exists(abs) && fs.statSync(abs).isFile()) {
      const size = fs.statSync(abs).size;
      const dest = path.join(runDir, 'inputs', `${n}-${path.basename(abs)}`);
      const media = ['video', 'audio', 'image'].includes(kindOf(abs)) ? `; para citar no vídeo: eav ingest "${abs}" --run <run>` : '';
      if (size > budget) {
        materials.push({ id: `m${n}`, kind: kindOf(abs), ref: abs, bytes: size, copied: false, note: `grande demais para copiar; o agente lê no lugar${media}` });
        continue;
      }
      budget -= size;
      const b = bring(abs, dest);
      materials.push({ id: `m${n}`, kind: b.kind, path: path.relative(runDir, dest).split(path.sep).join('/'), source: abs, bytes: size, redactions: b.redactions, ...(media ? { note: media.slice(2) } : {}) });
      continue;
    }
    if (exists(abs) && fs.statSync(abs).isDirectory()) {
      const files = listFiles(abs, { skip: (rel, e) => e.isDirectory() && SKIP_DIRS.has(e.name) });
      const destDir = path.join(runDir, 'inputs', `${n}-${path.basename(abs)}`);
      let copied = 0;
      let redactions = 0;
      let skipped = 0;
      for (const rel of files) {
        const src = path.join(abs, rel);
        const size = fs.statSync(src).size;
        if (size > budget) {
          skipped++;
          continue;
        }
        budget -= size;
        const b = bring(src, path.join(destDir, rel));
        redactions += b.redactions;
        copied++;
      }
      materials.push({ id: `m${n}`, kind: 'dir', path: path.relative(runDir, destDir).split(path.sep).join('/'), source: abs, files: copied, skipped, redactions });
      continue;
    }
    const { text, count } = redact(raw);
    const dest = path.join(runDir, 'inputs', `${n}-pedido-${slugify(raw, 24)}.txt`);
    writeText(dest, text + '\n');
    materials.push({ id: `m${n}`, kind: 'text', path: path.relative(runDir, dest).split(path.sep).join('/'), bytes: Buffer.byteLength(text), redactions: count, note: 'texto passado direto na linha de comando' });
  }
  return materials;
}

/** Rascunho genérico: abertura, pontos tirados do texto e fechamento. O agente reescreve. */
export function genericDraft({ title, language, materials, runDir }) {
  const evidence = [];
  const points = [];
  for (const m of materials) {
    if (m.kind === 'url') {
      evidence.push({ id: `ev-${m.id}`, type: 'web', claim: `Material indicado pelo usuário: ${m.ref}`, ref: { url: m.ref } });
      continue;
    }
    evidence.push({ id: `ev-${m.id}`, type: 'observed', claim: `Material ${m.path ?? m.ref}`, ref: { material: m.id, path: m.path } });
    if (m.kind === 'text' && m.path) {
      const lines = fs.readFileSync(path.join(runDir, m.path), 'utf8').split(/\n+/).map((l) => l.replace(/^[-*#>\s]+/, '').trim()).filter((l) => l.length > 3);
      for (const l of lines) if (points.length < 4) points.push(l.split(/\s+/).slice(0, 8).join(' '));
    }
  }
  if (!points.length) points.push('Ponto principal a definir');
  const ev = evidence.map((e) => e.id);
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'explainer', recipeReason: 'rascunho genérico: o agente escolhe o formato em direction/formats.md', draft: true, createdAt: new Date().toISOString(), sources: materials.map((m) => ({ kind: m.kind, ref: m.path ?? m.ref })) },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes: [
      { id: 'abertura', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: title, props: { title } },
      { id: 'pontos', type: 'BulletScene', duration: 8, narration: points.join('. ') + '.', evidenceIds: ev.slice(0, 3), props: { title: 'O que importa', bullets: points } },
      { id: 'fechamento', type: 'ResultScene', duration: 5, transitionIn: 'fade', narration: 'Esse é o resumo.', evidenceIds: ev.slice(0, 1), props: { title: 'Resumo', points: points.slice(0, 3) } },
    ],
  };
}
