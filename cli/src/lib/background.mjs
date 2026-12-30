/**
 * Backgrounds written by the agent: css and/or inline svg, for the whole video (spec.background) or
 * one scene (scene.background). This module checks them (size and what they may contain) and turns
 * one into the layer behind a scene, scoped so it cannot touch the scene's content.
 */
import { CssError, keyframeNames, parseCss, renameDeclarations, renameUrls, scopeCss, splitTop } from './css-scope.mjs';

export const MAX_BACKGROUND_BYTES = 65536;

/** The background of a scene: its own, or else the video's. */
export function effectiveBackground(spec, scene) {
  return scene.background ?? spec.background ?? null;
}

export const isAgentBackground = (bg) => Boolean(bg && (bg.css || bg.svg));
export const hasAgentBackground = (spec) => spec.scenes.some((s) => isAgentBackground(effectiveBackground(spec, s)));

const SVG_ELEMENTS = new Set(
  ['svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath', 'linearGradient', 'radialGradient', 'stop', 'pattern', 'mask', 'clipPath', 'marker', 'title', 'desc', 'style', 'filter',
    'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence']
    .map((n) => n.toLowerCase()),
);
const TEXT_ONLY = new Set(['style', 'title', 'desc']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** HTML character references, numeric and the few named ones; others stay as written. */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);?/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

