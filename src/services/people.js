// The hosts and users on the admin page: add one, change their role, remove one.
const { AppError } = require('./errors');
const { EMAIL } = require('./auth');
const { wholeNumber } = require('./ids');

const ROLES = ['user', 'host']; // what the admin page may give; admins are set in the database

function createPeopleService({ users }) {
  // RULE AC-26: only an admin sees, adds, changes or removes hosts and users.
  function onlyAdmin(user, action) {
    if (user.role !== 'admin') throw new AppError('FORBIDDEN', `Only an admin can ${action}`);
  }

  // RULE AC-26: an admin account is never changed or removed here, so no admin can lock out
  // another admin, or themselves.
  async function hostOrUser(personId) {
    const id = wholeNumber(personId);
    const person = id === null ? undefined : await users.findById(id);
    if (!person) throw new AppError('NOT_FOUND', 'Account not found');
    if (person.role === 'admin') throw new AppError('FORBIDDEN', 'Admins are managed in the database, not here');
    return person;
  }

  function roleOrError(role) {
    if (!ROLES.includes(role)) throw new AppError('VALIDATION', 'Choose the role user or host');
    return role;
  }

  async function list(user) {
    onlyAdmin(user, 'see the hosts and users');
    return users.all();
  }

  // AC-23: the new account has no password. Its owner signs in with Google, and AC-9 joins
  // that sign-in to this account, because Google has verified the address.
  async function add(user, { email, role = 'user' } = {}) {
    onlyAdmin(user, 'add a host or a user');
    const address = String(email ?? '').trim().toLowerCase();
    if (!EMAIL.test(address)) throw new AppError('VALIDATION', 'Enter a valid email address');
    const added = await users.createWithRole(address, roleOrError(role));
    if (!added) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists');
    return added;
  }

  // AC-24
  async function setRole(user, personId, { role } = {}) {
    onlyAdmin(user, 'change a role');
    roleOrError(role);
    const person = await hostOrUser(personId);
    return users.setRole(person.id, role);
  }

  // AC-25: the account goes, with its sign-in methods, sessions, bookings and places in bookings.
  async function remove(user, personId) {
    onlyAdmin(user, 'remove a host or a user');
    const person = await hostOrUser(personId);
    await users.remove(person.id);
    return person;
  }

  return { list, add, setRole, remove };
}

module.exports = { createPeopleService };