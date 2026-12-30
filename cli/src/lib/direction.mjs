import path from 'node:path';
import { countWords, readJson } from './util.mjs';
import { changeTimes, narrationSentences } from './timing.mjs';
import { SKETCH_SCENES, boardRoot, layoutFor, planBoardScene, stepTimes } from './sketch.mjs';
import { frameLayout, specFormats } from './format.mjs';
import { checkContrast } from './theme.mjs';
import { totalDuration } from './spec.mjs';
import { mediaKind } from './media.mjs';
import { clipSpan } from '../scenes/media-clip.mjs';
import { checkChartScene, checkLogScene, checkTerminalScene } from './provenance.mjs';

export function loadRules(kit) {
  const base = readJson(path.join(kit, 'direction', 'rules.json'));
  const cfg = readJson(path.join(kit, 'config.local.json')) ?? {};
  const overrides = cfg.direction?.overrides ?? {};
  const rules = {};
  for (const r of base.rules) rules[r.id] = { ...r, ...(overrides[r.id] ?? {}) };
  return { ...base, rules };
}

/** Support items (on-screen text) of a scene, with the time each one appears. */
function supportItems(scene) {
  const p = scene.props;
  switch (scene.type) {
    case 'BulletScene':
      return p.bullets.map((b) => (typeof b === 'string' ? { text: b } : b));
    case 'ResultScene':
      return (p.points ?? []).map((text) => ({ text }));
    case 'BeforeAfterScene':
      return [...p.before.points, ...p.after.points].map((text) => ({ text }));
    case 'UIDemoScene':
      return (p.highlights ?? []).filter((h) => h.label).map((h) => ({ text: h.label, at: h.at }));
    case 'MediaClipScene':
      return (p.notes ?? []).map((n) => ({ text: n.text, at: n.at }));
    case 'MediaScene':
      return (p.steps ?? []).filter((st) => st.label).map((st) => ({ text: st.label, at: st.at }));
    case 'LogTimelineScene':
      return p.events.map((e) => ({ text: e.text, at: e.at }));
    default:
      return [];
  }
}

const FACTUAL = new Set(['BulletScene', 'CodeDiffScene', 'DiagramScene', 'DataFlowScene', 'MindMapScene', 'GraphScene', 'BeforeAfterScene', 'ResultScene', 'UIDemoScene', 'MediaClipScene', 'LogTimelineScene', 'TerminalScene', 'ChartScene']);
// scenes with their own item limit (support-lines counts the rest)
const OWN_LIMIT = new Set(['LogTimelineScene']);

/**
 * Applies the measurable rules from the direction guides.
 * Each issue carries the rule, the guide and the scene so the agent can fix it.
 */
