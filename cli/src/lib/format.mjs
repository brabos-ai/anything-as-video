import fs from 'node:fs';
import path from 'node:path';
import { AavError } from './util.mjs';

/**
 * Video sizes. A spec says where the video goes in one of three ways:
 *   - an aspect preset: "16:9", "9:16", "4:5", "1:1", "3:4" (or the old names landscape, vertical, square, portrait);
 *   - a placement from kit/.aav/formats/placements.json ("instagram-reels", "linkedin-feed", ...), which also
 *     brings the area the platform's interface covers (safe area) and its length limits;
 *   - a free size: width and height in pixels.
 * Everything that lays out a frame (compose, whiteboard camera, lint, QA) goes through resolveFormat + frameLayout.
 */

// Built in so the CLI still works with an older kit that has no placements.json.
export const ASPECTS = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '4:5': { width: 1080, height: 1350 },
  '1:1': { width: 1080, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
};
export const ALIASES = { landscape: '16:9', vertical: '9:16', square: '1:1', portrait: '4:5' };
/** Kept for older callers: the old preset names and their sizes. */
export const PRESETS = {
  landscape: ASPECTS['16:9'],
  vertical: ASPECTS['9:16'],
  square: ASPECTS['1:1'],
  portrait: ASPECTS['4:5'],
  ...ASPECTS,
};

export const SIZE_LIMITS = { min: 320, max: 3840, maxRatio: 3 };

