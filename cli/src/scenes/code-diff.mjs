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
  // Notas ao lado só quando as linhas são curtas; com linhas longas o código usa a largura toda
  // e as notas vão para baixo, para a fonte não encolher.
  const sideNotes = hasNotes && !ctx.vertical && ctx.W / ctx.H > 1.2 && longest <= 46;
  const codeW = sideNotes ? area.w * 0.64 : area.w;
  const titleH = (p.title ? 92 : 0) * ctx.unit;
  const headH = 64 * ctx.unit;
  const notesH = hasNotes && !sideNotes ? 190 * ctx.unit : 0;
  const availH = area.h - titleH - headH - notesH - 40 * ctx.unit;
  // Linhas longas quebram (como no "wrap" do GitHub) em vez de encolher a fonte do bloco todo.
  const wrapCols = Math.min(longest, ctx.vertical ? 44 : 64);
  const visualRows = p.lines.reduce((a, l) => a + Math.max(1, Math.ceil(l.text.length / wrapCols)), 0);
  const byWidth = (codeW - 40 * ctx.unit) / (0.61 * (wrapCols + 7));
  const byHeight = availH / (visualRows * 1.55);
  const fs = Math.max(12, Math.min(40 * ctx.unit, byWidth, byHeight));

  // Estado de cada linha em cada passo: n (normal), h (destacada), d (esmaecida)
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
      return `<div class="eav-line eav-${l.type}" style="${reveal ? anim('eav-fade', 0.3 + i * 0.08, 0.35) : ''}"><div class="eav-hl" style="${anims.hl}"></div><div class="eav-line-in" style="${anims.txt}"><span class="eav-num">${num}</span><span class="eav-mark">${mark}</span><code>${tokensHtml(ctx.code?.[i], l.text)}</code></div></div>`;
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
      return `<div class="eav-note" style="animation:${name} ${D}s linear 0s both"><span class="eav-note-k">${k + 1}</span>${esc(s.note)}</div>`;
    })
    .join('\n');
  const lang = p.language ? `<span class="eav-chip">${esc(p.language)}</span>` : '';
  const html = `${p.title ? `<h2 class="eav-h" style="${anim('eav-rise', 0.05)}">${textNoBreak(p.title)}</h2>` : ''}
<div class="eav-code-wrap">
  <div class="eav-code" style="${anim('eav-pop', 0.1, 0.5)}">
    <div class="eav-code-head"><span class="eav-dots"><i></i><i></i><i></i></span><span class="eav-file">${esc(p.file)}</span>${lang}</div>
    <div class="eav-code-body">${rows}</div>
  </div>
  ${hasNotes ? `<div class="eav-notes">${notes}</div>` : ''}
</div>`;
  const css = `.${ctx.cls} .eav-code-wrap{flex:1;min-height:0;display:flex;flex-direction:${sideNotes ? 'row' : 'column'};gap:${ctx.u(32)};align-items:${sideNotes ? 'center' : 'stretch'}}
.${ctx.cls} .eav-code{width:${sideNotes ? '64%' : '100%'};font-size:${fs.toFixed(1)}px}
.${ctx.cls} .eav-notes{position:relative;${sideNotes ? 'flex:1;height:60%' : `height:${notesH.toFixed(1)}px`}}
${[...kf.values()].map((k) => k.css).join('\n')}`;
  return { html, css };
}
