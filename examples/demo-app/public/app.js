// Signup validation: the email is checked in the browser before it goes to the server.
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const form = document.getElementById('form');
const $ = (id) => document.getElementById(id);

function fieldError(field, msg) {
  const el = $(`${field}-error`);
  $(field).classList.toggle('invalid', Boolean(msg));
  el.textContent = msg ?? '';
  el.hidden = !msg;
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const data = { name: $('name').value.trim(), email: $('email').value.trim(), password: $('password').value };
  fieldError('email', EMAIL.test(data.email) ? null : 'This email looks incomplete. Check the domain.');
  fieldError('password', data.password.length >= 8 ? null : 'The password needs 8 characters or more.');
  if (!EMAIL.test(data.email) || data.password.length < 8) return;
  $('create').disabled = true;
  $('create').textContent = 'Creating...';
  const r = await fetch('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const body = await r.json();
  $('create').disabled = false;
  $('create').textContent = 'Create account';
  if (!body.ok) return fieldError(body.field, body.error);
  $('first-name').textContent = body.firstName;
  $('email-ok').textContent = data.email;
  $('signup').hidden = true;
  $('success').hidden = false;
});
