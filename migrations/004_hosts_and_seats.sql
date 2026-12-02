-- 004: three roles, and the users a host adds to a booking, each with the seat they picked.
-- A host books a lab for one hour and adds users to it; each of those users picks one seat.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'host', 'admin'));

-- One row per user in a booking. seat is NULL until the user picks one, from 1 to the lab's capacity.
-- UNIQUE (booking_id, seat) is what stops two people taking the same seat, even at the same moment;
-- PostgreSQL counts every NULL as different, so any number of people can still be without a seat.
CREATE TABLE participants (
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat       INTEGER CHECK (seat > 0),
  PRIMARY KEY (booking_id, user_id),
  UNIQUE (booking_id, seat)
);

-- "My labs" looks up the bookings a user is in.
CREATE INDEX participants_by_user ON participants (user_id);