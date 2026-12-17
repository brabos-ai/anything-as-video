import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EavError, VERSION, copyFile, exists, listFiles, matchesAny, readJson, run, sha256File, sha256Text, writeJson } from './util.mjs';
import { describeSource, skillsDirFor, targetLayout } from './paths.mjs';
import { ensureGitignore, checkGitignore } from './gitignore.mjs';

/** Nunca sobrescritos por install/update: dados e ajustes do usuário. */
export const PRESERVED = ['*.local.*', '**/*.local.*', 'themes/custom/**', 'runs/**', 'cache/**', 'engine/node_modules/**', 'engine/.setup.json'];

const BIN_SH = '#!/bin/sh\n# Gerado pelo everything-as-video\nexec node "$(dirname "$0")/../lib/eav.mjs" "$@"\n';
const BIN_CMD = '@echo off\r\nrem Gerado pelo everything-as-video\r\nnode "%~dp0..\\lib\\eav.mjs" %*\r\n';

export function readConfig(root) {
  return readJson(path.join(root, 'config.local.json')) ?? {};
}

export function trackList(root) {
  const t = readConfig(root)?.git?.track;
  return Array.isArray(t) ? t : t ? [t] : [];
}

/** Informação de versão da origem (release ou checkout). */
export function sourceVersion(source) {
  if (source.versionInfo) return source.versionInfo;
  const pkg = readJson(path.join(source.base, 'package.json'));
  const commit = run('git', ['-C', source.base, 'rev-parse', '--short', 'HEAD']);
  return {
    version: pkg?.version ?? VERSION,
    channel: 'dev',
    commit: commit.status === 0 ? commit.stdout.trim() : null,
  };
}

/** Lista o que a origem instala: chave lógica -> arquivo de origem ou conteúdo gerado. */
export function plannedFiles(source, providers) {
  const providerMap = readJson(source.providerMap);
  if (!providerMap) throw new EavError(`provider-map.json não encontrado em ${source.providerMap}`);
  if (!source.bundle) {
    throw new EavError('O CLI empacotado (eav.mjs) não está na origem.', { hint: 'Rode "npm run build" no repositório antes de instalar a partir dele.' });
  }
  const files = new Map();
  for (const rel of listFiles(source.kitEav, { skip: (r) => r.startsWith('engine/node_modules') || r.startsWith('runs/') || r.startsWith('cache/') })) {
    files.set(`eav:${rel}`, { src: path.join(source.kitEav, rel) });
  }
  for (const rel of listFiles(source.skillsSrc)) {
    files.set(`eav:skills/${rel}`, { src: path.join(source.skillsSrc, rel) });
    for (const p of providers) files.set(`skills:${p}:${rel}`, { src: path.join(source.skillsSrc, rel) });
  }
  files.set('eav:provider-map.json', { src: source.providerMap });
  files.set('eav:lib/eav.mjs', { src: source.bundle });
  files.set('eav:bin/eav', { content: BIN_SH, mode: 0o755 });
  files.set('eav:bin/eav.cmd', { content: BIN_CMD });
  return { files, providerMap };
}

export function skillNames(source) {
  if (!exists(source.skillsSrc)) return [];
  return fs.readdirSync(source.skillsSrc, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/** Caminho absoluto de uma chave lógica. */
export function keyPath(key, layout, providerMap) {
  if (key.startsWith('eav:')) return path.join(layout.root, key.slice(4));
  const m = key.match(/^skills:([^:]+):(.*)$/);
  if (m) {
    const dir = skillsDirFor(providerMap, m[1], layout);
    if (!dir) throw new EavError(`Provedor desconhecido no manifesto: ${m[1]}`);
    return path.join(dir, m[2]);
  }
  throw new EavError(`Chave de arquivo inválida no manifesto: ${key}`);
}

function plannedHash(entry) {
  return entry.content !== undefined ? sha256Text(entry.content) : sha256File(entry.src);
}

function writeEntry(entry, dest) {
  if (entry.content !== undefined) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.content);
  } else copyFile(entry.src, dest);
  if (entry.mode && process.platform !== 'win32') fs.chmodSync(dest, entry.mode);
}

