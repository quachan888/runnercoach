import express from 'express';
import { fileURLToPath } from 'node:url';
import { createAuth, hashPassword, verifyPassword, rateLimit } from './auth.js';
import { createStore, ValidationError } from './store.js';
import { stravaRouter } from './strava.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createApp({ db, config }) {
  const app = express();
  const auth = createAuth(db, config);
  const store = createStore(db);
  const strava = stravaRouter({ db, store, auth, config });
  const q = {
    userByEmail: db.prepare('SELECT id, email, pw_hash FROM users WHERE email = ?'),
    addUser: db.prepare('INSERT INTO users (email, pw_hash, created_at) VALUES (?, ?, ?)'),
    delUser: db.prepare('DELETE FROM users WHERE id = ?'),
  };

  const publicOrigin = new URL(config.publicUrl).origin;
  const safeHost = o => { try { return new URL(o).host; } catch { return null; } };

  // Behind Cloudflare (tunnel or proxy) the client IP arrives in X-Forwarded-For.
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com", "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
    ].join('; '));
    next();
  });

  // ---------- API ----------
  const api = express.Router();
  // Never let Cloudflare or a browser cache API responses (they're per user).
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use(express.json({ limit: '5mb' }));
  api.use(auth.loadUser);
  // CSRF: state-changing calls must be same-origin JSON (cross-site forms can't send application/json without CORS).
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
    // Behind Cloudflare the Host header may be rewritten, so also accept PUBLIC_URL's origin.
    const origin = req.headers.origin;
    if (origin && origin !== publicOrigin && safeHost(origin) !== req.headers.host) return res.status(403).json({ error: 'Cross-origin request blocked.' });
    next();
  });

  const authLimit = rateLimit({ windowMs: 15 * 60e3, max: 20 });

  api.get('/health', (_req, res) => res.json({ ok: true }));

  api.post('/auth/register', authLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!EMAIL.test(email) || email.length > 200) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (q.userByEmail.get(email)) return res.status(409).json({ error: 'An account with that email already exists.' });
    const { lastInsertRowid } = q.addUser.run(email, await hashPassword(password), Date.now());
    auth.startSession(res, Number(lastInsertRowid));
    res.status(201).json({ user: { email } });
  });

  api.post('/auth/login', authLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const user = q.userByEmail.get(email);
    const ok = user && await verifyPassword(String(req.body?.password || ''), user.pw_hash);
    if (!ok) return res.status(401).json({ error: 'Wrong email or password.' });
    auth.startSession(res, user.id);
    res.json({ user: { email: user.email } });
  });

  api.post('/auth/logout', (req, res) => { auth.endSession(req, res); res.json({ ok: true }); });

  api.get('/me', (req, res) => res.json({ user: req.user ? { email: req.user.email } : null }));

  api.delete('/me', auth.requireUser, (req, res) => {
    auth.endSession(req, res);
    q.delUser.run(req.user.id);
    res.json({ ok: true });
  });

  api.get('/state', auth.requireUser, (req, res) =>
    res.json({ user: { email: req.user.email }, ...store.getState(req.user.id), strava: strava.status(req.user.id) }));

  api.put('/state', auth.requireUser, (req, res) => res.json(store.replaceAll(req.user.id, req.body || {})));

  api.put('/profile', auth.requireUser, (req, res) => res.json({ profile: store.setProfile(req.user.id, req.body?.profile ?? null) }));

  api.put('/logs/:date', auth.requireUser, (req, res) => res.json({ log: store.setLog(req.user.id, req.params.date, req.body || {}) }));

  api.post('/activities', auth.requireUser, (req, res) => res.json({ added: store.addActivities(req.user.id, req.body?.acts) }));

  api.delete('/activities/:id', auth.requireUser, (req, res) => res.json({ deleted: store.deleteActivity(req.user.id, req.params.id) }));

  api.use('/strava', strava.router);

  api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  // eslint-disable-next-line no-unused-vars
  api.use((err, _req, res, _next) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  app.use('/api', api);

  // ---------- frontend ----------
  // no-cache = always revalidate (ETag), so a new deploy shows up at once even through Cloudflare's edge cache.
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));

  return app;
}
