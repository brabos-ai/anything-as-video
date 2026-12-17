import { anim, esc, sceneTitle, timedKeyframes } from './common.mjs';
import { afterTime } from '../lib/timing.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const at = afterTime(scene);
  const side = (s, kind, delay) => `<div class="eav-ba eav-ba-${kind}" style="${kind === 'before' ? `animation:${ctx.cls}-dim ${scene.duration}s linear 0s both` : anim('eav-pop', delay, 0.6)}">
  <div style="${kind === 'before' ? anim('eav-rise', delay) : ''}">
    <div class="eav-ba-label">${esc(s.label)}</div>
    <ul>${s.points.map((t, i) => `<li style="${anim('eav-fade', delay + 0.25 + i * 0.25, 0.4)}">${esc(t)}</li>`).join('')}</ul>
  </div>
</div>`;
  const dir = ctx.vertical ? 'column' : 'row';
  const html = `${sceneTitle(p.title, ctx)}<div class="eav-ba-row">${side(p.before, 'before', 0.4)}<div class="eav-ba-arrow" style="${anim('eav-fade', at - 0.1, 0.4)}">${ctx.vertical ? '↓' : '→'}</div>${side(p.after, 'after', at)}</div>`;
  const css = `.${ctx.cls} .eav-ba-row{flex:1;display:flex;flex-direction:${dir};align-items:center;gap:${ctx.u(28)};min-height:0}
.${ctx.cls} .eav-ba{align-self:center;width:100%;min-height:${ctx.u(ctx.vertical ? 420 : 380)}}
${timedKeyframes(`${ctx.cls}-dim`, scene.duration, [{ at: 0, props: { opacity: 1 } }, { at, props: { opacity: 0.55 } }])}`;
  return { html, css };
}
