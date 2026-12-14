{
const { DIST, QUOTES, PHASE_FOCUS, NOTES } = window.RC_DATA;
const PL = window.RC_PLAN;
const { ymd, parse, addDays, today, daysBetween, fmtPace, fmtTime, DAY } = PL;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const app = $('#app');
const KEY = 'runnercoach.v1';

// ---------------- state & storage ----------------
// Two modes: "server" (signed in, data lives in the API, localStorage is a cache) and
// "local" (static hosting / no account: data lives only in this browser).
let state = { profile: null, status: {}, acts: [] };
let plan = null;
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const LOCAL_ONLY = 'runnercoach.localOnly';
const srv = { mode: 'boot', available: false, user: null, strava: { enabled: false, connected: false } };
const cacheKey = () => srv.user ? KEY + ':' + srv.user.email : KEY;
const loadCache = () => {
  const d = ls.get(cacheKey());
  state = d && typeof d === 'object' ? { profile: d.profile || null, status: d.status || {}, acts: d.acts || [] } : { profile: null, status: {}, acts: [] };
};

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
  });
  let data = null; try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data?.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}

// Persist locally, then push the specific change to the server when signed in.
function save(op) {
  ls.set(cacheKey(), state);
  if (srv.mode !== 'server' || !op) return;
  const call = {
    profile: () => api('PUT', '/profile', { profile: state.profile }),
    log: d => api('PUT', '/logs/' + d, state.status[d] || {}),
    addActs: list => api('POST', '/activities', { acts: list }),
    delAct: id => api('DELETE', '/activities/' + encodeURIComponent(id)),
    all: () => api('PUT', '/state', state),
  }[op[0]];
  call(op[1]).catch(e => {
    if (e.status === 401) { srv.user = null; srv.mode = 'auth'; route(); toast('Your session ended. Sign in again.'); }
    else toast('Not saved to your account: ' + e.message);
  });
}

async function boot() {
  try { srv.user = (await api('GET', '/me')).user; srv.available = true; } catch { srv.available = false; }
  if (!srv.available) { srv.mode = 'local'; loadCache(); }
  else if (srv.user) await enterServer();
  else if (ls.get(LOCAL_ONLY)) { srv.mode = 'local'; loadCache(); }
  else srv.mode = 'auth';
  document.querySelector('#nav a[href="#account"]').hidden = !srv.available;
  const flag = new URLSearchParams(location.search).get('strava');
  if (flag) {
    history.replaceState(null, '', location.pathname + location.hash);
    toast({ connected: 'Strava connected. Syncing your runs…', denied: 'Strava access was not granted.', scope: 'Allow “View data about your activities” to sync runs.' }[flag] || 'Could not connect Strava.');
    if (flag === 'connected') stravaSync();
  }
  rebuild(); route();
}

async function enterServer() {
  const d = await api('GET', '/state');
  srv.user = d.user; srv.strava = d.strava; srv.mode = 'server';
  ls.del(LOCAL_ONLY);
  const local = ls.get(KEY);
  // First sign-in on this browser: move data kept without an account into the account.
  if (!d.profile && !d.acts.length && local && (local.profile || local.acts?.length)) {
    state = { profile: local.profile || null, status: local.status || {}, acts: local.acts || [] };
    const up = await api('PUT', '/state', state);
    state = { profile: up.profile, status: up.status, acts: up.acts };
    ls.del(KEY);
    toast('Your browser data was saved to your account.');
  } else state = { profile: d.profile, status: d.status, acts: d.acts };
  ls.set(cacheKey(), state);
}

async function stravaSync(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }
  try {
    const r = await api('POST', '/strava/sync');
    srv.strava = r.strava;
    state.acts.push(...r.added); ls.set(cacheKey(), state);
    toast(r.added.length ? `${r.added.length} new run${r.added.length === 1 ? '' : 's'} from Strava.` : 'Strava is up to date.');
  } catch (e) { toast(e.message); if (e.status === 401) srv.strava.connected = false; }
  route();
}

function rebuild() { plan = state.profile ? PL.generate(state.profile) : null; }

// ---------------- derived data ----------------
const actsOn = date => state.acts.filter(a => a.date === date);
function sessionStatus(s) {
  const st = state.status[s.date] || {};
  const acts = actsOn(s.date);
  const actualKm = acts.length ? acts.reduce((x, a) => x + a.km, 0) : (st.km || 0);
  const actualSec = acts.reduce((x, a) => x + (a.sec || 0), 0);
  let code;
  if (st.s === 'skip') code = 'skip';
  else if (st.s === 'done' || acts.length) code = 'done';
  else if (s.date < today()) code = 'missed';
  else code = 'up';
  return { code, actualKm, actualSec, acts, note: st.note || '', auto: !st.s && acts.length > 0 };
}
function weekActualKm(w) {
  const end = ymd(addDays(parse(w.start), 6));
  let km = state.acts.filter(a => a.date >= w.start && a.date <= end).reduce((x, a) => x + a.km, 0);
  for (const s of w.sessions) { const st = state.status[s.date]; if (st?.s === 'done' && !actsOn(s.date).length) km += st.km || s.km; }
  return Math.round(km * 10) / 10;
}
function currentWeekIndex() {
  if (!plan) return -1;
  const t = today();
  return plan.weeks.findIndex(w => t >= w.start && t <= ymd(addDays(parse(w.start), 6)));
}
function overall() {
  const t = today(); let due = 0, done = 0, all = 0, missed = 0;
  for (const w of plan.weeks) for (const s of w.sessions) {
    all++;
    if (s.date <= t) { due++; const c = sessionStatus(s).code; if (c === 'done') done++; if (c === 'missed') missed++; }
  }
  return { due, done, all, missed, pct: due ? Math.round(done / due * 100) : 0 };
}
function runsLast7() {
  const dates = new Set(state.acts.map(a => a.date));
  for (const [d, st] of Object.entries(state.status)) if (st.s === 'done') dates.add(d);
  let last7 = 0; for (let i = 0; i < 7; i++) if (dates.has(ymd(addDays(new Date(), -i)))) last7++;
  return last7;
}
const fmtDate = (s, opt = { weekday: 'short', day: 'numeric', month: 'short' }) => parse(s).toLocaleDateString(undefined, opt);

