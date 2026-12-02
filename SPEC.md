# LabBookingBg

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option
Lab booking.

## Goals
- A user can see every lab and which time slots are free on a chosen date
- A host can book one free slot in one lab, and it then shows as taken for everyone
- A host can see their own upcoming bookings and cancel one, which frees the slot again
- Two hosts cannot book the same lab for the same slot; the second one gets a clear error
- An admin can add a lab with a name, room number and capacity
- An admin can remove a lab, change how many seats it has, and add, change and remove hosts and users on an admin page
- A host adds users to a lab they booked and can remove them; each of those users picks one numbered seat, and two users cannot take the same seat

## Non-goals
- No equipment booking: Book the whole room only
- No recurring booking: Each booking is one slot on one date
- No payments: Booking a lab is free

## Constraints
- Bookings are stored in PostgreSQL (Neon) and survive a server restart and a redeploy
- A slot is one hour, between 08:00 and 20:00, Monday to Friday
- Only a host books a lab; a user or an admin who tries gets 403
- A host cannot book a slot in the past; the API answers 422
- A host can hold at most 3 upcoming bookings; the 4th is refused
- Only the host who made a booking (or an admin) can cancel it; anyone else gets 403
- A lab never has more people in it than seats, and a seat never has more than one person

## The model feature
<!-- Which model, which modality, and what it does for a user.
     Name three things or the check fails: the input it receives, the output it produces,
     and what happens when the model is slow, rate-limited or wrong. -->
- Model: Google Gemini `gemini-2.5-flash` (text in, text out) through the Gemini API; the key comes from the `GEMINI_API_KEY` environment variable and is never committed or logged. It powers "Find me a slot": a signed-in user describes in plain words when they need a lab, and gets suggested free slots.
- Input: the user's request as typed (e.g. "a lab with at least 20 seats on Thursday afternoon"), today's date, and the list of labs (name, room, capacity) with their free slots for the next 7 days, read from the database. No names, emails or other personal data are sent to the model.
- Output: JSON with up to 3 suggestions, each `{ labId, date, startHour, reason }`. The server re-checks every suggestion against the database (the lab exists, the slot is free, within 08:00–20:00 Monday to Friday, not in the past) and drops any that fail. The rest are shown as cards labelled "Suggestion" with a "Book" button; nothing is booked until the user clicks it.
- When it fails: while waiting, the button shows "Thinking…" and is disabled. Slow: after a 10-second timeout the user sees "The assistant is taking too long. Here are the free slots for the day you picked instead." Rate-limited (HTTP 429) or provider down: "The assistant is unavailable right now, you can still pick a slot from the list." Both cases use a fallback with no model: the first 3 free slots on the chosen date, from the database. Wrong: suggestions that fail the re-check are dropped; if none are left, "No matching free slot found, try another day." The lab list and manual booking keep working in every case.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Local: e-mail and password, stored as a bcrypt hash.
- Provider: Sign in with Google, the authorization-code flow, on the server.
- Linking: matched on Google's account id. The first Google sign-in joins the account with the same address, or creates an account without a password, but only when Google marks the address as verified; an unverified address is refused.
- Roles: `user`, `host` and `admin`. A host books labs and chooses the users in them; a user picks a seat in a lab a host added them to; an admin manages the labs, the hosts and the users. An account made on the sign-up form is a user. The first admin is set once in the database; after that, an admin adds a host or a user on the admin page by email alone (an account with no password), and that person signs in with Google, which joins the account through the linking rule above.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
| Tool | What it does | Who may call it |
| --- | --- | --- |
| `list_labs` | List every lab with its name, room number and capacity. Use it when the user asks which labs exist or which lab is big enough for a group. | Any signed-in user |
| `find_free_slots` | Return the free one-hour slots (08:00–20:00, Monday to Friday) for one lab or all labs on a given date. Use it when the user asks when a lab is free or wants to book and has not picked a slot yet. | Any signed-in user |
| `book_slot` | Book one free slot in one lab for the host the server is signed in as. Refuses a user who is not a host, past slots, taken slots, and a 4th upcoming booking, with the same messages as the website. Use it only after the user has confirmed the lab, date and hour. | A host, for themselves only |
| `list_my_bookings` | List the upcoming bookings of the user the server is signed in as, with lab, date and hour. Use it when the user asks what they have booked or wants to cancel something. | Any signed-in user, own bookings only |
| `cancel_booking` | Cancel one booking by its id, which frees the slot again. Refuses with "not allowed" if the booking belongs to someone else. Use it when the user asks to cancel a booking they own. | The booking's owner, or an admin |

