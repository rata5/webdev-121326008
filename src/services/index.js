// Builds every service on one database. The HTTP app (src/app.js) and the MCP server
// (mcp-server/server.js) both start here, so both front doors get the same rules.
const { createUserStore } = require('../data/users');
const { createSessionStore } = require('../data/sessions');
const { createLabStore } = require('../data/labs');
const { createBookingStore } = require('../data/bookings');
const { createParticipantStore } = require('../data/participants');
const { createAuthService } = require('./auth');
const { createLabService } = require('./labs');
const { createBookingService } = require('./bookings');
const { createAssistantService } = require('./assistant');
const { createPeopleService } = require('./people');
const { createParticipantService } = require('./participants');

function createServices({ db, now, bcryptRounds, modelClient })  {
  const users = createUserStore(db);
  const auth = createAuthService({ users, sessions: createSessionStore(db), bcryptRounds });
  const labService = createLabService({ labs: createLabStore(db), now });
  const bookingService = createBookingService({ bookings: createBookingStore(db), now });
  const assistant = createAssistantService({ labService, client: modelClient, now });
  const peopleService = createPeopleService({ users });
  const participantService = createParticipantService({ participants: createParticipantStore(db), users, now });
  return { auth, labService, bookingService, assistant, peopleService, participantService };
}

module.exports = { createServices };