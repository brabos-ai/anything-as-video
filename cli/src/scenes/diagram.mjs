import { anim, esc, sceneTitle, timedKeyframes } from './common.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const effect = p.effect ?? 'none';
  const src = ctx.assetSrc(p.asset);
  let style = anim('eav-fade', 0.2, effect === 'fade' ? 1.0 : 0.4);
  let css = `.${ctx.cls} .eav-diagram{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:${ctx.u(20)};background:var(--surface);padding:${ctx.u(28)}}
.${ctx.cls} .eav-diagram img{width:100%;height:100%;object-fit:contain}`;
  if (effect === 'zoom-in') {
    const t = scene.duration * 0.45;
    css += `\n${timedKeyframes(`${ctx.cls}-zoom`, scene.duration, [{ at: 0, props: { transform: 'scale(1)' } }, { at: t, props: { transform: 'scale(1.06)' } }], 1.2)}`;
    style += `;transform-origin:50% 50%`;
  }
  const img = `<img src="${esc(src)}" alt="" style="${effect === 'zoom-in' ? `animation:${ctx.cls}-zoom ${scene.duration}s ease-in-out 0s both` : ''}"/>`;
  return {
    html: `${sceneTitle(p.title, ctx)}<div class="eav-diagram" style="${style}">${img}</div>${p.caption ? `<div class="eav-footer" style="${anim('eav-fade', 0.8)}">${esc(p.caption)}</div>` : ''}`,
    css,
  };
}
