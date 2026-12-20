/** Secret patterns. The collector masks them and aav qa fails if any shows up. */
export const SECRET_PATTERNS = [
  { id: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { id: 'openai-like-key', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'stripe-key', re: /\b(?:sk|rk|pk|whsec)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    id: 'assigned-secret',
    re: /\b((?:api[_-]?key|secret|password|passwd|token|access[_-]?key|client[_-]?secret)\w*)(['"]?\s*[:=]\s*)(['"])([^'"\s]{8,})\3/gi,
    keep: (m, name, sep, q) => `${name}${sep}${q}[REDACTED]${q}`,
  },
];

export function redact(text) {
  let out = String(text);
  let count = 0;
  for (const p of SECRET_PATTERNS) {
    out = out.replace(p.re, (...args) => {
      count++;
      return p.keep ? p.keep(...args) : '[REDACTED]';
    });
  }
  return { text: out, count };
}

export function findSecrets(text) {
  const hits = [];
  for (const p of SECRET_PATTERNS) {
    for (const m of String(text).matchAll(p.re)) {
      if (p.id === 'assigned-secret' && m[4] === '[REDACTED]') continue;
      hits.push({ pattern: p.id, index: m.index, preview: `${m[0].slice(0, 6)}…` });
    }
  }
  return hits;
}
