// Strava OAuth + activity sync. The client secret and tokens never leave the server.
import { randomBytes } from 'node:crypto';
import { Router } from 'express';

const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);
const STATE_COOKIE = 'rc_strava_state';

export function stravaRouter({ db, store, auth, config }) {
  const r = Router();
  const { clientId, clientSecret, oauthBase, apiBase } = config.strava;
  const enabled = Boolean(clientId && clientSecret);
  const q = {
    get: db.prepare('SELECT * FROM strava_links WHERE user_id = ?'),
    upsert: db.prepare(`INSERT INTO strava_links (user_id, athlete_id, athlete_name, access_token, refresh_token, expires_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET athlete_id = excluded.athlete_id, athlete_name = excluded.athlete_name,
      access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`),
    tokens: db.prepare('UPDATE strava_links SET access_token = ?, refresh_token = ?, expires_at = ? WHERE user_id = ?'),
    synced: db.prepare('UPDATE strava_links SET last_sync = ? WHERE user_id = ?'),
    del: db.prepare('DELETE FROM strava_links WHERE user_id = ?'),
  };

  const redirectUri = () => `${config.publicUrl}/api/strava/callback`;

  async function tokenRequest(params) {
    const res = await fetch(`${oauthBase}/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...params }),
    });
    if (!res.ok) throw new Error(`Strava token request failed (${res.status})`);
    return res.json();
  }

  async function accessToken(link) {
    if (link.expires_at * 1000 > Date.now() + 60_000) return link.access_token;
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
    q.tokens.run(t.access_token, t.refresh_token, t.expires_at, link.user_id);
    return t.access_token;
  }

  const status = uid => {
    const link = enabled && q.get.get(uid);
    return { enabled, connected: Boolean(link), athlete: link?.athlete_name || '', lastSync: link?.last_sync || 0 };
  };

  r.get('/connect', auth.requireUser, (req, res) => {
    if (!enabled) return res.status(503).send('Strava is not configured on this server.');
    const state = randomBytes(16).toString('base64url');
    res.setHeader('Set-Cookie', `${STATE_COOKIE}=${state}; Path=/api/strava; HttpOnly; SameSite=Lax; Max-Age=600${config.secureCookies ? '; Secure' : ''}`);
    const u = new URL(`${oauthBase}/oauth/authorize`);
    u.search = new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri(), response_type: 'code',
      approval_prompt: 'auto', scope: 'activity:read_all', state,
    });
    res.redirect(u.toString());
  });

  r.get('/callback', auth.requireUser, async (req, res) => {
    const cookieState = /(?:^|;\s*)rc_strava_state=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    res.setHeader('Set-Cookie', `${STATE_COOKIE}=; Path=/api/strava; HttpOnly; SameSite=Lax; Max-Age=0`);
    const back = s => res.redirect(`/?strava=${s}#import`);
    if (!enabled || !cookieState || req.query.state !== cookieState) return back('error');
    if (req.query.error || !req.query.code) return back('denied');
    if (!String(req.query.scope || '').includes('activity:read')) return back('scope');
    try {
      const t = await tokenRequest({ grant_type: 'authorization_code', code: String(req.query.code) });
      const name = [t.athlete?.firstname, t.athlete?.lastname].filter(Boolean).join(' ');
      q.upsert.run(req.user.id, t.athlete?.id || 0, name, t.access_token, t.refresh_token, t.expires_at);
      back('connected');
    } catch (e) {
      console.error(e); back('error');
    }
  });

  r.post('/sync', auth.requireUser, async (req, res) => {
    const link = enabled && q.get.get(req.user.id);
    if (!link) return res.status(400).json({ error: 'Strava is not connected.' });
    try {
      const token = await accessToken(link);
      // From the last sync (with 2 days overlap), or 26 weeks back on the first sync.
      const after = Math.floor((link.last_sync ? link.last_sync - 2 * 86400e3 : Date.now() - 182 * 86400e3) / 1000);
      const found = [];
      for (let page = 1; page <= 10; page++) {
        const u = `${apiBase}/athlete/activities?after=${after}&per_page=100&page=${page}`;
        const resp = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
        if (resp.status === 429) return res.status(429).json({ error: 'Strava rate limit reached. Try again in 15 minutes.' });
        if (resp.status === 401) { q.del.run(req.user.id); return res.status(401).json({ error: 'Strava access was revoked. Connect again.' }); }
        if (!resp.ok) throw new Error(`Strava API ${resp.status}`);
        const batch = await resp.json();
        for (const a of batch) {
          if (!RUN_TYPES.has(a.sport_type || a.type) || !(a.distance > 0)) continue;
          found.push({
            id: `strava-${a.id}`, date: String(a.start_date_local).slice(0, 10), km: a.distance / 1000,
            sec: a.moving_time || 0, hr: a.average_heartrate || 0, name: a.name || 'Run', src: 'Strava',
          });
        }
        if (batch.length < 100) break;
      }
      const added = store.addActivities(req.user.id, found);
      q.synced.run(Date.now(), req.user.id);
      res.json({ added, found: found.length, strava: status(req.user.id) });
    } catch (e) {
      console.error(e);
      res.status(502).json({ error: 'Could not reach Strava. Try again later.' });
    }
  });

  r.post('/disconnect', auth.requireUser, async (req, res) => {
    const link = q.get.get(req.user.id);
    if (link) {
      try {
        await fetch(`${oauthBase}/oauth/deauthorize`, { method: 'POST', headers: { Authorization: `Bearer ${await accessToken(link)}` } });
      } catch (e) { console.warn('Strava deauthorize failed', e.message); }
      q.del.run(req.user.id);
    }
    res.json({ strava: status(req.user.id) });
  });

  return { router: r, status };
}
