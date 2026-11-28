// In-memory PostgreSQL and Redis mocks for AI Studio preview when external DBs are offline.
const { now } = require('./schedule');
const { buildCatalog } = require('./catalog');

function createMockRedis() {
  const store = new Map();
  const purgeIfExpired = (k) => {
    const entry = store.get(k);
    if (entry && entry.exp && Date.now() >= entry.exp) {
      store.delete(k);
      return null;
    }
    return entry || null;
  };
  return {
    on: () => {},
    connect: async () => {},
    get: async (k) => {
      const e = purgeIfExpired(k);
      return e ? e.val : null;
    },
    set: async (k, v, opts = {}) => {
      const existing = purgeIfExpired(k);
      if (opts.NX && existing) return null;
      let exp = null;
      if (opts.EX) exp = Date.now() + opts.EX * 1000;
      else if (opts.KEEPTTL && existing) exp = existing.exp;
      store.set(k, { val: String(v), exp });
      return 'OK';
    },
    del: async (k) => (store.delete(k) ? 1 : 0),
    incr: async (k) => {
      const e = purgeIfExpired(k);
      const n = (e ? Number(e.val) || 0 : 0) + 1;
      store.set(k, { val: String(n), exp: e ? e.exp : null });
      return n;
    },
    expire: async (k, sec) => {
      const e = purgeIfExpired(k);
      if (!e) return 0;
      e.exp = Date.now() + sec * 1000;
      return 1;
    },
  };
}

