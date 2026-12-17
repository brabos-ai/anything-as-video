import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, readJson, writeJson, writeText } from '../lib/util.mjs';

/**
 * Topic adapter: a theory or a question with no file behind it. The planning agent researches it
 * on the web and records each source with "eav source add" (url, title, the day it was read and a short
 * quote, checked against the page with --check). Every source becomes "web" evidence, and the
 * direction rules require a SourcesScene that lists the sources the video uses.
 */

const TOPIC_DIR = 'inputs/topic';
const today = () => new Date().toISOString().slice(0, 10);

export function sourcesFile(runDir) {
  return path.join(runDir, TOPIC_DIR, 'sources.json');
}

export function collectTopic({ question, runDir }) {
  const q = String(question).trim();
  if (q.length < 3) throw new EavError('--topic needs the question or theme in words.');
  writeText(path.join(runDir, TOPIC_DIR, 'question.md'), `# ${q}\n`);
  writeText(
    path.join(runDir, TOPIC_DIR, 'research.md'),
    [
      `# Research: ${q}`,
      '',
      'Notes of the planning session (skill eav-research). Write what each source says in your own words;',
      'record every source with: eav source add <run> <url> --title "..." --claim "..." --quote "..." --check',
      '',
      '## What the viewer should understand',
      '',
      '## Findings (each with its source id)',
      '',
      '## Where sources disagree',
      '',
    ].join('\n'),
  );
  writeJson(sourcesFile(runDir), { question: q, createdAt: new Date().toISOString(), sources: [] });
  const material = { id: 'topic', kind: 'topic', path: `${TOPIC_DIR}/question.md`, sources: `${TOPIC_DIR}/sources.json`, question: q, note: 'researched topic (adapter topic): sources come from eav source add' };
  return { question: q, material };
}

const DRAFT_TEXT = {
  'pt-BR': { opening: (q) => q, points: 'O que dizem as fontes', todo: 'Ponto a pesquisar', sources: 'Fontes', sourcesNarration: 'Estas são as fontes.', closing: 'Esse é o resumo.', summary: 'Resumo' },
  'en-US': { opening: (q) => q, points: 'What the sources say', todo: 'Point to research', sources: 'Sources', sourcesNarration: 'These are the sources.', closing: 'That is the summary.', summary: 'Summary' },
};

/** Evidence entries from the recorded sources. */
export function sourceEvidence(sources) {
  return sources.map((s) => ({ id: `ev-${s.id}`, type: 'web', claim: s.claim ?? s.title, ref: { url: s.url, label: s.title, accessed: s.accessed, ...(s.quote ? { quote: s.quote } : {}) } }));
}

/** Draft for a topic: the question, the points (placeholders until research) and the sources. */
export function topicDraft({ title, language, collected, sources = [] }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const evidence = sourceEvidence(sources);
  const scenes = [{ id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: T.opening(collected.question), props: { title, subtitle: collected.question.slice(0, 90) } }];
  scenes.push({ id: 'points', type: 'BulletScene', duration: 10, narration: T.todo, evidenceIds: evidence.slice(0, 3).map((e) => e.id), props: { title: T.points, bullets: evidence.length ? evidence.slice(0, 3).map((e) => e.claim.split(/\s+/).slice(0, 8).join(' ')) : [T.todo] } });
  if (evidence.length) scenes.push({ id: 'sources', type: 'SourcesScene', duration: 6, narration: T.sourcesNarration, evidenceIds: evidence.slice(0, 6).map((e) => e.id), props: { title: T.sources, items: evidence.slice(0, 6).map((e) => ({ evidence: e.id })) } });
  scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: evidence.slice(0, 1).map((e) => e.id), props: { title: T.summary, points: [T.todo] } });
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'explainer', recipeReason: 'topic adapter draft: question, researched points and cited sources', draft: true, createdAt: new Date().toISOString(), sources: [{ kind: 'topic', ref: `${TOPIC_DIR}/question.md` }] },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes,
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"' };

/** Visible text of an HTML page, enough to look for a quote. */
export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

