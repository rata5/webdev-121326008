// Data access for labs and the bookings that make a slot taken.
function createLabStore(db) {
  return {
    all: () => db.query('SELECT id, name, room, capacity FROM labs ORDER BY name'),
    takenSlotsOn: (date) => db.query('SELECT lab_id, start_hour FROM bookings WHERE date = $1', [date]),
    add: ({ name, room, capacity }) =>
      db.one('INSERT INTO labs (name, room, capacity) VALUES ($1, $2, $3) RETURNING id, name, room, capacity', [name, room, capacity]),
        // The removed lab, or undefined when there is no such lab. Its bookings and the places in them
    // go with it: bookings.lab_id (migration 001) and participants.booking_id (migration 004) are ON DELETE CASCADE.
    remove: (id) => db.one('DELETE FROM labs WHERE id = $1 RETURNING id, name, room, capacity', [id]),
    // The lab with its new number of seats, or undefined when there is no such lab.
    setCapacity: (id, capacity) =>
      db.one('UPDATE labs SET capacity = $2 WHERE id = $1 RETURNING id, name, room, capacity', [id, capacity]),
    // The most seats any booking of this lab that has not started needs: its highest seat taken,
    // or its number of people if that is more. 0 when there is none.
    seatsNeeded: async (id, today, hour) => (await db.one(
      `SELECT COALESCE(MAX(GREATEST(COALESCE(p.top_seat, 0), p.people)), 0)::int AS n
       FROM bookings b
       JOIN (SELECT booking_id, MAX(seat) AS top_seat, COUNT(*) AS people FROM participants GROUP BY booking_id) p
         ON p.booking_id = b.id
       WHERE b.lab_id = $1 AND (b.date > $2 OR (b.date = $2 AND b.start_hour > $3))`,
      [id, today, hour],
    )).n,
  };
}

module.exports = { createLabStore };