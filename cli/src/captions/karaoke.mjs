// Karaoke: the phrase shows whole and each word fills with the highlight color as it is spoken, and stays lit.
import { colors, wordCss, wordSpans, wordWindow } from './common.mjs';

export const id = 'karaoke';
export const words = true;
export const summary = 'Karaoke: the phrase shows whole and each word lights up in the highlight color as it is spoken.';
export const defaults = { maxWords: 6 };
export function css(opts) {
  const c = colors(opts);
  return `${wordCss(id, opts)}
.aav-cap-karaoke .w{color:${c.ink}}
@keyframes aav-cap-lit{from{color:${c.ink}}to{color:${c.hl}}}`;
}
export function html(cue) {
  return wordSpans(cue, (i) => {
    const w = wordWindow(cue, i);
    return `animation:aav-cap-lit ${w.spoken}s linear ${w.on}s both`;
  });
}