const fold = (s) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’´`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();

/** True when the quote appears in the page text (ignoring case, accents, quote marks and spacing). */
export function quoteInText(quote, text) {
  const q = fold(quote).replace(/^["']|["']$/g, '').replace(/\.{3}|…/g, '\u0000');
  const t = fold(text);
  // "..." in the quote marks a cut: every piece must appear, in order.
  let from = 0;
  for (const piece of q.split('\u0000').map((p) => p.trim()).filter(Boolean)) {
    const at = t.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return true;
}

export async function fetchPageText(url, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': 'everything-as-video (source check)', accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' } });
    const body = await res.text();
    const type = res.headers.get('content-type') ?? '';
    return { ok: res.ok, status: res.status, text: /html|xml/i.test(type) || /^\s*</.test(body) ? htmlToText(body) : body.replace(/\s+/g, ' ') };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Records a web source in the run: inputs/topic/sources.json, a "web" claim in analysis.json and,
 * when the spec exists, a "web" evidence entry (and an item in its SourcesScene, if there is one).
 */
export async function addSource({ runDir, url, title, claim, quote, accessed, check = false, fetchText = fetchPageText }) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new EavError(`Not a web address: ${url}`);
  }
  if (u.protocol !== 'https:') throw new EavError('Sources need an https address.');
  if (u.username || u.password) throw new EavError('The address carries a user or password; use the public address of the page.');
  const clean = `${u.protocol}//${u.host}${u.pathname}${u.search}`;
  if (!title?.trim()) throw new EavError('Pass --title with the name of the page or document.');
  if (quote && quote.length > 400) throw new EavError('--quote is too long (400 characters at most): quote only the sentence that supports the claim.');
  const day = accessed ?? today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new EavError('--accessed must be YYYY-MM-DD.');
  let verified = null;
  let checkNote = null;
  if (check) {
    if (!quote) throw new EavError('--check needs --quote (the sentence to look for on the page).');
    const page = await fetchText(clean);
    if (!page.ok) throw new EavError(`Could not read the page to check the quote (HTTP ${page.status}).`, { hint: 'Check the address, or record the source without --check and say so in research.md.' });
    verified = quoteInText(quote, page.text);
    if (!verified) throw new EavError('The quote was not found on the page.', { hint: 'Copy the sentence exactly as the page shows it (use ... for a cut), or record it without --check.' });
    checkNote = `quote found on the page on ${today()}`;
  }
  const file = sourcesFile(runDir);
  const data = readJson(file) ?? { question: null, createdAt: new Date().toISOString(), sources: [] };
  const existing = data.sources.find((s) => s.url === clean);
  const id = existing?.id ?? `src-${data.sources.length + 1}`;
  const entry = { id, url: clean, title: title.trim(), accessed: day, ...(claim ? { claim: claim.trim() } : {}), ...(quote ? { quote: quote.trim() } : {}), verified, ...(checkNote ? { checkNote } : {}) };
  data.sources = existing ? data.sources.map((s) => (s.id === id ? entry : s)) : [...data.sources, entry];
  writeJson(file, data);

  const analysisFile = path.join(runDir, 'analysis.json');
  const analysis = readJson(analysisFile);
  if (analysis) {
    const c = { id, type: 'web', statement: entry.claim ?? entry.title, confidence: verified ? 'high' : 'medium', refs: [{ url: clean, label: entry.title, accessed: day, ...(entry.quote ? { quote: entry.quote } : {}) }] };
    analysis.claims = [...(analysis.claims ?? []).filter((x) => x.id !== id), c];
    writeJson(analysisFile, analysis);
  }
  const specFile = path.join(runDir, 'video.spec.json');
  let inSpec = false;
  if (exists(specFile)) {
    const spec = readJson(specFile);
    const [ev] = sourceEvidence([entry]);
    spec.evidence = [...(spec.evidence ?? []).filter((e) => e.id !== ev.id), ev];
    let scene = spec.scenes.find((s) => s.type === 'SourcesScene');
    if (!scene && (spec.meta?.sources ?? []).some((x) => x.kind === 'topic')) {
      const T = DRAFT_TEXT[spec.meta.language] ?? DRAFT_TEXT['en-US'];
      scene = { id: 'sources', type: 'SourcesScene', duration: 6, narration: T.sourcesNarration, evidenceIds: [ev.id], props: { title: T.sources, items: [] } };
      const closing = spec.scenes.findIndex((s) => s.type === 'ResultScene');
      spec.scenes.splice(closing >= 0 ? closing : spec.scenes.length, 0, scene);
    }
    if (scene && !(scene.evidenceIds ?? []).includes(ev.id) && scene.props.items.length < 6) scene.evidenceIds = [...(scene.evidenceIds ?? []), ev.id];
    if (scene && !scene.props.items.some((it) => it.evidence === ev.id) && scene.props.items.length < 6) scene.props.items.push({ evidence: ev.id });
    writeJson(specFile, spec);
    inSpec = true;
  }
  return { source: entry, sources: data.sources.length, inSpec, updated: Boolean(existing) };
}

export function listSources(runDir) {
  const data = readJson(sourcesFile(runDir));
  if (!data) throw new EavError(`No sources in this run (${path.relative(process.cwd(), sourcesFile(runDir))}).`, { hint: 'Create the run with eav plan --topic, or add one with eav source add.' });
  return data;
}

export const hasTopic = (runDir) => fs.existsSync(sourcesFile(runDir));
