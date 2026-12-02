// An id arrives as a number (from JSON) or as text (from a URL such as /api/labs/7).
// Both mean the same row. Used by every service that looks a row up by its id.
const MAX_ID = 2147483647; // the largest number a PostgreSQL INTEGER column holds

// 7 or "7" -> 7. Anything else (null, "", "7.5", "seven", a number too big for an id) -> null.
function wholeNumber(value) {
  const n = Number.isInteger(value) ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null;
  return n !== null && Math.abs(n) <= MAX_ID ? n : null;
}

module.exports = { wholeNumber };