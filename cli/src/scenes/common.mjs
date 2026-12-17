import { escapeHtml } from '../lib/util.mjs';

export const esc = escapeHtml;

/** Escapa e impede a quebra de linha no hífen de palavras como "e-mail" (o navegador quebraria em "e-" / "mail"). */
export function textNoBreak(s) {
  return esc(s).replace(/[^\s<>]+-[^\s<>]+/g, (w) => `<span style="white-space:nowrap">${w}</span>`);
}

/** Animação CSS com atraso relativo ao início da cena (o HyperFrames usa tempo local do clipe). */
export function anim(name, delay = 0, dur = 0.6, easing = 'cubic-bezier(.2,.7,.2,1)') {
  return `animation:${name} ${dur}s ${easing} ${Math.max(0, delay).toFixed(2)}s both`;
}

/**
 * Keyframes com valores que mudam em instantes dados (s), com rampa curta.
 * states: [{ at, props: {opacity: 1, ...} }], o primeiro em at 0.
 */
export function timedKeyframes(name, duration, states, ramp = 0.3) {
  const pct = (t) => Math.min(100, Math.max(0, (t / duration) * 100));
  const fmt = (p) => Object.entries(p).map(([k, v]) => `${k}:${v}`).join(';');
  const frames = [[0, states[0].props]];
  let lastPct = 0;
  for (let i = 1; i < states.length; i++) {
    const a = Math.max(lastPct, pct(states[i].at));
    const b = Math.max(a + 0.01, pct(states[i].at + ramp));
    frames.push([a, states[i - 1].props], [Math.min(100, b), states[i].props]);
    lastPct = Math.min(100, b);
  }
  frames.push([100, states[states.length - 1].props]);
  const body = frames.map(([p, props]) => `${p.toFixed(2)}%{${fmt(props)}}`).join('');
  return `@keyframes ${name}{${body}}`;
}

export function sceneTitle(text, ctx, delay = 0.1) {
  if (!text) return '';
  return `<h2 class="eav-h" style="${anim('eav-rise', delay)}">${textNoBreak(text)}</h2>`;
}
