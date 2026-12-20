import fs from 'node:fs';
import path from 'node:path';
import { writeJson, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';
import { convertDocument } from '../lib/docs.mjs';
import { chartColumns, makeTable, parseDelimited, parseMarkdownTables, parseNumber } from '../lib/tables.mjs';

/**
 * Document and spreadsheet adapter: PDF, Word, PowerPoint and Excel become Markdown through MarkItDown
 * (aav setup --docs); CSV and TSV are read directly. Every table becomes data in tables.json, which
 * ChartScene points to so its numbers can be checked against the file.
 */

export const DOC_EXT = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.xls', '.csv', '.tsv']);
export const isDocument = (file) => DOC_EXT.has(path.extname(file).toLowerCase());

const r2 = (x) => Math.round(x * 100) / 100;

/** Headings of the Markdown (what the document is about), without table rows. */
export function outline(md, max = 12) {
  return md
    .split(/\r?\n/)
    .map((l) => l.match(/^#{1,3}\s+(.+?)\s*#*$/)?.[1])
    .filter(Boolean)
    .map((h) => h.replace(/[*_`]/g, '').trim())
    .filter((h) => h.length > 1 && h.length < 120)
    .slice(0, max);
}

function tableClaim(id, rel, t, k) {
  const cols = chartColumns(t);
  if (!cols) return null;
  const li = t.columns.indexOf(cols.label);
  const vi = t.columns.indexOf(cols.value);
  const rows = t.rows.map((r) => ({ label: r[li], value: parseNumber(r[vi]) })).filter((r) => r.label && r.value !== null);
  if (!rows.length) return null;
  const top = rows.reduce((a, b) => (b.value > a.value ? b : a));
  const low = rows.reduce((a, b) => (b.value < a.value ? b : a));
  return {
    id: `${id}-t${k + 1}`,
    type: 'observed',
    statement: `Table "${t.name}" has ${t.rows.length} rows; ${cols.value} goes from ${low.value} (${low.label}) to ${top.value} (${top.label}).`,
    confidence: 'high',
    refs: [{ material: id, path: rel, label: `table ${k + 1}: ${t.name}` }],
  };
}

/** Collects documents. Returns { materials, claims, docs } where each doc has md, tables and the tables.json path. */
export function collectDocs(files, runDir, { kit, opts = {}, startId = 1 } = {}) {
  const out = { materials: [], claims: [], docs: [] };
  files.forEach((file, k) => {
    const id = `doc${startId + k}`;
    const name = path.basename(file);
    const ext = path.extname(file).toLowerCase();
    const dir = path.join(runDir, 'inputs', 'doc', id);
    fs.mkdirSync(dir, { recursive: true });
    let md = null;
    let tables = [];
    let redactions = 0;
    let note = null;
    if (ext === '.csv' || ext === '.tsv') {
      const { text, count } = redact(fs.readFileSync(file, 'utf8'));
      redactions = count;
      const rows = parseDelimited(text, ext === '.tsv' ? '\t' : undefined);
      tables = [makeTable(path.basename(file, ext), rows)];
      const t = tables[0];
      md = [`# ${t.name}`, '', `| ${t.columns.join(' | ')} |`, `|${t.columns.map(() => '---').join('|')}|`, ...t.rows.map((r) => `| ${r.join(' | ')} |`), ''].join('\n');
    } else {
      const conv = convertDocument({ kit, file, out: path.join(dir, '.raw.md'), opts });
      fs.rmSync(path.join(dir, '.raw.md'), { force: true });
      if (conv.ok) {
        const m = redact(conv.text);
        md = m.text;
        redactions = m.count;
        tables = parseMarkdownTables(md);
      } else {
        note = conv.reason === 'not-installed'
          ? 'not converted: run "aav setup --docs" to turn it into text and tables (the original is in inputs/)'
          : `MarkItDown could not convert it: ${conv.detail ?? 'unknown error'}`;
      }
    }
    const mdRel = md !== null ? path.relative(runDir, path.join(dir, `${path.basename(file, ext)}.md`)).split(path.sep).join('/') : null;
    if (md !== null) writeText(path.join(runDir, mdRel), md);
    const tablesRel = path.relative(runDir, path.join(dir, 'tables.json')).split(path.sep).join('/');
    writeJson(path.join(runDir, tablesRel), { source: name, tables });
    const headings = md ? outline(md) : [];
    out.materials.push({
      id,
      kind: ext === '.csv' || ext === '.tsv' || ext === '.xlsx' || ext === '.xls' ? 'spreadsheet' : 'document',
      path: mdRel ?? tablesRel,
      source: path.resolve(file),
      tables: tablesRel,
      tableCount: tables.length,
      redactions,
      note: note ?? `text in ${mdRel}; ${tables.length} data tables in ${tablesRel} (adapter doc)`,
    });
    if (md !== null) {
      out.claims.push({ id: `${id}-outline`, type: 'observed', statement: `${name}: ${headings.length ? `sections ${headings.slice(0, 5).join('; ')}` : 'no headings'}${tables.length ? `; ${tables.length} tables` : ''}.`, confidence: 'high', refs: [{ material: id, path: mdRel }] });
    }
    tables.forEach((t, j) => {
      const c = tableClaim(id, tablesRel, t, j);
      if (c) out.claims.push(c);
    });
    out.docs.push({ id, name, md, mdRel, tables, tablesRel, headings, converted: md !== null });
  });
  return out;
}

// Draft text that ends up on screen or in the narration. The 'pt-BR' entry is used for pt-BR videos,
// so it stays Portuguese; every other language gets the English text.
const DRAFT_TEXT = {
  'pt-BR': { opening: (n) => `O que diz ${n}.`, sections: 'O que tem no documento', sectionsNarration: 'Os assuntos principais, na ordem do documento.', numbers: (c) => c, chartNarration: (v, l) => `${v} por ${l}.`, closing: 'Esse é o resumo.', summary: 'Resumo', todo: 'Ponto principal a definir' },
  'en-US': { opening: (n) => `What ${n} says.`, sections: 'What the document covers', sectionsNarration: 'The main topics, in the order of the document.', numbers: (c) => c, chartNarration: (v, l) => `${v} by ${l}.`, closing: 'That is the summary.', summary: 'Summary', todo: 'Main point to define' },
};

const shortLine = (s, words = 7) => s.split(/\s+/).slice(0, words).join(' ');

export function docDraft({ title, language, collected }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const doc = collected.docs.find((d) => d.converted) ?? collected.docs[0];
  const evidence = collected.claims.map((c) => ({ id: `ev-${c.id}`, type: c.type, claim: c.statement, ref: c.refs[0] }));
  const scenes = [{ id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: T.opening(doc.name), props: { title, subtitle: doc.name } }];
  const outlineEv = evidence.find((e) => e.id === `ev-${doc.id}-outline`)?.id;
  if (doc.headings.length > 1) {
    scenes.push({ id: 'sections', type: 'BulletScene', duration: 9, narration: T.sectionsNarration, evidenceIds: [outlineEv].filter(Boolean), props: { title: T.sections, bullets: doc.headings.slice(0, 4).map((h) => shortLine(h)) } });
  }
  let chart = false;
  doc.tables.forEach((t, j) => {
    if (chart) return;
    const cols = chartColumns(t);
    if (!cols) return;
    const li = t.columns.indexOf(cols.label);
    const vi = t.columns.indexOf(cols.value);
    const items = t.rows.map((r) => ({ label: shortLine(r[li], 4), raw: r[li], value: parseNumber(r[vi]) })).filter((x) => x.raw && x.value !== null).slice(0, 8);
    if (items.length < 2) return;
    const top = items.reduce((a, b) => (b.value > a.value ? b : a));
    const byTime = /^(19|20)\d{2}([-/.]\d{1,2})?$|^q[1-4]\b|^(jan|feb|fev|mar|apr|abr|may|mai|jun|jul|aug|ago|sep|set|oct|out|nov|dec|dez)/i.test(items[0].raw);
    scenes.push({
      id: `chart-${j + 1}`,
      type: 'ChartScene',
      duration: 9,
      narration: T.chartNarration(cols.value, cols.label),
      evidenceIds: [evidence.find((e) => e.id === `ev-${doc.id}-t${j + 1}`)?.id].filter(Boolean),
      props: {
        title: shortLine(t.name, 6),
        kind: byTime ? 'line' : 'bar',
        source: { path: doc.tablesRel, table: j, labelColumn: cols.label, valueColumn: cols.value },
        items: items.map((x) => ({ label: x.raw, value: r2(x.value), ...(x === top ? { highlight: true } : {}) })),
      },
    });
    chart = true;
  });
  if (scenes.length === 1) {
    scenes.push({ id: 'points', type: 'BulletScene', duration: 6, narration: T.todo, evidenceIds: [outlineEv ?? evidence[0]?.id].filter(Boolean), props: { title: T.sections, bullets: [T.todo] } });
  }
  scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: evidence.slice(0, 1).map((e) => e.id), props: { title: T.summary, points: doc.headings.slice(0, 3).map((h) => shortLine(h)) } });
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: chart ? 'infographic' : 'doc-summary', recipeReason: 'document adapter draft: outline and the first table as a chart', draft: true, createdAt: new Date().toISOString(), sources: collected.materials.map((m) => ({ kind: m.kind, ref: m.path })) },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes,
  };
}
