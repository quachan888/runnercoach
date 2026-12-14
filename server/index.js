import { openDb } from './db.js';
import { createApp } from './app.js';

const env = process.env;
const port = Number(env.PORT) || 3333;
const production = env.NODE_ENV === 'production';
const publicUrl = (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, '');

const config = {
  production,
  publicUrl,
  secureCookies: publicUrl.startsWith('https://'),
  trustProxy: env.TRUST_PROXY === '1' || production,
  strava: {
    clientId: env.STRAVA_CLIENT_ID || '',
    clientSecret: env.STRAVA_CLIENT_SECRET || '',
    oauthBase: 'https://www.strava.com',
    apiBase: 'https://www.strava.com/api/v3',
  },
};

const db = openDb(env.DATABASE_PATH || 'data/runnercoach.db');
const server = createApp({ db, config }).listen(port, () => {
  console.log(`Runner Coach on ${publicUrl}${config.strava.clientId ? ' (Strava sync on)' : ' (Strava sync off: set STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET)'}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
