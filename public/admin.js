// The admin page: add a lab, change its seats, remove it; add hosts and users, change a role, remove one.
// The server checks every rule again (src/services/); this file only shows what the API answers.
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  Object.assign(node, attrs);
  if (text !== undefined) node.textContent = text;
  return node;
}

// One sentence at the top of the page saying what just happened.
function notify(text, kind = 'success') {
  $('notice').replaceChildren(el('div', { className: `message ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text));
}

// Sends a request; answers { status, body }. A server that cannot be reached is status 0.
async function call(method, url, data) {
  try {
    const res = await fetch(url, {
      method,
      headers: data ? { 'Content-Type': 'application/json' } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    if (res.status === 401) window.location.assign('/signin');
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    return { status: res.status, body };
  } catch {
    return { status: 0, body: { error: 'Could not reach the server. Check your connection and try again.' } };
  }
}

// While a request runs, its button is disabled and says what is happening.
async function busy(button, label, work) {
  const idle = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = idle;
  }
}

// A list that could not be loaded: one sentence and a way to try again.
function failed(statusId, listId, text, retry) {
  const again = el('button', { type: 'button', className: 'secondary' }, 'Try again');
  again.addEventListener('click', retry);
  $(listId).replaceChildren();
  $(statusId).replaceChildren(el('div', { className: 'message error', role: 'alert' }, text), again);
}

// ---- Labs ---------------------------------------------------------------------------

async function loadLabs() {
  $('labs-status').replaceChildren(el('p', { className: 'muted' }, 'Loading labs…'));
  const { status, body } = await call('GET', `/api/labs?date=${today()}`);
  if (status === 401) return;
  if (status !== 200) return failed('labs-status', 'lab-list', body.error ?? 'Could not load the labs.', loadLabs);
  renderLabs(body.labs);
}

function renderLabs(labs) {
  $('labs-status').replaceChildren(labs.length
    ? el('p', { className: 'muted' }, `${labs.length} ${labs.length === 1 ? 'lab' : 'labs'}. Removing a lab also cancels its bookings.`)
    : el('p', {}, 'No labs yet. Add the first one with the form above.'));
  $('lab-list').replaceChildren(...labs.map((lab) => {
    const item = el('li', { className: 'admin-row' });
    const about = el('span', { className: 'grow' });
    about.append(el('strong', {}, lab.name), el('span', { className: 'muted' }, ` · Room ${lab.room}`));

    const form = el('form', { className: 'seats', noValidate: true });
    const input = el('input', { id: `seats-${lab.id}`, type: 'number', min: 1, max: 500, value: lab.capacity, required: true });
    input.setAttribute('aria-label', `Seats in ${lab.name}`);
    const save = el('button', { type: 'submit', className: 'secondary' }, 'Save seats');
    save.setAttribute('aria-label', `Save seats of ${lab.name}`);
    form.append(el('label', { htmlFor: input.id }, 'Seats'), input, save);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveSeats(save, lab, input);
    });

    const remove = el('button', { type: 'button', className: 'secondary' }, 'Remove');
    remove.setAttribute('aria-label', `Remove ${lab.name}`);
    remove.addEventListener('click', () => removeLab(remove, lab));
    item.append(about, form, remove);
    return item;
  }));
}

async function saveSeats(button, lab, input) {
  const { status, body } = await busy(button, 'Saving…', () => call('PATCH', `/api/labs/${lab.id}`, { capacity: input.value }));
  if (status === 401) return;
  if (status !== 200) {
    notify(body.error ?? 'Could not save the seats. Please try again.', 'error');
    if (status === 404) loadLabs(); // somebody else removed it
    return;
  }
  input.value = body.lab.capacity;
  notify(`Seats saved: ${body.lab.name} now has ${body.lab.capacity} seats.`);
}

async function removeLab(button, lab) {
  if (!window.confirm(`Remove ${lab.name} (room ${lab.room})? Its bookings are cancelled too.`)) return;
  const { status, body } = await busy(button, 'Removing…', () => call('DELETE', `/api/labs/${lab.id}`));
  if (status === 401) return;
  if (status !== 204) {
    notify(body.error ?? 'Could not remove the lab. Please try again.', 'error');
    if (status === 404) loadLabs();
    return;
  }
  notify(`Lab removed: ${lab.name}, with its bookings.`);
  loadLabs();
}

$('lab-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const lab = { name: $('lab-name').value, room: $('lab-room').value, capacity: $('lab-seats').value };
  const { status, body } = await busy($('lab-add'), 'Adding…', () => call('POST', '/api/labs', lab));
  if (status === 401) return;
  if (status !== 201) return notify(body.error ?? 'Could not add the lab. Please try again.', 'error');
  notify(`Lab added: ${body.lab.name}, room ${body.lab.room}, ${body.lab.capacity} seats.`);
  $('lab-form').reset();
  loadLabs();
});

// ---- Hosts and users ----------------------------------------------------------------

let me = null; // the admin who is signed in, from /api/auth/me
const ROLE_NAMES = { admin: 'Admin', host: 'Host', user: 'User' };

function signsInWith(p) {
  if (p.has_password && p.has_google) return 'signs in with a password or Google';
  if (p.has_google) return 'signs in with Google';
  if (p.has_password) return 'signs in with a password';
  return 'has not signed in yet';
}

async function loadPeople() {
  $('users-status').replaceChildren(el('p', { className: 'muted' }, 'Loading hosts and users…'));
  const { status, body } = await call('GET', '/api/users');
  if (status === 401) return;
  if (status !== 200) return failed('users-status', 'user-list', body.error ?? 'Could not load the hosts and users.', loadPeople);
  renderPeople(body.users);
}

function renderPeople(users) {
  $('users-status').replaceChildren(users.length
    ? el('p', { className: 'muted' }, `${users.length} ${users.length === 1 ? 'account' : 'accounts'}. Removing a host also cancels their bookings; removing a user frees their seats.`)
    : el('p', {}, 'No accounts yet. Add the first one with the form above.'));
  $('user-list').replaceChildren(...users.map((p) => {
    const item = el('li', { className: 'admin-row' });
    const about = el('span', { className: 'grow' });
    const you = me !== null && p.id === me.id ? ' · this is you' : '';
    about.append(el('strong', {}, p.email), el('span', { className: 'muted' }, ` · ${ROLE_NAMES[p.role]} · ${signsInWith(p)}${you}`));
    item.append(about);
    if (p.role === 'admin') return item; // admins are set in the database, not here (AC-26)

    const form = el('form', { className: 'role' });
    const select = el('select', { id: `role-${p.id}` });
    select.append(el('option', { value: 'user' }, 'User'), el('option', { value: 'host' }, 'Host'));
    select.value = p.role;
    const save = el('button', { type: 'submit', className: 'secondary' }, 'Save role');
    save.setAttribute('aria-label', `Save the role of ${p.email}`);
    form.append(el('label', { htmlFor: select.id }, 'Role'), select, save);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveRole(save, p, select);
    });

    const remove = el('button', { type: 'button', className: 'secondary' }, 'Remove');
    remove.setAttribute('aria-label', `Remove ${p.email}`);
    remove.addEventListener('click', () => removePerson(remove, p));
    item.append(form, remove);
    return item;
  }));
}

async function saveRole(button, p, select) {
  const { status, body } = await busy(button, 'Saving…', () => call('PATCH', `/api/users/${p.id}`, { role: select.value }));
  if (status === 401) return;
  if (status !== 200) {
    notify(body.error ?? 'Could not save the role. Please try again.', 'error');
    loadPeople(); // show the role as it is now
    return;
  }
  notify(`Role saved: ${body.user.email} is now a ${body.user.role}.`);
  loadPeople();
}

async function removePerson(button, p) {
  const what = p.role === 'host' ? 'Their account and their bookings are deleted.' : 'Their account is deleted and their seats are freed.';
  if (!window.confirm(`Remove ${p.email}? ${what}`)) return;
  const { status, body } = await busy(button, 'Removing…', () => call('DELETE', `/api/users/${p.id}`));
  if (status === 401) return;
  if (status !== 204) {
    notify(body.error ?? 'Could not remove this account. Please try again.', 'error');
    if (status === 404) loadPeople();
    return;
  }
  notify(`Removed ${p.email}.`);
  loadPeople();
}

$('user-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const person = { email: $('user-email').value, role: $('user-role').value };
  const { status, body } = await busy($('user-add'), 'Adding…', () => call('POST', '/api/users', person));
  if (status === 401) return;
  if (status !== 201) return notify(body.error ?? 'Could not add this account. Please try again.', 'error');
  notify(`${ROLE_NAMES[body.user.role]} added: ${body.user.email}. They can now sign in with Google using this address.`);
  $('user-form').reset();
  loadPeople();
});

// ---- Start --------------------------------------------------------------------------

$('signout').addEventListener('click', async () => {
  await fetch('/api/auth/signout', { method: 'POST' });
  window.location.assign('/signin');
});

async function start() {
  loadLabs();
  const { status, body } = await call('GET', '/api/auth/me');
  if (status === 401) return;
  if (status === 200) {
    me = body.user;
    $('who').textContent = me.email;
  }
  loadPeople();
}

start();