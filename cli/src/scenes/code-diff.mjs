import { anim, esc, timedKeyframes, textNoBreak } from './common.mjs';

function tokensHtml(tokens, fallback) {
  if (!tokens) return esc(fallback);
  return tokens
    .map((t) => {
      const st = [`color:${t.color ?? 'inherit'}`];
      if (t.fontStyle & 1) st.push('font-style:italic');
      if (t.fontStyle & 2) st.push('font-weight:700');
      return `<span style="${st.join(';')}">${esc(t.content)}</span>`;
    })
    .join('');
}

export function render(scene, ctx) {
  const p = scene.props;
  const D = scene.duration;
  const steps = [...(p.steps ?? [])].sort((a, b) => a.at - b.at);
  const hasNotes = steps.some((s) => s.note);
  const start = p.startLine ?? 1;
  const longest = Math.max(20, ...p.lines.map((l) => l.text.length));
  const area = ctx.area;
  // Notes on the side only when the lines are short; with long lines the code uses the full width
  // and the notes move below, so the font does not shrink.
  const sideNotes = hasNotes && !ctx.vertical && ctx.W / ctx.H > 1.2 && longest <= 46;
  const codeW = sideNotes ? area.w * 0.64 : area.w;
  // Heights as the CSS lays them out: title (font 60 x 1.1 + margin 36), file bar, notes below with the
  // 32 gap, the body's own padding (14 top and bottom) and a small margin. If the sum is short, the
  // window shrinks and clips the last line.
  const titleH = (p.title ? 104 : 0) * ctx.unit;
  const headH = 64 * ctx.unit;
  const notesH = hasNotes && !sideNotes ? 190 * ctx.unit : 0;
  const availH = area.h - titleH - headH - (notesH ? notesH + 32 * ctx.unit : 0) - (28 + 12) * ctx.unit;
  // Long lines wrap (like GitHub's "wrap") instead of shrinking the font of the whole block.
  const wrapCols = Math.min(longest, ctx.vertical ? 44 : 64);
  const visualRows = p.lines.reduce((a, l) => a + Math.max(1, Math.ceil(l.text.length / wrapCols)), 0);
  const byWidth = (codeW - 40 * ctx.unit) / (0.61 * (wrapCols + 7));
  const byHeight = availH / (visualRows * 1.55);
  const fs = Math.max(12, Math.min(40 * ctx.unit, byWidth, byHeight));

  // State of each line at each step: n (normal), h (highlighted), d (dimmed)
  const seq = p.lines.map((_, i) => ['n', ...steps.map((s) => (s.lines.includes(i + 1) ? 'h' : 'd'))]);
  const kf = new Map();
  const keyFor = (states, prop) => {
    const sig = `${prop}-${states.join('')}`;
    if (!kf.has(sig)) {
      const name = `${ctx.cls}-${prop}-${kf.size}`;
      const val = (s) => (prop === 'txt' ? { opacity: s === 'd' ? 0.36 : 1 } : { opacity: s === 'h' ? 1 : 0 });
      const st = states.map((s, k) => ({ at: k === 0 ? 0 : steps[k - 1].at, props: val(s) }));
      kf.set(sig, { name, css: timedKeyframes(name, D, st, 0.28) });
    }
    return kf.get(sig).name;
  };
  const reveal = (p.reveal ?? 'none') === 'lines';
  const rows = p.lines
    .map((l, i) => {
      const mark = l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' ';
      const num = l.type === 'del' ? '' : String(start + p.lines.slice(0, i).filter((x) => x.type !== 'del').length);
      const anims = steps.length
        ? { txt: `animation:${keyFor(seq[i], 'txt')} ${D}s linear 0s both`, hl: `animation:${keyFor(seq[i], 'hl')} ${D}s linear 0s both` }
        : { txt: '', hl: 'opacity:0' };
      return `<div class="aav-line aav-${l.type}" style="${reveal ? anim('aav-fade', 0.3 + i * 0.08, 0.35) : ''}"><div class="aav-hl" style="${anims.hl}"></div><div class="aav-line-in" style="${anims.txt}"><span class="aav-num">${num}</span><span class="aav-mark">${mark}</span><code>${tokensHtml(ctx.code?.[i], l.text)}</code></div></div>`;
    })
    .join('\n');
  const notes = steps
    .map((s, k) => {
      if (!s.note) return '';
      const name = `${ctx.cls}-note-${k}`;
      const end = steps[k + 1]?.at ?? D + 1;
      const st = [{ at: 0, props: { opacity: 0, transform: `translateY(${ctx.u(14)})` } }, { at: s.at, props: { opacity: 1, transform: 'none' } }];
      if (end < D) st.push({ at: end, props: { opacity: 0, transform: `translateY(${ctx.u(-14)})` } });
      kf.set(name, { name, css: timedKeyframes(name, D, st, 0.3) });
      return `<div class="aav-note" style="animation:${name} ${D}s linear 0s both"><span class="aav-note-k">${k + 1}</span>${esc(s.note)}</div>`;
    })
    .join('\n');
  const lang = p.language ? `<span class="aav-chip">${esc(p.language)}</span>` : '';
  const html = `${p.title ? `<h2 class="aav-h" style="${anim('aav-rise', 0.05)}">${textNoBreak(p.title)}</h2>` : ''}
<div class="aav-code-wrap">
  <div class="aav-code" style="${anim('aav-pop', 0.1, 0.5)}">
    <div class="aav-code-head"><span class="aav-dots"><i></i><i></i><i></i></span><span class="aav-file">${esc(p.file)}</span>${lang}</div>
    <div class="aav-code-body">${rows}</div>
  </div>
  ${hasNotes ? `<div class="aav-notes">${notes}</div>` : ''}
</div>`;
  const css = `.${ctx.cls} .aav-code-wrap{flex:1;min-height:0;display:flex;flex-direction:${sideNotes ? 'row' : 'column'};gap:${ctx.u(32)};align-items:${sideNotes ? 'center' : 'stretch'}}
.${ctx.cls} .aav-code{width:${sideNotes ? '64%' : '100%'};font-size:${fs.toFixed(1)}px}
.${ctx.cls} .aav-notes{position:relative;${sideNotes ? 'flex:1;height:60%' : `height:${notesH.toFixed(1)}px`}}
${[...kf.values()].map((k) => k.css).join('\n')}`;
  return { html, css };
}