## UI
<!-- Stack, and the three or more screens. The graded checklist lives in docs/UI.md. -->
- Stack: Node 22 with Express for the HTTP API and the MCP server (same service layer); PostgreSQL (Neon) through `pg`, and PGlite in the tests; plain HTML, CSS and JavaScript pages served by Express (no frontend framework and no build step), with CSS design tokens; sessions in an HTTP-only cookie; Google sign-in through OpenID Connect; the model through the Gemini API; tests with Vitest and Supertest. Express serves the API and the pages on port 3000.
- Screens:
  1. Sign in / Sign up: email and password form, "Sign in with Google" button, link between the two forms.
  2. Lab list (Slice 1): a date picker and every lab with its free and taken one-hour slots for that day; for a host, a free slot has a "Book" button. For hosts, the "Find me a slot" box sits at the top of this screen: the host types a request and sees up to 3 suggestions labelled "Suggestion".
  3. My bookings (hosts, on the lab list): the host's upcoming bookings with lab, date and hour, each with a "People and seats" link and a "Cancel" button; when empty it says "No bookings yet" with a link to the lab list.
  4. My labs (users, on the lab list): the labs a host added the user to, with lab, room, date, hour, host and seat, each with a "Pick a seat" or "Change seat" link; when empty it says "No labs yet".
  5. Lab page (`/bookings/:id`, for its host, the users in it and admins): the seats numbered from 1 to the lab's capacity, each free, taken or the user's own; a user picks a free seat; the host adds users by email, removes them, and sees who sits where.
  6. Admin (`/admin`, only for admins; the lab list's header links to it): add a lab (name, room, seats), change a lab's number of seats, remove a lab with its bookings; add a host or a user by email, change their role, remove them.

  Not built:
  7. Profile: email, linked sign-in methods, "Link Google account" and "Set a password" buttons, sign out.

- Every screen has a loading, empty, error and success state, and works at 380, 768 and 1280 px wide; the full checklist is in `docs/UI.md`.

## Architecture
<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->
Request traced: a user finds an empty slot, "POST /api/bookings ".
1.Browser: "public/labs.js" sends the request when the user reserves a spot.
2.Session: "src/routes/bookings.js" reads the signed cookie and puts the user on `req.user`; `requireUser` answers 401 cookie is missing.
3.Route: "src/routes/bookings.js" takes the id from the URL and calls "bookingService.book(req.user, req.body)".
4.Service: "src/services/bookings.js" checks that the lab exists (404), is already booked by user (403), is not already occupied by another user (409), and is within the premitted hours.
5.Data access: "src/data/bookings.js" runs "'INSERT INTO bookings (user_id, lab_id, date, start_hour) VALUES ($1, $2, $3, $4) RETURNING id, user_id, lab_id, date, start_hour'".
6.Database: the labs table in PostgreSQL, where it checks if labs are taken.

| Screen                          | Rendered on | Why | What the user sees while data loads |
| ------                          | ----------- | --- | ----------------------------------- |
| Sign in / Sign up               | signin.html | rendering on the server avoids an empty page with a spinner before the description appears |                                              directly shows the sign in form|
| Lab list, with "Find me a slot" | labs.js     | otherwise it would refresh the page everytime a spot was marked | the lists with labs and their own booked seats|
| My bookings                     | labs.js     | otherwise it would refresh the whole page when cancelling a booking| the lists with labs and their own booked seats|
| Profile                         | not build yet
| My labs                         | labs.js     | the lab list and "My labs" load side by side, so a user sees their seat without leaving the lab list | "Loading your labs…" |
| Lab page (people and seats)     | booking.html + booking.js | picking a seat or adding a person redraws the seats in place instead of reloading the page | "Loading the lab…" |
| Admin                           | admin.html + admin.js | every add, seat change, role change and removal updates its list in place instead of reloading the page | "Loading labs…" and "Loading hosts and users…" |

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title.
     Say who acts, what they see, and what must be true in the database. -->

- [AC-1] A host who books a free slot (POST /api/bookings) gets 201 and sees "Booking confirmed", and one new row appears in bookings with their user id, the lab id, the date and the hour.
- [AC-2] A second host who tries to book the same lab for the same slot gets 409 and sees "This slot is already taken", and no new row appears in bookings.
- [AC-3] A host who tries to book a slot that has already started gets 422 and sees "You cannot book a past slot", and no new row appears in bookings.
- [AC-4] A host who already has 3 upcoming bookings and tries to book a 4th gets 409 and sees "You can have at most 3 upcoming bookings", and no new row appears in bookings. Bookings whose slot has started do not count.
- [AC-5] A host who cancels their own booking (DELETE /api/bookings/:id) gets 204, sees it disappear from "My bookings", the slot shows as free again, and the row is removed from bookings, with the places of the users in it.
- [AC-6] Anyone signed in who tries to cancel another host's booking gets 403 and sees "You can only cancel your own bookings", and the row in bookings is unchanged. An admin may cancel any booking.
- [AC-7] An admin who adds a lab with a name, room number and capacity sees it in the lab list, and one new row appears in `labs` with those values.
- [AC-8] A non-admin user who tries to add a lab gets HTTP 403, and no new row appears in `labs`.
- [AC-9] A user with a password account who signs in with Google using the same address, which Google marks as verified, lands in that same account: no new row appears in `users`, and one `google` row appears in `identities`.
- [AC-10] With no `GEMINI_API_KEY` set, a host who asks "Find me a slot" sees "The assistant is unavailable right now, you can still pick a slot from the list." and up to 3 free slots for the chosen date, read from the database.
- [AC-11] The MCP tool `book_slot`, asked to book a slot that is already taken, refuses with "This slot is already taken", the same message the API returns, and no new row appears in `bookings`.

### Slice 1: sign-in and the lab list
- [AC-12] A visitor who opens `/labs` without signing in is redirected to `/signin` (302), `GET /api/labs` answers 401, and no row is added or changed in any table.
- [AC-13] A user who signs in and opens `/labs` for a weekday sees every lab from the `labs` table with its 12 one-hour slots from 08:00 to 20:00, each marked "Free" or "Taken" to match the rows in `bookings` for that date.
- [AC-14] Deleting one row from `labs` in the database and reloading `/labs` removes that lab from the screen.
- [AC-15] A user who signs in with a wrong password sees "Wrong email or password", and no row is added to `sessions`.
- [AC-16] On today's date, slots whose start time has already passed are shown as "Past", not "Free".

### Slice 2: booking a slot and cancelling it
<!--the slice also covers AC-1 to AC-6-->
- [AC-17] A visitor who is not signed in gets 401 from POST /api/bookings, DELETE /api/bookings/:id and GET /api/bookings/mine, and no row changes in bookings.
- [AC-18] Booking a lab id that does not exist gets 404 "Lab not found", cancelling a booking id that does not exist gets 404 "Booking not found", and no row changes in bookings.
- [AC-19] Booking a Saturday or Sunday, or an hour outside 08:00-20:00, gets 422 "Labs can be booked Monday to Friday, 08:00 to 20:00"; a request without a lab id, a real date (YYYY-MM-DD) and a whole hour gets 400; no row is added to bookings.
- [AC-20] A signed-in host who opens "My bookings" sees only their own upcoming bookings, soonest first, with lab, room, date and hour; with none, it says "No bookings yet" and points to the lab list.

### Admin page: labs, hosts and users
- [AC-21] An admin who removes a lab (DELETE /api/labs/:id) gets 204; the lab is gone from the lab list, and its row in `labs`, all of its rows in `bookings` and the rows of those bookings in `participants` are removed. A lab id that does not exist gets 404 "Lab not found".
- [AC-22] An admin who changes a lab's seats (PATCH /api/labs/:id with a whole number from 1 to 500) gets 200 and the lab list shows the new number, which is the `capacity` in `labs`. Any other value gets 400 "Give the lab a number of seats from 1 to 500". Fewer seats than a booking that has not started needs (the number of people in it, or the highest seat taken in it) gets 409 "Some upcoming bookings in this lab need more seats than that". In both cases the row is unchanged.
- [AC-23] An admin who adds a host or a user by email (POST /api/users with the role `host` or `user`; `user` when no role is given) gets 201, and one new row appears in `users` with that address, that role and no password. When that person signs in with Google with the same verified address, they land in that account: no new row in `users`, and one `google` row in `identities`. An address that already has an account gets 409 "An account with this email already exists", any other role gets 400 "Choose the role user or host", and no row is added.
- [AC-24] An admin who changes the role of a host or a user (PATCH /api/users/:id with `host` or `user`) gets 200, and `role` in `users` changes; a user made a host can book from then on. Any other role gets 400 "Choose the role user or host"; an account that does not exist gets 404 "Account not found". Bookings and seats that already exist do not change.
- [AC-25] An admin who removes a host or a user (DELETE /api/users/:id) gets 204; their row in `users` and their rows in `identities`, `sessions`, `bookings` and `participants` are removed, so a removed host's slots show as free and a removed user's seats are free again. An account that does not exist gets 404 "Account not found".
- [AC-26] A signed-in host or user gets 403 from GET, POST, PATCH and DELETE /api/users and from PATCH and DELETE /api/labs/:id, and no row changes; a visitor who is not signed in gets 401. An admin account cannot be changed or removed there, not even by itself: 403 "Admins are managed in the database, not here". Opening `/admin` sends a visitor to `/signin` (302) and answers 403 to a host or a user.

### Hosts and users: who is in a lab, and who sits where
- [AC-27] A user or an admin who tries to book a slot (POST /api/bookings, or the MCP tool `book_slot`) gets 403 "Only a host can book a lab", and no row is added to `bookings`.
- [AC-28] The host of a booking who adds a user by email (POST /api/bookings/:id/participants) gets 201, and one new row appears in `participants` with no seat. An address with no account gets 404 "There is no account with this email"; a host or an admin gets 400 "Only a user can join a lab, not a host or an admin"; someone already in it gets 409 "This user is already in this lab"; when the lab has as many people as seats, the next one gets 409 "This lab has no free seats left", even when two are added at the same moment. No row is added in those cases.
- [AC-29] The host of a booking who removes a user from it (DELETE /api/bookings/:id/participants/:userId) gets 204; their row in `participants` is removed, so their seat is free again. Someone who is not in it gets 404 "This user is not in this lab". Anyone but the booking's host, admins included, gets 403 "Only the host of this lab can change who is in it", and once its slot has started the host gets 422 "This lab has already started"; no row changes in those cases.
- [AC-30] A user the host added sees the lab under "My labs" (GET /api/bookings/joined: only labs that have not started, soonest first, with lab, room, date, hour, host and seat). They pick a free seat (PUT /api/bookings/:id/seat) and get 200, and `seat` in their row in `participants` is that number; picking another seat moves them and frees the first. When the host cancels the booking, it leaves "My labs".
- [AC-31] A seat someone else holds gets 409 "This seat is already taken", also when two users pick it at the same moment; a seat outside 1 to the lab's number of seats gets 400 "Pick a seat from 1 to N"; someone who is not in the lab gets 403 "You are not in this lab"; once the slot has started, 422 "This lab has already started". The row in `participants` is unchanged in those cases.
- [AC-32] The lab page (`/bookings/:id`, GET /api/bookings/:id) shows the lab, its date and hour, its host, and the seats from 1 to its number of seats with the ones taken; the host and admins also see who is in it and where each person sits, while a user in it sees which seats are taken but not by whom. Anyone else gets 403 "You are not in this lab", a booking that does not exist gets 404 "Booking not found", and a visitor is sent to `/signin`.

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | `test/bookings.api.test.js`: "AC-1 POST /api/bookings answers 201…" |
| AC-2 | `test/bookings.api.test.js`: "AC-2 a second user booking the same slot gets 409…" |
| AC-3 | `test/bookings.api.test.js`: "AC-3 booking a slot on an earlier day gets 422…" |
| AC-4 | `test/bookings.api.test.js`: "AC-4 the 4th upcoming booking gets 409…" |
| AC-5 | `test/bookings.api.test.js`: "AC-5 DELETE by the owner gets 204…" |
| AC-6 | `test/bookings.api.test.js`: "AC-6 DELETE by another user gets 403…" |
| AC-7 | `test/labs.admin.test.js`: "AC-7 POST /api/labs by an admin answers 201…" |
| AC-8 | `test/labs.admin.test.js`: "AC-8 POST /api/labs by a user answers 403…" |
| AC-9 | `test/google.test.js`: "AC-9 a password account that signs in with Google, verified address, lands in the same account…" |
| AC-10 | `test/assistant.test.js`: "AC-10 with no GEMINI_API_KEY, POST /api/assistant/suggest shows…" |
| AC-11 | `test/mcp.test.js`: "AC-11 book_slot refuses a taken slot…" |
| AC-12 | `test/slice1.test.js`: "AC-12 a guest who opens the lab list is redirected…" |
| AC-13 | `test/slice1.test.js`: "AC-13 the lab list for a weekday shows every lab…" |
| AC-14 | `test/slice1.test.js`: "AC-14 deleting a row from labs and reloading…" |
| AC-15 | `test/auth.test.js`: "AC-15 a wrong password or an unknown email…" |
| AC-16 | `test/slice1.test.js`: "AC-16 on today's date the slots up to the current hour are past…" |
| AC-17 | `test/bookings.api.test.js`: "AC-17 without a session, booking and listing get 401…" |
| AC-18 | `test/bookings.api.test.js`: "AC-18 booking a lab that does not exist gets 404…" |
| AC-19 | `test/bookings.api.test.js`: "AC-19 a Saturday or 20:00 gets 422…" |
| AC-20 | `test/bookings.api.test.js`: "AC-20 GET /api/bookings/mine lists only my upcoming bookings…" |
| AC-21 | `test/admin.test.js`: "AC-21 DELETE /api/labs/:id by an admin answers 204, and the lab, its bookings and the people in them are gone" |
| AC-22 | `test/admin.test.js`: "AC-22 PATCH /api/labs/:id with 1 to 500 seats answers 200…" and "AC-22 fewer seats than a booking that has not started uses answers 409…" |
| AC-23 | `test/admin.test.js`: "AC-23 POST /api/users answers 201 and adds a host with no password, who then signs in with Google into that account" |
| AC-24 | `test/admin.test.js`: "AC-24 PATCH /api/users/:id turns a user into a host and back…" |
| AC-25 | `test/admin.test.js`: "AC-25 DELETE /api/users/:id answers 204, and the account goes with its sign-ins, sessions and places in labs" |
| AC-26 | `test/admin.test.js`: "AC-26 a host or a user gets 403 from PATCH and DELETE /api/labs/:id…", "…from GET, POST, PATCH and DELETE /api/users…", "AC-26 an admin account cannot be changed or removed…" and "AC-26 /admin sends a visitor to /signin…" |
| AC-27 | `test/bookings.api.test.js`: "AC-27 a user or an admin who books gets 403…"; `test/mcp.test.js`: "AC-27 book_slot refuses a user who is not a host…" |
| AC-28 | `test/participants.test.js`: "AC-28 POST /api/bookings/:id/participants answers 201…" and "AC-28 two additions sent at the same moment cannot both take the last seat" |
| AC-29 | `test/participants.test.js`: "AC-29 DELETE /api/bookings/:id/participants/:userId answers 204…" and "AC-29 only the host of the lab changes who is in it (403)…" |
| AC-30 | `test/participants.test.js`: "AC-30 a user the host added sees the lab in My labs and picks a free seat (200)" |
| AC-31 | `test/participants.test.js`: "AC-31 a seat that someone else holds answers 409…" and "AC-31 two users who pick the same seat at the same moment…" |
| AC-32 | `test/participants.test.js`: "AC-32 the host and admins see who sits where…", "AC-32 anyone else gets 403…" and "AC-32 /bookings/:id sends a visitor to /signin…" |

## Spec vs result
<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
- Passed: AC-12 (`curl -i localhost:3000/labs` gives 302 to `/signin`, `/api/labs` gives 401 without a session), AC-13 (the three seeded labs, 12 slots each, read from the `labs` table), AC-14 (deleted "Networks Lab" from `labs` with sqlite3, it disappeared from the list, then put it back), AC-15 (the same message for a wrong password and an unknown email, no new session row).
- Reinterpreted: the UI section said React with Vite, but the slice was built with plain HTML, CSS and JavaScript served by Express, to keep slice 1 small. There are no seeded user accounts: a user creates one on the sign-up form.
- Missed: on today's date, slots whose hour had already started were shown as "Free", because only the booking rule (AC-3) mentioned the past and no list criterion did.
- Changed: added AC-16 (slots that have started are shown as "Past") and fixed the list to match; the UI section now names plain HTML, CSS and JavaScript instead of React with Vite.
- Admin is built: `/admin` (AC-21 to AC-26). Hosts and users are built: only a host books (AC-27), the host chooses who is in the lab and each user picks a seat on `/bookings/:id` (AC-28 to AC-32).
- Changed: with three roles, AC-1 to AC-6, AC-10 and AC-20 now name a host instead of any signed-in user, and their tests sign in as a host. Profile is not built.