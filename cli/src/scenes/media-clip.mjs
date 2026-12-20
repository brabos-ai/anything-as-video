import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';

/**
 * MediaClipScene: a clip of the user's media (video, image or audio) brought in by aav ingest.
 * Shows the media in a frame (phone for portrait video, window for the rest), the quoted time
 * ("0:12 to 0:18") and, beside or below it, notes that appear at the given moments. The clip's original
 * audio does not come from the browser: aav cuts it and mixes it into the final track (audio: "original").
 */

const r2 = (x) => Math.round(x * 100) / 100;

export function clock(t) {
  const m = Math.floor(t / 60);
  const s = Math.round((t - m * 60) * 10) / 10;
  const txt = s % 1 ? s.toFixed(1) : String(s);
  return `${m}:${s < 10 ? '0' : ''}${txt}`;
}

/** Span actually played: [start, end] in media seconds, and the length. */
export function clipSpan(scene, mediaDuration = null) {
  const p = scene.props;
  const start = p.mediaStart ?? 0;
  let end = p.mediaEnd ?? start + scene.duration;
  if (mediaDuration) end = Math.min(end, mediaDuration);
  end = Math.min(end, start + scene.duration);
  return { start: r2(start), end: r2(end), length: r2(Math.max(0, end - start)) };
}

