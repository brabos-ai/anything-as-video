import path from 'node:path';
import { AavError, exists, readJson } from './util.mjs';

/**
 * Loads a theme. A string names a file: themes/custom/<name>.json takes priority over themes/<name>.json.
 * An object is the spec's inline theme, merged over themes/default.json.
 */
export function loadTheme(kit, ref = 'default') {
  if (ref && typeof ref === 'object') return inlineTheme(kit, ref);
  const name = ref ?? 'default';
  const candidates = [path.join(kit, 'themes', 'custom', `${name}.json`), path.join(kit, 'themes', `${name}.json`)];
  const file = candidates.find(exists);
  if (!file) throw new AavError(`Theme "${name}" not found.`, { hint: `Looked in ${candidates.join(' and ')}.` });
  const theme = readJson(file);
  if (name !== 'default' && !theme.colors?.bg) {
    const base = readJson(path.join(kit, 'themes', 'default.json'));
    return { ...base, ...theme, colors: { ...base.colors, ...theme.colors }, fonts: { ...base.fonts, ...theme.fonts } };
  }
  return theme;
}

/** The default text pairs stay: the spec's pairs are added to them, never instead of them. */
function inlineTheme(kit, inline) {
  const base = readJson(path.join(kit, 'themes', 'default.json'));
  const colors = { ...base.colors, ...inline.colors };
  const pairs = new Map([...(base.textPairs ?? []), ...(inline.textPairs ?? [])].map((p) => [p.join('/'), p]));
  const theme = { ...base, name: 'inline', colors, fonts: { ...base.fonts, ...inline.fonts }, textPairs: [...pairs.values()] };
  // highlighted code follows the card it sits on
  const surface = parseColor(colors.surface);
  if (surface && luminance(surface) > 0.4) theme.codeTheme = 'github-light';
  return theme;
}

/**
 * Errors of an inline theme: [{ path, message }], each naming the field or text pair and the fix.
 * `families` are the font families of the kit catalog.
 */
export function inlineThemeErrors(kit, inline, families, min = 4.5) {
  const errors = [];
  for (const [name, value] of Object.entries(inline.colors ?? {})) {
    if (!parseColor(value)) errors.push({ path: `/theme/colors/${name}`, message: `theme.colors.${name} "${value}" is not a color; write it as #RGB, #RRGGBB, rgb(r, g, b) or rgba(r, g, b, a)` });
  }
  for (const [role, family] of Object.entries(inline.fonts ?? {})) {
    if (!families.includes(family)) errors.push({ path: `/theme/fonts/${role}`, message: `theme.fonts.${role} "${family}" is not in the font catalog; use one of: ${families.join(', ')} (see "aav fonts")` });
  }
  if (errors.length) return errors;
  const theme = inlineTheme(kit, inline);
  for (const c of checkContrast(theme, min)) {
    if (c.ok) continue;
    const at = `/theme/textPairs/${c.fg}-${c.bg}`;
    if (c.ratio === null) errors.push({ path: at, message: `text pair ${c.fg} on ${c.bg} names a color the theme does not have; fix the name in theme.textPairs or add theme.colors.${theme.colors[c.fg] ? c.bg : c.fg}` });
    else errors.push({ path: at, message: `text pair ${c.fg} on ${c.bg} has contrast ${c.ratio}:1 (min ${min}:1); make theme.colors.${c.fg} (${theme.colors[c.fg]}) or theme.colors.${c.bg} (${theme.colors[c.bg]}) lighter or darker, away from each other` });
  }
  return errors;
}

export function parseColor(c) {
  if (typeof c !== 'string') return null;
  let m = c.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  m = c.trim().match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (!m) return null;
  const [r, g, b, a = 1] = m.slice(1).map((v) => (v === undefined ? undefined : Number(v)));
  // the browser clamps what is out of range, so the contrast computed from it would be wrong
  return [r, g, b].every((v) => v >= 0 && v <= 255) && a >= 0 && a <= 1 ? { r, g, b, a } : null;
}

function blend(top, bottom) {
  const a = top.a;
  return { r: top.r * a + bottom.r * (1 - a), g: top.g * a + bottom.g * (1 - a), b: top.b * a + bottom.b * (1 - a), a: 1 };
}

export function luminance({ r, g, b }) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** WCAG contrast between two theme colors. Colors with transparency are composited over bg. */
export function contrast(theme, fgName, bgName) {
  const base = parseColor(theme.colors.bg);
  let fg = parseColor(theme.colors[fgName]);
  let bg = parseColor(theme.colors[bgName]);
  if (!fg || !bg || !base) return null;
  if (bg.a < 1) bg = blend(bg, base);
  if (fg.a < 1) fg = blend(fg, bg);
  const [l1, l2] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

export function checkContrast(theme, min = 4.5) {
  return (theme.textPairs ?? []).map(([fg, bg]) => {
    const ratio = contrast(theme, fg, bg);
    return { fg, bg, ratio, ok: ratio !== null && ratio >= min };
  });
}
