import fs from 'node:fs';
import path from 'node:path';
import { AavError, slugify, writeJson, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';
import { ALWAYS_MASK, displayUrl, maskCss } from '../lib/capture.mjs';
import { browserExecutable, loadPlaywright } from '../lib/engine.mjs';

/**
 * Site adapter: opens a page the user named, in the same local Chromium as aav capture, reads its text
 * (title, description, headings with their place on screen, links) and takes up to 3 screenshots
 * (top of the page and the next sections). Read only: it clicks nothing and fills nothing.
 * The screenshots are captured assets, so the video shows the site as it was on that day.
 */

const VIEWPORT = { width: 1280, height: 720 };
const DSF = 1.5;
const MAX_SHOTS = 3;
const r2 = (x) => Math.round(x * 100) / 100;
/** Address without query or fragment, which can carry session tokens. */
export function cleanUrl(u) {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch {
    return '';
  }
}

function toBox(b, offsetY) {
  const y = b.y - offsetY;
  const top = Math.max(0, y);
  const h = Math.min(VIEWPORT.height, y + b.h) - top;
  const w = Math.min(VIEWPORT.width, b.x + b.w) - Math.max(0, b.x);
  if (h < 8 || w < 8) return null;
  return { x: Math.round(Math.max(0, b.x) * DSF), y: Math.round(top * DSF), w: Math.round(w * DSF), h: Math.round(h * DSF) };
}

/** Reads the page in the browser. Runs inside the page, so it uses only DOM APIs. */
function readPage() {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
  };
  const headings = [...document.querySelectorAll('h1, h2, h3')].filter(visible).map((el) => ({ level: Number(el.tagName[1]), text: clean(el.innerText).slice(0, 160), box: box(el) })).filter((h) => h.text);
  const links = [...document.querySelectorAll('a[href]')].filter(visible).map((a) => ({ text: clean(a.innerText).slice(0, 80), href: a.href })).filter((l) => l.text && /^https?:/.test(l.href)).slice(0, 60);
  const main = document.querySelector('main, article, [role="main"]') ?? document.body;
  const blocks = [...main.querySelectorAll('h1, h2, h3, p, li')].filter(visible).map((el) => (/^H/.test(el.tagName) ? `${'#'.repeat(Number(el.tagName[1]))} ${clean(el.innerText)}` : el.tagName === 'LI' ? `- ${clean(el.innerText)}` : clean(el.innerText))).filter((t) => t.replace(/^[#-]+\s*/, '').length > 1);
  return {
    title: clean(document.title),
    description: clean(document.querySelector('meta[name="description"]')?.content ?? document.querySelector('meta[property="og:description"]')?.content ?? ''),
    lang: document.documentElement.lang || null,
    height: document.documentElement.scrollHeight,
    headings,
    links,
    markdown: blocks.join('\n\n').slice(0, 60000),
  };
}

/** Collects one page per URL: site/<id>/site.json, page.md and assets/site/<id>-<n>.png. */
export async function collectSite({ urls, runDir, engine, log = () => {}, startId = 1 }) {
  const exe = browserExecutable(engine);
  if (!exe) throw new AavError('Chromium not found to read the site.', { hint: 'Run "aav setup".' });
  const pw = await loadPlaywright(engine);
  const out = { materials: [], claims: [], sites: [], assets: [], evidence: [] };
  const browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none', '--hide-scrollbars'] });
  try {
    for (const [k, raw] of urls.entries()) {
      let url;
      try {
        url = new URL(raw);
      } catch {
        throw new AavError(`Not a web address: ${raw}`);
      }
      if (!/^https?:$/.test(url.protocol)) throw new AavError(`--site accepts http(s) addresses (got ${raw}).`);
      const id = `site${startId + k}`;
      const shown = displayUrl(url.href);
      log(`reading ${shown}`);
      const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DSF, locale: 'en-US', colorScheme: 'light', serviceWorkers: 'block', acceptDownloads: false });
      context.setDefaultTimeout(20000);
      const hosts = new Map();
      await context.route('**/*', (route) => {
        try {
          const h = new URL(route.request().url()).hostname;
          if (h) hosts.set(h, (hosts.get(h) ?? 0) + 1);
        } catch {}
        return route.continue();
      });
      await context.addInitScript((css) => {
        const add = () => {
          if (!document.documentElement || document.getElementById('__aav_mask')) return;
          const s = document.createElement('style');
          s.id = '__aav_mask';
          s.textContent = css;
          (document.head ?? document.documentElement).appendChild(s);
        };
        add();
        document.addEventListener('DOMContentLoaded', add);
      }, maskCss(ALWAYS_MASK));
      const page = await context.newPage();
      let response;
      try {
        response = await page.goto(url.href, { waitUntil: 'load', timeout: 30000 });
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        await page.evaluate(() => document.fonts.ready.then(() => true));
      } catch (err) {
        await context.close();
        throw new AavError(`Could not open ${shown}: ${err.message.split('\n')[0]}`);
      }
      const finalUrl = cleanUrl(page.url());
      const info = await page.evaluate(readPage);
      const status = response?.status() ?? null;
      // Screenshots: the top, then the sections that start below the first screen.
      const stops = [0];
      for (const h of info.headings) {
        if (stops.length >= MAX_SHOTS) break;
        const y = Math.max(0, Math.round(h.box.y - 80));
        if (y > stops.at(-1) + VIEWPORT.height * 0.8 && y < info.height - 100) stops.push(Math.min(y, Math.max(0, info.height - VIEWPORT.height)));
      }
      const dir = path.join(runDir, 'site', id);
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(path.join(runDir, 'assets', 'site'), { recursive: true });
      const shots = [];
      for (const [n, y] of stops.entries()) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(300);
        const realY = await page.evaluate(() => window.scrollY);
        const rel = `assets/site/${id}-${n + 1}.png`;
        await page.screenshot({ path: path.join(runDir, rel) });
        const inView = info.headings.map((h) => ({ ...h, shotBox: toBox(h.box, realY) })).filter((h) => h.shotBox && h.box.y >= realY - 4);
        shots.push({ n: n + 1, asset: `${id}-shot${n + 1}`, path: rel, scrollY: realY, width: VIEWPORT.width * DSF, height: VIEWPORT.height * DSF, headings: inView.slice(0, 4).map((h) => ({ level: h.level, text: h.text, box: h.shotBox })) });
      }
      await context.close();
      const md = redact([`# ${info.title || shown}`, '', `Source: ${finalUrl}`, '', info.markdown].join('\n'));
      const mdRel = `site/${id}/page.md`;
      writeText(path.join(runDir, mdRel), md.text);
      const readAt = new Date().toISOString();
      const site = {
        url: finalUrl,
        requested: shown,
        status,
        readAt,
        title: info.title,
        description: info.description,
        lang: info.lang,
        headings: info.headings.slice(0, 40).map((h) => ({ level: h.level, text: h.text })),
        links: info.links.map((l) => ({ text: l.text, href: cleanUrl(l.href) })),
        screenshots: shots,
        hosts: [...hosts].map(([host, count]) => ({ host, count })),
      };
      const siteRel = `site/${id}/site.json`;
      writeJson(path.join(runDir, siteRel), site);
      out.materials.push({ id, kind: 'site', path: siteRel, ref: finalUrl, text: mdRel, screenshots: shots.length, redactions: md.count, note: `page read on ${readAt.slice(0, 10)}: text in ${mdRel}, screenshots in assets/site/ (adapter site)` });
      out.claims.push({ id: `${id}-page`, type: 'observed', statement: `${finalUrl}${info.title ? ` ("${info.title.slice(0, 80)}")` : ''}${status ? ` answered ${status}` : ''}; sections: ${site.headings.slice(0, 5).map((h) => h.text.slice(0, 40)).join('; ') || 'none'}.`, confidence: 'high', refs: [{ material: id, path: siteRel }] });
      for (const s of shots) {
        out.assets.push({ id: s.asset, path: s.path, provenance: 'captured', simulated: false, width: s.width, height: s.height, note: `aav plan --site: ${finalUrl} at scroll ${s.scrollY}px on ${readAt.slice(0, 10)}` });
        out.evidence.push({ id: `ev-${s.asset}`, type: 'observed', claim: `Screenshot of ${finalUrl}${s.headings[0] ? ` showing "${s.headings[0].text.slice(0, 60)}"` : ''}`, ref: { material: id, path: s.path, label: `screenshot ${s.n} of ${finalUrl}` } });
      }
      out.sites.push({ id, url: finalUrl, site, shots, mdRel, siteRel });
    }
  } finally {
    await browser.close();
  }
  return out;
}

