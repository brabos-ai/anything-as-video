// Block: the caption as it always was, a sentence (or up to 12 words of it) at a time.
import { esc } from './common.mjs';

export const id = 'block';
export const words = false;
export const summary = 'A block of up to 12 words of the sentence being spoken (default).';
export const defaults = {};
export function css() {
  return '';
}
export function html(cue) {
  return `<span>${esc(cue.text)}</span>`;
}
