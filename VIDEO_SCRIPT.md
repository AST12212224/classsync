# ClassSync – SE ISE Video Script (≈14 min)

Dec 3, 2026

**Brief:** Software Engineering ISE video, 12–15 minutes. Ma'am asked us to show the project directly, then briefly explain the code changes from the old version to the new one. We frame the whole video as a software engineering story: **process → requirements → design → build v1 → find its limits → maintain it into v2 → test → conclude.**

## Run sheet

| Time | Speaker | Segment | SE topics covered |
| --- | --- | --- | --- |
| 0:00 – 4:40 | Aadesh | Problem, process, requirements, design, v1 demo, DB + Redis, v1 limitations | SDLC model, SRS, architecture, DB design |
| 4:40 – 9:20 | Puneet | v2 as the maintenance phase: full v2 demo | Change requests, maintenance types |
| 9:20 – 14:00 | Aditi | Code changes v1 → v2, testing, conclusion | Implementation changes, test cases, future scope |

Each person gets **4 min 40 s** and records a fresh part from this script.

## Part 1: Aadesh (0:00 – 4:40)

**0:00 – 0:30: The problem and the team**

- Hook: "At SPIT, students walk floor to floor looking for where their lecture moved. ClassSync: *No more wandering, just learning.*"
- Introduce the team: Aadesh (v1), Puneet (v2), Aditi (code changes and testing).

**0:30 – 1:00: Process model**

- "We followed an **iterative and incremental** model. The first increment was v1, which we built, deployed and reviewed. The feedback became change requests for the second increment, v2."
- Timeline: topic finalised 4 Oct → v1 deployed on Railway 8 Oct → v1 hardened (refresh tokens, sessions in PostgreSQL) by 15 Oct → review with ma'am → v2 built 28 Nov – 1 Dec.
- Version control: GitHub, with v1 on `main` and v2 on the `v2` branch.

**1:00 – 1:40: Requirements (SRS in short)**

- **Functional:** OTP login with the college email · admin manages floors, rooms, labs and teachers · weekly timetable per batch · live building view (red = occupied, green = free) · teachers hold or release rooms · clash detection.
- **Non-functional:** security (OTP stored as a hash, httpOnly cookies, rate limiting, parameterised SQL) · performance (Redis for OTPs and limits) · correctness of time (all times in India time) · usability (plain web pages, no install).

**1:40 – 2:20: Design**

- **Architecture (3-tier):** browser (HTML/CSS/JS) → Node.js + Express REST API → PostgreSQL (data, sessions) + Redis (OTPs, rate limits).
- Credit line: "I designed this architecture and the clash-detection model, and built v1."
- **Clash detection as a vector:** each booking is a point in (room, floor, time). Time is split into 15-minute blocks. Two bookings clash when they share a room and overlap in time. A clash returns HTTP 409, and a database lock makes sure only one of two teachers who click at the same moment gets the room.
- **Data design:** users, sessions, floors, rooms, batches, timetable, bookings, cancellations, student and teacher profiles.

**2:20 – 3:30: v1 demo on `main`**

1. OTP login with an `@spit.ac.in` email.
2. Admin adds a floor and a room. The timetable page plans a batch's week.
3. Teacher holds a free room. Then try an overlapping hold to show the **409 "Room already occupied"** clash.
4. Teacher releases a timetabled class for today, and the room turns green.

**3:30 – 3:50: Database + Redis, logged in as super admin (max 20 s)**

1. `psql $DATABASE_URL -c '\dt'`: the tables from the data design.
2. `SELECT id, email, role FROM users;`: roles in the database.
3. `SELECT user_id, login_at, left(refresh_hash,12) FROM sessions;`: only a hash of the refresh token is stored.
4. `redis-cli KEYS 'otp:*'` and `TTL` on that key: the OTP expires by itself.

**3:50 – 4:40: v1 limitations, which became our change requests (about 8 s each)**

1. **Hard to run:** it won't start unless PostgreSQL and Redis are running.
2. **No live alerts:** the building view refreshes every 30 seconds, and nobody is told when a room is held or freed.
3. **Empty on first start:** only the super admin exists, so all data is typed in by hand and there are no demo accounts.
4. **Loose sign-up:** any `@spit.ac.in` email that logs in becomes a student automatically. There is no registration step.
5. **No next-class view:** students must look up their batch in the timetable themselves.
6. **Overlapping role and fixed clock:** *timetable manager* overlaps with admin, and the app can only be shown live during college hours.

Hand-off: "These six points became the change requests for our second increment. Puneet will show how v2 handles them."

> ⚠️ v1 needs PostgreSQL and Redis running (`DATABASE_URL`, `REDIS_URL`). Test before recording, or use the Railway deployment / screenshots.

## Part 2: Puneet (4:40 – 9:20)

