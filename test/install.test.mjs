import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, fakeHome, json, sh, tmpDir } from './helpers/run.mjs';

test('global install without a terminal and with --providers exits 0 and installs the skills', () => {
  const { home, env } = fakeHome();
  const r = aav(['install', '--providers', 'claude', '--json'], { env, cwd: home });
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done');
  assert.equal(res.aav, path.join(home, '.aav', 'bin', 'aav'));
  assert.ok(fs.existsSync(res.aav));
  for (const s of ['aav-explain', 'aav-analyze', 'aav-plan', 'aav-capture', 'aav-ingest-media', 'aav-research', 'aav-terminal', 'aav-whiteboard', 'aav-social', 'aav-render', 'aav-qa']) {
    assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', s, 'SKILL.md')), s);
  }
  assert.equal(fs.readFileSync(path.join(home, '.aav', '.gitignore'), 'utf8').split('\n')[0].trim().length > 0, true);
});

test('install without --providers and without a terminal exits 1 and names the flag', () => {
  const { home, env } = fakeHome();
  const r = aav(['install'], { env, cwd: home });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /--providers/);
  assert.ok(!fs.existsSync(path.join(home, '.aav')));
});

test('install --project in a clean git repo leaves git status clean', () => {
  const { env } = fakeHome();
  const repo = tmpDir('aav-proj-');
  sh('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  sh('git', ['-C', repo, 'add', '.']);
  sh('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']);
  const r = aav(['install', '--project', '--providers', 'claude,codex', '--json'], { env, cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(repo, '.aav', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(repo, '.claude', 'skills', 'aav-plan', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(repo, '.agents', 'skills', 'aav-plan', 'SKILL.md')));
  assert.equal(sh('git', ['-C', repo, 'status', '--porcelain']).stdout.trim(), '');
});

test('deleting a generated .gitignore makes doctor complain and validate --repair recreates it', () => {
  const { home, env } = fakeHome();
  assert.equal(aav(['install', '--providers', 'claude'], { env, cwd: home }).code, 0);
  const gi = path.join(home, '.aav', '.gitignore');
  fs.rmSync(gi);
  const doc = aav(['doctor', '--json'], { env, cwd: home });
  const checks = json(doc).checks;
  const g = checks.find((c) => c.id === 'gitignore');
  assert.ok(g && g.status !== 'ok', JSON.stringify(g));
  const rep = aav(['validate', '--repair', '--json'], { env, cwd: home });
  assert.equal(rep.code, 0, rep.out);
  assert.ok(fs.existsSync(gi));
});

test('a hand-edited file is not overwritten without --force', () => {
  const { home, env } = fakeHome();
  assert.equal(aav(['install', '--providers', 'claude'], { env, cwd: home }).code, 0);
  const skill = path.join(home, '.claude', 'skills', 'aav-plan', 'SKILL.md');
  fs.appendFileSync(skill, '\nmy note\n');
  const r = aav(['install', '--from', ROOT, '--providers', 'claude', '--json'], { env, cwd: home });
  assert.equal(r.code, 0, r.out);
  assert.ok(json(r).conflicts.length >= 1);
  assert.match(fs.readFileSync(skill, 'utf8'), /my note/);
  const f = aav(['install', '--from', ROOT, '--providers', 'claude', '--force', '--json'], { env, cwd: home });
  assert.equal(f.code, 0, f.out);
  assert.doesNotMatch(fs.readFileSync(skill, 'utf8'), /my note/);
});

test('install.sh installs from a local zip without a terminal and fails without --providers', { skip: sh('sh', ['-c', 'command -v zip']).code !== 0 && 'no zip' }, () => {
  const rel = tmpDir('aav-rel-');
  assert.equal(sh(process.execPath, ['scripts/build.mjs']).code, 0);
  const pack = sh(process.execPath, ['scripts/pack-release.mjs', '--out', rel]);
  assert.equal(pack.code, 0, pack.out);
  const zip = JSON.parse(pack.stdout.trim().split('\n').pop()).zip;
  const { home, env } = fakeHome();
  const ok = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip, '--providers', 'codex', '--json'], { env, cwd: home });
  assert.equal(ok.code, 0, ok.out);
  const res = JSON.parse(ok.stdout);
  assert.equal(res.status, 'done');
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'aav-render', 'SKILL.md')));
  assert.match(fs.readFileSync(path.join(home, '.profile'), 'utf8'), /\.aav\/bin/);
  const v = sh(res.aav, ['--version'], { env });
  assert.equal(v.code, 0, v.out);
  const { home: home2, env: env2 } = fakeHome();
  const bad = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip], { env: env2, cwd: home2 });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /--providers/);
  // a wrong checksum is rejected
  fs.writeFileSync(path.join(rel, 'SHA256SUMS'), `${'0'.repeat(64)}  ${path.basename(zip)}\n`);
  const { home: home3, env: env3 } = fakeHome();
  const sum = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip, '--providers', 'claude'], { env: env3, cwd: home3 });
  assert.equal(sum.code, 1);
  assert.match(sum.out, /checksum/);
});
