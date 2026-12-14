# Runner Coach

A training planner for runners. Pick a race distance (5K, 10K, half, marathon), a race date and how many runs a week you can do; Runner Coach builds a week-by-week plan, tracks every session, imports your Strava / Garmin runs to tick sessions off automatically, and greets you with a motivation line and coaching notes every time you open the dashboard.

Static site: plain HTML/CSS/JS, no build step, no server. Open `index.html` or host the folder on GitHub Pages / Netlify / Vercel.

## Features

| Area | What it does |
|---|---|
| **Goal** | Distance, race date, runs/week (3–6), current weekly km, longest recent run, optional goal time, long-run day. Live preview of plan length, peak week and longest run, with warnings when the timeline is too short. Current fitness is pre-filled from imported runs. |
| **Plan** | Periodised plan: Base → Build → Peak → Taper → Race. ~10%/week growth cap, every 4th week a recovery week, distance-specific taper (1 / 1 / 2 / 3 weeks). Quality sessions change by phase (strides/fartlek → intervals/tempo → race-pace → sharpeners). Paces from the goal time (Riegel formula) or RPE if no goal. |
| **Tracker** | Each session: Done / Skipped / Missed / Planned, actual km & time, a note. Imported activities on the same date mark the session done automatically. Weekly progress bars and a planned-vs-done volume chart. |
| **Dashboard** | Random quote on every visit (never the same twice in a row) + a personal line based on your week (runs left, missed sessions, recovery week, race countdown). Today's workout, days to race, phase, completion %. |
| **Coaching** | Current phase focus, training pace table, and notes on Prepare, Diet, Recovery, Race day (with distance-specific extras: carb loading, marathon fuelling, 5K warm-up…). |
| **Import** | Strava bulk export `activities.csv`, Garmin Connect `Activities.csv` (km or miles), single `.gpx` / `.tcx` files, manual entry. Running activities only; duplicates across sources are skipped. Backup / restore as JSON. |

## Data & privacy

All data stays in the browser (`localStorage`, key `runnercoach.v1`). When the page is hosted as a Claude artifact it also syncs to a private per-user document. Use **Import → Backup** to move data between devices.

## Strava / Garmin API sync (not built in, on purpose)

- **Strava API**: OAuth 2.0. Exchanging the code for tokens requires the app's `client_secret`, and access tokens expire every 6 hours, so it needs a small backend (e.g. a Cloudflare Worker / Vercel function) to hold the secret and refresh tokens. New apps also start with a single-athlete limit until Strava reviews them. Doable as a next step: `/auth/strava` → callback → `GET /api/v3/athlete/activities?after=…` → map to `{date, km, sec, hr}`.
- **Garmin Connect**: the official Activity/Health API is only available through the Garmin Connect Developer Program (business application and approval). For individuals, the CSV/GPX/TCX export is the practical route — or connect Garmin to Strava and sync via Strava.

## Files

- `index.html` – shell and navigation
- `style.css` – styles (light & dark)
- `data.js` – distances, quotes, coaching notes
- `plan.js` – plan generator and pace maths (pure functions)
- `importers.js` – CSV / GPX / TCX parsers
- `app.js` – state, storage, views

## Disclaimer

General training guidance, not medical advice.