**4:40 – 5:00: Maintenance framing**

"v2 is the maintenance phase. Each change request from v1 falls into a maintenance type: **corrective** (bug fixes), **adaptive** (making it run in new environments) and **perfective** (new features users asked for)."

**5:00 – 9:20: v2 demo on `v2`**

Setup: `DEMO_TIME=10:30` in `.env`, `npm start`, no database needed. Two browser windows: a teacher and an admin. For each step, name the v1 limitation it fixes.

1. **5:00 – 5:30: Zero-setup start** (fixes "hard to run"): the terminal shows "DATABASE\_URL not set — using in-memory PostgreSQL mock". Seeded with 6 floors, 72 rooms and 288 batches, plus demo accounts for every role.
2. **5:30 – 6:10: Student registration** (fixes "loose sign-up"): a new `@spit.ac.in` email gets a single-use link valid for 15 minutes.
3. **6:10 – 6:50: Student view** (fixes "no next-class view"): log in as `student.demo@spit.ac.in` and show today's and the week's schedule and the **next-class countdown**.
4. **6:50 – 7:50: Teacher** (`a.sharma@spit.ac.in`): a room shows "Free till …". Hold it in 15-minute slots, then release today's class (the master timetable is unchanged). Explain the colours: red = hold, purple = timetabled class, green = class freed today, gray = slot ended, blue = now.
5. **7:50 – 8:30: Live bell** (fixes "no live alerts"): the admin window (`admin@spit.ac.in`) gets the alert instantly. The person who acted gets none.
6. **8:30 – 9:00: Roles and demo clock** (fixes "overlapping role and fixed clock"): 4 roles now, and `DEMO_TIME` lets us show live classes at any hour.
7. **9:00 – 9:20: 3D map:** rooms (x), floors (y) and time (z). Switch dark/light, then hand off to Aditi.

## Part 3: Aditi (9:20 – 14:00)

**9:20 – 11:20: Code changes, old version → new version**

Open the GitHub compare view or VS Code and show each file briefly.

| Change request (from v1) | What changed in code | Maintenance type |
| --- | --- | --- |
| Hard to run | `db.js` + new `mock-db.js`: falls back to in-memory PostgreSQL and Redis when they're missing | Adaptive |
| Empty on first start | New `catalog.js`: same campus seeded every time, plus demo accounts | Perfective |
| No live alerts | New `notifications.js`: Server-Sent Events; new tables `notifications`, `notification_reads` | Perfective |
| Loose sign-up | `auth.js`: `requestRegistration` / `completeRegistration`, hashed 15-minute token in Redis; OTPs only for registered users | Perfective (security) |
| No next-class view | `app.js` / `index.html`: next-class countdown widget | Perfective |
| Overlapping role | `schema.sql`: `timetable_manager` merged into admin/teacher, 4 roles | Perfective |
| Fixed clock | `schedule.js`: `DEMO_TIME`, blocked in production | Adaptive |
| Bugs found in testing | "fixed bugs" commits on 1 Dec: auth, server and db fixes | Corrective |

One line on size: 30 files changed, about +5,500 / −611 lines.

**11:20 – 12:00: How the work was managed**

- Git branches per increment (`main` = v1, `v2` = v2), features pushed by each member.
- Live deployment on Railway for v1, in-memory mode for easy demos in v2.
- Feedback from ma'am after v1 turned into the change requests for v2.

**12:00 – 13:20: Testing**

Walk through each case; show one or two live (e.g. the 409 clash).

| Test case | Input | Expected result |
| --- | --- | --- |
| Overlapping hold | 9:15–9:45 when 9:00–9:30 is held | 409 Room already occupied |
| Back-to-back hold | 9:30–9:45 after 9:00–9:30 | Allowed |
| Wrong OTP | 5 wrong tries | Code deleted, must request again |
| Not logged in | Call any API | 401 |
| Student opens admin API | Student token | 403 |
| Reused registration link | Same link twice | Rejected |

Plus `npm run build` / `npm run lint` to check every JS file, and demo accounts for each role.

**13:20 – 14:00: Conclusion and future scope**

"ClassSync went from idea to two working increments. Next: HTTPS on a cloud provider, a real email service, the college's real room and batch data, and a mobile app. Thank you."

## Recording checklist

- [ ] Everyone records only their own part and sends it to Aadesh for merging.
- [ ] Aadesh: v1 running (or Railway link) and psql + redis-cli open with queries typed ahead.
- [ ] Aadesh: test the overlapping-hold 409 before recording.
- [ ] Puneet: `DEMO_TIME=10:30` set, two browser windows ready. Don't restart the server mid-demo (in-memory data resets).
- [ ] Ma'am told us not to remove the timetable manager role, so present it as "merged into admin", and be ready to explain why.
- [ ] Target 14:00 total, inside the 12–15 minute range.
