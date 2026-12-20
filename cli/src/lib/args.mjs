import { AavError } from './util.mjs';

/**
 * Simple flag parser: --name value, --name=value, --bool, -x.
 * `spec` = { name: { type: 'string'|'boolean'|'list'|'multi', short?, env? } }.
 * list splits each value on commas; multi keeps each value whole (repeat the flag).
 * Environment variables (env) apply when the flag was not passed.
 */
export function parseArgs(argv, spec) {
  const values = {};
  const positionals = [];
  const shorts = Object.fromEntries(Object.entries(spec).filter(([, s]) => s.short).map(([k, s]) => [s.short, k]));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    let name;
    let inline;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      inline = eq > 0 ? a.slice(eq + 1) : undefined;
    } else if (/^-[a-zA-Z]$/.test(a)) {
      name = shorts[a.slice(1)];
      if (!name) throw new AavError(`Unknown flag: ${a}`, { exit: 1 });
    } else {
      positionals.push(a);
      continue;
    }
    const key = camel(name);
    const s = spec[key];
    if (!s) {
      if (name.startsWith('no-') && spec[camel(name.slice(3))]?.type === 'boolean') {
        values[camel(name.slice(3))] = false;
        continue;
      }
      throw new AavError(`Unknown flag: --${name}`, { exit: 1 });
    }
    if (s.type === 'boolean') {
      values[key] = inline === undefined ? true : !['false', '0', 'no'].includes(inline);
      continue;
    }
    const v = inline ?? argv[++i];
    if (v === undefined) throw new AavError(`The flag --${name} needs a value.`, { exit: 1 });
    if (s.type === 'list') values[key] = [...(values[key] ?? []), ...v.split(',').map((x) => x.trim()).filter(Boolean)];
    else if (s.type === 'multi') values[key] = [...(values[key] ?? []), v];
    else values[key] = v;
  }
  for (const [key, s] of Object.entries(spec)) {
    if (values[key] !== undefined || !s.env) continue;
    const ev = process.env[s.env];
    if (ev === undefined || ev === '') continue;
    if (s.type === 'boolean') values[key] = !['false', '0', 'no'].includes(ev);
    else if (s.type === 'list') values[key] = ev.split(',').map((x) => x.trim()).filter(Boolean);
    else values[key] = ev;
  }
  return { values, positionals };
}

function camel(s) {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}
