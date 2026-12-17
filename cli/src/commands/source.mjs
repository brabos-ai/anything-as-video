import path from 'node:path';
import { EavError, exists } from '../lib/util.mjs';
import { addSource, listSources } from '../adapters/topic.mjs';

export const summary = 'Records a web source of a researched topic (url, title, day read, quote checked against the page)';
export const usage = 'eav source add <run-folder> <https-url> --title "..." [--claim "..."] [--quote "..."] [--check] [--accessed YYYY-MM-DD] [--json]\n       eav source list <run-folder> [--json]';
export const details = `Used in the planning session (with network) for a theme or theory (eav plan --topic). Each source goes to
inputs/topic/sources.json, becomes a "web" claim in analysis.json and, when video.spec.json exists, a "web"
evidence entry (and an item of its SourcesScene, up to 6). --check downloads the page and refuses the source
when the --quote is not on it ("..." marks a cut). Addresses lose user and password; prefer the public page.`;
export const options = {
  title: { type: 'string' },
  claim: { type: 'string' },
  quote: { type: 'string' },
  accessed: { type: 'string' },
  check: { type: 'boolean' },
};

export async function run(v, pos) {
  const [action, runArg, url] = pos;
  if (!['add', 'list'].includes(action) || !runArg) throw new EavError(`Usage: ${usage}`);
  const runDir = path.resolve(runArg);
  if (!exists(runDir)) throw new EavError(`Run folder does not exist: ${runDir}`);
  if (action === 'list') {
    const data = listSources(runDir);
    const text = [`${data.sources.length} source(s)${data.question ? ` for: ${data.question}` : ''}`, ...data.sources.map((s) => `  ${s.id} ${s.url} (${s.accessed}${s.verified ? ', quote checked' : ''}) ${s.title}`)].join('\n');
    return { result: data, text };
  }
  if (!url) throw new EavError(`Usage: ${usage}`);
  const r = await addSource({ runDir, url, title: v.title, claim: v.claim, quote: v.quote, accessed: v.accessed, check: Boolean(v.check) });
  const text = [
    `${r.updated ? 'Source updated' : 'Source added'}: ${r.source.id} ${r.source.url}`,
    `  ${r.source.verified ? 'quote found on the page' : r.source.quote ? 'quote not checked (use --check)' : 'no quote'}; ${r.sources} source(s) in the run${r.inSpec ? '; evidence added to video.spec.json' : ''}`,
  ].join('\n');
  return { result: r, text };
}