// ---------------- motivation ----------------
function pickQuote() {
  const last = ls.get('runnercoach.lastQuote');
  let i = Math.floor(Math.random() * QUOTES.length);
  if (i === last) i = (i + 1) % QUOTES.length;
  ls.set('runnercoach.lastQuote', i);
  return QUOTES[i];
}
const QUOTE = pickQuote();

function personalLine() {
  const p = state.profile, d = DIST[p.dist];
  const left = daysBetween(today(), p.date);
  const wi = currentWeekIndex();
  if (left < 0) return `You raced the ${d.label}. Whatever the clock said, you trained for it. Set your next goal when you’re ready.`;
  if (left === 0) return `Race day. Everything you needed, you’ve already done. Go enjoy it.`;
  if (wi < 0) return `Your plan starts ${fmtDate(plan.startDate)}. Until then, keep ${p.runs} easy runs a week ticking over.`;
  const w = plan.weeks[wi];
  const done = w.sessions.filter(s => sessionStatus(s).code === 'done').length;
  const todo = w.sessions.length - done;
  const missed = w.sessions.filter(s => sessionStatus(s).code === 'missed').length;
  if (missed >= 2) return `A couple of sessions slipped this week. No catching up needed: just do today’s run and keep the chain going.`;
  if (todo === 0) return `Every session this week is done. Rest well, that’s where the fitness lands.`;
  if (w.recovery) return `Recovery week: lighter on purpose. Your body is turning the last three weeks into fitness.`;
  if (done === 0) return `New week, ${w.sessions.length} runs, ${w.km} km. First one sets the tone.`;
  return `${done} of ${w.sessions.length} runs done this week, ${todo} to go. ${left} days until the ${d.label}.`;
}

// ---------------- routing ----------------
const ROUTES = ['dashboard', 'plan', 'import', 'coach', 'goal', 'account'];
function route() {
  if (srv.mode === 'boot') return;
  if (srv.mode === 'auth') { viewAuth(); return; }
  let r = location.hash.slice(1);
  if (!ROUTES.includes(r)) r = 'dashboard';
  if (r === 'account' && !srv.available) r = 'dashboard';
  if (!state.profile && r !== 'import' && r !== 'account') r = 'goal';
  for (const a of document.querySelectorAll('#nav a')) {
    if (a.getAttribute('href') === '#' + r) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  ({ dashboard: viewDashboard, plan: viewPlan, import: viewImport, coach: viewCoach, goal: viewGoal, account: viewAccount })[r]();
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }

// ---------------- shared bits ----------------
function sessionRow(s, opts = {}) {
  const st = sessionStatus(s);
  const label = { done: 'Done', skip: 'Skipped', missed: 'Missed', up: s.date === today() ? 'Today' : 'Planned' }[st.code];
  const actual = st.code === 'done' && st.actualKm
    ? `<div class="actual st-done">✓ ${st.actualKm.toFixed(1)} km${st.actualSec ? ` in ${fmtTime(st.actualSec)} (${fmtPace(st.actualSec / st.actualKm)} /km)` : ''}${st.auto ? ` · from ${esc(st.acts[0].src)}` : ''}</div>` : '';
  const note = st.note ? `<div class="actual mute">“${esc(st.note)}”</div>` : '';
  const btns = st.code === 'done' || st.code === 'skip'
    ? `<button class="sm ghost" data-act="log" data-date="${s.date}">Edit</button>`
    : `<button class="sm primary" data-act="done" data-date="${s.date}">Done</button><button class="sm" data-act="log" data-date="${s.date}">Log…</button>`;
  return `<div class="sess${s.date === today() ? ' today' : ''}">
    <div class="day">${DAY[(parse(s.date).getDay() + 6) % 7]}<span>${fmtDate(s.date, { day: 'numeric', month: 'short' })}</span></div>
    <div class="what"><b>${esc(s.title)}</b> · ${s.km} km <span class="st st-${st.code}">· ${label}</span>
      <div class="det">${esc(s.detail)}</div>${actual}${note}</div>
    <div class="acts">${btns}</div></div>`;
}

app.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, date = b.dataset.date;
  if (act === 'done') { state.status[date] = { ...(state.status[date] || {}), s: 'done' }; save(['log', date]); route(); toast('Nice work. Logged.'); }
  if (act === 'log') openLog(date);
  if (act === 'del-act') { state.acts = state.acts.filter(a => a.id !== b.dataset.id); save(['delAct', b.dataset.id]); route(); }
  if (act === 'tab') { coachTab = b.dataset.tab; viewCoach(); }
});

