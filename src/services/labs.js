// The lab list: every lab with its free and taken one-hour slots on one date.
const { AppError } = require('./errors');
const { wholeNumber } = require('./ids');

const FIRST_HOUR = 8; // first slot starts 08:00
const LAST_HOUR = 19; // last slot starts 19:00 and ends 20:00

const pad = (n) => String(n).padStart(2, '0');

// "2026-11-03" -> a Date at UTC midnight, or null if it is not a real date.
function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return date.toISOString().slice(0, 10) === value ? date : null;
}

// Today's date and the current hour where the labs are, e.g. { date: '2026-11-02', hour: 10 }.
function localNow(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function createLabService({ labs, now = () => new Date(), timeZone = 'Europe/Sofia' }) {
  async function listWithSlots(date) {
    const day = parseDate(date);
    if (!day) throw new AppError('VALIDATION', 'Choose a valid date (YYYY-MM-DD)');
    const weekday = day.getUTCDay();
    const open = weekday >= 1 && weekday <= 5; // Monday to Friday

    const today = localNow(now(), timeZone);
    // A slot is past when its day is before today, or it is today and its hour has started.
    const isPast = (hour) => date < today.date || (date === today.date && hour <= today.hour);

    const taken = new Set((await labs.takenSlotsOn(date)).map((b) => `${b.lab_id}:${b.start_hour}`));
    return {
      date,
      open,
      labs: (await labs.all()).map((lab) => ({
        ...lab,
        slots: open
          ? Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => {
              const hour = FIRST_HOUR + i;
              const free = !taken.has(`${lab.id}:${hour}`);
              const past = isPast(hour);
              // RULE AC-3, AC-16: a slot can be booked when it is free and has not started.
              return { hour, label: `${pad(hour)}:00–${pad(hour + 1)}:00`, free, past, bookable: free && !past };
            })
          : [],
      })),
    };
  }

    // AC-7, AC-8: only an admin adds a lab, and it needs a name, a room and a capacity.
  async function addLab(user, { name, room, capacity } = {}) {
    if (user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can add a lab');
    const lab = { name: String(name ?? '').trim(), room: String(room ?? '').trim(), capacity: Number(capacity) };
    if (!lab.name || lab.name.length > 60 || !lab.room || lab.room.length > 20
        || !Number.isInteger(lab.capacity) || lab.capacity < 1 || lab.capacity > 500) {
      throw new AppError('VALIDATION', 'Give the lab a name, a room number and a capacity from 1 to 500');
    }
        return labs.add(lab);
  }

  // AC-21: only an admin removes a lab. Its bookings, and the people in them, go with it (ON DELETE CASCADE).
  async function removeLab(user, labId) {
    if (user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can remove a lab');
    const id = wholeNumber(labId);
    if (id === null) throw new AppError('NOT_FOUND', 'Lab not found');
    const lab = await labs.remove(id);
    if (!lab) throw new AppError('NOT_FOUND', 'Lab not found');
    return lab;
  }

  // AC-22: only an admin changes how many seats a lab has, from 1 to 500, as for a new lab.
  async function setSeats(user, labId, { capacity } = {}) {
    if (user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can change the seats of a lab');
    const seats = Number(capacity);
    if (!Number.isInteger(seats) || seats < 1 || seats > 500) {
      throw new AppError('VALIDATION', 'Give the lab a number of seats from 1 to 500');
    }
    const id = wholeNumber(labId);
    if (id === null) throw new AppError('NOT_FOUND', 'Lab not found');
    const today = localNow(now(), timeZone);
    // RULE AC-22: never fewer seats than a booking that has not started already uses.
    if (seats < await labs.seatsNeeded(id, today.date, today.hour)) {
      throw new AppError('SEATS_IN_USE', 'Some upcoming bookings in this lab need more seats than that');
    }
    const lab = await labs.setCapacity(id, seats);
    if (!lab) throw new AppError('NOT_FOUND', 'Lab not found');
    return lab;
  }

  const todayDate = () => localNow(now(), timeZone).date;
  return { listWithSlots, addLab, removeLab, setSeats, todayDate };
}

module.exports = { createLabService, parseDate, localNow, FIRST_HOUR, LAST_HOUR };
