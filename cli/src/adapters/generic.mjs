import fs from 'node:fs';
import path from 'node:path';
import { copyFile, exists, listFiles, slugify, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';

const TEXT_EXT = new Set(['.txt', '.md', '.log', '.json', '.csv', '.tsv', '.yml', '.yaml', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.cs', '.php', '.sh', '.sql', '.html', '.css', '.xml', '.toml', '.ini', '.env', '.srt', '.vtt', '.patch', '.diff']);
const MAX_BYTES = 20 * 1024 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.aav', 'dist', 'build', '.venv', '__pycache__']);

// Draft text that ends up on screen or in the narration. The 'pt-BR' entry is used for pt-BR videos,
// so it stays Portuguese; every other language gets the English text.
const DRAFT_TEXT = {
  'pt-BR': { todo: 'Ponto principal a definir', pointsTitle: 'O que importa', closing: 'Esse é o resumo.', summary: 'Resumo' },
  'en-US': { todo: 'Main point to define', pointsTitle: 'What matters', closing: 'That is the summary.', summary: 'Summary' },
};

function kindOf(p) {
  const ext = path.extname(p).toLowerCase();
  if (TEXT_EXT.has(ext)) return 'text';
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) return 'image';
  if (['.mp4', '.mov', '.webm', '.mkv'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.ogg'].includes(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  return 'file';
}

/** Copies a file into inputs/, masking secrets in text files. */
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
 * Generic path: accepts anything (file, folder, URL or text)
 * and records it in materials.json. The agent is the one who understands the content.
 */
export function collectGeneric(inputs, runDir) {
  const materials = [];
  let n = 0;
  let budget = MAX_BYTES;
  for (const raw of inputs) {
    n++;
    if (/^https?:\/\//i.test(raw)) {
      materials.push({ id: `m${n}`, kind: 'url', ref: raw, note: 'open in the planning session (Playwright) and save captures in assets/' });
      continue;
    }
    const abs = path.resolve(raw);
    if (exists(abs) && fs.statSync(abs).isFile()) {
      const size = fs.statSync(abs).size;
      const dest = path.join(runDir, 'inputs', `${n}-${path.basename(abs)}`);
      const media = ['video', 'audio', 'image'].includes(kindOf(abs)) ? `; to quote it in the video: aav ingest "${abs}" --run <run>` : '';
      if (size > budget) {
        materials.push({ id: `m${n}`, kind: kindOf(abs), ref: abs, bytes: size, copied: false, note: `too large to copy; the agent reads it in place${media}` });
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
    const dest = path.join(runDir, 'inputs', `${n}-request-${slugify(raw, 24)}.txt`);
    writeText(dest, text + '\n');
    materials.push({ id: `m${n}`, kind: 'text', path: path.relative(runDir, dest).split(path.sep).join('/'), bytes: Buffer.byteLength(text), redactions: count, note: 'text passed directly on the command line' });
  }
  return materials;
}

/** Generic draft: opening, points taken from the text and closing. The agent rewrites it. */
export function genericDraft({ title, language, materials, runDir }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const evidence = [];
  const points = [];
  for (const m of materials) {
    if (m.kind === 'url') {
      evidence.push({ id: `ev-${m.id}`, type: 'web', claim: `Material provided by the user: ${m.ref}`, ref: { url: m.ref } });
      continue;
    }
    evidence.push({ id: `ev-${m.id}`, type: 'observed', claim: `Material ${m.path ?? m.ref}`, ref: { material: m.id, path: m.path } });
    if (m.kind === 'text' && m.path) {
      const lines = fs.readFileSync(path.join(runDir, m.path), 'utf8').split(/\n+/).map((l) => l.replace(/^[-*#>\s]+/, '').trim()).filter((l) => l.length > 3);
      for (const l of lines) if (points.length < 4) points.push(l.split(/\s+/).slice(0, 8).join(' '));
    }
  }
  if (!points.length) points.push(T.todo);
  const ev = evidence.map((e) => e.id);
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'explainer', recipeReason: 'generic draft: the agent picks the format in direction/formats.md', draft: true, createdAt: new Date().toISOString(), sources: materials.map((m) => ({ kind: m.kind, ref: m.path ?? m.ref })) },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes: [
      { id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: title, props: { title } },
      { id: 'points', type: 'BulletScene', duration: 8, narration: points.join('. ') + '.', evidenceIds: ev.slice(0, 3), props: { title: T.pointsTitle, bullets: points } },
      { id: 'closing', type: 'ResultScene', duration: 5, transitionIn: 'fade', narration: T.closing, evidenceIds: ev.slice(0, 1), props: { title: T.summary, points: points.slice(0, 3) } },
    ],
  };
}
