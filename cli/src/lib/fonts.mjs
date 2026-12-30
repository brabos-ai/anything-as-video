/**
 * Font catalog of the kit (fonts/catalog.json). "kit" families ship their woff2 files in the kit
 * (fonts/<slug>/); "engine" families (Inter, JetBrains Mono) come from the engine's node_modules.
 * A composition only gets the files of the families its theme uses.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AavError, readJson } from './util.mjs';
import { fontFiles } from './engine.mjs';

export function fontCatalog(kit) {
  const catalog = readJson(path.join(kit, 'fonts', 'catalog.json'));
  if (!catalog) throw new AavError(`Font catalog not found in ${path.join(kit, 'fonts')}.`, { hint: 'Run "aav update" or "aav validate --repair".' });
  return catalog.families;
}

/**
 * The files of a kit family: [{ file, weight, subset }], latin and latin-ext per weight.
 */
function kitFiles(kit, font) {
  return font.weights.flatMap((weight) =>
    ['latin', 'latin-ext']
      .map((subset) => ({ file: path.join(kit, 'fonts', font.slug, `${font.slug}-${subset}-${weight}-normal.woff2`), weight, subset }))
      .filter((f) => fs.existsSync(f.file)),
  );
}

/**
 * Font files of a theme: [{ family, file, weight, subset }] for the display and the mono family, each
 * once. A family outside the catalog (a named custom theme) keeps the engine's Inter or JetBrains Mono
 * under its name, as before the catalog existed.
 */
export function themeFontFiles({ kit, engine, theme }) {
  let families = null;
  let bundled = null;
  const seen = new Set();
  const out = [];
  for (const role of ['display', 'mono']) {
    const family = theme.fonts[role];
    if (seen.has(family)) continue;
    seen.add(family);
    families ??= fontCatalog(kit);
    const font = families.find((f) => f.family === family);
    let files;
    if (font?.source === 'kit') files = kitFiles(kit, font);
    else {
      bundled ??= fontFiles(engine);
      files = bundled[font ? (font.slug === 'jetbrains-mono' ? 'mono' : 'display') : role];
    }
    out.push(...files.map((f) => ({ ...f, family })));
  }
  return out;
}
