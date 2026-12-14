import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

let base, server, fake, fakeBase;
const tokenCalls = [];

// Minimal stand-in for Strava's OAuth + API.
function startFakeStrava() {
  return new Promise(resolve => {
    fake = createServer(async (req, res) => {
      let body = ''; for await (const c of req) body += c;
      const json = d => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(d)); };
      if (req.url === '/oauth/token') {
        const b = JSON.parse(body); tokenCalls.push(b);
        return json({ access_token: 'acc', refresh_token: 'ref', expires_at: Math.floor(Date.now() / 1000) + 3600, athlete: { id: 7, firstname: 'Test', lastname: 'Runner' } });
      }
      if (req.url.startsWith('/api/v3/athlete/activities')) {
        assert.equal(req.headers.authorization, 'Bearer acc');
        return json([
          { id: 111, sport_type: 'Run', distance: 10020, moving_time: 3000, average_heartrate: 150, start_date_local: '2026-12-10T07:00:00Z', name: 'Morning Run' },
          { id: 112, sport_type: 'Ride', distance: 30000, moving_time: 3600, start_date_local: '2026-12-11T07:00:00Z', name: 'Bike' },
        ]);
      }
      if (req.url === '/oauth/deauthorize') return json({});
      res.statusCode = 404; res.end();
    }).listen(0, () => { fakeBase = `http://127.0.0.1:${fake.address().port}`; resolve(); });
  });
}

before(async () => {
  await startFakeStrava();
  const config = {
    production: false, publicUrl: 'http://localhost', secureCookies: false, trustProxy: false,
    strava: { clientId: 'cid', clientSecret: 'secret', oauthBase: fakeBase, apiBase: fakeBase + '/api/v3' },
  };
  server = createApp({ db: openDb(':memory:'), config }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });

function client() {
  let cookie = '';
  return async (method, path, body, extra = {}) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extra },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      const jar = Object.fromEntries(cookie.split('; ').filter(Boolean).map(x => x.split('=')));
      if (v) jar[k] = v; else delete jar[k];
      cookie = Object.entries(jar).map(([a, b]) => `${a}=${b}`).join('; ');
    }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.text() };
  };
}

const profile = { dist: '10k', date: '2027-04-04', runs: 4, goalSec: 3000, weeklyKm: 20, longDay: 'sun', name: 'An', start: '2026-12-14' };

test('serves the frontend', async () => {
  const r = await client()('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.data, /Runner Coach/);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
});

test('register, login, logout', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/register', { email: 'bad', password: 'longenough' })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { email: 'a@b.co', password: 'short' })).status, 400);
  const reg = await c('POST', '/api/auth/register', { email: 'A@B.co', password: 'longenough' });
  assert.equal(reg.status, 201);
  assert.deepEqual((await c('GET', '/api/me')).data, { user: { email: 'a@b.co' } });
  assert.equal((await c('POST', '/api/auth/register', { email: 'a@b.co', password: 'longenough' })).status, 409);
  await c('POST', '/api/auth/logout', {});
  assert.deepEqual((await c('GET', '/api/me')).data, { user: null });
  assert.equal((await c('GET', '/api/state')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'a@b.co', password: 'wrongpass' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'a@b.co', password: 'longenough' })).status, 200);
  assert.equal((await c('GET', '/api/state')).status, 200);
});

