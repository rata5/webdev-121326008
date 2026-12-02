// HTTP routes for booking a slot and cancelling it, and for the people and seats in a booking.
// A handler reads the request, calls a service, and turns the answer or the AppError into a
// status code. No rule lives here: see src/services/bookings.js and src/services/participants.js.
const express = require('express');
const { requireUserApi, sendError } = require('./http');

function bookingRoutes({ bookingService, participantService }) {
  const router = express.Router();

  // POST /api/bookings  { "labId": 1, "date": "2026-11-23", "hour": 10 }  (hosts only)
  router.post('/', requireUserApi, async (req, res) => {
    try {
      const booking = await bookingService.book(req.user, req.body ?? {});
      res.status(201).json({ booking, message: 'Booking confirmed' });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/bookings/mine  (the bookings a host made)
  router.get('/mine', requireUserApi, async (req, res) => {
    try {
      res.json({ bookings: await bookingService.upcomingFor(req.user) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/bookings/joined  ("My labs": the bookings a user was added to)
  router.get('/joined', requireUserApi, async (req, res) => {
    try {
      res.json({ bookings: await participantService.mine(req.user) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/bookings/42  (its host, the users in it, and admins)
  router.get('/:id', requireUserApi, async (req, res) => {
    try {
      res.json(await participantService.show(req.user, req.params.id));
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/bookings/42/participants  { "email": "ana@tu-sofia.bg" }  (the booking's host)
  router.post('/:id/participants', requireUserApi, async (req, res) => {
    try {
      res.status(201).json({ participant: await participantService.add(req.user, req.params.id, req.body ?? {}) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // DELETE /api/bookings/42/participants/7  (the booking's host)
  router.delete('/:id/participants/:userId', requireUserApi, async (req, res) => {
    try {
      await participantService.remove(req.user, req.params.id, req.params.userId);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  // PUT /api/bookings/42/seat  { "seat": 7 }  (a user in the booking)
  router.put('/:id/seat', requireUserApi, async (req, res) => {
    try {
      res.json({ seat: (await participantService.pickSeat(req.user, req.params.id, req.body ?? {})).seat });
    } catch (err) {
      sendError(res, err);
    }
  });

  // DELETE /api/bookings/42
  router.delete('/:id', requireUserApi, async (req, res) => {
    try {
      await bookingService.cancel(req.user, req.params.id);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}

module.exports = { bookingRoutes };