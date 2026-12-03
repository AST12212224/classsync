# ClassSync – 10 min Video Script

Dec 3, 2026

## Branch check

- **Latest branch: `v2`**, by Puneet. Last commit `a2390a4` "fixed bugs" on 1 Dec 2026. It has 4 commits from 28 Nov to 1 Dec.
- **`main` is v1.** Last commit `4d05116` "Store sessions in PostgreSQL and fix refresh token edge cases" on 15 Oct 2026.
- `ui-design` (Puneet, 7 Oct) is older and not needed.
- `v2` is **not merged** into `main`. It has its own separate git history, so the two branches share no commits. Compared with `main` it changes 30 files: about 5,500 lines added and 611 removed.
- There are no PRs and no forks.

## Run sheet

Every speaker gets **3 min 20 s**.

| Time | Speaker | Segment | Branch |
| --- | --- | --- | --- |
| 0:00 – 3:20 | Aadesh | Intro, v1 demo, database + Redis, v1 limitations | `main` |
| 3:20 – 6:40 | Puneet | v2 live demo | `v2` |
| 6:40 – 10:00 | Aditi | Code changes v1 → v2 | `v2` (VS Code / GitHub compare) |

## Aadesh: Intro + v1 (3 min 20 s)

**0:00 – 0:40: The problem and the team**

- Hook: "At SPIT, students walk floor to floor looking for where their lecture moved. ClassSync: *No more wandering, just learning.*"
- Introduce the team: Aadesh (v1), Puneet (v2), Aditi (code walkthrough).
- One line: a real-time timetable and classroom allocation system. Teachers update room status, students pick their batch and semester, and everyone knows where the class is right away.

**0:40 – 1:00: Stack and roles**

- Node.js + Express backend, PostgreSQL for data, Redis for OTPs and rate limits, plain HTML/CSS/JS frontend.
- Roles in v1: student, teacher, timetable manager, admin, super admin.

**1:00 – 2:10: v1 demo on `main`**

1. OTP login with an `@spit.ac.in` email. The code prints in the terminal when SMTP is not set.
2. Admin page: add floors, classrooms, labs and teachers. Timetable page: plan a batch's week.
3. Building view: teachers **Hold** and **Release** rooms, including timetabled classes, with bookings in India time.
4. Security: 7-day access token, 6-month refresh token (weekly for admins), and sessions stored in PostgreSQL so logout ends access at once.

**2:10 – 2:30: Database + Redis, logged in as super admin (max 20 s)**

The app has no built-in database viewer, so log in as super admin in the browser, then switch to a terminal that is already open (or pgAdmin / RedisInsight):

1. `psql $DATABASE_URL -c '\dt'`: show the tables (users, sessions, floors, rooms, timetable, bookings).
2. `SELECT id, email, role FROM users;`: the super admin row and the roles.
3. `SELECT user_id, login_at, left(refresh_hash,12) FROM sessions;`: the login you just made. Only a hash of the refresh token is stored.
4. `redis-cli KEYS 'otp:*'` and `TTL` on that key: the OTP expires by itself.

**2:30 – 3:20: Limitations of v1 (about 8 s each)**

1. **Hard to run.** It needs PostgreSQL and Redis running before it even starts. There is no fallback, so a quick demo or a fresh laptop setup is painful.
2. **No live alerts.** The building view only refreshes every 30 seconds, and no one is told when a room is held or freed. Staff have to keep checking.
3. **Empty on first start.** Only the super admin is created. Every floor, room, teacher and timetable entry has to be typed in by hand, and there are no demo accounts.
4. **Loose student sign-up.** Any `@spit.ac.in` email that logs in is turned into a student account automatically, named after the email prefix. There is no separate registration step.
5. **Students still have to look things up.** There is no next-class countdown. A student opens the timetable and finds their batch themselves.
6. **Too many roles and a fixed clock.** The extra *timetable manager* role overlaps with teacher and admin, and the app always uses the real time, so a class can only be shown live during college hours.

