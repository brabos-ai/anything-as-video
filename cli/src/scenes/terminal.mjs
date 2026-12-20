import { anim, esc, sceneTitle, timedKeyframes } from './common.mjs';
import { terminalTimes } from '../lib/timing.mjs';

/**
 * TerminalScene: a terminal window where each command is typed and its output appears line by line.
 * Lines come from a real session recorded by aav plan --terminal (props.source); stderr shows in red
 * and "skip" lines stand for output left out.
 */

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const D = scene.duration;
  const times = terminalTimes(scene);
  const prompt = p.prompt ?? '$';
  const css = [];
  const rows = p.lines.map((l, i) => {
    const { at, typing } = times[i];
    const hl = l.highlight ? ' aav-term-hl' : '';
    if (l.kind === 'cmd') {
      const n = Math.max(1, [...l.text].length);
      css.push(`@keyframes ${c}-type${i}{from{width:0}to{width:${n}ch}}`);
      css.push(timedKeyframes(`${c}-caret${i}`, D, [
        { at: 0, props: { opacity: 0 } },
        { at, props: { opacity: 1 } },
        { at: Math.min(D, at + typing + 0.4), props: { opacity: 0 } },
      ], 0.05));
      return `<div class="aav-term-line aav-term-cmd${hl}" style="${anim('aav-fade', at, 0.1, 'linear')}"><span class="aav-term-prompt">${esc(prompt)}</span><span class="aav-term-typed" style="animation:${c}-type${i} ${typing}s steps(${n},end) ${at}s both">${esc(l.text)}</span><span class="aav-term-caret" style="animation:${c}-caret${i} ${D}s linear 0s both"></span></div>`;
    }
    if (l.kind === 'skip') return `<div class="aav-term-line aav-term-skip" style="${anim('aav-fade', at, 0.3)}">${esc(l.text || '⋯')}</div>`;
    return `<div class="aav-term-line aav-term-${l.kind === 'err' ? 'err' : 'out'}${hl}" style="${anim('aav-fade', at, 0.2, 'linear')}">${esc(l.text) || '&nbsp;'}</div>`;
  });
  // The font shrinks (down to 20 px at 1080p) so the longest line fits whole; past that it ends in an ellipsis.
  const base = (ctx.vertical ? 26 : 30) * ctx.unit;
  const longest = Math.max(1, ...p.lines.map((l) => [...(l.text ?? '')].length + (l.kind === 'cmd' ? [...prompt].length + 2 : 0)));
  const avail = ctx.area.w - (2 * 32 + 2 * 8 + 8) * ctx.unit;
  const fs = Math.max(20 * ctx.unit, Math.min(base, avail / (longest * 0.6)));
  css.push(`.${c} .aav-term{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center}
.${c} .aav-term-win{background:#0A0E17;border-radius:${ctx.u(22)};overflow:hidden;box-shadow:0 ${ctx.u(24)} ${ctx.u(60)} rgba(0,0,0,0.45);font-family:'${ctx.theme.fonts.mono}',monospace}
.${c} .aav-term-body{padding:${ctx.u(26)} ${ctx.u(32)};display:flex;flex-direction:column;gap:${ctx.u(6)};font-size:${fs.toFixed(1)}px;line-height:1.45}
.${c} .aav-term-line{position:relative;white-space:pre;overflow:hidden;text-overflow:ellipsis;color:#D7DEEE;border-radius:${ctx.u(8)};padding:0 ${ctx.u(8)}}
.${c} .aav-term-cmd{color:#F4F6FB;font-weight:700;display:flex;align-items:flex-end}
.${c} .aav-term-prompt{color:var(--good);margin-right:1ch;flex:none}
.${c} .aav-term-typed{display:block;flex:0 1 auto;min-width:0;overflow:hidden;white-space:pre;text-overflow:clip}
.${c} .aav-term-caret{display:block;flex:none;width:0.6em;height:1.2em;margin-left:0.1em;background:var(--accent)}
.${c} .aav-term-err{color:var(--bad)}
.${c} .aav-term-skip{color:var(--muted);font-style:italic}
.${c} .aav-term-hl{background:var(--highlight);box-shadow:inset ${ctx.u(5)} 0 0 var(--accent)}`);
  const head = `<div class="aav-code-head"><span class="aav-dots"><i></i><i></i><i></i></span><span>${esc(p.window ?? p.shell ?? 'terminal')}</span></div>`;
  return {
    html: `${sceneTitle(p.title, ctx)}<div class="aav-term" style="${anim('aav-pop', 0.05, 0.4)}"><div class="aav-term-win">${head}<div class="aav-term-body">${rows.join('\n')}</div></div></div>`,
    css: css.join('\n'),
  };
}
