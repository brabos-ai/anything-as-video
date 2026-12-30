/**
 * A small CSS parser for agent backgrounds: it rewrites every rule so that it can only reach the
 * background layer it came in, and serializes the tree again, so nothing unbalanced gets through.
 * Accepted: style rules, @media, @supports, @container and @keyframes. Nesting is rejected, so a
 * selector is always read on its own.
 */

export class CssError extends Error {
  constructor(message, snippet) {
    super(message);
    this.snippet = snippet;
  }
}

const GROUP_RULES = new Set(['media', 'supports', 'container']);
const KEYFRAMES = new Set(['keyframes', '-webkit-keyframes']);

/** Removes comments, leaving strings and escapes alone. */
function stripComments(css) {
  let out = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\\') out += c + (css[++i] ?? '');
    else if (c === '"' || c === "'") {
      const end = stringEnd(css, i);
      out += css.slice(i, end + 1);
      i = end;
    } else if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) throw new CssError('unterminated comment', css.slice(i, i + 60));
      out += ' ';
      i = end + 1;
    } else out += c;
  }
  return out;
}

function stringEnd(css, start) {
  for (let i = start + 1; i < css.length; i++) {
    if (css[i] === '\\') i++;
    else if (css[i] === css[start]) return i;
    else if (css[i] === '\n' || css[i] === '\r' || css[i] === '\f') break;
  }
  throw new CssError('unterminated string', css.slice(start, start + 60));
}

/**
 * Index of the first of `stops` outside strings, escapes, () and [] (and {} when braces is true),
 * or -1. Throws on a ( or [ that does not close.
 */
