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