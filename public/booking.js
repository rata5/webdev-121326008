// One booked lab: its numbered seats and the people in it. The host adds and removes users,
// and each user picks one free seat. The server checks every rule again
// (src/services/participants.js); this file only shows what the API answers.
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const bookingId = encodeURIComponent(window.location.pathname.split('/').filter(Boolean)[1] ?? ''); // /bookings/42 -> 42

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

// "Mon 23 Nov" from "2026-11-23"
const day = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

async function load() {
  if ($('seats-section').hidden) $('status').replaceChildren(el('p', { className: 'muted' }, 'Loading the lab…'));
  const { status, body } = await call('GET', `/api/bookings/${bookingId}`);
  if (status === 401) return;
  if (status !== 200) return failed(status, body);
  $('status').replaceChildren();
  render(body);
}

// The lab could not be shown: one sentence, and a way back or a way to try again.
function failed(status, body) {
  $('seats-section').hidden = true;
  $('people-section').hidden = true;
  const parts = [el('div', { className: 'message error', role: 'alert' }, body.error ?? 'Could not load this lab. Please try again.')];
  if (status === 403 || status === 404) {
    const back = el('p');
    back.append(el('a', { href: '/labs' }, 'Back to the lab list'));
    parts.push(back);
  } else {
    const again = el('button', { type: 'button', className: 'secondary' }, 'Try again');
    again.addEventListener('click', load);
    parts.push(again);
  }
  $('status').replaceChildren(...parts);
}

function render({ booking, started, isHost, mySeat, seatsTaken, participants }) {
  // The API tells the host and admins who sits where, and leaves it out for a user in the lab.
  const isUser = participants === undefined;
  const when = `${day(booking.date)}, ${pad(booking.start_hour)}:00–${pad(booking.start_hour + 1)}:00`;
  document.title = `${booking.lab_name} · LabBookingBg`;
  $('title').textContent = booking.lab_name;
  $('when').textContent = `Room ${booking.room} · ${when} · Host ${booking.host_email}`;

  const taken = new Set(seatsTaken);
  if (started) $('seats-help').textContent = 'This lab has started, so its seats and people can no longer change.';
  else if (isUser) $('seats-help').textContent = mySeat === null ? 'Pick a free seat.' : `Your seat is ${mySeat}. To move, pick another free seat.`;
  else $('seats-help').textContent = `${taken.size} of ${booking.capacity} seats taken.${isHost ? ' Each user you add picks their own seat.' : ''}`;
  renderSeats(booking.capacity, taken, mySeat, isUser && !started);
  $('seats-section').hidden = false;

  $('people-section').hidden = isUser;
  if (!isUser) renderPeople(participants, isHost && !started);
}

// The seats, numbered from 1. Each is free, taken or yours, in words as well as in colour.
function renderSeats(capacity, taken, mySeat, canPick) {
  const total = Math.max(capacity, ...taken); // a seat above a lowered capacity still shows
  const seats = [];
  for (let n = 1; n <= total; n += 1) {
    const state = n === mySeat ? 'yours' : taken.has(n) ? 'taken' : 'free';
    const pickable = canPick && state === 'free';
    const tile = el(pickable ? 'button' : 'span', { className: `seat ${state}` });
    tile.append(el('span', { className: 'visually-hidden' }, 'Seat '), el('strong', {}, String(n)),
      el('span', {}, { yours: 'Your seat', taken: 'Taken', free: 'Free' }[state]));
    if (pickable) {
      tile.type = 'button';
      tile.setAttribute('aria-label', `Seat ${n}, free: pick this seat`);
      tile.addEventListener('click', () => pick(n));
    }
    const item = el('li');
    item.append(tile);
    seats.push(item);
  }
  $('seat-map').replaceChildren(...seats);
}

async function pick(n) {
  for (const button of $('seat-map').querySelectorAll('button')) button.disabled = true;
  $('seats-help').textContent = `Saving seat ${n}…`;
  const { status, body } = await call('PUT', `/api/bookings/${bookingId}/seat`, { seat: n });
  if (status === 401) return;
  if (status === 200) notify(`Seat ${body.seat} is yours.`);
  else notify(body.error ?? 'Could not save this seat. Please try again.', 'error');
  load(); // the seats as they are now, also when somebody else was faster
}

// The people in the lab, for the host and admins. Only the host changes them, before the start.
function renderPeople(people, canChange) {
  $('add-form').hidden = !canChange;
  $('people-status').replaceChildren(people.length
    ? el('p', { className: 'muted' }, `${people.length} ${people.length === 1 ? 'person' : 'people'} in this lab.`)
    : el('p', {}, canChange ? 'Nobody yet. Add the users who will be in this lab with the form above.' : 'Nobody is in this lab.'));
  $('people').replaceChildren(...people.map((p) => {
    const item = el('li', { className: 'admin-row' });
    const about = el('span', { className: 'grow' });
    about.append(el('strong', {}, p.email), el('span', { className: 'muted' }, p.seat === null ? ' · No seat yet' : ` · Seat ${p.seat}`));
    item.append(about);
    if (canChange) {
      const remove = el('button', { type: 'button', className: 'secondary' }, 'Remove');
      remove.setAttribute('aria-label', `Remove ${p.email} from this lab`);
      remove.addEventListener('click', () => removePerson(remove, p));
      item.append(remove);
    }
    return item;
  }));
}

async function removePerson(button, p) {
  if (!window.confirm(`Remove ${p.email} from this lab? Their seat becomes free.`)) return;
  const { status, body } = await busy(button, 'Removing…', () => call('DELETE', `/api/bookings/${bookingId}/participants/${p.user_id}`));
  if (status === 401) return;
  if (status === 204) notify(`Removed ${p.email} from this lab.`);
  else notify(body.error ?? 'Could not remove this user. Please try again.', 'error');
  load();
}

$('add-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('add-email').value;
  const { status, body } = await busy($('add-go'), 'Adding…', () => call('POST', `/api/bookings/${bookingId}/participants`, { email }));
  if (status === 401) return;
  if (status !== 201) return notify(body.error ?? 'Could not add this user. Please try again.', 'error');
  notify(`Added ${body.participant.email}. They see this lab under "My labs" and pick their own seat.`);
  $('add-form').reset();
  load();
});

$('signout').addEventListener('click', async () => {
  await fetch('/api/auth/signout', { method: 'POST' });
  window.location.assign('/signin');
});

load();
call('GET', '/api/auth/me').then(({ status, body }) => {
  if (status === 200) $('who').textContent = body.user.email;
});