import { AavError } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { ASPECTS, ALIASES, placementTable, resolveFormat } from '../lib/format.mjs';

export const summary = 'Lists the video sizes: aspects (16:9, 9:16, 4:5, 1:1, 3:4) and placements (instagram-reels, linkedin-feed...) with their safe areas';
export const usage = 'aav formats [placement|aspect|WxH] [--json]';
export const details = 'A spec picks its size with format.preset (an aspect), format.placement (where the video is posted) or format.width + format.height. format.variants (or aav render --formats) renders the same video in more sizes. The table lives in the kit, in .aav/formats/placements.json, with the date it was checked and its sources.';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

const px = (n) => Math.round(n);

export async function run(v, pos) {
  const kit = kitDir(v);
  const table = placementTable(kit);
  if (pos[0]) {
    let f;
    try {
      f = resolveFormat(pos[0].includes(':') || ASPECTS[pos[0]] || ALIASES[pos[0]] ? { preset: pos[0] } : /^\d+x\d+$/.test(pos[0]) ? { width: Number(pos[0].split('x')[0]), height: Number(pos[0].split('x')[1]) } : { placement: pos[0] }, kit);
    } catch (err) {
      throw new AavError(err.message, { hint: err.hint });
    }
    const p = f.placement ? table.placements[f.placement] : null;
    const lines = [`${f.label}: ${f.width}x${f.height} (${f.aspect})`];
    if (f.zones.length) lines.push(`  covered by the app: top ${px(f.safe.top)}px, right ${px(f.safe.right)}px, bottom ${px(f.safe.bottom)}px, left ${px(f.safe.left)}px`);
    for (const z of f.warnZones) lines.push(`  cropped in some views: ${z.why ?? z.id}`);
    if (f.maxSeconds) lines.push(`  up to ${f.maxSeconds}s${f.suggestedSeconds ? `, best ${[].concat(f.suggestedSeconds).join(' to ')}s` : ''}`);
    if (p?.notes) lines.push(`  ${p.notes}`);
    if (p?.sources?.length) lines.push(`  sources: ${p.sources.join(', ')} (checked ${table.checked ?? 'unknown'})`);
    return { result: { status: 'done', format: f, notes: p?.notes ?? null, sources: p?.sources ?? [] }, text: lines.join('\n') };
  }
  const aspects = Object.entries({ ...ASPECTS, ...(table.aspects ?? {}) }).map(([id, a]) => ({ id, width: a.width, height: a.height, aliases: a.aliases ?? Object.keys(ALIASES).filter((k) => ALIASES[k] === id) }));
  const placements = Object.entries(table.placements ?? {}).map(([id, p]) => ({ id, label: p.label, aspect: p.aspect, width: p.width, height: p.height, maxSeconds: p.maxSeconds ?? null, safeArea: p.safeArea ?? null }));
  const lines = ['Aspects (no safe area; any N:M also works, short side 1080):'];
  for (const a of aspects) lines.push(`  ${a.id.padEnd(6)} ${`${a.width}x${a.height}`.padEnd(10)}${a.aliases.length ? ` also ${a.aliases.join(', ')}` : ''}`);
  lines.push(`Placements (checked ${table.checked ?? 'unknown'}; aav formats <name> for details):`);
  for (const p of placements) {
    const sa = p.safeArea && Object.values(p.safeArea).some(Boolean) ? ' safe area' : '';
    lines.push(`  ${p.id.padEnd(24)} ${p.aspect.padEnd(5)} ${`${p.width}x${p.height}`.padEnd(10)}${p.maxSeconds ? ` up to ${p.maxSeconds}s` : ''}${sa}`);
  }
  lines.push('Free size: format.width and format.height, even numbers from 320 to 3840, at most 3:1.');
  return { result: { status: 'done', checked: table.checked ?? null, aspects, placements }, text: lines.join('\n') };
}
