import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';
import { pointTimes } from '../lib/timing.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const points = p.points ?? [];
  const times = pointTimes(scene, points);
  const list = points
    .map((t, i) => `<li style="${anim('eav-slide-in', times[i], 0.5)}"><span class="eav-check">✓</span><span>${textNoBreak(t)}</span></li>`)
    .join('\n');
  const footerAt = (times.at(-1) ?? 0.5) + 0.6;
  return {
    html: `${sceneTitle(p.title, ctx)}<ul class="eav-list eav-result">${list}</ul>${p.footer ? `<div class="eav-footer" style="${anim('eav-fade', footerAt)}">${esc(p.footer)}</div>` : ''}`,
    css: `.${ctx.cls} .eav-result{margin:auto 0}`,
  };
}
