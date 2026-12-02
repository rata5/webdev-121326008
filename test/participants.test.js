// The people in a booked lab (AC-28 to AC-32): its host adds and removes users, and each of
// those users picks one numbered seat.
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { setup, rowCounts } from './helpers.js';
const require = createRequire(import.meta.url);
const { createParticipantService } = require('../src/services/participants.js');
const { createParticipantStore } = require('../src/data/participants.js');

// The clock starts on Sunday 1 November 2026, 12:00 in Sofia, so Monday 2 November is ahead.
// A test that needs a lab to have started moves it to Monday 10:30, after the 10:00 slot began.
let clock;
const SUNDAY_NOON = new Date('2026-11-01T10:00:00Z');
const MONDAY_HALF_PAST_TEN = new Date('2026-11-02T08:30:00Z');

let db; let app; let services; let lab; let host;
beforeEach(async () => {
  clock = SUNDAY_NOON;
  ({ db, app, services } = await setup(() => clock));
  lab = await db.one("SELECT id, capacity FROM labs WHERE name = 'Computer Lab 1'"); // room 1203, 24 seats
  host = await signedIn('host@tu-sofia.bg', 'host');
});

// A signed-in browser for a new account with this role.
async function signedIn(email, role = 'user') {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: 'correct-horse' }).expect(201);
  await db.run('UPDATE users SET role = $1 WHERE email = $2', [role, email]);
  return agent;
}

const userNamed = (email) => db.one('SELECT id, email, role FROM users WHERE email = $1', [email]);
const placesIn = (bookingId) => db.query(
  'SELECT u.email, p.seat FROM participants p JOIN users u ON u.id = p.user_id WHERE p.booking_id = $1 ORDER BY u.email',
  [bookingId],
);

// The host books Computer Lab 1 on Monday 2 November at this hour; answers the booking's id.
async function booked(hour = 10, date = '2026-11-02') {
  return (await host.post('/api/bookings').send({ labId: lab.id, date, hour }).expect(201)).body.booking.id;
}

// The host adds these users to the booking.
async function added(bookingId, ...emails) {
  for (const email of emails) {
    await host.post(`/api/bookings/${bookingId}/participants`).send({ email }).expect(201);
  }
}

// ---- Hosts choose who is in the lab -------------------------------------------------

