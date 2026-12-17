// Builds the phase 6 demo video: five new kinds of input in one run, the way a planning session would do it.
// 1. eav plan with a log, a spreadsheet (CSV), the sample site, a real terminal command and a researched topic;
// 2. eav source add for two web sources, each quote checked against the page (needs network);
// 3. a spec that uses the new scenes (LogTimelineScene, ChartScene, UIDemoScene, TerminalScene, SourcesScene)
//    with the data the adapters collected; 4. eav spec validate + eav render --offline.
// Needs `eav setup` (and `eav setup --voice` unless --no-voice).
// Usage: node scripts/make-adapters-demo.mjs [output-folder] [--lang en-US|pt-BR] [--quality draft|looks|delivery] [--no-offline] [--no-voice]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneLines } from '../cli/src/adapters/terminal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const lang = flag('--lang') ?? 'en-US';
const offline = !args.includes('--no-offline');
const voice = !args.includes('--no-voice');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'adapters-demo'));
if (!['en-US', 'pt-BR'].includes(lang)) throw new Error('--lang accepts en-US or pt-BR');
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY ?? (process.env.HTTPS_PROXY ? '1' : ''), NODE_NO_WARNINGS: '1' } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const read = (f) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// On-screen text and narration. The pt-BR entry is for pt-BR videos, so it stays Portuguese.
const TEXT = {
  'en-US': {
    title: 'Five new kinds of input',
    kicker: 'everything-as-video, phase 6',
    subtitle: 'Logs, spreadsheets, sites, terminal and researched topics',
    open: 'Now eav reads five more kinds of input, and each one turns into scenes with real data.',
    logTitle: 'A log becomes a timeline',
    log: 'First, a log. The adapter masks the secrets, finds the events and builds the timeline up to the crash.',
    chartTitle: 'Orders per month',
    chart: 'Then a spreadsheet. Every number in the chart is checked against the file, so a wrong value stops the video.',
    siteTitle: 'A site, read for real',
    site: 'A site opens in the local browser. The screenshots are real, and the password field stays masked.',
    termTitle: 'A real terminal session',
    term: 'In the terminal, the command really runs, and the scene types what it printed.',
    sourcesTitle: 'Sources',
    sources: 'And a researched topic only renders with its sources on screen, each quote checked against the page.',
    resultTitle: 'What changed',
    points: ['Five new adapters', 'Real data in every scene', 'Sources and numbers checked'],
    result: 'Five new adapters, real data in every scene, and the numbers and sources checked before the render.',
    topic: 'Where do the document and terminal tools come from?',
    claimMd: 'MarkItDown converts office documents to Markdown.',
    claimVhs: 'VHS writes terminal recordings from a script.',
  },
  'pt-BR': {
    title: 'Cinco novos tipos de entrada',
    kicker: 'everything-as-video, fase 6',
    subtitle: 'Logs, planilhas, sites, terminal e temas pesquisados',
    open: 'Agora o eav lê mais cinco tipos de entrada, e cada um vira cenas com dados reais.',
    logTitle: 'Um log vira linha do tempo',
    log: 'Primeiro, um log. O adaptador mascara os segredos, acha os eventos e monta a linha do tempo até a queda.',
    chartTitle: 'Pedidos por mês',
    chart: 'Depois, uma planilha. Cada número do gráfico é conferido com o arquivo, então um valor errado barra o vídeo.',
    siteTitle: 'Um site, lido de verdade',
    site: 'O site abre no navegador local. As capturas são reais, e o campo de senha fica mascarado.',
    termTitle: 'Uma sessão real de terminal',
    term: 'No terminal, o comando roda de verdade, e a cena digita o que ele mostrou.',
    sourcesTitle: 'Fontes',
    sources: 'E um tema pesquisado só renderiza com as fontes na tela, cada citação conferida na página.',
    resultTitle: 'O que mudou',
    points: ['Cinco adaptadores novos', 'Dados reais em cada cena', 'Fontes e números conferidos'],
    result: 'Cinco adaptadores novos, dados reais em cada cena, e os números e as fontes conferidos antes do render.',
    topic: 'De onde vêm as ferramentas de documento e de terminal?',
    claimMd: 'O MarkItDown converte documentos de escritório para Markdown.',
    claimVhs: 'O VHS grava o terminal a partir de um roteiro.',
  },
}[lang];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.dirname(out), { recursive: true });

