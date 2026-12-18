import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { EavError, exists, run, slugify, which, writeJson, writeText } from '../lib/util.mjs';
import { redactLog } from './log.mjs';
import { probeMedia } from '../lib/media.mjs';

/**
 * Terminal adapter: runs the commands the user named and records what they print, with the time
 * of every line, into inputs/terminal/session.json (secrets masked, colors removed). TerminalScene
 * replays those exact lines. With a VHS tape, it calls the VHS the user installed and keeps the
 * recording in assets/terminal/ as a captured asset.
 */

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[()][A-Z0-9]|\r/g;
const MAX_LINES = 400;
export const VHS_TESTED = '2.0.1';

export function stripAnsi(s) {
  return String(s).replace(ANSI, '');
}

/** Home folder shown as ~ so the session does not carry the user's name. */
export function displayPath(p) {
  const home = os.homedir();
  return home && (p === home || p.startsWith(home + path.sep)) ? `~${p.slice(home.length)}` : p;
}

/** Hides the user's home folder (and so their user name) inside a line of output. */
export function hideHome(text) {
  const home = os.homedir();
  return home && home.length > 1 ? String(text).split(home).join('~') : String(text);
}

function runOne(cmd, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const shell = process.platform === 'win32' ? { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', cmd] } : { file: '/bin/sh', args: ['-c', cmd] };
    const child = spawn(shell.file, shell.args, {
      cwd,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb', COLUMNS: '100', CI: '1', PAGER: 'cat', GIT_PAGER: 'cat' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments: process.platform === 'win32',
    });
    const lines = [];
    const rest = { out: '', err: '' };
    const push = (stream, chunk) => {
      const t = Math.round((performance.now() - t0) / 10) / 100;
      rest[stream] += chunk.toString('utf8');
      const parts = rest[stream].split('\n');
      rest[stream] = parts.pop();
      for (const p of parts) if (lines.length < MAX_LINES) lines.push({ t, stream, text: p });
    };
    child.stdout.on('data', (c) => push('out', c));
    child.stderr.on('data', (c) => push('err', c));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const t = Math.round((performance.now() - t0) / 10) / 100;
      for (const s of ['out', 'err']) if (rest[s] && lines.length < MAX_LINES) lines.push({ t, stream: s, text: rest[s] });
      resolve({ exitCode: code, signal: signal ?? null, timedOut: signal === 'SIGKILL', seconds: t, lines });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: 127, signal: null, timedOut: false, seconds: 0, lines: [{ t: 0, stream: 'err', text: err.message }] });
    });
  });
}

/** Runs the commands in order (each one waits for the previous one) and writes the session. */
export async function collectTerminal({ commands, cwd, runDir, timeoutSeconds = 30, log = () => {} }) {
  const dir = path.join(runDir, 'inputs', 'terminal');
  fs.mkdirSync(dir, { recursive: true });
  const abs = path.resolve(cwd ?? process.cwd());
  if (!exists(abs) || !fs.statSync(abs).isDirectory()) throw new EavError(`--cwd is not a folder: ${abs}`);
  const session = { shell: process.platform === 'win32' ? 'cmd' : 'sh', cwd: displayPath(abs), recordedAt: new Date().toISOString(), commands: [] };
  let redactions = 0;
  for (const raw of commands) {
    const cmd = String(raw).trim();
    if (!cmd) continue;
    log(`running: ${cmd}`);
    const r = await runOne(cmd, { cwd: abs, timeoutMs: timeoutSeconds * 1000 });
    const lines = r.lines.map((l) => {
      const m = redactLog(hideHome(stripAnsi(l.text).split(abs + path.sep).join('./')).replace(/\s+$/, ''));
      redactions += m.count;
      return { t: l.t, stream: l.stream, text: m.text };
    });
    const shown = redactLog(cmd);
    redactions += shown.count;
    session.commands.push({ cmd: shown.text, exitCode: r.exitCode, timedOut: r.timedOut, seconds: r.seconds, truncated: r.lines.length >= MAX_LINES, lines });
  }
  const file = path.join(dir, 'session.json');
  writeJson(file, session);
  const rel = path.relative(runDir, file).split(path.sep).join('/');
  const material = { id: 'terminal', kind: 'terminal', path: rel, commands: session.commands.length, redactions, note: 'recorded terminal session (adapter terminal); TerminalScene replays these lines' };
  const claims = session.commands.map((c, i) => {
    const last = [...c.lines].reverse().find((l) => l.text.trim());
    const status = c.timedOut ? `was stopped after ${timeoutSeconds}s` : `exits with code ${c.exitCode} in ${c.seconds}s`;
    return { id: `terminal-${i + 1}`, type: 'observed', statement: `\`${c.cmd}\` ${status}${last ? `; last line: ${last.text.slice(0, 100)}` : ''}`, confidence: 'high', refs: [{ material: 'terminal', path: rel, label: `command ${i + 1}` }] };
  });
  return { session, material, claims, path: rel };
}

