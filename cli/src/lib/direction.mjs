import path from 'node:path';
import { countWords, readJson } from './util.mjs';
import { changeTimes } from './timing.mjs';
import { checkContrast } from './theme.mjs';
import { totalDuration } from './spec.mjs';
import { mediaKind } from './media.mjs';
import { clipSpan } from '../scenes/media-clip.mjs';

export function loadRules(kit) {
  const base = readJson(path.join(kit, 'direction', 'rules.json'));
  const cfg = readJson(path.join(kit, 'config.local.json')) ?? {};
  const overrides = cfg.direction?.overrides ?? {};
  const rules = {};
  for (const r of base.rules) rules[r.id] = { ...r, ...(overrides[r.id] ?? {}) };
  return { ...base, rules };
}

/** Itens de apoio (texto na tela) de uma cena, com o instante em que aparecem. */
function supportItems(scene) {
  const p = scene.props;
  switch (scene.type) {
    case 'BulletScene':
      return p.bullets.map((b) => (typeof b === 'string' ? { text: b } : b));
    case 'ResultScene':
      return (p.points ?? []).map((text) => ({ text }));
    case 'BeforeAfterScene':
      return [...p.before.points, ...p.after.points].map((text) => ({ text }));
    case 'UIDemoScene':
      return (p.highlights ?? []).filter((h) => h.label).map((h) => ({ text: h.label, at: h.at }));
    case 'MediaClipScene':
      return (p.notes ?? []).map((n) => ({ text: n.text, at: n.at }));
    default:
      return [];
  }
}

const FACTUAL = new Set(['BulletScene', 'CodeDiffScene', 'DiagramScene', 'DataFlowScene', 'BeforeAfterScene', 'ResultScene', 'UIDemoScene', 'MediaClipScene']);

/**
 * Aplica as regras medíveis dos guias de direção.
 * Cada problema traz a regra, o guia e a cena para o agente corrigir.
 */
