const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const { pg, redis } = require("./db");

const SECRET = process.env.JWT_SECRET;
const rawDomain = (process.env.STUDENT_DOMAIN || "@spit.ac.in")
  .trim()
  .toLowerCase();
const DOMAIN = rawDomain.startsWith("@") ? rawDomain : `@${rawDomain}`;
const DAY = 86400;
// Lifetimes in days from .env; a typo or a value of 0 or less stops the server instead of being ignored.
const days = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback * DAY;
  const n = Number(raw);
  if (!(n > 0))
    throw new Error(`${name} must be a number of days above 0 (got "${raw}")`);
  return Math.round(n * DAY);
};
const ACCESS_SECONDS = days("ACCESS_DAYS", 7);
const REFRESH_SECONDS = days("REFRESH_DAYS", 180); // students and teachers
const ADMIN_REFRESH_SECONDS = days("ADMIN_REFRESH_DAYS", 7); // admins log in again every week
const MAX_SESSIONS = 10; // per user; the oldest logins are ended first
const RACE_SECONDS = 30; // another tab may still send the token that was just replaced

// When a session ends: a fixed time after login, chosen by the user's current role,
// so someone made admin is held to the weekly limit at once. Needs `s` (sessions) and `u` (users).
const SESSION_END = `s.login_at + make_interval(secs => CASE WHEN u.role IN ('admin','superadmin')
  THEN ${ADMIN_REFRESH_SECONDS} ELSE ${REFRESH_SECONDS} END)`;
const SECONDS_LEFT = `floor(extract(epoch FROM ${SESSION_END} - now()))::int`;
const OTP_SECONDS = 300;
const REG_SECONDS = 900; // 15 minutes to open the registration link
const MAX_TRIES = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_RE = /^[a-z0-9.-]+(:\d{1,5})?$/i;

const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  : null;

async function sendOtp(email, otp) {
  if (!mailer) return console.log(`[dev] login code for ${email}: ${otp}`);
  try {
    await mailer.sendMail({
      from: process.env.MAIL_FROM,
      to: email,
      subject: "Your ClassSync login code",
      text: `Your code is ${otp}. It works once and expires in 5 minutes.`,
    });
    console.log(`[smtp] login code sent to ${email}`);
  } catch (e) {
    console.warn(
      `[smtp] email delivery failed (${e.message}) — fallback login code for ${email}: ${otp}`,
    );
  }
}

async function sendRegistrationLink(email, name, link) {
  if (!mailer) {
    console.log(`[dev] registration link for ${email}: ${link}`);
    return;
  }
  try {
    await mailer.sendMail({
      from: process.env.MAIL_FROM,
      to: email,
      subject: "Complete your ClassSync registration",
      text: `Hi ${name},\n\nClick this link to verify your ${DOMAIN} email and activate your ClassSync student account (expires in 15 minutes):\n${link}\n\nIf you did not request this, you can ignore this email.`,
    });
    console.log(`[smtp] registration link sent to ${email}`);
  } catch (e) {
    console.warn(
      `[smtp] email delivery failed (${e.message}) — fallback registration link for ${email}: ${link}`,
    );
  }
}

// Codes and registration tokens are stored as keyed hashes, never in plain text.
const hashOtp = (email, otp) =>
  crypto.createHmac("sha256", SECRET).update(`${email}:${otp}`).digest("hex");
const hashRegToken = (token) =>
  crypto.createHmac("sha256", SECRET).update(`reg:${token}`).digest("hex");
const cleanEmail = (v) =>
  String(v || "")
    .trim()
    .toLowerCase();
const isStudentDomain = (email) => {
  if (!EMAIL_RE.test(email)) return false;
  const at = email.lastIndexOf("@");
  return at > 0 && email.slice(at) === DOMAIN;
};

