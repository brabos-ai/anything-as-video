import fs from 'node:fs';
import path from 'node:path';
import { AavError, copyFile, escapeHtml as esc, writeText } from './util.mjs';
import { frameLayout, resolveFormat } from './format.mjs';
import { loadTheme } from './theme.mjs';
import { handFontFile, loadRough, loadShiki } from './engine.mjs';
import { themeFontFiles } from './fonts.mjs';
import { animatesTransform, effectiveBackground, isAgentBackground, renderBackground } from './background.mjs';
import { SHARP_ZOOM_SCRIPT } from './bg-zoom.mjs';
import { PORTAL_FADE, SKETCH_SCENES, boardRoot, layoutFor, sketchFlow } from './sketch.mjs';
import { nodeFill } from '../scenes/sketch-board.mjs';
import { captionCues, quantizeSpec, sceneFrames, wordCaptionCues } from './timing.mjs';
import { captionStyle } from '../captions/index.mjs';
import { SCENES } from '../scenes/index.mjs';
import { clipSpan, clock } from '../scenes/media-clip.mjs';
import { extractFrame, probeMedia } from './media.mjs';

// On-screen labels per video language. The 'pt-BR' entry is rendered into pt-BR videos, so it stays Portuguese.
const STRINGS = {
  'pt-BR': { simulated: 'simulação', captured: 'captura real', original: 'trecho original', source: 'fonte', before: 'Antes', after: 'Depois', to: 'a', audio: 'áudio', accessed: 'acesso em' },
  'en-US': { simulated: 'simulation', captured: 'real capture', original: 'original clip', source: 'source', before: 'Before', after: 'After', to: 'to', audio: 'audio', accessed: 'accessed' },
};

const EXT_LANG = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'tsx', jsx: 'jsx', py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', cs: 'csharp', php: 'php', sh: 'bash', sql: 'sql', json: 'json', yml: 'yaml', yaml: 'yaml', md: 'markdown', css: 'css', html: 'html', c: 'c', h: 'c', cpp: 'cpp', swift: 'swift' };

export function evidenceLabel(ev) {
  if (!ev) return null;
  const t = ev.ref.time ? ev.ref.time.split('-').map(Number) : null;
  const at = t ? ` ${clock(t[0])}-${clock(t[1])}` : '';
  if (ev.ref.label) return `${ev.ref.label}${at}`;
  if (at && ev.ref.material) return `${ev.ref.material}${at}`;
  if (ev.ref.path) return `${ev.ref.path}${ev.ref.lines ? `:${ev.ref.lines}` : ''}`;
  if (ev.ref.url) {
    try {
      return new URL(ev.ref.url).host;
    } catch {
      return ev.ref.url;
    }
  }
  return ev.ref.material ?? ev.id;
}

