import { anim, esc, sceneTitle, timedKeyframes } from './common.mjs';
import { stepTimes } from '../lib/sketch.mjs';
import { frameFor } from './media-clip.mjs';

/**
 * MediaScene: the user's own material (a photo, a logo, a print, a short video) used to explain,
 * not quoted. It has no "original clip" badge and no quoted time. The camera can move over it:
 * each step zooms into a box of the media (pixels of the original file) and shows a short label,
 * a step without a box goes back to the whole picture. A video can play and then stop on a frame
 * (pauseAt) so the narration explains what is on screen.
 */

const r2 = (x) => Math.round(x * 100) / 100;

/** Where the media sits inside the view: contain keeps it whole, cover fills the view and crops. */
export function mediaRect(viewW, viewH, mw, mh, fit = 'contain') {
  const k = fit === 'cover' ? Math.max(viewW / mw, viewH / mh) : Math.min(viewW / mw, viewH / mh);
  const w = mw * k;
  const h = mh * k;
  return { x: (viewW - w) / 2, y: (viewH - h) / 2, w, h, k };
}

/**
 * Zoom (transform origin 0 0) that centers a box of the media in the view without showing past its edges.
 * A scale too big for the box is lowered so the whole box stays in view (never below 1).
 */
export function boxZoom(box, rect, viewW, viewH, scale) {
  const bx = rect.x + box.x * rect.k;
  const by = rect.y + box.y * rect.k;
  const bw = Math.max(1, box.w * rect.k);
  const bh = Math.max(1, box.h * rect.k);
  const fill = Math.max(bw / viewW, bh / viewH);
  const s = Math.max(1, Math.min(scale ?? Math.max(1.2, Math.min(2.6, 0.62 / fill)), 0.92 / fill));
  // keep the zoomed media covering the view where it covered it before
  const minX = Math.min(0, viewW - (rect.x + rect.w) * s);
  const maxX = Math.max(0, -rect.x * s);
  const minY = Math.min(0, viewH - (rect.y + rect.h) * s);
  const maxY = Math.max(0, -rect.y * s);
  const clamp = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
  const tx = clamp(viewW / 2 - (bx + bw / 2) * s, minX, maxX);
  const ty = clamp(viewH / 2 - (by + bh / 2) * s, minY, maxY);
  return { s: r2(s), tx: r2(tx), ty: r2(ty), transform: `translate(${r2(tx)}px,${r2(ty)}px) scale(${r2(s)})` };
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const D = scene.duration;
  const m = ctx.media(p.media) ?? {};
  const kind = m.kind ?? 'image';
  const mw = m.width ?? 1920;
  const mh = m.height ?? 1080;
  const src = ctx.assetSrc(p.media);
  const fit = p.fit ?? 'contain';
  const frame = p.frame === 'none' || p.frame === undefined ? 'none' : frameFor(p, m);
  const steps = p.steps ?? [];
  const times = stepTimes(scene);
  const css = [];

  // View: the usable area under the title; with "contain" the view takes the media's shape.
  const titleH = p.title ? 102 * ctx.unit : 0;
  const capH = p.caption ? 64 * ctx.unit : 0;
  const labelH = steps.some((s) => s.label) ? (ctx.vertical ? 150 : 96) * ctx.unit : 0;
  const pad = frame === 'phone' ? 16 * ctx.unit : 0;
  const bar = frame === 'window' ? 40 * ctx.unit : 0;
  const availW = ctx.area.w - 2 * pad;
  const availH = Math.max(60, ctx.area.h - titleH - capH - labelH - 2 * pad - bar);
  let viewW = availW;
  let viewH = availH;
  if (fit === 'contain') {
    const k = Math.min(availW / mw, availH / mh);
    viewW = mw * k;
    viewH = mh * k;
  }
  const rect = mediaRect(viewW, viewH, mw, mh, fit);
  const radius = frame === 'phone' ? 40 : frame === 'window' ? 18 : 16;

  css.push(`.${c} .aav-ms{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${ctx.u(22)}}
.${c} .aav-ms-frame{position:relative;flex:none;width:${r2(viewW + 2 * pad)}px;height:${r2(viewH + 2 * pad + bar)}px;padding:${r2(pad)}px;display:flex;flex-direction:column;border-radius:${ctx.u(radius + (frame === 'phone' ? 12 : 0))};${frame === 'none' ? '' : `background:${frame === 'phone' ? '#05070d' : 'var(--surface)'};`}box-shadow:0 ${ctx.u(24)} ${ctx.u(70)} rgba(0,0,0,0.45)}
.${c} .aav-ms-bar{flex:none;height:${r2(bar)}px;display:flex;align-items:center;padding:0 ${ctx.u(18)};background:var(--surface2);border-radius:${ctx.u(radius)} ${ctx.u(radius)} 0 0}
.${c} .aav-ms-view{position:relative;flex:none;width:${r2(viewW)}px;height:${r2(viewH)}px;border-radius:${frame === 'window' ? `0 0 ${ctx.u(radius)} ${ctx.u(radius)}` : ctx.u(radius)};overflow:hidden;background:#000}
.${c} .aav-ms-cam{position:absolute;inset:0;transform-origin:0 0}
.${c} .aav-ms-media{position:absolute;left:${r2(rect.x)}px;top:${r2(rect.y)}px;width:${r2(rect.w)}px;height:${r2(rect.h)}px}
.${c} .aav-ms-media img,.${c} .aav-ms-media video{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;display:block}
.${c} .aav-ms-mark{position:absolute;border:${ctx.u(5)} solid var(--accent);border-radius:${ctx.u(12)};box-shadow:0 0 0 ${ctx.u(4000)} rgba(0,0,0,0.28),0 0 ${ctx.u(24)} rgba(125,211,252,0.7)}
.${c} .aav-ms-labels{position:relative;flex:none;width:${r2(Math.min(ctx.area.w, Math.max(viewW, ctx.area.w * 0.6)))}px;height:${r2(labelH)}px}
.${c} .aav-ms-label{position:absolute;left:0;right:0;top:50%;margin:0 auto;width:fit-content;max-width:100%;transform:translateY(-50%);padding:${ctx.u(14)} ${ctx.u(30)};border-radius:${ctx.u(16)};background:var(--surface);border-left:${ctx.u(8)} solid var(--accent);font-size:${ctx.u(ctx.vertical ? 42 : 40)};font-weight:700;line-height:1.2;text-align:center;opacity:0}
.${c} .aav-ms-pause{position:absolute;right:${ctx.u(18)};top:${ctx.u(18)};display:flex;gap:${ctx.u(8)};padding:${ctx.u(12)};border-radius:${ctx.u(12)};background:rgba(0,0,0,0.55);opacity:0}
.${c} .aav-ms-pause i{display:block;width:${ctx.u(10)};height:${ctx.u(32)};border-radius:${ctx.u(3)};background:#fff}
@keyframes ${c}-kb{from{transform:scale(1)}to{transform:scale(1.07)}}`);

  // Camera over the media: one framing per step, eased.
  const zoomed = steps.some((st) => st.box);
  let camStyle = '';
  if (zoomed) {
    const states = [{ at: 0, props: { transform: 'translate(0px,0px) scale(1)' } }];
    steps.forEach((st, k) => {
      const tf = st.box ? boxZoom(st.box, rect, viewW, viewH, st.scale).transform : 'translate(0px,0px) scale(1)';
      states.push({ at: times[k], props: { transform: tf } });
    });
    css.push(timedKeyframes(`${c}-cam`, D, states, 0.8));
    camStyle = `animation:${c}-cam ${D}s cubic-bezier(.65,0,.35,1) 0s both`;
  }

  // Marks around the box a step talks about, and the label under the media.
  const marks = [];
  const labels = [];
  steps.forEach((st, k) => {
    const from = times[k] + (st.box ? 0.7 : 0.2);
    const to = Math.min(D, times[k + 1] ?? D);
    if (st.box && (st.mark ?? 'box') === 'box' && to - from > 0.3) {
      const name = `${c}-mk${k}`;
      css.push(timedKeyframes(name, D, [{ at: 0, props: { opacity: 0 } }, { at: from, props: { opacity: 1 } }, ...(to < D ? [{ at: to - 0.25, props: { opacity: 0 } }] : [])], 0.25));
      const b = st.box;
      const pad2 = 8;
      marks.push(`<div class="aav-ms-mark" style="left:${r2(rect.x + (b.x - pad2) * rect.k)}px;top:${r2(rect.y + (b.y - pad2) * rect.k)}px;width:${r2((b.w + 2 * pad2) * rect.k)}px;height:${r2((b.h + 2 * pad2) * rect.k)}px;opacity:0;animation:${name} ${D}s linear 0s both"></div>`);
    }
    if (st.label) {
      const name = `${c}-lb${k}`;
      css.push(timedKeyframes(name, D, [{ at: 0, props: { opacity: 0 } }, { at: times[k] + 0.3, props: { opacity: 1 } }, ...(to < D ? [{ at: to - 0.2, props: { opacity: 0 } }] : [])], 0.3));
      labels.push(`<div class="aav-ms-label" style="animation:${name} ${D}s linear 0s both">${esc(st.label)}</div>`);
    }
  });

  let media;
  let pause = '';
  if (kind === 'video') {
    const ms = r2(p.mediaStart ?? 0);
    const playFor = r2(Math.min(D, p.pauseAt ?? D));
    const poster = ctx.poster ? `<img src="${esc(ctx.poster)}" alt=""/>` : '';
    media = `${poster}<video id="${c}-video" class="clip" src="${esc(src)}" muted playsinline data-start="${ctx.start}" data-duration="${playFor}" data-media-start="${ms}" data-track-index="4"></video>`;
    if (p.pauseAt !== undefined && p.pauseAt < D) pause = `<div class="aav-ms-pause" style="${anim('aav-fade', p.pauseAt, 0.3)}"><i></i><i></i></div>`;
  } else {
    // a still with nothing to point at drifts slowly, so the frame never looks frozen
    const drift = !zoomed && (p.motion ?? 'drift') === 'drift' ? ` style="animation:${c}-kb ${D}s linear 0s both"` : '';
    media = `<img src="${esc(src)}" alt=""${drift}/>`;
  }
  const barHtml = frame === 'window' ? `<div class="aav-ms-bar"><span class="aav-dots"><i></i><i></i><i></i></span></div>` : '';
  const html = `${sceneTitle(p.title, ctx)}<div class="aav-ms" style="${anim('aav-pop', 0.05, 0.55)}"><div class="aav-ms-frame">${barHtml}<div class="aav-ms-view"><div class="aav-ms-cam" style="${camStyle}"><div class="aav-ms-media">${media}</div>${marks.join('')}</div>${pause}</div></div>${labels.length ? `<div class="aav-ms-labels">${labels.join('')}</div>` : ''}</div>${p.caption ? `<div class="aav-footer" style="${anim('aav-fade', 0.8)}">${esc(p.caption)}</div>` : ''}`;
  return { html, css: css.join('\n') };
}