function getAppOrigin(req) {
  if (process.env.APP_URL && process.env.APP_URL.trim()) {
    try {
      return new URL(process.env.APP_URL.trim()).origin;
    } catch {}
  }
  const rawHost = String(req.get("x-forwarded-host") || req.get("host") || "")
    .split(",")[0]
    .trim();
  if (HOST_RE.test(rawHost)) {
    return `${isHttps(req) ? "https" : "http"}://${rawHost}`;
  }
  return `http://localhost:${Number(process.env.PORT) || 3000}`;
}

// Fixed-window counter in Redis: at most `max` hits per `windowSec` for each key.
const limit = (name, max, windowSec, keyFn) => async (req, res, next) => {
  const key = `rl:${name}:${keyFn(req)}`;
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, windowSec);
  if (n > max)
    return res
      .status(429)
      .json({ error: "Too many requests. Please try again later." });
  next();
};

async function createSessionForUser(req, res, user) {
  await endSession(req); // a previous login in this browser
  await pg.query(
    `DELETE FROM sessions s USING users u WHERE u.id = s.user_id AND ${SESSION_END} <= now()`,
  );
  const sid = crypto.randomUUID();
  const refreshToken = newRefreshToken();
  const {
    rows: [{ seconds_left: left }],
  } = await pg.query(
    `WITH s AS (INSERT INTO sessions (id, user_id, refresh_hash) VALUES ($1, $2, $3) RETURNING *)
     SELECT ${SECONDS_LEFT} AS seconds_left FROM s JOIN users u ON u.id = s.user_id`,
    [sid, user.id, sha256(refreshToken)],
  );
  await pg.query(
    `DELETE FROM sessions WHERE user_id = $1 AND id NOT IN
       (SELECT id FROM sessions WHERE user_id = $1 ORDER BY login_at DESC LIMIT ${MAX_SESSIONS})`,
    [user.id],
  );
  return setSessionCookies(req, res, user, sid, refreshToken, left);
}

async function requestRegistration(req, res) {
  const name = String(req.body.name || "")
    .trim()
    .slice(0, 80);
  const email = cleanEmail(req.body.email);
  if (!name) return res.status(400).json({ error: "Enter your full name." });
  if (!EMAIL_RE.test(email))
    return res.status(400).json({ error: "Enter a valid email address." });
  if (!isStudentDomain(email)) {
    return res
      .status(403)
      .json({
        error: `Self-registration is only available for ${DOMAIN} email addresses.`,
      });
  }

  const { rows } = await pg.query("SELECT 1 FROM users WHERE email = $1", [
    email,
  ]);
  if (rows.length) {
    return res
      .status(409)
      .json({
        error: "An account already exists for this email. Use Log in instead.",
      });
  }

  // One registration link per minute per email.
  const fresh = await redis.set(`reg_cd:${email}`, "1", { EX: 60, NX: true });
  if (!fresh)
    return res
      .status(429)
      .json({
        error: "Wait a minute before requesting another registration link.",
      });

  const token = crypto.randomBytes(32).toString("hex");
  await redis.set(
    `reg:${hashRegToken(token)}`,
    JSON.stringify({ name, email }),
    { EX: REG_SECONDS },
  );
  const link = `${getAppOrigin(req)}/?register_token=${encodeURIComponent(token)}`;
  console.log(
    `\n========================================\n[REGISTER DEBUG] Link for ${email}: ${link}\n========================================\n`,
  );
  await sendRegistrationLink(email, name, link);
  res.json({ ok: true });
}

async function completeRegistration(req, res) {
  const rawToken = String(req.body.token || "").trim();
  if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
    return res
      .status(400)
      .json({ error: "Invalid or expired registration link." });
  }
  const key = `reg:${hashRegToken(rawToken)}`;
  const raw = await redis.get(key);
  if (!raw) {
    return res
      .status(400)
      .json({
        error:
          "This registration link is invalid or has expired. Request a new one.",
      });
  }
  await redis.del(key); // single use

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = null;
  }
  const name = String(payload?.name || "")
    .trim()
    .slice(0, 80);
  const email = cleanEmail(payload?.email);
  if (!name || !isStudentDomain(email)) {
    return res
      .status(400)
      .json({ error: "This registration link is invalid." });
  }

  const {
    rows: [user],
  } = await pg.query(
    `INSERT INTO users (name, email, role) VALUES ($1, $2, 'student')
     ON CONFLICT (email) DO NOTHING RETURNING id, name, email, role`,
    [name, email],
  );
  if (!user) {
    return res
      .status(409)
      .json({
        error: "An account already exists for this email. Use Log in instead.",
      });
  }

  const token = await createSessionForUser(req, res, user);
  res.status(201).json({ user, token });
}