function scan(css, from, stops, { braces = false } = {}) {
  const open = [];
  for (let i = from; i < css.length; i++) {
    const c = css[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") i = stringEnd(css, i);
    else if (!open.length && stops.includes(c)) return i;
    else if (c === '(' || c === '[' || (braces && c === '{')) open.push(c === '(' ? ')' : c === '[' ? ']' : '}');
    else if (c === ')' || c === ']' || (braces && c === '}')) {
      if (open.pop() !== c) throw new CssError(`unbalanced "${c}"`, css.slice(Math.max(0, i - 40), i + 20));
    }
  }
  if (open.length) throw new CssError(`missing "${open.at(-1)}"`, css.slice(from, from + 60));
  return -1;
}

/** Splits on a separator outside strings, () and []. */
export function splitTop(text, sep) {
  const out = [];
  let from = 0;
  for (;;) {
    const i = scan(text, from, sep);
    if (i < 0) break;
    out.push(text.slice(from, i));
    from = i + 1;
  }
  out.push(text.slice(from));
  return out;
}

function parseRules(css) {
  const rules = [];
  let i = 0;
  while (i < css.length) {
    if (/\s/.test(css[i])) {
      i++;
      continue;
    }
    const stop = scan(css, i, '{};');
    if (stop < 0) throw new CssError('text outside a rule', css.slice(i, i + 60));
    const prelude = css.slice(i, stop).trim();
    if (css[stop] !== '{') {
      if (prelude.startsWith('@')) throw new CssError(`${prelude.split(/[\s(]/)[0]} is not allowed`, prelude.slice(0, 60));
      throw new CssError(`unexpected "${css[stop]}"`, css.slice(i, stop + 20));
    }
    const end = scan(css, stop + 1, '}', { braces: true });
    if (end < 0) throw new CssError('missing "}"', css.slice(i, i + 60));
    const body = css.slice(stop + 1, end);
    // an escaped space or line break would be cut by the trim and escape what follows the selector
    if (/(^|[^\\])(\\\\)*\\(\s|$)/.test(prelude)) throw new CssError('a backslash before a space or at the end of a selector is not allowed', prelude.slice(0, 60));
    const at = prelude.match(/^@([-\w]+)\s*([\s\S]*)$/);
    if (at) {
      const name = at[1].toLowerCase();
      if (GROUP_RULES.has(name)) rules.push({ at: name, params: at[2], rules: parseRules(body) });
      else if (KEYFRAMES.has(name)) {
        const frames = parseRules(body);
        for (const f of frames) {
          if (f.at || !/^\s*(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*\s*$/i.test(f.selector)) throw new CssError('invalid keyframe selector', (f.selector ?? `@${f.at}`).slice(0, 60));
        }
        if (!/^-?[A-Za-z_][\w-]*$/.test(at[2]) || /^(none|initial|inherit|unset|linear|ease|infinite|alternate|normal|reverse|forwards|backwards|both|running|paused)$/i.test(at[2])) throw new CssError('invalid @keyframes name', prelude.slice(0, 60));
        rules.push({ at: name, name: at[2], rules: frames });
      } else throw new CssError(`@${name} is not allowed (only @media, @supports, @container and @keyframes)`, prelude.slice(0, 60));
    } else {
      if (!prelude) throw new CssError('rule without a selector', css.slice(i, i + 40));
      if (scan(body, 0, '{') >= 0) throw new CssError('CSS nesting is not supported; write each rule on its own', prelude.slice(0, 60));
      rules.push({ selector: prelude, body });
    }
    i = end + 1;
  }
  return rules;
}

export function parseCss(css) {
  return parseRules(stripComments(String(css)));
}

export function keyframeNames(rules, out = new Set()) {
  for (const r of rules) {
    if (r.name) out.add(r.name);
    else if (r.rules) keyframeNames(r.rules, out);
  }
  return out;
}

// What stands for the page in a selector: the background layer takes its place.
const ROOTS = /^(:root|:scope|html(?![\w-])|body(?![\w-])|#root(?![\w-]))/i;

/** One complex selector, held inside `scope`. Null when it could only match outside it. */
function scopeSelector(selector, scope) {
  let rest = selector.trim();
  let isRoot = false;
  let compound = '';
  for (;;) {
    const m = rest.match(ROOTS);
    if (!m) break;
    isRoot = true;
    rest = rest.slice(m[0].length);
    // what qualifies the root (.dark, :hover, ::after, [data-x]) stays on the layer
    const end = scan(rest, 0, ' \t\n\r\f>+~');
    compound += end < 0 ? rest : rest.slice(0, end);
    rest = end < 0 ? '' : rest.slice(end).trim().replace(/^>\s*(?=(:root|html|body|#root)(?![\w-]))/i, '');
    compound = compound.replace(ROOTS, '');
  }
  // a sibling of the layer is scene content
  if (/^[+~]/.test(rest)) return null;
  if (!isRoot) return `${scope} ${rest}`;
  return rest ? `${scope}${compound} ${rest}` : `${scope}${compound}`;
}

/** Applies the renames to ids in selectors (#x), leaving strings alone. */
function renameIds(selector, ids) {
  return selector.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|#([A-Za-z_][\w-]*)/g, (m, str, id) => (str || !ids.has(id) ? m : `#${ids.get(id)}`));
}

export function renameUrls(value, ids) {
  return value.replace(/url\(\s*(['"]?)#([A-Za-z_][\w.-]*)\1\s*\)/gi, (m, q, id) => (ids.has(id) ? `url(${q}#${ids.get(id)}${q})` : m));
}

/** The declarations of a block (or a style attribute) with keyframe names and ids renamed. */
export function renameDeclarations(body, { names, ids }) {
  return splitTop(body, ';')
    .map((decl) => {
      const colon = decl.indexOf(':');
      if (colon < 0) return decl;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      let value = renameUrls(decl.slice(colon + 1), ids);
      if (/^(-webkit-)?animation(-name)?$/.test(prop) || prop.startsWith('--')) {
        value = value.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<![\w.#-])(-?[A-Za-z_][\w-]*)(?![\w(-])/g, (m, str, word) => (str || !names.has(word) ? m : names.get(word)));
      }
      return `${decl.slice(0, colon)}:${value}`;
    })
    .join(';');
}

/**
 * The CSS with every selector held inside `scope`, keyframes renamed by `names` (Map) and ids by `ids`.
 */
export function scopeCss(css, { scope, names = new Map(), ids = new Map() }) {
  const write = (rules) =>
    rules
      .map((r) => {
        if (r.name) return `@${r.at} ${names.get(r.name) ?? r.name}{${r.rules.map((f) => `${f.selector}{${renameDeclarations(f.body, { names, ids })}}`).join('')}}`;
        if (r.at) return `@${r.at} ${r.params}{\n${write(r.rules)}\n}`;
        const selectors = splitTop(r.selector, ',').map((s) => scopeSelector(renameIds(s, ids), scope)).filter(Boolean);
        return selectors.length ? `${selectors.join(',')}{${renameDeclarations(r.body, { names, ids })}}` : '';
      })
      .filter(Boolean)
      .join('\n');
  return write(parseCss(css)).replace(/<\//g, '<\\/');
}
