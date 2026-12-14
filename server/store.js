// Data access + validation for a user's training data.
import { tx } from './db.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DISTS = new Set(['5k', '10k', 'half', 'full']);
const isNum = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export class ValidationError extends Error {}
const fail = msg => { throw new ValidationError(msg); };

export function cleanActivity(a) {
  if (!a || typeof a !== 'object') fail('Activity must be an object.');
  if (typeof a.id !== 'string' || !a.id || a.id.length > 100) fail('Activity id is missing.');
  if (!DATE.test(a.date)) fail('Activity date must be YYYY-MM-DD.');
  if (!isNum(a.km, 0.01, 400)) fail('Activity distance is out of range.');
  return {
    id: a.id, date: a.date, km: Math.round(a.km * 100) / 100,
    sec: isNum(a.sec, 0, 1e6) ? Math.round(a.sec) : 0,
    hr: isNum(a.hr, 0, 260) ? Math.round(a.hr) : 0,
    name: str(a.name, 60), src: str(a.src, 20),
  };
}

export function cleanLog(l) {
  if (!l || typeof l !== 'object') fail('Log must be an object.');
  const out = {};
  if (l.s !== undefined) { if (l.s !== 'done' && l.s !== 'skip') fail('Status must be done or skip.'); out.s = l.s; }
  if (l.km !== undefined) { if (!isNum(l.km, 0, 400)) fail('Distance is out of range.'); out.km = l.km; }
  if (l.sec !== undefined) { if (!isNum(l.sec, 0, 1e6)) fail('Time is out of range.'); out.sec = Math.round(l.sec); }
  if (l.note !== undefined) out.note = str(l.note, 300);
  return out;
}

export function cleanProfile(p) {
  if (p === null) return null;
  if (!p || typeof p !== 'object' || Array.isArray(p)) fail('Profile must be an object.');
  if (!DISTS.has(p.dist)) fail('Unknown race distance.');
  if (!DATE.test(p.date)) fail('Race date must be YYYY-MM-DD.');
  if (![3, 4, 5, 6].includes(p.runs)) fail('Runs per week must be 3–6.');
  if (p.start !== undefined && !DATE.test(p.start)) fail('Start date must be YYYY-MM-DD.');
  return {
    dist: p.dist, date: p.date, runs: p.runs,
    goalSec: isNum(p.goalSec, 0, 1e6) ? p.goalSec : 0,
    weeklyKm: isNum(p.weeklyKm, 0, 250) ? p.weeklyKm : 0,
    longDay: p.longDay === 'sat' ? 'sat' : 'sun',
    name: str(p.name, 30),
    start: p.start,
  };
}

export function createStore(db) {
  const q = {
    profile: db.prepare('SELECT data FROM profiles WHERE user_id = ?'),
    setProfile: db.prepare(`INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
    delProfile: db.prepare('DELETE FROM profiles WHERE user_id = ?'),
    logs: db.prepare('SELECT date, data FROM session_logs WHERE user_id = ?'),
    setLog: db.prepare(`INSERT INTO session_logs (user_id, date, data) VALUES (?, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET data = excluded.data`),
    delLog: db.prepare('DELETE FROM session_logs WHERE user_id = ? AND date = ?'),
    delLogs: db.prepare('DELETE FROM session_logs WHERE user_id = ?'),
    acts: db.prepare('SELECT id, date, km, sec, hr, name, src FROM activities WHERE user_id = ? ORDER BY date'),
    actsOn: db.prepare('SELECT id, km FROM activities WHERE user_id = ? AND date = ?'),
    hasAct: db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND id = ?'),
    addAct: db.prepare('INSERT INTO activities (user_id, id, date, km, sec, hr, name, src) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    delAct: db.prepare('DELETE FROM activities WHERE user_id = ? AND id = ?'),
    delActs: db.prepare('DELETE FROM activities WHERE user_id = ?'),
  };

  const getProfile = uid => { const r = q.profile.get(uid); return r ? JSON.parse(r.data) : null; };

  function setProfile(uid, p) {
    const clean = cleanProfile(p);
    if (clean) q.setProfile.run(uid, JSON.stringify(clean), Date.now()); else q.delProfile.run(uid);
    return clean;
  }

  function setLog(uid, date, log) {
    if (!DATE.test(date)) fail('Date must be YYYY-MM-DD.');
    const clean = cleanLog(log);
    if (Object.keys(clean).length) q.setLog.run(uid, date, JSON.stringify(clean)); else q.delLog.run(uid, date);
    return clean;
  }

  /** Insert activities, skipping known ids and near-duplicates (same day, distance within 3%). Returns those added. */
  function addActivities(uid, list) {
    if (!Array.isArray(list)) fail('Expected a list of activities.');
    if (list.length > 5000) fail('Too many activities in one request.');
    const clean = list.map(cleanActivity);
    return tx(db, () => {
      const added = [];
      for (const a of clean) {
        if (q.hasAct.get(uid, a.id)) continue;
        if (q.actsOn.all(uid, a.date).some(b => Math.abs(b.km - a.km) / a.km < 0.03)) continue;
        q.addAct.run(uid, a.id, a.date, a.km, a.sec, a.hr, a.name, a.src);
        added.push(a);
      }
      return added;
    });
  }

  const deleteActivity = (uid, id) => q.delAct.run(uid, id).changes > 0;

  function getState(uid) {
    const status = {};
    for (const r of q.logs.all(uid)) status[r.date] = JSON.parse(r.data);
    return { profile: getProfile(uid), status, acts: q.acts.all(uid) };
  }

  /** Replace everything (backup restore, or first upload of browser data). */
  function replaceAll(uid, { profile = null, status = {}, acts = [] }) {
    if (!status || typeof status !== 'object' || Array.isArray(status)) fail('Status must be an object.');
    const cleanP = cleanProfile(profile);
    const logs = Object.entries(status).map(([d, l]) => { if (!DATE.test(d)) fail('Bad log date.'); return [d, cleanLog(l)]; });
    tx(db, () => {
      q.delLogs.run(uid); q.delActs.run(uid);
      if (cleanP) q.setProfile.run(uid, JSON.stringify(cleanP), Date.now()); else q.delProfile.run(uid);
      for (const [d, l] of logs) if (Object.keys(l).length) q.setLog.run(uid, d, JSON.stringify(l));
    });
    addActivities(uid, acts);
    return getState(uid);
  }

  return { getState, setProfile, setLog, addActivities, deleteActivity, replaceAll };
}
