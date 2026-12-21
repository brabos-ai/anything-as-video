import { escapeHtml as esc } from '../lib/util.mjs';

export { esc };

const r3 = (x) => Math.round(x * 1000) / 1000;

/** Colors of a word style: the spec's hex colors, or the theme's (any theme has these). */
export function colors(opts = {}) {
  return {
    ink: opts.color ?? 'var(--ink)',
    hl: opts.highlight ?? 'var(--badge)',
    boxText: opts.boxText ?? 'var(--badgeInk)',
  };
}

/**
 * When word i of a cue is on, in seconds from the cue's start (a caption is its own clip, so its
 * CSS animations count from the cue): from a hair before it is spoken until the next word, or
 * until the cue ends for the last word (last = true).
 */
export function wordWindow(cue, i) {
  const w = cue.words[i];
  const on = Math.max(0, w.start - cue.start - 0.03);
  const next = cue.words[i + 1];
  const off = next ? Math.max(on + 0.05, next.start - cue.start - 0.03) : cue.end - cue.start;
  return { on: r3(on), off: r3(off), spoken: r3(Math.max(0.06, w.end - w.start)), last: !next };
}

/** The cue's words as spans, each with the inline style `style(i)` gives (its animations). */
export function wordSpans(cue, style) {
  return `<span class="aav-cap-line">${cue.words.map((w, i) => `<span class="w" style="${style(i)}">${esc(w.w)}</span>`).join(' ')}</span>`;
}

/** What every word style shares: the words stay on one baseline and can scale on their own. */
export function wordCss(id, opts = {}) {
  return `.aav-cap-${id} .w{display:inline-block}${opts.uppercase ? `\n.aav-cap-${id} .aav-cap-line{text-transform:uppercase}` : ''}`;
}