describe('AC-28 the host adds users to the lab', () => {
  it('AC-28 POST /api/bookings/:id/participants answers 201, and one row appears in participants with no seat', async () => {
    const id = await booked();
    await signedIn('ana@tu-sofia.bg');
    const ana = await userNamed('ana@tu-sofia.bg');
    const before = await rowCounts(db);
    const res = await host.post(`/api/bookings/${id}/participants`).send({ email: ' Ana@TU-Sofia.bg ' });
    expect(res.status).toBe(201);
    expect(res.body.participant).toEqual({ user_id: ana.id, email: 'ana@tu-sofia.bg', seat: null });
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: null }]);
    expect(await rowCounts(db)).toEqual({ ...before, participants: before.participants + 1 });
  });

  it('AC-28 no account 404, a host or an admin 400, someone already in 409, a bad address 400, and no row is added', async () => {
    const id = await booked();
    await signedIn('ana@tu-sofia.bg');
    await signedIn('other-host@tu-sofia.bg', 'host');
    await signedIn('admin@tu-sofia.bg', 'admin');
    await added(id, 'ana@tu-sofia.bg');
    const before = await rowCounts(db);
    const tries = [
      [{ email: 'nobody@tu-sofia.bg' }, 404, 'There is no account with this email'],
      [{ email: 'other-host@tu-sofia.bg' }, 400, 'Only a user can join a lab, not a host or an admin'],
      [{ email: 'admin@tu-sofia.bg' }, 400, 'Only a user can join a lab, not a host or an admin'],
      [{ email: 'host@tu-sofia.bg' }, 400, 'Only a user can join a lab, not a host or an admin'],
      [{ email: 'ANA@tu-sofia.bg' }, 409, 'This user is already in this lab'],
      [{ email: 'not-an-email' }, 400, 'Enter a valid email address'],
      [{}, 400, 'Enter a valid email address'],
    ];
    for (const [body, status, message] of tries) {
      const res = await host.post(`/api/bookings/${id}/participants`).send(body);
      expect(res.status).toBe(status);
      expect(res.body.error).toBe(message);
    }
    const me = await userNamed('host@tu-sofia.bg');
    await expect(services.participantService.add(me, id)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await rowCounts(db)).toEqual(before);
  });

  it('AC-28 never more people than seats: when every seat has someone, the next one gets 409 "This lab has no free seats left"', async () => {
    await db.run('UPDATE labs SET capacity = 2 WHERE id = $1', [lab.id]);
    const id = await booked();
    for (const email of ['ana@tu-sofia.bg', 'bob@tu-sofia.bg', 'cara@tu-sofia.bg']) await signedIn(email);
    await added(id, 'ana@tu-sofia.bg', 'bob@tu-sofia.bg');
    const res = await host.post(`/api/bookings/${id}/participants`).send({ email: 'cara@tu-sofia.bg' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This lab has no free seats left');
    expect((await placesIn(id)).map((p) => p.email)).toEqual(['ana@tu-sofia.bg', 'bob@tu-sofia.bg']);
  });

  it('AC-28 two additions sent at the same moment cannot both take the last seat', async () => {
    await db.run('UPDATE labs SET capacity = 1 WHERE id = $1', [lab.id]);
    const id = await booked();
    for (const email of ['ana@tu-sofia.bg', 'bob@tu-sofia.bg']) await signedIn(email);
    const me = await userNamed('host@tu-sofia.bg');
    const results = await Promise.allSettled(['ana@tu-sofia.bg', 'bob@tu-sofia.bg']
      .map((email) => services.participantService.add(me, id, { email })));
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected').reason.code).toBe('LAB_FULL');
    expect(await placesIn(id)).toHaveLength(1);
  });
});