const DRAFT_TEXT = {
  'pt-BR': { opening: (h) => `Um tour por ${h}.`, section: (t) => `Aqui está ${t}.`, closing: 'Esse é o site.', summary: 'Resumo' },
  'en-US': { opening: (h) => `A tour of ${h}.`, section: (t) => `Here is ${t}.`, closing: 'That is the site.', summary: 'Summary' },
};

/** Draft: title, one UIDemoScene per screenshot with its headings highlighted, and the closing. */
export function siteDraft({ title, language, collected }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const s = collected.sites[0];
  const host = new URL(s.url).hostname.replace(/^www\./, '');
  const evidence = [...collected.claims.map((c) => ({ id: `ev-${c.id}`, type: c.type, claim: c.statement, ref: c.refs[0] })), ...collected.evidence];
  const scenes = [{ id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: T.opening(host), evidenceIds: [`ev-${s.id}-page`], props: { title, subtitle: host } }];
  for (const shot of s.shots) {
    const first = shot.headings[0]?.text ?? s.site.title ?? host;
    scenes.push({
      id: `page-${shot.n}`,
      type: 'UIDemoScene',
      duration: 7,
      narration: T.section(first.split(/\s+/).slice(0, 6).join(' ')),
      evidenceIds: [`ev-${shot.asset}`],
      props: { media: shot.asset, frame: 'browser', url: displayUrl(s.url), ...(shot.headings.length ? { highlights: shot.headings.slice(0, 3).map((h, k) => ({ at: r2(1 + k * 1.6), box: h.box, kind: 'box' })) } : {}) },
    });
  }
  scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: [`ev-${s.id}-page`], props: { title: T.summary, points: s.site.headings.filter((h) => h.level <= 2).slice(0, 3).map((h) => h.text.split(/\s+/).slice(0, 7).join(' ')) } });
  return {
    schemaVersion: 1,
    meta: { title, language, recipe: 'site-tour', recipeReason: 'site adapter draft: real screenshots of the page with its sections highlighted', draft: true, createdAt: new Date().toISOString(), sources: collected.materials.map((m) => ({ kind: 'site', ref: m.ref })) },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: collected.assets,
    evidence,
    scenes,
  };
}

export const siteSlug = (u) => slugify(new URL(u).hostname, 24);
