require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const helmet = require("helmet");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.warn(
    "[AI Studio] JWT_SECRET not set — using ephemeral runtime secret",
  );
  process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
}

const { pg, redis } = require("./db");
const {
  limit,
  requestOtp,
  verifyOtp,
  requestRegistration,
  completeRegistration,
  needsRefreshCookie,
  refresh,
  requireAuth,
  logout,
} = require("./auth");
const { now } = require("./schedule");

const prod = process.env.NODE_ENV === "production";
const app = express();
app.set("trust proxy", process.env.TRUST_PROXY === "0" ? false : 1);
app.use(
  helmet({
    frameguard: false,
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "frame-ancestors": null,
        "style-src": [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com",
        ],
        "font-src": ["'self'", "https://fonts.gstatic.com"],
        "upgrade-insecure-requests": prod ? [] : null,
      },
    },
  }),
);
app.use(express.json({ limit: "10kb" }));
app.use(
  express.static(path.join(__dirname, "..", "public"), {
    setHeaders: (res) => res.setHeader("Cache-Control", "no-cache"),
  }),
);
app.use(
  "/vendor/three",
  express.static(path.join(__dirname, "..", "node_modules", "three", "build")),
); // 3D map
app.use(
  "/api",
  limit("api", Number(process.env.API_PER_MINUTE) || 600, 60, (r) => r.ip),
);

// ---------- Auth ----------
app.post(
  "/api/auth/request-otp",
  limit("otp-ip", 60, 900, (r) => r.ip),
  limit("otp-email", 10, 3600, (r) => String(r.body.email || "").toLowerCase()),
  requestOtp,
);
app.post(
  "/api/auth/verify-otp",
  limit("verify-ip", 100, 900, (r) => r.ip),
  verifyOtp,
);
app.post(
  "/api/auth/request-registration",
  limit("reg-ip", 20, 900, (r) => r.ip),
  limit("reg-email", 5, 3600, (r) => String(r.body.email || "").toLowerCase()),
  requestRegistration,
);
app.post(
  "/api/auth/complete-registration",
  limit("reg-complete-ip", 30, 900, (r) => r.ip),
  completeRegistration,
);
app.post(
  "/api/auth/refresh",
  needsRefreshCookie,
  limit("refresh-ip", 600, 900, (r) => r.ip),
  refresh,
);
app.post("/api/auth/logout", logout);

// ---------- Profile ----------
app.get("/api/me", requireAuth(), async (req, res) => {
  const u = req.user;
  const sql =
    u.role === "student"
      ? "SELECT semester, course, batch FROM student_profile WHERE user_id = $1"
      : "SELECT courses, free_place, free_location FROM teacher_profile WHERE user_id = $1";
  const {
    rows: [profile],
  } = await pg.query(sql, [u.id]);
  res.json({ user: u, profile: profile || {} });
});

app.put("/api/me/profile", requireAuth(), async (req, res) => {
  const u = req.user;
  const text = (v, n) =>
    String(v || "")
      .trim()
      .slice(0, n);
  if (u.role === "student") {
    const semester = Number(req.body.semester),
      course = text(req.body.course, 60),
      batch = text(req.body.batch, 20);
    if (!(semester >= 1 && semester <= 8) || !course || !batch)
      return res
        .status(400)
        .json({ error: "Choose semester, course and batch." });
    await pg.query(
      `INSERT INTO student_profile (user_id, semester, course, batch) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET semester=$2, course=$3, batch=$4`,
      [u.id, semester, course, batch],
    );
  } else {
    const name = text(req.body.name, 80),
      place = req.body.free_place || null;
    if (!name) return res.status(400).json({ error: "Add your name." });
    if (place && !["classroom", "office_desk"].includes(place))
      return res.status(400).json({ error: "Pick classroom or office desk." });
    await pg.query("UPDATE users SET name = $1 WHERE id = $2", [name, u.id]);
    await pg.query(
      `INSERT INTO teacher_profile (user_id, courses, free_place, free_location) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET courses=$2, free_place=$3, free_location=$4`,
      [
        u.id,
        text(req.body.courses, 300),
        place,
        text(req.body.free_location, 100),
      ],
    );
  }
  res.json({ ok: true });
});

// ---------- Building, bookings, timetable, staff notifications ----------
app.use(
  "/api",
  require("./building"),
  require("./timetable"),
  require("./notifications").router,
);

// Teacher directory: where to find each teacher when they have no class.
app.get("/api/teachers", requireAuth(), async (req, res) => {
  const t = now();
  const { rows } = await pg.query(
    `SELECT u.id, u.name, u.email, p.courses, p.free_place, p.free_location, n.room AS teaching_room, n.floor AS teaching_floor
       FROM users u LEFT JOIN teacher_profile p ON p.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT r.name AS room, f.name AS floor FROM bookings b
           JOIN rooms r ON r.id = b.room_id JOIN floors f ON f.id = r.floor_id
          WHERE b.created_by = u.id AND b.day = $1 AND b.from_time <= $2 AND b.to_time > $2 LIMIT 1) n ON true
      WHERE u.role = 'teacher' ORDER BY u.name`,
    [t.date, t.time],
  );
  res.json(rows);
});

// ---------- Admin ----------
const ADMINS = ["admin", "superadmin"];
const managedBy = (role) =>
  role === "superadmin"
    ? ["student", "teacher", "admin"]
    : ["student", "teacher"];

app.get("/api/admin/users", requireAuth(...ADMINS), async (req, res) => {
  const { rows } = await pg.query(
    "SELECT id, name, email, role FROM users ORDER BY role, name",
  );
  res.json(rows);
});