export function lintDirection(spec, { kit, theme, runDir = null, formats = null }) {
  const R = loadRules(kit);
  const rules = R.rules;
  const issues = [];
  const add = (id, scene, message, level) => {
    const r = rules[id];
    if (!r || r.level === 'off') return;
    issues.push({ rule: id, guide: `direction/${r.guide}`, level: level ?? r.level, scene: scene?.id ?? null, message });
  };
  // every size the spec renders to (main + variants): a rule that depends on the frame checks each one
  let frames = [];
  try {
    frames = (formats ?? specFormats(spec, kit)).map((f) => frameLayout(f, kit));
  } catch {
    frames = [];
  }
  const vertical = frames.some((f) => f.vertical);
  const evidence = new Map((spec.evidence ?? []).map((e) => [e.id, e]));
  const assets = new Map((spec.assets ?? []).map((a) => [a.id, a]));
  const last = spec.scenes.length - 1;
  // The user's own material on screen (MediaScene, a background, a logo) needs a recorded origin.
  const checkMaterial = (s, id, where) => {
    const a = assets.get(id);
    if (!a || a.simulated || s.simulated) return;
    if (a.provenance === 'user' || a.provenance === 'downloaded') {
      if (!a.source?.sha256) add('media-provenance', s, `${where} "${a.id}" has no source.sha256: add the file with aav ingest so its origin is recorded`);
      if (a.provenance === 'downloaded' && (a.source?.rights !== 'confirmed' || !a.source?.url)) {
        add('media-provenance', s, `${where} "${a.id}" was downloaded and needs source.url and source.rights "confirmed" (aav ingest <url> --rights-confirmed)`);
      }
    }
  };
  const byId = new Map(spec.scenes.map((x) => [x.id, x]));
  const boardOf = (id) => {
    const target = byId.get(id);
    return target && SKETCH_SCENES.has(target.type) ? boardRoot(target, spec) : null;
  };

  spec.scenes.forEach((s, i) => {
    const p = s.props;
    if (s.recipe !== undefined && !R.recipes[s.recipe]) add('recipe-known', s, `scene recipe "${s.recipe}" is not in direction/formats.md`);
    if (s.background?.media !== undefined) {
      const dim = s.background.dim ?? 0.72;
      const min = rules['background-dim']?.min ?? 0.55;
      if (dim < min) add('background-dim', s, `background dimmed ${dim} (min ${min}): the text over it gets hard to read`);
      checkMaterial(s, s.background.media, 'background');
    }
    if (s.type === 'TitleScene' && p.logo) checkMaterial(s, p.logo, 'logo');
    // a scene that explains one node of a board: the board dives into the node and comes back
    if (s.detailOf) {
      const root = boardOf(s.detailOf.scene);
      if (root) {
        let nodes = null;
        try {
          nodes = new Set(layoutFor(root, spec, { kit, runDir }).nodes.map((n) => n.id));
        } catch {
          nodes = null;
        }
        if (nodes && !nodes.has(s.detailOf.node)) add('board-detail', s, `detailOf points to node "${s.detailOf.node}", which is not on the board of "${s.detailOf.scene}" (nodes: ${[...nodes].slice(0, 12).join(', ')})`);
        const prev = spec.scenes[i - 1];
        const fromBoard = prev && SKETCH_SCENES.has(prev.type) && boardRoot(prev, spec).id === root.id;
        const sameDetail = prev?.detailOf && boardOf(prev.detailOf.scene)?.id === root.id && prev.detailOf.node === s.detailOf.node;
        if (!fromBoard && !sameDetail) add('board-detail', s, `a detail of "${s.detailOf.scene}" goes right after that board (or after another detail of the same node), so the camera can dive into the node`, 'warning');
      }
    }
    if (SKETCH_SCENES.has(s.type) && p.continues) {
      const prev = spec.scenes[i - 1];
      const back = prev?.detailOf && boardOf(prev.detailOf.scene)?.id === boardRoot(s, spec).id;
      if (!back && prev && !SKETCH_SCENES.has(prev.type)) add('board-detail', s, `continues "${p.continues}" after a scene that is not a detail of that board; the board comes back without a dive (mark the scenes in between with detailOf to come back out of a node)`, 'warning');
    }
    const tr = s.transitionIn ?? 'cut';
    if (!R.transitions.vocabulary.includes(tr)) add('transition-vocabulary', s, `transition "${tr}" is not in the vocabulary (${R.transitions.vocabulary.join(', ')})`);
    if (tr === 'fade' && !(i === 0 || i === last || s.chapter)) add('fade-placement', s, 'fade only on the opening, the closing or a scene with chapter: true');
    if (i > 0 && tr !== 'cut' && tr !== 'fade') {
      const prev = spec.scenes[i - 1];
      if (prev.type === 'CodeDiffScene' && s.type === 'CodeDiffScene' && prev.props.file === p.file) {
        add('no-cut-mid-code', s, `transition "${tr}" in the middle of the same code file (${p.file}); use cut`);
      }
    }
    // Duration and pacing
    const dr = rules['scene-duration'];
    if (s.duration < dr.min || s.duration > dr.max) add('scene-duration', s, `scene is ${s.duration}s (range ${dr.min} to ${dr.max}s)`);
    const times = [...changeTimes(s), s.duration];
    let gap = 0;
    for (let k = 1; k < times.length; k++) gap = Math.max(gap, times[k] - times[k - 1]);
    // A screen recording changes on its own; the limit applies to a still screenshot.
    const kindOf = (id) => mediaKind(assets.get(id)?.path ?? '');
    const playing = (s.type === 'UIDemoScene' && kindOf(p.media) === 'video') || (s.type === 'MediaClipScene' && ['video', 'audio'].includes(kindOf(p.media))) || (s.type === 'MediaScene' && kindOf(p.media) === 'video' && p.pauseAt === undefined);
    if (!playing && s.duration > rules['change-interval'].max && gap > rules['change-interval'].max) {
      add('change-interval', s, `${Math.round(gap * 10) / 10}s with nothing changing on screen (max ${rules['change-interval'].max}s)`);
    }
    if (s.narration) {
      const nf = rules['narration-fits'];
      const wps = nf.wordsPerSecond[spec.meta.language] ?? 2.6;
      const need = countWords(s.narration) / wps + nf.breathSeconds;
      if (need > s.duration + 0.05) add('narration-fits', s, `narration needs ~${Math.round(need * 10) / 10}s and the scene has ${s.duration}s`);
      // "e também" is the pt-BR form of "and also"; kept so pt-BR narration is checked too.
      if (/\b(e também|and also)\b/i.test(s.narration)) add('one-idea-per-scene', s, 'narration with "and also": split it into two scenes');
    }
    // Text
    const title = p.title;
    if (title && countWords(title) > rules['title-length'].max) add('title-length', s, `title has ${countWords(title)} words (max ${rules['title-length'].max})`);
    const items = supportItems(s);
    const perBlock = s.type === 'BeforeAfterScene' ? Math.max(p.before.points.length, p.after.points.length) : items.length;
    if (!OWN_LIMIT.has(s.type) && perBlock > rules['support-lines'].max) add('support-lines', s, `${perBlock} support items (max ${rules['support-lines'].max})`);
    const wr = rules['words-per-line'];
    for (const it of items) {
      const n = countWords(it.text);
      if (n > wr.max) add('words-per-line', s, `item has ${n} words: "${it.text.slice(0, 50)}" (max ${wr.max})`, 'error');
      else if (n > wr.target + 2) add('words-per-line', s, `item has ${n} words (target ${wr.target}): "${it.text.slice(0, 50)}"`);
    }
    if (s.type === 'DataFlowScene') {
      for (const n of p.nodes) if (countWords(n.label) > 4) add('words-per-line', s, `node "${n.label}" has more than 4 words`);
    }
    if (SKETCH_SCENES.has(s.type)) lintSketch(s, spec, { kit, runDir, rules, add, frames });
    // Code
    if (s.type === 'CodeDiffScene') {
      const max = rules['code-lines-visible'].max;
      if (p.lines.length > max) add('code-lines-visible', s, `${p.lines.length} lines of code (max ${max})`);
      const ll = vertical ? rules['code-line-length'].maxVertical : rules['code-line-length'].max;
      const longest = Math.max(...p.lines.map((l) => l.text.length));
      if (longest > ll) add('code-line-length', s, `code line has ${longest} characters (max ${ll}${vertical ? ' in a narrow frame' : ''})`);
      const reveal = p.reveal ?? 'none';
      if (!R.effects.codeReveal.includes(reveal)) add('effect-vocabulary', s, `reveal "${reveal}" is not in the vocabulary (${R.effects.codeReveal.join(', ')})`);
      for (const st of p.steps ?? []) {
        if (st.at >= s.duration) add('step-inside-scene', s, `step at ${st.at}s is after the end of the scene (${s.duration}s)`);
        for (const ln of st.lines) if (ln > p.lines.length) add('step-inside-scene', s, `step highlights line ${ln}, but the scene has ${p.lines.length}`);
      }
      const steps = p.steps ?? [];
      if (steps.length) {
        const tail = s.duration - Math.max(...steps.map((x) => x.at));
        const min = rules['no-cut-mid-code'].minTailSeconds;
        if (tail < min) add('no-cut-mid-code', s, `last highlight is ${Math.round(tail * 10) / 10}s from the end; leave at least ${min}s before the cut`);
      }
    }
    if (s.type === 'LogTimelineScene') {
      const max = rules['log-events']?.max ?? 6;
      if (p.events.length > max) add('log-events', s, `${p.events.length} log events on screen (max ${max})`);
      for (const e of p.events) if (e.at !== undefined && e.at >= s.duration) add('step-inside-scene', s, `event at ${e.at}s is after the end of the scene (${s.duration}s)`);
      if (runDir && !s.simulated) for (const m of checkLogScene(s, runDir)) add('log-provenance', s, m);
    }
    if (s.type === 'TerminalScene') {
      const shown = p.lines.length;
      const max = rules['code-lines-visible'].max;
      if (shown > max) add('code-lines-visible', s, `${shown} terminal lines (max ${max})`);
      const ll = vertical ? rules['code-line-length'].maxVertical : rules['code-line-length'].max;
      const longest = Math.max(...p.lines.map((l) => l.text.length + (l.kind === 'cmd' ? 2 : 0)));
      if (longest > ll) add('code-line-length', s, `terminal line has ${longest} characters (max ${ll}${vertical ? ' in a narrow frame' : ''}); cut the output or use a skip line`);
      for (const l of p.lines) if (l.at !== undefined && l.at >= s.duration) add('step-inside-scene', s, `terminal line at ${l.at}s is after the end of the scene (${s.duration}s)`);
      if (!s.simulated) {
        if (!runDir) {
          if (!p.source) add('terminal-provenance', s, 'TerminalScene without props.source: record the session with aav plan --terminal or mark the scene simulated: true');
        } else for (const m of checkTerminalScene(s, runDir)) add('terminal-provenance', s, m);
      }
    }
    if (s.type === 'ChartScene') {
      const max = rules['chart-items']?.max ?? 8;
      if (p.items.length > max) add('chart-items', s, `${p.items.length} items in the chart (max ${max}); group the rest`);
      for (const it of p.items) if (countWords(it.label) > 5) add('words-per-line', s, `chart label "${it.label}" has more than 5 words`);
      if (runDir && !s.simulated) for (const m of checkChartScene(s, runDir, rules['chart-data-source']?.tolerance)) add('chart-data-source', s, m);
    }
    if (s.type === 'DiagramScene') {
      const eff = p.effect ?? 'none';
      if (!R.effects.diagram.includes(eff)) add('effect-vocabulary', s, `effect "${eff}" is not in the vocabulary (${R.effects.diagram.join(', ')})`);
    }
    if (s.type === 'UIDemoScene') {
      const kinds = R.effects.uiHighlight ?? ['click', 'box'];
      for (const h of p.highlights ?? []) {
        if (!kinds.includes(h.kind ?? 'click')) add('effect-vocabulary', s, `highlight "${h.kind}" is not in the vocabulary (${kinds.join(', ')})`);
        if (h.at >= s.duration) add('step-inside-scene', s, `highlight at ${h.at}s is after the end of the scene (${s.duration}s)`);
        if (h.until !== undefined && h.until <= h.at) add('step-inside-scene', s, `highlight has until (${h.until}s) before at (${h.at}s)`);
      }
      for (const z of p.zoom ?? []) {
        if (z.at >= s.duration) add('step-inside-scene', s, `zoom at ${z.at}s is after the end of the scene (${s.duration}s)`);
        if (z.until !== undefined && z.until <= z.at) add('step-inside-scene', s, `zoom has until (${z.until}s) before at (${z.at}s)`);
      }
      const a = assets.get(p.media);
      // a print the user handed over (aav ingest) is a real screen too, with its origin recorded
      const handed = a && ['user', 'downloaded'].includes(a.provenance) && a.source?.sha256;
      if (a && a.provenance === 'captured' && a.simulated) {
        add('capture-provenance', s, `asset "${a.id}" says provenance captured and simulated true at the same time; a real capture is not a simulation`);
      } else if (a && a.provenance !== 'captured' && !handed && !a.simulated && !s.simulated) {
        add('capture-provenance', s, `UIDemoScene shows "${a.id}" (provenance ${a.provenance}) as if it were a real screen; use aav capture, add the user's print with aav ingest, or mark the asset with simulated: true`);
      }
      if (handed) checkMaterial(s, p.media, 'screen');
    }
    if (s.type === 'MediaClipScene') {
      const frames = R.effects.mediaFrame ?? ['auto', 'phone', 'window', 'none'];
      if (!frames.includes(p.frame ?? 'auto')) add('effect-vocabulary', s, `frame "${p.frame}" is not in the vocabulary (${frames.join(', ')})`);
      for (const n of p.notes ?? []) if (n.at >= s.duration) add('step-inside-scene', s, `note at ${n.at}s is after the end of the scene (${s.duration}s)`);
      const a = assets.get(p.media);
      const kind = kindOf(p.media);
      if (a && !s.simulated && !a.simulated) {
        if (a.provenance === 'generated') {
          add('media-provenance', s, `MediaClipScene shows "${a.id}" (provenance generated) as if it were real media; use the user's media (aav ingest) or mark simulated: true`);
        } else if (a.provenance === 'user' || a.provenance === 'downloaded') {
          if (!a.source?.sha256) add('media-provenance', s, `asset "${a.id}" has no source.sha256: ingest the media with aav ingest to record its origin`);
          if (a.provenance === 'downloaded' && (a.source?.rights !== 'confirmed' || !a.source?.url)) {
            add('media-provenance', s, `asset "${a.id}" was downloaded and needs source.url and source.rights "confirmed" (aav ingest <url> --rights-confirmed)`);
          }
        }
      } else if (a && a.simulated && a.provenance === 'captured') {
        add('capture-provenance', s, `asset "${a.id}" says provenance captured and simulated true at the same time; a real capture is not a simulation`);
      }
      const original = (p.audio ?? 'original') === 'original' && kind !== 'image' && a?.hasAudio !== false;
      if (original && s.narration && s.narration.trim()) {
        add('clip-audio-narration', s, 'the scene plays the clip\'s original audio and also has narration; remove the narration here (explain in the next scene) or use audio: "muted"');
      }
      if (kind !== 'image') {
        const len = clipSpan(s, a?.duration).length;
        const qmax = rules['quote-length']?.max ?? 20;
        if (len > qmax) add('quote-length', s, `quoted clip is ${Math.round(len * 10) / 10}s (max ${qmax}s): cut it into shorter clips and explain between them`);
      }
      if (a?.simulated && !s.simulated) add('simulated-marked', s, `asset "${p.media}" is simulated; mark the scene with simulated: true (the badge shows either way)`, 'warning');
    }
    if (s.type === 'MediaScene') {
      const frames = R.effects.mediaFrame ?? ['auto', 'phone', 'window', 'none'];
      if (!frames.includes(p.frame ?? 'none')) add('effect-vocabulary', s, `frame "${p.frame}" is not in the vocabulary (${frames.join(', ')})`);
      const marks = R.effects.mediaStep ?? ['box', 'none'];
      const sentences = narrationSentences(s.narration).length;
      const times = stepTimes(s);
      (p.steps ?? []).forEach((st, k) => {
        if (st.mark && !marks.includes(st.mark)) add('effect-vocabulary', s, `step mark "${st.mark}" is not in the vocabulary (${marks.join(', ')})`);
        if (st.at !== undefined && st.at >= s.duration) add('step-inside-scene', s, `step ${k + 1} at ${st.at}s is after the end of the scene (${s.duration}s)`);
        if (st.sentence !== undefined && st.sentence > sentences) add('step-inside-scene', s, `step ${k + 1} follows sentence ${st.sentence}, but the narration has ${sentences}`);
        if (k > 0 && times[k] < times[k - 1]) add('step-inside-scene', s, `step ${k + 1} starts before step ${k}; steps go in narration order`);
        const m = assets.get(p.media);
        if (st.box && m?.width && m?.height && (st.box.x + st.box.w > m.width + 1 || st.box.y + st.box.h > m.height + 1)) {
          add('step-inside-scene', s, `step ${k + 1} box goes past the media (${m.width}x${m.height} px)`);
        }
      });
      checkMaterial(s, p.media, 'material');
      if (assets.get(p.media)?.simulated && !s.simulated) add('simulated-marked', s, `asset "${p.media}" is simulated; mark the scene with simulated: true (the badge shows either way)`, 'warning');
    }
    // Evidence and simulation
    if (FACTUAL.has(s.type) && !s.simulated && !(s.evidenceIds ?? []).length) add('evidence-required', s, `${s.type} scene without evidenceIds`);
    const evs = (s.evidenceIds ?? []).map((id) => evidence.get(id)).filter(Boolean);
    if (evs.length && evs.every((e) => assets.get(e.ref.material)?.simulated)) {
      add('simulated-marked', s, 'the only evidence for the scene is simulated material; link real evidence');
    }
    if (s.type === 'UIDemoScene' && assets.get(p.media)?.simulated && !s.simulated) {
      add('simulated-marked', s, `asset "${p.media}" is simulated; mark the scene with simulated: true (the badge shows either way)`, 'warning');
    }
    if (s.type === 'DiagramScene' && assets.get(p.asset)?.simulated && !s.simulated) {
      add('simulated-marked', s, `asset "${p.asset}" is simulated; mark the scene with simulated: true (the badge shows either way)`, 'warning');
    }
  });

  // Web sources: every web evidence the scenes use has an https url and the day it was read,
  // and a video that rests on the web lists its sources on screen.
  const topic = (spec.meta.sources ?? []).some((x) => x.kind === 'topic');
  const usedWeb = new Map();
  for (const s of spec.scenes) {
    for (const id of s.evidenceIds ?? []) {
      const e = evidence.get(id);
      if (e?.type === 'web') usedWeb.set(id, e);
    }
  }
  for (const [id, e] of usedWeb) {
    if (!/^https:\/\//i.test(e.ref.url ?? '')) add('web-evidence', null, `web evidence "${id}" needs an https ref.url`, topic ? 'error' : undefined);
    if (!e.ref.accessed) add('web-evidence', null, `web evidence "${id}" has no ref.accessed (day the page was read)`, topic ? 'error' : undefined);
  }
  const listed = new Set(spec.scenes.filter((s) => s.type === 'SourcesScene').flatMap((s) => s.props.items.map((it) => it.evidence)));
  const unlisted = [...usedWeb.keys()].filter((id) => !listed.has(id));
  if (unlisted.length) add('cited-sources', null, `web sources used by the scenes but not shown in a SourcesScene: ${unlisted.join(', ')}`, topic ? 'error' : undefined);
  else if (topic && !listed.size) add('cited-sources', null, 'a researched topic (aav plan --topic) needs web evidence and a SourcesScene that lists it', 'error');

  // Material the user handed over is there to be shown: say so when the plan leaves some out.
  const used = new Set();
  for (const s of spec.scenes) {
    const p = s.props ?? {};
    for (const id of [p.media, p.visual, p.asset, p.logo, p.layout, s.background?.media]) if (id) used.add(id);
  }
  for (const e of spec.evidence ?? []) if (e.ref?.material) used.add(e.ref.material);
  const unused = (spec.assets ?? []).filter((a) => a.role === 'material' && !used.has(a.id)).map((a) => a.id);
  if (unused.length) add('material-unused', null, `material the user handed over is not on screen: ${unused.join(', ')} (show it in a MediaScene, a background or a logo, or drop it from the spec on purpose)`);

  const total = totalDuration(spec);
  const recipe = R.recipes[spec.meta.recipe];
  if (!recipe) add('recipe-known', null, `format "${spec.meta.recipe}" is not in direction/formats.md`);
  else if (total < recipe.min || total > recipe.max) add('total-duration', null, `video is ${total}s; the ${spec.meta.recipe} format calls for ${recipe.min} to ${recipe.max}s`);
  if (spec.meta.draft) add('draft-reviewed', null, 'spec is still a draft (meta.draft: true); review the script and narration and remove draft');
  if (theme) {
    for (const c of checkContrast(theme, rules['contrast-aa'].min)) {
      if (!c.ok) add('contrast-aa', null, `contrast of ${c.fg} on ${c.bg} is ${c.ratio}:1 (min ${rules['contrast-aa'].min}:1)`);
    }
  }
  return {
    ok: !issues.some((x) => x.level === 'error'),
    errors: issues.filter((x) => x.level === 'error'),
    warnings: issues.filter((x) => x.level !== 'error'),
    totalSeconds: total,
  };
}

const round1 = (x) => Math.round(x * 10) / 10;

/**
 * MindMapScene / GraphScene: the steps point at real nodes and follow the narration, the camera
 * stays long enough on each part, the text is big enough at every zoom, the board is not crowded.
 * Uses the same camera plan as the render, so what is checked is what is drawn.
 */
function lintSketch(s, spec, { kit, runDir, rules, add, frames }) {
  const p = s.props;
  let layout;
  const index = spec.scenes.indexOf(s);
  try {
    layout = layoutFor(s, spec, { kit, runDir });
  } catch (err) {
    // without the run folder a graph layout cannot be read yet; validate reports a missing asset
    if (runDir || s.type === 'MindMapScene') add('diagram-steps', s, err.message, 'error');
    return;
  }
  const ids = new Set(layout.nodes.map((n) => n.id));
  const sentences = narrationSentences(s.narration).length;
  const steps = p.steps ?? [];
  steps.forEach((st, k) => {
    const focus = st.focus === 'all' ? [] : Array.isArray(st.focus) ? st.focus : [st.focus];
    const reveal = Array.isArray(st.reveal) ? st.reveal : [];
    for (const id of [...focus, ...reveal]) {
      if (!ids.has(id)) add('diagram-steps', s, `step ${k + 1} points to "${id}", which is not a node (nodes: ${[...ids].slice(0, 12).join(', ')}${ids.size > 12 ? ', ...' : ''})`, 'error');
    }
    if (st.sentence !== undefined && st.sentence > sentences) add('diagram-steps', s, `step ${k + 1} follows sentence ${st.sentence}, but the narration has ${sentences}`, 'error');
    if (st.at !== undefined && st.at >= s.duration) add('diagram-steps', s, `step ${k + 1} at ${st.at}s is after the end of the scene (${s.duration}s)`, 'error');
  });
  if (s.narration && steps.length && steps.every((st) => st.sentence === undefined)) {
    add('diagram-steps', s, 'the scene has narration but no step follows a sentence; set "sentence" so the camera moves when the narration gets there', 'warning');
  }
  const times = stepTimes(s);
  for (let k = 1; k < times.length; k++) {
    if (times[k] < times[k - 1]) add('diagram-steps', s, `step ${k + 1} starts before step ${k}; steps go in narration order`, 'error');
  }
  // dwell: time the camera rests on each step before the next one (or the cut)
  const dw = rules['focus-dwell'];
  if (dw) {
    const ends = [...times.slice(1), s.duration];
    times.forEach((t0, k) => {
      const dwell = ends[k] - t0;
      if (dwell < dw.min) add('focus-dwell', s, `step ${k + 1} lasts ${round1(dwell)}s; the camera needs ${dw.min}s just to get there and settle`, 'error');
      else if (dwell < dw.target) add('focus-dwell', s, `step ${k + 1} lasts ${round1(dwell)}s (target ${dw.target}s or more, so the viewer can read the part)`);
    });
  }
  // legibility at every zoom
  const lg = rules['diagram-legibility'];
  if (lg) {
    for (const frame of frames) {
      const tag = frames.length > 1 ? ` in ${frame.format.name}` : '';
      const plan = planBoardScene(spec, index, { kit, runDir, frame });
      plan.states.forEach((st, k) => {
        // a dive into a node (into or out of a detail) is a pass, not a resting view
        if (st.portal) return;
        const px = st.minFont / frame.unit;
        if (st.overview && px < lg.minOverview) add('diagram-legibility', s, `${k === 0 ? 'the opening view' : `step ${k}`} shows the whole board with ${round1(px)}px text${tag} (min ${lg.minOverview}px at 1080p); split the diagram or focus on a part`, 'warning');
        if (!st.overview && px < lg.minFocus) add('diagram-legibility', s, `step ${k} zooms to text of ${round1(px)}px${tag} (min ${lg.minFocus}px at 1080p); focus on fewer nodes at once`, 'error');
      });
    }
  }
  // size of the board
  const sz = rules['diagram-size'];
  if (sz) {
    const max = layout.kind === 'mindmap' ? sz.maxMindmapNodes : sz.maxGraphNodes;
    if (layout.nodes.length > max) add('diagram-size', s, `${layout.nodes.length} nodes (max ${max}); split it into two scenes`);
    if (layout.kind === 'mindmap') {
      for (const n of layout.nodes) if ((n.children ?? []).length > sz.maxChildren) add('diagram-size', s, `"${n.label}" opens ${n.children.length} children (max ${sz.maxChildren})`);
    }
    for (const n of layout.nodes) if (countWords(n.label) > sz.maxLabelWords) add('diagram-size', s, `node "${n.label.slice(0, 40)}" has ${countWords(n.label)} words (max ${sz.maxLabelWords})`);
  }
}
