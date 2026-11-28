require('dotenv').config();
const { Pool } = require('pg');
const { createClient } = require('redis');
const { createMockPg, createMockRedis } = require('./mock-db');

let activePg = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 })
  : createMockPg();

if (!process.env.DATABASE_URL) {
  console.warn('[AI Studio] DATABASE_URL not set — using in-memory PostgreSQL mock');
}

const pg = {
  query: (...args) => activePg.query(...args),
  connect: async () => {
    try {
      return await activePg.connect();
    } catch (err) {
      if (process.env.DATABASE_URL) {
        console.warn('[AI Studio] PostgreSQL unreachable — switching to in-memory mock:', err.message);
        activePg = createMockPg();
        return activePg.connect();
      }
      throw err;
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
