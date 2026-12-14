# Runner Coach

A training planner for runners. Pick a race distance (5K, 10K, half, marathon), a race date and how many runs a week you can do; Runner Coach builds a week-by-week plan, tracks every session, imports your Strava / Garmin runs to tick sessions off automatically, and greets you with a motivation line and coaching notes every time you open the dashboard.

Full stack: a Node.js + Express API with SQLite storage, user accounts and server-side Strava sync, serving a plain HTML/CSS/JS frontend (no build step). The frontend still works on its own (open `public/index.html` or host `public/` statically) and then keeps data in the browser only.

## Run it

Needs Node.js 22.13 or newer (uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env   # optional: add Strava keys
npm run dev            # http://localhost:3333, restarts on change
npm test               # API tests (uses an in-memory DB and a fake Strava)
```

## Deploy (Docker + Cloudflare Tunnel)

1. In Cloudflare Zero Trust → Networks → Tunnels, create a tunnel and add a public hostname (e.g. `run.example.com`) pointing to **`http://app:3333`**. Copy the tunnel token.
2. On the server: `cp .env.example .env`, then set `PUBLIC_URL=https://run.example.com` and `TUNNEL_TOKEN=…` (plus Strava keys if used; the Strava callback domain is `run.example.com`).
3. `docker compose up -d --build`. To update later: `git pull && docker compose up -d --build`.

The app has no public port: `cloudflared` connects out to Cloudflare, and the app listens on `127.0.0.1:3333` only. The SQLite database lives in the `rc-data` volume and survives rebuilds. Static files are sent with `Cache-Control: no-cache` and API responses with `no-store`, so Cloudflare never serves a stale app or someone else's data. Leave Cloudflare's **Rocket Loader** off: the page's Content-Security-Policy blocks the scripts it injects.

Without a tunnel (orange-cloud proxied DNS to the server), publish port 3333 instead and keep `NODE_ENV=production` so the client IP is read from `X-Forwarded-For`.

## Features

| Area | What it does |
|---|---|
| **Goal** | Distance, race date, runs/week (3–6), current weekly km, optional goal time, long-run day. Live preview of plan length, peak week and longest run, with warnings when the timeline is too short. Current fitness is pre-filled from imported runs. |
| **Plan** | Periodised plan: Base → Build → Peak → Taper → Race. ~10%/week growth cap, every 4th week a recovery week, distance-specific taper (1 / 1 / 2 / 3 weeks). Quality sessions change by phase (strides/fartlek → intervals/tempo → race-pace → sharpeners). Paces from the goal time (Riegel formula) or RPE if no goal. |
| **Tracker** | Each session: Done / Skipped / Missed / Planned, actual km & time, a note. Imported activities on the same date mark the session done automatically. Weekly progress bars and a planned-vs-done volume chart. |
| **Dashboard** | Random quote on every visit (never the same twice in a row) + a personal line based on your week (runs left, missed sessions, recovery week, race countdown). Today's workout, days to race, phase, completion %. |
| **Coaching** | Current phase focus, training pace table, and notes on Prepare, Diet, Recovery, Race day (with distance-specific extras: carb loading, marathon fuelling, 5K warm-up…). |
| **Import** | Strava bulk export `activities.csv`, Garmin Connect `Activities.csv` (km or miles), single `.gpx` / `.tcx` files, manual entry. Running activities only; duplicates across sources are skipped. Backup / restore as JSON. |
| **Accounts** | Email + password sign-up. Plan, logs and runs are stored on the server and follow you across devices. Data kept in the browser before signing up moves into the new account. Sign out and delete-account on the Account page. |
| **Strava sync** | Connect Strava once (OAuth); **Sync runs now** pulls running activities (Run, Trail Run, Virtual Run) since the last sync, 26 weeks back on the first. Tokens are refreshed on the server. |

## Data & privacy

- Signed in: data is in the server's SQLite database (`DATABASE_PATH`), with a cache in `localStorage`. Without an account, or on static hosting, it stays in `localStorage` only (key `runnercoach.v1`).
- Passwords are hashed with scrypt. Sessions are random tokens stored hashed, in an `HttpOnly`, `SameSite=Lax` cookie (30 days).
- Writes to the API must be same-origin JSON (CSRF protection). Sign-in and sign-up are rate-limited per IP. A strict Content-Security-Policy is sent with every page.
- The Strava client secret and tokens never reach the browser.

## Strava setup

1. Create an API app at <https://www.strava.com/settings/api>. Set **Authorization Callback Domain** to your host (`localhost` for development).
2. Put `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` in `.env`, and `PUBLIC_URL` to the site's address. The callback is `PUBLIC_URL/api/strava/callback`.
3. New Strava apps can connect only one athlete (you) until Strava reviews them.

Garmin Connect's Activity API needs an approved business developer account, so for Garmin use the CSV/GPX/TCX export, or connect Garmin to Strava and sync from there.

## API

All routes are under `/api` and return JSON. Writes need `Content-Type: application/json`.

| Route | |
|---|---|
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout` | `{email, password}` |
| `GET /me`, `DELETE /me` | current user / delete account and all data |
| `GET /state` | `{user, profile, status, acts, strava}` |
| `PUT /state` | replace everything (backup restore) |
| `PUT /profile` | `{profile}` |
| `PUT /logs/:date` | `{s: 'done'\|'skip', km, sec, note}`; an empty body clears the log |
| `POST /activities`, `DELETE /activities/:id` | `{acts: [...]}`; skips duplicates, returns the runs added |
| `GET /strava/connect`, `GET /strava/callback`, `POST /strava/sync`, `POST /strava/disconnect` | Strava OAuth and sync |

## Files

- `server/index.js` – config from env, starts the server
- `server/app.js` – Express app: security headers, auth routes, data API, static files
- `server/auth.js` – password hashing, sessions, rate limiting
- `server/store.js` – validation and data access for plans, logs and runs
- `server/strava.js` – Strava OAuth and activity sync
- `server/db.js` – SQLite schema
- `public/` – frontend: `index.html`, `style.css`, `data.js` (distances, quotes, notes), `plan.js` (plan generator, pure), `importers.js` (CSV/GPX/TCX parsers), `app.js` (state, API client, views)
- `test/api.test.js` – API tests

## Disclaimer

General training guidance, not medical advice.