/** CSS backslash escapes, as the browser reads them. */
function unescapeCss(s) {
  return s.replace(/\\([0-9a-f]{1,6})[ \t\n\r\f]?|\\([\s\S])/gi, (m, hex, ch) => {
    if (ch !== undefined) return /[\n\r\f]/.test(ch) ? '' : ch;
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

const snippetAt = (text, index) => text.slice(Math.max(0, index - 10), index + 60).replace(/\s+/g, ' ').trim();

const FORBIDDEN_TAG = /<\s*\/?\s*(script|foreignobject|iframe|object|embed|audio|video|link|meta|base|animatetransform|animatemotion|animatecolor|animate|set|mpath)(?![\w-])/i;

/** Patterns that are wrong wherever they show up. Returns { message, snippet } or null. */
function forbiddenText(text, { css }) {
  const found = (re, message) => {
    const m = re.exec(text);
    return m && { message: typeof message === 'function' ? message(m) : message, snippet: snippetAt(text, m.index) };
  };
  return (
    found(FORBIDDEN_TAG, (m) => `<${m[1].toLowerCase()}> is not allowed`) ??
    (css
      ? found(/<(?=[a-z/!?])/i, 'markup inside CSS is not allowed') ??
        found(/(?<![\w-])on[a-z]+\s*=/i, 'event handler attributes (on*) are not allowed') ??
        found(/@\s*(import|font-face)/i, (m) => `@${m[1].toLowerCase()} is not allowed`) ??
        badUrl(text)
      : null) ??
    found(/(javascript|vbscript)\s*:|expression\s*\(|-moz-binding|(?<![\w-])behavior\s*:/i, 'script in a value is not allowed')
  );
}

/** url() may only point inside the document (#id); the other ways to load something are refused. */
function badUrl(text) {
  const other = /(?<![\w-])(-webkit-)?(image-set|image|cross-fade|src)\s*\(/i.exec(text);
  if (other) return { message: `${other[2].toLowerCase()}() is not allowed`, snippet: snippetAt(text, other.index) };
  const re = /url\s*\(/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!/^url\(\s*(['"]?)#[A-Za-z_][\w.-]*\1\s*\)/i.test(text.slice(m.index))) {
      return { message: 'url() may only point to an #id of this background (no http:, https:, data:, file: or relative paths)', snippet: snippetAt(text, m.index) };
    }
  }
  return null;
}

/** Errors of a piece of CSS (the css field, a <style> or a style attribute). */
function cssProblem(css) {
  for (const variant of new Set([css, unescapeCss(css), decodeEntities(css), unescapeCss(decodeEntities(css))])) {
    const hit = forbiddenText(variant, { css: true });
    if (hit) return hit;
  }
  return null;
}

class SvgError extends Error {
  constructor(message, snippet) {
    super(message);
    this.snippet = snippet;
  }
}

/**
 * Strict reading of the svg field, narrower than what a browser accepts: anything it cannot read the
 * same way the browser would is an error. Returns tokens { type: 'open'|'close'|'text'|'comment' }.
 */
function parseSvg(svg) {
  const src = svg.replace(/^\s*<\?xml\s[^<>]*\?>/, '');
  const tokens = [];
  const stack = [];
  let i = 0;
  const fail = (message, at = i) => {
    throw new SvgError(message, snippetAt(src, at));
  };
  while (i < src.length) {
    if (src[i] !== '<') {
      let end = src.indexOf('<', i);
      if (end < 0) end = src.length;
      const text = src.slice(i, end);
      if (!stack.length && text.trim()) fail('text outside <svg>');
      tokens.push({ type: 'text', text, parent: stack.at(-1) });
      i = end;
      continue;
    }
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      const body = src.slice(i + 4, end);
      if (end < 0 || /^-?>/.test(body) || body.includes('--')) fail('malformed comment');
      if (TEXT_ONLY.has(stack.at(-1))) fail(`only text may go inside <${stack.at(-1)}>`);
      i = end + 3;
      continue;
    }
    const tag = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)/.exec(src.slice(i, i + 80));
    if (!tag) fail('this is not an SVG tag');
    const [head, closing, name] = tag;
    const lower = name.toLowerCase();
    if (!SVG_ELEMENTS.has(lower)) fail(`<${name}> is not allowed in a background`);
    const start = i;
    i += head.length;
    if (closing) {
      const end = /^\s*>/.exec(src.slice(i));
      if (!end || stack.pop() !== lower) fail(`</${name}> does not match an open tag`, start);
      i += end[0].length;
      tokens.push({ type: 'close', name });
      continue;
    }
    if (TEXT_ONLY.has(stack.at(-1))) fail(`only text may go inside <${stack.at(-1)}>`, start);
    if (!stack.length && lower !== 'svg') fail('the svg field must be made of <svg> elements', start);
    const attrs = [];
    let selfClose = false;
    for (;;) {
      const rest = src.slice(i);
      const end = /^\s*(\/?)>/.exec(rest);
      if (end) {
        selfClose = Boolean(end[1]);
        i += end[0].length;
        break;
      }
      const attr = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*("[^"]*"|'[^']*')/.exec(rest);
      if (!attr) fail(`<${name}>: attributes are written name="value"`, start);
      attrs.push({ name: attr[1], raw: attr[2].slice(1, -1), source: attr[0].trim() });
      i += attr[0].length;
    }
    tokens.push({ type: 'open', name, attrs, selfClose });
    if (!selfClose) stack.push(lower);
  }
  if (stack.length) fail(`<${stack.at(-1)}> is not closed`, Math.max(0, src.length - 40));
  return tokens;
}

const unknownEntity = (s) => [...s.matchAll(/&([a-z][a-z0-9]*);?/gi)].find((m) => !Object.hasOwn(ENTITIES, m[1].toLowerCase()));

function checkAttribute(tag, attr) {
  const name = attr.name.toLowerCase();
  const fail = (message) => {
    throw new SvgError(message, `<${tag} ${attr.source}>`.replace(/\s+/g, ' ').slice(0, 100));
  };
  if (name.startsWith('on')) fail(`event attribute ${attr.name} is not allowed`);
  if (name.startsWith('data-')) fail(`${attr.name}: data-* attributes are not allowed`);
  if (name === 'class' && /(^|\s)(aav-|clip(\s|$))/.test(decodeEntities(attr.raw))) fail('the class names "clip" and "aav-*" belong to the video');
  if (['src', 'srcset', 'data', 'action', 'formaction', 'poster', 'xml:base'].includes(name)) fail(`attribute ${attr.name} is not allowed`);
  if (name === 'xmlns' || name.startsWith('xmlns:')) {
    if (!/^http:\/\/www\.w3\.org\/[\w/.-]+$/.test(attr.raw)) fail('xmlns must be a w3.org namespace');
    return;
  }
  const entity = unknownEntity(attr.raw);
  if (entity) fail(`entity ${entity[0]} is not allowed in an attribute`);
  const value = decodeEntities(attr.raw);
  if (name === 'href' || name.endsWith(':href')) {
    if (!/^#[A-Za-z_][\w.-]*$/.test(value)) fail(`${attr.name} may only point to an #id of this background`);
    return;
  }
  if (name === 'id' && !/^[A-Za-z_][\w.-]*$/.test(value)) fail('id must start with a letter and use letters, digits, "_", "-" or "."');
  for (const variant of new Set([value, unescapeCss(value)])) {
    const hit = badUrl(variant) ?? forbiddenText(variant, { css: false });
    if (hit) fail(hit.message);
  }
  if (name === 'style') {
    const hit = cssProblem(value);
    if (hit) fail(hit.message);
    try {
      parseCss(`x{${value}}`);
    } catch (err) {
      if (!(err instanceof CssError)) throw err;
      fail(err.message);
    }
  }
}

function checkSvg(svg) {
  const hit = forbiddenText(svg, { css: false }) ?? forbiddenText(decodeEntities(svg), { css: false });
  if (hit) return hit;
  try {
    for (const t of parseSvg(svg)) {
      if (t.type === 'open') for (const a of t.attrs) checkAttribute(t.name, a);
      if (t.type === 'text' && t.parent === 'style') {
        const entity = unknownEntity(t.text);
        if (entity) return { message: `entity ${entity[0]} is not allowed in <style>`, snippet: snippetAt(t.text, entity.index) };
        const css = decodeEntities(t.text);
        const problem = cssProblem(css);
        if (problem) return problem;
        parseCss(css);
      }
    }
  } catch (err) {
    if (!(err instanceof SvgError || err instanceof CssError)) throw err;
    return { message: err.message, snippet: err.snippet };
  }
  return null;
}

function checkCssField(css) {
  const hit = cssProblem(css);
  if (hit) return hit;
  try {
    parseCss(css);
  } catch (err) {
    if (!(err instanceof CssError)) throw err;
    return { message: err.message, snippet: err.snippet };
  }
  return null;
}

// The browser turns every line break into one LF before it reads anything, so do the checks and the output.
const lines = (s) => s?.replace(/\r\n?|\f/g, '\n').replace(/\0/g, '\ufffd');

/** Errors of one background; `where` is "video" or "scene <id>". */
export function backgroundErrors(bg, where) {
  if (!isAgentBackground(bg)) return [];
  const bytes = Buffer.byteLength(bg.css ?? '', 'utf8') + Buffer.byteLength(bg.svg ?? '', 'utf8');
  if (bytes > MAX_BACKGROUND_BYTES) return [`${where}: the background is ${bytes} bytes (css + svg); the limit is 64 KB (${MAX_BACKGROUND_BYTES} bytes)`];
  const errors = [];
  for (const [field, check] of [['css', checkCssField], ['svg', checkSvg]]) {
    const hit = bg[field] ? check(lines(bg[field])) : null;
    if (hit) errors.push(`${where}: background.${field}: ${hit.message} in "${hit.snippet}"`);
  }
  return errors;
}

/** CSS text of one background: the css field and every <style> of the svg. */
function styleSheets(bg) {
  const tokens = bg.svg ? parseSvg(lines(bg.svg)) : [];
  return [lines(bg.css) ?? '', ...tokens.filter((t) => t.type === 'text' && t.parent === 'style').map((t) => decodeEntities(t.text))];
}

const TRANSFORM_PROPERTY = /^(-webkit-)?(transform|translate|rotate|scale)$/;

/** Every transform, translate, rotate and scale declaration of a (valid) background: [{ prop, value, keyframes }]. */
export function transformDeclarations(bg) {
  const out = [];
  const read = (body, keyframes) => {
    for (const decl of splitTop(body, ';')) {
      const colon = decl.indexOf(':');
      if (colon < 0) continue;
      const prop = unescapeCss(decl.slice(0, colon)).trim().toLowerCase();
      if (prop === 'all' || TRANSFORM_PROPERTY.test(prop)) out.push({ prop: prop.replace('-webkit-', ''), value: decl.slice(colon + 1).trim(), keyframes });
    }
  };
  const walk = (rules, keyframes) => {
    for (const r of rules) {
      if (r.rules) walk(r.rules, keyframes || Boolean(r.name));
      else read(r.body, keyframes);
    }
  };
  for (const css of styleSheets(bg)) walk(parseCss(css), false);
  const tokens = bg.svg ? parseSvg(lines(bg.svg)) : [];
  for (const t of tokens) for (const a of t.attrs ?? []) if (a.name.toLowerCase() === 'style') read(decodeEntities(a.raw), false);
  return out;
}

/** Whether a (valid) background has keyframes that move or scale something: transform, translate, rotate or scale. */
export const animatesTransform = (bg) => transformDeclarations(bg).some((d) => d.keyframes);

const FUNCTION_3D = /(?<![\w-])(translate3d|translatez|rotate3d|rotatex|rotatey|rotatez|scale3d|scalez|matrix3d|perspective)\s*\(/i;

/** Whether a value of transform, or of the individual translate, rotate and scale, is a 3D one. */
export function is3dTransform(prop, value) {
  const v = unescapeCss(value).replace(/!\s*important\s*$/i, '').trim().toLowerCase();
  if (prop === 'transform') return FUNCTION_3D.test(v);
  if (v === 'none') return false;
  const parts = [];
  let depth = 0;
  let part = '';
  for (const c of v) {
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (/\s/.test(c) && !depth) {
      if (part) parts.push(part);
      part = '';
    } else part += c;
  }
  if (part) parts.push(part);
  // rotate: an axis other than z; translate and scale: a third (depth) component
  if (prop === 'rotate') return parts.length > 1 && !/^(z \S+|\S+ z|0 0 1 \S+)$/.test(parts.join(' '));
  return (prop === 'translate' || prop === 'scale') && parts.length > 2;
}

// inline and !important: the layer stays behind the scene whatever the background's own CSS says.
// will-change: Chromium then keeps the raster scale of everything inside the layer as first drawn. Without it,
// a shape whose scale goes down is drawn again at a moment that depends on real time, and two renders differ.
const LAYER = ['display:block', 'position:absolute', 'inset:0', 'margin:0', 'width:auto', 'height:auto', 'z-index:0', 'overflow:hidden', 'pointer-events:none', 'contain:layout paint style', 'will-change:transform'].map((d) => `${d} !important`).join(';');

const attrValue = (s) => s.replace(/"/g, '&quot;');

/**
 * The layer of one scene: { css, html }. `cls` is the scene's class; ids and keyframe names get it as
 * a prefix, so two scenes (or the scene's own animations) never collide. `colors` are the theme's.
 */
export function renderBackground(bg, { cls, colors, style = '' }) {
  const scope = `.${cls} .aav-agent-bg`;
  bg = { css: lines(bg.css), svg: lines(bg.svg) };
  const tokens = bg.svg ? parseSvg(bg.svg) : [];
  const styles = tokens.filter((t) => t.type === 'text' && t.parent === 'style').map((t) => decodeEntities(t.text));
  const ids = new Map();
  const names = new Map();
  for (const t of tokens) {
    const id = t.attrs?.find((a) => a.name.toLowerCase() === 'id');
    if (id) ids.set(decodeEntities(id.raw), `${cls}-bg-${decodeEntities(id.raw)}`);
  }
  for (const css of [bg.css ?? '', ...styles]) for (const n of keyframeNames(parseCss(css))) names.set(n, `${cls}-bg-${n}`);
  const renames = { scope, names, ids };

  const svg = tokens
    .map((t) => {
      if (t.type === 'close') return `</${t.name}>`;
      if (t.type === 'text') {
        if (t.parent !== 'style') return t.text;
        return scopeCss(decodeEntities(t.text), renames).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      }
      const attrs = t.attrs.map((a) => {
        const name = a.name.toLowerCase();
        let value = a.raw;
        if (name === 'id') value = ids.get(decodeEntities(a.raw));
        else if (name === 'href' || name.endsWith(':href')) {
          const target = decodeEntities(a.raw).slice(1);
          value = `#${ids.get(target) ?? target}`;
        } else if (name === 'style') value = renameDeclarations(decodeEntities(a.raw), renames).replace(/&/g, '&amp;');
        else if (/url\s*\(/i.test(a.raw)) value = renameUrls(a.raw, ids);
        return ` ${a.name}="${attrValue(value)}"`;
      });
      return `<${t.name}${attrs.join('')}${t.selfClose ? '/' : ''}>`;
    })
    .join('');

  // --ok, --warn and --danger read the theme's own, or its good, badge and bad
  const aliases = [['ok', 'good'], ['warn', 'badge'], ['danger', 'bad']].filter(([name]) => !colors[name]).map(([name, from]) => `--${name}:var(--${from})`);
  const css = [
    // animations are born paused, so the first picture is the one at time 0; HyperFrames then puts each one at the scene's time
    `#root ${scope},#root ${scope} svg,#root ${scope} svg *,#root ${scope}::before,#root ${scope}::after,#root ${scope} *::before,#root ${scope} *::after{animation-play-state:paused !important}`,
    `:where(${scope})>svg{display:block;width:100%;height:100%}`,
    aliases.length ? `${scope}{${aliases.join(';')}}` : '',
    bg.css ? scopeCss(bg.css, renames) : '',
  ].filter(Boolean).join('\n');
  const layer = `<div class="aav-agent-bg" data-aav-bg="1" style="${LAYER}">${svg}</div>`;
  return { css, html: style ? `<div class="aav-bg-tr" style="${style}">${layer}</div>` : layer };
}