/** Lines for a TerminalScene: the command, the first output lines, a skip and the last ones. */
export function sceneLines(cmd, { max = 12 } = {}) {
  const out = cmd.lines.filter((l, i, a) => l.text.trim() || (i > 0 && a[i - 1].text.trim()));
  const lines = [{ kind: 'cmd', text: cmd.cmd }];
  const room = max - 1;
  // Lines past 78 characters (the code-line-length rule) are shortened at a space, never inside a word.
  const shorten = (t) => {
    if (t.length <= 78) return t;
    const cut = t.lastIndexOf(' ', 77);
    return `${(cut >= 40 ? t.slice(0, cut) : t.slice(0, 77)).trimEnd()} …`;
  };
  const asLine = (l) => ({ kind: l.stream === 'err' ? 'err' : 'out', text: shorten(l.text) });
  if (out.length <= room) lines.push(...out.map(asLine));
  else {
    const head = Math.ceil((room - 1) / 2);
    const tail = room - 1 - head;
    lines.push(...out.slice(0, head).map(asLine), { kind: 'skip', text: `⋯ ${out.length - head - tail}` }, ...out.slice(out.length - tail).map(asLine));
  }
  return lines;
}

// Draft text that ends up on screen or in the narration. The 'pt-BR' entry is used for pt-BR videos,
// so it stays Portuguese; every other language gets the English text.
const DRAFT_TEXT = {
  'pt-BR': {
    opening: (n) => (n === 1 ? 'Um comando e o que ele mostra.' : `${n} comandos e o que eles mostram.`),
    subtitle: (n) => (n === 1 ? '1 comando' : `${n} comandos`),
    run: (cmd, code) => `Rodando ${cmd.split(/\s+/)[0]}. ${code === 0 ? 'Termina sem erro.' : `Termina com código ${code}.`}`,
    closing: 'Esse é o resumo da sessão.',
    summary: 'Resumo',
    point: (cmd, code) => `${cmd.split(/\s+/).slice(0, 3).join(' ')}: ${code === 0 ? 'ok' : `código ${code}`}`,
  },
  'en-US': {
    opening: (n) => (n === 1 ? 'One command and what it prints.' : `${n} commands and what they print.`),
    subtitle: (n) => (n === 1 ? '1 command' : `${n} commands`),
    run: (cmd, code) => `Running ${cmd.split(/\s+/)[0]}. ${code === 0 ? 'It finishes without errors.' : `It exits with code ${code}.`}`,
    closing: 'That is the summary of the session.',
    summary: 'Summary',
    point: (cmd, code) => `${cmd.split(/\s+/).slice(0, 3).join(' ')}: ${code === 0 ? 'ok' : `code ${code}`}`,
  },
};

export function terminalDraft({ title, language, collected, tape = null }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const evidence = [];
  const scenes = [];
  const assets = [];
  const cmds = collected?.session.commands ?? [];
  scenes.push({ id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: T.opening(cmds.length || 1), props: { title, subtitle: T.subtitle(cmds.length || 1) } });
  cmds.forEach((c, i) => {
    const claim = collected.claims[i];
    evidence.push({ id: `ev-${claim.id}`, type: 'observed', claim: claim.statement, ref: claim.refs[0] });
    const lines = sceneLines(c);
    scenes.push({ id: `cmd-${i + 1}`, type: 'TerminalScene', duration: Math.min(20, Math.max(7, 3 + lines.length * 0.6)), narration: T.run(c.cmd, c.exitCode), evidenceIds: [`ev-${claim.id}`], props: { source: collected.path, window: collected.session.cwd.split(/[\\/]/).filter(Boolean).pop() ?? collected.session.cwd, lines } });
  });
  if (tape) {
    assets.push(tape.asset);
    evidence.push(tape.evidence);
    scenes.push({ id: 'recording', type: 'MediaClipScene', duration: Math.min(20, Math.max(4, Math.round(tape.asset.duration ?? 8))), narration: '', evidenceIds: [tape.evidence.id], props: { media: tape.asset.id, frame: 'window', audio: 'muted' } });
  }
  scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: evidence.slice(0, 1).map((e) => e.id), props: { title: T.summary, points: cmds.slice(0, 4).map((c) => T.point(c.cmd, c.exitCode)) } });
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'cli-demo', recipeReason: 'terminal adapter draft: each command typed with its real output', draft: true, createdAt: new Date().toISOString(), sources: [{ kind: 'terminal', ref: collected?.path ?? tape?.asset.path }] },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets,
    evidence,
    scenes,
  };
}