const tables = new Map();
/** Reads the placements table of a kit (cached). Returns { placements, aspects, checked, sources }. */
export function placementTable(kit) {
  const file = kit ? path.join(kit, 'formats', 'placements.json') : null;
  if (tables.has(file)) return tables.get(file);
  let data = { placements: {}, aspects: {}, sources: {}, checked: null };
  if (file && fs.existsSync(file)) data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  tables.set(file, data);
  return data;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export function aspectOf(w, h) {
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}

/** Folder-safe name of a format: the placement id, the aspect (9x16) or the size (1080x1620). */
function nameOf({ placement, aspect, width, height, free }) {
  if (placement) return placement;
  if (!free && aspect) return aspect.replace(':', 'x');
  return `${width}x${height}`;
}

/** Problems with a free size, or [] when it is fine. */
export function sizeProblems(width, height) {
  const out = [];
  const { min, max, maxRatio } = SIZE_LIMITS;
  for (const [k, v] of [['width', width], ['height', height]]) {
    if (!Number.isInteger(v)) out.push(`${k} must be a whole number of pixels`);
    else if (v < min || v > max) out.push(`${k} ${v} is outside ${min} to ${max} px`);
    else if (v % 2) out.push(`${k} ${v} must be even (H.264 with yuv420p needs even sides)`);
  }
  if (!out.length && Math.max(width / height, height / width) > maxRatio) out.push(`${width}x${height} is longer than ${maxRatio}:1`);
  return out;
}

/**
 * Turns one format entry into a frame. `entry` is spec.format, or one of its variants (a string or an object).
 * Returns { name, label, width, height, aspect, placement, safe: {top,right,bottom,left}, zones, warnZones, maxSeconds, suggestedSeconds }.
 * Throws AavError for an unknown name or a bad size.
 */
export function resolveFormat(entry, kit) {
  const e = typeof entry === 'string' ? parseEntry(entry) : entry ?? {};
  const table = placementTable(kit);
  const aspects = { ...ASPECTS, ...Object.fromEntries(Object.entries(table.aspects ?? {}).map(([k, v]) => [k, { width: v.width, height: v.height }])) };
  const aliases = { ...ALIASES };
  for (const [k, v] of Object.entries(table.aspects ?? {})) for (const a of v.aliases ?? []) aliases[a] = k;
  const hasSize = e.width !== undefined || e.height !== undefined;
  if (hasSize && (e.width === undefined || e.height === undefined)) throw new AavError('format: give both width and height.');
  if (hasSize && e.preset) throw new AavError(`format: give either preset "${e.preset}" or width and height, not both.`);
  let placement = null;
  if (e.placement) {
    const p = table.placements?.[e.placement];
    if (!p) {
      const names = Object.keys(table.placements ?? {});
      throw new AavError(`unknown placement: ${e.placement}`, { hint: names.length ? `Known placements: ${names.join(', ')}.` : 'This kit has no formats/placements.json; run aav update.' });
    }
    placement = { id: e.placement, ...p };
  }
  let width;
  let height;
  let aspect = null;
  let free = false;
  if (hasSize) {
    const bad = sizeProblems(e.width, e.height);
    if (bad.length) throw new AavError(`format: ${bad.join('; ')}`);
    width = e.width;
    height = e.height;
    free = true;
  } else if (e.preset) {
    aspect = aliases[e.preset] ?? e.preset;
    let a = aspects[aspect];
    const ratio = !a && String(aspect).match(/^(\d{1,2}):(\d{1,2})$/);
    if (ratio && Number(ratio[1]) > 0 && Number(ratio[2]) > 0) {
      // any other ratio: the short side is 1080, both sides even
      const [rw, rh] = [Number(ratio[1]), Number(ratio[2])];
      const even = (n) => Math.round(n / 2) * 2;
      a = rw >= rh ? { width: even((1080 * rw) / rh), height: 1080 } : { width: 1080, height: even((1080 * rh) / rw) };
      const bad = sizeProblems(a.width, a.height);
      if (bad.length) throw new AavError(`format: preset ${aspect} gives ${bad.join('; ')}`);
    }
    if (!a) throw new AavError(`unknown preset: ${e.preset}`, { hint: `Use ${Object.keys(aspects).join(', ')} (or landscape, vertical, square, portrait), a placement, or width and height.` });
    ({ width, height } = a);
  } else if (placement) {
    width = placement.width;
    height = placement.height;
  } else throw new AavError('format needs a preset, a placement or width and height.');
  if (placement && (width / height).toFixed(3) !== (placement.width / placement.height).toFixed(3)) {
    throw new AavError(`format: placement ${placement.id} is ${placement.aspect} (${placement.width}x${placement.height}); ${width}x${height} does not match it.`, { hint: 'Leave out preset/width/height and the placement sets the size.' });
  }
  if (!aspect) aspect = Object.keys(aspects).find((k) => aspects[k].width * height === aspects[k].height * width) ?? aspectOf(width, height);
  // The placement's safe area is measured on its own size: scale it to this frame.
  const sx = placement ? width / placement.width : 1;
  const sy = placement ? height / placement.height : 1;
  const sa = placement?.safeArea ?? {};
  const safe = { top: (sa.top ?? 0) * sy, right: (sa.right ?? 0) * sx, bottom: (sa.bottom ?? 0) * sy, left: (sa.left ?? 0) * sx };
  const label = placement?.label ?? `${aspect} (${width}x${height})`;
  const zones = [];
  if (safe.top) zones.push({ id: 'top', x: 0, y: 0, w: width, h: safe.top, why: `${label}: profile and top controls` });
  if (safe.bottom) zones.push({ id: 'bottom', x: 0, y: height - safe.bottom, w: width, h: safe.bottom, why: `${label}: caption, profile name and bottom controls` });
  if (safe.left) zones.push({ id: 'left', x: 0, y: 0, w: safe.left, h: height, why: `${label}: left edge` });
  if (safe.right) zones.push({ id: 'right', x: width - safe.right, y: 0, w: safe.right, h: height, why: `${label}: buttons on the right` });
  const warnZones = (placement?.warnZones ?? []).map((z) => ({ ...z, x: z.x * sx, y: z.y * sy, w: z.w * sx, h: z.h * sy }));
  return {
    name: nameOf({ placement: placement?.id, aspect, width, height, free }),
    label,
    width,
    height,
    aspect,
    placement: placement?.id ?? null,
    safe,
    zones,
    warnZones,
    maxSeconds: placement?.maxSeconds ?? null,
    suggestedSeconds: placement?.suggestedSeconds ?? null,
    fps: e.fps,
  };
}

/** A variant written as a string: a placement id, an aspect ("4:5" or "4x5"), an old preset name, or "1080x1620". */
export function parseEntry(s) {
  const str = String(s).trim();
  const size = str.match(/^(\d+)x(\d+)$/);
  if (size && Number(size[1]) >= 100) return { width: Number(size[1]), height: Number(size[2]) };
  const ratio = str.match(/^(\d+)[x:](\d+)$/);
  if (ratio) return { preset: `${ratio[1]}:${ratio[2]}` };
  if (ALIASES[str] || ASPECTS[str]) return { preset: str };
  return { placement: str };
}

/** The main format of a spec plus its variants, resolved. Each has a unique name. */
export function specFormats(spec, kit, { only = null } = {}) {
  const list = only ? only.map((x) => resolveFormat(x, kit)) : [resolveFormat(spec.format, kit), ...(spec.format.variants ?? []).map((v) => resolveFormat(v, kit))];
  const seen = new Set();
  for (const f of list) {
    if (seen.has(f.name)) throw new AavError(`format ${f.name} is listed twice.`);
    seen.add(f.name);
  }
  return list;
}

/**
 * Frame layout every renderer shares: where content may go, where the caption sits, how big a unit is.
 * Accepts a resolved format, or spec.format (resolved with the kit).
 */
export function frameLayout(format, kit) {
  const f = format && format.safe && format.width ? format : resolveFormat(format, kit);
  const W = f.width;
  const H = f.height;
  const unit = Math.min(W, H) / 1080;
  // Narrow frames (taller than wide) stack content in a column; 9:16 is the tallest common one.
  const vertical = W / H < 0.95;
  const tall = vertical ? Math.max(0, Math.min(1, (H / W - 1) / (16 / 9 - 1))) : 0;
  const capFont = (vertical ? 42 : 36) * unit;
  let padTop = (110 + 60 * tall) * unit;
  let padLeft = (vertical ? 72 : 110) * unit;
  let padRight = padLeft;
  let captionBottom = (48 + 172 * tall) * unit;
  let captionBand = (190 + 210 * tall) * unit;
  const s = f.safe;
  if (s.top) padTop = Math.max(padTop, s.top + 24 * unit);
  if (s.left) padLeft = Math.max(padLeft, s.left + 24 * unit);
  if (s.right) padRight = Math.max(padRight, s.right + 24 * unit);
  if (s.bottom) {
    captionBottom = Math.max(captionBottom, s.bottom + 16 * unit);
    // two caption lines plus a gap above them
    captionBand = Math.max(captionBand, captionBottom + 2 * capFont * 1.35 + 24 * unit + 40 * unit);
  }
  // The source chip and the badge sit above the content, below the app's top band: keep the content under them.
  const chipTop = Math.max(34 * unit, (s.top ?? 0) + 12 * unit);
  padTop = Math.max(padTop, chipTop + 64 * unit);
  const layout = {
    padX: Math.min(padLeft, padRight),
    padLeft,
    padRight,
    padTop,
    captionBand,
    captionBottom,
    captionLeft: Math.max(padLeft, (s.left ?? 0) + 16 * unit),
    captionRight: Math.max(padRight, (s.right ?? 0) + 16 * unit),
    chipTop,
  };
  const area = { x: padLeft, y: padTop, w: W - padLeft - padRight, h: H - padTop - captionBand };
  return { W, H, unit, vertical, tall, format: f, layout, area };
}