/** Effective frame: auto becomes phone for portrait media and window for the rest. */
export function frameFor(p, m) {
  const f = p.frame ?? 'auto';
  if (f !== 'auto') return f;
  if (m.kind === 'audio') return 'window';
  return (m.height ?? 0) > (m.width ?? 1) * 1.05 ? 'phone' : 'window';
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const D = scene.duration;
  const m = ctx.media(p.media) ?? {};
  const kind = m.kind ?? 'video';
  const visual = kind === 'audio' && p.visual ? ctx.media(p.visual) : null;
  const shown = visual ?? m;
  const mw = shown.width ?? (kind === 'audio' ? 1600 : 1920);
  const mh = shown.height ?? (kind === 'audio' ? 420 : 1080);
  const frame = frameFor(p, m);
  const notes = p.notes ?? [];
  const side = !ctx.vertical && (notes.length > 0 || p.quote);
  const css = [];

  // Media area: full width, or ~60% of the width when there are notes beside it.
  const titleH = p.title ? 102 * ctx.unit : 0;
  const capH = p.caption ? 64 * ctx.unit : 0;
  const below = ctx.vertical && (notes.length || p.quote) ? Math.min(ctx.area.h * 0.34, (notes.length + (p.quote ? 1.4 : 0)) * 86 * ctx.unit + 20 * ctx.unit) : 0;
  const chipH = 52 * ctx.unit;
  const gap = 48 * ctx.unit;
  const pad = frame === 'phone' ? 16 * ctx.unit : 0;
  const availW = side ? ctx.area.w * 0.6 - gap / 2 : ctx.area.w;
  const availH = ctx.area.h - titleH - capH - below - chipH;
  let viewW = Math.min(availW - 2 * pad, ((availH - 2 * pad) * mw) / mh);
  let viewH = (viewW * mh) / mw;
  if (viewW < 10 || viewH < 10) {
    viewW = Math.max(10, availW - 2 * pad);
    viewH = (viewW * mh) / mw;
  }
  const radius = frame === 'phone' ? 40 : frame === 'window' ? 18 : 0;
  css.push(`.${c} .aav-mc{flex:1;min-height:0;display:flex;${side ? 'flex-direction:row;' : 'flex-direction:column;'}align-items:center;justify-content:center;gap:${r2(gap)}px}
.${c} .aav-mc-media{flex:none;display:flex;flex-direction:column;align-items:center;gap:${ctx.u(14)}}
.${c} .aav-mc-frame{position:relative;flex:none;width:${r2(viewW + 2 * pad)}px;height:${r2(viewH + 2 * pad)}px;padding:${r2(pad)}px;border-radius:${ctx.u(radius + (frame === 'phone' ? 12 : 0))};${frame === 'none' ? '' : `background:${frame === 'phone' ? '#05070d' : 'var(--surface)'};box-shadow:0 ${ctx.u(24)} ${ctx.u(70)} rgba(0,0,0,0.45);`}${frame === 'phone' ? `border:${ctx.u(3)} solid var(--surface2);` : ''}}
.${c} .aav-mc-view{position:relative;width:100%;height:100%;border-radius:${ctx.u(radius)};overflow:hidden;background:#000}
.${c} .aav-mc-view img,.${c} .aav-mc-view video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.${c} .aav-mc-time{font-family:'${ctx.theme.fonts.mono}',monospace;font-size:${ctx.u(24)};color:var(--muted);padding:${ctx.u(6)} ${ctx.u(16)};border-radius:999px;background:var(--surface)}
.${c} .aav-mc-time b{color:var(--accent);font-weight:700}
.${c} .aav-mc-side{flex:1;min-width:0;display:flex;flex-direction:column;gap:${ctx.u(26)};${side ? '' : 'width:100%;'}}
.${c} .aav-mc-note{display:flex;gap:${ctx.u(20)};align-items:flex-start;font-size:${ctx.u(ctx.vertical ? 40 : 38)};line-height:1.3;font-weight:650}
.${c} .aav-mc-note i{flex:none;margin-top:${ctx.u(14)};width:${ctx.u(16)};height:${ctx.u(16)};border-radius:50%;background:var(--accent)}
.${c} .aav-mc-quote{font-size:${ctx.u(ctx.vertical ? 38 : 36)};line-height:1.35;font-style:italic;color:var(--ink);border-left:${ctx.u(6)} solid var(--accent2);padding:${ctx.u(8)} 0 ${ctx.u(8)} ${ctx.u(26)}}
.${c} .aav-mc-wave{position:absolute;inset:0;background:var(--surface)}
.${c} .aav-mc-wave img{object-fit:fill}
.${c} .aav-mc-range{position:absolute;top:0;bottom:0;background:rgba(125,211,252,0.16);border-left:${ctx.u(2)} solid var(--accent);border-right:${ctx.u(2)} solid var(--accent)}
.${c} .aav-mc-head{position:absolute;top:0;bottom:0;width:${ctx.u(4)};margin-left:${ctx.u(-2)};background:var(--accent2);box-shadow:0 0 ${ctx.u(14)} var(--accent2)}
.${c} .aav-mc-audio{position:absolute;left:${ctx.u(20)};top:${ctx.u(16)};font-family:'${ctx.theme.fonts.mono}',monospace;font-size:${ctx.u(22)};color:var(--muted)}`);

  const span = clipSpan(scene, m.duration);
  let media;
  if (kind === 'video') {
    const poster = ctx.poster ? `<img src="${esc(ctx.poster)}" alt=""/>` : '';
    const len = Math.max(0.1, Math.min(D, span.length || D));
    media = `${poster}<video id="${c}-video" class="clip" src="${esc(ctx.assetSrc(p.media))}" muted playsinline data-start="${ctx.start}" data-duration="${r2(len)}" data-media-start="${span.start}" data-track-index="4"></video>`;
  } else if (kind === 'audio') {
    const total = m.duration ?? span.end;
    const a = total ? (span.start / total) * 100 : 0;
    const b = total ? (span.end / total) * 100 : 100;
    css.push(`@keyframes ${c}-head{from{left:${r2(a)}%}to{left:${r2(b)}%}}`);
    const img = p.visual && ctx.assetSrc(p.visual) ? `<img src="${esc(ctx.assetSrc(p.visual))}" alt=""/>` : '';
    media = `<div class="aav-mc-wave">${img}<div class="aav-mc-range" style="left:${r2(a)}%;width:${r2(b - a)}%"></div><div class="aav-mc-head" style="left:${r2(a)}%;animation:${c}-head ${r2(Math.max(0.1, Math.min(D, span.length || D)))}s linear 0s both"></div><span class="aav-mc-audio">${esc(ctx.strings.audio ?? 'audio')}</span></div>`;
  } else {
    css.push(`@keyframes ${c}-kb{from{transform:scale(1)}to{transform:scale(1.06)}}`);
    media = `<img src="${esc(ctx.assetSrc(p.media))}" alt="" style="animation:${c}-kb ${D}s linear 0s both"/>`;
  }
  const time = kind === 'image' ? '' : `<span class="aav-mc-time"><b>${clock(span.start)}</b> ${esc(ctx.strings.to ?? 'to')} <b>${clock(span.end)}</b></span>`;
  const items = notes.map((n) => `<div class="aav-mc-note" style="${anim('aav-rise', n.at, 0.5)}"><i></i><span>${textNoBreak(n.text)}</span></div>`);
  const quote = p.quote ? `<div class="aav-mc-quote" style="${anim('aav-fade', 0.4, 0.6)}">“${esc(p.quote)}”</div>` : '';
  const sideHtml = items.length || quote ? `<div class="aav-mc-side">${quote}${items.join('')}</div>` : '';
  const html = `${sceneTitle(p.title, ctx)}<div class="aav-mc"><div class="aav-mc-media" style="${anim('aav-pop', 0.05, 0.5)}"><div class="aav-mc-frame"><div class="aav-mc-view">${media}</div></div>${time}</div>${sideHtml}</div>${p.caption ? `<div class="aav-footer" style="${anim('aav-fade', 0.8)}">${esc(p.caption)}</div>` : ''}`;
  return { html, css: css.join('\n') };
}
