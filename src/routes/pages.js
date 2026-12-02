// The HTML screens. A guest is sent to sign in; a signed-in user goes to the lab list.
const path = require('node:path');
const express = require('express');
const { SIGNIN_ERRORS } = require('./auth');

const page = (name) => path.join(__dirname, '..', 'pages', name);

function pageRoutes() {
  const router = express.Router();
  router.get('/', (req, res) => res.redirect(req.user ? '/labs' : '/signin'));
  router.get('/signin', (req, res) => {
    if (req.user) return res.redirect('/labs');
    // R14: show only the sentences the Google callback sends; any other ?error= text is dropped.
    if (req.query.error !== undefined && !SIGNIN_ERRORS.includes(req.query.error)) return res.redirect('/signin');
    return res.sendFile(page('signin.html'));
  });

  router.get('/labs', (req, res) => (req.user ? res.sendFile(page('labs.html')) : res.redirect('/signin')));
  // AC-26: the admin page. It holds no data itself: everything on it comes from the admin
  // API, where the services check the role again on every request.
  router.get('/admin', (req, res) => {
    if (!req.user) return res.redirect('/signin');
    if (req.user.role !== 'admin') return res.status(403).type('text').send('Only an admin can open this page.');
    return res.sendFile(page('admin.html'));
  });

  // AC-32: one booked lab, with its seats and the people in it. The page asks
  // GET /api/bookings/:id, which decides who may see it.
  router.get('/bookings/:id', (req, res) => (req.user ? res.sendFile(page('booking.html')) : res.redirect('/signin')));
  return router;
}

module.exports = { pageRoutes };
