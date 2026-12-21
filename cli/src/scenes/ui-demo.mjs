import { anim, esc, sceneTitle, timedKeyframes } from './common.mjs';

/**
 * UIDemoScene: screen captured by aav capture (screenshot or recording), with a browser frame,
 * click highlights and zoom. Boxes come in pixels of the captured media and become percentages,
 * so the scene works in any format.
 */

const r2 = (x) => Math.round(x * 100) / 100;
const pct = (v, total) => `${r2((v / total) * 100)}%`;

export function highlightWindow(h, duration) {
  // a click is short: after it the screen usually changes and the old box would be out of place
  const until = Math.min(duration, h.until ?? h.at + ((h.kind ?? 'click') === 'click' ? 0.6 : 1.8));
  return { at: h.at, until: Math.max(h.at + 0.3, until) };
}

/**
 * When each zoom holds: from "at" to "until" (default 2.5 s). Without "until", a zoom that the next
 * one follows within 1.5 s holds until it, so the camera goes straight from box to box instead of
 * zooming out and back in (a jolt). Nor does a zoom zoom out in the scene's last 0.8 s, where the cut
 * would stop the move halfway (a snap). Returns [{ z, at, until, back }], back = zooms out at "until".
 */
export function zoomWindows(zooms, duration) {
  const list = [...(zooms ?? [])].sort((a, b) => a.at - b.at);
  return list.map((z, i) => {
    const next = list[i + 1];
    let until = Math.min(duration, z.until ?? z.at + 2.5);
    if (z.until === undefined && next && next.at - until < 1.5) until = Math.max(z.at + 0.3, next.at);
    // a zoom out that would start in the scene's last 0.8 s is cut by the scene's end: hold the zoom instead
    return { z, at: z.at, until, back: until < duration - 0.8 && !(next && next.at <= until + 0.01) };
  });
}

/** Zoom transform (origin 0 0) that centers the box and leaves no empty border. */
export function zoomTransform(z, mw, mh) {
  const bw = z.box.w / mw;
  const bh = z.box.h / mh;
  const s = z.scale ?? Math.max(1.3, Math.min(2.2, 0.55 / Math.max(bw, bh)));
  const cx = (z.box.x + z.box.w / 2) / mw;
  const cy = (z.box.y + z.box.h / 2) / mh;
  const clamp = (v) => Math.min(0, Math.max((1 - s) * 100, v));
  const tx = clamp((0.5 - cx * s) * 100);
  const ty = clamp((0.5 - cy * s) * 100);
  return { s: r2(s), transform: `translate(${r2(tx)}%,${r2(ty)}%) scale(${r2(s)})` };
}

