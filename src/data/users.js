// Data access for users and their sign-in identities.
function createUserStore(db) {
  return {
    findByEmail: (email) => db.one('SELECT id, email, password_hash, role FROM users WHERE email = $1', [email]),
    findById: (id) => db.one('SELECT id, email, role FROM users WHERE id = $1', [id]),
    // A new local user and their 'local' identity. One statement, so both rows are
    // saved or neither is.
    createLocal: (email, passwordHash) => db.one(
      `WITH u AS (INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, role),
            i AS (INSERT INTO identities (user_id, provider, provider_id) SELECT id, 'local', $1 FROM u)
       SELECT id, email, role FROM u`,
      [email, passwordHash],
    ),

        // The user who signed in with this provider account before, or undefined.
    findByIdentity: (provider, providerId) => db.one(
      `SELECT u.id, u.email, u.role FROM users u JOIN identities i ON i.user_id = u.id
       WHERE i.provider = $1 AND i.provider_id = $2`,
      [provider, providerId],
    ),
        addIdentity: (userId, provider, providerId) =>
      db.run('INSERT INTO identities (user_id, provider, provider_id) VALUES ($1, $2, $3)', [userId, provider, providerId]),
    // Removes the password and the 'local' identity of one user, in one statement.
    dropPassword: (userId) => db.run(
      `WITH gone AS (DELETE FROM identities WHERE user_id = $1 AND provider = 'local')
       UPDATE users SET password_hash = NULL WHERE id = $1`,
      [userId],
    ),
    // A new user with no password, and the provider identity they signed in with.
    createWithIdentity: (email, provider, providerId) => db.one(
      `WITH u AS (INSERT INTO users (email) VALUES ($1) RETURNING id, email, role),
            i AS (INSERT INTO identities (user_id, provider, provider_id) SELECT id, $2::text, $3::text FROM u)
       SELECT id, email, role FROM u`,
      [email, provider, providerId],
    ),
        // Every account, for the admin page, with the ways it can sign in.
    all: () => db.query(
      `SELECT u.id, u.email, u.role, u.password_hash IS NOT NULL AS has_password,
              EXISTS (SELECT 1 FROM identities i WHERE i.user_id = u.id AND i.provider = 'google') AS has_google
       FROM users u ORDER BY u.email`,
    ),
    // A new host or user an admin added: no password and no identity yet. Undefined when the address
    // already has an account; ON CONFLICT lets the UNIQUE email decide, even for two at once.
    createWithRole: (email, role) => db.one(
      'INSERT INTO users (email, role) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email, role',
      [email, role],
    ),
    setRole: (id, role) => db.one('UPDATE users SET role = $2 WHERE id = $1 RETURNING id, email, role', [id, role]),
    // Removes one user. Their identities, sessions, bookings and places in bookings go with them:
    // each of those tables is ON DELETE CASCADE on users (migrations 001 and 004).
    remove: (id) => db.run('DELETE FROM users WHERE id = $1', [id]),
  };
}

module.exports = { createUserStore };