function srtTime(t) {
  const ms = Math.round(t * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

async function codeTokens(engine, scene, theme) {
  const p = scene.props;
  const code = p.lines.map((l) => l.text).join('\n');
  const ext = (p.file.split('.').pop() ?? '').toLowerCase();
  const lang = (p.language ?? EXT_LANG[ext] ?? 'text').toLowerCase();
  try {
    const shiki = await loadShiki(engine);
    const r = await shiki.codeToTokens(code, { lang, theme: theme.codeTheme ?? 'github-dark' });
    return r.tokens;
  } catch {
    return null;
  }
}

function baseCss(theme, W, H, unit, layout, vertical) {
  const u = (n) => `${(n * unit).toFixed(1)}px`;
  const c = theme.colors;
  const vars = Object.entries(c).map(([k, v]) => `--${k}:${v}`).join(';');
  return `:root{${vars}}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:var(--bg);color:var(--ink);font-family:'${theme.fonts.display}',sans-serif;-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
#root{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:radial-gradient(ellipse at 20% 0%, var(--surface2) 0%, var(--bg) 55%)}
.aav-scene{position:absolute;inset:0;overflow:hidden}
/* HyperFrames times a CSS animation on an SVG element from wherever it was when the page was read, so a running one
   came out ahead by the page load time, different on every render. Born paused, it starts at 0. */
svg,svg *{animation-play-state:paused !important}
.aav-in{position:absolute;inset:0;padding:${layout.padTop.toFixed(1)}px ${layout.padRight.toFixed(1)}px ${layout.captionBand.toFixed(1)}px ${layout.padLeft.toFixed(1)}px;display:flex;flex-direction:column}
.aav-h{margin:0 0 ${u(36)};font-size:${u(vertical ? 58 : 60)};font-weight:800;letter-spacing:-0.02em;line-height:1.1}
.aav-kicker{font-size:${u(28)};font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:var(--accent);margin-bottom:${u(22)}}
.aav-title{margin:0;font-size:${u(vertical ? 92 : 96)};line-height:1.04;font-weight:800;letter-spacing:-0.03em;max-width:${u(1500)}}
.aav-title-bar{width:${u(160)};height:${u(10)};border-radius:${u(6)};background:linear-gradient(90deg,var(--accent),var(--accent2));margin:${u(36)} 0 ${u(30)};transform-origin:left center}
.aav-subtitle{font-size:${u(40)};color:var(--muted);max-width:${u(1300)};line-height:1.3}
.aav-list{list-style:none;padding:0;display:flex;flex-direction:column;gap:${u(30)}}
.aav-list li{display:flex;align-items:center;gap:${u(28)};font-size:${u(vertical ? 46 : 48)};line-height:1.25;font-weight:600}
.aav-dot{flex:none;width:${u(18)};height:${u(18)};border-radius:50%;background:var(--accent);box-shadow:0 0 0 ${u(8)} rgba(125,211,252,0.15)}
.aav-check{flex:none;display:inline-flex;align-items:center;justify-content:center;width:${u(56)};height:${u(56)};border-radius:50%;background:var(--good);color:var(--bg);font-weight:800;font-size:${u(34)}}
.aav-footer{margin-top:${u(24)};font-size:${u(30)};color:var(--muted)}
.aav-chip{font-family:'${theme.fonts.mono}',monospace;font-size:0.8em;padding:0.15em 0.6em;border-radius:999px;background:var(--surface2);color:var(--muted);margin-left:auto}
.aav-code{background:var(--surface);border-radius:${u(22)};overflow:hidden;box-shadow:0 ${u(24)} ${u(60)} rgba(0,0,0,0.35);font-family:'${theme.fonts.mono}',monospace}
.aav-code-head{display:flex;align-items:center;gap:${u(18)};padding:${u(16)} ${u(24)};background:var(--surface2);font-size:${u(24)};color:var(--muted)}
.aav-dots{display:flex;gap:${u(9)}}.aav-dots i{width:${u(13)};height:${u(13)};border-radius:50%;background:var(--muted);opacity:0.45}
.aav-code-body{padding:${u(14)} 0}
.aav-line{position:relative;white-space:pre;line-height:1.55}
.aav-line.aav-add{background:var(--addBg)}.aav-line.aav-del{background:var(--delBg)}
.aav-hl{position:absolute;inset:0;background:var(--highlight);box-shadow:inset ${u(6)} 0 0 var(--accent)}
.aav-line-in{position:relative;display:flex;padding-right:${u(24)}}
.aav-num{flex:none;width:4.2ch;text-align:right;color:var(--muted);opacity:0.6;padding-right:1ch}
.aav-mark{flex:none;width:2ch;text-align:center;font-weight:700}
.aav-add .aav-mark{color:var(--good)}.aav-del .aav-mark{color:var(--bad)}
.aav-line code{flex:1;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}
.aav-del code{text-decoration:line-through;text-decoration-color:rgba(248,113,113,0.55)}
.aav-note{position:absolute;left:0;right:0;top:0;display:flex;gap:${u(20)};align-items:flex-start;font-size:${u(vertical ? 36 : 34)};line-height:1.35;font-weight:600;background:var(--surface);border-left:${u(6)} solid var(--accent);padding:${u(24)} ${u(28)};border-radius:${u(14)}}
.aav-note-k{flex:none;display:inline-flex;align-items:center;justify-content:center;width:${u(46)};height:${u(46)};border-radius:50%;background:var(--accent);color:var(--bg);font-size:${u(26)};font-weight:800}
.aav-edges{position:absolute;left:0;top:0;overflow:visible}
.aav-edge{fill:none;stroke:var(--muted);stroke-width:${u(4)}}
.aav-edge-label{fill:var(--muted);font-size:${u(24)};font-family:'${theme.fonts.mono}',monospace}
.aav-node{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:${u(10)};padding:${u(18)};border:${u(4)} solid;border-radius:${u(24)};background:var(--surface)}
.aav-node-label{max-width:100%;font-size:${u(38)};font-weight:700;line-height:1.15;overflow-wrap:normal}
.aav-node-sub{max-width:100%;font-size:${u(24)};line-height:1.3;color:var(--muted);font-family:'${theme.fonts.mono}',monospace;overflow-wrap:normal}
.aav-nb{white-space:nowrap}
.aav-ba{flex:1;display:flex;flex-direction:column;border-radius:${u(24)};padding:${u(34)} ${u(38)};background:var(--surface);border-top:${u(8)} solid}
.aav-ba-before{border-color:var(--bad)}.aav-ba-after{border-color:var(--good)}
.aav-ba-label{font-size:${u(30)};font-weight:800;letter-spacing:0.08em;text-transform:uppercase;margin-bottom:${u(22)}}
.aav-ba-before .aav-ba-label{color:var(--bad)}.aav-ba-after .aav-ba-label{color:var(--good)}
.aav-ba ul{margin:0;padding-left:1.1em;display:flex;flex-direction:column;gap:${u(18)}}
.aav-ba li{font-size:${u(38)};line-height:1.3;font-weight:600}
.aav-ba-arrow{align-self:center;font-size:${u(64)};color:var(--muted)}
.aav-badge{position:absolute;top:${layout.chipTop.toFixed(1)}px;left:${layout.padLeft.toFixed(1)}px;padding:${u(8)} ${u(20)};border-radius:${u(10)};background:var(--badge);color:var(--badgeInk);font-size:${u(24)};font-weight:800;letter-spacing:0.12em;text-transform:uppercase;z-index:5}
.aav-badge.aav-real{background:var(--good);color:var(--bg)}
.aav-ev{position:absolute;top:${layout.chipTop.toFixed(1)}px;right:${layout.padRight.toFixed(1)}px;max-width:${(W * 0.55).toFixed(0)}px;padding:${u(8)} ${u(18)};border-radius:${u(10)};background:var(--surface);color:var(--muted);font-family:'${theme.fonts.mono}',monospace;font-size:${u(22)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;z-index:5}
.aav-cap{position:absolute;left:${layout.captionLeft.toFixed(1)}px;right:${layout.captionRight.toFixed(1)}px;bottom:${layout.captionBottom.toFixed(1)}px;display:flex;justify-content:center;z-index:10}
.aav-cap>span{background:var(--captionBg);color:var(--ink);font-size:${u(vertical ? 42 : 36)};font-weight:600;line-height:1.35;text-align:center;padding:${u(12)} ${u(26)};border-radius:${u(14)};max-width:100%}
.aav-progress{position:absolute;left:0;bottom:0;height:${u(6)};background:linear-gradient(90deg,var(--accent),var(--accent2));z-index:11}
@keyframes aav-rise{from{opacity:0;transform:translateY(${u(28)})}to{opacity:1;transform:none}}
@keyframes aav-fade{from{opacity:0}to{opacity:1}}
@keyframes aav-pop{from{opacity:0;transform:scale(0.94)}to{opacity:1;transform:none}}
@keyframes aav-slide-in{from{opacity:0;transform:translateX(${u(-36)})}to{opacity:1;transform:none}}
@keyframes aav-grow-x{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes aav-tr-fade{from{opacity:0}to{opacity:1}}
@keyframes aav-tr-push-left{from{transform:translateX(${(W * 0.08).toFixed(0)}px);opacity:0}to{transform:none;opacity:1}}
@keyframes aav-tr-push-right{from{transform:translateX(-${(W * 0.08).toFixed(0)}px);opacity:0}to{transform:none;opacity:1}}
@keyframes aav-tr-zoom-in{from{transform:scale(1.06);opacity:0}to{transform:none;opacity:1}}
@keyframes aav-tr-zoom-out{from{transform:scale(0.94);opacity:0}to{transform:none;opacity:1}}
.aav-portal{position:absolute;inset:0;z-index:8;opacity:0;pointer-events:none}
@keyframes aav-portal-in{from{opacity:0}to{opacity:1}}
@keyframes aav-portal-out{from{opacity:1}to{opacity:0}}
.aav-bg{position:absolute;inset:0;overflow:hidden}
.aav-bg img,.aav-bg video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.aav-bg-dim{position:absolute;inset:0;background:var(--bg)}`;
}

// Seconds as written in the composition, never a hair above the frame boundary (HyperFrames takes ceil(duration * fps)).
const secs = (x) => Math.floor(x * 1e6 + 1e-3) / 1e6;

/**
 * Builds composition/index.html (HyperFrames) from the validated spec.
 * Everything comes from local files: fonts, assets and code highlighting.
 *
 * With `only` (a scene index) it builds that scene alone, into `compDir`, for its own video segment:
 * nothing in it depends on where the scene sits (class s0, time 0, no progress bar, only the files it
 * uses), while what the neighbors change in it (the color of a dive, carried board nodes) stays.
 */
export async function compose({ spec: given, runDir, kit, engine, format = null, outDir = null, only = null, compDir: into = null }) {
  const spec = quantizeSpec(given);
  const isolated = only !== null;
  const frame = frameLayout(format ?? resolveFormat(spec.format, kit));
  const { W, H, unit, vertical, layout, area } = frame;
  const fps = spec.format.fps ?? 30;
  const theme = loadTheme(kit, spec.theme ?? 'default');
  const out = outDir ?? runDir;
  const strings = STRINGS[spec.meta.language] ?? STRINGS['en-US'];
  const compDir = into ?? path.join(out, 'composition');
  fs.rmSync(compDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(compDir, 'assets'), { recursive: true });

  // Local fonts: only the families the theme uses
  const faces = [];
  for (const f of themeFontFiles({ kit, engine, theme })) {
    const name = path.basename(f.file);
    copyFile(f.file, path.join(compDir, 'assets', 'fonts', name));
    const range = f.subset === 'latin'
      ? 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
      : 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
    faces.push(`@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:block;src:url('assets/fonts/${name}') format('woff2');unicode-range:${range}}`);
  }

  // Whiteboard scenes: hand-drawn font and roughjs, only when the video has one
  const sketchy = (isolated ? [spec.scenes[only]] : spec.scenes).some((s) => SKETCH_SCENES.has(s.type));
  let rough = null;
  if (sketchy) {
    rough = await loadRough(engine);
    const hand = handFontFile(engine);
    if (hand) {
      copyFile(hand, path.join(compDir, 'assets', 'fonts', path.basename(hand)));
      faces.push(`@font-face{font-family:'Virgil';font-style:normal;font-weight:400;font-display:block;src:url('assets/fonts/${path.basename(hand)}') format('woff2')}`);
    }
  }

  // Assets in use
  const assetSrc = new Map();
  for (const a of spec.assets ?? []) {
    const ext = path.extname(a.path).toLowerCase();
    const dest = `assets/${a.id}${ext}`;
    if (!isolated) copyFile(path.join(runDir, a.path), path.join(compDir, dest));
    assetSrc.set(a.id, dest);
  }
  const assets = new Map((spec.assets ?? []).map((a) => [a.id, a]));
  const mediaCache = new Map();
  const media = (id) => {
    if (mediaCache.has(id)) return mediaCache.get(id);
    const a = assets.get(id);
    if (!a) return null;
    const probed = probeMedia(path.join(runDir, a.path));
    const info = { ...probed, width: a.width ?? probed.width, height: a.height ?? probed.height, duration: a.duration ?? probed.duration, file: path.join(runDir, a.path) };
    mediaCache.set(id, info);
    return info;
  };
  const evidence = new Map((spec.evidence ?? []).map((e) => [e.id, e]));

  // Color of a board node, for the dives from a board into a detail and back (see sketchFlow).
  const portalColor = (rootId, nodeId) => {
    const root = spec.scenes.find((s) => s.id === rootId);
    if (!root) return null;
    try {
      const node = layoutFor(root, spec, { kit, runDir }).nodes.find((n) => n.id === nodeId);
      return node ? nodeFill(node, root.props.board ?? 'light') : null;
    } catch {
      return null;
    }
  };

  const clips = [];
  const css = [];
  const srt = [];
  let frames = 0;
  let cueN = 0;
  let zoomScript = '';
  const cap = captionStyle(spec);
  if (cap.style.css(cap.opts)) css.push(cap.style.css(cap.opts));
  for (const [i, scene] of spec.scenes.entries()) {
    if (isolated && i !== only) continue;
    const t = frames / fps;
    const impl = SCENES[scene.type];
    if (!impl) throw new AavError(`scene type without a renderer: ${scene.type}`);
    const cls = `s${isolated ? 0 : i}`;
    const flow = sketchFlow(spec, i, { kit, runDir, frame });
    const ctx = {
      cls,
      W,
      H,
      unit,
      u: (n) => `${(n * unit).toFixed(1)}px`,
      vertical,
      frame,
      area,
      theme,
      strings,
      language: spec.meta.language,
      evidence: (id) => evidence.get(id) ?? null,
      assetSrc: (id) => assetSrc.get(id),
      code: scene.type === 'CodeDiffScene' ? await codeTokens(engine, scene, theme) : null,
      start: secs(t),
      media,
      poster: null,
      kit,
      rough,
      handFont: "'Virgil', 'Segoe Print', 'Comic Sans MS', cursive",
      sketchLayout: SKETCH_SCENES.has(scene.type) ? layoutFor(scene, spec, { kit, runDir }) : null,
      sketchFlow: flow,
      boardTheme: SKETCH_SCENES.has(scene.type) ? boardRoot(scene, spec).props.board : undefined,
    };
    if (scene.type === 'UIDemoScene' && media(scene.props.media)?.kind === 'video') {
      // Fallback frame under the video, in case the scene lasts longer than the recording (long narration).
      const m = media(scene.props.media);
      const end = (scene.props.mediaStart ?? 0) + scene.duration;
      const at = Math.max(0, Math.min(end, m.duration ?? end) - 0.1);
      const rel = `assets/${cls}-poster.jpg`;
      if (extractFrame(m.file, at, path.join(compDir, rel))) ctx.poster = rel;
    }
    if (scene.type === 'MediaClipScene' && media(scene.props.media)?.kind === 'video') {
      // The clip may end before the scene: the clip's last frame stays frozen under the video.
      const m = media(scene.props.media);
      const span = clipSpan(scene, m.duration);
      const rel = `assets/${cls}-poster.jpg`;
      if (extractFrame(m.file, Math.max(0, span.end - 0.08), path.join(compDir, rel))) ctx.poster = rel;
    }
    if (scene.type === 'MediaScene' && media(scene.props.media)?.kind === 'video') {
      // The frame the video stops on (pauseAt), or its last frame if the scene outlasts it.
      const m = media(scene.props.media);
      const from = scene.props.mediaStart ?? 0;
      const stop = scene.props.pauseAt !== undefined ? from + scene.props.pauseAt : Math.min(from + scene.duration, m.duration ?? from + scene.duration) - 0.08;
      const at = Math.max(0, Math.min(stop, (m.duration ?? stop + 1) - 0.08));
      const rel = `assets/${cls}-poster.jpg`;
      if (extractFrame(m.file, at, path.join(compDir, rel))) ctx.poster = rel;
    }
    const out = impl.render(scene, ctx);
    if (out.css) css.push(out.css);
    const tr = scene.transitionIn ?? 'cut';
    const trStyle = tr !== 'cut' ? `animation:aav-tr-${tr} ${tr === 'fade' ? 0.7 : 0.5}s cubic-bezier(.2,.7,.2,1) 0s both` : '';
    const sceneAsset = assets.get(scene.type === 'DiagramScene' ? scene.props.asset : ['UIDemoScene', 'MediaClipScene', 'MediaScene'].includes(scene.type) ? scene.props.media : null);
    const simulated = scene.simulated || Boolean(sceneAsset?.simulated);
    const captured = !simulated && ['UIDemoScene', 'MediaClipScene'].includes(scene.type) && sceneAsset?.provenance === 'captured';
    const original = !simulated && !captured && scene.type === 'MediaClipScene' && ['user', 'downloaded'].includes(sceneAsset?.provenance);
    const evs = (scene.evidenceIds ?? []).map((id) => evidence.get(id)).filter(Boolean);
    const evChip = evs.length
      ? `<div class="aav-ev" style="animation:aav-fade .5s ease-out .6s both">${esc(strings.source)}: ${esc(evidenceLabel(evs[0]))}${evs.length > 1 ? ` +${evs.length - 1}` : ''}</div>`
      : '';
    const badge = simulated
      ? `<div class="aav-badge">${esc(strings.simulated)}</div>`
      : captured
        ? `<div class="aav-badge aav-real">${esc(strings.captured)}</div>`
        : original
          ? `<div class="aav-badge aav-real">${esc(strings.original)}</div>`
          : '';
    const start = secs(t);
    // Background: the user's photo or video behind any scene, dimmed so the text stays readable.
    let bg = '';
    const effective = effectiveBackground(spec, scene);
    if (scene.background?.media && assetSrc.has(scene.background.media)) {
      const b = scene.background;
      const m = media(b.media) ?? {};
      const dim = b.dim ?? 0.72;
      let layer;
      if (m.kind === 'video') {
        const from = b.mediaStart ?? 0;
        const play = Math.round(Math.max(0.1, Math.min(scene.duration, (m.duration ?? from + scene.duration) - from)) * 1000) / 1000;
        const rel = `assets/${cls}-bg.jpg`;
        const still = extractFrame(m.file, Math.max(0, from + play - 0.08), path.join(compDir, rel)) ? `<img src="${esc(rel)}" alt=""/>` : '';
        layer = `${still}<video id="${cls}-bg" class="clip" src="${esc(assetSrc.get(b.media))}" muted playsinline data-start="${start}" data-duration="${play}" data-media-start="${from}" data-track-index="5"></video>`;
      } else {
        layer = `<img src="${esc(assetSrc.get(b.media))}" alt="" style="animation:${cls}-bgkb ${scene.duration}s linear 0s both"/>`;
        css.push(`@keyframes ${cls}-bgkb{from{transform:scale(1.02)}to{transform:scale(1.09)}}`);
      }
      bg = `<div class="aav-bg"${trStyle ? ` style="${trStyle}"` : ''}>${layer}<div class="aav-bg-dim" style="opacity:${dim}"></div></div>\n`;
    }
    // The agent's own background (css/svg), the scene's or else the video's, above any photo or video
    if (isAgentBackground(effective)) {
      const layer = renderBackground(effective, { cls, colors: theme.colors, style: trStyle });
      css.push(layer.css);
      bg += `${layer.html}\n`;
      if (animatesTransform(effective)) zoomScript = `\n${SHARP_ZOOM_SCRIPT}`;
    }
    // Dive into a board node and back: the node's color covers the cut between the board and its detail.
    const portals = [];
    const cover = (color, end) => color && portals.push(end
      ? `<div class="aav-portal" style="background:${color};animation:aav-portal-in ${PORTAL_FADE}s ease-in ${Math.max(0, scene.duration - PORTAL_FADE).toFixed(2)}s both"></div>`
      : `<div class="aav-portal" style="background:${color};animation:aav-portal-out ${PORTAL_FADE + 0.1}s ease-out 0.1s both"></div>`);
    if (flow.exit) cover(portalColor(boardRoot(scene, spec).id, flow.exit), true);
    if (flow.enter) cover(portalColor(boardRoot(scene, spec).id, flow.enter), false);
    if (flow.detailIn) cover(portalColor(flow.detailIn.board, flow.detailIn.node), false);
    if (flow.detailOut) cover(portalColor(flow.detailOut.board, flow.detailOut.node), true);
    clips.push(`<div id="scene-${isolated ? cls : esc(scene.id)}" class="clip aav-scene ${cls}" data-start="${start}" data-duration="${secs(scene.duration)}" data-track-index="1">
${bg}<div class="aav-in" style="${trStyle}">
${out.html}
</div>
${badge}${evChip}${portals.join('')}
</div>`);
    for (const cue of cap.style.words ? wordCaptionCues(scene, cap.opts) : captionCues(scene)) {
      cueN++;
      const s = secs(t + cue.start);
      const d = Math.round((cue.end - cue.start) * 1000) / 1000;
      clips.push(`<div id="cap-${cueN}" class="clip aav-cap aav-cap-${cap.style.id}" data-start="${s}" data-duration="${d}" data-track-index="2">${cap.style.html(cue, cap.opts)}</div>`);
      srt.push(`${cueN}\n${srtTime(t + cue.start)} --> ${srtTime(t + cue.end)}\n${cue.text}\n`);
    }
    frames += sceneFrames(scene.duration, fps);
  }
  const total = secs(frames / fps);
  // the progress bar depends on the whole video: segments leave it out and the join draws it
  if (!isolated) {
    clips.push(`<div id="progress" class="clip aav-progress" data-start="0" data-duration="${total}" data-track-index="3" style="animation:aav-progress ${total}s linear 0s both"></div>`);
    css.push('@keyframes aav-progress{from{width:0}to{width:100%}}');
  }

  const csp = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:";
  const html = `<!doctype html>
<html lang="${esc(spec.meta.language)}">
<head>
<meta charset="UTF-8"/>
<meta http-equiv="Content-Security-Policy" content="${csp}"/>
<title>${isolated ? 'scene' : esc(spec.meta.title)}</title>
<style>
${faces.join('\n')}
${baseCss(theme, W, H, unit, layout, vertical)}
${css.join('\n')}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}" data-fps="${fps}">
${clips.join('\n')}
</div>${zoomScript}
</body>
</html>
`;
  writeText(path.join(compDir, 'index.html'), html);
  if (isolated) {
    for (const a of spec.assets ?? []) {
      const dest = assetSrc.get(a.id);
      if (html.includes(dest)) copyFile(path.join(runDir, a.path), path.join(compDir, dest));
    }
    return { compDir, width: W, height: H, fps };
  }
  writeText(path.join(out, 'captions.srt'), srt.join('\n'));
  return { compDir, index: path.join(compDir, 'index.html'), captionsFile: path.join(out, 'captions.srt'), format: frame.format, width: W, height: H, fps, duration: Math.round(total * 1000) / 1000, scenes: spec.scenes.length, captions: cueN };
}
