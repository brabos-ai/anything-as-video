import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { EavError, exists, readJson } from './util.mjs';
import { mediaKind } from './media.mjs';

export const PRESETS = {
  landscape: { width: 1920, height: 1080 },
  vertical: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
};

const cache = new Map();
export function schemaValidator(kit, name) {
  const file = path.join(kit, 'schemas', `${name}.schema.json`);
  if (cache.has(file)) return cache.get(file);
  const schema = readJson(file);
  if (!schema) throw new EavError(`Schema ${name} não encontrado em ${file}.`);
  const ajv = new Ajv2020({ allErrors: true, strict: false, useDefaults: true });
  addFormats(ajv);
  const v = ajv.compile(schema);
  cache.set(file, v);
  return v;
}

export function ajvMessages(errors = []) {
  // Erros de if/then repetem a mesma falha; mostra os mais específicos.
  const out = [];
  const seen = new Set();
  for (const e of errors) {
    if (e.keyword === 'if' || e.keyword === 'allOf') continue;
    let msg = e.message;
    if (e.keyword === 'additionalProperties' || e.keyword === 'unevaluatedProperties') {
      msg = `campo não permitido: ${e.params.additionalProperty ?? e.params.unevaluatedProperty}`;
    } else if (e.keyword === 'enum') msg = `deve ser um de: ${e.params.allowedValues.join(', ')}`;
    else if (e.keyword === 'not' && /path/.test(e.schemaPath)) msg = 'caminho precisa ser local e relativo ao run (sem URL, sem "/" inicial, sem "..")';
    const key = `${e.instancePath}|${msg}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: `schema:${e.keyword}`, path: e.instancePath || '/', message: msg });
  }
  return out;
}

/** Lê o spec de um run ou de um arquivo. Devolve { spec, specFile, runDir }. */
export function loadSpec(target) {
  const abs = path.resolve(target);
  let specFile = abs;
  if (exists(abs) && fs.statSync(abs).isDirectory()) specFile = path.join(abs, 'video.spec.json');
  if (!exists(specFile)) throw new EavError(`Não achei o spec em ${specFile}.`, { hint: 'Passe a pasta do run ou o caminho do video.spec.json.' });
  const spec = readJson(specFile);
  return { spec, specFile, runDir: path.dirname(specFile) };
}

/**
 * Validação do spec: schema + checagens de sentido (ids, arquivos, voz).
 * Não inclui as regras de direção (essas ficam em direction.mjs).
 */
export function validateSpec(spec, { kit, runDir }) {
  const validate = schemaValidator(kit, 'video.spec');
  const errors = [];
  const warnings = [];
  if (!validate(spec)) {
    errors.push(...ajvMessages(validate.errors));
    return { ok: false, errors, warnings };
  }
  const ids = (list, what) => {
    const map = new Map();
    for (const [i, item] of list.entries()) {
      if (map.has(item.id)) errors.push({ code: 'duplicate-id', path: `/${what}/${i}/id`, message: `id repetido: ${item.id}` });
      map.set(item.id, item);
    }
    return map;
  };
  const assets = ids(spec.assets ?? [], 'assets');
  const evidence = ids(spec.evidence ?? [], 'evidence');
  ids(spec.scenes, 'scenes');
  const root = path.resolve(runDir);
  for (const [i, a] of (spec.assets ?? []).entries()) {
    const abs = path.resolve(root, a.path);
    if (!abs.startsWith(root + path.sep)) errors.push({ code: 'asset-outside-run', path: `/assets/${i}/path`, message: `asset fora da pasta do run: ${a.path}` });
    else if (!exists(abs)) errors.push({ code: 'asset-missing', path: `/assets/${i}/path`, message: `arquivo não existe: ${a.path}` });
    else {
      const real = fs.realpathSync(abs);
      if (!real.startsWith(fs.realpathSync(root) + path.sep)) errors.push({ code: 'asset-outside-run', path: `/assets/${i}/path`, message: `link simbólico aponta para fora do run: ${a.path}` });
    }
  }
  // materiais registrados no run (eav plan, eav capture, eav ingest) também contam como fonte
  let runMaterials = new Set();
  try {
    const mf = runDir ? path.join(runDir, 'materials.json') : null;
    if (mf && exists(mf)) {
      const list = JSON.parse(fs.readFileSync(mf, 'utf8'));
      runMaterials = new Set((Array.isArray(list) ? list : list.materials ?? []).map((m) => m.id));
    }
  } catch {
    runMaterials = new Set();
  }
  for (const [i, e] of (spec.evidence ?? []).entries()) {
    if (e.type === 'web' && !e.ref.url) warnings.push({ code: 'evidence-web-url', path: `/evidence/${i}`, message: 'evidência web sem ref.url' });
    if (e.ref.material && !assets.has(e.ref.material) && !runMaterials.has(e.ref.material) && !(spec.meta.sources ?? []).some((s) => s.ref === e.ref.material)) {
      warnings.push({ code: 'evidence-material', path: `/evidence/${i}/ref/material`, message: `material "${e.ref.material}" não é asset, fonte do spec nem material do run` });
    }
  }
  for (const [i, s] of spec.scenes.entries()) {
    for (const id of s.evidenceIds ?? []) {
      if (!evidence.has(id)) errors.push({ code: 'evidence-unknown', path: `/scenes/${i}/evidenceIds`, message: `evidência inexistente: ${id}` });
    }
    if (s.type === 'DiagramScene' && !assets.has(s.props.asset)) {
      errors.push({ code: 'asset-unknown', path: `/scenes/${i}/props/asset`, message: `asset inexistente: ${s.props.asset}` });
    }
    if (s.type === 'UIDemoScene') {
      const a = assets.get(s.props.media);
      if (!a) errors.push({ code: 'asset-unknown', path: `/scenes/${i}/props/media`, message: `asset inexistente: ${s.props.media}` });
      else if (!['image', 'video'].includes(mediaKind(a.path)) || a.path.toLowerCase().endsWith('.svg')) errors.push({ code: 'media-kind', path: `/scenes/${i}/props/media`, message: `UIDemoScene aceita .png, .jpg, .webp ou .mp4/.webm (recebeu ${a.path})` });
      else if (mediaKind(a.path) === 'video' && a.duration && (s.props.mediaStart ?? 0) >= a.duration) {
        errors.push({ code: 'media-start', path: `/scenes/${i}/props/mediaStart`, message: `mediaStart ${s.props.mediaStart}s passa do fim da gravação (${a.duration}s)` });
      } else if (mediaKind(a.path) === 'video' && a.duration && (s.props.mediaStart ?? 0) + s.duration > a.duration + 0.5) {
        warnings.push({ code: 'media-short', path: `/scenes/${i}/duration`, message: `a cena passa ${Math.round(((s.props.mediaStart ?? 0) + s.duration - a.duration) * 10) / 10}s do fim da gravação; o último quadro fica parado` });
      }
    }
    if (s.type === 'MediaClipScene') {
      const p = s.props;
      const a = assets.get(p.media);
      const kind = a ? mediaKind(a.path) : null;
      const at = `/scenes/${i}/props`;
      if (!a) errors.push({ code: 'asset-unknown', path: `${at}/media`, message: `asset inexistente: ${p.media}` });
      else if (!kind || a.path.toLowerCase().endsWith('.svg')) errors.push({ code: 'media-kind', path: `${at}/media`, message: `MediaClipScene aceita vídeo, imagem (.png .jpg .webp) ou áudio (recebeu ${a.path})` });
      else {
        if (kind === 'image' && (p.mediaStart !== undefined || p.mediaEnd !== undefined)) warnings.push({ code: 'media-image-time', path: `${at}/mediaStart`, message: 'mediaStart/mediaEnd não valem para imagem' });
        if (kind !== 'image') {
          const start = p.mediaStart ?? 0;
          if (p.mediaEnd !== undefined && p.mediaEnd <= start) errors.push({ code: 'media-end', path: `${at}/mediaEnd`, message: `mediaEnd (${p.mediaEnd}s) precisa ser maior que mediaStart (${start}s)` });
          if (a.duration && start >= a.duration) errors.push({ code: 'media-start', path: `${at}/mediaStart`, message: `mediaStart ${start}s passa do fim da mídia (${a.duration}s)` });
          else if (a.duration && p.mediaEnd !== undefined && p.mediaEnd > a.duration + 0.5) errors.push({ code: 'media-end', path: `${at}/mediaEnd`, message: `mediaEnd ${p.mediaEnd}s passa do fim da mídia (${a.duration}s)` });
          if (p.mediaEnd !== undefined && p.mediaEnd - start > s.duration + 0.05) warnings.push({ code: 'media-cut', path: `/scenes/${i}/duration`, message: `o trecho tem ${Math.round((p.mediaEnd - start) * 10) / 10}s e a cena ${s.duration}s; o fim do trecho fica de fora` });
        }
        if (kind === 'audio' && p.visual) {
          const v = assets.get(p.visual);
          if (!v) errors.push({ code: 'asset-unknown', path: `${at}/visual`, message: `asset inexistente: ${p.visual}` });
          else if (mediaKind(v.path) !== 'image') errors.push({ code: 'media-kind', path: `${at}/visual`, message: `visual precisa ser imagem (recebeu ${v.path})` });
        }
        if (kind !== 'audio' && p.visual) warnings.push({ code: 'media-visual', path: `${at}/visual`, message: 'visual só vale para áudio' });
        if ((p.audio ?? 'original') === 'original' && kind !== 'image' && a.hasAudio === false) warnings.push({ code: 'media-no-audio', path: `${at}/audio`, message: `${a.id} não tem áudio; o trecho sai mudo` });
        for (const [k, c] of (p.transcript ?? []).entries()) {
          if (c.end < c.start) errors.push({ code: 'transcript-time', path: `${at}/transcript/${k}`, message: 'fala com fim antes do início' });
        }
      }
    }
    if (s.type === 'DataFlowScene') {
      const nodes = new Set(s.props.nodes.map((n) => n.id));
      for (const [j, e] of (s.props.edges ?? []).entries()) {
        if (!nodes.has(e.from) || !nodes.has(e.to)) errors.push({ code: 'edge-unknown-node', path: `/scenes/${i}/props/edges/${j}`, message: `aresta liga nó inexistente (${e.from} -> ${e.to})` });
      }
    }
  }
  if (spec.voice?.voice) {
    const prefix = spec.voice.voice.split('_')[0];
    const voiceLang = prefix.startsWith('p') ? 'pt-BR' : prefix.startsWith('a') || prefix.startsWith('b') ? 'en-US' : null;
    if (voiceLang !== spec.meta.language) {
      errors.push({ code: 'voice-language', path: '/voice/voice', message: `a voz ${spec.voice.voice} não é de ${spec.meta.language} (pt-BR usa pf_/pm_, en-US usa af_/am_)` });
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function totalDuration(spec) {
  return Math.round(spec.scenes.reduce((s, x) => s + x.duration, 0) * 1000) / 1000;
}