test('profile, logs and activities are per user and validated', async () => {
  const c = client(), other = client();
  await c('POST', '/api/auth/register', { email: 'run@x.io', password: 'longenough' });
  await other('POST', '/api/auth/register', { email: 'other@x.io', password: 'longenough' });

  assert.equal((await c('PUT', '/api/profile', { profile: { ...profile, dist: 'ultra' } })).status, 400);
  assert.equal((await c('PUT', '/api/profile', { profile })).status, 200);
  assert.equal((await c('PUT', '/api/logs/2026-12-14', { s: 'done', km: 6, note: 'easy' })).status, 200);
  assert.equal((await c('PUT', '/api/logs/2026-12-15', { s: 'maybe' })).status, 400);

  const acts = [
    { id: 'strava-1', date: '2026-12-01', km: 5, sec: 1500, hr: 140, name: 'A', src: 'Strava' },
    { id: 'garmin-x', date: '2026-12-01', km: 5.05, sec: 1500, name: 'Same run', src: 'Garmin' }, // near-duplicate
    { id: 'gpx-2', date: '2026-12-02', km: 8, sec: 2400, src: 'GPX' },
  ];
  const add = await c('POST', '/api/activities', { acts });
  assert.deepEqual(add.data.added.map(a => a.id), ['strava-1', 'gpx-2']);
  assert.equal((await c('POST', '/api/activities', { acts: [{ id: 'z', date: 'nope', km: 1 }] })).status, 400);

  const s = (await c('GET', '/api/state')).data;
  assert.equal(s.profile.dist, '10k');
  assert.deepEqual(s.status['2026-12-14'], { s: 'done', km: 6, note: 'easy' });
  assert.equal(s.acts.length, 2);

  const o = (await other('GET', '/api/state')).data;
  assert.equal(o.profile, null);
  assert.equal(o.acts.length, 0);
  assert.equal((await other('DELETE', '/api/activities/gpx-2', {})).data.deleted, false);

  assert.equal((await c('DELETE', '/api/activities/gpx-2', {})).data.deleted, true);
  await c('PUT', '/api/logs/2026-12-14', {});
  const s2 = (await c('GET', '/api/state')).data;
  assert.equal(s2.acts.length, 1);
  assert.equal(s2.status['2026-12-14'], undefined);
});

test('restore replaces all data', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'restore@x.io', password: 'longenough' });
  await c('POST', '/api/activities', { acts: [{ id: 'old', date: '2026-11-01', km: 3 }] });
  const r = await c('PUT', '/api/state', { profile, status: { '2026-12-14': { s: 'skip' } }, acts: [{ id: 'new', date: '2026-12-01', km: 4 }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.acts.map(a => a.id), ['new']);
  assert.deepEqual(r.data.status, { '2026-12-14': { s: 'skip' } });
});

test('rejects cross-site and non-JSON writes', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'csrf@x.io', password: 'longenough' });
  assert.equal((await c('PUT', '/api/profile', { profile }, { Origin: 'https://evil.example' })).status, 403);
  // Behind Cloudflare the Host header can differ from the public origin: PUBLIC_URL's origin is allowed.
  assert.equal((await c('PUT', '/api/profile', { profile }, { Origin: 'http://localhost' })).status, 200);
  const form = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
  assert.equal(form.status, 415);
});

test('account deletion removes data', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'bye@x.io', password: 'longenough' });
  assert.equal((await c('DELETE', '/api/me', {})).status, 200);
  assert.equal((await c('POST', '/api/auth/login', { email: 'bye@x.io', password: 'longenough' })).status, 401);
});

test('Strava connect, callback, sync and disconnect', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'strava@x.io', password: 'longenough' });
  assert.equal((await c('GET', '/api/state')).data.strava.connected, false);

  const go = await c('GET', '/api/strava/connect');
  assert.equal(go.status, 302);
  const auth = new URL(go.headers.get('location'));
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://localhost/api/strava/callback');
  const state = auth.searchParams.get('state');

  const bad = await c('GET', '/api/strava/callback?code=x&state=wrong&scope=read,activity:read_all');
  assert.equal(bad.headers.get('location'), '/?strava=error#import');

  const again = await c('GET', '/api/strava/connect');
  const st2 = new URL(again.headers.get('location')).searchParams.get('state');
  const ok = await c('GET', `/api/strava/callback?code=abc&state=${st2}&scope=read,activity:read_all`);
  assert.equal(ok.headers.get('location'), '/?strava=connected#import');
  assert.equal(tokenCalls.at(-1).client_secret, 'secret');
  assert.notEqual(state, st2);

  const sync = await c('POST', '/api/strava/sync', {});
  assert.equal(sync.status, 200);
  assert.deepEqual(sync.data.added.map(a => [a.id, a.date, a.km]), [['strava-111', '2026-12-10', 10.02]]);
  assert.equal(sync.data.strava.athlete, 'Test Runner');
  assert.equal((await c('POST', '/api/strava/sync', {})).data.added.length, 0); // idempotent

  const off = await c('POST', '/api/strava/disconnect', {});
  assert.equal(off.data.strava.connected, false);
});
