/** Lê um diff unificado (git diff) em arquivos, blocos e linhas com número antigo/novo. */
export function parseDiff(text) {
  const files = [];
  let file = null;
  let hunk = null;
  let oldN = 0;
  let newN = 0;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      file = { oldPath: m?.[1] ?? null, path: m?.[2] ?? null, status: 'modified', binary: false, hunks: [], additions: 0, deletions: 0 };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename to ')) file.status = 'renamed';
    else if (line.startsWith('Binary files')) file.binary = true;
    else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/);
      oldN = Number(m[1]);
      newN = Number(m[3]);
      hunk = { oldStart: oldN, newStart: newN, header: m[5] ?? '', lines: [] };
      file.hunks.push(hunk);
    } else if (hunk && (line.startsWith('+') || line.startsWith('-') || line.startsWith(' '))) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      const type = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'ctx';
      const entry = { type, text: line.slice(1), old: type === 'add' ? null : oldN, new: type === 'del' ? null : newN };
      if (type !== 'add') oldN++;
      if (type !== 'del') newN++;
      if (type === 'add') file.additions++;
      if (type === 'del') file.deletions++;
      hunk.lines.push(entry);
    }
  }
  return files;
}

/** Faixa de linhas (no arquivo novo) de um bloco, ex. "12-18". */
export function hunkRange(hunk) {
  const nums = hunk.lines.map((l) => l.new).filter((n) => n !== null);
  if (!nums.length) return null;
  const a = Math.min(...nums);
  const b = Math.max(...nums);
  return a === b ? String(a) : `${a}-${b}`;
}

/**
 * Recorta um bloco para caber na tela: no máximo `max` linhas,
 * centrado nas mudanças, com até 2 linhas de contexto.
 */
export function windowHunk(hunk, max = 12) {
  const lines = hunk.lines;
  const changed = lines.map((l, i) => (l.type !== 'ctx' ? i : -1)).filter((i) => i >= 0);
  if (!changed.length) return lines.slice(0, max);
  let a = Math.max(0, changed[0] - 2);
  let b = Math.min(lines.length, changed.at(-1) + 3);
  if (b - a > max) b = a + max;
  return lines.slice(a, b);
}