/** Tag side: outside the box, where there is room, so it does not cover the field above or below. */
export function tagSide(box, mw, mh) {
  if (box.x / mw > 0.22) return 'aav-left';
  if ((box.x + box.w) / mw < 0.78) return 'aav-right';
  return box.y / mh < 0.12 ? 'aav-below' : 'aav-above';
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const D = scene.duration;
  const m = ctx.media(p.media) ?? {};
  const mw = m.width ?? 1920;
  const mh = m.height ?? 1080;
  const src = ctx.assetSrc(p.media);
  const browser = (p.frame ?? 'browser') === 'browser';
  const css = [];

  // Window size in pixels: fits the usable area keeping the media aspect ratio.
  const barH = browser ? 46 * ctx.unit : 0;
  const availW = ctx.area.w;
  const availH = ctx.area.h - (p.title ? 102 * ctx.unit : 0) - (p.caption ? 64 * ctx.unit : 0);
  const viewW = Math.min(availW, ((availH - barH) * mw) / mh);
  const viewH = (viewW * mh) / mw;
  css.push(`.${c} .aav-ui{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
.${c} .aav-ui-win{position:relative;flex:none;width:${r2(viewW)}px;height:${r2(viewH + barH)}px;display:flex;flex-direction:column;border-radius:${ctx.u(18)};overflow:hidden;background:var(--surface);box-shadow:0 ${ctx.u(24)} ${ctx.u(70)} rgba(0,0,0,0.45)}
.${c} .aav-ui-bar{flex:none;height:${r2(barH)}px;display:flex;align-items:center;gap:${ctx.u(16)};padding:0 ${ctx.u(20)};background:var(--surface2)}
.${c} .aav-ui-url{flex:1;max-width:60%;margin:0 auto;padding:${ctx.u(6)} ${ctx.u(18)};border-radius:999px;background:var(--bg);color:var(--muted);font-family:'${ctx.theme.fonts.mono}',monospace;font-size:${ctx.u(20)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center}
.${c} .aav-ui-view{position:relative;flex:1;min-height:0;overflow:hidden;background:#fff}
.${c} .aav-ui-zoom{position:absolute;inset:0;transform-origin:0 0}
.${c} .aav-ui-zoom img,.${c} .aav-ui-zoom video{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;display:block}
.${c} .aav-ui-hl{position:absolute;border:${ctx.u(5)} solid var(--accent);border-radius:${ctx.u(12)};box-shadow:0 0 ${ctx.u(26)} rgba(125,211,252,0.75)}
.${c} .aav-ui-tag{position:absolute;padding:${ctx.u(6)} ${ctx.u(14)};border-radius:${ctx.u(10)};background:var(--accent);color:var(--bg);font-size:${ctx.u(24)};font-weight:800;white-space:nowrap}
.${c} .aav-ui-tag.aav-left{right:100%;top:50%;transform:translateY(-50%);margin-right:${ctx.u(14)}}
.${c} .aav-ui-tag.aav-right{left:100%;top:50%;transform:translateY(-50%);margin-left:${ctx.u(14)}}
.${c} .aav-ui-tag.aav-above{left:0;bottom:100%;margin-bottom:${ctx.u(10)}}
.${c} .aav-ui-tag.aav-below{left:0;top:100%;margin-top:${ctx.u(10)}}
.${c} .aav-ui-ripple{position:absolute;width:${ctx.u(70)};height:${ctx.u(70)};margin:${ctx.u(-35)} 0 0 ${ctx.u(-35)};border-radius:50%;border:${ctx.u(5)} solid var(--accent);opacity:0}
.${c} .aav-ui-cursor{position:absolute;width:${ctx.u(34)};height:${ctx.u(46)};margin:${ctx.u(-4)} 0 0 ${ctx.u(-6)};z-index:3;filter:drop-shadow(0 ${ctx.u(3)} ${ctx.u(4)} rgba(0,0,0,0.45))}
@keyframes aav-ripple{0%{opacity:0;transform:scale(0.3)}6%{opacity:0.95;transform:scale(0.4)}100%{opacity:0;transform:scale(2.4)}}`);

  const hls = p.highlights ?? [];
  const parts = [];
  hls.forEach((h, k) => {
    const w = highlightWindow(h, D);
    const name = `${c}-hl${k}`;
    css.push(timedKeyframes(name, D, [
      { at: 0, props: { opacity: 0, transform: 'scale(1.12)' } },
      { at: Math.max(0, w.at - 0.15), props: { opacity: 1, transform: 'scale(1)' } },
      { at: w.until, props: { opacity: 0, transform: 'scale(1)' } },
    ], 0.2));
    const tag = h.label ? `<span class="aav-ui-tag ${tagSide(h.box, mw, mh)}">${esc(h.label)}</span>` : '';
    const pad = 6;
    parts.push(`<div class="aav-ui-hl" style="left:${pct(h.box.x - pad, mw)};top:${pct(h.box.y - pad, mh)};width:${pct(h.box.w + 2 * pad, mw)};height:${pct(h.box.h + 2 * pad, mh)};animation:${name} ${D}s linear 0s both">${tag}</div>`);
    if ((h.kind ?? 'click') === 'click') {
      parts.push(`<div class="aav-ui-ripple" style="left:${pct(h.box.x + h.box.w / 2, mw)};top:${pct(h.box.y + h.box.h / 2, mh)};${anim('aav-ripple', h.at, 0.7, 'ease-out')}"></div>`);
    }
  });

  // Drawn cursor: the headless recording does not show the pointer, so it moves from one click to the next.
  const clicks = hls.filter((h) => (h.kind ?? 'click') === 'click');
  if (clicks.length) {
    const pos = (h) => ({ left: pct(h.box.x + h.box.w / 2, mw), top: pct(h.box.y + h.box.h / 2, mh) });
    const first = pos(clicks[0]);
    const startLeft = `${Math.min(92, parseFloat(first.left) + 9)}%`;
    const startTop = `${Math.min(92, parseFloat(first.top) + 14)}%`;
    const states = [{ at: 0, props: { left: startLeft, top: startTop, opacity: 0 } }];
    states.push({ at: Math.max(0.05, clicks[0].at - 1.1), props: { left: startLeft, top: startTop, opacity: 1 } });
    for (const h of clicks) states.push({ at: Math.max(states[states.length - 1].at + 0.05, h.at - 0.5), props: { ...pos(h), opacity: 1 } });
    css.push(timedKeyframes(`${c}-cur`, D, states, 0.45));
    // the animation sits on a div: the render does not advance CSS animations applied directly to an <svg>
    parts.push(`<div class="aav-ui-cursor" style="left:${startLeft};top:${startTop};opacity:0;animation:${c}-cur ${D}s linear 0s both"><svg viewBox="0 0 24 32" width="100%" height="100%"><path d="M2 2 L2 26 L8.5 20 L13 30 L17 28.2 L12.6 18.6 L21.5 18.6 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg></div>`);
  }

  // Zoom: zooms into the box and back out (or straight on to the next box, see zoomWindows).
  let zoomStyle = '';
  const zooms = p.zoom ?? [];
  if (zooms.length) {
    const states = [{ at: 0, props: { transform: 'translate(0%,0%) scale(1)' } }];
    for (const { z, until, back } of zoomWindows(zooms, D)) {
      states.push({ at: z.at, props: { transform: zoomTransform(z, mw, mh).transform } });
      if (back) states.push({ at: until, props: { transform: 'translate(0%,0%) scale(1)' } });
    }
    css.push(timedKeyframes(`${c}-zoom`, D, states, 0.6));
    zoomStyle = `animation:${c}-zoom ${D}s cubic-bezier(.4,0,.2,1) 0s both`;
  }

  let media;
  if (m.kind === 'video') {
    const ms = r2(p.mediaStart ?? 0);
    const poster = ctx.poster ? `<img src="${esc(ctx.poster)}" alt=""/>` : '';
    media = `${poster}<video id="${c}-video" class="clip" src="${esc(src)}" muted playsinline data-start="${ctx.start}" data-duration="${D}" data-media-start="${ms}" data-track-index="4"></video>`;
  } else {
    media = `<img src="${esc(src)}" alt=""/>`;
  }
  const bar = browser
    ? `<div class="aav-ui-bar"><span class="aav-dots"><i></i><i></i><i></i></span><span class="aav-ui-url">${esc(p.url ?? '')}</span></div>`
    : '';
  const html = `${sceneTitle(p.title, ctx)}<div class="aav-ui" style="${anim('aav-pop', 0.05, 0.5)}"><div class="aav-ui-win">${bar}<div class="aav-ui-view"><div class="aav-ui-zoom" style="${zoomStyle}">${media}${parts.join('')}</div></div></div></div>${p.caption ? `<div class="aav-footer" style="${anim('aav-fade', 0.8)}">${esc(p.caption)}</div>` : ''}`;
  return { html, css: css.join('\n') };
}