async function requestOtp(req, res) {
  const email = cleanEmail(req.body.email);
  if (!EMAIL_RE.test(email))
    return res.status(400).json({ error: "Enter a valid email address." });

  const { rows } = await pg.query("SELECT 1 FROM users WHERE email = $1", [
    email,
  ]);
  if (!rows.length) {
    return res
      .status(404)
      .json({
        error:
          "No account found for this email. Register with an @spit.ac.in email or ask an admin.",
      });
  }

  // One code per minute per existing user email.
  const fresh = await redis.set(`otp_cd:${email}`, "1", { EX: 60, NX: true });
  if (!fresh)
    return res
      .status(429)
      .json({ error: "Wait a minute before asking for another code." });

  const otp = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  await redis.set(
    `otp:${email}`,
    JSON.stringify({ h: hashOtp(email, otp), t: 0 }),
    { EX: OTP_SECONDS },
  );
  console.log(
    `\n========================================\n[OTP DEBUG] Code for ${email}: ${otp}\n========================================\n`,
  );
  await sendOtp(email, otp);
  res.json({ ok: true });
}

async function verifyOtp(req, res) {
  const email = cleanEmail(req.body.email);
  const otp = String(req.body.otp || "");
  const bad = () =>
    res.status(401).json({ error: "The code is wrong or has expired." });

  const raw = await redis.get(`otp:${email}`);
  if (!raw || !/^\d{6}$/.test(otp)) return bad();
  const rec = JSON.parse(raw);

  const ok = crypto.timingSafeEqual(
    Buffer.from(rec.h),
    Buffer.from(hashOtp(email, otp)),
  );
  if (!ok) {
    rec.t += 1;
    if (rec.t >= MAX_TRIES) await redis.del(`otp:${email}`);
    else
      await redis.set(`otp:${email}`, JSON.stringify(rec), { KEEPTTL: true });
    return bad();
  }
  await redis.del(`otp:${email}`); // single use

  const {
    rows: [user],
  } = await pg.query(
    "SELECT id, name, email, role FROM users WHERE email = $1",
    [email],
  );
  if (!user) return bad();

  const token = await createSessionForUser(req, res, user);
  res.json({ user, token });
}

const sha256 = (t) => crypto.createHash("sha256").update(t).digest("hex");
const newRefreshToken = () => crypto.randomBytes(32).toString("hex");
const isHttps = (req) =>
  !!(req && (req.secure || req.headers["x-forwarded-proto"] === "https"));
const cookieOpts = (req, seconds, path = "/") => {
  const https = isHttps(req);
  return {
    httpOnly: true,
    sameSite: https ? "none" : "lax",
    secure: https,
    maxAge: seconds * 1000,
    path,
  };
};
const clearSessionCookies = (req, res) => {
  const https = isHttps(req);
  const opts = { sameSite: https ? "none" : "lax", secure: https };
  res.clearCookie("cs_token", { ...opts, path: "/" });
  res.clearCookie("cs_refresh", { ...opts, path: "/api/auth" });
};

// Short-lived access JWT naming the session, plus the refresh token (stored only as a hash).
// Neither outlives the session.
function setSessionCookies(req, res, user, sid, refreshToken, left) {
  const accessSeconds = Math.min(ACCESS_SECONDS, left);
  const access = jwt.sign({ sub: user.id, sid }, SECRET, {
    algorithm: "HS256",
    expiresIn: accessSeconds,
  });
  res.cookie("cs_token", access, cookieOpts(req, accessSeconds));
  res.cookie("cs_refresh", refreshToken, cookieOpts(req, left, "/api/auth")); // only sent to the auth routes
  return access;
}

