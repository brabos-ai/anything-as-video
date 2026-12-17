import path from 'node:path';
import { EavError, exists, readJson } from './util.mjs';

/** Carrega um tema: themes/custom/<nome>.json tem prioridade sobre themes/<nome>.json. */
export function loadTheme(kit, name = 'default') {
  const candidates = [path.join(kit, 'themes', 'custom', `${name}.json`), path.join(kit, 'themes', `${name}.json`)];
  const file = candidates.find(exists);
  if (!file) throw new EavError(`Tema "${name}" não encontrado.`, { hint: `Procurei em ${candidates.join(' e ')}.` });
  const theme = readJson(file);
  if (name !== 'default' && !theme.colors?.bg) {
    const base = readJson(path.join(kit, 'themes', 'default.json'));
    return { ...base, ...theme, colors: { ...base.colors, ...theme.colors }, fonts: { ...base.fonts, ...theme.fonts } };
  }
  return theme;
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
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  return null;
}

function blend(top, bottom) {
  const a = top.a;
  return { r: top.r * a + bottom.r * (1 - a), g: top.g * a + bottom.g * (1 - a), b: top.b * a + bottom.b * (1 - a), a: 1 };
}

function luminance({ r, g, b }) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** Contraste WCAG entre duas cores do tema. Cores com transparência são compostas sobre bg. */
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
