import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { AavError, exists, readJson } from './util.mjs';
import { mediaKind } from './media.mjs';
import { checkNarrationLanguage, checkVoice } from './voice.mjs';
import { parseMindmap } from './sketch.mjs';
import { resolveFormat } from './format.mjs';
import { estimateAnchors } from './anchors.mjs';
import { inlineThemeErrors } from './theme.mjs';
import { fontCatalog } from './fonts.mjs';
import { backgroundErrors } from './background.mjs';

export { PRESETS } from './format.mjs';

const cache = new Map();
export function schemaValidator(kit, name) {
  const file = path.join(kit, 'schemas', `${name}.schema.json`);
  if (cache.has(file)) return cache.get(file);
  const schema = readJson(file);
  if (!schema) throw new AavError(`Schema ${name} not found at ${file}.`);
  const ajv = new Ajv2020({ allErrors: true, strict: false, useDefaults: true });
  addFormats(ajv);
  const v = ajv.compile(schema);
  cache.set(file, v);
  return v;
}

export function ajvMessages(errors = []) {
  // if/then errors repeat the same failure; show the most specific ones.
  const out = [];
  const seen = new Set();
  for (const e of errors) {
    if (e.keyword === 'if' || e.keyword === 'allOf') continue;
    let msg = e.message;
    if (e.keyword === 'additionalProperties' || e.keyword === 'unevaluatedProperties') {
      msg = `field not allowed: ${e.params.additionalProperty ?? e.params.unevaluatedProperty}`;
    } else if (e.keyword === 'enum') msg = `must be one of: ${e.params.allowedValues.join(', ')}`;
    else if (e.keyword === 'not' && /path/.test(e.schemaPath)) msg = 'path must be local and relative to the run (no URL, no leading "/", no "..")';
    const key = `${e.instancePath}|${msg}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: `schema:${e.keyword}`, path: e.instancePath || '/', message: msg });
  }
  return out;
}

/** Reads the spec from a run or a file. Returns { spec, specFile, runDir }. */
export function loadSpec(target) {
  const abs = path.resolve(target);
  let specFile = abs;
  if (exists(abs) && fs.statSync(abs).isDirectory()) specFile = path.join(abs, 'video.spec.json');
  if (!exists(specFile)) throw new AavError(`Spec not found at ${specFile}.`, { hint: 'Pass the run folder or the path to video.spec.json.' });
  const spec = readJson(specFile);
  return { spec, specFile, runDir: path.dirname(specFile) };
}

/**
 * Spec validation: schema + sanity checks (ids, files, voice).
 * Does not include the direction rules (those live in direction.mjs).
 * `rendered` are the scenes as the video has them (renderedSpec): the warnings that depend on how
 * long a scene lasts (media-short, media-cut, media-pause) then judge those.
 */
export function validateSpec(spec, { kit, runDir, noVoice = false, rendered = null }) {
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
      if (map.has(item.id)) errors.push({ code: 'duplicate-id', path: `/${what}/${i}/id`, message: `duplicate id: ${item.id}` });
      map.set(item.id, item);
    }
    return map;
  };
  if (typeof spec.theme === 'object') {
    const families = fontCatalog(kit).map((f) => f.family);
    for (const e of inlineThemeErrors(kit, spec.theme, families)) errors.push({ code: 'theme', ...e });
  }
  for (const message of backgroundErrors(spec.background, 'video')) errors.push({ code: 'background', path: '/background', message });
  for (const [i, s] of spec.scenes.entries()) {
    for (const message of backgroundErrors(s.background, `scene ${s.id}`)) errors.push({ code: 'background', path: `/scenes/${i}/background`, message });
  }
  const assets = ids(spec.assets ?? [], 'assets');
  const evidence = ids(spec.evidence ?? [], 'evidence');
  ids(spec.scenes, 'scenes');
  const root = path.resolve(runDir);
  for (const [i, a] of (spec.assets ?? []).entries()) {
    const abs = path.resolve(root, a.path);
    if (!abs.startsWith(root + path.sep)) errors.push({ code: 'asset-outside-run', path: `/assets/${i}/path`, message: `asset outside the run folder: ${a.path}` });
    else if (!exists(abs)) errors.push({ code: 'asset-missing', path: `/assets/${i}/path`, message: `file does not exist: ${a.path}` });
    else {
      const real = fs.realpathSync(abs);
      if (!real.startsWith(fs.realpathSync(root) + path.sep)) errors.push({ code: 'asset-outside-run', path: `/assets/${i}/path`, message: `symbolic link points outside the run: ${a.path}` });
    }
  }
  // materials registered in the run (aav plan, aav capture, aav ingest) also count as sources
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
    if (e.type === 'web' && !e.ref.url) warnings.push({ code: 'evidence-web-url', path: `/evidence/${i}`, message: 'web evidence without ref.url' });
    if (e.ref.material && !assets.has(e.ref.material) && !runMaterials.has(e.ref.material) && !(spec.meta.sources ?? []).some((s) => s.ref === e.ref.material)) {
      warnings.push({ code: 'evidence-material', path: `/evidence/${i}/ref/material`, message: `material "${e.ref.material}" is not an asset, a spec source or a run material` });
    }
  }
  // word anchors: each must name one word of its narration; the checks below see estimated seconds
  const anchored = estimateAnchors(spec, { voiced: Boolean(spec.voice) && !noVoice });
  errors.push(...anchored.errors);
  warnings.push(...anchored.warnings);
  for (const [i, s] of anchored.spec.scenes.entries()) {
    const shown = rendered?.[i] ?? s;
    const seconds = rendered ? Math.round(shown.duration * 100) / 100 : s.duration;
    for (const id of s.evidenceIds ?? []) {
      if (!evidence.has(id)) errors.push({ code: 'evidence-unknown', path: `/scenes/${i}/evidenceIds`, message: `unknown evidence: ${id}` });
    }
    if (s.type === 'DiagramScene' && !assets.has(s.props.asset)) {
      errors.push({ code: 'asset-unknown', path: `/scenes/${i}/props/asset`, message: `unknown asset: ${s.props.asset}` });
    }
    if (s.type === 'UIDemoScene') {
      const a = assets.get(s.props.media);
      if (!a) errors.push({ code: 'asset-unknown', path: `/scenes/${i}/props/media`, message: `unknown asset: ${s.props.media}` });
      else if (!['image', 'video'].includes(mediaKind(a.path)) || a.path.toLowerCase().endsWith('.svg')) errors.push({ code: 'media-kind', path: `/scenes/${i}/props/media`, message: `UIDemoScene accepts .png, .jpg, .webp or .mp4/.webm (got ${a.path})` });
      else if (mediaKind(a.path) === 'video' && a.duration && (s.props.mediaStart ?? 0) >= a.duration) {
        errors.push({ code: 'media-start', path: `/scenes/${i}/props/mediaStart`, message: `mediaStart ${s.props.mediaStart}s is past the end of the recording (${a.duration}s)` });
      } else if (mediaKind(a.path) === 'video' && a.duration && (s.props.mediaStart ?? 0) + shown.duration > a.duration + 0.5) {
        warnings.push({ code: 'media-short', path: `/scenes/${i}/duration`, message: `the scene runs ${Math.round(((s.props.mediaStart ?? 0) + shown.duration - a.duration) * 10) / 10}s past the end of the recording; the last frame freezes` });
      }
    }
    if (s.type === 'MediaClipScene') {
      const p = s.props;
      const a = assets.get(p.media);
      const kind = a ? mediaKind(a.path) : null;
      const at = `/scenes/${i}/props`;
      if (!a) errors.push({ code: 'asset-unknown', path: `${at}/media`, message: `unknown asset: ${p.media}` });
      else if (!kind || a.path.toLowerCase().endsWith('.svg')) errors.push({ code: 'media-kind', path: `${at}/media`, message: `MediaClipScene accepts video, image (.png .jpg .webp) or audio (got ${a.path})` });
      else {
        if (kind === 'image' && (p.mediaStart !== undefined || p.mediaEnd !== undefined)) warnings.push({ code: 'media-image-time', path: `${at}/mediaStart`, message: 'mediaStart/mediaEnd do not apply to images' });
        if (kind !== 'image') {
          const start = p.mediaStart ?? 0;
          if (p.mediaEnd !== undefined && p.mediaEnd <= start) errors.push({ code: 'media-end', path: `${at}/mediaEnd`, message: `mediaEnd (${p.mediaEnd}s) must be greater than mediaStart (${start}s)` });
          if (a.duration && start >= a.duration) errors.push({ code: 'media-start', path: `${at}/mediaStart`, message: `mediaStart ${start}s is past the end of the media (${a.duration}s)` });
          else if (a.duration && p.mediaEnd !== undefined && p.mediaEnd > a.duration + 0.5) errors.push({ code: 'media-end', path: `${at}/mediaEnd`, message: `mediaEnd ${p.mediaEnd}s is past the end of the media (${a.duration}s)` });
          if (p.mediaEnd !== undefined && p.mediaEnd - start > shown.duration + 0.05) warnings.push({ code: 'media-cut', path: `/scenes/${i}/duration`, message: `the clip is ${Math.round((p.mediaEnd - start) * 10) / 10}s and the scene ${seconds}s; the end of the clip is left out` });
        }
        if (kind === 'audio' && p.visual) {
          const v = assets.get(p.visual);
          if (!v) errors.push({ code: 'asset-unknown', path: `${at}/visual`, message: `unknown asset: ${p.visual}` });
          else if (mediaKind(v.path) !== 'image') errors.push({ code: 'media-kind', path: `${at}/visual`, message: `visual must be an image (got ${v.path})` });
        }
        if (kind !== 'audio' && p.visual) warnings.push({ code: 'media-visual', path: `${at}/visual`, message: 'visual only applies to audio' });
        if ((p.audio ?? 'original') === 'original' && kind !== 'image' && a.hasAudio === false) warnings.push({ code: 'media-no-audio', path: `${at}/audio`, message: `${a.id} has no audio; the clip will be silent` });
        for (const [k, c] of (p.transcript ?? []).entries()) {
          if (c.end < c.start) errors.push({ code: 'transcript-time', path: `${at}/transcript/${k}`, message: 'speech segment ends before it starts' });
        }
      }
    }
    if (s.type === 'MediaScene') {
      const p = s.props;
      const a = assets.get(p.media);
      const kind = a ? mediaKind(a.path) : null;
      const at = `/scenes/${i}/props`;
      if (!a) errors.push({ code: 'asset-unknown', path: `${at}/media`, message: `unknown asset: ${p.media}` });
      else if (!['image', 'video'].includes(kind)) errors.push({ code: 'media-kind', path: `${at}/media`, message: `MediaScene shows an image (.png .jpg .webp .svg) or a video (got ${a.path}); for audio use MediaClipScene` });
      else if (kind === 'image') {
        if (p.mediaStart !== undefined || p.pauseAt !== undefined) warnings.push({ code: 'media-image-time', path: `${at}/mediaStart`, message: 'mediaStart and pauseAt only apply to a video' });
      } else {
        const start = p.mediaStart ?? 0;
        if (a.duration && start >= a.duration) errors.push({ code: 'media-start', path: `${at}/mediaStart`, message: `mediaStart ${start}s is past the end of the video (${a.duration}s)` });
        else if (a.duration && p.pauseAt !== undefined && start + p.pauseAt > a.duration + 0.05) errors.push({ code: 'media-pause', path: `${at}/pauseAt`, message: `pauseAt ${p.pauseAt}s falls past the end of the video (${a.duration}s from mediaStart ${start}s)` });
        const { pauseAt } = shown.props;
        if (pauseAt !== undefined && pauseAt >= shown.duration) warnings.push({ code: 'media-pause', path: `${at}/pauseAt`, message: `pauseAt ${pauseAt}s is at or after the end of the scene (${seconds}s); the video never stops` });
      }
    }
    if (s.background?.media !== undefined) {
      const a = assets.get(s.background.media);
      const at = `/scenes/${i}/background/media`;
      if (!a) errors.push({ code: 'asset-unknown', path: at, message: `unknown asset: ${s.background.media}` });
      else if (!['image', 'video'].includes(mediaKind(a.path))) errors.push({ code: 'media-kind', path: at, message: `a background is an image or a video (got ${a.path})` });
      else if (mediaKind(a.path) === 'video' && a.duration && (s.background.mediaStart ?? 0) >= a.duration) errors.push({ code: 'media-start', path: `/scenes/${i}/background/mediaStart`, message: `mediaStart ${s.background.mediaStart}s is past the end of the video (${a.duration}s)` });
    }
    if (s.type === 'TitleScene' && s.props.logo !== undefined) {
      const a = assets.get(s.props.logo);
      if (!a) errors.push({ code: 'asset-unknown', path: `/scenes/${i}/props/logo`, message: `unknown asset: ${s.props.logo}` });
      else if (mediaKind(a.path) !== 'image') errors.push({ code: 'media-kind', path: `/scenes/${i}/props/logo`, message: `logo must be an image (got ${a.path})` });
    }
    if (s.detailOf !== undefined) {
      const target = spec.scenes.find((x) => x.id === s.detailOf.scene);
      if (!target || !['MindMapScene', 'GraphScene'].includes(target.type)) {
        errors.push({ code: 'detail-of', path: `/scenes/${i}/detailOf/scene`, message: `detailOf points to "${s.detailOf.scene}", which is not a MindMapScene or GraphScene of this video` });
      }
    }
    if (s.type === 'SourcesScene') {
      for (const [j, it] of s.props.items.entries()) {
        const e = evidence.get(it.evidence);
        if (!e) errors.push({ code: 'evidence-unknown', path: `/scenes/${i}/props/items/${j}/evidence`, message: `unknown evidence: ${it.evidence}` });
        else if (e.type !== 'web') errors.push({ code: 'source-not-web', path: `/scenes/${i}/props/items/${j}/evidence`, message: `SourcesScene lists web evidence; "${it.evidence}" is ${e.type}` });
      }
    }
    if (s.type === 'MindMapScene' || s.type === 'GraphScene') {
      const p = s.props;
      const at = `/scenes/${i}/props`;
      const sources = [p.mermaid, p.layout, p.continues].filter((x) => x !== undefined).length;
      if (s.type === 'MindMapScene' && sources !== 1) errors.push({ code: 'sketch-source', path: at, message: 'MindMapScene needs one of mermaid (mindmap text), layout (a .sketch.json asset) or continues (the id of an earlier MindMapScene), not both or none' });
      if (s.type === 'GraphScene' && sources !== 1) errors.push({ code: 'sketch-source', path: at, message: 'GraphScene needs one of layout (a .sketch.json asset) or continues (the id of an earlier GraphScene), not both or none' });
      if (p.continues !== undefined) {
        const k = spec.scenes.findIndex((x) => x.id === p.continues);
        if (k < 0 || k >= i || spec.scenes[k].type !== s.type) {
          errors.push({ code: 'sketch-continues', path: `${at}/continues`, message: `continues must name an earlier ${s.type} of this video (got "${p.continues}")` });
        }
      }
      if (p.layout !== undefined) {
        const a = assets.get(p.layout);
        if (!a) errors.push({ code: 'asset-unknown', path: `${at}/layout`, message: `unknown asset: ${p.layout}` });
        else if (!a.path.toLowerCase().endsWith('.sketch.json')) errors.push({ code: 'sketch-layout', path: `${at}/layout`, message: `layout must be a .sketch.json made by aav diagram --sketch (got ${a.path})` });
      }
      if (p.mermaid) {
        try {
          parseMindmap(p.mermaid);
        } catch (err) {
          errors.push({ code: 'sketch-mermaid', path: `${at}/mermaid`, message: err.message });
        }
      }
    }
    if (s.type === 'DataFlowScene') {
      const nodes = new Set(s.props.nodes.map((n) => n.id));
      for (const [j, e] of (s.props.edges ?? []).entries()) {
        if (!nodes.has(e.from) || !nodes.has(e.to)) errors.push({ code: 'edge-unknown-node', path: `/scenes/${i}/props/edges/${j}`, message: `edge links an unknown node (${e.from} -> ${e.to})` });
      }
    }
  }
  // size: the main format and every variant must resolve (known placement, sane width and height)
  const names = new Map();
  for (const [at, entry] of [['/format', spec.format], ...(spec.format.variants ?? []).map((v, i) => [`/format/variants/${i}`, v])]) {
    try {
      const f = resolveFormat(entry, kit);
      if (names.has(f.name)) errors.push({ code: 'format-duplicate', path: at, message: `size ${f.name} is already listed at ${names.get(f.name)}` });
      names.set(f.name, at);
    } catch (err) {
      errors.push({ code: 'format', path: at, message: err.hint ? `${err.message} ${err.hint}` : err.message });
    }
  }
  const voice = checkVoice(spec, kit);
  errors.push(...voice.errors);
  const language = checkNarrationLanguage(spec);
  warnings.push(...language);
  // with the whole narration in another language, a lexicon entry per word is the wrong advice
  warnings.push(...voice.warnings.filter((w) => !(language.length && w.code === 'voice-foreign-word')));
  return { ok: errors.length === 0, errors, warnings };
}

export function totalDuration(spec) {
  return Math.round(spec.scenes.reduce((s, x) => s + x.duration, 0) * 1000) / 1000;
}