/** The VHS the user installed (EAV_VHS or vhs on PATH). eav does not install or bundle VHS. */
export function vhsStatus() {
  const bin = process.env.EAV_VHS || which('vhs');
  if (!bin) return { ready: false, bin: null, detail: 'vhs is not on PATH' };
  const r = run(bin, ['--version']);
  const m = `${r.stdout} ${r.stderr}`.match(/v?(\d+\.\d+\.\d+)/);
  if (r.status !== 0 || !m) return { ready: false, bin, detail: `could not run ${bin} --version` };
  return { ready: true, bin, version: m[1], detail: `vhs ${m[1]} at ${bin}${m[1].split('.')[0] !== VHS_TESTED.split('.')[0] ? ` (tested with ${VHS_TESTED})` : ''}` };
}

/**
 * Records a VHS tape: copies it into inputs/terminal/, points every Output to assets/terminal/<name>.mp4
 * and runs vhs there. Never calls "vhs publish".
 */
export function recordTape({ tapeFile, runDir, cwd, log = () => {} }) {
  const st = vhsStatus();
  if (!st.ready) {
    throw new EavError(`To use --tape, VHS must be installed (${st.detail}); eav neither installs nor bundles VHS.`, {
      hint: 'Install VHS from github.com/charmbracelet/vhs (it needs ttyd and ffmpeg), or use --terminal "command" to record without VHS.',
    });
  }
  const src = path.resolve(tapeFile);
  if (!exists(src)) throw new EavError(`Tape not found: ${src}`);
  const name = slugify(path.basename(src, path.extname(src)), 24) || 'tape';
  const outRel = `assets/terminal/${name}.mp4`;
  const out = path.join(runDir, outRel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tape = fs.readFileSync(src, 'utf8').split(/\r?\n/).filter((l) => !/^\s*Output\s/i.test(l));
  const body = [`Output "${out.split(path.sep).join('/')}"`, ...tape].join('\n');
  const copy = path.join(runDir, 'inputs', 'terminal', `${name}.tape`);
  writeText(copy, redactLog(body.replaceAll(out.split(path.sep).join('/'), outRel)).text);
  const runTape = path.join(runDir, 'inputs', 'terminal', `.${name}.run.tape`);
  writeText(runTape, body);
  log(`recording ${path.basename(src)} with ${st.detail}`);
  const r = run(st.bin, [runTape], { cwd: path.resolve(cwd ?? path.dirname(src)), env: { ...process.env, VHS_NO_SANDBOX: 'true' }, timeout: 300000 });
  fs.rmSync(runTape, { force: true });
  writeText(path.join(runDir, 'inputs', 'terminal', `${name}.vhs.log`), redactLog(stripAnsi(`${r.stdout}\n${r.stderr}`)).text);
  if (r.status !== 0 || !exists(out)) throw new EavError(`vhs failed (exit code ${r.status}): ${stripAnsi(r.stderr || r.stdout).trim().slice(-400)}`, { hint: `See inputs/terminal/${name}.vhs.log in the run.` });
  const info = probeMedia(out);
  const asset = { id: `tape-${name}`, path: outRel, provenance: 'captured', ...(info.width ? { width: info.width, height: info.height } : {}), ...(info.duration ? { duration: Math.round(info.duration * 100) / 100 } : {}), hasAudio: false, note: `VHS ${st.version} recording of inputs/terminal/${name}.tape` };
  const evidence = { id: `ev-tape-${name}`, type: 'observed', claim: `Terminal recording made by VHS from ${path.basename(src)}`, ref: { material: 'terminal-tape', path: `inputs/terminal/${name}.tape` } };
  const material = { id: 'terminal-tape', kind: 'terminal', path: outRel, tape: `inputs/terminal/${name}.tape`, duration: info.duration, note: `recorded by the user's VHS (${st.version}); captured asset for MediaClipScene` };
  return { asset, evidence, material };
}