function createMockPg() {
  const t = now();
  const catalog = buildCatalog();
  const busyAt10 = new Set(
    catalog.timetable
      .filter((tt) => tt.day === t.day && tt.time_slot === 10)
      .map((tt) => tt.room_id)
  );
  const freeBookingRoom = catalog.rooms.find((r) => r.room_type === 'classroom' && !busyAt10.has(r.id)) || catalog.rooms[0];

  const state = {
    seq: { ...catalog.seq, bookings: 2, notifications: 1 },
    users: catalog.users,
    sessions: [],
    floors: catalog.floors,
    rooms: catalog.rooms,
    student_profile: catalog.student_profile || [],
    teacher_profile: catalog.teacher_profile,
    bookings: freeBookingRoom
      ? [{ id: 1, room_id: freeBookingRoom.id, day: t.date, faculty: 'Prof. R. Kulkarni', subject: 'Extra Doubt Session', from_time: '10:00', to_time: '11:00', created_by: 2, created_at: new Date() }]
      : [],
    batches: catalog.batches,
    timetable: catalog.timetable,
    cancellations: [],
    notifications: [],
    notification_reads: new Map(),
  };

  const dbErr = (code, message) => Object.assign(new Error(message), { code });
  const pad2 = (n) => String(n).padStart(2, '0');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();

  function sessionEndMs(user, loginAt) {
    const adminDays = Number(process.env.ADMIN_REFRESH_DAYS || 7);
    const stdDays = Number(process.env.REFRESH_DAYS || 180);
    const days = user && ['admin', 'superadmin'].includes(user.role) ? adminDays : stdDays;
    return new Date(loginAt).getTime() + Math.round(days * 86400) * 1000;
  }

  function secondsLeft(user, session) {
    return Math.floor((sessionEndMs(user, session.login_at) - Date.now()) / 1000);
  }

  function buildTodayRows(dayStr, weekday, roomId) {
    const out = [];
    for (const bk of state.bookings) {
      if (bk.day === dayStr && (roomId == null || bk.room_id === roomId)) {
        out.push({
          kind: 'booking',
          id: bk.id,
          room_id: bk.room_id,
          faculty: bk.faculty,
          subject: bk.subject,
          batch: null,
          from: bk.from_time.slice(0, 5),
          to: bk.to_time.slice(0, 5),
          created_by: bk.created_by,
          freed_by: null,
        });
      }
    }
    for (const tt of state.timetable) {
      if (tt.day === weekday && (roomId == null || tt.room_id === roomId)) {
        const b = state.batches.find((x) => x.id === tt.batch_id);
        const c = state.cancellations.find((x) => x.timetable_id === tt.id && x.day === dayStr);
        const u = c ? state.users.find((x) => x.id === c.cancelled_by) : null;
        out.push({
          kind: 'class',
          id: tt.id,
          room_id: tt.room_id,
          faculty: tt.faculty,
          subject: tt.subject,
          batch: b ? `${b.course} · Sem ${b.semester} · ${b.name}` : '',
          from: `${pad2(tt.time_slot)}:00`,
          to: `${pad2(tt.time_slot + 1)}:00`,
          created_by: null,
          freed_by: c ? (u ? u.name : 'a teacher') : null,
        });
      }
    }
    out.sort((a, b) => a.from.localeCompare(b.from));
    return out;
  }

  async function query(rawSql, params = []) {
    const sql = norm(rawSql);

    // Transactions, locks, schema DDL
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.startsWith('SELECT pg_advisory_xact_lock') || sql.includes('CREATE TABLE') || sql.includes('CREATE INDEX') || sql.includes('ALTER TABLE') || sql.includes('UPDATE users SET role')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'SELECT COUNT(*)::int AS n FROM floors') {
      return { rows: [{ n: state.floors.length }] };
    }

    // --- Auth & Users ---
    if (sql === 'SELECT 1 FROM users WHERE email = $1') {
      const hit = state.users.find((u) => u.email === params[0]);
      return { rows: hit ? [{ '?column?': 1 }] : [] };
    }

    if (sql === 'SELECT id, name, email, role FROM users WHERE email = $1') {
      const u = state.users.find((x) => x.email === params[0]);
      return { rows: u ? [{ id: u.id, name: u.name, email: u.email, role: u.role }] : [] };
    }

    if (sql.startsWith('INSERT INTO users (name, email, role) VALUES ($1, $2, \'student\')')) {
      const existing = state.users.find((x) => x.email === params[1]);
      if (existing) {
        return { rows: sql.includes('DO NOTHING') ? [] : [{ id: existing.id, name: existing.name, email: existing.email, role: existing.role }] };
      }
      const u = { id: state.seq.users++, name: params[0], email: params[1], role: 'student', created_by: null, created_at: new Date() };
      state.users.push(u);
      return { rows: [{ id: u.id, name: u.name, email: u.email, role: u.role }] };
    }

    if (sql.startsWith("INSERT INTO users (name, email, role) VALUES ('Super admin', $1, 'superadmin')")) {
      let u = state.users.find((x) => x.email === params[0]);
      if (u) u.role = 'superadmin';
      else {
        u = { id: state.seq.users++, name: 'Super admin', email: params[0], role: 'superadmin', created_by: null, created_at: new Date() };
        state.users.push(u);
      }
      return { rows: [] };
    }

    if (sql.startsWith('DELETE FROM sessions s USING users u WHERE u.id = s.user_id AND')) {
      state.sessions = state.sessions.filter((s) => {
        const u = state.users.find((x) => x.id === s.user_id);
        return u && sessionEndMs(u, s.login_at) > Date.now();
      });
      return { rows: [] };
    }

    if (sql.startsWith('WITH s AS (INSERT INTO sessions')) {
      const s = { id: params[0], user_id: params[1], login_at: new Date(), refresh_hash: params[2], prev_hash: null, rotated_at: null };
      state.sessions.push(s);
      const u = state.users.find((x) => x.id === s.user_id);
      return { rows: [{ seconds_left: secondsLeft(u, s) }] };
    }

    if (sql.startsWith('DELETE FROM sessions WHERE user_id = $1 AND id NOT IN')) {
      const userId = params[0];
      const mine = state.sessions.filter((s) => s.user_id === userId).sort((a, b) => b.login_at - a.login_at);
      const keep = new Set(mine.slice(0, 10).map((s) => s.id));
      state.sessions = state.sessions.filter((s) => s.user_id !== userId || keep.has(s.id));
      return { rows: [] };
    }

    if (sql.startsWith('UPDATE sessions s SET prev_hash = s.refresh_hash')) {
      const [hash, nextHash] = params;
      const s = state.sessions.find((x) => x.refresh_hash === hash);
      if (!s) return { rows: [] };
      const u = state.users.find((x) => x.id === s.user_id);
      if (!u || sessionEndMs(u, s.login_at) <= Date.now()) return { rows: [] };
      s.prev_hash = s.refresh_hash;
      s.refresh_hash = nextHash;
      s.rotated_at = new Date();
      return { rows: [{ sid: s.id, id: u.id, name: u.name, email: u.email, role: u.role, seconds_left: secondsLeft(u, s) }] };
    }

    if (sql.startsWith('SELECT id, rotated_at > now()')) {
      const s = state.sessions.find((x) => x.prev_hash === params[0]);
      if (!s) return { rows: [] };
      const recent = s.rotated_at && (Date.now() - s.rotated_at.getTime()) < 30000;
      return { rows: [{ id: s.id, recent }] };
    }

    if (sql === 'DELETE FROM sessions WHERE id = $1') {
      state.sessions = state.sessions.filter((x) => x.id !== params[0]);
      return { rows: [] };
    }

    if (sql.startsWith('SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1')) {
      const s = state.sessions.find((x) => x.id === params[0]);
      if (!s) return { rows: [] };
      const u = state.users.find((x) => x.id === s.user_id);
      if (!u || sessionEndMs(u, s.login_at) <= Date.now()) return { rows: [] };
      return { rows: [{ id: u.id, name: u.name, email: u.email, role: u.role }] };
    }

    if (sql === 'DELETE FROM sessions WHERE id = $1 OR refresh_hash = $2 OR prev_hash = $2') {
      const [sid, hash] = params;
      state.sessions = state.sessions.filter((s) => s.id !== sid && s.refresh_hash !== hash && s.prev_hash !== hash);
      return { rows: [] };
    }

    // --- Profile ---
    if (sql === 'SELECT semester, course, batch FROM student_profile WHERE user_id = $1') {
      const p = state.student_profile.find((x) => x.user_id === params[0]);
      return { rows: p ? [{ semester: p.semester, course: p.course, batch: p.batch }] : [] };
    }

    if (sql === 'SELECT courses, free_place, free_location FROM teacher_profile WHERE user_id = $1') {
      const p = state.teacher_profile.find((x) => x.user_id === params[0]);
      return { rows: p ? [{ courses: p.courses, free_place: p.free_place, free_location: p.free_location }] : [] };
    }

    if (sql.startsWith('INSERT INTO student_profile')) {
      const [user_id, semester, course, batch] = params;
      const p = state.student_profile.find((x) => x.user_id === user_id);
      if (p) Object.assign(p, { semester, course, batch });
      else state.student_profile.push({ user_id, semester, course, batch });
      return { rows: [] };
    }

    if (sql === 'UPDATE users SET name = $1 WHERE id = $2') {
      const u = state.users.find((x) => x.id === params[1]);
      if (u) u.name = params[0];
      return { rows: [] };
    }

    if (sql.startsWith('INSERT INTO teacher_profile')) {
      const [user_id, courses, free_place, free_location] = params;
      const p = state.teacher_profile.find((x) => x.user_id === user_id);
      if (p) Object.assign(p, { courses, free_place, free_location });
      else state.teacher_profile.push({ user_id, courses, free_place, free_location });
      return { rows: [] };
    }

    // --- Teacher Directory ---
    if (sql.startsWith('SELECT u.id, u.name, u.email, p.courses')) {
      const [dayStr, timeStr] = params;
      const rows = state.users
        .filter((u) => u.role === 'teacher')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((u) => {
          const p = state.teacher_profile.find((x) => x.user_id === u.id) || {};
          const bk = state.bookings.find((b) => b.created_by === u.id && b.day === dayStr && b.from_time <= timeStr && b.to_time > timeStr);
          const r = bk ? state.rooms.find((x) => x.id === bk.room_id) : null;
          const f = r ? state.floors.find((x) => x.id === r.floor_id) : null;
          return {
            id: u.id,
            name: u.name,
            email: u.email,
            courses: p.courses || null,
            free_place: p.free_place || null,
            free_location: p.free_location || null,
            teaching_room: r ? r.name : null,
            teaching_floor: f ? f.name : null,
          };
        });
      return { rows };
    }

    // --- Admin Users ---
    if (sql === 'SELECT id, name, email, role FROM users ORDER BY role, name') {
      const rows = [...state.users]
        .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name))
        .map(({ id, name, email, role }) => ({ id, name, email, role }));
      return { rows };
    }

    if (sql.startsWith('INSERT INTO users (name, email, role, created_by)')) {
      const [name, email, role, created_by] = params;
      const existing = state.users.find((u) => u.email === email);
      if (existing) {
        if (existing.role !== 'student' || role === 'student') return { rows: [] };
        existing.name = name;
        existing.role = role;
        existing.created_by = created_by;
        return { rows: [{ id: existing.id, name: existing.name, email: existing.email, role: existing.role }] };
      }
      const u = { id: state.seq.users++, name, email, role, created_by, created_at: new Date() };
      state.users.push(u);
      return { rows: [{ id: u.id, name: u.name, email: u.email, role: u.role }] };
    }

    if (sql === 'SELECT id, role FROM users WHERE id = $1') {
      const u = state.users.find((x) => x.id === params[0]);
      return { rows: u ? [{ id: u.id, role: u.role }] : [] };
    }

    if (sql === 'DELETE FROM users WHERE id = $1') {
      const id = params[0];
      state.users = state.users.filter((x) => x.id !== id);
      state.sessions = state.sessions.filter((x) => x.user_id !== id);
      state.student_profile = state.student_profile.filter((x) => x.user_id !== id);
      state.teacher_profile = state.teacher_profile.filter((x) => x.user_id !== id);
      state.bookings.forEach((b) => { if (b.created_by === id) b.created_by = null; });
      state.cancellations.forEach((c) => { if (c.cancelled_by === id) c.cancelled_by = null; });
      state.notifications.forEach((n) => { if (n.actor_id === id) n.actor_id = null; });
      state.notification_reads.delete(id);
      return { rows: [] };
    }

    // --- Floors & Rooms ---
    if (sql === 'SELECT id, level, name FROM floors ORDER BY level DESC') {
      return { rows: [...state.floors].sort((a, b) => b.level - a.level) };
    }

    if (sql === 'SELECT id, level, name FROM floors ORDER BY level') {
      return { rows: [...state.floors].sort((a, b) => a.level - b.level) };
    }

    if (sql === 'SELECT id, floor_id, name, room_type AS type FROM rooms') {
      return { rows: state.rooms.map((r) => ({ id: r.id, floor_id: r.floor_id, name: r.name, type: r.room_type })) };
    }

    if (sql.startsWith("SELECT 'booking' AS kind, bk.id")) {
      return { rows: buildTodayRows(params[0], params[1], params[2]) };
    }

    if (sql.startsWith('SELECT r.id, r.name, r.room_type AS type, f.name AS floor FROM rooms r')) {
      const r = state.rooms.find((x) => x.id === params[0]);
      if (!r) return { rows: [] };
      const f = state.floors.find((x) => x.id === r.floor_id);
      return { rows: [{ id: r.id, name: r.name, type: r.room_type, floor: f ? f.name : '' }] };
    }

    if (sql.startsWith('SELECT r.id, r.name AS room_name, f.name AS floor_name, f.level FROM rooms r JOIN floors f')) {
      const r = state.rooms.find((x) => x.id === params[0]);
      if (!r) return { rows: [] };
      const f = state.floors.find((x) => x.id === r.floor_id);
      return { rows: [{ id: r.id, room_name: r.name, floor_name: f ? f.name : '', level: f ? f.level : 0 }] };
    }

    if (sql.startsWith('SELECT r.id, f.level FROM rooms r JOIN floors f')) {
      const r = state.rooms.find((x) => x.id === params[0]);
      if (!r) return { rows: [] };
      const f = state.floors.find((x) => x.id === r.floor_id);
      return { rows: [{ id: r.id, level: f ? f.level : 0 }] };
    }

    if (sql === 'INSERT INTO floors (level, name) VALUES ($1,$2) RETURNING *') {
      if (state.floors.some((f) => f.level === params[0])) throw dbErr('23505', 'duplicate level');
      const f = { id: state.seq.floors++, level: params[0], name: params[1] };
      state.floors.push(f);
      return { rows: [f] };
    }

    if (sql === 'UPDATE floors SET level = $1, name = $2 WHERE id = $3 RETURNING *') {
      const f = state.floors.find((x) => x.id === params[2]);
      if (!f) return { rows: [] };
      if (state.floors.some((x) => x.id !== f.id && x.level === params[0])) throw dbErr('23505', 'duplicate level');
      f.level = params[0];
      f.name = params[1];
      return { rows: [f] };
    }

    if (sql === 'DELETE FROM floors WHERE id = $1') {
      const before = state.floors.length;
      const floorId = params[0];
      state.floors = state.floors.filter((f) => f.id !== floorId);
      const removedRoomIds = new Set(state.rooms.filter((r) => r.floor_id === floorId).map((r) => r.id));
      state.rooms = state.rooms.filter((r) => r.floor_id !== floorId);
      state.bookings = state.bookings.filter((b) => !removedRoomIds.has(b.room_id));
      const removedTtIds = new Set(state.timetable.filter((tt) => removedRoomIds.has(tt.room_id)).map((tt) => tt.id));
      state.timetable = state.timetable.filter((tt) => !removedRoomIds.has(tt.room_id));
      state.cancellations = state.cancellations.filter((c) => !removedTtIds.has(c.timetable_id));
      return { rowCount: before - state.floors.length, rows: [] };
    }

    if (sql.startsWith('INSERT INTO rooms (floor_id, name, room_type) SELECT $1, unnest')) {
      const [floorId, names, type] = params;
      if (!state.floors.some((f) => f.id === floorId)) throw dbErr('23503', 'missing floor');
      for (const n of names) {
        if (state.rooms.some((r) => r.floor_id === floorId && r.name === n)) throw dbErr('23505', 'duplicate room');
      }
      const inserted = names.map((n) => {
        const r = { id: state.seq.rooms++, floor_id: floorId, name: n, room_type: type };
        state.rooms.push(r);
        return { id: r.id, floor_id: r.floor_id, name: r.name, type: r.room_type };
      });
      return { rows: inserted };
    }

    if (sql.startsWith('UPDATE rooms SET name = $1, room_type = $2, floor_id = $3 WHERE id = $4')) {
      const [name, type, floorId, id] = params;
      const r = state.rooms.find((x) => x.id === id);
      if (!r) return { rows: [] };
      if (!state.floors.some((f) => f.id === floorId)) throw dbErr('23503', 'missing floor');
      if (state.rooms.some((x) => x.id !== id && x.floor_id === floorId && x.name === name)) throw dbErr('23505', 'duplicate room');
      r.name = name;
      r.room_type = type;
      r.floor_id = floorId;
      return { rows: [{ id: r.id, floor_id: r.floor_id, name: r.name, type: r.room_type }] };
    }

    if (sql === 'DELETE FROM rooms WHERE id = $1') {
      const id = params[0];
      const before = state.rooms.length;
      state.rooms = state.rooms.filter((r) => r.id !== id);
      state.bookings = state.bookings.filter((b) => b.room_id !== id);
      const removedTtIds = new Set(state.timetable.filter((tt) => tt.room_id === id).map((tt) => tt.id));
      state.timetable = state.timetable.filter((tt) => tt.room_id !== id);
      state.cancellations = state.cancellations.filter((c) => !removedTtIds.has(c.timetable_id));
      return { rowCount: before - state.rooms.length, rows: [] };
    }

    // --- Bookings & Cancellations ---
    if (sql.startsWith('SELECT r.name, to_char(bk.from_time')) {
      const [dayStr, userId, from, to] = params;
      const rows = state.bookings
        .filter((b) => b.day === dayStr && b.created_by === userId && b.from_time < to && b.to_time > from)
        .map((b) => {
          const r = state.rooms.find((x) => x.id === b.room_id);
          return { name: r ? r.name : '', from: b.from_time.slice(0, 5), to: b.to_time.slice(0, 5) };
        });
      return { rows };
    }

    if (sql.startsWith('INSERT INTO bookings (room_id, day, faculty, subject, from_time, to_time, created_by)')) {
      const [room_id, day, faculty, subject, from_time, to_time, created_by] = params;
      const b = { id: state.seq.bookings++, room_id, day, faculty, subject, from_time, to_time, created_by, created_at: new Date() };
      state.bookings.push(b);
      return { rows: [{ id: b.id }] };
    }

    if (sql.startsWith('SELECT b.id, b.created_by, b.room_id, b.day::text AS day')) {
      const b = state.bookings.find((x) => x.id === params[0]);
      if (!b) return { rows: [] };
      const r = state.rooms.find((x) => x.id === b.room_id);
      const f = r ? state.floors.find((x) => x.id === r.floor_id) : null;
      return {
        rows: [{
          id: b.id,
          created_by: b.created_by,
          room_id: b.room_id,
          day: b.day,
          from_time: b.from_time.slice(0, 5),
          to_time: b.to_time.slice(0, 5),
          subject: b.subject,
          room_name: r ? r.name : '',
          floor_name: f ? f.name : '',
        }],
      };
    }

    if (sql === 'DELETE FROM bookings WHERE id = $1') {
      state.bookings = state.bookings.filter((x) => x.id !== params[0]);
      return { rows: [] };
    }

    if (sql.startsWith('SELECT t.id, t.day, t.room_id, t.time_slot, t.subject, b.course')) {
      const tt = state.timetable.find((x) => x.id === params[0]);
      if (!tt) return { rows: [] };
      const b = state.batches.find((x) => x.id === tt.batch_id);
      const r = state.rooms.find((x) => x.id === tt.room_id);
      const f = r ? state.floors.find((x) => x.id === r.floor_id) : null;
      return {
        rows: [{
          id: tt.id,
          day: tt.day,
          room_id: tt.room_id,
          time_slot: tt.time_slot,
          subject: tt.subject,
          course: b ? b.course : '',
          semester: b ? b.semester : 0,
          batch_name: b ? b.name : '',
          room_name: r ? r.name : '',
          floor_name: f ? f.name : '',
        }],
      };
    }

    if (sql.startsWith('INSERT INTO cancellations (timetable_id, day, cancelled_by)')) {
      const [timetable_id, day, cancelled_by] = params;
      if (!state.cancellations.some((c) => c.timetable_id === timetable_id && c.day === day)) {
        state.cancellations.push({ timetable_id, day, cancelled_by, created_at: new Date() });
        return { rows: [{ timetable_id }] };
      }
      return { rows: [] };
    }

    if (sql.startsWith('SELECT t.id, t.room_id, t.time_slot, t.subject, b.course')) {
      const [ttId, dayStr] = params;
      const tt = state.timetable.find((x) => x.id === ttId);
      const cn = state.cancellations.find((x) => x.timetable_id === ttId && x.day === dayStr);
      if (!tt || !cn) return { rows: [] };
      const b = state.batches.find((x) => x.id === tt.batch_id);
      const r = state.rooms.find((x) => x.id === tt.room_id);
      const f = r ? state.floors.find((x) => x.id === r.floor_id) : null;
      return {
        rows: [{
          id: tt.id,
          room_id: tt.room_id,
          time_slot: tt.time_slot,
          subject: tt.subject,
          course: b ? b.course : '',
          semester: b ? b.semester : 0,
          batch_name: b ? b.name : '',
          room_name: r ? r.name : '',
          floor_name: f ? f.name : '',
          level: f ? f.level : 0,
          cancelled_by: cn.cancelled_by,
        }],
      };
    }

    if (sql === 'DELETE FROM cancellations WHERE timetable_id = $1 AND day = $2') {
      state.cancellations = state.cancellations.filter((c) => !(c.timetable_id === params[0] && c.day === params[1]));
      return { rows: [] };
    }

    // --- Notifications ---
    if (sql.startsWith('INSERT INTO notifications (')) {
      const [day, action, source, room_id, room_name, floor_name, from_time, to_time, subject, batch, actor_id, actor_name] = params;
      const n = {
        id: state.seq.notifications++,
        day,
        action,
        source,
        room_id,
        room_name,
        floor_name,
        from_time,
        to_time,
        subject,
        batch,
        actor_id,
        actor_name,
        created_at: new Date(),
      };
      state.notifications.push(n);
      return { rows: [n] };
    }

    if (sql === 'SELECT last_read_id FROM notification_reads WHERE user_id = $1') {
      const last = state.notification_reads.get(params[0]);
      return { rows: last != null ? [{ last_read_id: last }] : [] };
    }

    if (sql.startsWith('SELECT id, day::text AS day, action, source, room_id, room_name')) {
      const [dayStr, userId] = params;
      const rows = state.notifications
        .filter((n) => n.day === dayStr && (n.actor_id == null || n.actor_id !== userId))
        .sort((a, b) => b.id - a.id)
        .slice(0, 60);
      return { rows };
    }

    if (sql.startsWith('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM notifications')) {
      const [dayStr, userId] = params;
      const maxId = state.notifications
        .filter((n) => n.day === dayStr && (n.actor_id == null || n.actor_id !== userId))
        .reduce((m, n) => Math.max(m, n.id), 0);
      return { rows: [{ max_id: maxId }] };
    }

    if (sql.startsWith('INSERT INTO notification_reads (user_id, last_read_id)')) {
      const [userId, lastId] = params;
      const prev = state.notification_reads.get(userId) || 0;
      const next = Math.max(prev, Number(lastId) || 0);
      state.notification_reads.set(userId, next);
      return { rows: [{ last_read_id: next }] };
    }

    // --- Timetable & Batches ---
    if (sql.startsWith('SELECT t.id, t.day, t.time_slot AS slot, t.subject, t.faculty')) {
      const [course, semester, batchName, dayStr] = params;
      const b = state.batches.find((x) => x.course === course && x.semester === semester && x.name === batchName);
      if (!b) return { rows: [] };
      const rows = state.timetable
        .filter((tt) => tt.batch_id === b.id)
        .sort((a, b) => a.day - b.day || a.time_slot - b.time_slot)
        .map((tt) => {
          const r = state.rooms.find((x) => x.id === tt.room_id);
          const f = r ? state.floors.find((x) => x.id === r.floor_id) : null;
          const freed = state.cancellations.some((c) => c.timetable_id === tt.id && c.day === dayStr);
          return {
            id: tt.id,
            day: tt.day,
            slot: tt.time_slot,
            subject: tt.subject,
            faculty: tt.faculty,
            room_id: tt.room_id,
            room: r ? r.name : '',
            floor: f ? f.name : '',
            freed_today: freed,
          };
        });
      return { rows };
    }

    if (sql.startsWith('INSERT INTO batches (name, semester, course)')) {
      const [name, semester, course] = params;
      let b = state.batches.find((x) => x.name === name && x.semester === semester && x.course === course);
      if (!b) {
        b = { id: state.seq.batches++, name, semester, course };
        state.batches.push(b);
      }
      return { rows: [{ id: b.id }] };
    }

    if (sql.startsWith('SELECT t.time_slot, b.course, b.semester, b.name FROM timetable t JOIN batches b')) {
      const [roomId, day, batchId] = params;
      const rows = state.timetable
        .filter((tt) => tt.room_id === roomId && tt.day === day && tt.batch_id !== batchId)
        .map((tt) => {
          const b = state.batches.find((x) => x.id === tt.batch_id);
          return { time_slot: tt.time_slot, course: b.course, semester: b.semester, name: b.name };
        });
      return { rows };
    }

    if (sql.startsWith('INSERT INTO timetable (batch_id, room_id, day, time_slot, subject, faculty)')) {
      const [batch_id, room_id, day, time_slot, subject, faculty] = params;
      if (state.timetable.some((tt) => tt.room_id === room_id && tt.day === day && tt.time_slot === time_slot && tt.batch_id !== batch_id)) {
        throw dbErr('23505', 'room already occupied');
      }
      let tt = state.timetable.find((x) => x.batch_id === batch_id && x.day === day && x.time_slot === time_slot);
      if (tt) {
        Object.assign(tt, { room_id, subject, faculty });
      } else {
        tt = { id: state.seq.timetable++, batch_id, room_id, day, time_slot, subject, faculty };
        state.timetable.push(tt);
      }
      return { rows: [{ id: tt.id }] };
    }

    if (sql === 'DELETE FROM timetable WHERE id = $1') {
      const id = params[0];
      const before = state.timetable.length;
      state.timetable = state.timetable.filter((x) => x.id !== id);
      state.cancellations = state.cancellations.filter((c) => c.timetable_id !== id);
      return { rowCount: before - state.timetable.length, rows: [] };
    }

    console.warn('[AI Studio mock-db] Unhandled SQL:', sql);
    return { rows: [], rowCount: 0 };
  }

  return {
    query,
    connect: async () => ({ query, release: () => {} }),
    end: async () => {},
  };
}

module.exports = { createMockPg, createMockRedis };
