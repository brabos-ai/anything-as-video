import { anim, esc, sceneTitle, textNoBreak } from './common.mjs';
import { sourceTimes } from '../lib/timing.mjs';

/**
 * SourcesScene: the sources behind a researched video, one per row, with the site and the date it was read.
 * Each item points to a "web" evidence entry, so what shows here is what the claims rest on.
 */

export function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function render(scene, ctx) {
  const p = scene.props;
  const c = ctx.cls;
  const times = sourceTimes(scene);
  const rows = p.items
    .map((it, i) => {
      const ev = ctx.evidence(it.evidence);
      const title = it.title ?? ev?.ref?.label ?? ev?.claim ?? it.evidence;
      const url = ev?.ref?.url ?? '';
      const date = ev?.ref?.accessed ? ` · ${ctx.strings.accessed} ${ev.ref.accessed}` : '';
      // The quote that was checked against the page, when there is room for it (up to 4 sources).
      const q = p.items.length <= 4 && ev?.ref?.quote ? ev.ref.quote.trim() : '';
      const quote = q ? `<span class="eav-src-quote">“${esc(q.length > 110 ? `${q.slice(0, 109).trimEnd()}…` : q)}”</span>` : '';
      return `<li class="eav-src" style="${anim('eav-slide-in', times[i], 0.5)}"><span class="eav-src-n">${i + 1}</span><span class="eav-src-body"><span class="eav-src-title">${textNoBreak(title)}</span>${quote}<span class="eav-src-meta">${esc(hostOf(url))}${esc(date)}</span></span></li>`;
    })
    .join('\n');
  return {
    html: `${sceneTitle(p.title, ctx)}<ol class="eav-srcs">${rows}</ol>`,
    css: `.${c} .eav-srcs{list-style:none;margin:auto 0;padding:0;display:flex;flex-direction:column;gap:${ctx.u(26)}}
.${c} .eav-src{display:flex;align-items:flex-start;gap:${ctx.u(26)}}
.${c} .eav-src-n{flex:none;display:inline-flex;align-items:center;justify-content:center;width:${ctx.u(54)};height:${ctx.u(54)};border-radius:${ctx.u(14)};background:var(--surface2);color:var(--accent);font-weight:800;font-size:${ctx.u(28)}}
.${c} .eav-src-body{display:flex;flex-direction:column;gap:${ctx.u(6)}}
.${c} .eav-src-title{font-size:${ctx.u(ctx.vertical ? 38 : 40)};font-weight:700;line-height:1.25}
.${c} .eav-src-quote{font-size:${ctx.u(ctx.vertical ? 28 : 30)};font-style:italic;color:var(--ink);opacity:0.82;line-height:1.35;max-width:${ctx.u(1500)}}
.${c} .eav-src-meta{font-family:'${ctx.theme.fonts.mono}',monospace;font-size:${ctx.u(26)};color:var(--muted)}`,
  };
}
