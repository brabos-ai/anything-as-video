import assert from 'node:assert/strict';
import test from 'node:test';
import { findSecrets, redact } from '../cli/src/lib/secrets.mjs';
import { FAKE_TOKEN } from './fixtures/pr-repo.mjs';

test('redact mascara tokens conhecidos e mantém o nome do campo', () => {
  const aws = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
  const text = `token=${FAKE_TOKEN}\n"api_key": "${'s'.repeat(4)}uperSecretValue123"\naws ${aws}\nnada aqui`;
  const r = redact(text);
  assert.ok(r.count >= 3, `só mascarou ${r.count}`);
  assert.ok(!r.text.includes(FAKE_TOKEN));
  assert.ok(!r.text.includes(aws));
  assert.match(r.text, /api_key/);
  assert.match(r.text, /nada aqui/);
  assert.equal(findSecrets(r.text).length, 0);
});

test('texto comum não é mascarado', () => {
  const t = 'const email = input.email.trim().toLowerCase();';
  assert.equal(redact(t).text, t);
  assert.equal(redact(t).count, 0);
});
