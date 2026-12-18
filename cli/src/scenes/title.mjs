import { anim, esc, longestUnbreakable, textNoBreak } from './common.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const html = `<div class="eav-title-wrap">
  ${p.kicker ? `<div class="eav-kicker" style="${anim('eav-rise', 0.15)}">${esc(p.kicker)}</div>` : ''}
  <h1 class="eav-title" style="${anim('eav-rise', 0.3, 0.7)}">${textNoBreak(p.title)}</h1>
  <div class="eav-title-bar" style="${anim('eav-grow-x', 0.6, 0.6)}"></div>
  ${p.subtitle ? `<div class="eav-subtitle" style="${anim('eav-rise', 0.75)}">${esc(p.subtitle)}</div>` : ''}
</div>`;
  // a long branch or file name in the title shrinks the font instead of running off the frame
  const base = (ctx.vertical ? 92 : 96) * ctx.unit;
  const avail = Math.min(ctx.area.w, 1500 * ctx.unit);
  const longest = longestUnbreakable(p.title);
  const fs = longest ? Math.max(44 * ctx.unit, Math.min(base, avail / (longest * 0.62))) : base;
  const css = `.${ctx.cls} .eav-title{font-size:${fs.toFixed(1)}px}
.${ctx.cls} .eav-title-wrap{margin:auto 0;display:flex;flex-direction:column;align-items:${ctx.vertical ? 'center' : 'flex-start'};text-align:${ctx.vertical ? 'center' : 'left'}}`;
  return { html, css };
}
