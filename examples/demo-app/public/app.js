// Validação do cadastro: o e-mail é conferido no navegador antes de ir para o servidor.
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const form = document.getElementById('form');
const $ = (id) => document.getElementById(id);

function erro(campo, msg) {
  const el = $(`${campo}-error`);
  $(campo).classList.toggle('invalido', Boolean(msg));
  el.textContent = msg ?? '';
  el.hidden = !msg;
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = { nome: $('nome').value.trim(), email: $('email').value.trim(), senha: $('senha').value };
  erro('email', EMAIL.test(dados.email) ? null : 'Esse e-mail parece incompleto. Confira o domínio.');
  erro('senha', dados.senha.length >= 8 ? null : 'A senha precisa de 8 caracteres ou mais.');
  if (!EMAIL.test(dados.email) || dados.senha.length < 8) return;
  $('criar').disabled = true;
  $('criar').textContent = 'Criando...';
  const r = await fetch('/api/cadastro', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) });
  const body = await r.json();
  $('criar').disabled = false;
  $('criar').textContent = 'Criar conta';
  if (!body.ok) return erro(body.campo, body.erro);
  $('primeiro-nome').textContent = body.primeiroNome;
  $('email-ok').textContent = dados.email;
  $('cadastro').hidden = true;
  $('sucesso').hidden = false;
});
