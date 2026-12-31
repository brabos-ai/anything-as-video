/**
 * Sharp zoom in agent backgrounds. Chromium draws an element with a transform animation as its own
 * compositor layer, and inside the background layer it keeps the size it was first drawn at, so a shape
 * that grows is upscaled pixels. The script below goes into a composition whose background animates
 * transform, translate, rotate or scale: at each HyperFrames seek it reads what the browser computes for
 * the background's animations at that instant, cancels them and writes the values as plain styles. Nothing
 * is left to composite, so every frame is drawn at its true size. It is the CLI's own script: the
 * background itself still carries none.
 */

/** Runs inside the composition. Self-contained: it is written into the page as source. */
function sharpBackgroundZoom() {
  const MOVES = ['transform', 'translate', 'rotate', 'scale'];
  const SKIP = ['offset', 'computedOffset', 'easing', 'composite'];
  const layerOf = (a) => (a instanceof CSSAnimation ? a.effect?.target?.closest('.aav-agent-bg') : null);
  const moves = (a) => a.effect.getKeyframes().some((frame) => MOVES.some((p) => p in frame));
  const cssName = (p) => (p.startsWith('--') ? p : p === 'cssOffset' ? 'offset' : p === 'cssFloat' ? 'float' : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
  const zoomed = new Set();
  const managed = new Set();
  const sheet = document.head.appendChild(document.createElement('style'));
  let serial = 0;

  // What an animation sets. getKeyframes() leaves custom properties out, so the @keyframes rules are read too.
  function propertiesOf(a) {
    const names = new Set();
    for (const frame of a.effect.getKeyframes()) for (const p of Object.keys(frame)) if (!SKIP.includes(p)) names.add(cssName(p));
    const read = (rules) => {
      for (const rule of rules) {
        if (rule instanceof CSSKeyframesRule) {
          if (rule.name !== a.animationName) continue;
          for (const frame of rule.cssRules) for (const name of frame.style) if (!name.startsWith('animation-')) names.add(name);
        } else if (rule.cssRules) read(rule.cssRules);
      }
    };
    for (const s of document.styleSheets) read(s.cssRules);
    return names;
  }

  // A background that moves or scales something: all its animations are handled here, since a layer
  // anywhere inside a growing element (will-change, an opacity pulse) would be upscaled with it.
  function adopt() {
    const found = document.getAnimations().filter(layerOf);
    for (const a of found) {
      const layer = layerOf(a);
      if (zoomed.has(layer) || !moves(a)) continue;
      zoomed.add(layer);
      layer.setAttribute('data-aav-still', '');
      // the agent's own will-change on an inline style; the stylesheet rule below covers the rest
      for (const el of layer.querySelectorAll('*')) if (el.style?.willChange) el.style.setProperty('will-change', 'auto', 'important');
    }
    for (const a of found) {
      if (!zoomed.has(layerOf(a))) continue;
      managed.add(a);
      if (!moves(a)) continue;
      flatten(a.effect);
    }
  }

  // :root, html or body moves: the layer's own will-change would keep its first raster scale. The layer loses
  // it and a box around it takes it, so what Chromium composites anyway (a still 3D transform) is still drawn
  // once, and two renders stay the same. It runs once, before anything is read: moving an element restarts
  // its animations.
  function holdRaster() {
    for (const a of document.getAnimations().filter(layerOf)) {
      const layer = layerOf(a);
      if (a.effect.pseudoElement || a.effect.target !== layer || layer.style.willChange === 'auto' || !moves(a)) continue;
      const box = document.createElement('div');
      // the class the background contrast check knows as a layer's parent
      box.className = 'aav-bg-tr';
      box.style.cssText = 'position:absolute;inset:0;z-index:0;pointer-events:none;will-change:transform';
      layer.replaceWith(box);
      box.append(layer);
      layer.style.setProperty('will-change', 'auto', 'important');
    }
  }

  // backface-visibility:hidden alone makes a layer too; a 2D element has no back face to hide
  function flatten({ target, pseudoElement }) {
    target.setAttribute(pseudoElement ? `data-aav-flat-${pseudoElement.slice(2)}` : 'data-aav-flat', '');
    if (pseudoElement) return;
    for (const el of [target, ...target.querySelectorAll('*')]) if (el.style?.backfaceVisibility) el.style.setProperty('backface-visibility', 'visible', 'important');
  }

  // in a layer, !important beats the background's own !important rules
  const still = document.head.appendChild(document.createElement('style'));
  still.textContent = '@layer aav-still{[data-aav-still] *,[data-aav-still]::before,[data-aav-still]::after,[data-aav-still] *::before,[data-aav-still] *::after{will-change:auto !important}'
    + '[data-aav-flat],[data-aav-flat] *,[data-aav-flat]::before,[data-aav-flat]::after,[data-aav-flat] *::before,[data-aav-flat] *::after,[data-aav-flat-before]::before,[data-aav-flat-after]::after{backface-visibility:visible !important}}';
  holdRaster();
  adopt();

  window.addEventListener('hf-seek', (event) => {
    // without the last values first, so that nothing computed depends on the previous seek
    sheet.textContent = '';
    // HyperFrames finds no running animation on the layer (:root, html or body), so it writes its own inline
    // animation-delay there for the time; with currentTime below, that would count the time twice. The layer's
    // inline style is the CLI's: removing the longhand leaves the delay the background's CSS declares.
    for (const layer of zoomed) layer.style.removeProperty('animation-delay');
    adopt();
    // every animation goes to the scene's time first, then the values are read, then they are all cancelled
    for (const a of managed) {
      const start = Number(a.effect.target.closest('.aav-scene')?.dataset.start ?? 0);
      a.pause();
      a.currentTime = Math.max(0, event.detail.time - start) * 1000;
    }
    const targets = new Map();
    for (const a of managed) {
      const { target, pseudoElement } = a.effect;
      if (!targets.has(target)) targets.set(target, new Map());
      const byPseudo = targets.get(target);
      if (!byPseudo.has(pseudoElement)) byPseudo.set(pseudoElement, new Set());
      for (const name of propertiesOf(a)) byPseudo.get(pseudoElement).add(name);
    }
    const values = [];
    for (const [target, byPseudo] of targets) {
      for (const [pseudo, names] of byPseudo) {
        const style = getComputedStyle(target, pseudo);
        values.push([target, pseudo, [...[...names].map((n) => [n, style.getPropertyValue(n)]), ['transition', 'none']]]);
      }
    }
    for (const a of managed) a.cancel();
    // (an empty value is a custom property not set yet: leave it unset, so that var() takes its fallback)
    // Rules, not inline styles: <use> copies the inline style of what it points at, and a copy was not
    // animated (the background's selectors do not reach into it). "#root " keeps these out of the copies too.
    const rules = values.map(([target, pseudo, pairs]) => {
      if (!target.hasAttribute('data-aav-an')) target.setAttribute('data-aav-an', String(++serial));
      return `#root [data-aav-an="${target.getAttribute('data-aav-an')}"]${pseudo ?? ''}{${pairs.filter(([, v]) => v !== '').map(([n, v]) => `${n}:${v} !important`).join(';')}}`;
    });
    sheet.textContent = rules.join('\n');
  });
}

/** The script element of a composition; the same bytes on every system (the segment keys hash it). */
export const SHARP_ZOOM_SCRIPT = `<script data-aav-sharp-zoom>(${String(sharpBackgroundZoom).replace(/\r\n/g, '\n')})();</script>`;
