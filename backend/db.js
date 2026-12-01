require('dotenv').config();
const { Pool } = require('pg');
const { createClient } = require('redis');
const { createMockPg, createMockRedis } = require('./mock-db');

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
const connectionErrorCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  '57P01',
  '57P02',
  '57P03',
]);

let usingMockPg = !hasDatabaseUrl;
let activePg = hasDatabaseUrl
  ? new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 })
  : createMockPg();

if (!hasDatabaseUrl) {
  console.warn('[AI Studio] DATABASE_URL not set — using in-memory PostgreSQL mock');
}

function isConnectionError(err) {
  const code = String(err && err.code || '');
  return code.startsWith('08') || connectionErrorCodes.has(code) ||
    (err && err.message === 'timeout expired');
}

function switchToMockPg(err) {
  if (usingMockPg || !hasDatabaseUrl || !isConnectionError(err)) return false;

  console.warn('[AI Studio] PostgreSQL unreachable — switching to in-memory mock:', err.message);
  const pool = activePg;
  activePg = createMockPg();
  usingMockPg = true;
  pool.end().catch((closeError) => {
    console.warn('[AI Studio] Failed to close PostgreSQL pool:', closeError.message);
  });
  return true;
}

const pg = {
  query: async (...args) => {
    const database = activePg;
    try {
      return await database.query(...args);
    } catch (err) {
      if (database !== activePg) return activePg.query(...args);
      if (!switchToMockPg(err)) throw err;
      return activePg.query(...args);
    }
  },
  connect: async () => {
    const database = activePg;
    try {
      return await database.connect();
    } catch (err) {
      if (database !== activePg) return activePg.connect();
      if (!switchToMockPg(err)) throw err;
      return activePg.connect();
    }
  },
  end: () => activePg.end(),
};

let activeRedis = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 2000, reconnectStrategy: false } })
  : createMockRedis();

if (!process.env.REDIS_URL) {
  console.warn('[AI Studio] REDIS_URL not set — using in-memory Redis mock');
} else {
  activeRedis.on('error', (e) => console.error('Redis error:', e.message));
}

const redis = {
  on: (...args) => activeRedis.on(...args),
  connect: async () => {
    if (!process.env.REDIS_URL) return activeRedis.connect();
    try {
      return await activeRedis.connect();
    } catch (err) {
      console.warn('[AI Studio] Redis unreachable — switching to in-memory mock:', err.message);
      activeRedis = createMockRedis();
      return activeRedis.connect();
    }
  },
  get: (...args) => activeRedis.get(...args),
  set: (...args) => activeRedis.set(...args),
  del: (...args) => activeRedis.del(...args),
  incr: (...args) => activeRedis.incr(...args),
  expire: (...args) => activeRedis.expire(...args),
};

module.exports = { pg, redis };
