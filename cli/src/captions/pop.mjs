// Pop: the words appear one by one as they are spoken; the word being said is in the highlight color.
import { colors, wordCss, wordSpans, wordWindow } from './common.mjs';

export const id = 'pop';
export const words = true;
export const summary = 'Pop: each word pops in the moment it is spoken; the word being said is in the highlight color.';
export const defaults = { maxWords: 4 };
export function css(opts) {
  const c = colors(opts);
  // no box: the words appear in place, and a box would show empty around the words still to come
  return `${wordCss(id, opts)}
.aav-cap-pop>span{background:transparent;text-shadow:0 .06em .2em rgba(0,0,0,.65)}
.aav-cap-pop .w{color:${c.ink};font-weight:800}
@keyframes aav-cap-pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes aav-cap-now{0%,92%{color:${c.hl}}100%{color:${c.ink}}}
@keyframes aav-cap-now-last{from,to{color:${c.hl}}}`;
}
export function html(cue) {
  return wordSpans(cue, (i) => {
    const w = wordWindow(cue, i);
    return `animation:aav-cap-pop .18s cubic-bezier(.3,1.5,.6,1) ${w.on}s both,${w.last ? 'aav-cap-now-last' : 'aav-cap-now'} ${Math.max(0.06, w.off - w.on).toFixed(3)}s linear ${w.on}s both`;
  });
}
