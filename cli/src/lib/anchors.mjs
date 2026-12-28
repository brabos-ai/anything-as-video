/**
 * Word anchors: a time field of a scene may name a word of that scene's narration instead of a number
 * of seconds, as { "word": "e-mail", "sentence": 1, "occurrence": 1, "offset": -0.2 }. This module is
 * the only place that turns an anchor into seconds: the moment the first word of the match starts,
 * plus the offset. The times come from the voice (scene.voiceWords) or, without one, from the same
 * estimate the captions use. Everything after it (compose, lint, segment hashes, QA, review) sees numbers.
 *
 * Words are matched in the narration as written (never in the lexicon's respelling): case, accents
 * and punctuation do not count, and a hyphen may be written or left out ("e-mail", "email", "e mail").
 * sentence and occurrence count from 1; occurrence counts inside the sentence when one is given.
 */
import { narrationSentences, quantizeSpec, sceneWords } from './timing.mjs';

export const isAnchor = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Speech rate and silence around it, to guess how long a voiced scene will last before the voice exists.
const WORDS_PER_SECOND = { 'pt-BR': 2.6, 'en-US': 2.7 };
const SPEECH_PADDING = 1;

/** Where each scene type takes a time that may be anchored: [list in props, time keys]. */
const LISTS = {
  UIDemoScene: [['highlights', ['at', 'until']], ['zoom', ['at', 'until']]],
  BulletScene: [['bullets', ['at']]],
  CodeDiffScene: [['steps', ['at']]],
  DataFlowScene: [['nodes', ['at']]],
  LogTimelineScene: [['events', ['at']]],
  TerminalScene: [['lines', ['at']]],
  SourcesScene: [['items', ['at']]],
  MediaClipScene: [['notes', ['at']]],
};
const SINGLE = { BeforeAfterScene: 'afterAt', MediaScene: 'pauseAt' };

/** The anchored fields of a scene: [{ list, index, key, name, pointer, anchor }]. */
function anchoredFields(scene) {
  const p = scene.props ?? {};
  const out = [];
  for (const [list, keys] of LISTS[scene.type] ?? []) {
    (p[list] ?? []).forEach((item, index) => {
      for (const key of keys) {
        if (isAnchor(item?.[key])) out.push({ list, index, key, name: `${list}[${index}].${key}`, pointer: `${list}/${index}/${key}`, anchor: item[key] });
      }
    });
  }
  const key = SINGLE[scene.type];
  if (key && isAnchor(p[key])) out.push({ list: null, index: null, key, name: key, pointer: key, anchor: p[key] });
  return out;
}

/** A text as compared: its letters and digits, and where hyphens or other punctuation split them. */
function shape(words) {
  let key = '';
  const spaces = [];
  const inner = [];
  for (const word of words) {
    const pieces = word.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!pieces.length) continue;
    if (key) spaces.push(key.length);
    pieces.forEach((piece, i) => {
      if (i) inner.push(key.length);
      key += piece;
    });
  }
  return { key, spaces, inner };
}

/** Every run of narration words that says `query`: [{ first, last }] as indexes of `words`. */
export function findWords(query, words) {
  const want = shape(String(query).split(/\s+/));
  if (!want.key) return [];
  const own = words.map((w) => shape([w]));
  const found = [];
  for (let first = 0; first < words.length; first++) {
    if (!own[first].key) continue;
    let key = '';
    for (let last = first; last < words.length && key.length < want.key.length; last++) {
      key += own[last].key;
      if (key !== want.key) continue;
      const got = shape(words.slice(first, last + 1));
      // a space on one side must be a space or a hyphen on the other ("no tá" does not say "nota")
      const fits = got.spaces.every((i) => want.spaces.includes(i) || want.inner.includes(i)) && want.spaces.every((i) => got.spaces.includes(i) || got.inner.includes(i));
      if (fits) found.push({ first, last });
      break;
    }
  }
  return found;
}

/** The narration's words, each with its sentence (from 1), split as the voice and the captions split them. */
function narrationWords(scene) {
  return narrationSentences(scene.narration).flatMap((s, i) => s.text.split(' ').map((w) => ({ w, sentence: i + 1 })));
}

