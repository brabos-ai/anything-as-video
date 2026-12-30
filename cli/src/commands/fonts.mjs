import { kitDir } from '../lib/paths.mjs';
import { fontCatalog } from '../lib/fonts.mjs';

export const summary = 'Lists the font families a theme can use (theme.fonts.display and theme.fonts.mono)';
export const usage = 'aav fonts [--json]';
export const details = 'Every family is embedded from local files, with the latin and latin-ext subsets. Pick one in an inline theme: "theme": { "fonts": { "display": "Lora", "mono": "IBM Plex Mono" } }.';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v) {
  const fonts = fontCatalog(kitDir(v)).map(({ family, category, weights, license }) => ({ family, category, weights, license }));
  const lines = [`${fonts.length} font families:`];
  for (const f of fonts) lines.push(`  ${f.family.padEnd(18)} ${f.category.padEnd(8)} weights ${f.weights.join(', ').padEnd(20)} ${f.license}`);
  return { result: { status: 'done', fonts }, text: lines.join('\n') };
}