describe('AC-29 the host removes users from the lab', () => {
  it('AC-29 DELETE /api/bookings/:id/participants/:userId answers 204, the row goes, and the seat is free again', async () => {
    const id = await booked();
    const ana = await signedIn('ana@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg');
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: 3 }).expect(200);
    const { id: anaId } = await userNamed('ana@tu-sofia.bg');

    await host.delete(`/api/bookings/${id}/participants/${anaId}`).expect(204);

    expect(await placesIn(id)).toEqual([]);
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.seatsTaken).toEqual([]);
    expect((await ana.get('/api/bookings/joined').expect(200)).body.bookings).toEqual([]);
    expect((await ana.get(`/api/bookings/${id}`)).status).toBe(403);
  });

  it('AC-29 removing someone who is not in the lab answers 404 "This user is not in this lab"', async () => {
    const id = await booked();
    await signedIn('bob@tu-sofia.bg');
    const { id: bobId } = await userNamed('bob@tu-sofia.bg');
    for (const who of [bobId, '9999', 'abc']) {
      const res = await host.delete(`/api/bookings/${id}/participants/${who}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('This user is not in this lab');
    }
  });

  it('AC-29 only the host of the lab changes who is in it (403), and nothing changes', async () => {
    const id = await booked();
    const ana = await signedIn('ana@tu-sofia.bg');
    await signedIn('bob@tu-sofia.bg');
    const other = await signedIn('other-host@tu-sofia.bg', 'host');
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await added(id, 'ana@tu-sofia.bg');
    const { id: anaId } = await userNamed('ana@tu-sofia.bg');
    const before = await rowCounts(db);
    for (const agent of [other, admin, ana]) {
      for (const send of [
        () => agent.post(`/api/bookings/${id}/participants`).send({ email: 'bob@tu-sofia.bg' }),
        () => agent.delete(`/api/bookings/${id}/participants/${anaId}`),
      ]) {
        const res = await send();
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('Only the host of this lab can change who is in it');
      }
    }
    expect(await rowCounts(db)).toEqual(before);
  });

  it('AC-29 once the lab has started, the host gets 422 "This lab has already started", and nothing changes', async () => {
    const id = await booked(10);
    await signedIn('ana@tu-sofia.bg');
    await signedIn('bob@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg');
    const { id: anaId } = await userNamed('ana@tu-sofia.bg');
    const before = await rowCounts(db);
    clock = MONDAY_HALF_PAST_TEN;
    for (const send of [
      () => host.post(`/api/bookings/${id}/participants`).send({ email: 'bob@tu-sofia.bg' }),
      () => host.delete(`/api/bookings/${id}/participants/${anaId}`),
    ]) {
      const res = await send();
      expect(res.status).toBe(422);
      expect(res.body.error).toBe('This lab has already started');
    }
    expect(await rowCounts(db)).toEqual(before);
  });

  it('AC-29 a booking that does not exist answers 404 "Booking not found"', async () => {
    for (const id of ['9999', 'abc']) {
      const res = await host.post(`/api/bookings/${id}/participants`).send({ email: 'ana@tu-sofia.bg' });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Booking not found');
    }
  });
});

// ---- Users pick a seat --------------------------------------------------------------

describe('AC-30 a user sees their labs and picks a seat', () => {
  it('AC-30 a user the host added sees the lab in My labs and picks a free seat (200)', async () => {
    const id = await booked(10);
    const ana = await signedIn('ana@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg');
    const joined = await ana.get('/api/bookings/joined').expect(200);
    expect(joined.body.bookings).toEqual([{
      id, lab_name: 'Computer Lab 1', room: '1203', date: '2026-11-02', start_hour: 10, host_email: 'host@tu-sofia.bg', seat: null,
    }]);

    const res = await ana.put(`/api/bookings/${id}/seat`).send({ seat: 7 });
    expect(res.status).toBe(200);
    expect(res.body.seat).toBe(7);
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: 7 }]);
    expect((await ana.get('/api/bookings/joined').expect(200)).body.bookings[0].seat).toBe(7);

    // Picking another seat moves her, and seat 7 is free again. A seat typed into a form works too.
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: '8' }).expect(200);
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: 8 }]);
    expect((await ana.get(`/api/bookings/${id}`).expect(200)).body.seatsTaken).toEqual([8]);
  });

  it('AC-30 My labs lists only labs that have not started, soonest first, and a cancelled booking leaves it', async () => {
    const tuesday = await booked(9, '2026-11-03');
    const monday = await booked(15, '2026-11-02');
    const ana = await signedIn('ana@tu-sofia.bg');
    await added(tuesday, 'ana@tu-sofia.bg');
    await added(monday, 'ana@tu-sofia.bg');
    // A booking whose slot is over, which Ana was in.
    const { id: hostId } = await userNamed('host@tu-sofia.bg');
    const { id: anaId } = await userNamed('ana@tu-sofia.bg');
    const past = await db.one("INSERT INTO bookings (user_id, lab_id, date, start_hour) VALUES ($1, $2, '2026-10-30', 10) RETURNING id", [hostId, lab.id]);
    await db.run('INSERT INTO participants (booking_id, user_id, seat) VALUES ($1, $2, 1)', [past.id, anaId]);

    const joined = await ana.get('/api/bookings/joined').expect(200);
    expect(joined.body.bookings.map((b) => [b.date, b.start_hour])).toEqual([['2026-11-02', 15], ['2026-11-03', 9]]);

    await host.delete(`/api/bookings/${monday}`).expect(204);
    expect((await ana.get('/api/bookings/joined').expect(200)).body.bookings.map((b) => b.id)).toEqual([tuesday]);
    expect(await placesIn(monday)).toEqual([]);
  });

  it('AC-30 the real clock is used when none is given', async () => {
    await signedIn('ana@tu-sofia.bg');
    const ana = await userNamed('ana@tu-sofia.bg');
    const { id: hostId } = await userNamed('host@tu-sofia.bg');
    const later = await db.one("INSERT INTO bookings (user_id, lab_id, date, start_hour) VALUES ($1, $2, '2099-12-31', 9) RETURNING id", [hostId, lab.id]);
    await db.run('INSERT INTO participants (booking_id, user_id) VALUES ($1, $2)', [later.id, ana.id]);
    const real = createParticipantService({ participants: createParticipantStore(db) });
    expect((await real.mine(ana)).map((b) => b.date)).toEqual(['2099-12-31']);
  });
});

describe('AC-31 one person per seat', () => {
  it('AC-31 a seat that someone else holds answers 409 "This seat is already taken", and nothing changes', async () => {
    const id = await booked();
    const ana = await signedIn('ana@tu-sofia.bg');
    const bob = await signedIn('bob@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg', 'bob@tu-sofia.bg');
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: 5 }).expect(200);
    const res = await bob.put(`/api/bookings/${id}/seat`).send({ seat: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This seat is already taken');
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: 5 }, { email: 'bob@tu-sofia.bg', seat: null }]);
  });

  it('AC-31 two users who pick the same seat at the same moment: one gets it, the other is refused', async () => {
    const id = await booked();
    for (const email of ['ana@tu-sofia.bg', 'bob@tu-sofia.bg']) await signedIn(email);
    await added(id, 'ana@tu-sofia.bg', 'bob@tu-sofia.bg');
    const people = [await userNamed('ana@tu-sofia.bg'), await userNamed('bob@tu-sofia.bg')];
    const results = await Promise.allSettled(people.map((p) => services.participantService.pickSeat(p, id, { seat: 5 })));
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected').reason.code).toBe('SEAT_TAKEN');
    expect((await placesIn(id)).filter((p) => p.seat === 5)).toHaveLength(1);
  });

  it('AC-31 a seat outside 1 to the lab\'s seats answers 400, someone not in the lab 403, and nothing changes', async () => {
    const id = await booked();
    const ana = await signedIn('ana@tu-sofia.bg');
    const cara = await signedIn('cara@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg');
    for (const seat of [0, 25, 2.5, -1, 'x', '', null]) {
      const res = await ana.put(`/api/bookings/${id}/seat`).send({ seat });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Pick a seat from 1 to 24');
    }
    await expect(services.participantService.pickSeat(await userNamed('ana@tu-sofia.bg'), id)).rejects.toMatchObject({ code: 'VALIDATION' });
    for (const agent of [cara, host]) {
      const res = await agent.put(`/api/bookings/${id}/seat`).send({ seat: 1 });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('You are not in this lab');
    }
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: null }]);
  });

  it('AC-31 once the lab has started, a seat cannot change (422 "This lab has already started")', async () => {
    const id = await booked(10);
    const ana = await signedIn('ana@tu-sofia.bg');
    await added(id, 'ana@tu-sofia.bg');
    clock = MONDAY_HALF_PAST_TEN;
    const res = await ana.put(`/api/bookings/${id}/seat`).send({ seat: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('This lab has already started');
    expect(await placesIn(id)).toEqual([{ email: 'ana@tu-sofia.bg', seat: null }]);
  });
});

// ---- The lab page -------------------------------------------------------------------

describe('AC-32 the lab page shows the seats', () => {
  it('AC-32 the host and admins see who sits where; a user sees which seats are taken, not who took them', async () => {
    const id = await booked(10);
    const ana = await signedIn('ana@tu-sofia.bg');
    await signedIn('bob@tu-sofia.bg');
    const admin = await signedIn('admin@tu-sofia.bg', 'admin');
    await added(id, 'ana@tu-sofia.bg', 'bob@tu-sofia.bg');
    await ana.put(`/api/bookings/${id}/seat`).send({ seat: 3 }).expect(200);
    const { id: anaId } = await userNamed('ana@tu-sofia.bg');
    const { id: bobId } = await userNamed('bob@tu-sofia.bg');
    const { id: hostId } = await userNamed('host@tu-sofia.bg');

    const asHost = (await host.get(`/api/bookings/${id}`).expect(200)).body;
    expect(asHost).toEqual({
      booking: {
        id, host_id: hostId, host_email: 'host@tu-sofia.bg', lab_id: lab.id, lab_name: 'Computer Lab 1', room: '1203',
        capacity: 24, date: '2026-11-02', start_hour: 10,
      },
      started: false,
      isHost: true,
      mySeat: null,
      seatsTaken: [3],
      participants: [
        { user_id: anaId, email: 'ana@tu-sofia.bg', seat: 3 },
        { user_id: bobId, email: 'bob@tu-sofia.bg', seat: null },
      ],
    });

    const asAdmin = (await admin.get(`/api/bookings/${id}`).expect(200)).body;
    expect(asAdmin.isHost).toBe(false);
    expect(asAdmin.participants).toEqual(asHost.participants);

    const asAna = (await ana.get(`/api/bookings/${id}`).expect(200)).body;
    expect(asAna).toMatchObject({ started: false, isHost: false, mySeat: 3, seatsTaken: [3] });
    expect(Object.keys(asAna).sort()).toEqual(['booking', 'isHost', 'mySeat', 'seatsTaken', 'started']); // no participants
  });

  it('AC-32 anyone else gets 403, a booking that does not exist 404, and a visitor 401', async () => {
    const id = await booked();
    const cara = await signedIn('cara@tu-sofia.bg');
    const other = await signedIn('other-host@tu-sofia.bg', 'host');
    for (const agent of [cara, other]) {
      const res = await agent.get(`/api/bookings/${id}`);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('You are not in this lab');
    }
    for (const missing of ['9999', 'abc']) {
      const res = await cara.get(`/api/bookings/${missing}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Booking not found');
    }

    const before = await rowCounts(db);
    await request(app).get(`/api/bookings/${id}`).expect(401);
    await request(app).get('/api/bookings/joined').expect(401);
    await request(app).post(`/api/bookings/${id}/participants`).send({ email: 'cara@tu-sofia.bg' }).expect(401);
    await request(app).delete(`/api/bookings/${id}/participants/1`).expect(401);
    await request(app).put(`/api/bookings/${id}/seat`).send({ seat: 1 }).expect(401);
    expect(await rowCounts(db)).toEqual(before);
  });

  it('AC-32 once the lab has started, or on a later day, the page says it has started', async () => {
    const id = await booked(10);
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.started).toBe(false);
    clock = new Date('2026-11-02T07:30:00Z'); // Monday 09:30: 10:00 has not started
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.started).toBe(false);
    clock = MONDAY_HALF_PAST_TEN;
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.started).toBe(true);
    clock = new Date('2026-11-03T06:00:00Z'); // Tuesday
    expect((await host.get(`/api/bookings/${id}`).expect(200)).body.started).toBe(true);
  });
});

// ---- The lab page in the browser ----------------------------------------------------

describe('AC-32 the lab page', () => {
  it('AC-32 /bookings/:id sends a visitor to /signin and opens for anyone signed in', async () => {
    const id = await booked();
    const guest = await request(app).get(`/bookings/${id}`).expect(302);
    expect(guest.headers.location).toBe('/signin');
    const cara = await signedIn('cara@tu-sofia.bg');
    const page = await cara.get(`/bookings/${id}`).expect(200);
    expect(page.text).toContain('<title>Lab · LabBookingBg</title>');
  });
});