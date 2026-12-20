import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';
import { logEventTimes } from '../lib/timing.mjs';

/**
 * LogTimelineScene: log events in time order. Each row has the time, the level, a short text and the
 * line in the log it came from; the highlighted event (usually the error) gets a red frame and a pulse.
 * When two events are far apart in time, a "+Ns" marker shows the silence between them.
 */

const LEVEL_COLOR = { debug: 'var(--muted)', info: 'var(--accent)', warn: 'var(--badge)', error: 'var(--bad)', fatal: 'var(--bad)' };

export function clockSeconds(t) {
  const m = String(t ?? '').match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  return m ? (+m[1] * 60 + +m[2]) * 60 + +m[3] + Number(`0.${m[4] ?? 0}`) : null;
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const times = logEventTimes(scene);
  const rows = [];
  p.events.forEach((e, i) => {
    const prev = p.events[i - 1];
    const a = clockSeconds(prev?.time);
    const b = clockSeconds(e.time);
    if (prev && a !== null && b !== null && b - a >= (p.gapSeconds ?? 5)) {
      const gap = Math.round(b - a);
      rows.push(`<div class="aav-log-gap" style="${anim('aav-fade', Math.max(0, times[i] - 0.25), 0.4)}"><span>+${gap}s</span></div>`);
    }
    const level = e.level ?? 'info';
    const hl = e.highlight ? ' aav-log-hl' : '';
    rows.push(`<div class="aav-log-row aav-lv-${level}${hl}" style="${anim(e.highlight ? 'aav-pop' : 'aav-slide-in', times[i], 0.5)}">
<span class="aav-log-dot"></span><span class="aav-log-time">${esc(e.time)}</span><span class="aav-log-level">${esc(level.toUpperCase())}</span><span class="aav-log-text">${textNoBreak(e.text)}</span>${e.line ? `<span class="aav-log-line">L${e.line}</span>` : ''}${e.highlight ? `<span class="aav-log-pulse" style="${anim('aav-log-pulse', times[i] + 0.4, 1.4, 'ease-out')}"></span>` : ''}
</div>`);
  });
  const levelCss = Object.entries(LEVEL_COLOR).map(([l, col]) => `.${c} .aav-lv-${l} .aav-log-dot{background:${col}}.${c} .aav-lv-${l} .aav-log-level{color:${col}}`).join('\n');
  const css = `.${c} .aav-log{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center}
.${c} .aav-log-win{position:relative;background:var(--surface);border-radius:${ctx.u(22)};box-shadow:0 ${ctx.u(24)} ${ctx.u(60)} rgba(0,0,0,0.35);overflow:hidden}
.${c} .aav-log-body{position:relative;padding:${ctx.u(22)} ${ctx.u(30)} ${ctx.u(22)} ${ctx.u(30)};display:flex;flex-direction:column;gap:${ctx.u(14)}}
.${c} .aav-log-body:before{content:"";position:absolute;left:${ctx.u(47)};top:${ctx.u(30)};bottom:${ctx.u(30)};width:${ctx.u(3)};background:var(--surface2)}
.${c} .aav-log-row{position:relative;display:flex;align-items:center;gap:${ctx.u(22)};padding:${ctx.u(12)} ${ctx.u(18)} ${ctx.u(12)} 0;border-radius:${ctx.u(14)};font-size:${ctx.u(ctx.vertical ? 30 : 34)};line-height:1.3}
.${c} .aav-log-dot{flex:none;position:relative;z-index:1;width:${ctx.u(20)};height:${ctx.u(20)};margin-left:${ctx.u(8)};border-radius:50%;box-shadow:0 0 0 ${ctx.u(6)} var(--surface)}
.${c} .aav-log-time{flex:none;font-family:'${ctx.theme.fonts.mono}',monospace;color:var(--muted);font-size:0.82em}
.${c} .aav-log-level{flex:none;width:4.6ch;font-family:'${ctx.theme.fonts.mono}',monospace;font-weight:800;font-size:0.76em;letter-spacing:0.04em}
.${c} .aav-log-text{flex:1;min-width:0;font-weight:600}
.${c} .aav-log-line{flex:none;font-family:'${ctx.theme.fonts.mono}',monospace;font-size:0.66em;color:var(--muted);padding:0.15em 0.6em;border-radius:999px;background:var(--surface2)}
.${c} .aav-log-hl{background:rgba(248,113,113,0.14);box-shadow:inset ${ctx.u(6)} 0 0 var(--bad)}
.${c} .aav-log-pulse{position:absolute;inset:0;border-radius:inherit;border:${ctx.u(4)} solid var(--bad);opacity:0;pointer-events:none}
.${c} .aav-log-gap{display:flex;align-items:center;gap:${ctx.u(14)};margin-left:${ctx.u(4)};font-family:'${ctx.theme.fonts.mono}',monospace;font-size:${ctx.u(24)};color:var(--muted)}
.${c} .aav-log-gap span{position:relative;z-index:1;padding:${ctx.u(4)} ${ctx.u(14)};border-radius:999px;border:${ctx.u(2)} dashed var(--muted);background:var(--surface)}
@keyframes aav-log-pulse{0%{opacity:0;transform:scale(1)}15%{opacity:0.9}100%{opacity:0;transform:scale(1.04,1.25)}}
${levelCss}`;
  const head = p.source ? `<div class="aav-code-head"><span class="aav-dots"><i></i><i></i><i></i></span><span>${esc(p.source)}</span></div>` : '';
  return {
    html: `${sceneTitle(p.title, ctx)}<div class="aav-log" style="${anim('aav-fade', 0.05, 0.4)}"><div class="aav-log-win">${head}<div class="aav-log-body">${rows.join('\n')}</div></div></div>`,
    css,
  };
}
