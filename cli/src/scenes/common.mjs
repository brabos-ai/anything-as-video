import { escapeHtml } from '../lib/util.mjs';

export const esc = escapeHtml;

/** Escapes and prevents line breaks at the hyphen in words like "e-mail" (the browser would break it into "e-" / "mail"). */
export function textNoBreak(s) {
  // keep "signup-validation" on one line, but let a path break after a slash so it never runs past its box
  return esc(s).replace(/[^\s<>]+-[^\s<>]+/g, (w) =>
    w
      .split(/(?<=[^/]\/)(?=.)/)
      .map((part) => `<span style="white-space:nowrap">${part}</span>`)
      .join('<wbr>'),
  );
}

/** Longest run of characters a line can't break inside (see textNoBreak). */
export function longestUnbreakable(s) {
  return Math.max(0, ...String(s ?? '').split(/\s+|(?<=[^/\s]\/)/).map((w) => w.length));
}

/** CSS animation with a delay relative to the start of the scene (HyperFrames uses the clip's local time). */
export function anim(name, delay = 0, dur = 0.6, easing = 'cubic-bezier(.2,.7,.2,1)') {
  return `animation:${name} ${dur}s ${easing} ${Math.max(0, delay).toFixed(2)}s both`;
}

/**
 * Keyframes with values that change at given times (s), with a short ramp.
 * states: [{ at, props: {opacity: 1, ...} }], the first one at 0.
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
