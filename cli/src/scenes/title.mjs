import { anim, esc, longestUnbreakable, textNoBreak } from './common.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const logo = p.logo && ctx.assetSrc(p.logo) ? `<img class="aav-logo" src="${esc(ctx.assetSrc(p.logo))}" alt="" style="${anim('aav-pop', 0.05, 0.6)}"/>` : '';
  const html = `<div class="aav-title-wrap">
  ${logo}
  ${p.kicker ? `<div class="aav-kicker" style="${anim('aav-rise', 0.15)}">${esc(p.kicker)}</div>` : ''}
  <h1 class="aav-title" style="${anim('aav-rise', 0.3, 0.7)}">${textNoBreak(p.title)}</h1>
  <div class="aav-title-bar" style="${anim('aav-grow-x', 0.6, 0.6)}"></div>
  ${p.subtitle ? `<div class="aav-subtitle" style="${anim('aav-rise', 0.75)}">${esc(p.subtitle)}</div>` : ''}
</div>`;
  // a long branch or file name in the title shrinks the font instead of running off the frame
  const base = (ctx.vertical ? 92 : 96) * ctx.unit;
  const avail = Math.min(ctx.area.w, 1500 * ctx.unit);
  const longest = longestUnbreakable(p.title);
  const fs = longest ? Math.max(44 * ctx.unit, Math.min(base, avail / (longest * 0.62))) : base;
  const css = `.${ctx.cls} .aav-title{font-size:${fs.toFixed(1)}px}
.${ctx.cls} .aav-logo{display:block;max-width:${(ctx.area.w * 0.5).toFixed(1)}px;max-height:${(160 * ctx.unit).toFixed(1)}px;object-fit:contain;margin-bottom:${(34 * ctx.unit).toFixed(1)}px}
.${ctx.cls} .aav-title-wrap{margin:auto 0;display:flex;flex-direction:column;align-items:${ctx.vertical ? 'center' : 'flex-start'};text-align:${ctx.vertical ? 'center' : 'left'}}`;
  return { html, css };
}
