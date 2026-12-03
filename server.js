'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { OAuth2Client } = require('google-auth-library');

// ---------- Config ----------
const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'ds.study.iitm.ac.in').toLowerCase();
const DEADLINE = process.env.DEADLINE || '2026-12-06T22:00:00+05:30';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const HASH_SALT = process.env.HASH_SALT || '';
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_NAME = 'p2t_session';

if (!GOOGLE_CLIENT_ID) console.warn('[warn] GOOGLE_CLIENT_ID is not set: sign-in will not work.');
if (!SESSION_SECRET || !HASH_SALT) {
  if (IS_PROD) {
    console.error('[fatal] SESSION_SECRET and HASH_SALT must be set in production.');
    process.exit(1);
  }
  console.warn('[warn] SESSION_SECRET / HASH_SALT not set: using insecure dev defaults.');
}
const sessionKey = SESSION_SECRET || 'dev-session-secret';
const hashSalt = HASH_SALT || 'dev-hash-salt';

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// We never store emails. Each student is stored as a keyed hash of their email,
// which is enough to de-duplicate but cannot be reversed without HASH_SALT.
function studentId(email) {
  return crypto.createHmac('sha256', hashSalt).update(email.trim().toLowerCase()).digest('hex');
}

// ---------- Storage (Postgres on Render, JSON file locally) ----------
function createStore() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    });
    return {
      kind: 'postgres',
      async init() {
        // Each student is a keyed hash of their email plus when they were counted. No names, no emails.
        await pool.query(`CREATE TABLE IF NOT EXISTS participants (
          id TEXT PRIMARY KEY,
          answered_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
        // Restores the column if an earlier version dropped it (existing rows get the current time).
        await pool.query('ALTER TABLE participants ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ NOT NULL DEFAULT now()');
        // A single site-wide "last changed" time (not linked to any student).
        await pool.query('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TIMESTAMPTZ)');
      },
      async has(id) {
        const r = await pool.query('SELECT 1 FROM participants WHERE id = $1', [id]);
        return r.rowCount > 0;
      },
      async add(id) {
        const r = await pool.query('INSERT INTO participants (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
        if (r.rowCount) await this._touch();
      },
      async remove(id) {
        const r = await pool.query('DELETE FROM participants WHERE id = $1', [id]);
        if (r.rowCount) await this._touch();
      },
      async stats() {
        const r = await pool.query(`SELECT (SELECT COUNT(*)::int FROM participants) AS n,
                                           (SELECT v FROM meta WHERE k = 'last_change') AS last`);
        return { count: r.rows[0].n, lastUpdate: r.rows[0].last };
      },
      async _touch() {
        await pool.query(`INSERT INTO meta (k, v) VALUES ('last_change', now())
                          ON CONFLICT (k) DO UPDATE SET v = now()`);
      },
    };
  }

  const file = process.env.DATA_FILE || path.join(__dirname, 'data.json');
  let data = { ids: {}, lastChange: null }; // ids: { hash: answeredAtISO }
  return {
    kind: 'file',
    async init() {
      try {
        const d = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (d && d.ids && !Array.isArray(d.ids)) data = d;
        else if (d && Array.isArray(d.ids)) data = { ids: Object.fromEntries(d.ids.map((k) => [k, d.lastChange || new Date().toISOString()])), lastChange: d.lastChange };
        else data = { ids: { ...d }, lastChange: Object.values(d).sort().pop() || null };
      } catch { data = { ids: {}, lastChange: null }; }
    },
    async has(id) { return Object.prototype.hasOwnProperty.call(data.ids, id); },
    async add(id) { if (!(await this.has(id))) { data.lastChange = data.ids[id] = new Date().toISOString(); this._save(); } },
    async remove(id) { if (await this.has(id)) { delete data.ids[id]; data.lastChange = new Date().toISOString(); this._save(); } },
    async stats() { return { count: Object.keys(data.ids).length, lastUpdate: data.lastChange }; },
    _save() { fs.writeFileSync(file, JSON.stringify(data)); },
  };
}
const store = createStore();

// Cache the count for a few seconds so many open tabs don't each hit the database.
// Any add/remove clears it, so the person who just changed their status sees it at once.
const COUNT_CACHE_MS = 5000;
let countCache = null; // { at, value }
async function cachedStats() {
  if (countCache && Date.now() - countCache.at < COUNT_CACHE_MS) return countCache.value;
  const value = await store.stats();
  countCache = { at: Date.now(), value };
  return value;
}
function clearCountCache() { countCache = null; }

// ---------- Sessions (stateless, HMAC-signed cookie) ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', sessionKey).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', sessionKey).update(body).digest('base64url');
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
function requireAuth(req, res, next) {
  const s = verify(req.cookies[COOKIE_NAME]);
  if (!s) return res.status(401).json({ error: 'Sign in with your student Google account.' });
  req.session = s;
  next();
}
function deadlinePassed() {
  return Date.now() > new Date(DEADLINE).getTime();
}

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Google Identity Services needs its own script, frame and style origins.
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://accounts.google.com/gsi/client",
      "frame-src https://accounts.google.com/gsi/",
      "connect-src 'self' https://accounts.google.com/gsi/",
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https://*.googleusercontent.com",
    ].join('; ')
  );
  next();
});

// POSTs must be JSON: a cross-site form cannot send that without a CORS preflight.
app.use((req, res, next) => {
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected application/json' });
  }
  next();
});

app.get('/api/config', (req, res) => {
  res.json({ clientId: GOOGLE_CLIENT_ID, domain: ALLOWED_DOMAIN, deadline: DEADLINE });
});

app.post('/auth/google', async (req, res, next) => { try {
  if (deadlinePassed()) {
    return res.status(403).json({ error: 'Tracking has stopped.', stopped: true });
  }
  const credential = req.body && req.body.credential;
  if (!credential) return res.status(400).json({ error: 'Missing credential' });
  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ error: 'Google sign-in could not be verified.' });
  }
  const email = String(payload.email || '').toLowerCase();
  const hd = String(payload.hd || '').toLowerCase();
  if (!payload.email_verified || hd !== ALLOWED_DOMAIN || !email.endsWith('@' + ALLOWED_DOMAIN)) {
    return res.status(403).json({ error: `Only @${ALLOWED_DOMAIN} accounts can use this tracker.` });
  }
  const session = {
    sid: studentId(email),
    exp: Date.now() + SESSION_TTL_MS,
  };
  // The page tells students to sign in only after answering in the bot,
  // so signing in counts them (they can undo it on the page).
  await store.add(session.sid);
  clearCountCache();
  res.cookie(COOKIE_NAME, sign(session), {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ ok: true });
} catch (e) { next(e); } });

app.post('/auth/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', async (req, res, next) => {
  try {
    const s = verify(req.cookies[COOKIE_NAME]);
    if (!s) return res.json({ loggedIn: false });
    res.json({ loggedIn: true, answered: await store.has(s.sid) });
  } catch (e) { next(e); }
});

app.get('/api/count', async (req, res, next) => {
  try {
    const { count, lastUpdate } = await cachedStats();
    res.set('Cache-Control', 'no-store');
    res.json({ count, lastUpdate, deadlinePassed: deadlinePassed() });
  } catch (e) { next(e); }
});

app.post('/api/answered', requireAuth, async (req, res, next) => {
  try {
    if (deadlinePassed()) return res.status(403).json({ error: 'Tracking has stopped.' });
    const answered = Boolean(req.body && req.body.answered);
    if (answered) await store.add(req.session.sid);
    else await store.remove(req.session.sid);
    clearCountCache();
    const { count } = await store.stats();
    res.json({ answered, count });
  } catch (e) { next(e); }
});

app.get('/healthz', (req, res) => res.send('ok'));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

store.init().then(() => {
  app.listen(PORT, () => console.log(`Tracker on :${PORT} (storage: ${store.kind})`));
}).catch((e) => {
  console.error('Failed to initialise storage', e);
  process.exit(1);
});
