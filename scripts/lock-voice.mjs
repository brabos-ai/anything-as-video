#!/usr/bin/env node
// Gera kit/.eav/voice/requirements.lock.txt: versões fixas e todos os hashes publicados no PyPI.
// Uso: node scripts/lock-voice.mjs   (precisa de rede e curl)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PINS = {
  'kokoro-onnx': '0.6.1',
  onnxruntime: '1.32.0',
  numpy: '2.5.5',
  'espeakng-loader': '0.2.4',
  phonemizer: '3.6.0',
  attrs: '26.1.0',
  cloudpickle: '3.1.3',
  dlinfo: '2.0.0',
  flatbuffers: '26.12.11',
  joblib: '1.6.0',
  packaging: '26.4',
  protobuf: '7.37.0',
  'typing-extensions': '4.16.0',
};
const lines = ['# Gerado por scripts/lock-voice.mjs. Instale com: pip install --require-hashes --only-binary=:all: -r requirements.lock.txt', ''];
for (const [name, version] of Object.entries(PINS)) {
  const json = JSON.parse(execFileSync('curl', ['-fsSL', `https://pypi.org/pypi/${name}/${version}/json`], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  const hashes = json.urls.filter((u) => u.packagetype === 'bdist_wheel').map((u) => u.digests.sha256).sort();
  if (!hashes.length) throw new Error(`${name} ${version}: nenhum wheel no PyPI`);
  lines.push(`${name}==${version} \\`, ...hashes.map((h, i) => `    --hash=sha256:${h}${i < hashes.length - 1 ? ' \\' : ''}`));
}
fs.writeFileSync(path.join(ROOT, 'kit/.eav/voice/requirements.lock.txt'), lines.join('\n') + '\n');
console.log(`ok: ${Object.keys(PINS).length} pacotes`);
