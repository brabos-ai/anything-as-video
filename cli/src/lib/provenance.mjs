import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './util.mjs';
import { parseNumber } from './tables.mjs';

/**
 * Checks that what a scene shows matches the file it says it came from: log lines, terminal sessions
 * and data tables. These files live in the run (written by aav plan), so the check runs offline.
 */

const norm = (s) => String(s ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[…]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

function inside(runDir, rel) {
  if (!rel || /^[a-z]+:\/\//i.test(rel) || path.isAbsolute(rel)) return null;
  const root = path.resolve(runDir);
  const abs = path.resolve(root, rel);
  return abs.startsWith(root + path.sep) ? abs : null;
}

/** Words of the shown text, without the ellipsis the draft adds when it shortens a message. */
function words(s) {
  return norm(s).split(' ').filter((w) => w.length > 1);
}

/** LogTimelineScene: the event's line exists and contains the shown words (in order is not required). */
export function checkLogScene(scene, runDir) {
  const p = scene.props;
  const out = [];
  if (!p.source) return out;
  const abs = inside(runDir, p.source);
  if (!abs || !fs.existsSync(abs)) return [`source "${p.source}" is not a file inside the run`];
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
  for (const e of p.events) {
    if (!e.line) continue;
    const text = norm(lines.slice(e.line - 1, e.line + 3).join(' '));
    if (e.line > lines.length) out.push(`event "${e.text}" points to line ${e.line}, but ${p.source} has ${lines.length} lines`);
    else {
      const missing = words(e.text).filter((w) => !text.includes(w));
      if (missing.length > Math.max(1, Math.floor(words(e.text).length / 4))) out.push(`event "${e.text}" does not match line ${e.line} of ${p.source} (missing: ${missing.slice(0, 4).join(', ')})`);
      if (e.time && /^\d{1,2}:\d{2}:\d{2}$/.test(e.time) && !text.includes(e.time)) out.push(`event "${e.text}" shows ${e.time}, which is not on line ${e.line}`);
    }
  }
  return out;
}

/** TerminalScene: every command and output line exists in the recorded session. */
export function checkTerminalScene(scene, runDir) {
  const p = scene.props;
  if (!p.source) return ['TerminalScene without props.source: record the session with aav plan --terminal or mark the scene simulated: true'];
  const abs = inside(runDir, p.source);
  if (!abs || !fs.existsSync(abs)) return [`source "${p.source}" is not a file inside the run`];
  const session = readJson(abs);
  if (!session?.commands) return [`${p.source} is not a terminal session from aav plan --terminal`];
  const cmds = new Set(session.commands.map((c) => norm(c.cmd)));
  const outs = new Set(session.commands.flatMap((c) => c.lines.map((l) => norm(l.text))));
  const out = [];
  for (const l of p.lines) {
    if (l.kind === 'skip' || !l.text.trim()) continue;
    const t = norm(l.text);
    const ok = l.kind === 'cmd' ? cmds.has(t) : [...outs].some((o) => o === t || (t.length >= 8 && o.includes(t)));
    if (!ok) out.push(`${l.kind === 'cmd' ? 'command' : 'output line'} "${l.text.slice(0, 60)}" is not in ${p.source}`);
  }
  return out;
}

/** ChartScene: each item exists in the table with the same value (within the rule's tolerance). */
export function checkChartScene(scene, runDir, tolerance = 0.005) {
  const p = scene.props;
  if (!p.source) return [];
  const abs = inside(runDir, p.source.path);
  if (!abs || !fs.existsSync(abs)) return [`source "${p.source.path}" is not a file inside the run`];
  const data = readJson(abs);
  const tables = Array.isArray(data) ? data : data?.tables;
  if (!Array.isArray(tables)) return [`${p.source.path} has no tables`];
  const which = p.source.table ?? 0;
  const table = typeof which === 'number' ? tables[which] : tables.find((t) => t.name === which);
  if (!table) return [`table ${JSON.stringify(which)} is not in ${p.source.path}`];
  const li = table.columns.indexOf(p.source.labelColumn);
  const vi = table.columns.indexOf(p.source.valueColumn);
  if (li < 0 || vi < 0) return [`column ${li < 0 ? p.source.labelColumn : p.source.valueColumn} is not in table ${JSON.stringify(table.name ?? which)}`];
  const out = [];
  for (const it of p.items) {
    const row = table.rows.find((r) => norm(r[li]) === norm(it.label));
    if (!row) {
      out.push(`"${it.label}" is not in column ${p.source.labelColumn}`);
      continue;
    }
    const v = parseNumber(row[vi]);
    if (v === null) out.push(`"${it.label}": ${p.source.valueColumn} is "${row[vi]}", not a number`);
    else if (Math.abs(v - it.value) > Math.max(Math.abs(v) * tolerance, 0.005)) out.push(`"${it.label}" shows ${it.value}, the table says ${row[vi]}`);
  }
  return out;
}
