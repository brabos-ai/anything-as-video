import { anim, esc, textNoBreak } from './common.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const html = `<div class="eav-title-wrap">
  ${p.kicker ? `<div class="eav-kicker" style="${anim('eav-rise', 0.15)}">${esc(p.kicker)}</div>` : ''}
  <h1 class="eav-title" style="${anim('eav-rise', 0.3, 0.7)}">${textNoBreak(p.title)}</h1>
  <div class="eav-title-bar" style="${anim('eav-grow-x', 0.6, 0.6)}"></div>
  ${p.subtitle ? `<div class="eav-subtitle" style="${anim('eav-rise', 0.75)}">${esc(p.subtitle)}</div>` : ''}
</div>`;
  const css = `.${ctx.cls} .eav-title-wrap{margin:auto 0;display:flex;flex-direction:column;align-items:${ctx.vertical ? 'center' : 'flex-start'};text-align:${ctx.vertical ? 'center' : 'left'}}`;
  return { html, css };
}
