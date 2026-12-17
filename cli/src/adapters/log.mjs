import fs from 'node:fs';
import path from 'node:path';
import { writeJson, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';

/**
 * Log adapter: turns a log file into timed events (time, level, message, line number),
 * a summary (counts per level, first error, repeated messages, longest silence) and observed claims.
 * The LogTimelineScene draws the events; every event keeps its line so the claim can be checked.
 */

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const LEVELS = {
  trace: 'debug', debug: 'debug', dbg: 'debug', verbose: 'debug',
  info: 'info', information: 'info', notice: 'info', log: 'info',
  warn: 'warn', warning: 'warn',
  error: 'error', err: 'error', severe: 'error',
  fatal: 'fatal', crit: 'fatal', critical: 'fatal', panic: 'fatal', emerg: 'fatal', alert: 'fatal',
};
export const LEVEL_ORDER = ['debug', 'info', 'warn', 'error', 'fatal'];

// Logs often carry secrets without quotes (token=abc, Authorization: Bearer abc): masked on top of the shared patterns.
const LOG_SECRETS = [
  { re: /\b(authorization\s*[:=]\s*)(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, keep: (m, a, b) => `${a}${b} [REDACTED]` },
  { re: /\b((?:api[_-]?key|key|secret|password|passwd|pwd|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|session[_-]?id)\w*)(\s*[:=]\s*)(?!\[REDACTED\])([^\s'",;&]{6,})/gi, keep: (m, a, b) => `${a}${b}[REDACTED]` },
  { re: /([?&](?:token|key|apikey|api_key|access_token|signature|sig|password)=)[^\s&#]{6,}/gi, keep: (m, a) => `${a}[REDACTED]` },
  { re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}@/gi, keep: (m, a) => `${a}[REDACTED]@` },
];

export function redactLog(text) {
  const base = redact(text);
  let out = base.text;
  let count = base.count;
  for (const p of LOG_SECRETS) {
    out = out.replace(p.re, (...args) => {
      count++;
      return p.keep(...args);
    });
  }
  return { text: out, count };
}

const pad = (n) => String(n).padStart(2, '0');

/** Reads a timestamp at the start of a line (or anywhere in the first 40 characters). Returns { ms, clock, rest } or null. */
export function parseTimestamp(line, year = new Date().getUTCFullYear()) {
  let m = line.match(/^\s*\[?(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(Z|[+-]\d{2}:?\d{2})?\]?\s*/);
  if (m) {
    const [, y, mo, d, h, mi, s, frac = '0', tz] = m;
    const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) + Number(`0.${frac}`) * 1000 - tzOffset(tz);
    return { ms, clock: `${h}:${mi}:${s}`, rest: line.slice(m[0].length) };
  }
  m = line.match(/^\s*([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+/);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    const [, mon, d, h, mi, s] = m;
    return { ms: Date.UTC(year, MONTHS[mon.toLowerCase()], +d, +h, +mi, +s), clock: `${h}:${mi}:${s}`, rest: line.slice(m[0].length) };
  }
  m = line.match(/^\s*\[?(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?\]?\s+/);
  if (m) {
    const [, h, mi, s, frac = '0'] = m;
    return { ms: ((+h * 60 + +mi) * 60 + +s) * 1000 + Number(`0.${frac}`) * 1000, clock: `${h}:${mi}:${s}`, rest: line.slice(m[0].length) };
  }
  return null;
}

function tzOffset(tz) {
  if (!tz || tz === 'Z') return 0;
  const m = tz.match(/([+-])(\d{2}):?(\d{2})/);
  return (m[1] === '-' ? -1 : 1) * ((+m[2] * 60 + +m[3]) * 60000);
}

function fromJsonLine(line) {
  const t = line.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  let o;
  try {
    o = JSON.parse(t);
  } catch {
    return null;
  }
  const time = o.time ?? o.timestamp ?? o.ts ?? o['@timestamp'] ?? o.date;
  let ts = null;
  if (typeof time === 'number') {
    const ms = time > 1e12 ? time : time * 1000;
    const d = new Date(ms);
    ts = { ms, clock: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` };
  } else if (typeof time === 'string') ts = parseTimestamp(time);
  const lvl = o.level ?? o.severity ?? o.lvl ?? o.levelname;
  let level = null;
  if (typeof lvl === 'string') level = LEVELS[lvl.toLowerCase()] ?? null;
  else if (typeof lvl === 'number') level = lvl >= 60 ? 'fatal' : lvl >= 50 ? 'error' : lvl >= 40 ? 'warn' : lvl >= 30 ? 'info' : 'debug';
  const msg = o.msg ?? o.message ?? o.event ?? o.text;
  return { ts, level, message: typeof msg === 'string' ? msg : t };
}

function levelOf(rest) {
  const m = rest.match(/(?:^|[\s[(|<:])(?:level=)?(TRACE|DEBUG|DBG|VERBOSE|INFO|INFORMATION|NOTICE|WARN|WARNING|ERROR|ERR|SEVERE|FATAL|CRIT|CRITICAL|PANIC|EMERG|ALERT)(?=[\s\]):|>,]|$)/i);
  if (!m) return { level: null, rest };
  const level = LEVELS[m[1].toLowerCase()];
  // the level is a column at the start: drop it (and the brackets around it); inside the message it stays
  if (m.index > 2) return { level, rest };
  const cut = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
  return { level, rest: cut.replace(/^[\s\]):|>-]+/, '').replace(/^\[\s*\]\s*/, '') };
}

/** Masks variable parts (numbers, ids, hashes) so repeated messages group together. */
export function messageShape(msg) {
  return msg
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b0x[0-9a-f]+\b|\b[0-9a-f]{12,}\b/gi, '<hex>')
    .replace(/\d+(\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses log text into events. Lines without a timestamp (stack traces, wrapped messages) join the event above.
 * Returns { events, lines, timed } where timed says whether the log had timestamps at all.
 */
export function parseLog(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const events = [];
  let timed = 0;
  let cur = null;
  lines.forEach((raw, i) => {
    const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
    if (!line.trim()) return;
    const j = fromJsonLine(line);
    let ts = null;
    let level = null;
    let message = line.trim();
    if (j) {
      ts = j.ts;
      level = j.level;
      message = j.message;
    } else {
      ts = parseTimestamp(line);
      const body = ts ? ts.rest : line;
      const lv = levelOf(body);
      level = lv.level;
      message = (lv.rest || body).trim();
    }
    const continuation = !ts && cur && (/^\s/.test(line) || /^(at |Caused by|Traceback|\.\.\.|File ")/.test(line.trim()) || (!level && !j));
    if (continuation) {
      cur.endLine = i + 1;
      cur.extraLines++;
      return;
    }
    if (ts) timed++;
    cur = { line: i + 1, endLine: i + 1, ms: ts?.ms ?? null, clock: ts?.clock ?? null, level: level ?? 'info', message, extraLines: 0 };
    events.push(cur);
  });
  return { events, lines: lines.length, timed };
}

const shortText = (s, words = 10) => {
  const w = s.replace(/\s+/g, ' ').trim().split(' ');
  return w.length > words ? `${w.slice(0, words).join(' ')}…` : w.join(' ');
};

/** Summary used by the agent and by the draft: counts, first error, repeats, longest silence. */
export function summarizeLog(parsed) {
  const { events } = parsed;
  const counts = Object.fromEntries(LEVEL_ORDER.map((l) => [l, 0]));
  for (const e of events) counts[e.level]++;
  const firstError = events.find((e) => e.level === 'error' || e.level === 'fatal') ?? null;
  const firstWarn = events.find((e) => e.level === 'warn') ?? null;
  const shapes = new Map();
  for (const e of events) {
    const k = `${e.level}|${messageShape(e.message)}`;
    const s = shapes.get(k) ?? { level: e.level, shape: messageShape(e.message), count: 0, firstLine: e.line, lastLine: e.line };
    s.count++;
    s.lastLine = e.line;
    shapes.set(k, s);
  }
  const repeated = [...shapes.values()].filter((s) => s.count > 1).sort((a, b) => b.count - a.count).slice(0, 5);
  const timedEvents = events.filter((e) => e.ms !== null);
  let gap = null;
  for (let k = 1; k < timedEvents.length; k++) {
    const d = (timedEvents[k].ms - timedEvents[k - 1].ms) / 1000;
    if (d > 0 && (!gap || d > gap.seconds)) gap = { seconds: Math.round(d * 10) / 10, afterLine: timedEvents[k - 1].line, beforeLine: timedEvents[k].line };
  }
  const span = timedEvents.length > 1 ? Math.round((timedEvents.at(-1).ms - timedEvents[0].ms) / 100) / 10 : 0;
  return {
    lines: parsed.lines,
    events: events.length,
    timedEvents: timedEvents.length,
    first: events[0] ? { line: events[0].line, clock: events[0].clock } : null,
    last: events.at(-1) ? { line: events.at(-1).line, clock: events.at(-1).clock } : null,
    spanSeconds: span,
    counts,
    firstWarn: firstWarn ? { line: firstWarn.line, clock: firstWarn.clock, message: firstWarn.message } : null,
    firstError: firstError ? { line: firstError.line, clock: firstError.clock, level: firstError.level, message: firstError.message, stackLines: firstError.extraLines } : null,
    repeated,
    longestGap: gap,
  };
}

/** Picks up to max events that tell the story: start, first warning, what happened right before the error, the error, the end. */
export function keyEvents(parsed, max = 6) {
  const { events } = parsed;
  if (!events.length) return [];
  const pick = new Set([0]);
  const errIdx = events.findIndex((e) => e.level === 'error' || e.level === 'fatal');
  const warnIdx = events.findIndex((e) => e.level === 'warn');
  if (warnIdx >= 0) pick.add(warnIdx);
  if (errIdx >= 0) {
    if (errIdx > 0) pick.add(errIdx - 1);
    pick.add(errIdx);
  }
  pick.add(events.length - 1);
  // fill with evenly spaced events, skipping debug noise when there is something better
  const pool = events.map((e, i) => i).filter((i) => events[i].level !== 'debug' && !pick.has(i));
  for (let k = 0; pick.size < Math.min(max, events.length) && k < pool.length; k++) {
    pick.add(pool[Math.round((k * (pool.length - 1)) / Math.max(1, pool.length - 1))] ?? pool[k]);
  }
  for (let i = 0; pick.size < Math.min(max, events.length) && i < events.length; i++) pick.add(i);
  return [...pick].sort((a, b) => a - b).slice(0, max).map((i) => ({ ...events[i], highlight: i === errIdx }));
}

export function looksLikeLog(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 200);
  if (lines.length < 3) return false;
  const hits = lines.filter((l) => parseTimestamp(l) || fromJsonLine(l)?.ts).length;
  return hits / lines.length >= 0.5;
}

/**
 * Collects one or more logs. Each log goes to inputs/log/<n>/ (masked copy and events.json)
 * and adds a material, observed claims and the key events for the draft.
 */
export function collectLogs(files, runDir, { startId = 1 } = {}) {
  const out = { materials: [], claims: [], logs: [] };
  files.forEach((file, k) => {
    const id = `log${startId + k}`;
    const raw = fs.readFileSync(file, 'utf8');
    const { text, count } = redactLog(raw);
    const dir = path.join(runDir, 'inputs', 'log', id);
    const name = path.basename(file);
    writeText(path.join(dir, name), text);
    const parsed = parseLog(text);
    const summary = summarizeLog(parsed);
    const rel = path.relative(runDir, path.join(dir, name)).split(path.sep).join('/');
    const key = keyEvents(parsed);
    const t0 = parsed.events.find((e) => e.ms !== null)?.ms ?? null;
    writeJson(path.join(dir, 'events.json'), {
      source: rel,
      summary,
      keyEvents: key.map((e) => ({ line: e.line, clock: e.clock, level: e.level, message: e.message, highlight: e.highlight })),
      events: parsed.events.map((e) => ({ line: e.line, endLine: e.endLine, clock: e.clock, t: t0 !== null && e.ms !== null ? Math.round((e.ms - t0) / 100) / 10 : null, level: e.level, message: e.message })),
    });
    out.materials.push({ id, kind: 'log', path: rel, source: path.resolve(file), events: summary.events, redactions: count, note: `events in inputs/log/${id}/events.json (adapter log)` });
    const ref = (line, endLine) => ({ material: id, path: rel, lines: endLine && endLine !== line ? `${line}-${endLine}` : String(line) });
    const c = summary.counts;
    out.claims.push({ id: `${id}-counts`, type: 'observed', statement: `${name} has ${summary.events} events: ${LEVEL_ORDER.filter((l) => c[l]).map((l) => `${c[l]} ${l}`).join(', ')}${summary.spanSeconds ? `, over ${summary.spanSeconds}s` : ''}.`, confidence: 'high', refs: [{ material: id, path: rel }] });
    if (summary.firstError) {
      const e = parsed.events.find((x) => x.line === summary.firstError.line);
      out.claims.push({ id: `${id}-first-error`, type: 'observed', statement: `First ${e.level} at ${e.clock ?? `line ${e.line}`}: ${shortText(e.message, 16)}`, confidence: 'high', refs: [ref(e.line, e.endLine)] });
    }
    if (summary.repeated[0]?.count >= 3) {
      const r = summary.repeated[0];
      out.claims.push({ id: `${id}-repeated`, type: 'observed', statement: `A ${r.level} message repeats ${r.count} times: ${shortText(r.shape, 12)}`, confidence: 'high', refs: [ref(r.firstLine, r.lastLine)] });
    }
    if (summary.longestGap && summary.longestGap.seconds >= 5) {
      const g = summary.longestGap;
      out.claims.push({ id: `${id}-gap`, type: 'observed', statement: `The log is silent for ${g.seconds}s between lines ${g.afterLine} and ${g.beforeLine}.`, confidence: 'medium', refs: [ref(g.afterLine, g.beforeLine)] });
    }
    out.logs.push({ id, name, path: rel, summary, key });
  });
  return out;
}

// Draft text that ends up on screen or in the narration. The 'pt-BR' entry is used for pt-BR videos,
// so it stays Portuguese; every other language gets the English text.
const DRAFT_TEXT = {
  'pt-BR': {
    subtitle: (n, s) => `${n} eventos${s ? ` em ${s}s` : ''}`,
    opening: (name) => `O que aconteceu em ${name}.`,
    timeline: 'Linha do tempo',
    timelineNarration: (err) => (err ? `Os eventos principais em ordem, até o erro.` : `Os eventos principais em ordem.`),
    errorTitle: 'O erro',
    errorNarration: (clock) => `O primeiro erro aparece${clock ? ` às ${clock}` : ''}.`,
    closing: 'Esse é o resumo do log.',
    summary: 'Resumo',
    counts: (c) => ['warn', 'error', 'fatal'].filter((l) => c[l]).map((l) => `${c[l]} ${{ warn: 'avisos', error: 'erros', fatal: 'fatais' }[l]}`).join(', ') || 'Sem avisos nem erros',
  },
  'en-US': {
    subtitle: (n, s) => `${n} events${s ? ` in ${s}s` : ''}`,
    opening: (name) => `What happened in ${name}.`,
    timeline: 'Timeline',
    timelineNarration: (err) => (err ? 'The key events in order, up to the error.' : 'The key events in order.'),
    errorTitle: 'The error',
    errorNarration: (clock) => `The first error shows up${clock ? ` at ${clock}` : ''}.`,
    closing: 'That is the summary of the log.',
    summary: 'Summary',
    counts: (c) => ['warn', 'error', 'fatal'].filter((l) => c[l]).map((l) => `${c[l]} ${{ warn: 'warnings', error: 'errors', fatal: 'fatal' }[l]}`).join(', ') || 'No warnings or errors',
  },
};

/** Draft: title, timeline of key events, the error highlighted and the closing. The agent rewrites it. */
export function logDraft({ title, language, collected }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const log = collected.logs[0];
  const s = log.summary;
  const evidence = collected.claims.map((c) => ({ id: `ev-${c.id}`, type: c.type, claim: c.statement, ref: c.refs[0] }));
  const ev = (suffix) => evidence.find((e) => e.id === `ev-${log.id}-${suffix}`)?.id;
  const events = log.key.map((e) => ({ time: e.clock ?? `L${e.line}`, level: e.level, text: shortText(e.message, 9), line: e.line, ...(e.highlight ? { highlight: true } : {}) }));
  const scenes = [
    { id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: T.opening(log.name), props: { title, subtitle: T.subtitle(s.events, s.spanSeconds) } },
    { id: 'timeline', type: 'LogTimelineScene', duration: Math.max(8, events.length * 2 + 2), narration: T.timelineNarration(Boolean(s.firstError)), evidenceIds: [ev('counts')].filter(Boolean), props: { title: T.timeline, source: log.path, events } },
  ];
  if (s.firstError) {
    const e = log.key.find((x) => x.highlight) ?? log.key.at(-1);
    scenes.push({ id: 'error', type: 'LogTimelineScene', duration: 6, narration: T.errorNarration(s.firstError.clock), evidenceIds: [ev('first-error')].filter(Boolean), props: { title: T.errorTitle, source: log.path, events: [{ time: e.clock ?? `L${e.line}`, level: e.level, text: shortText(e.message, 9), line: e.line, highlight: true }] } });
  }
  scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: [ev('counts')].filter(Boolean), props: { title: T.summary, points: [T.counts(s.counts)] } });
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'timeline', recipeReason: 'log adapter draft: events in time with the error highlighted', draft: true, createdAt: new Date().toISOString(), sources: collected.materials.map((m) => ({ kind: m.kind, ref: m.path })) },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes,
  };
}