app.post("/api/admin/users", requireAuth(...ADMINS), async (req, res) => {
  const name = String(req.body.name || "")
    .trim()
    .slice(0, 80);
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const { role } = req.body;
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.status(400).json({ error: "Add a name and a valid email." });
  if (!managedBy(req.user.role).includes(role))
    return res.status(403).json({ error: "You cannot create that role." });
  // An existing student can be promoted to staff; otherwise an existing email is rejected cleanly.
  const { rows } = await pg.query(
    `INSERT INTO users (name, email, role, created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, created_by = EXCLUDED.created_by
     WHERE users.role = 'student' AND EXCLUDED.role <> 'student' RETURNING id, name, email, role`,
    [name, email, role, req.user.id],
  );
  if (!rows.length)
    return res
      .status(409)
      .json({ error: "That email already has an account." });
  res.status(201).json(rows[0]);
});

app.delete("/api/admin/users/:id", requireAuth(...ADMINS), async (req, res) => {
  const id = Number(req.params.id);
  const {
    rows: [target],
  } = await pg.query("SELECT id, role FROM users WHERE id = $1", [id]);
  if (!target) return res.status(404).json({ error: "Account not found." });
  if (
    target.id === req.user.id ||
    !managedBy(req.user.role).includes(target.role)
  ) {
    return res.status(403).json({ error: "You cannot remove this account." });
  }
  await pg.query("DELETE FROM users WHERE id = $1", [id]); // their next request fails: access ends at once
  res.json({ ok: true });
});

// Body-parser sends a PayloadTooLargeError when the JSON body exceeds the 10 KB limit.
// Catch it here so the client gets a clean 413 instead of a generic 500.
app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") {
    return res
      .status(413)
      .json({ error: "Request body too large (limit: 10 KB)." });
  }
  console.error(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

// On start: create or upgrade the tables (schema.sql is safe to rerun), seed empty DBs, and make sure the super admin exists.
async function prepareDatabase() {
  await pg.query(
    require("fs").readFileSync(path.join(__dirname, "schema.sql"), "utf8"),
  );
  const {
    rows: [{ n: floorCount }],
  } = await pg.query("SELECT COUNT(*)::int AS n FROM floors");
  if (floorCount === 0) {
    const { buildCatalog } = require("./catalog");
    const cat = buildCatalog();
    const db = await pg.connect();
    try {
      await db.query("BEGIN");
      const floorIdMap = {};
      for (const f of cat.floors) {
        const {
          rows: [row],
        } = await db.query(
          "INSERT INTO floors (level, name) VALUES ($1, $2) ON CONFLICT (level) DO UPDATE SET name = EXCLUDED.name RETURNING id",
          [f.level, f.name],
        );
        floorIdMap[f.id] = row.id;
      }
      const roomIdMap = {};
      for (const r of cat.rooms) {
        const {
          rows: [row],
        } = await db.query(
          `INSERT INTO rooms (floor_id, name, room_type) VALUES ($1, $2, $3)
           ON CONFLICT (floor_id, name) DO UPDATE SET room_type = EXCLUDED.room_type RETURNING id`,
          [floorIdMap[r.floor_id], r.name, r.room_type],
        );
        roomIdMap[r.id] = row.id;
      }
      const userIdMap = {};
      for (const u of cat.users) {
        const {
          rows: [urow],
        } = await db.query(
          `INSERT INTO users (name, email, role) VALUES ($1, $2, $3)
           ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [u.name, u.email, u.role],
        );
        userIdMap[u.id] = urow.id;
      }
      for (const tp of cat.teacher_profile) {
        await db.query(
          `INSERT INTO teacher_profile (user_id, courses, free_place, free_location)
           VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO NOTHING`,
          [userIdMap[tp.user_id], tp.courses, tp.free_place, tp.free_location],
        );
      }
      for (const sp of cat.student_profile || []) {
        await db.query(
          `INSERT INTO student_profile (user_id, semester, course, batch)
           VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO NOTHING`,
          [userIdMap[sp.user_id], sp.semester, sp.course, sp.batch],
        );
      }
      const batchIdMap = {};
      for (const b of cat.batches) {
        const {
          rows: [brow],
        } = await db.query(
          `INSERT INTO batches (name, semester, course) VALUES ($1, $2, $3)
           ON CONFLICT (name, semester, course) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [b.name, b.semester, b.course],
        );
        batchIdMap[b.id] = brow.id;
      }
      for (const tt of cat.timetable) {
        await db.query(
          `INSERT INTO timetable (batch_id, room_id, day, time_slot, subject, faculty)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [
            batchIdMap[tt.batch_id],
            roomIdMap[tt.room_id],
            tt.day,
            tt.time_slot,
            tt.subject,
            tt.faculty,
          ],
        );
      }
      await db.query("COMMIT");
      console.log(
        `[seed] Seeded ${cat.floors.length} floors, ${cat.rooms.length} rooms, ${cat.batches.length} batches, ${cat.timetable.length} timetable entries.`,
      );
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  }
  const email = (process.env.SUPERADMIN_EMAIL || "superadmin@spit.ac.in")
    .trim()
    .toLowerCase();
  if (email) {
    await pg.query(
      `INSERT INTO users (name, email, role) VALUES ('Super admin', $1, 'superadmin')
       ON CONFLICT (email) DO UPDATE SET role = 'superadmin'`,
      [email],
    );
  }
}

const port = Number(process.env.PORT) || 3000;
redis
  .connect()
  .then(prepareDatabase)
  .then(() =>
    app.listen(port, "0.0.0.0", () =>
      console.log(`ClassSync running on port ${port}`),
    ),
  )
  .catch((e) => {
    console.error("Startup failed:", e.message);
    process.exit(1);
  });
