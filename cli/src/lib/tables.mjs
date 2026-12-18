/**
 * Data tables extracted from documents and spreadsheets: CSV/TSV parsing, Markdown tables
 * (what MarkItDown writes for xlsx, docx and pptx) and number parsing in en-US and pt-BR styles.
 */

/** Parses a number written as 1,234.5 / 1.234,5 / 12% / R$ 3,50 / (42). Returns null when it is not a number. */
export function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw ?? '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/^(R\$|US\$|\$|€|£|USD|BRL|EUR)\s*/i, '').replace(/\s*(%|‰|ms|s|kb|mb|gb)$/i, '').replace(/[\s\u00a0]/g, '');
  if (/^[-+−]/.test(s)) {
    neg = !neg ? s[0] !== '+' : neg;
    s = s.slice(1);
  }
  let n = null;
  if (/^\d+$/.test(s) || /^\d*\.\d+$/.test(s)) n = Number(s);
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) n = Number(s.replace(/,/g, ''));
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) n = Number(s.replace(/\./g, '').replace(',', '.'));
  else if (/^\d+,\d+$/.test(s)) n = Number(s.replace(',', '.'));
  else if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) n = Number(s);
  if (n === null || !Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** CSV/TSV (RFC 4180 quotes). The delimiter is guessed from the first line when not given. */
export function parseDelimited(text, delimiter) {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const d = delimiter ?? (first.split('\t').length > first.split(',').length ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',');
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === d) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

/** Markdown pipe tables, with the heading above each one as its name. */
export function parseMarkdownTables(md) {
  const lines = md.split(/\r?\n/);
  const tables = [];
  let heading = null;
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^#{1,6}\s+(.*)$/);
    if (h) heading = h[1].trim();
    const sep = lines[i + 1] ?? '';
    if (/^\s*\|.*\|\s*$/.test(lines[i]) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(sep)) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\\\|/g, '|'));
      const header = cells(lines[i]);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && /^\s*\|.*\|\s*$/.test(lines[j])) {
        rows.push(cells(lines[j]));
        j++;
      }
      tables.push(makeTable(heading ?? `table ${tables.length + 1}`, [header, ...rows], { line: i + 1 }));
      i = j - 1;
    }
  }
  return tables;
}

/** Builds { name, columns, rows, numericColumns } from rows, the first one being the header. */
export function makeTable(name, rows, extra = {}) {
  const [header = [], ...body] = rows;
  const width = Math.max(header.length, ...body.map((r) => r.length));
  const columns = Array.from({ length: width }, (_, k) => (header[k] ?? '').trim() || `column ${k + 1}`);
  const fixed = body.map((r) => Array.from({ length: width }, (_, k) => (r[k] ?? '').trim()));
  const numericColumns = columns.filter((_, k) => {
    const vals = fixed.map((r) => r[k]).filter((v) => v !== '' && !/^(nan|none|null|-)$/i.test(v));
    return vals.length > 0 && vals.filter((v) => parseNumber(v) !== null).length / vals.length >= 0.8;
  });
  return { name, columns, rows: fixed, numericColumns, ...extra };
}

/** First text column and first numeric column of a table, for a chart. */
export function chartColumns(table) {
  const value = table.numericColumns.find((c) => c !== table.columns[0]) ?? table.numericColumns[0];
  const label = table.columns.find((c) => !table.numericColumns.includes(c)) ?? table.columns[0];
  if (!value || label === value) return null;
  return { label, value };
}
