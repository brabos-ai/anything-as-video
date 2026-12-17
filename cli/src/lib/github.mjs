import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EavError, exists, run, sha256File, which } from './util.mjs';
import { describeSource } from './paths.mjs';

export const DEFAULT_REPO = 'xmaiconx/everything-as-video';
const API = process.env.EAV_GITHUB_API || 'https://api.github.com';

/** Token na ordem do plano: EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN, gh auth token. Nunca é gravado. */
export function resolveToken() {
  for (const k of ['EAV_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']) if (process.env[k]) return { token: process.env[k], from: k };
  if (which('gh')) {
    const r = run('gh', ['auth', 'token']);
    if (r.status === 0 && r.stdout.trim()) return { token: r.stdout.trim(), from: 'gh auth token' };
  }
  return { token: null, from: null };
}

function curlArgs(url, { token, accept, out }) {
  const args = ['-fsSL', '--retry', '2', '-H', `Accept: ${accept}`, '-H', 'X-GitHub-Api-Version: 2022-11-28'];
  if (token) args.push('-H', `Authorization: Bearer ${token}`);
  if (out) args.push('-o', out);
  args.push(url);
  return args;
}

async function httpGet(url, { token, accept = 'application/vnd.github+json', out } = {}) {
  if (which('curl')) {
    const r = run('curl', curlArgs(url, { token, accept, out }));
    if (r.status !== 0) {
      const notFound = /404/.test(r.stderr);
      throw new EavError(`Falha ao baixar ${url} (${r.stderr.trim() || `curl ${r.status}`}).`, {
        hint: notFound && !token ? 'Repositório privado: rode "gh auth login" ou defina EAV_TOKEN com leitura de Contents.' : undefined,
      });
    }
    return out ? null : r.stdout;
  }
  const headers = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok) {
    throw new EavError(`Falha ao baixar ${url} (HTTP ${res.status}).`, {
      hint: res.status === 404 && !token ? 'Repositório privado: rode "gh auth login" ou defina EAV_TOKEN com leitura de Contents.' : undefined,
    });
  }
  if (!out) return await res.text();
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  return null;
}

/** Escolhe o release: --version, --main (pré-release "main"), --channel beta ou o último estável. */
export async function resolveRelease({ repo = DEFAULT_REPO, version, channel = 'stable', main = false, token }) {
  if (main) return JSON.parse(await httpGet(`${API}/repos/${repo}/releases/tags/main`, { token }));
  if (version) return JSON.parse(await httpGet(`${API}/repos/${repo}/releases/tags/${version.startsWith('v') ? version : `v${version}`}`, { token }));
  if (channel === 'stable') return JSON.parse(await httpGet(`${API}/repos/${repo}/releases/latest`, { token }));
  const list = JSON.parse(await httpGet(`${API}/repos/${repo}/releases?per_page=50`, { token }));
  const pick = list.find((r) => /-beta\.\d+$/.test(r.tag_name)) ?? list.find((r) => !r.prerelease);
  if (!pick) throw new EavError(`Nenhum release ${channel} em ${repo}.`);
  return pick;
}

export function extractArchive(file, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const isZip = file.endsWith('.zip');
  const attempts = isZip
    ? [['unzip', ['-q', file, '-d', dest]], ['tar', ['-xf', file, '-C', dest]], ['powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${file}' -DestinationPath '${dest}' -Force`]]]
    : [['tar', ['-xzf', file, '-C', dest]]];
  for (const [cmd, args] of attempts) {
    if (!which(cmd)) continue;
    if (run(cmd, args).status === 0) return;
  }
  throw new EavError(`Não consegui extrair ${file}.`, { hint: isZip ? 'Instale unzip ou tar.' : 'Instale tar.' });
}

/** Baixa o zip do release, confere o SHA256SUMS e devolve a origem extraída. */
export async function downloadRelease({ repo, version, channel, main, token }) {
  const rel = await resolveRelease({ repo, version, channel, main, token });
  const zip = rel.assets.find((a) => /^everything-as-video-.*\.zip$/.test(a.name));
  const sums = rel.assets.find((a) => a.name === 'SHA256SUMS');
  if (!zip) throw new EavError(`O release ${rel.tag_name} não tem o zip everything-as-video-*.zip.`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-update-'));
  const zipFile = path.join(tmp, zip.name);
  await httpGet(zip.url, { token, accept: 'application/octet-stream', out: zipFile });
  if (sums) {
    const text = await httpGet(sums.url, { token, accept: 'application/octet-stream' });
    verifySums(zipFile, zip.name, text);
  }
  const dest = path.join(tmp, 'src');
  extractArchive(zipFile, dest);
  return { source: describeSource(dest), tag: rel.tag_name, prerelease: rel.prerelease, tmp };
}

export function verifySums(file, name, sumsText) {
  const line = sumsText.split('\n').find((l) => l.trim().endsWith(name));
  if (!line) throw new EavError(`SHA256SUMS não lista ${name}.`);
  const want = line.trim().split(/\s+/)[0].toLowerCase();
  const got = sha256File(file);
  if (want !== got) throw new EavError(`Checksum não confere para ${name} (esperado ${want}, veio ${got}).`);
}

/** --ref: baixa o código de uma branch ou commit e compila na hora (precisa de npm). */
export async function buildFromRef({ repo, ref, token }) {
  if (!which('npm')) throw new EavError('--ref compila o código na hora e precisa de npm.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-ref-'));
  const tgz = path.join(tmp, 'src.tgz');
  await httpGet(`${API}/repos/${repo}/tarball/${encodeURIComponent(ref)}`, { token, accept: 'application/vnd.github+json', out: tgz });
  const dest = path.join(tmp, 'src');
  extractArchive(tgz, dest);
  const [top] = fs.readdirSync(dest);
  const base = path.join(dest, top);
  const env = { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1' };
  for (const args of [['ci', '--no-audit', '--no-fund'], ['run', 'build']]) {
    const r = run('npm', args, { cwd: base, env, shell: process.platform === 'win32' });
    if (r.status !== 0) throw new EavError(`npm ${args.join(' ')} falhou: ${r.stderr.slice(-800)}`);
  }
  if (!exists(path.join(base, 'dist', 'eav.mjs'))) throw new EavError('O build não gerou dist/eav.mjs.');
  return { source: describeSource(base), tmp };
}
