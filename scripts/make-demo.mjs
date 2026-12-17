// Gera o vídeo de demonstração do PR de exemplo, passando pelo fluxo real:
// repositório de exemplo -> eav plan --pr -> spec revisado -> eav diagram -> eav render --offline.
// Uso: node scripts/make-demo.mjs [pasta-de-saida] [--quality draft|looks|delivery] [--no-offline]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePrRepo } from '../test/fixtures/pr-repo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const offline = !args.includes('--no-offline');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'pr-demo'));
const eav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'eav.mjs'), ...a], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

fs.rmSync(out, { recursive: true, force: true });
const repo = makePrRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'eav-fixture-')));
console.log(`Repositório de exemplo: ${repo.dir} (${repo.range})`);
eav('plan', '--pr', repo.range, '--repo', repo.dir, '--title', 'Cadastro com e-mail validado', '--out', out);
// Papel do agente na sessão de planejamento: spec revisado e diagrama gerado localmente
fs.copyFileSync(path.join(ROOT, 'examples', 'pr-demo', 'video.spec.json'), path.join(out, 'video.spec.json'));
eav('diagram', path.join(ROOT, 'examples', 'pr-demo', 'respostas.mmd'), '--run', out, '--id', 'respostas');
eav('spec', 'validate', out);
eav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []));
console.log(`\nDemo pronta em ${path.join(out, 'video.mp4')}`);
