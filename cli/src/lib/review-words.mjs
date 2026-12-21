/** Words of on-screen labels and of the narration, matched loosely (accents, case, plurals). */


const STOP = new Set(
  'the and for with that this from into your you are was were will have has had not but our out its their them then than what when where which while also each more most some such only over just very about after before here there these those they does done como para pelo pela com que uma umas uns dos das nos nas não mais isso esse essa este esta aqui onde quando seu sua seus suas ele ela eles elas tem são está estão foi ser ter faz fazer cada muito pode'.split(
    ' ',
  ),
);

export function norm(w) {
  return String(w)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Words of a label worth listening for: 4+ letters or a number, not a function word. */
export function keywords(text) {
  return [...new Set(String(text ?? '').split(/[\s/._:,;()[\]{}"'`!?<>]+/).map(norm).filter((w) => (w.length >= 4 || /\d/.test(w)) && !STOP.has(w)))];
}

function sameWord(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  const n = Math.min(5, a.length, b.length);
  return a.slice(0, n) === b.slice(0, n) && Math.abs(a.length - b.length) <= 4;
}

/** Times (in the scene) when the narration says one of the label's key words. */
export function mentions(text, words) {
  const keys = keywords(text);
  if (!keys.length) return null;
  return words.filter((w) => keys.some((k) => sameWord(k, norm(w.w))));
}

