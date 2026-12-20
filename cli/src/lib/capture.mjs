import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { AavError, exists, readJson, run, slugify, writeJson, writeText } from './util.mjs';
import { redact } from './secrets.mjs';
import { ajvMessages, schemaValidator } from './spec.mjs';
import { browserExecutable, loadPlaywright } from './engine.mjs';

/**
 * Interface capture (phase 3): starts the app, follows the step script with Playwright,
 * takes screenshots, records the flow and logs where each click happened. Runs only in the
 * planning session. The result is assets with provenance "captured", "observed" evidence and
 * suggested UIDemoScene scenes, all inside the run folder.
 *
 * The recording uses Chromium's own screencast (CDP) and the system FFmpeg, so it does not
 * depend on the ffmpeg that Playwright would download separately. The browser is the same
 * chrome-headless-shell that aav setup already installed for the render.
 */

export const ALWAYS_MASK = ['input[type="password"]', '[data-aav-mask]'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DEFAULT_VIEWPORT = { width: 1280, height: 720, deviceScaleFactor: 1.5 };
const FPS = 30;

const r2 = (x) => Math.round(x * 100) / 100;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

export function validateCaptureScript(script, kit) {
  const v = schemaValidator(kit, 'capture');
  if (v(script)) return { ok: true, errors: [] };
  return { ok: false, errors: ajvMessages(v.errors) };
}

export function loadCaptureScript(file, kit) {
  const abs = path.resolve(file);
  const script = readJson(abs);
  if (!script) throw new AavError(`Could not read the capture script: ${abs}`);
  const val = validateCaptureScript(script, kit);
  if (!val.ok) {
    throw new AavError(`Invalid capture script: ${val.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`, { hint: 'See schemas/capture.schema.json.', code: 'capture-invalid' });
  }
  return { script, scriptFile: abs, scriptDir: path.dirname(abs) };
}

/** CSS that hides sensitive fields in screenshots and in the recording. */
export function maskCss(selectors) {
  const sel = selectors.join(',\n');
  const inner = selectors.map((s) => `${s} *`).join(',\n');
  const ph = selectors.map((s) => `${s}::placeholder`).join(',\n');
  return `${sel}{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;background:repeating-linear-gradient(135deg,#9aa3b5 0 8px,#aeb6c6 8px 16px)!important}
${inner}{visibility:hidden!important}
${ph}{color:transparent!important;-webkit-text-fill-color:transparent!important}`;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Address shown on screen and in the evidence: no port, query or fragment. */
export function displayUrl(u) {
  try {
    const x = new URL(u);
    const host = LOCAL_HOSTS.has(x.hostname) ? 'localhost' : x.hostname;
    return `${host}${x.pathname === '/' ? '/' : x.pathname}`;
  } catch {
    return '';
  }
}

function startApp(start, { scriptDir, port, logFile }) {
  const cwd = path.resolve(scriptDir, start.cwd ?? '.');
  if (!exists(cwd)) throw new AavError(`app.start.cwd does not exist: ${cwd}`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'w');
  const env = { ...process.env, ...(start.env ?? {}), ...(port ? { PORT: String(port), HOST: '127.0.0.1' } : {}) };
  const child = spawn(start.command, start.args ?? [], {
    cwd,
    env,
    stdio: ['ignore', out, out],
    detached: process.platform !== 'win32',
  });
  fs.closeSync(out);
  const state = { exited: false, code: null, error: null };
  child.on('exit', (code) => Object.assign(state, { exited: true, code }));
  child.on('error', (err) => Object.assign(state, { exited: true, error: err.message }));
  return {
    state,
    stop() {
      if (state.exited) return;
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
        else child.kill();
      } catch {}
      setTimeout(() => {
        if (state.exited) return;
        try {
          if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {}
      }, 2000).unref();
    },
  };
}

async function waitReady(url, { timeoutSeconds, app }) {
  const end = Date.now() + timeoutSeconds * 1000;
  let last = null;
  while (Date.now() < end) {
    if (app?.state.exited) throw new AavError(`The app exited before responding (code ${app.state.code ?? app.state.error}).`, { hint: 'See the app log in the run capture/ folder.' });
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
      if (r.status < 500) return;
      last = `HTTP ${r.status}`;
    } catch (err) {
      last = err.cause?.code ?? err.message;
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new AavError(`The app did not respond within ${timeoutSeconds}s (${url}: ${last}).`, { hint: 'Check app.start and app.url in the script.' });
}

/** Records the screen with the Chromium screencast and encodes it with the system FFmpeg. */
async function startRecorder(context, page, { dir, width, height, clock }) {
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await context.newCDPSession(page);
  const frames = [];
  let pending = Promise.resolve();
  cdp.on('Page.screencastFrame', (f) => {
    const t = clock();
    const file = path.join(dir, `${String(frames.length).padStart(6, '0')}.jpg`);
    frames.push({ file, t });
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    pending = pending.then(() => cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}));
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  return {
    frames,
    async stop() {
      const end = clock();
      try {
        await cdp.send('Page.stopScreencast');
      } catch {}
      await pending;
      return end;
    },
  };
}

function encodeFrames(frames, end, { out, width, height, dir }) {
  if (!frames.length) throw new AavError('The recording got no frames from the browser.');
  const lines = [];
  const first = frames[0];
  // from time 0 until the first frame, repeat the first frame
  if (first.t > 0.001) lines.push(`file '${first.file}'`, `duration ${first.t.toFixed(4)}`);
  for (let i = 0; i < frames.length; i++) {
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    lines.push(`file '${frames[i].file}'`, `duration ${Math.max(0.001, next - frames[i].t).toFixed(4)}`);
  }
  lines.push(`file '${frames[frames.length - 1].file}'`);
  const list = path.join(dir, 'frames.txt');
  writeText(list, lines.join('\n') + '\n');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = run('ffmpeg', [
    '-v', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-vf', `scale=${width}:${height}:flags=lanczos,fps=${FPS},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-g', String(FPS), '-keyint_min', String(FPS),
    '-t', end.toFixed(3), '-movflags', '+faststart', '-an', out,
  ]);
  if (r.missing) throw new AavError('The recording needs FFmpeg.', { hint: 'Install FFmpeg or use --no-record.' });
  if (r.status !== 0) throw new AavError(`FFmpeg could not build the recording: ${r.stderr.slice(-600)}`);
  const p = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]);
  return { duration: r2(Number(p.stdout.trim()) || end) };
}

function scaleBox(b, dsf, vp) {
  if (!b) return null;
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  const w = Math.min(vp.width, b.x + b.width) - x;
  const h = Math.min(vp.height, b.y + b.height) - y;
  if (w <= 0 || h <= 0) return null;
  return { x: Math.round(x * dsf), y: Math.round(y * dsf), w: Math.round(w * dsf), h: Math.round(h * dsf) };
}

function stepValue(step) {
  if (step.valueEnv) {
    const v = process.env[step.valueEnv];
    if (v === undefined) throw new AavError(`The variable ${step.valueEnv} is not set (step ${step.action} ${step.selector}).`);
    return v;
  }
  return step.value;
}

/**
 * Runs the script and writes everything to <run>/capture/<name>/ and <run>/assets/capture/.
 * Returns the summary (also saved in capture.json).
 */
export async function runCapture({ script, scriptFile, scriptDir, runDir, engine, record = true, log = () => {} }) {
  const name = script.name ?? slugify(path.basename(scriptFile, '.json'), 24) ?? 'capture';
  const capDir = path.join(runDir, 'capture', name);
  const assetDir = path.join(runDir, 'assets', 'capture');
  fs.rmSync(capDir, { recursive: true, force: true });
  fs.mkdirSync(capDir, { recursive: true });
  fs.mkdirSync(assetDir, { recursive: true });
  const rel = (p) => path.relative(runDir, p).split(path.sep).join('/');

  const vp = { width: script.viewport?.width ?? DEFAULT_VIEWPORT.width, height: script.viewport?.height ?? DEFAULT_VIEWPORT.height };
  const dsf = script.viewport?.deviceScaleFactor ?? DEFAULT_VIEWPORT.deviceScaleFactor;
  const out = { width: even(vp.width * dsf), height: even(vp.height * dsf) };
  const wantRecord = record && script.record !== false;
  const network = script.network ?? 'local';
  const stepDelay = script.stepDelayMs ?? 500;
  const secretSelectors = script.steps.filter((s) => s.secret && s.selector).map((s) => s.selector);
  const masks = [...new Set([...ALWAYS_MASK, ...(script.mask ?? []), ...secretSelectors])];

  const exe = browserExecutable(engine);
  if (!exe) throw new AavError('Chromium not found for the capture.', { hint: 'Run "aav setup".' });
  const pw = await loadPlaywright(engine);

  let port = null;
  let baseUrl = script.app.url;
  if (baseUrl.includes('{port}')) {
    port = await freePort();
    baseUrl = baseUrl.replaceAll('{port}', String(port));
  }
  const appHost = new URL(baseUrl).hostname;
  const appLog = path.join(capDir, 'app.log');
  let app = null;
  let browser = null;
  let recorder = null;
  const blocked = new Map();
  const steps = [];
  const shots = [];
  let failure = null;
  let t0 = performance.now();
  const clock = () => r2((performance.now() - t0) / 1000);
  let endT = 0;

  try {
    if (script.app.start) {
      log(`starting the app: ${script.app.start.command} ${(script.app.start.args ?? []).join(' ')}`);
      app = startApp(script.app.start, { scriptDir, port, logFile: appLog });
      const ready = new URL(script.app.start.readyPath ?? new URL(baseUrl).pathname, baseUrl).href;
      await waitReady(ready, { timeoutSeconds: script.app.start.timeoutSeconds ?? 30, app });
    }
    browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none', '--hide-scrollbars'] });
    const context = await browser.newContext({
      viewport: vp,
      deviceScaleFactor: dsf,
      locale: script.locale ?? 'en-US',
      timezoneId: 'America/Sao_Paulo',
      colorScheme: script.colorScheme ?? 'light',
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    context.setDefaultTimeout(10000);
    await context.route('**/*', (route) => {
      let host = '';
      try {
        host = new URL(route.request().url()).hostname;
      } catch {}
      if (network === 'open' || host === appHost || LOCAL_HOSTS.has(host)) return route.continue();
      blocked.set(host, (blocked.get(host) ?? 0) + 1);
      return route.abort('blockedbyclient');
    });
    await context.addInitScript((css) => {
      const add = () => {
        if (!document.documentElement || document.getElementById('__aav_mask')) return;
        const s = document.createElement('style');
        s.id = '__aav_mask';
        s.textContent = css;
        (document.head ?? document.documentElement).appendChild(s);
      };
      add();
      document.addEventListener('DOMContentLoaded', add);
    }, maskCss(masks));
    const page = await context.newPage();
    t0 = performance.now();
    if (wantRecord) recorder = await startRecorder(context, page, { dir: path.join(capDir, '.frames'), width: out.width, height: out.height, clock });

    for (const [i, step] of script.steps.entries()) {
      const entry = { i, action: step.action, ...(step.id ? { id: step.id } : {}), ...(step.label ? { label: step.label } : {}), ...(step.selector ? { selector: step.selector } : {}) };
      const loc = step.selector ? page.locator(step.selector).first() : null;
      const box = async () => scaleBox(await loc.boundingBox(), dsf, vp);
      try {
        switch (step.action) {
          case 'goto': {
            const u = new URL(step.url, baseUrl).href;
            entry.t = clock();
            await page.goto(u, { waitUntil: 'load' });
            await page.evaluate(() => document.fonts.ready.then(() => true));
            entry.url = displayUrl(u);
            break;
          }
          case 'click':
          case 'hover':
          case 'check': {
            await loc.scrollIntoViewIfNeeded();
            entry.box = await box();
            entry.t = clock();
            if (step.action === 'click') await loc.click();
            else if (step.action === 'hover') await loc.hover();
            else await loc.check();
            break;
          }
          case 'fill':
          case 'type': {
            const value = stepValue(step);
            await loc.scrollIntoViewIfNeeded();
            entry.box = await box();
            entry.t = clock();
            if (step.action === 'fill') await loc.fill(value);
            else {
              // type clears the field and types letter by letter, so the recording shows the typing
              await loc.click();
              await loc.fill('');
              await loc.pressSequentially(value, { delay: step.delayMs ?? 70 });
            }
            entry.value = step.secret || step.valueEnv ? '***' : redact(value).text;
            break;
          }
          case 'press':
            entry.t = clock();
            if (loc) {
              entry.box = await box();
              await loc.press(step.key);
            } else await page.keyboard.press(step.key);
            entry.key = step.key;
            break;
          case 'select':
            await loc.scrollIntoViewIfNeeded();
            entry.box = await box();
            entry.t = clock();
            await loc.selectOption(step.value);
            break;
          case 'waitFor':
            entry.t = clock();
            await loc.waitFor({ state: step.state ?? 'visible', timeout: step.timeoutMs ?? 10000 });
            if ((step.state ?? 'visible') === 'visible') {
              entry.box = await box();
              entry.t = clock();
            }
            break;
          case 'wait':
            entry.t = clock();
            await page.waitForTimeout(step.ms);
            break;
          case 'scroll':
            entry.t = clock();
            if (loc) await loc.scrollIntoViewIfNeeded();
            else {
              await page.mouse.wheel(0, step.y ?? 400);
              await page.waitForTimeout(300);
            }
            break;
          case 'screenshot': {
            entry.t = clock();
            const assetId = `${name}-${step.id}`;
            const file = path.join(assetDir, `${assetId}.png`);
            const highlights = [];
            for (const sel of step.highlight ?? []) {
              const b = scaleBox(await page.locator(sel).first().boundingBox(), dsf, vp);
              if (b) highlights.push({ selector: sel, box: b });
            }
            await page.screenshot({ path: file, type: 'png', mask: masks.map((m) => page.locator(m)), maskColor: '#9aa3b5', caret: 'hide' });
            shots.push({ id: step.id, asset: assetId, path: rel(file), width: out.width, height: out.height, t: entry.t, label: step.label ?? null, url: displayUrl(page.url()), highlights });
            break;
          }
          case 'mark':
            entry.t = clock();
            break;
        }
        entry.ms = Math.round((clock() - entry.t) * 1000);
        entry.ok = true;
        steps.push(entry);
        if (!['wait', 'mark', 'screenshot'].includes(step.action) && stepDelay) await page.waitForTimeout(stepDelay);
      } catch (err) {
        entry.ok = false;
        entry.t ??= clock();
        entry.error = redact(String(err.message ?? err).split('\n')[0]).text.slice(0, 400);
        steps.push(entry);
        failure = { step: i, action: step.action, selector: step.selector ?? null, message: entry.error };
        try {
          await page.screenshot({ path: path.join(capDir, 'failure.png'), mask: masks.map((m) => page.locator(m)), maskColor: '#9aa3b5' });
          failure.screenshot = rel(path.join(capDir, 'failure.png'));
        } catch {}
        break;
      }
    }
    // pause at the end of the recording, so the last state stays on screen
    if (recorder && !failure) await page.waitForTimeout(1200);
    endT = recorder ? await recorder.stop() : clock();
    await context.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    app?.stop();
  }

  let recording = null;
  if (recorder) {
    const assetId = `${name}-recording`;
    const file = path.join(assetDir, `${assetId}.mp4`);
    const enc = encodeFrames(recorder.frames, endT, { out: file, ...out, dir: path.join(capDir, '.frames') });
    recording = { asset: assetId, path: rel(file), width: out.width, height: out.height, duration: enc.duration, fps: FPS, frames: recorder.frames.length };
    fs.rmSync(path.join(capDir, '.frames'), { recursive: true, force: true });
  }
  if (exists(appLog)) writeText(appLog, redact(fs.readFileSync(appLog, 'utf8')).text);

  const summary = {
    schemaVersion: 1,
    name,
    status: failure ? 'failed' : 'done',
    capturedAt: new Date().toISOString(),
    script: path.basename(scriptFile),
    app: { url: displayUrl(baseUrl), started: Boolean(script.app.start) },
    browser: { engine: 'chromium', version: browser?.version?.() ?? null, playwright: engine.playwright.version },
    viewport: { ...vp, deviceScaleFactor: dsf },
    media: out,
    network: { policy: network, blocked: [...blocked].map(([host, count]) => ({ host, count })) },
    masked: masks,
    recording,
    screenshots: shots,
    steps,
    failure,
  };
  summary.suggested = suggest(summary);
  writeJson(path.join(capDir, 'capture.json'), summary);
  return { ...summary, dir: rel(capDir), file: rel(path.join(capDir, 'capture.json')) };
}

/**
 * Assets, evidence and scenes suggested from the capture. The agent reviews them and copies them into the spec
 * (or uses aav capture --add-to-spec for the assets and the evidence).
 */
export function suggest(cap) {
  const assets = [];
  const evidence = [];
  const scenes = [];
  const when = cap.capturedAt.slice(0, 10);
  for (const s of cap.screenshots) {
    assets.push({ id: s.asset, path: s.path, provenance: 'captured', simulated: false, width: s.width, height: s.height, note: `aav capture ${cap.name}: screen ${s.url} on ${when}` });
    const ev = `ev-${s.asset}`;
    evidence.push({ id: ev, type: 'observed', claim: s.label ?? `Screen ${s.url} captured from the running app`, ref: { material: s.asset, label: `capture of ${s.url}` } });
    scenes.push({
      id: `ui-${s.id}`,
      type: 'UIDemoScene',
      duration: 5,
      evidenceIds: [ev],
      props: {
        ...(s.label ? { title: s.label } : {}),
        media: s.asset,
        frame: 'browser',
        url: s.url,
        ...(s.highlights.length ? { highlights: s.highlights.slice(0, 4).map((h, k) => ({ at: r2(0.8 + k * 1.2), box: h.box, kind: 'box' })) } : {}),
      },
    });
  }
  const rec = cap.recording;
  if (rec) {
    assets.push({ id: rec.asset, path: rec.path, provenance: 'captured', simulated: false, width: rec.width, height: rec.height, duration: rec.duration, note: `aav capture ${cap.name}: recording of ${cap.app.url} on ${when}` });
    const ev = `ev-${rec.asset}`;
    const done = cap.steps.filter((s) => s.ok && s.label).map((s) => s.label);
    evidence.push({ id: ev, type: 'observed', claim: `Flow run in the running app${done.length ? `: ${done.slice(0, 4).join('; ')}` : ''}`, ref: { material: rec.asset, label: `recording of ${cap.app.url}` } });
    const firstAction = cap.steps.find((s) => s.action !== 'goto' && s.action !== 'mark' && s.ok);
    const start = r2(Math.max(0, (firstAction?.t ?? 0) - 1));
    const duration = r2(Math.min(30, Math.max(2, rec.duration - start)));
    const inScene = (s) => s.ok && s.box && s.t - start >= 0 && s.t - start < duration - 0.3;
    const highlights = cap.steps
      .filter((s) => inScene(s) && s.label && ['click', 'fill', 'type', 'select', 'check'].includes(s.action))
      .slice(0, 4)
      .map((s) => ({ at: r2(s.t - start), box: s.box, kind: s.action === 'click' || s.action === 'check' ? 'click' : 'box', label: s.label }));
    const zoom = cap.steps
      .filter((s) => inScene(s) && s.action === 'waitFor' && s.label)
      .slice(0, 1)
      .map((s) => ({ at: r2(s.t - start + 0.2), until: r2(Math.min(duration - 0.2, s.t - start + 2.8)), box: s.box }));
    scenes.push({
      id: `ui-${cap.name}-flow`,
      type: 'UIDemoScene',
      duration,
      evidenceIds: [ev],
      props: { media: rec.asset, mediaStart: start, frame: 'browser', url: cap.app.url, ...(highlights.length ? { highlights } : {}), ...(zoom.length ? { zoom } : {}) },
    });
  }
  return { assets, evidence, scenes };
}

/** Merges the suggested assets and evidence into the run spec (replaces those with the same id). */
export function mergeIntoSpec(specFile, suggested) {
  const spec = readJson(specFile);
  if (!spec) throw new AavError(`Could not find the spec at ${specFile}.`);
  const merge = (list = [], add) => {
    const ids = new Set(add.map((x) => x.id));
    return [...list.filter((x) => !ids.has(x.id)), ...add];
  };
  spec.assets = merge(spec.assets, suggested.assets);
  spec.evidence = merge(spec.evidence, suggested.evidence);
  writeJson(specFile, spec);
  return { assets: suggested.assets.length, evidence: suggested.evidence.length };
}

/** Records the capture as a run material. */
export function addMaterial(runDir, cap) {
  const file = path.join(runDir, 'materials.json');
  const list = readJson(file) ?? [];
  const id = `capture-${cap.name}`;
  const next = list.filter((m) => m.id !== id);
  next.push({ id, kind: 'capture', path: cap.file, note: `real capture of ${cap.app.url}: ${cap.screenshots.length} screenshots${cap.recording ? `, ${cap.recording.duration}s recording` : ''}` });
  writeJson(file, next);
}
