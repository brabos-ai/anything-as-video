// Caption styles. Contract of each module: { id, summary, words, defaults, css(opts) -> string, html(cue, opts) -> string }.
// words = false: the cue is a block of the sentence (captionCues). words = true: the cue has timed words
// (wordCaptionCues), from the voice's own timings when there is a voice. A new style is a module here.
import * as block from './block.mjs';
import * as karaoke from './karaoke.mjs';
import * as highlight from './highlight.mjs';
import * as pop from './pop.mjs';

export const CAPTION_STYLES = Object.fromEntries([block, karaoke, highlight, pop].map((m) => [m.id, m]));

/** The style and its settings for a spec: spec.captions on top of the style's defaults. */
export function captionStyle(spec) {
  const opts = spec.captions ?? {};
  const style = CAPTION_STYLES[opts.style ?? 'block'];
  if (!style) throw new Error(`unknown caption style "${opts.style}" (${Object.keys(CAPTION_STYLES).join(', ')})`);
  return { style, opts: { ...style.defaults, ...opts } };
}
