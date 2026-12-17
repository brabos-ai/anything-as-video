/** Instantes (relativos à cena, em segundos) em que cada parte aparece. Usado pelo compose e pelo lint de ritmo. */

const r2 = (x) => Math.round(x * 100) / 100;

export function bulletTimes(scene) {
  const items = scene.props.bullets;
  const span = Math.max(0.8, Math.min(2.2, (scene.duration - 1.6) / Math.max(1, items.length)));
  return items.map((b, i) => (typeof b === 'object' && b.at !== undefined ? b.at : r2(0.5 + i * span)));
}

export function nodeTimes(scene) {
  const nodes = scene.props.nodes;
  const span = Math.max(0.6, Math.min(2.4, (scene.duration - 1.6) / Math.max(1, nodes.length)));
  return nodes.map((n, i) => (n.at !== undefined ? n.at : r2(0.4 + i * span)));
}

export function pointTimes(scene, points) {
  const span = Math.max(0.5, Math.min(1.4, (scene.duration - 2) / Math.max(1, points.length)));
  return points.map((_, i) => r2(0.7 + i * span));
}

export function afterTime(scene) {
  return scene.props.afterAt ?? r2(scene.duration * 0.45);
}

export function changeTimes(scene) {
  const p = scene.props;
  const t = [0];
  switch (scene.type) {
    case 'TitleScene':
      t.push(0.6);
      break;
    case 'BulletScene':
      t.push(...bulletTimes(scene));
      break;
    case 'CodeDiffScene':
      t.push(...(p.steps ?? []).map((s) => s.at));
      break;
    case 'DataFlowScene':
      t.push(...nodeTimes(scene));
      break;
    case 'BeforeAfterScene':
      t.push(afterTime(scene));
      break;
    case 'ResultScene':
      t.push(...pointTimes(scene, p.points ?? []));
      break;
    case 'DiagramScene':
      if (p.effect === 'zoom-in') t.push(r2(scene.duration * 0.45));
      break;
    case 'UIDemoScene':
      for (const h of p.highlights ?? []) t.push(h.at, ...(h.until !== undefined ? [h.until] : []));
      for (const z of p.zoom ?? []) t.push(z.at, ...(z.until !== undefined ? [z.until] : []));
      break;
    case 'MediaClipScene':
      for (const n of p.notes ?? []) t.push(n.at);
      break;
  }
  return [...new Set(t.filter((x) => x <= scene.duration))].sort((a, b) => a - b);
}

/** Frases da narração, cada uma já quebrada em blocos de legenda de no máximo ~12 palavras. */
export function narrationSentences(narration, { maxWords = 12 } = {}) {
  const text = (narration ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const sentences = text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text];
  const out = [];
  for (const s of sentences) {
    const words = s.trim().split(' ').filter(Boolean);
    if (!words.length) continue;
    const parts = Math.ceil(words.length / maxWords);
    const per = Math.ceil(words.length / parts);
    const chunks = [];
    for (let i = 0; i < words.length; i += per) chunks.push(words.slice(i, i + per).join(' '));
    out.push({ text: words.join(' '), chunks });
  }
  return out;
}

/** Blocos de legenda da narração, em ordem. */
export function narrationChunks(narration, opts = {}) {
  return narrationSentences(narration, opts).flatMap((s) => s.chunks);
}

/**
 * Legendas da cena. Com voz, usa os tempos reais de cada bloco falado (scene.voiceCues).
 * Sem voz, divide o tempo da cena pelo número de palavras.
 */
export function captionCues(scene, opts = {}) {
  // Trecho com o áudio original e sem narração: a legenda é a transcrição do próprio trecho.
  if (scene.type === 'MediaClipScene' && !scene.narration && (scene.props.audio ?? 'original') === 'original' && scene.props.transcript?.length) {
    const out = [];
    for (const c of scene.props.transcript) {
      if (!(c.start < scene.duration && c.end > c.start)) continue;
      const chunks = narrationChunks(c.text, opts);
      const words = chunks.reduce((n, x) => n + x.split(' ').length, 0) || 1;
      const end = Math.min(scene.duration, c.end);
      let t = Math.max(0, c.start);
      for (const x of chunks) {
        const d = ((end - Math.max(0, c.start)) * x.split(' ').length) / words;
        out.push({ start: r2(t), end: r2(t + d), text: x });
        t += d;
      }
    }
    return out;
  }
  if (Array.isArray(scene.voiceCues)) return scene.voiceCues.map((c) => ({ start: r2(c.start), end: r2(c.end), text: c.text }));
  const chunks = narrationChunks(scene.narration, opts);
  if (!chunks.length) return [];
  const total = chunks.reduce((n, c) => n + c.split(' ').length, 0);
  const start = 0.2;
  const usable = Math.max(0.5, scene.duration - start - 0.3);
  let t = start;
  return chunks.map((c) => {
    const d = (c.split(' ').length / total) * usable;
    const cue = { start: r2(t), end: r2(t + d), text: c };
    t += d;
    return cue;
  });
}
