// The admin page (AC-21 to AC-26): an admin removes labs and changes their seats, and adds,
// changes and removes hosts and users. Nobody else may, and the rules live in the services.
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { setup, rowCounts, SECRET } from './helpers.js';
const require = createRequire(import.meta.url);
const { createApp } = require('../src/app.js');

let db; let app; let services;
beforeEach(async () => {
  ({ db, app, services } = await setup());
});

// A signed-in browser for a new account with this role.
async function signedIn(email, role = 'user') {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: 'correct-horse' }).expect(201);
  await db.run('UPDATE users SET role = $1 WHERE email = $2', [role, email]);
  return agent;
}

const labNamed = (name) => db.one('SELECT id, name, room, capacity FROM labs WHERE name = $1', [name]);
const userNamed = (email) => db.one('SELECT id, email, role FROM users WHERE email = $1', [email]);

// A host who has booked this lab for Monday 2 November at this hour; answers the booking's id.
async function booked(host, labId, hour = 10) {
  const res = await host.post('/api/bookings').send({ labId, date: '2026-11-02', hour }).expect(201);
  return res.body.booking.id;
}

// ---- Labs: remove one, change its seats ---------------------------------------------

describe('AC-21 an admin removes a lab', () => {
  it('AC-21 DELETE /api/labs/:id by an admin answers 204, and the lab, its bookings and the people in them are gone', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const host = await signedIn('host@tu-sofia.bg', 'host');
    const ana = await signedIn('ana@tu-sofia.bg');
    const networks = await labNamed('Networks Lab');
    const id = await booked(host, networks.id);
    await host.post(`/api/bookings/${id}/participants`).send({ email: 'ana@tu-sofia.bg' }).expect(201);

    await admin.delete(`/api/labs/${networks.id}`).expect(204);

    const list = await admin.get('/api/labs?date=2026-11-02').expect(200);
    expect(list.body.labs.map((l) => l.name)).toEqual(['Computer Lab 1', 'Computer Lab 2']);
    expect(await labNamed('Networks Lab')).toBeUndefined();
    expect(await db.query('SELECT id FROM bookings WHERE lab_id = $1', [networks.id])).toEqual([]);
    expect(await db.query('SELECT user_id FROM participants WHERE booking_id = $1', [id])).toEqual([]);
    expect((await host.get('/api/bookings/mine').expect(200)).body.bookings).toEqual([]);
    expect((await ana.get('/api/bookings/joined').expect(200)).body.bookings).toEqual([]);
  });

  it('AC-21 removing a lab that does not exist answers 404 "Lab not found" and removes nothing', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    for (const id of ['9999', 'abc', '1.5']) {
      const res = await admin.delete(`/api/labs/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Lab not found');
    }
    expect((await rowCounts(db)).labs).toBe(3);
  });
});

describe('AC-22 an admin changes the seats of a lab', () => {
  it('AC-22 PATCH /api/labs/:id with 1 to 500 seats answers 200, and the lab list shows the new number', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const lab = await labNamed('Computer Lab 2');
    const res = await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 32 });
    expect(res.status).toBe(200);
    expect(res.body.lab).toEqual({ id: lab.id, name: 'Computer Lab 2', room: '1205', capacity: 32 });
    const list = await admin.get('/api/labs?date=2026-11-02').expect(200);
    expect(list.body.labs.find((l) => l.id === lab.id).capacity).toBe(32);
    expect((await labNamed('Computer Lab 2')).capacity).toBe(32);

    // The smallest and the largest number, and a number typed into a form, are all accepted.
    for (const [capacity, saved] of [[1, 1], [500, 500], ['24', 24]]) {
      expect((await admin.patch(`/api/labs/${lab.id}`).send({ capacity }).expect(200)).body.lab.capacity).toBe(saved);
    }
  });

  it('AC-22 any other number of seats answers 400, and the row is unchanged', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const lab = await labNamed('Computer Lab 2');
    for (const capacity of [0, 501, 2.5, -3, 'many', '', null]) {
      const res = await admin.patch(`/api/labs/${lab.id}`).send({ capacity });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Give the lab a number of seats from 1 to 500');
    }
    await admin.patch(`/api/labs/${lab.id}`).expect(400); // no body at all
    await expect(services.labService.setSeats({ id: 1, role: 'admin' }, lab.id)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await labNamed('Computer Lab 2')).capacity).toBe(20);
  });

  it('AC-22 changing the seats of a lab that does not exist answers 404 "Lab not found"', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    for (const id of ['9999', 'abc']) {
      const res = await admin.patch(`/api/labs/${id}`).send({ capacity: 10 });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Lab not found');
    }
  });

  it('AC-22 fewer seats than a booking that has not started uses answers 409, and the row is unchanged', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const host = await signedIn('host@tu-sofia.bg', 'host');
    const ana = await signedIn('ana@tu-sofia.bg');
    await signedIn('bob@tu-sofia.bg');
    const lab = await labNamed('Computer Lab 2'); // 20 seats
    const id = await booked(host, lab.id);
    for (const email of ['ana@tu-sofia.bg', 'bob@tu-sofia.bg']) {
      await host.post(`/api/bookings/${id}/participants`).send({ email }).expect(201);
    }
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: 12 }).expect(200);

    // Ana sits on seat 12, so the lab needs at least 12 seats.
    const res = await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 11 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Some upcoming bookings in this lab need more seats than that');
    expect((await labNamed('Computer Lab 2')).capacity).toBe(20);
    await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 12 }).expect(200);

    // With no seat picked, the number of people in the booking counts: two people need two seats.
    await db.run('UPDATE participants SET seat = NULL');
    expect((await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 1 })).status).toBe(409);
    await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 2 }).expect(200);

    // A booking whose slot has already started does not count.
    await db.run("UPDATE bookings SET date = '2026-10-30'");
    await admin.patch(`/api/labs/${lab.id}`).send({ capacity: 1 }).expect(200);
  });
});

describe('AC-26 only an admin removes a lab or changes its seats', () => {
  it('AC-26 a host or a user gets 403 from PATCH and DELETE /api/labs/:id, and nothing changes', async () => {
    const lab = await labNamed('Computer Lab 1');
    for (const [email, role] of [['host@tu-sofia.bg', 'host'], ['ana@tu-sofia.bg', 'user']]) {
      const agent = await signedIn(email, role);
      const before = await rowCounts(db);
      const seats = await agent.patch(`/api/labs/${lab.id}`).send({ capacity: 5 });
      expect(seats.status).toBe(403);
      expect(seats.body.error).toBe('Only an admin can change the seats of a lab');
      const removed = await agent.delete(`/api/labs/${lab.id}`);
      expect(removed.status).toBe(403);
      expect(removed.body.error).toBe('Only an admin can remove a lab');
      expect(await rowCounts(db)).toEqual(before);
    }
    expect((await labNamed('Computer Lab 1')).capacity).toBe(24);
  });

  it('AC-26 a visitor who is not signed in gets 401 from PATCH and DELETE /api/labs/:id', async () => {
    const lab = await labNamed('Computer Lab 1');
    await request(app).patch(`/api/labs/${lab.id}`).send({ capacity: 5 }).expect(401);
    await request(app).delete(`/api/labs/${lab.id}`).expect(401);
    expect((await labNamed('Computer Lab 1')).capacity).toBe(24);
  });
});

// ---- Hosts and users: add one, change a role, remove one -----------------------------

// What a fake Google says: the address an admin adds, verified.
const fakeGoogle = {
  authUrl: (state) => `https://accounts.google.test/auth?state=${state}`,
  profile: async () => ({ sub: 'google-maria', email: 'maria@tu-sofia.bg', emailVerified: true }),
};

describe('AC-23 an admin adds a host or a user', () => {
  it('AC-23 POST /api/users answers 201 and adds a host with no password, who then signs in with Google into that account', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const before = await rowCounts(db);
    const res = await admin.post('/api/users').send({ email: ' Maria@TU-Sofia.bg ', role: 'host' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'maria@tu-sofia.bg', role: 'host' });
    expect(await db.one("SELECT email, password_hash, role FROM users WHERE email = 'maria@tu-sofia.bg'"))
      .toEqual({ email: 'maria@tu-sofia.bg', password_hash: null, role: 'host' });
    expect(await rowCounts(db)).toEqual({ ...before, users: before.users + 1 });

    // Maria signs in with Google, which has verified her address: she lands in the account the admin made.
    const { app: withGoogle } = createApp({ db, sessionSecret: SECRET, bcryptRounds: 4, google: fakeGoogle });
    const maria = request.agent(withGoogle);
    const start = await maria.get('/api/auth/google').expect(302);
    const state = new URL(start.headers.location).searchParams.get('state');
    const back = await maria.get(`/api/auth/google/callback?code=from-google&state=${state}`);
    expect(back.headers.location).toBe('/labs');
    expect((await maria.get('/api/auth/me').expect(200)).body.user).toEqual({ id: res.body.user.id, email: 'maria@tu-sofia.bg', role: 'host' });
    expect((await rowCounts(db)).users).toBe(before.users + 1);
    expect(await db.query("SELECT user_id, provider FROM identities WHERE provider = 'google'")).toEqual([{ user_id: res.body.user.id, provider: 'google' }]);
  });

  it('AC-23 with no role the new account is a user', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const res = await admin.post('/api/users').send({ email: 'ivan@tu-sofia.bg' }).expect(201);
    expect(res.body.user).toMatchObject({ email: 'ivan@tu-sofia.bg', role: 'user' });
    expect((await userNamed('ivan@tu-sofia.bg')).role).toBe('user');
  });

  it('AC-23 an address that already has an account answers 409, a bad address or role 400, and no row is added', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await signedIn('ana@tu-sofia.bg');
    const before = await rowCounts(db);
    for (const email of ['ana@tu-sofia.bg', ' ANA@tu-sofia.bg']) {
      const res = await admin.post('/api/users').send({ email, role: 'host' });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('An account with this email already exists');
    }
    for (const body of [{ email: 'not-an-email' }, { email: '' }, {}]) {
      const res = await admin.post('/api/users').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Enter a valid email address');
    }
    for (const role of ['admin', 'teacher', '']) {
      const res = await admin.post('/api/users').send({ email: 'maria@tu-sofia.bg', role });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Choose the role user or host');
    }
    await expect(services.peopleService.add({ id: 1, role: 'admin' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await rowCounts(db)).toEqual(before);
  });
});

describe('AC-24 an admin changes a role', () => {
  it('AC-24 PATCH /api/users/:id turns a user into a host and back, and the role in users changes', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const ana = await signedIn('ana@tu-sofia.bg');
    const { id } = await userNamed('ana@tu-sofia.bg');
    const lab = await labNamed('Computer Lab 1');
    await ana.post('/api/bookings').send({ labId: lab.id, date: '2026-11-02', hour: 9 }).expect(403);

    const res = await admin.patch(`/api/users/${id}`).send({ role: 'host' });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id, email: 'ana@tu-sofia.bg', role: 'host' });
    expect((await userNamed('ana@tu-sofia.bg')).role).toBe('host');
    await ana.post('/api/bookings').send({ labId: lab.id, date: '2026-11-02', hour: 9 }).expect(201); // a host now

    await admin.patch(`/api/users/${id}`).send({ role: 'user' }).expect(200);
    expect((await userNamed('ana@tu-sofia.bg')).role).toBe('user');
  });

  it('AC-24 any other role answers 400, an account that does not exist 404, and nothing changes', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await signedIn('ana@tu-sofia.bg');
    const { id } = await userNamed('ana@tu-sofia.bg');
    for (const send of [() => admin.patch(`/api/users/${id}`).send({ role: 'admin' }), () => admin.patch(`/api/users/${id}`)]) {
      const res = await send();
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Choose the role user or host');
    }
    await expect(services.peopleService.setRole({ id: 1, role: 'admin' }, id)).rejects.toMatchObject({ code: 'VALIDATION' });
    for (const missing of ['9999', 'abc']) {
      const res = await admin.patch(`/api/users/${missing}`).send({ role: 'host' });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Account not found');
    }
    expect((await userNamed('ana@tu-sofia.bg')).role).toBe('user');
  });
});

