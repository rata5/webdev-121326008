// HTTP routes for the hosts and users on the admin page. A handler reads the request and turns
// the answer or the AppError into a status code; the rules are in src/services/people.js.
const express = require('express');
const { requireUserApi, sendError } = require('./http');

function userRoutes({ peopleService }) {
  const router = express.Router();

  // GET /api/users  (admins only)
  router.get('/', requireUserApi, async (req, res) => {
    try {
      res.json({ users: await peopleService.list(req.user) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/users  { "email": "maria@tu-sofia.bg", "role": "host" }  (admins only)
  router.post('/', requireUserApi, async (req, res) => {
    try {
      res.status(201).json({ user: await peopleService.add(req.user, req.body ?? {}) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // PATCH /api/users/12  { "role": "host" }  (admins only)
  router.patch('/:id', requireUserApi, async (req, res) => {
    try {
      res.json({ user: await peopleService.setRole(req.user, req.params.id, req.body ?? {}) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // DELETE /api/users/12  (admins only)
  router.delete('/:id', requireUserApi, async (req, res) => {
    try {
      await peopleService.remove(req.user, req.params.id);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}

module.exports = { userRoutes };