function findSession(date) { for (const w of plan.weeks) for (const s of w.sessions) if (s.date === date) return s; }
function openLog(date) {
  const s = findSession(date); const st = state.status[date] || {}; const acts = actsOn(date);
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form class="in" method="dialog">
    <h3>${esc(s.title)} · ${fmtDate(date)}</h3>
    <p class="mute small">${esc(s.detail)}</p>
    <div class="field"><span class="seg" role="radiogroup" aria-label="Status">
      ${[['done', 'Done'], ['skip', 'Skipped'], ['', 'Not yet']].map(([v, l], i) => `<input type="radio" name="s" id="ls${i}" value="${v}" ${(st.s || (acts.length ? 'done' : '')) === v ? 'checked' : ''}><label for="ls${i}">${l}</label>`).join('')}
    </span></div>
    <div class="field"><label for="lkm">Actual distance (km)</label><input id="lkm" type="number" step="any" min="0" inputmode="decimal" value="${acts.length ? '' : (st.km ?? '')}" placeholder="${acts.length ? 'From import: ' + acts.reduce((x, a) => x + a.km, 0).toFixed(1) : s.km}" ${acts.length ? 'disabled' : ''}>
      ${acts.length ? '<div class="hint">Distance comes from your imported activity.</div>' : ''}</div>
    <div class="field"><label for="lnote">How did it feel?</label><textarea id="lnote" maxlength="300" placeholder="Legs heavy, felt strong on the last rep…">${esc(st.note || '')}</textarea></div>
    <div class="row"><button class="primary" value="ok">Save</button><button value="cancel" formnovalidate>Cancel</button></div></form>`;
  document.body.append(dlg);
  dlg.addEventListener('close', () => {
    if (dlg.returnValue === 'ok') {
      const f = dlg.querySelector('form');
      const sv = f.s.value; const km = parseFloat(dlg.querySelector('#lkm').value); const note = dlg.querySelector('#lnote').value.trim();
      const rec = {}; if (sv) rec.s = sv; if (!isNaN(km)) rec.km = km; if (note) rec.note = note;
      if (Object.keys(rec).length) state.status[date] = rec; else delete state.status[date];
      save(['log', date]); route();
    }
    dlg.remove();
  });
  dlg.showModal();
}

// ---------------- views ----------------
function viewDashboard() {
  const p = state.profile, d = DIST[p.dist];
  const left = daysBetween(today(), p.date);
  const wi = currentWeekIndex();
  const w = wi >= 0 ? plan.weeks[wi] : null;
  const todays = w?.sessions.find(s => s.date === today());
  const next = plan.weeks.flatMap(x => x.sessions).find(s => s.date > today());
  const o = overall();
  const wk = w ? weekActualKm(w) : 0;
  const hour = new Date().getHours();
  const hi = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + (p.name ? ', ' + esc(p.name) : '');

  const todayBox = todays
    ? `<b>Today: ${esc(todays.title)} · ${todays.km} km</b><div class="small">${esc(todays.detail)}</div>`
    : left > 0 ? `<b>Today: rest or cross-train</b><div class="small">${next ? `Next: ${esc(next.title)}, ${next.km} km on ${fmtDate(next.date)}.` : ''}</div>` : `<b>${left === 0 ? 'Race day!' : 'Race complete'}</b>`;

  const maxKm = Math.max(...plan.weeks.map(x => Math.max(x.km, weekActualKm(x))), 1);
  const bars = plan.weeks.map((x, i) => {
    const act = weekActualKm(x);
    return `<div class="${i === wi ? 'cur' : ''}" style="height:${Math.max(4, x.km / maxKm * 100)}%" title="Week ${i + 1}: ${act} of ${x.km} km"><i style="height:${Math.min(100, act / x.km * 100)}%"></i></div>`;
  }).join('');
  const phaseRuns = [];
  for (const x of plan.weeks) { const l = phaseRuns[phaseRuns.length - 1]; if (l && l.p === x.phase) l.n++; else phaseRuns.push({ p: x.phase, n: 1 }); }

  // Plan progress for the gauge: share of the plan's days already behind you.
  const span = Math.max(1, daysBetween(plan.startDate, p.date));
  const prog = Math.round(Math.min(1, Math.max(0, daysBetween(plan.startDate, today()) / span)) * 100);
  const run7 = runsLast7();
  const tile = (v, l, cls = '') => `<div class="stat ${cls}"><div class="v">${v}</div><div class="l">${l}</div></div>`;

  app.innerHTML = `
  <section class="hero"><div class="wrap">
    <div class="grid">
      <div class="panel">
        <p class="small hello">${hi}</p>
        <p class="quote">“${esc(QUOTE[0])}”</p>
        <p class="quote-by">— ${esc(QUOTE[1])}</p>
        <p class="lead" style="margin-top:18px">${esc(personalLine())}</p>
        ${w ? `<div class="row small" style="justify-content:space-between;margin-top:auto;padding-top:18px"><span>This week</span><span class="mute">${wk} / ${w.km} km</span></div><div class="prog"><i style="width:${Math.min(100, wk / w.km * 100)}%"></i></div>` : ''}
      </div>
      <div class="panel count">
        <div class="race">${esc(d.label)} · ${fmtDate(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}</div>
        <svg class="gauge" viewBox="0 0 200 118" role="img" aria-label="Plan ${prog}% complete">
          <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="var(--bar)" stroke-width="22" pathLength="100"/>
          <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="${prog >= 100 ? 'var(--good)' : 'var(--accent)'}" stroke-width="22" pathLength="100" stroke-dasharray="${prog} 100"/>
          <text class="ends" x="20" y="116" text-anchor="middle">Start</text><text class="ends" x="180" y="116" text-anchor="middle">Race</text>
          <text x="100" y="96" text-anchor="middle" fill="#fff" style="font:600 22px Outfit,sans-serif">${prog}%</text>
        </svg>
        <div class="num">${Math.max(0, left)}<small>${left === 1 ? 'day' : 'days'}</small></div>
        <div class="sub">to race day${p.goalSec ? ` · goal ${fmtTime(p.goalSec)}` : ''}</div>
        <div class="today">${todayBox}
          ${todays && sessionStatus(todays).code !== 'done' ? `<div class="row" style="margin-top:12px"><button class="primary" data-act="done" data-date="${todays.date}">Mark done</button><button data-act="log" data-date="${todays.date}">Log…</button></div>` : ''}
        </div>
      </div>
    </div>
    <div class="stats">
      ${tile(w ? `${wi + 1}<small>/${plan.total}</small>` : '–', 'Week of plan')}
      ${tile(w ? w.phase : '–', 'Phase')}
      ${tile(`${o.pct}<small>%</small>`, `Sessions done (${o.done}/${o.due} due)`, o.due && o.pct >= 80 ? 'good' : '')}
      ${tile(run7, 'Runs in last 7 days', run7 >= (p.runs || 3) ? 'good' : '')}
      ${o.missed ? tile(o.missed, `Missed session${o.missed === 1 ? '' : 's'}`, 'bad') : ''}
    </div>
  </div></section>

  ${w ? `<section class="sec"><div class="wrap">
    <h2>This week</h2>
    <p class="mute">${esc(PHASE_FOCUS[w.phase])}</p>
    <div class="week current">${w.sessions.map(s => sessionRow(s)).join('')}</div>
  </div></section>` : ''}

  <section class="sec"><div class="wrap">
    <h2>Volume: planned vs done</h2>
    <p class="mute small">Bar height is the planned weekly distance; the filled part is what you actually ran.</p>
    <div class="vol" style="--n:${plan.weeks.length}">${bars}</div>
    <div class="phases">${phaseRuns.map(r => `<span class="ph-${r.p}" style="flex:${r.n}">${r.p}</span>`).join('')}</div>
    <div class="vol-l"><span>${fmtDate(plan.startDate, { day: 'numeric', month: 'short' })}</span><span>Race ${fmtDate(p.date, { day: 'numeric', month: 'short' })}</span></div>
    ${!state.acts.length ? `<p style="margin-top:16px"><a href="#import">Import your Strava or Garmin runs</a> to fill this in automatically.</p>` : ''}
  </div></section>`;
}

function viewPlan() {
  const wi = currentWeekIndex();
  const p = state.profile;
  const pre = plan.preWeeks ? `<p class="focus">Your race is far enough away that the plan starts ${fmtDate(plan.startDate)}. Until then, run ${p.runs} easy runs a week near ${p.weeklyKm || p.runs * 4} km total and keep one longer run.</p>` : '';
  const short = plan.total < DIST[p.dist].minWeeks ? `<p class="focus">Only ${plan.total} weeks to race day. That’s short for a ${DIST[p.dist].label}; the plan builds gently and may top out below ideal. Consider a later race or a more modest goal.</p>` : '';
  app.innerHTML = `<section class="sec"><div class="wrap">
    <h1>Training plan</h1>
    <p class="mute">${plan.total} weeks · ${p.runs} runs a week · ${plan.weeks.reduce((a, w) => a + w.km, 0).toFixed(0)} km in total. Imported runs tick sessions off automatically by date.</p>
    ${pre}${short}
    ${plan.weeks.map((w, i) => {
      const act = weekActualKm(w);
      const done = w.sessions.filter(s => sessionStatus(s).code === 'done').length;
      return `<details class="week${i === wi ? ' current' : ''}" ${i === wi || (wi < 0 && i === 0) ? 'open' : ''}>
        <summary><span class="wk-n">W${i + 1}</span>
          <span><span class="chip ph-${w.phase}">${w.phase}</span>${w.recovery ? ' <span class="chip" style="background:#c7c7cc">Recovery</span>' : ''}
            <span class="wk-meta"> ${fmtDate(w.start, { day: 'numeric', month: 'short' })} · <b>${w.km} km</b> · ${w.sessions.length} runs</span></span>
          <span class="wk-r">${done}/${w.sessions.length} · ${act} km<div class="prog"><i style="width:${Math.min(100, act / w.km * 100)}%"></i></div></span>
        </summary>
        ${w.sessions.map(s => sessionRow(s)).join('')}
      </details>`;
    }).join('')}
  </div></section>`;
  app.querySelector('.week.current')?.scrollIntoView({ block: 'start' });
}

function viewImport() {
  const acts = [...state.acts].sort((a, b) => a.date < b.date ? 1 : -1);
  app.innerHTML = `<section class="sec"><div class="wrap">
    <h1>Import runs</h1>
    <p class="mute">Files are read in your browser. Only date, distance, time, average heart rate and title are kept.</p>
    ${stravaCard()}
    <div class="cols">
      <div>
        <label class="drop" id="drop" tabindex="0"><b>Drop files here</b>
          <span class="mute">or click to choose · Strava activities.csv, Garmin Activities.csv, .gpx, .tcx</span>
          <input id="file" type="file" multiple accept=".csv,.gpx,.tcx" class="hidden"></label>
        <div class="field" style="margin-top:12px"><label for="unit">Distance unit in Garmin CSV</label>
          <select id="unit"><option value="km">Kilometres</option><option value="mi">Miles</option></select>
          <div class="hint">Garmin exports use the unit set in your Garmin Connect profile. Strava, GPX and TCX are detected automatically.</div></div>
        <div id="imp-msg"></div>
      </div>
      <div class="card">
        <h3>How to export</h3>
        <p><b>Strava (all history):</b> strava.com → Settings → My Account → Download or delete your account → Request your archive. Unzip the email download and import <code>activities.csv</code>.</p>
        <p><b>Garmin Connect (activity list):</b> connect.garmin.com → Activities → All activities → filter Running → scroll to load the range you want → Export CSV.</p>
        <p><b>Single run:</b> open the activity on Strava (⋯ → Export GPX) or Garmin Connect (⚙ → Export to GPX / TCX).</p>
        <p class="small mute">Garmin’s activity API needs an approved business developer account, so use the export, or connect Garmin to Strava and sync from there.</p>
      </div>
    </div>
  </div></section>
  <section class="sec"><div class="wrap">
    <h2>Add a run manually</h2>
    <form id="manual" class="row" style="align-items:flex-end">
      <div style="flex:1 1 150px"><label for="md">Date</label><input id="md" type="date" required value="${today()}" max="${today()}"></div>
      <div style="flex:1 1 110px"><label for="mk">Distance (km)</label><input id="mk" type="number" step="any" min="0.1" required inputmode="decimal"></div>
      <div style="flex:1 1 120px"><label for="mt">Time (h:mm:ss)</label><input id="mt" placeholder="45:30" inputmode="numeric"></div>
      <button class="primary">Add run</button>
    </form>
  </div></section>
  <section class="sec"><div class="wrap">
    <h2>Your runs <span class="mute" style="font-size:20px">(${acts.length})</span></h2>
    ${acts.length ? `<table class="stack"><thead><tr><th>Date</th><th>Run</th><th>Distance</th><th>Time</th><th>Pace</th><th>HR</th><th></th></tr></thead><tbody>
      ${acts.slice(0, 200).map(a => `<tr><td>${fmtDate(a.date, { day: 'numeric', month: 'short', year: '2-digit' })}</td><td>${esc(a.name || 'Run')} <span class="mute small">${esc(a.src)}</span></td>
      <td class="n">${a.km.toFixed(2)} km</td><td class="n">${a.sec ? fmtTime(a.sec) : ''}</td><td class="n">${a.sec ? fmtPace(a.sec / a.km) + ' /km' : ''}</td><td class="n">${a.hr || ''}</td>
      <td><button class="sm ghost" data-act="del-act" data-id="${esc(a.id)}" aria-label="Delete run">Remove</button></td></tr>`).join('')}
    </tbody></table>${acts.length > 200 ? '<p class="mute small">Showing the latest 200.</p>' : ''}` : '<p class="mute">No runs yet.</p>'}
    <h3 style="margin-top:28px">Backup</h3>
    <p class="mute small">${srv.mode === 'server' ? 'Your data is saved to your account.' : 'Your data is saved in this browser only.'} Copy a backup to move it to another device.</p>
    <div class="row"><button id="bk-copy">Copy backup</button><button id="bk-dl">Download backup</button><label class="btn" for="bk-in" style="margin:0">Restore from file</label><input id="bk-in" type="file" accept=".json" class="hidden"></div>
  </div></section>`;

  const drop = $('#drop'), input = $('#file');
  const handle = async files => {
    const { acts: got, errors } = await window.RC_IMPORT.parseFiles([...files], $('#unit').value);
    const known = new Set(state.acts.map(a => a.id));
    // also skip near-duplicates (same day, distance within 3%) from a different source
    const fresh = got.filter(a => !known.has(a.id) && !state.acts.some(b => b.date === a.date && Math.abs(b.km - a.km) / a.km < 0.03));
    // keep only runs from 26 weeks before plan start onwards, to stay small
    const from = ymd(addDays(parse(plan?.startDate || today()), -182));
    const kept = fresh.filter(a => a.date >= from);
    state.acts.push(...kept);
    save(['addActs', kept]);
    viewImport();
    $('#imp-msg').innerHTML = `<p class="focus">${kept.length} new run${kept.length === 1 ? '' : 's'} imported${got.length - kept.length ? `, ${got.length - kept.length} skipped (duplicates or older than 6 months before the plan)` : ''}.${errors.length ? '<br>' + errors.map(esc).join('<br>') : ''}</p>`;
  };
  input.addEventListener('change', () => handle(input.files));
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); handle(e.dataTransfer.files); });

  $('#manual').addEventListener('submit', e => {
    e.preventDefault();
    const date = $('#md').value, km = parseFloat($('#mk').value), sec = PL.parseTime($('#mt').value);
    if (!date || !(km > 0)) return;
    const run = { id: 'manual-' + Date.now(), date, km, sec, hr: 0, name: 'Manual entry', src: 'Manual' };
    state.acts.push(run);
    save(['addActs', [run]]); viewImport(); toast('Run added.');
  });

  const backup = () => JSON.stringify({ app: 'runnercoach', v: 1, ...state });
  $('#bk-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(backup()); toast('Backup copied. Paste it into a .json file to keep it.'); }
    catch { toast('Copy was blocked by the browser.'); }
  });
  $('#bk-dl').addEventListener('click', () => {
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([backup()], { type: 'application/json' }));
      a.download = `runnercoach-backup-${today()}.json`; a.click();
    } catch { toast('Download blocked here. Use Copy backup.'); }
  });
  $('#bk-in').addEventListener('change', async e => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (d.app !== 'runnercoach') throw 0;
      state = { profile: d.profile || null, status: d.status || {}, acts: d.acts || [] };
      save(['all']); rebuild(); toast('Backup restored.'); location.hash = '#dashboard'; route();
    } catch { toast('That file is not a Runner Coach backup.'); }
  });
}

let coachTab = 'prepare';
function viewCoach() {
  const p = state.profile, wi = currentWeekIndex();
  const phase = wi >= 0 ? plan.weeks[wi].phase : (daysBetween(today(), p.date) < 0 ? null : 'Base');
  const P = plan.paces;
  const paceCards = [['Easy / recovery', 'easy'], ['Long run', 'long'], ['Tempo / threshold', 'tempo'], ['Intervals', 'interval'], ['Race pace', 'race']];
  const sec = NOTES[coachTab];
  const notes = [...sec.all, ...(sec[p.dist] || [])];
  app.innerHTML = `<section class="sec"><div class="wrap">
    <h1>Coaching notes</h1>
    ${phase ? `<div class="focus"><b>This week: ${phase} phase.</b> ${esc(PHASE_FOCUS[phase])}</div>` : ''}
    <h2>Your training paces</h2>
    ${P ? '' : '<p class="mute">Add a goal time on the Goal page to get exact paces. Until then, train by effort (RPE 1–10):</p>'}
    <div class="paces">${paceCards.map(([l, k]) => `<div class="card pace"><div class="v">${P ? esc(PL.paceText(P, k).replace(' /km', '')) : esc(PL.paceText(null, k).split(',')[0])}</div><div class="l">${l}${P ? ' · min/km' : ' · ' + esc(PL.paceText(null, k).split(', ')[1] || '')}</div></div>`).join('')}</div>
    <p class="small mute" style="margin-top:8px">${P ? 'Estimated from your goal time with the Riegel formula; treat them as a guide and adjust for heat, hills and how you feel.' : ''}</p>
  </div></section>
  <section class="sec"><div class="wrap">
    <div class="tabs scroll" role="tablist">${Object.entries(NOTES).map(([k, v]) => `<button role="tab" aria-selected="${k === coachTab}" data-act="tab" data-tab="${k}">${v.title}</button>`).join('')}</div>
    <div class="notes">${notes.map(([h, items]) => `<div class="card note"><h3>${esc(h)}</h3><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>`).join('')}</div>
    <p class="small mute" style="margin-top:16px">General guidance, not medical advice. If you have a health condition, are pregnant or are returning from injury, check with a doctor or physio first.</p>
  </div></section>`;
}

function viewGoal() {
  const p = state.profile || { dist: '10k', runs: 4, longDay: 'sun' };
  const minDate = ymd(addDays(new Date(), 14));
  app.innerHTML = `<section class="hero"><div class="wrap">
    <h1>${state.profile ? 'Your goal' : 'Plan your race'}</h1>
    <p class="lead">Pick your race and how often you can run. Runner Coach builds a week-by-week plan, tracks every session and keeps you on course.</p>
  </div></section>
  <section class="sec"><div class="wrap">
  <form id="goal">
    <div class="field"><label>Race distance</label><div class="seg">
      ${Object.entries(DIST).map(([k, d]) => `<input type="radio" name="dist" id="d-${k}" value="${k}" ${p.dist === k ? 'checked' : ''}><label for="d-${k}">${d.label}</label>`).join('')}
    </div></div>
    <div class="field"><label>Runs per week</label><div class="seg">
      ${[3, 4, 5, 6].map(n => `<input type="radio" name="runs" id="r-${n}" value="${n}" ${+p.runs === n ? 'checked' : ''}><label for="r-${n}">${n}</label>`).join('')}
    </div><div class="hint">Be honest: a plan you can keep beats an ambitious one you can’t.</div></div>
    <div class="form">
      <div class="field"><label for="g-date">Race date</label><input id="g-date" name="date" type="date" required min="${state.profile ? '' : minDate}" value="${esc(p.date || '')}"></div>
      <div class="field"><label for="g-time">Goal time <span class="mute">(optional)</span></label><input id="g-time" name="goal" placeholder="e.g. 55:00 or 1:59:00" value="${p.goalSec ? fmtTime(p.goalSec) : ''}">
        <div class="hint">Used to set training paces. Leave empty to train by effort.</div></div>
      <div class="field"><label for="g-wk">Current weekly distance (km)</label><input id="g-wk" name="weeklyKm" type="number" min="0" max="250" step="any" inputmode="numeric" value="${p.weeklyKm ?? ''}" placeholder="Average of the last 4 weeks">
        <div class="hint" id="g-wk-hint">${state.acts.length ? '' : 'Tip: import your runs first and this is filled in for you.'}</div></div>
      <div class="field"><label for="g-day">Long run day</label><select id="g-day" name="longDay"><option value="sun" ${p.longDay !== 'sat' ? 'selected' : ''}>Sunday</option><option value="sat" ${p.longDay === 'sat' ? 'selected' : ''}>Saturday</option></select></div>
      <div class="field"><label for="g-name">Your first name <span class="mute">(optional)</span></label><input id="g-name" name="name" maxlength="30" value="${esc(p.name || '')}"></div>
    </div>
    ${state.profile ? `<div class="field"><label><input type="checkbox" name="restart" style="width:auto;min-height:0"> Restart the plan from this week</label><div class="hint">Leave unticked to keep past weeks and your logged sessions in place.</div></div>` : ''}
    <div id="preview" class="focus"></div>
    <div class="row"><button class="primary">${state.profile ? 'Update plan' : 'Build my plan'}</button>${state.profile ? '<a class="btn" href="#dashboard">Cancel</a>' : ''}</div>
  </form></div></section>`;

  const f = $('#goal');
  // Prefill current fitness from imported runs (last 4 weeks)
  if (state.acts.length && !state.profile) {
    const from = ymd(addDays(new Date(), -28));
    const recent = state.acts.filter(a => a.date >= from);
    if (recent.length) {
      f.weeklyKm.value = Math.round(recent.reduce((x, a) => x + a.km, 0) / 4);
      $('#g-wk-hint').textContent = `Filled in from ${recent.length} imported runs in the last 4 weeks.`;
    }
  }
  const read = () => {
    const fd = new FormData(f);
    return {
      dist: fd.get('dist'), runs: +fd.get('runs'), date: fd.get('date'), goalSec: PL.parseTime(fd.get('goal')),
      weeklyKm: fd.get('weeklyKm') === '' ? 0 : +fd.get('weeklyKm'),
      longDay: fd.get('longDay'), name: String(fd.get('name') || '').trim(),
      start: state.profile && !fd.get('restart') ? state.profile.start : today(),
    };
  };
  const preview = () => {
    const q = read(); const el = $('#preview');
    if (!q.date || !q.dist || !q.runs) { el.textContent = 'Choose a distance, runs per week and race date to preview your plan.'; return; }
    if (q.date <= today()) { el.textContent = 'The race date must be in the future.'; return; }
    const pl = PL.generate(q), d = DIST[q.dist];
    const peak = Math.max(...pl.weeks.map(w => w.km));
    const longest = Math.max(...pl.weeks.flatMap(w => w.sessions.filter(s => s.kind === 'L').map(s => s.km)), 0);
    let warn = '';
    if (pl.total < d.minWeeks) warn = ` ⚠ ${pl.total} weeks is short for a ${d.label} (at least ${d.minWeeks} recommended, ${d.idealWeeks} ideal).`;
    if (q.goalSec) { const pace = q.goalSec / d.km; if (pace < 150 || pace > 600) warn += ' ⚠ That goal time looks unusual: check the format (h:mm:ss).'; }
    el.innerHTML = `<b>${pl.total} weeks</b>${pl.preWeeks ? ` (starting ${fmtDate(pl.startDate)})` : ''} · peak <b>${peak} km/week</b> · longest run <b>${longest} km</b>${q.goalSec ? ` · race pace <b>${fmtPace(q.goalSec / d.km)} /km</b>` : ''}.${esc(warn)}`;
  };
  f.addEventListener('input', preview); preview();
  f.addEventListener('submit', e => {
    e.preventDefault();
    const q = read();
    if (!q.date || q.date <= today()) { toast('Pick a race date in the future.'); return; }
    const fresh = !state.profile;
    state.profile = q; save(['profile']); rebuild();
    toast(fresh ? 'Your plan is ready. Let’s go!' : 'Plan updated.');
    location.hash = '#dashboard'; route();
  });
}

// ---------------- accounts & Strava ----------------
function stravaCard() {
  if (srv.mode !== 'server' || !srv.strava.enabled) return '';
  const st = srv.strava;
  return `<div class="card" style="margin:16px 0"><h3>Strava sync</h3>
    ${st.connected
      ? `<p>Connected${st.athlete ? ' as <b>' + esc(st.athlete) + '</b>' : ''}.${st.lastSync ? ' Last sync ' + esc(new Date(st.lastSync).toLocaleString()) + '.' : ''}</p>
         <div class="row"><button class="primary" id="st-sync">Sync runs now</button><a class="btn" href="#account">Manage</a></div>`
      : `<p class="mute">Connect once and pull your runs straight from Strava, no export needed.</p>
         <a class="btn primary" href="/api/strava/connect">Connect Strava</a>`}</div>`;
}
app.addEventListener('click', e => { if (e.target.id === 'st-sync') stravaSync(e.target); });

function viewAuth() {
  let mode = 'login';
  const render = () => {
    app.innerHTML = `<section class="hero"><div class="wrap">
      <h1>${mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <p class="lead">Your plan, logged sessions and runs, saved to your account and on every device.</p>
    </div></section>
    <section class="sec"><div class="wrap"><div style="max-width:440px">
      <form id="auth">
        <div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="a-pw">Password</label><input id="a-pw" name="password" type="password" minlength="8" required
          autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">${mode === 'register' ? '<div class="hint">At least 8 characters.</div>' : ''}</div>
        <div id="a-err" class="hint" role="alert" style="color:var(--bad)"></div>
        <div class="row"><button class="primary">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
          <button type="button" class="ghost" id="a-switch">${mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}</button></div>
      </form>
      <p class="mute small" style="margin-top:24px"><a href="#" id="a-local">Continue without an account</a>: data stays in this browser only.</p>
    </div></div></section>`;
    $('#a-switch').addEventListener('click', () => { mode = mode === 'login' ? 'register' : 'login'; render(); });
    $('#a-local').addEventListener('click', e => { e.preventDefault(); ls.set(LOCAL_ONLY, 1); srv.mode = 'local'; loadCache(); rebuild(); route(); });
    $('#auth').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('button.primary');
      btn.disabled = true; $('#a-err').textContent = '';
      try {
        await api('POST', mode === 'login' ? '/auth/login' : '/auth/register', { email: f.email.value, password: f.password.value });
        await enterServer(); rebuild(); location.hash = state.profile ? '#dashboard' : '#goal'; route();
      } catch (err) { $('#a-err').textContent = err.message; btn.disabled = false; }
    });
  };
  render();
}

function viewAccount() {
  if (srv.mode !== 'server') {
    app.innerHTML = `<section class="sec"><div class="wrap"><div style="max-width:560px"><h1>Account</h1>
      <p>You are using Runner Coach without an account, so your data lives in this browser only.</p>
      <p class="mute">Create an account to keep it safe, use it on other devices and sync runs from Strava. Your current data moves into the new account.</p>
      <button class="primary" id="ac-signin">Sign in or create an account</button></div></div></section>`;
    $('#ac-signin').addEventListener('click', () => { ls.del(LOCAL_ONLY); srv.mode = 'auth'; route(); });
    return;
  }
  const st = srv.strava;
  app.innerHTML = `<section class="sec"><div class="wrap"><div style="max-width:560px">
    <h1>Account</h1>
    <p>Signed in as <b>${esc(srv.user.email)}</b></p>
    <div class="row"><button id="ac-out">Sign out</button></div>
    ${st.enabled ? `<h2 style="margin-top:32px">Strava</h2>
      ${st.connected ? `<p>Connected${st.athlete ? ' as <b>' + esc(st.athlete) + '</b>' : ''}.</p>
        <div class="row"><button class="primary" id="st-sync">Sync runs now</button><button id="ac-strava-off">Disconnect</button></div>`
      : '<a class="btn primary" href="/api/strava/connect">Connect Strava</a>'}` : ''}
    <h2 style="margin-top:32px">Delete account</h2>
    <p class="mute small">Removes your account, plan, logs and runs from the server. This cannot be undone. Download a backup from Import first if you want to keep a copy.</p>
    <button id="ac-del">Delete my account</button>
  </div></div></section>`;
  $('#ac-out').addEventListener('click', async () => {
    try { await api('POST', '/auth/logout'); } catch {}
    ls.del(cacheKey()); srv.user = null; srv.mode = 'auth'; state = { profile: null, status: {}, acts: [] }; rebuild(); route();
  });
  $('#ac-strava-off')?.addEventListener('click', async () => {
    try { srv.strava = (await api('POST', '/strava/disconnect')).strava; toast('Strava disconnected.'); } catch (e) { toast(e.message); }
    viewAccount();
  });
  $('#ac-del').addEventListener('click', async () => {
    if (!confirm('Delete your account and all its data? This cannot be undone.')) return;
    try {
      await api('DELETE', '/me');
      ls.del(cacheKey()); srv.user = null; srv.mode = 'auth'; state = { profile: null, status: {}, acts: [] }; rebuild(); route();
      toast('Account deleted.');
    } catch (e) { toast(e.message); }
  });
}

const clock = $('#clock');
const tick = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
tick(); setInterval(tick, 15000);

boot();
}