Hand-off line: "These are exactly the gaps v2 closes. Over to Puneet."

> ⚠️ v1 does **not** have in-memory mode. It needs PostgreSQL and Redis running with `DATABASE_URL` and `REDIS_URL` set. Test it before you record, or use screenshots.

## Puneet: v2 demo (3 min 20 s)

**Setup:** check out `v2`, set `DEMO_TIME=10:30` in `.env` so classes are live, then run `npm start`. No database is needed. Open **two browser windows**: one as a teacher, one as an admin.

1. **3:20 – 3:40: Zero-setup start.** Show the terminal warnings "DATABASE\_URL not set — using in-memory PostgreSQL mock". The app is seeded with 6 floors, 72 rooms and 288 batches.
2. **3:40 – 4:10: Student self-registration.** Enter a new `@spit.ac.in` email, copy the verification link from the terminal (single-use, valid 15 minutes), and register.
3. **4:10 – 4:50: Student view.** Log in as `student.demo@spit.ac.in` (MCA · Sem 1 · A1). Show today's and the week's schedule and the **next-class countdown** widget.
4. **4:50 – 5:50: Teacher holds a room.** Log in as `a.sharma@spit.ac.in`. Show a free room tile with "Free till …", **hold** it in 15-minute slots, then **release today's class** (the master timetable is unchanged).
5. **5:50 – 6:20: Live bell (SSE).** In the admin window (`admin@spit.ac.in`), the notification bell updates instantly. The person who acted gets no alert for their own action.
6. **6:20 – 6:40: 3D map and theme.** Open the Three.js map (x = rooms, y = floors, z = time), switch dark/light, and hand off to Aditi.

## Aditi: Code changes v1 → v2 (3 min 20 s)

Open the GitHub compare view or VS Code. Spend about 28 seconds on each point.

1. **Registration and auth (`backend/auth.js`).** New `requestRegistration` and `completeRegistration` functions. The registration token is stored hashed in Redis with a 15-minute expiry. Login OTPs now go only to registered accounts. Cookies are marked secure only over HTTPS (`isHttps`).
2. **Real-time alerts (`backend/notifications.js`, new).** It keeps a `Set` of SSE clients. `publishNotification()` inserts a row and pushes it to every connected staff member except the person who acted. There are two new tables: `notifications` and `notification_reads` (`last_read_id` tracks unread items).
3. **Database fallback (`backend/db.js` + `backend/mock-db.js`, new).** If `DATABASE_URL` or `REDIS_URL` is missing or unreachable, the app switches to in-memory versions. The Redis mock is a `Map` that handles `EX`, `NX`, `INCR` and expiry. Real SQL errors are still reported.
4. **Seed data (`backend/catalog.js`, new).** It always builds the same campus: 6 courses × 8 semesters × 6 batches, with weekly timetables that have no clashes.
5. **Schema (`backend/schema.sql`).** The `timetable_manager` role is removed and existing accounts move to `teacher`, so v2 has 4 roles. Upgrade statements run on startup.
6. **Developer tools.** `DEMO_TIME` in `schedule.js` fakes the time of day and is blocked in production. `npm run build` / `npm run lint` check the syntax of all JS files. The frontend grew too: `app.js` +815 lines, `style.css` +1,806 lines.
7. **Close:** "v1 to v2: 30 files, +5.5k lines. Easier to run, real-time and self-service." Thank the audience.

## Recording checklist

- [ ] Aadesh: psql and redis-cli open in a terminal with queries typed ahead, plus v1 runs on `main` with real Postgres and Redis, or use screenshots.
- [ ] Puneet: `DEMO_TIME=10:30` is set. Remove it after recording.
- [ ] Two browser windows are ready for the SSE bell demo.
- [ ] Restarting the server in in-memory mode resets bookings and accounts. Don't restart mid-demo.
- [ ] Aditi: open the compare view `main...v2` ahead of time. Because there is no shared history, compare locally with `git diff main v2`.
- [ ] Keep each hand-off line to one sentence so each person stays at 3:20 and the video at 10:00.
