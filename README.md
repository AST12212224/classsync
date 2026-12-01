# ClassSync

A real-time classroom availability, live room booking, weekly timetable, and 3D campus map web app for SPIT. Students see their daily/weekly schedule and live next-class countdown, teachers hold free rooms or release today's slots with instant staff alerts, and admins manage floors, rooms, timetables, and accounts.

## Key Features

- **Building Directory & Live Holds**: View all floors, classrooms, and labs with live occupancy, next-class time limits (`Free till ...`), and 15-minute hold intervals that prevent double-booking.
- **Today-Only Class Releases**: Teachers and admins can release a scheduled class for today without altering the master weekly timetable.
- **Real-Time Staff Notification Bell (SSE)**: Teachers, admins, and super admins receive instant today-scoped alerts via Server-Sent Events whenever a room is held, released, or freed for today (excluding self-actions and master timetable edits).
- **3D Vector Map**: Interactive Three.js visualization of rooms (`x`), floors (`y`), and time (`z`) with clash-rule probing.
- **Strict OTP Login + `@spit.ac.in` Student Registration Links**: Login OTPs are only sent to registered accounts; new students can self-register using a single-use, 15-minute verification link sent to their `@spit.ac.in` email.
- **Role-Based Admin Console**: Manage floors, rooms, weekly timetables, and Student / Teacher / Admin accounts.

---

## Pre-Setup Demo Accounts (All 4 Roles)

When you start the app on an empty database (or in in-memory mode), these accounts are ready immediately:

| Role | Email | Permissions |
| :--- | :--- | :--- |
| **Super Admin** | `superadmin@spit.ac.in` | Full access: floors, rooms, weekly timetable, live holds, and Student / Teacher / Admin accounts |
| **Admin** | `admin@spit.ac.in` | Manage floors, rooms, weekly timetable, live holds, and Student / Teacher accounts |
| **Teacher** | `a.sharma@spit.ac.in`, `r.kulkarni@spit.ac.in` *(12 faculty total)* | Hold free rooms, cancel/restore today's classes, set free-time location, receive SSE room alerts |
| **Student** | `student.demo@spit.ac.in` *(MCA · Sem 1 · A1)*, `priya.patel@spit.ac.in` *(CE · Sem 3 · B1)* | View personal schedule, next-class countdown, 3D map, and campus directory |

> **Tip:** When SMTP environment variables (`SMTP_HOST`, etc.) are not set, the 6-digit login OTPs and `@spit.ac.in` registration links print directly in your server terminal.

---

## Running Locally: Zero-DB In-Memory Mode vs. Real PostgreSQL & Redis

### Option 1: Instant Demo Mode (In-Memory PostgreSQL & Redis)

You do not need PostgreSQL or Redis installed to try ClassSync locally:

```bash
cp .env.example .env   # Optional; keep DATABASE_URL and REDIS_URL unset/empty
npm install
npm start              # Runs on http://localhost:3000
```

**How In-Memory Mode Works:**
- **Auto-Detection & Fallback**: On startup, the database layer checks `DATABASE_URL` and `REDIS_URL`. If either is unset—or the service is unreachable—the app automatically switches to an in-memory JavaScript compatibility layer. PostgreSQL SQL/configuration errors are still reported rather than silently treated as an outage.
- **In-Memory Redis**: Uses a process-local `Map` storing `{ val, exp }` pairs with lazy TTL expiration on reads/writes (`EX`, `NX`, `KEEPTTL`, `INCR`, `EXPIRE`) for 5-minute OTPs, 15-minute registration tokens, 60-second cooldowns, and rate limits.
- **In-Memory PostgreSQL**: Seeds arrays/maps at startup from the campus catalog (6 floors, 72 rooms, 288 batches, weekly timetable, and all pre-setup role accounts) and routes parameterized SQL (`$1`, `$2`, ...) queries, joins, overlap checks, and transactions in RAM.
- **Caveat**: Because state lives in Node.js memory, restarting the server resets bookings, new accounts, and sessions back to the initial seed.

For a local demo, set `DEMO_TIME=10:30` in `.env` and restart the server. Schedule views and booking-time checks will use that 24-hour time while keeping today's date and weekday. Remove the setting after recording; the override is rejected when `NODE_ENV=production`.

---

### Option 2: Persistent Mode (Real PostgreSQL & Redis)

Use real PostgreSQL and Redis for persistent storage across restarts:

1. **Start PostgreSQL and Redis** (local services, Docker containers, or hosted providers like Neon/Supabase + Upstash):
   ```bash
   # Example using Docker
   docker run -d --name cs-postgres -e POSTGRES_USER=classsync -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=classsync -p 5432:5432 postgres:16
   docker run -d --name cs-redis -p 6379:6379 redis:7
   ```

2. **Configure `.env`**:
   ```bash
   cp .env.example .env
   ```
   Update `.env` with your connection strings and secrets:
   - `DATABASE_URL="postgres://classsync:change-me@localhost:5432/classsync"`
   - `REDIS_URL="redis://localhost:6379"`
   - `JWT_SECRET="<generate with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\">"`
   - `SUPERADMIN_EMAIL="superadmin@spit.ac.in"` *(or your preferred superadmin email)*
   - `STUDENT_DOMAIN="@spit.ac.in"`
   - `APP_URL="http://localhost:3000"` *(or your deployed domain, used in registration email links)*
   - Optional SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) to send real emails instead of printing codes/links to the terminal.

3. **Install & Start**:
   ```bash
   npm install
   npm start
   ```
   On startup, the server automatically runs `backend/schema.sql` (`CREATE TABLE IF NOT EXISTS ...`), seeds the initial campus dataset if `floors` is empty, and ensures `SUPERADMIN_EMAIL` exists with the `superadmin` role.
   *(If you prefer initializing the database manually beforehand, run `npm run db:init && npm run seed`.)*

---

## Project Layout

```
backend/          Express server, auth/registration, building, timetable, SSE notifications, schema.sql, mock-db
public/           Frontend pages (index, admin, timetable, map) and static JS/CSS
SESSION_PROMPTS/  Architecture and design notes
```

## Verification Scripts

```bash
npm run build
npm run lint
```
