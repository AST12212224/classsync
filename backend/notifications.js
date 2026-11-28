// Staff-only real-time notifications (SSE + today's feed) for live room holds/releases
// and today-only class cancellations. Master timetable edits are intentionally excluded.
const express = require('express');
const { pg } = require('./db');
const { requireAuth } = require('./auth');
const { now } = require('./schedule');

const router = express.Router();
const STAFF = ['teacher', 'admin', 'superadmin'];
const clients = new Set();

function sendSse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function publishNotification(evt) {
  const {
    day,
    action,
    source,
    room_id,
    room_name,
    floor_name,
    from_time,
    to_time,
    subject = null,
    batch = null,
    actor_id = null,
    actor_name,
  } = evt;

  const { rows: [row] } = await pg.query(
    `INSERT INTO notifications
       (day, action, source, room_id, room_name, floor_name, from_time, to_time, subject, batch, actor_id, actor_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id, day::text AS day, action, source, room_id, room_name, floor_name, from_time, to_time, subject, batch, actor_id, actor_name, created_at`,
    [day, action, source, room_id || null, room_name, floor_name, from_time, to_time, subject || null, batch || null, actor_id || null, actor_name]
  );

  // Skip self-notifications: the staff member who triggered the action does not get alerted.
  for (const c of clients) {
    if (actor_id && c.userId === actor_id) continue;
    try {
      sendSse(c.res, 'notification', { ...row, read: false });
    } catch {
      clients.delete(c);
    }
  }
  return row;
}

// Today's non-self notifications for staff (Teacher, Admin, Super Admin).
router.get('/notifications', requireAuth(...STAFF), async (req, res) => {
  const today = now().date;
  const { rows: [readRow] } = await pg.query(
    'SELECT last_read_id FROM notification_reads WHERE user_id = $1',
    [req.user.id]
  );
  const lastReadId = readRow ? Number(readRow.last_read_id) || 0 : 0;

  const { rows } = await pg.query(
    `SELECT id, day::text AS day, action, source, room_id, room_name, floor_name, from_time, to_time, subject, batch, actor_id, actor_name, created_at
       FROM notifications
      WHERE day = $1 AND (actor_id IS NULL OR actor_id <> $2)
      ORDER BY id DESC LIMIT 60`,
    [today, req.user.id]
  );

  const items = rows.map((r) => ({ ...r, read: Number(r.id) <= lastReadId }));
  const unread = items.reduce((n, r) => n + (r.read ? 0 : 1), 0);
  res.json({ today, last_read_id: lastReadId, unread, items });
});

// Mark notifications read up to a given ID (or latest non-self notification today).
router.post('/notifications/read', requireAuth(...STAFF), async (req, res) => {
  const today = now().date;
  let upToId = Number(req.body && req.body.up_to_id);
  if (!Number.isInteger(upToId) || upToId < 0) {
    const { rows: [m] } = await pg.query(
      'SELECT COALESCE(MAX(id), 0)::int AS max_id FROM notifications WHERE day = $1 AND (actor_id IS NULL OR actor_id <> $2)',
      [today, req.user.id]
    );
    upToId = m ? Number(m.max_id) || 0 : 0;
  }

  const { rows: [saved] } = await pg.query(
    `INSERT INTO notification_reads (user_id, last_read_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET last_read_id = GREATEST(notification_reads.last_read_id, EXCLUDED.last_read_id)
     RETURNING last_read_id`,
    [req.user.id, upToId]
  );
  res.json({ ok: true, last_read_id: saved ? Number(saved.last_read_id) : upToId });
});

// Real-time Server-Sent Events stream for staff only.
router.get('/notifications/stream', requireAuth(...STAFF), (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const client = { userId: req.user.id, role: req.user.role, res };
  clients.add(client);
  sendSse(res, 'ready', { ok: true, today: now().date });

  const ping = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(ping);
      clients.delete(client);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
});

module.exports = { router, publishNotification };
