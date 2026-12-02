// Data access for the users a host added to a booking, and the seat each one picked.
// "Upcoming" means the slot has not started yet: a later date, or today at a later hour.
const UPCOMING = '(b.date > $2 OR (b.date = $2 AND b.start_hour > $3))';
const UNIQUE_VIOLATION = '23505'; // PostgreSQL's error code when a UNIQUE constraint refuses a row

function createParticipantStore(db) {
  return {
    // One booking with its lab and its host, or undefined.
    booking: (bookingId) => db.one(
      `SELECT b.id, b.user_id AS host_id, u.email AS host_email, b.lab_id, l.name AS lab_name, l.room,
              l.capacity, b.date, b.start_hour
       FROM bookings b JOIN labs l ON l.id = b.lab_id JOIN users u ON u.id = b.user_id
       WHERE b.id = $1`,
      [bookingId],
    ),

    // Everyone in a booking, with their seat (null until they pick one).
    list: (bookingId) => db.query(
      `SELECT p.user_id, u.email, p.seat FROM participants p JOIN users u ON u.id = p.user_id
       WHERE p.booking_id = $1 ORDER BY u.email`,
      [bookingId],
    ),

    find: (bookingId, userId) =>
      db.one('SELECT user_id, seat FROM participants WHERE booking_id = $1 AND user_id = $2', [bookingId, userId]),

    // Runs fn(store) in one transaction that first locks the booking's row, so two additions to
    // the same booking wait for each other, and the second one counts the first.
    forBooking: (bookingId, fn) => db.transaction(async (tx) => {
      await tx.query('SELECT id FROM bookings WHERE id = $1 FOR UPDATE', [bookingId]);
      return fn(createParticipantStore(tx));
    }),

    count: async (bookingId) =>
      (await db.one('SELECT COUNT(*)::int AS n FROM participants WHERE booking_id = $1', [bookingId])).n,

    add: (bookingId, userId) =>
      db.run('INSERT INTO participants (booking_id, user_id) VALUES ($1, $2)', [bookingId, userId]),

    // The removed place, or undefined when this user was not in the booking.
    remove: (bookingId, userId) =>
      db.one('DELETE FROM participants WHERE booking_id = $1 AND user_id = $2 RETURNING user_id', [bookingId, userId]),

    // The user's place with the new seat, or null when UNIQUE (booking_id, seat) refused it:
    // somebody else holds that seat, even if they got it a millisecond ago.
    async setSeat(bookingId, userId, seat) {
      try {
        return await db.one(
          'UPDATE participants SET seat = $3 WHERE booking_id = $1 AND user_id = $2 RETURNING user_id, seat',
          [bookingId, userId, seat],
        );
      } catch (err) {
        if (err.code === UNIQUE_VIOLATION) return null;
        throw err;
      }
    },

    // "My labs": the upcoming bookings this user is in, soonest first.
    upcomingFor: (userId, today, hour) => db.query(
      `SELECT b.id, l.name AS lab_name, l.room, b.date, b.start_hour, u.email AS host_email, p.seat
       FROM participants p JOIN bookings b ON b.id = p.booking_id
       JOIN labs l ON l.id = b.lab_id JOIN users u ON u.id = b.user_id
       WHERE p.user_id = $1 AND ${UPCOMING}
       ORDER BY b.date, b.start_hour`,
      [userId, today, hour],
    ),
  };
}

module.exports = { createParticipantStore };