import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';
import { bulletTimes } from '../lib/timing.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const times = bulletTimes(scene);
  const items = p.bullets
    .map((b, i) => {
      const text = typeof b === 'string' ? b : b.text;
      return `<li style="${anim('aav-slide-in', times[i], 0.55)}"><span class="aav-dot"></span><span>${textNoBreak(text)}</span></li>`;
    })
    .join('\n');
  return {
    html: `${sceneTitle(p.title, ctx)}<ul class="aav-list">${items}</ul>`,
    css: `.${ctx.cls} .aav-list{margin:auto 0}`,
  };
}
