// Cria um repositório git pequeno com um PR de exemplo (cadastro com validação de e-mail).
// O token falso é montado em tempo de execução para não existir como texto no repositório.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAKE_TOKEN = ['ghp', '_', 'eavFixtureToken', 'x'.repeat(10), 'ABCDEFGHIJK'].join('');

const BASE = {
  'package.json': JSON.stringify({ name: 'signup-demo', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
  'src/signup.js': `import { db } from './db.js';

export async function signup(input) {
  const email = input.email;
  const user = await db.users.insert({ email, name: input.name });
  return { status: 201, user };
}
`,
  'src/db.js': `export const db = {
  users: {
    rows: [],
    async insert(row) {
      this.rows.push(row);
      return row;
    },
    async findByEmail(email) {
      return this.rows.find((r) => r.email === email) ?? null;
    },
  },
};
`,
  'config/app.json': JSON.stringify({ port: 3000 }, null, 2) + '\n',
};

const FEATURE = {
  'src/signup.js': `import { db } from './db.js';
import { isValidEmail } from './email.js';

export async function signup(input) {
  if (!isValidEmail(input.email)) {
    return { status: 422, error: 'invalid email' };
  }
  const email = input.email.trim().toLowerCase();
  if (await db.users.findByEmail(email)) {
    return { status: 409, error: 'email already registered' };
  }
  const user = await db.users.insert({ email, name: input.name });
  return { status: 201, user };
}
`,
  'src/email.js': `const EMAIL = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;

export function isValidEmail(value) {
  return typeof value === 'string' && EMAIL.test(value.trim());
}
`,
  'test/signup.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { signup } from '../src/signup.js';

test('recusa e-mail inválido', async () => {
  assert.equal((await signup({ email: 'nope' })).status, 422);
});

test('normaliza e recusa duplicado', async () => {
  assert.equal((await signup({ email: ' Ana@Example.com ' })).status, 201);
  assert.equal((await signup({ email: 'ana@example.com' })).status, 409);
});
`,
};

function git(dir, ...args) {
  execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid', GIT_AUTHOR_DATE: '2026-01-01T12:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T12:00:00Z' } });
}

function write(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

/** Cria o repositório em `dir` e devolve o intervalo do PR. */
export function makePrRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(dir, BASE);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Cadastro básico');
  git(dir, 'checkout', '-q', '-b', 'feature/signup-validation');
  write(dir, { 'src/email.js': FEATURE['src/email.js'] });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Valida o formato do e-mail');
  write(dir, { 'src/signup.js': FEATURE['src/signup.js'] });
  // Segredo plantado: o coletor tem que mascarar
  write(dir, { 'config/app.json': JSON.stringify({ port: 3000, github_token: FAKE_TOKEN }, null, 2) + '\n' });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Normaliza e recusa e-mail duplicado');
  write(dir, { 'test/signup.test.js': FEATURE['test/signup.test.js'] });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Testes do cadastro');
  return { dir, range: 'main..feature/signup-validation' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? 'fixture-pr-repo');
  console.log(JSON.stringify(makePrRepo(dir)));
}
