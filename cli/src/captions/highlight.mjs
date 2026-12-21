// Highlight: the phrase shows whole and a colored box jumps onto each word while it is spoken.
import { colors, wordCss, wordSpans, wordWindow } from './common.mjs';

export const id = 'highlight';
export const words = true;
export const summary = 'Highlight: the phrase shows whole and a colored box moves onto each word while it is spoken.';
export const defaults = { maxWords: 4 };
export function css(opts) {
  const c = colors(opts);
  const off = `background-color:transparent;color:${c.ink}`;
  const on = `background-color:${c.hl};color:${c.boxText}`;
  return `${wordCss(id, opts)}
.aav-cap-highlight .w{${off};padding:0 .1em;margin:0 -.1em;border-radius:.16em}
@keyframes aav-cap-box{0%{${off}}4%,96%{${on}}100%{${off}}}
@keyframes aav-cap-box-last{0%{${off}}4%,100%{${on}}}`;
}
export function html(cue) {
  return wordSpans(cue, (i) => {
    const w = wordWindow(cue, i);
    return `animation:${w.last ? 'aav-cap-box-last' : 'aav-cap-box'} ${Math.max(0.06, w.off - w.on).toFixed(3)}s linear ${w.on}s both`;
  });
}
