/**
 * 3D transforms on a background element that also moves or scales: Chromium composites it, and the
 * zoom comes out blurry, which the CLI cannot fix (see bg-zoom.mjs). Which element gets which
 * declaration is a matter of selectors, cascade, var() and @media, so the browser answers: the
 * background is loaded at each size of the video and every transform declaration is copied into a
 * custom property, which the browser cascades and resolves like any other. Chromium is only started for
 * a background that has such keyframes and writes a 3D value, or a var(), in a transform declaration.
 */
import { animatesTransform, effectiveBackground, is3dTransform, renderBackground, transformDeclarations } from './background.mjs';
import { browserExecutable, loadPlaywright, resolveEngine } from './engine.mjs';

const MARKERS = ['transform', 'translate', 'rotate', 'scale'];

const suspicious = (bg) => animatesTransform(bg) && transformDeclarations(bg).some((d) => is3dTransform(d.prop, d.value) || /var\s*\(/i.test(d.value));

function alternative(prop, value) {
  if (/rotate[xy]\s*\(/i.test(value)) return 'scaleX() or scaleY() for a flip';
  if (/rotate(3d|z)\s*\(/i.test(value) || prop === 'rotate') return 'rotate(<angle>)';
  if (/matrix3d\s*\(/i.test(value)) return 'matrix() or translate(), rotate() and scale()';
  if (/scale(3d|z)\s*\(/i.test(value) || prop === 'scale') return 'scale(<x>, <y>)';
  return 'translate(<x>, <y>) with scale() for the depth';
}

/** Runs inside the page: the transform declarations in effect on every element and pseudo-element that moves. */
function probe(markers) {
  const layer = document.querySelector('.aav-agent-bg');
  let usesVar = false;
  const mark = (style) => {
    for (const prop of markers) {
      const value = style.getPropertyValue(prop);
      if (!value) continue;
      if (/var\s*\(|\\/i.test(value)) usesVar = true;
      style.setProperty(`--aav-3d-${prop}`, /^(initial|unset|revert|revert-layer)$/.test(value) ? 'none' : value, style.getPropertyPriority(prop));
    }
  };
  // getKeyframes() leaves custom properties out, so their offsets come from the rules
  const offsets = new Set([0, 1]);
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.keyText) for (const key of rule.keyText.split(',')) offsets.add(parseFloat(key) / 100);
      if (rule.style) mark(rule.style);
      if (rule.cssRules?.length) walk(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules);
  for (const el of layer.querySelectorAll('[style]')) mark(el.style);

  const animations = document.getAnimations().filter((a) => a.effect?.target && layer.contains(a.effect.target));
  const targets = new Map();
  for (const a of animations) {
    if (!a.effect.getKeyframes().some((frame) => markers.some((p) => p in frame))) continue;
    const { target, pseudoElement } = a.effect;
    if (!targets.has(target)) targets.set(target, new Set());
    targets.get(target).add(pseudoElement);
  }
  const describe = (el, pseudo) => {
    if (el === layer) return `:root${pseudo ?? ''}`;
    const attr = (name) => (el.getAttribute(name) ? ` ${name}="${el.getAttribute(name).replace(/s0-bg-/g, '')}"` : '');
    return `<${el.localName}${attr('id')}${attr('class')}>${pseudo ?? ''}`;
  };
  const found = [];
  const note = (el, pseudo, prop, value) => {
    if (value && value !== 'none') found.push({ element: describe(el, pseudo), prop, value: value.trim() });
  };
  const each = (read) => {
    for (const [el, pseudos] of targets) for (const pseudo of pseudos) read(el, pseudo);
  };
  const readStyles = () =>
    each((el, pseudo) => {
      const style = getComputedStyle(el, pseudo);
      for (const prop of markers) note(el, pseudo, prop, style.getPropertyValue(`--aav-3d-${prop}`));
    });

  // the keyframes as written
  for (const a of animations) {
    const { target, pseudoElement } = a.effect;
    if (!targets.get(target)?.has(pseudoElement)) continue;
    for (const frame of a.effect.getKeyframes()) for (const prop of markers) if (prop in frame) note(target, pseudoElement, prop, String(frame[prop]));
  }
  // at rest, then at every keyframe offset: all animations together and, with var() around, one at a time
  for (const a of animations) {
    for (const frame of a.effect.getKeyframes()) offsets.add(frame.computedOffset);
    a.effect.updateTiming({ delay: 0, endDelay: 0, duration: 1000, iterations: 1, iterationStart: 0, direction: 'normal', easing: 'linear', fill: 'both' });
    a.cancel();
  }
  readStyles();
  for (const group of [animations, ...(usesVar ? animations.map((a) => [a]) : [])]) {
    for (const offset of offsets) {
      for (const a of group) {
        a.pause();
        a.currentTime = offset * 1000;
      }
      readStyles();
    }
    for (const a of group) a.cancel();
  }
  return found;
}

async function find3d(browser, bg, { width, height }) {
  const { css, html } = renderBackground(bg, { cls: 's0', colors: {} });
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    await page.route('**/*', (route) => route.abort());
    const reset = `:where(*),:where(*)::before,:where(*)::after{${MARKERS.map((p) => `--aav-3d-${p}:none`).join(';')}}`;
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${reset}
html,body{margin:0}#root{position:relative;width:${width}px;height:${height}px}
${css}</style><div id="root"><div class="clip aav-scene s0">${html}</div></div>`);
    return (await page.evaluate(probe, MARKERS)).filter((f) => is3dTransform(f.prop, f.value));
  } finally {
    await page.close();
  }
}

/**
 * Errors for 3D transforms on moving background elements, over the sizes in `formats`.
 * Returns [{ code, path, message }]; without a browser, a background that needs the check is refused.
 */
export async function background3dErrors(spec, { formats, engine = resolveEngine() }) {
  const backgrounds = new Map();
  for (const [i, scene] of spec.scenes.entries()) {
    const bg = effectiveBackground(spec, scene);
    if (!bg || !(bg.css || bg.svg) || !suspicious(bg)) continue;
    if (!backgrounds.has(bg)) backgrounds.set(bg, { path: bg === scene.background ? `/scenes/${i}/background` : '/background', scenes: [] });
    backgrounds.get(bg).scenes.push(scene.id);
  }
  if (!backgrounds.size) return [];
  const where = (info) => `scene ${info.scenes.join(', ')}: ${info.path === '/background' ? 'the video background' : 'background'}`;
  const unchecked = (reason) =>
    [...backgrounds.values()].map((info) => ({
      code: 'background-3d-unchecked',
      path: info.path,
      message: `${where(info)}: a moving or zooming background with 3D or var() transforms can only be checked in Chromium, and ${reason}; run "aav setup", or write the transforms in 2D without var()`,
    }));
  const executable = engine && browserExecutable(engine);
  if (!executable) return unchecked('it was not found');
  let browser;
  try {
    const pw = await loadPlaywright(engine);
    browser = await pw.chromium.launch({ executablePath: executable, args: ['--no-sandbox', '--disable-gpu'] });
    const errors = [];
    const sizes = new Map(formats.map((f) => [`${f.width}x${f.height}`, f]));
    for (const [bg, info] of backgrounds) {
      const seen = new Map();
      for (const size of sizes.values()) for (const f of await find3d(browser, bg, size)) seen.set(`${f.element}|${f.prop}`, f);
      for (const f of seen.values()) {
        errors.push({
          code: 'background-3d-zoom',
          path: info.path,
          message: `${where(info)}: 3D transform "${f.prop}: ${f.value}" on ${f.element}, which has a transform, translate, rotate or scale animation; the zoom would come out blurry. Write it in 2D: ${alternative(f.prop, f.value)}`,
        });
      }
    }
    return errors;
  } catch (err) {
    return unchecked(`it failed (${err.message.split('\n')[0]})`);
  } finally {
    await browser?.close();
  }
}