export function lintDirection(spec, { kit, theme }) {
  const R = loadRules(kit);
  const rules = R.rules;
  const issues = [];
  const add = (id, scene, message, level) => {
    const r = rules[id];
    if (!r || r.level === 'off') return;
    issues.push({ rule: id, guide: `direction/${r.guide}`, level: level ?? r.level, scene: scene?.id ?? null, message });
  };
  const vertical = spec.format.preset === 'vertical';
  const evidence = new Map((spec.evidence ?? []).map((e) => [e.id, e]));
  const assets = new Map((spec.assets ?? []).map((a) => [a.id, a]));
  const last = spec.scenes.length - 1;

  spec.scenes.forEach((s, i) => {
    const p = s.props;
    const tr = s.transitionIn ?? 'cut';
    if (!R.transitions.vocabulary.includes(tr)) add('transition-vocabulary', s, `transição "${tr}" fora do vocabulário (${R.transitions.vocabulary.join(', ')})`);
    if (tr === 'fade' && !(i === 0 || i === last || s.chapter)) add('fade-placement', s, 'fade só na abertura, no fechamento ou em cena com chapter: true');
    if (i > 0 && tr !== 'cut' && tr !== 'fade') {
      const prev = spec.scenes[i - 1];
      if (prev.type === 'CodeDiffScene' && s.type === 'CodeDiffScene' && prev.props.file === p.file) {
        add('no-cut-mid-code', s, `transição "${tr}" no meio do mesmo arquivo de código (${p.file}); use cut`);
      }
    }
    // Duração e ritmo
    const dr = rules['scene-duration'];
    if (s.duration < dr.min || s.duration > dr.max) add('scene-duration', s, `cena com ${s.duration}s (faixa ${dr.min} a ${dr.max}s)`);
    const times = [...changeTimes(s), s.duration];
    let gap = 0;
    for (let k = 1; k < times.length; k++) gap = Math.max(gap, times[k] - times[k - 1]);
    // Gravação de tela já muda sozinha; o limite vale para print parado.
    const kindOf = (id) => mediaKind(assets.get(id)?.path ?? '');
    const playing = (s.type === 'UIDemoScene' && kindOf(p.media) === 'video') || (s.type === 'MediaClipScene' && ['video', 'audio'].includes(kindOf(p.media)));
    if (!playing && s.duration > rules['change-interval'].max && gap > rules['change-interval'].max) {
      add('change-interval', s, `${Math.round(gap * 10) / 10}s sem nada mudar na tela (máximo ${rules['change-interval'].max}s)`);
    }
    if (s.narration) {
      const nf = rules['narration-fits'];
      const wps = nf.wordsPerSecond[spec.meta.language] ?? 2.6;
      const need = countWords(s.narration) / wps + nf.breathSeconds;
      if (need > s.duration + 0.05) add('narration-fits', s, `narração precisa de ~${Math.round(need * 10) / 10}s e a cena tem ${s.duration}s`);
      if (/\b(e também|and also)\b/i.test(s.narration)) add('one-idea-per-scene', s, 'narração com "e também": separe em duas cenas');
    }
    // Texto
    const title = p.title;
    if (title && countWords(title) > rules['title-length'].max) add('title-length', s, `título com ${countWords(title)} palavras (máximo ${rules['title-length'].max})`);
    const items = supportItems(s);
    const perBlock = s.type === 'BeforeAfterScene' ? Math.max(p.before.points.length, p.after.points.length) : items.length;
    if (perBlock > rules['support-lines'].max) add('support-lines', s, `${perBlock} itens de apoio (máximo ${rules['support-lines'].max})`);
    const wr = rules['words-per-line'];
    for (const it of items) {
      const n = countWords(it.text);
      if (n > wr.max) add('words-per-line', s, `item com ${n} palavras: "${it.text.slice(0, 50)}" (máximo ${wr.max})`, 'error');
      else if (n > wr.target + 2) add('words-per-line', s, `item com ${n} palavras (alvo ${wr.target}): "${it.text.slice(0, 50)}"`);
    }
    if (s.type === 'DataFlowScene') {
      for (const n of p.nodes) if (countWords(n.label) > 4) add('words-per-line', s, `nó "${n.label}" com mais de 4 palavras`);
    }
    // Código
    if (s.type === 'CodeDiffScene') {
      const max = rules['code-lines-visible'].max;
      if (p.lines.length > max) add('code-lines-visible', s, `${p.lines.length} linhas de código (máximo ${max})`);
      const ll = vertical ? rules['code-line-length'].maxVertical : rules['code-line-length'].max;
      const longest = Math.max(...p.lines.map((l) => l.text.length));
      if (longest > ll) add('code-line-length', s, `linha de código com ${longest} caracteres (máximo ${ll}${vertical ? ' no vertical' : ''})`);
      const reveal = p.reveal ?? 'none';
      if (!R.effects.codeReveal.includes(reveal)) add('effect-vocabulary', s, `reveal "${reveal}" fora do vocabulário (${R.effects.codeReveal.join(', ')})`);
      for (const st of p.steps ?? []) {
        if (st.at >= s.duration) add('step-inside-scene', s, `passo em ${st.at}s depois do fim da cena (${s.duration}s)`);
        for (const ln of st.lines) if (ln > p.lines.length) add('step-inside-scene', s, `passo destaca a linha ${ln}, mas a cena tem ${p.lines.length}`);
      }
      const steps = p.steps ?? [];
      if (steps.length) {
        const tail = s.duration - Math.max(...steps.map((x) => x.at));
        const min = rules['no-cut-mid-code'].minTailSeconds;
        if (tail < min) add('no-cut-mid-code', s, `último destaque a ${Math.round(tail * 10) / 10}s do fim; deixe pelo menos ${min}s antes do corte`);
      }
    }
    if (s.type === 'DiagramScene') {
      const eff = p.effect ?? 'none';
      if (!R.effects.diagram.includes(eff)) add('effect-vocabulary', s, `effect "${eff}" fora do vocabulário (${R.effects.diagram.join(', ')})`);
    }
    if (s.type === 'UIDemoScene') {
      const kinds = R.effects.uiHighlight ?? ['click', 'box'];
      for (const h of p.highlights ?? []) {
        if (!kinds.includes(h.kind ?? 'click')) add('effect-vocabulary', s, `destaque "${h.kind}" fora do vocabulário (${kinds.join(', ')})`);
        if (h.at >= s.duration) add('step-inside-scene', s, `destaque em ${h.at}s depois do fim da cena (${s.duration}s)`);
        if (h.until !== undefined && h.until <= h.at) add('step-inside-scene', s, `destaque com until (${h.until}s) antes de at (${h.at}s)`);
      }
      for (const z of p.zoom ?? []) {
        if (z.at >= s.duration) add('step-inside-scene', s, `zoom em ${z.at}s depois do fim da cena (${s.duration}s)`);
        if (z.until !== undefined && z.until <= z.at) add('step-inside-scene', s, `zoom com until (${z.until}s) antes de at (${z.at}s)`);
      }
      const a = assets.get(p.media);
      if (a && a.provenance === 'captured' && a.simulated) {
        add('capture-provenance', s, `asset "${a.id}" diz provenance captured e simulated true ao mesmo tempo; captura real não é simulação`);
      } else if (a && a.provenance !== 'captured' && !a.simulated && !s.simulated) {
        add('capture-provenance', s, `UIDemoScene mostra "${a.id}" (provenance ${a.provenance}) como se fosse tela real; use eav capture ou marque o asset com simulated: true`);
      }
    }
    if (s.type === 'MediaClipScene') {
      const frames = R.effects.mediaFrame ?? ['auto', 'phone', 'window', 'none'];
      if (!frames.includes(p.frame ?? 'auto')) add('effect-vocabulary', s, `frame "${p.frame}" fora do vocabulário (${frames.join(', ')})`);
      for (const n of p.notes ?? []) if (n.at >= s.duration) add('step-inside-scene', s, `nota em ${n.at}s depois do fim da cena (${s.duration}s)`);
      const a = assets.get(p.media);
      const kind = kindOf(p.media);
      if (a && !s.simulated && !a.simulated) {
        if (a.provenance === 'generated') {
          add('media-provenance', s, `MediaClipScene mostra "${a.id}" (provenance generated) como se fosse mídia real; use mídia do usuário (eav ingest) ou marque simulated: true`);
        } else if (a.provenance === 'user' || a.provenance === 'downloaded') {
          if (!a.source?.sha256) add('media-provenance', s, `asset "${a.id}" sem source.sha256: ingira a mídia com eav ingest para registrar a origem`);
          if (a.provenance === 'downloaded' && (a.source?.rights !== 'confirmed' || !a.source?.url)) {
            add('media-provenance', s, `asset "${a.id}" foi baixado e precisa de source.url e source.rights "confirmed" (eav ingest <url> --rights-confirmed)`);
          }
        }
      } else if (a && a.simulated && a.provenance === 'captured') {
        add('capture-provenance', s, `asset "${a.id}" diz provenance captured e simulated true ao mesmo tempo; captura real não é simulação`);
      }
      const original = (p.audio ?? 'original') === 'original' && kind !== 'image' && a?.hasAudio !== false;
      if (original && s.narration && s.narration.trim()) {
        add('clip-audio-narration', s, 'a cena toca o áudio original do trecho e também tem narração; tire a narração daqui (explique na cena seguinte) ou use audio: "muted"');
      }
      if (kind !== 'image') {
        const len = clipSpan(s, a?.duration).length;
        const qmax = rules['quote-length']?.max ?? 20;
        if (len > qmax) add('quote-length', s, `trecho citado com ${Math.round(len * 10) / 10}s (máximo ${qmax}s): corte em trechos menores e explique entre eles`);
      }
      if (a?.simulated && !s.simulated) add('simulated-marked', s, `asset "${p.media}" é simulado; marque a cena com simulated: true (o selo aparece de qualquer forma)`, 'warning');
    }
    // Prova e simulação
    if (FACTUAL.has(s.type) && !s.simulated && !(s.evidenceIds ?? []).length) add('evidence-required', s, `cena ${s.type} sem evidenceIds`);
    const evs = (s.evidenceIds ?? []).map((id) => evidence.get(id)).filter(Boolean);
    if (evs.length && evs.every((e) => assets.get(e.ref.material)?.simulated)) {
      add('simulated-marked', s, 'a única evidência da cena é material simulado; ligue uma evidência real');
    }
    if (s.type === 'UIDemoScene' && assets.get(p.media)?.simulated && !s.simulated) {
      add('simulated-marked', s, `asset "${p.media}" é simulado; marque a cena com simulated: true (o selo aparece de qualquer forma)`, 'warning');
    }
    if (s.type === 'DiagramScene' && assets.get(p.asset)?.simulated && !s.simulated) {
      add('simulated-marked', s, `asset "${p.asset}" é simulado; marque a cena com simulated: true (o selo aparece de qualquer forma)`, 'warning');
    }
  });

  const total = totalDuration(spec);
  const recipe = R.recipes[spec.meta.recipe];
  if (!recipe) add('recipe-known', null, `formato "${spec.meta.recipe}" não está em direction/formats.md`);
  else if (total < recipe.min || total > recipe.max) add('total-duration', null, `vídeo com ${total}s; o formato ${spec.meta.recipe} pede ${recipe.min} a ${recipe.max}s`);
  if (spec.meta.draft) add('draft-reviewed', null, 'spec ainda é rascunho (meta.draft: true); revise roteiro e narração e remova draft');
  if (theme) {
    for (const c of checkContrast(theme, rules['contrast-aa'].min)) {
      if (!c.ok) add('contrast-aa', null, `contraste ${c.fg} sobre ${c.bg} é ${c.ratio}:1 (mínimo ${rules['contrast-aa'].min}:1)`);
    }
  }
  return {
    ok: !issues.some((x) => x.level === 'error'),
    errors: issues.filter((x) => x.level === 'error'),
    warnings: issues.filter((x) => x.level !== 'error'),
    totalSeconds: total,
  };
}
