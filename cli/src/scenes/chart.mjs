import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';
import { chartTimes } from '../lib/timing.mjs';

/**
 * ChartScene: numbers compared (horizontal bars) or over time (line). Values come from a data table
 * that aav plan extracted from a document or spreadsheet (props.source), so they can be checked.
 */

const r2 = (x) => Math.round(x * 100) / 100;

export function formatValue(v, { language = 'en-US', unit = '', decimals } = {}) {
  const fmt = new Intl.NumberFormat(language, { maximumFractionDigits: decimals ?? (Math.abs(v) >= 100 ? 0 : 2) });
  const n = fmt.format(v);
  if (!unit) return n;
  return /^[%‰]$/.test(unit) ? `${n}${unit}` : /^[$€£R]/.test(unit) ? `${unit} ${n}` : `${n} ${unit}`;
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const items = p.items;
  const times = chartTimes(scene);
  const fmt = (v) => formatValue(v, { language: ctx.language, unit: p.unit, decimals: p.decimals });
  const max = Math.max(...items.map((x) => x.value), 0);
  const min = Math.min(...items.map((x) => x.value), 0);
  const range = max - min || 1;
  const css = [];
  let body;
  if ((p.kind ?? 'bar') === 'bar') {
    const zero = (-min / range) * 100;
    body = `<div class="aav-bars">${items
      .map((it, i) => {
        const w = (Math.abs(it.value) / range) * 100;
        const left = it.value >= 0 ? zero : zero - w;
        return `<div class="aav-bar-row${it.highlight ? ' aav-bar-hl' : ''}" style="${anim('aav-fade', times[i], 0.3)}"><span class="aav-bar-label">${textNoBreak(it.label)}</span><span class="aav-bar-track"><span class="aav-bar" style="left:${r2(left)}%;width:${r2(w)}%;${anim('aav-grow-x', times[i], 0.7)}"></span></span><span class="aav-bar-value" style="${anim('aav-fade', times[i] + 0.45, 0.3)}">${esc(fmt(it.value))}</span></div>`;
      })
      .join('')}</div>`;
    css.push(`.${c} .aav-bars{display:flex;flex-direction:column;gap:${ctx.u(items.length > 6 ? 14 : 22)}}
.${c} .aav-bar-row{display:grid;grid-template-columns:${ctx.vertical ? '30%' : '26%'} 1fr auto;align-items:center;gap:${ctx.u(24)};font-size:${ctx.u(items.length > 6 ? 30 : 36)};font-weight:600}
.${c} .aav-bar-label{text-align:right;line-height:1.2}
.${c} .aav-bar-track{position:relative;height:${ctx.u(items.length > 6 ? 34 : 46)};border-radius:${ctx.u(10)};background:var(--surface)}
.${c} .aav-bar{position:absolute;top:0;bottom:0;border-radius:${ctx.u(10)};background:linear-gradient(90deg,var(--accent2),var(--accent));transform-origin:left center}
.${c} .aav-bar-hl .aav-bar{background:var(--badge)}
.${c} .aav-bar-hl .aav-bar-label,.${c} .aav-bar-hl .aav-bar-value{color:var(--badge)}
.${c} .aav-bar-value{min-width:4ch;font-family:'${ctx.theme.fonts.mono}',monospace;font-weight:700}`);
  } else {
    // line chart: the SVG sits in a div whose clip-path opens left to right (the render does not animate CSS on <svg>)
    const n = items.length;
    const x = (i) => (n === 1 ? 50 : 4 + (i / (n - 1)) * 92);
    const y = (v) => 8 + (1 - (v - min) / range) * 80;
    const pts = items.map((it, i) => `${r2(x(i))},${r2(y(it.value))}`).join(' ');
    const dur = Math.max(0.6, (times.at(-1) ?? 1) - (times[0] ?? 0) + 0.4);
    css.push(`@keyframes ${c}-reveal{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}`);
    const dots = items
      .map((it, i) => `<div class="aav-pt${it.highlight ? ' aav-pt-hl' : ''}" style="left:${r2(x(i))}%;top:${r2(y(it.value))}%;${anim('aav-pop', times[i], 0.35)}"><span class="aav-pt-v">${esc(fmt(it.value))}</span></div><div class="aav-pt-l" style="left:${r2(x(i))}%;${anim('aav-fade', times[i], 0.3)}">${esc(it.label)}</div>`)
      .join('');
    body = `<div class="aav-line-chart"><div class="aav-line-plot"><div class="aav-line-svg" style="animation:${c}-reveal ${r2(dur)}s linear ${times[0] ?? 0.7}s both"><svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="0.9" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg></div>${dots}</div></div>`;
    css.push(`.${c} .aav-line-chart{flex:1;min-height:0;display:flex;padding:${ctx.u(40)} ${ctx.u(30)} ${ctx.u(70)}}
.${c} .aav-line-plot{position:relative;flex:1;border-left:${ctx.u(3)} solid var(--surface2);border-bottom:${ctx.u(3)} solid var(--surface2)}
.${c} .aav-line-svg{position:absolute;inset:0}
.${c} .aav-line-svg polyline{stroke-width:${ctx.u(6)}}
.${c} .aav-pt{position:absolute;width:${ctx.u(22)};height:${ctx.u(22)};margin:${ctx.u(-11)} 0 0 ${ctx.u(-11)};border-radius:50%;background:var(--accent);box-shadow:0 0 0 ${ctx.u(6)} var(--bg)}
.${c} .aav-pt-hl{background:var(--badge);width:${ctx.u(30)};height:${ctx.u(30)};margin:${ctx.u(-15)} 0 0 ${ctx.u(-15)}}
.${c} .aav-pt-v{position:absolute;bottom:${ctx.u(30)};left:50%;transform:translateX(-50%);white-space:nowrap;font-family:'${ctx.theme.fonts.mono}',monospace;font-weight:700;font-size:${ctx.u(28)}}
.${c} .aav-pt-l{position:absolute;bottom:${ctx.u(-56)};transform:translateX(-50%);white-space:nowrap;color:var(--muted);font-size:${ctx.u(26)}}`);
  }
  const caption = p.caption ? `<div class="aav-footer" style="${anim('aav-fade', (times.at(-1) ?? 0.5) + 0.6)}">${esc(p.caption)}</div>` : '';
  return {
    html: `${sceneTitle(p.title, ctx)}<div class="aav-chart" style="flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center">${body}</div>${caption}`,
    css: css.join('\n'),
  };
}