/** Start of each narration word in the scene: the voice's timings, or the captions' estimate. */
function wordStarts(scene, words) {
  const voiced = scene.voiceWords;
  // timings left by a render of an older narration do not count
  if (voiced?.length === words.length && voiced.every((w, i) => w.w === words[i].w)) return voiced.map((w) => w.start);
  return sceneWords({ ...scene, voiceWords: undefined, voiceCues: undefined }).map((w) => w.start);
}

function context(words, { first, last }) {
  const before = words.slice(Math.max(0, first - 3), first).map((x) => x.w);
  const hit = words.slice(first, last + 1).map((x) => x.w);
  const after = words.slice(last + 1, last + 4).map((x) => x.w);
  return `"${first > 3 ? '… ' : ''}${[...before, `[${hit.join(' ')}]`, ...after].join(' ')}${last + 4 < words.length ? ' …' : ''}"`;
}

/** The match the anchor names, or { code, message } saying why there is not exactly one. */
function pick(anchor, words) {
  const said = JSON.stringify(anchor.word);
  const all = findWords(anchor.word, words.map((x) => x.w));
  if (!all.length) {
    const narration = words.map((x) => x.w).join(' ');
    return { code: 'anchor-not-found', message: `${said} is not said in this scene's narration. Use a whole word or phrase of it, as written (not the lexicon's pronunciation). Narration: "${narration}"` };
  }
  const options = (list, bySentence) => list.map((m) => {
    const sentence = words[m.first].sentence;
    const same = list === all && !bySentence ? all : all.filter((x) => words[x.first].sentence === sentence);
    const n = same.indexOf(m) + 1;
    return `${bySentence ? `"sentence": ${sentence}, ` : ''}"occurrence": ${n}${bySentence ? '' : ` (sentence ${sentence})`} in ${context(words, m)}`;
  }).join('; ');
  let pool = all;
  if (anchor.sentence !== undefined) {
    const sentences = words.at(-1).sentence;
    if (anchor.sentence > sentences) return { code: 'anchor-sentence', message: `sentence ${anchor.sentence} is out of range: the narration has ${sentences} (counted from 1). ${said} is at: ${options(all, true)}` };
    pool = all.filter((m) => words[m.first].sentence === anchor.sentence);
    if (!pool.length) return { code: 'anchor-sentence', message: `${said} is not in sentence ${anchor.sentence}. It is at: ${options(all, true)}` };
  }
  const where = anchor.sentence === undefined ? 'the narration' : `sentence ${anchor.sentence}`;
  if (anchor.occurrence !== undefined) {
    if (anchor.occurrence > pool.length) return { code: 'anchor-occurrence', message: `occurrence ${anchor.occurrence} is out of range: ${said} is said ${pool.length} time(s) in ${where}. Options: ${options(pool, false)}` };
    return { match: pool[anchor.occurrence - 1] };
  }
  if (pool.length > 1) return { code: 'anchor-ambiguous', message: `${said} is said ${pool.length} times in ${where}: add "occurrence" (counted in ${where})${anchor.sentence === undefined ? ' or "sentence"' : ''}. Options: ${options(pool, false)}` };
  return { match: pool[0] };
}

const floor3 = (x) => Math.floor(x * 1000 + 1e-6) / 1000;
const round3 = (x) => Math.round(x * 1000) / 1000;

/**
 * One scene with its anchors turned into seconds, inside the scene: never below 0, a start never
 * later than the last frame and an "until" never past the end. The scene gets `anchors`, what each
 * number came from. A field that cannot be resolved becomes 0 and is reported in `errors`.
 * With `estimated` (a voice is still to come), an "until" that only the guessed times put at or before
 * "at" is a warning, and is left out of the scene so that nothing else judges the guess.
 */
