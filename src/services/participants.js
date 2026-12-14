// The people in a booked lab: its host adds and removes users, and each user picks one numbered seat.
const { AppError } = require('./errors');
const { EMAIL } = require('./auth');
const { localNow } = require('./labs');
const { wholeNumber } = require('./ids');

function createParticipantService({ participants, users, now = () => new Date(), timeZone = 'Europe/Sofia' }) {
  async function bookingOr404(bookingId) {
    const id = wholeNumber(bookingId);
    const booking = id === null ? undefined : await participants.booking(id);
    if (!booking) throw new AppError('NOT_FOUND', 'Booking not found');
    return booking;
  }

  // A slot that has started, like a past slot in AC-3, can no longer change.
  function hasStarted(booking) {
    const today = localNow(now(), timeZone);
    return booking.date < today.date || (booking.date === today.date && booking.start_hour <= today.hour);
  }

  // RULE AC-28, AC-29: only the host who made the booking changes who is in it, and only before it starts.
  function onlyHostBeforeStart(user, booking) {
    if (booking.host_id !== user.id) throw new AppError('FORBIDDEN', 'Only the host of this lab can change who is in it');
    if (hasStarted(booking)) throw new AppError('STARTED', 'This lab has already started');
  }

  // AC-32: the booking page. Its host, the users in it and admins may see it.
  async function show(user, bookingId) {
    const booking = await bookingOr404(bookingId);
    const people = await participants.list(booking.id);
    const me = people.find((p) => p.user_id === user.id);
    const isHost = booking.host_id === user.id;
    if (!isHost && !me && user.role !== 'admin') throw new AppError('FORBIDDEN', 'You are not in this lab');
    return {
      booking,
      started: hasStarted(booking),
      isHost,
      mySeat: me ? me.seat : null,
      seatsTaken: people.filter((p) => p.seat !== null).map((p) => p.seat),
      // Who sits where is for the host and admins; a user sees only which seats are taken.
      participants: me ? undefined : people,
    };
  }

  // AC-28
  async function add(user, bookingId, { email } = {}) {
    const booking = await bookingOr404(bookingId);
    onlyHostBeforeStart(user, booking);
    const address = String(email ?? '').trim().toLowerCase();
    if (!EMAIL.test(address)) throw new AppError('VALIDATION', 'Enter a valid email address');
    const person = await users.findByEmail(address);
    if (!person) throw new AppError('NOT_FOUND', 'There is no account with this email');
    if (person.role !== 'user') throw new AppError('VALIDATION', 'Only a user can join a lab, not a host or an admin');
    // RULE AC-28: never more people than seats. Counting and adding happen while the booking's
    // row is locked, so two additions sent at the same moment cannot both take the last seat.
    return participants.forBooking(booking.id, async (inside) => {
      if (await inside.find(booking.id, person.id)) throw new AppError('ALREADY_IN', 'This user is already in this lab');
      if ((await inside.count(booking.id)) >= booking.capacity) throw new AppError('LAB_FULL', 'This lab has no free seats left');
      await inside.add(booking.id, person.id);
      return { user_id: person.id, email: person.email, seat: null };
    });
  }

  // AC-29: the user's place goes, and with it their seat.
  async function remove(user, bookingId, participantId) {
    const booking = await bookingOr404(bookingId);
    onlyHostBeforeStart(user, booking);
    const id = wholeNumber(participantId);
    if (id === null) throw new AppError('NOT_FOUND', 'This user is not in this lab');
    const gone = await participants.remove(booking.id, id);
    if (!gone) throw new AppError('NOT_FOUND', 'This user is not in this lab');
  }

  // AC-30, AC-31
  async function pickSeat(user, bookingId, { seat } = {}) {
    const booking = await bookingOr404(bookingId);
    if (!(await participants.find(booking.id, user.id))) throw new AppError('FORBIDDEN', 'You are not in this lab');
    if (hasStarted(booking)) throw new AppError('STARTED', 'This lab has already started');
    const number = wholeNumber(seat);
    if (number === null || number < 1 || number > booking.capacity) {
      throw new AppError('VALIDATION', `Pick a seat from 1 to ${booking.capacity}`);
    }
    // RULE AC-31: one person per seat. UNIQUE (booking_id, seat) decides, so two people who pick
    // the same seat at the same moment cannot both get it; setSeat() answers null to the second.
    const picked = await participants.setSeat(booking.id, user.id, number);
    if (!picked) throw new AppError('SEAT_TAKEN', 'This seat is already taken');
    return picked;
  }

  // AC-30: "My labs", the upcoming bookings this user was added to, soonest first.
  async function mine(user) {
    const today = localNow(now(), timeZone);
    return participants.upcomingFor(user.id, today.date, today.hour);
  }

  return { show, add, remove, pickSeat, mine };
}

module.exports = { createParticipantService };