// The sample site runs locally, with fictional data.
const port = await freePort();
// The terminal command creates a run in .eav/runs (git-ignored); it is removed at the end.
const runsDir = path.join(ROOT, '.eav', 'runs');
const runsBefore = new Set(fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []);
const app = spawn(process.execPath, [path.join(ROOT, 'examples', 'demo-app', 'server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
try {
  // 1. One run, five adapters. The terminal command is eav itself reading the same log.
  eav(
    'plan',
    'examples/adapters/checkout.log',
    'examples/adapters/orders-by-month.csv',
    '--site',
    `http://localhost:${port}/`,
    '--terminal',
    'node cli/bin/eav.mjs plan examples/adapters/checkout.log',
    '--cwd',
    ROOT,
    '--topic',
    TEXT.topic,
    '--title',
    TEXT.title,
    '--lang',
    lang,
    '--out',
    out,
  );
} finally {
  app.kill();
  for (const d of fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []) if (!runsBefore.has(d)) fs.rmSync(path.join(runsDir, d), { recursive: true, force: true });
}

// 2. Two web sources, each quote checked against the page.
eav('source', 'add', out, 'https://raw.githubusercontent.com/microsoft/markitdown/main/README.md', '--title', 'MarkItDown README', '--claim', TEXT.claimMd, '--quote', 'Python utility for converting various files to Markdown', '--check');
eav('source', 'add', out, 'https://raw.githubusercontent.com/charmbracelet/vhs/main/README.md', '--title', 'VHS README', '--claim', TEXT.claimVhs, '--quote', 'Write terminal GIFs as code for integration testing and demoing your CLI tools.', '--check');

// 3. The spec, written from what the adapters collected.
const events = read('inputs/log/log1/events.json');
const tables = read('inputs/doc/doc1/tables.json');
const site = read('site/site1/site.json');
const session = read('inputs/terminal/session.json');
const sources = read('inputs/topic/sources.json').sources;
const analysis = read('analysis.json');
const claim = (id) => analysis.claims.find((c) => c.id === id);
const evFrom = (id) => ({ id: `ev-${id}`, type: claim(id).type, claim: claim(id).statement, ref: claim(id).refs[0] });
const table = tables.tables[0];
const shot = site.screenshots[0];
const cmd = session.commands[0];
const heading = shot.headings.find((h) => h.level === 1) ?? shot.headings[0];
const form = shot.headings.find((h) => h !== heading);

const spec = {
  schemaVersion: 1,
  meta: {
    title: TEXT.title,
    language: lang,
    recipe: 'explainer',
    recipeReason: 'Demo of the phase 6 adapters: one scene per kind of input, with the data each adapter collected.',
    sources: [
      { kind: 'log', ref: 'inputs/log/log1/checkout.log' },
      { kind: 'spreadsheet', ref: 'inputs/doc/doc1/tables.json' },
      { kind: 'site', ref: site.url },
      { kind: 'terminal', ref: 'inputs/terminal/session.json' },
      { kind: 'topic', ref: 'inputs/topic/question.md' },
    ],
  },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: voice ? { engine: 'kokoro', voice: lang === 'pt-BR' ? 'pm_alex' : 'af_heart', speed: 1 } : null,
  assets: [{ id: shot.asset, path: shot.path, provenance: 'captured', simulated: false, width: shot.width, height: shot.height, note: `eav plan --site: ${site.url}` }],
  evidence: [
    evFrom('log1-counts'),
    evFrom('log1-first-error'),
    evFrom('doc1-t1'),
    evFrom('site1-page'),
    { id: `ev-${shot.asset}`, type: 'observed', claim: `Screenshot of ${site.url}`, ref: { material: 'site1', path: shot.path } },
    evFrom('terminal-1'),
    ...sources.map((s) => ({ id: `ev-${s.id}`, type: 'web', claim: s.claim, ref: { url: s.url, label: s.title, accessed: s.accessed, quote: s.quote } })),
  ],
  scenes: [
    { id: 'opening', type: 'TitleScene', duration: 6.5, transitionIn: 'fade', narration: TEXT.open, props: { kicker: TEXT.kicker, title: TEXT.title, subtitle: TEXT.subtitle } },
    {
      id: 'log',
      type: 'LogTimelineScene',
      duration: 13,
      narration: TEXT.log,
      evidenceIds: ['ev-log1-counts', 'ev-log1-first-error'],
      props: {
        title: TEXT.logTitle,
        source: 'inputs/log/log1/checkout.log',
        events: events.keyEvents.map((e) => ({ time: e.clock, level: e.level, text: e.message.split(/\s+/).slice(0, 8).join(' '), line: e.line, ...(e.highlight ? { highlight: true } : {}) })),
      },
    },
    {
      id: 'chart',
      type: 'ChartScene',
      duration: 10,
      narration: TEXT.chart,
      evidenceIds: ['ev-doc1-t1'],
      props: {
        title: TEXT.chartTitle,
        kind: 'line',
        source: { path: 'inputs/doc/doc1/tables.json', table: 0, labelColumn: 'month', valueColumn: 'orders' },
        items: table.rows.map((r) => ({ label: r[0], value: Number(r[1]), ...(r[0] === '2026-11' ? { highlight: true } : {}) })),
      },
    },
    {
      id: 'site',
      type: 'UIDemoScene',
      duration: 9,
      narration: TEXT.site,
      evidenceIds: ['ev-site1-page', `ev-${shot.asset}`],
      props: {
        title: TEXT.siteTitle,
        media: shot.asset,
        frame: 'browser',
        url: `localhost:${new URL(site.url).port}/`,
        highlights: [heading && { at: 1.2, until: 4.5, box: heading.box, kind: 'box' }, form && { at: 4.8, box: form.box, kind: 'box' }].filter(Boolean),
      },
    },
    { id: 'terminal', type: 'TerminalScene', duration: 8.5, narration: TEXT.term, evidenceIds: ['ev-terminal-1'], props: { title: TEXT.termTitle, source: 'inputs/terminal/session.json', window: 'everything-as-video', lines: sceneLines(cmd, { max: 8 }).map((l) => (l.kind === 'out' && /^Run created:/.test(l.text) ? { ...l, highlight: true } : l)) } },
    { id: 'sources', type: 'SourcesScene', duration: 7.5, narration: TEXT.sources, evidenceIds: sources.map((s) => `ev-${s.id}`), props: { title: TEXT.sourcesTitle, items: sources.map((s) => ({ evidence: `ev-${s.id}` })) } },
    { id: 'result', type: 'ResultScene', duration: 9, transitionIn: 'fade', narration: TEXT.result, evidenceIds: ['ev-log1-counts', 'ev-doc1-t1', `ev-${shot.asset}`, 'ev-terminal-1', ...sources.map((s) => `ev-${s.id}`)], props: { title: TEXT.resultTitle, points: TEXT.points } },
  ],
};
fs.writeFileSync(path.join(out, 'video.spec.json'), JSON.stringify(spec, null, 2) + '\n');
eav('spec', 'validate', out);
eav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []), ...(voice ? [] : ['--no-voice']));
console.log(`\nDemo ready at ${path.join(out, 'video.mp4')}`);