/** Pastas que recebem um .gitignore com "*". */
export function gitignoreDirs(layout, providerMap, providers, skills) {
  const dirs = [{ key: 'eav:', dir: layout.root }];
  if (layout.scope === 'project') {
    for (const p of providers) {
      const base = skillsDirFor(providerMap, p, layout);
      for (const s of skills) dirs.push({ key: `skills:${p}:${s}`, dir: path.join(base, s) });
    }
  }
  return dirs;
}

/**
 * Instala ou atualiza a partir de uma origem. Nunca pergunta nada.
 * A pasta raiz é montada numa pasta temporária e só troca de lugar no fim.
 */
export async function installFrom(source, { scope, projectDir, providers, force = false, sourceMeta = {} }) {
  const layout = targetLayout(scope, projectDir);
  const old = readJson(path.join(layout.root, 'manifest.json'));
  const warnings = [];
  const conflicts = [];

  // Provedores: mantém os antigos sem --force (remover exige --force).
  let finalProviders = [...new Set(providers)];
  if (old?.providers) {
    const dropped = old.providers.filter((p) => !finalProviders.includes(p));
    if (dropped.length && !force) {
      warnings.push(`Mantive os provedores já instalados (${dropped.join(', ')}). Para remover, use --force.`);
      finalProviders = [...new Set([...old.providers, ...finalProviders])];
    }
  }
  const { files, providerMap } = plannedFiles(source, finalProviders);
  for (const p of finalProviders) {
    if (!providerMap.providers[p]) throw new EavError(`Provedor desconhecido: ${p}. Use: ${Object.keys(providerMap.providers).join(', ')}.`);
  }
  const skills = skillNames(source);
  const oldFiles = old?.files ?? {};
  const oldProviderMap = old ? readJson(path.join(layout.root, 'provider-map.json')) ?? providerMap : providerMap;

  // 1) Monta a nova raiz numa pasta temporária.
  const stage = `${layout.root}.staging-${process.pid}`;
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const newHashes = {};
  for (const [key, entry] of files) {
    if (!key.startsWith('eav:')) continue;
    const rel = key.slice(4);
    writeEntry(entry, path.join(stage, rel));
    newHashes[key] = plannedHash(entry);
  }

  // 2) Leva da raiz antiga o que é do usuário e respeita arquivos alterados à mão.
  if (exists(layout.root)) {
    const carry = (oldDir, stageDir, rel) => {
      for (const entry of fs.readdirSync(oldDir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${entry.name}` : entry.name;
        const from = path.join(oldDir, entry.name);
        const to = path.join(stageDir, entry.name);
        if (r === '.gitignore' || r === 'manifest.json') continue;
        if (entry.isDirectory()) {
          if (!exists(to)) {
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.renameSync(from, to);
          } else carry(from, to, r);
          continue;
        }
        const key = `eav:${r}`;
        const wasManaged = key in oldFiles;
        const willBeManaged = key in newHashes;
        const modified = wasManaged && sha256File(from) !== oldFiles[key];
        if (matchesAny(r, PRESERVED)) {
          fs.copyFileSync(from, to);
          if (willBeManaged) newHashes[key] = sha256File(to);
        } else if (willBeManaged) {
          if (modified && !force) {
            fs.copyFileSync(from, to);
            newHashes[key] = oldFiles[key];
            conflicts.push(r);
          }
        } else if (!wasManaged || (modified && !force)) {
          fs.copyFileSync(from, to);
          if (wasManaged) conflicts.push(r);
        }
      }
    };
    carry(layout.root, stage, '');
  }

  // 3) Troca a raiz.
  if (exists(layout.root)) {
    const trash = `${layout.root}.old-${process.pid}`;
    fs.renameSync(layout.root, trash);
    try {
      fs.renameSync(stage, layout.root);
    } catch (err) {
      fs.renameSync(trash, layout.root);
      throw err;
    }
    fs.rmSync(trash, { recursive: true, force: true });
  } else {
    fs.mkdirSync(path.dirname(layout.root), { recursive: true });
    fs.renameSync(stage, layout.root);
  }

  // 4) Skills dos provedores.
  for (const [key, entry] of files) {
    if (!key.startsWith('skills:')) continue;
    const dest = keyPath(key, layout, providerMap);
    const prev = oldFiles[key];
    if (exists(dest) && prev && sha256File(dest) !== prev && !force) {
      conflicts.push(key);
      newHashes[key] = prev;
      continue;
    }
    writeEntry(entry, dest);
    newHashes[key] = plannedHash(entry);
  }
  // Skills que saíram do kit ou de provedores removidos com --force.
  for (const key of Object.keys(oldFiles)) {
    if (!key.startsWith('skills:') || key in newHashes) continue;
    try {
      const p = keyPath(key, layout, oldProviderMap);
      fs.rmSync(p, { force: true });
      removeEmptyParents(path.dirname(p), skillsBaseOf(key, layout, oldProviderMap));
    } catch {}
  }

  // 5) .gitignore com "*" em cada pasta do eav.
  const track = trackList(layout.root);
  const gi = gitignoreDirs(layout, providerMap, finalProviders, skills);
  for (const { key, dir } of gi) ensureGitignore(dir, key === 'eav:' ? track : []);

  // 6) Migrações numeradas (rodam uma vez).
  const applied = new Set(old?.migrations ?? []);
  const migDir = path.join(layout.root, 'migrations');
  for (const f of exists(migDir) ? fs.readdirSync(migDir).filter((f) => /^\d{4}-.*\.mjs$/.test(f)).sort() : []) {
    const id = f.replace(/\.mjs$/, '');
    if (applied.has(id)) continue;
    const mod = await import(pathToFileURL(path.join(migDir, f)).href);
    await mod.up?.({ root: layout.root, layout });
    applied.add(id);
  }

  const ver = sourceVersion(source);
  const now = new Date().toISOString();
  const manifest = {
    name: 'everything-as-video',
    version: ver.version,
    channel: sourceMeta.channel ?? ver.channel ?? 'stable',
    source: {
      type: sourceMeta.type ?? (source.kind === 'repo' ? 'local' : 'release'),
      repo: sourceMeta.repo ?? ver.repo ?? null,
      ref: sourceMeta.ref ?? ver.ref ?? null,
      commit: ver.commit ?? null,
      path: sourceMeta.path ?? (source.kind === 'repo' ? source.base : null),
    },
    scope: layout.scope,
    projectDir: layout.projectDir,
    providers: finalProviders.sort(),
    installedAt: old?.installedAt ?? now,
    updatedAt: now,
    migrations: [...applied].sort(),
    gitignores: gi.map((g) => g.key),
    files: Object.fromEntries(Object.entries(newHashes).sort()),
  };
  writeJson(path.join(layout.root, 'manifest.json'), manifest);
  return { layout, manifest, warnings, conflicts, providerMap };
}

function skillsBaseOf(key, layout, providerMap) {
  const m = key.match(/^skills:([^:]+):/);
  return m ? skillsDirFor(providerMap, m[1], layout) : null;
}

function removeEmptyParents(dir, stopAt) {
  if (!stopAt) return;
  let d = dir;
  while (d.startsWith(stopAt) && d !== stopAt) {
    try {
      const left = fs.readdirSync(d).filter((f) => f !== '.gitignore');
      if (left.length) return;
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      return;
    }
    d = path.dirname(d);
  }
}

/** Compara os arquivos instalados com os hashes do manifesto. */
export function verifyInstall(layout, manifest) {
  const providerMap = readJson(path.join(layout.root, 'provider-map.json'));
  const missing = [];
  const modified = [];
  for (const [key, hash] of Object.entries(manifest.files ?? {})) {
    let p;
    try {
      p = keyPath(key, layout, providerMap);
    } catch {
      missing.push(key);
      continue;
    }
    if (!exists(p)) missing.push(key);
    else if (sha256File(p) !== hash) modified.push(key);
  }
  const skills = exists(path.join(layout.root, 'skills')) ? fs.readdirSync(path.join(layout.root, 'skills')) : [];
  const track = trackList(layout.root);
  const gitignores = gitignoreDirs(layout, providerMap, manifest.providers ?? [], skills).map(({ key, dir }) => ({
    key,
    dir,
    state: checkGitignore(dir, key === 'eav:' ? track : []),
  }));
  return { missing, modified, gitignores, providerMap };
}

/** Uma origem para reparar: --from, a pasta registrada no manifesto ou null. */
export function repairSource(manifest, from) {
  const candidates = [from, manifest?.source?.path].filter(Boolean);
  for (const c of candidates) {
    const s = describeSource(c);
    if (exists(s.kitEav) && s.bundle) return s;
  }
  return null;
}