function resolveScene(scene, index, fps, estimated) {
  const fields = anchoredFields(scene);
  if (!fields.length) return { scene, errors: [], warnings: [] };
  const errors = [];
  const warnings = [];
  const issue = (f, code, message) => ({ code, path: `/scenes/${index}/props/${f.pointer}`, message: `scene ${scene.id}, ${f.name}: ${message}` });
  const fail = (...args) => errors.push(issue(...args));
  const words = narrationWords(scene);
  const starts = words.length ? wordStarts(scene, words) : [];
  const props = structuredClone(scene.props);
  const anchors = [];
  const raw = new Map();
  const firstWord = new Map();
  for (const f of fields) {
    const holder = f.list ? props[f.list][f.index] : props;
    holder[f.key] = 0;
    if (!words.length) {
      fail(f, 'anchor-no-narration', 'a word anchor needs narration in the same scene. Add "narration" or use a number of seconds.');
      continue;
    }
    const got = pick(f.anchor, words);
    if (!got.match) {
      fail(f, got.code, got.message);
      continue;
    }
    const said = starts[got.match.first];
    const time = said + (f.anchor.offset ?? 0);
    const low = f.key === 'pauseAt' ? 1 / fps : 0;
    const high = f.key === 'until' ? scene.duration : scene.duration - 1 / fps;
    const value = Math.min(floor3(Math.max(low, high)), Math.max(f.key === 'pauseAt' ? Math.ceil(low * 1000) / 1000 : 0, round3(time)));
    holder[f.key] = value;
    raw.set(f.name, time);
    firstWord.set(f.name, got.match.first);
    anchors.push({ field: f.name, ...f.anchor, sentence: words[got.match.first].sentence, matched: words.slice(got.match.first, got.match.last + 1).map((x) => x.w).join(' '), said: round3(said), at: value, clamped: Math.abs(value - time) > 0.002 });
  }
  // "until" must come after "at": compared before clamping, only where an anchor is involved
  for (const f of fields) {
    if (!f.list || (f.key !== 'at' && f.key !== 'until')) continue;
    const item = scene.props[f.list][f.index];
    if (item.until === undefined || (f.key === 'until' && isAnchor(item.at))) continue;
    const time = (key) => (isAnchor(item[key]) ? raw.get(`${f.list}[${f.index}].${key}`) : item[key]);
    const at = time('at');
    const until = time('until');
    if (at === undefined || until === undefined || until > at) continue;
    const field = { name: `${f.list}[${f.index}].until`, pointer: `${f.list}/${f.index}/until` };
    // wrong with any voice: "at" is an anchor and "until" is a word not said after it, or a number not
    // after its offset (no word starts before 0), with no larger offset to make up for it
    const offset = (key) => item[key].offset ?? 0;
    const certain = isAnchor(item.at) && (isAnchor(item.until)
      ? firstWord.get(field.name) <= firstWord.get(`${f.list}[${f.index}].at`) && offset('until') <= offset('at')
      : item.until <= offset('at'));
    if (!estimated || certain) {
      fail(field, 'anchor-until', `"until" resolves to ${round3(until)}s, not after "at" (${round3(at)}s). Anchor "until" to a later word or give it a larger "offset".`);
    } else {
      warnings.push(issue(field, 'anchor-until', `with estimated times (there is no voice yet), "until" (${round3(until)}s) is not after "at" (${round3(at)}s). "aav render" checks the real times after the voice.`));
      delete props[f.list][f.index].until;
    }
  }
  return { scene: { ...scene, props, anchors }, errors, warnings };
}

/**
 * The spec with every anchor turned into seconds, using the scene durations and word timings it has.
 * A spec without anchors comes back as it is (the same object).
 */
export function resolveAnchors(spec, { estimated = false } = {}) {
  const fps = spec.format?.fps ?? 30;
  const done = spec.scenes.map((s, i) => resolveScene(s, i, fps, estimated));
  const errors = done.flatMap((d) => d.errors);
  const warnings = done.flatMap((d) => d.warnings);
  const changed = done.some((d, i) => d.scene !== spec.scenes[i]);
  return { spec: changed ? { ...spec, scenes: done.map((d) => d.scene) } : spec, errors, warnings };
}

/**
 * resolveAnchors before there is any voice (validation and direction lint). With `voiced`, a scene
 * with anchors is first given the length its speech is likely to need, as the voice will.
 */
export function estimateAnchors(spec, { voiced = false } = {}) {
  const wps = WORDS_PER_SECOND[spec.meta?.language] ?? 2.6;
  const scenes = spec.scenes.map((s) => {
    if (!anchoredFields(s).length) return s;
    const duration = voiced ? Math.max(s.duration, narrationWords(s).length / wps + SPEECH_PADDING) : s.duration;
    return quantizeSpec({ format: spec.format, scenes: [{ ...s, duration }] }).scenes[0];
  });
  return scenes.some((s, i) => s !== spec.scenes[i]) ? resolveAnchors({ ...spec, scenes }, { estimated: voiced }) : { spec, errors: [], warnings: [] };
}