// Visitors who were never logged in are answered before the rate limit, so they cannot use it up.
const needsRefreshCookie = (req, res, next) =>
  readCookie(req, "cs_refresh") || getToken(req)
    ? next()
    : res.status(401).json({ error: "Please log in." });

async function refresh(req, res) {
  const hash = sha256(readCookie(req, "cs_refresh"));
  const fresh = newRefreshToken();
  // One statement swaps the token, so two requests with the same token cannot both succeed.
  const {
    rows: [hit],
  } = await pg.query(
    `UPDATE sessions s SET prev_hash = s.refresh_hash, refresh_hash = $2, rotated_at = now()
     FROM users u WHERE u.id = s.user_id AND s.refresh_hash = $1 AND ${SESSION_END} > now()
     RETURNING s.id AS sid, u.id, u.name, u.email, u.role, ${SECONDS_LEFT} AS seconds_left`,
    [hash, sha256(fresh)],
  );
  if (hit) {
    const { sid, seconds_left: left, ...user } = hit;
    const token = setSessionCookies(req, res, user, sid, fresh, left);
    return res.json({ user, token });
  }
  const {
    rows: [old],
  } = await pg.query(
    `SELECT id, rotated_at > now() - make_interval(secs => ${RACE_SECONDS}) AS recent FROM sessions WHERE prev_hash = $1`,
    [hash],
  );
  // Another tab refreshed a moment ago and the browser already has the new cookies: just try again.
  if (old && old.recent)
    return res
      .status(409)
      .json({ error: "Refreshed in another tab. Try again." });
  // An old token used again later means it was copied: end that session for everyone holding it.
  if (old) await pg.query("DELETE FROM sessions WHERE id = $1", [old.id]);
  clearSessionCookies(req, res);
  res.status(401).json({ error: "Please log in." });
}

const readCookie = (req, name) =>
  (req.headers.cookie || "")
    .split("; ")
    .find((c) => c.startsWith(name + "="))
    ?.slice(name.length + 1);

const getToken = (req) => {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7);
  return readCookie(req, "cs_token");
};

// requireAuth() lets any logged-in user in; requireAuth('admin') limits it to those roles.
// The session and role are read from the database on every request, so logging out or
// removing a user cuts access at once, even with a copied token.
const requireAuth =
  (...roles) =>
  async (req, res, next) => {
    try {
      const token = getToken(req);
      if (!token) throw new Error("no token");
      const p = jwt.verify(token, SECRET, { algorithms: ["HS256"] });
      const {
        rows: [user],
      } = await pg.query(
        `SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND ${SESSION_END} > now()`,
        [p.sid],
      );
      if (!user) throw new Error("session ended");
      if (roles.length && !roles.includes(user.role)) {
        return res
          .status(403)
          .json({ error: "You do not have access to this." });
      }
      Object.assign(req, { user, sid: p.sid });
      next();
    } catch {
      res.status(401).json({ error: "Please log in." });
    }
  };

// Ends the session in this browser, found by the access token (even an expired one) or the refresh token.
async function endSession(req) {
  let sid = null;
  try {
    const token = getToken(req);
    sid =
      jwt.verify(token, SECRET, {
        algorithms: ["HS256"],
        ignoreExpiration: true,
      }).sid || null;
  } catch {}
  const r = readCookie(req, "cs_refresh");
  const hash = r ? sha256(r) : null;
  if (sid || hash) {
    await pg.query(
      "DELETE FROM sessions WHERE id = $1 OR refresh_hash = $2 OR prev_hash = $2",
      [sid, hash],
    );
  }
}

async function logout(req, res) {
  await endSession(req);
  clearSessionCookies(req, res);
  res.json({ ok: true });
}

module.exports = {
  limit,
  requestOtp,
  verifyOtp,
  requestRegistration,
  completeRegistration,
  needsRefreshCookie,
  refresh,
  requireAuth,
  logout,
};