describe('AC-25 an admin removes a host or a user', () => {
  it('AC-25 DELETE /api/users/:id answers 204, and the account goes with its sign-ins, sessions and places in labs', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const host = await signedIn('host@tu-sofia.bg', 'host');
    const ana = await signedIn('ana@tu-sofia.bg');
    const id = await booked(host, (await labNamed('Computer Lab 1')).id);
    await host.post(`/api/bookings/${id}/participants`).send({ email: 'ana@tu-sofia.bg' }).expect(201);
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: 3 }).expect(200);
    const gone = await userNamed('ana@tu-sofia.bg');

    await admin.delete(`/api/users/${gone.id}`).expect(204);

    expect(await userNamed('ana@tu-sofia.bg')).toBeUndefined();
    for (const table of ['identities', 'sessions', 'participants']) {
      expect((await db.one(`SELECT COUNT(*)::int AS n FROM ${table} WHERE user_id = $1`, [gone.id])).n).toBe(0);
    }
    await ana.get('/api/auth/me').expect(401); // her session ended with the account
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.seatsTaken).toEqual([]); // seat 3 is free again
  });

  it('AC-25 removing a host also removes their bookings, so the slots are free again', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const host = await signedIn('host@tu-sofia.bg', 'host');
    const lab = await labNamed('Computer Lab 1');
    await booked(host, lab.id, 9);
    const { id } = await userNamed('host@tu-sofia.bg');

    await admin.delete(`/api/users/${id}`).expect(204);

    expect((await db.one('SELECT COUNT(*)::int AS n FROM bookings WHERE user_id = $1', [id])).n).toBe(0);
    const list = await admin.get('/api/labs?date=2026-11-02').expect(200);
    expect(list.body.labs.find((l) => l.id === lab.id).slots.find((s) => s.hour === 9).free).toBe(true);
  });

  it('AC-25 removing an account that does not exist answers 404 "Account not found" and removes nothing', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const before = await rowCounts(db);
    for (const id of ['9999', 'abc']) {
      const res = await admin.delete(`/api/users/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Account not found');
    }
    expect(await rowCounts(db)).toEqual(before);
  });
});

describe('AC-26 only an admin manages hosts and users', () => {
  it('AC-26 GET /api/users shows an admin every account, with its role and how it signs in', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await signedIn('ana@tu-sofia.bg');
    await admin.post('/api/users').send({ email: 'maria@tu-sofia.bg', role: 'host' }).expect(201);
    const res = await admin.get('/api/users').expect(200);
    expect(res.body.users.map(({ id, ...rest }) => rest)).toEqual([
      { email: 'admin@tu-sofia.bg', role: 'admin', has_password: true, has_google: false },
      { email: 'ana@tu-sofia.bg', role: 'user', has_password: true, has_google: false },
      { email: 'maria@tu-sofia.bg', role: 'host', has_password: false, has_google: false },
    ]);
  });

  it('AC-26 a host or a user gets 403 from GET, POST, PATCH and DELETE /api/users, and nothing changes', async () => {
    await signedIn('admin@tu-sofia.bg', 'admin');
    const admin = await userNamed('admin@tu-sofia.bg');
    for (const [email, role] of [['host@tu-sofia.bg', 'host'], ['ana@tu-sofia.bg', 'user']]) {
      const agent = await signedIn(email, role);
      const before = await rowCounts(db);
      const tries = [
        [() => agent.get('/api/users'), 'Only an admin can see the hosts and users'],
        [() => agent.post('/api/users').send({ email: 'maria@tu-sofia.bg', role: 'host' }), 'Only an admin can add a host or a user'],
        [() => agent.patch(`/api/users/${admin.id}`).send({ role: 'user' }), 'Only an admin can change a role'],
        [() => agent.delete(`/api/users/${admin.id}`), 'Only an admin can remove a host or a user'],
      ];
      for (const [send, message] of tries) {
        const res = await send();
        expect(res.status).toBe(403);
        expect(res.body.error).toBe(message);
      }
      expect(await rowCounts(db)).toEqual(before);
    }
    expect((await userNamed('admin@tu-sofia.bg')).role).toBe('admin');
  });

  it('AC-26 a visitor who is not signed in gets 401 from GET, POST, PATCH and DELETE /api/users', async () => {
    const before = await rowCounts(db);
    await request(app).get('/api/users').expect(401);
    await request(app).post('/api/users').send({ email: 'maria@tu-sofia.bg' }).expect(401);
    await request(app).patch('/api/users/1').send({ role: 'host' }).expect(401);
    await request(app).delete('/api/users/1').expect(401);
    expect(await rowCounts(db)).toEqual(before);
  });

  it('AC-26 an admin account cannot be changed or removed on the admin page (403), not even your own', async () => {
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await signedIn('second@tu-sofia.bg', 'admin');
    const before = await rowCounts(db);
    for (const email of ['admin@tu-sofia.bg', 'second@tu-sofia.bg']) {
      const { id } = await userNamed(email);
      for (const send of [() => admin.patch(`/api/users/${id}`).send({ role: 'user' }), () => admin.delete(`/api/users/${id}`)]) {
        const res = await send();
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('Admins are managed in the database, not here');
      }
      expect((await userNamed(email)).role).toBe('admin');
    }
    expect(await rowCounts(db)).toEqual(before);
  });
});

// ---- The admin page -----------------------------------------------------------------

describe('AC-26 the admin page is only for admins', () => {
  it('AC-26 /admin sends a visitor to /signin, answers 403 to a host or a user, and opens for an admin', async () => {
    const guest = await request(app).get('/admin').expect(302);
    expect(guest.headers.location).toBe('/signin');
    for (const [email, role] of [['host@tu-sofia.bg', 'host'], ['ana@tu-sofia.bg', 'user']]) {
      const refused = await (await signedIn(email, role)).get('/admin').expect(403);
      expect(refused.text).toBe('Only an admin can open this page.');
    }
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    const page = await admin.get('/admin').expect(200);
    expect(page.text).toContain('<title>Admin · LabBookingBg</title>');
  });
});