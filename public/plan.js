// Training plan generator. Pure functions: profile in, plan out.
window.RC_PLAN = (() => {
  const { DIST } = window.RC_DATA;
  const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // ---- dates (always local, never UTC) ----
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };
  const today = () => ymd(new Date());
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

  // ---- pace helpers ----
  const fmtPace = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
  const fmtTime = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`; };
  const parseTime = str => {
    if (!str) return 0;
    const p = String(str).trim().split(':').map(Number);
    if (p.some(isNaN)) return 0;
    return p.reduce((a, v) => a * 60 + v, 0);
  };

  // Riegel equivalent-performance estimate: T2 = T1 * (D2/D1)^1.06
  function paces(profile) {
    const d = DIST[profile.dist];
    if (!profile.goalSec) return null;
    const T = km => profile.goalSec * Math.pow(km / d.km, 1.06);
    const p5 = T(5) / 5, p10 = T(10) / 10, pH = T(21.0975) / 21.0975, pM = T(42.195) / 42.195;
    return {
      race: profile.goalSec / d.km,
      easy: [pM + 40, pM + 80],
      long: [pM + 30, pM + 70],
      mp: pM, hmp: pH,
      tempo: [p10 + 3, pH - 2],
      interval: [p5 - 3, p5 + 4],
      reps: p5 - 10,
    };
  }

  function paceText(P, key) {
    if (!P) {
      return {
        easy: 'conversational, RPE 3–4', long: 'conversational, RPE 3–4', tempo: 'comfortably hard, RPE 6–7',
        interval: 'hard but controlled, RPE 8', race: 'goal race effort', mp: 'marathon effort, RPE 5–6', hmp: 'half-marathon effort, RPE 6–7', reps: 'fast and relaxed, RPE 8–9',
      }[key];
    }
    const v = P[key];
    return (Array.isArray(v) ? `${fmtPace(v[0])}–${fmtPace(v[1])}` : fmtPace(v)) + ' /km';
  }

  // ---- weekly structure ----
  // [dayIndex (Mon=0), slot] for a Sunday long run.
  const LAYOUT = {
    3: [[1, 'Q1'], [3, 'E'], [6, 'L']],
    4: [[1, 'Q1'], [2, 'E'], [4, 'E'], [6, 'L']],
    5: [[0, 'E'], [1, 'Q1'], [3, 'Q2'], [4, 'E'], [6, 'L']],
    6: [[0, 'E'], [1, 'Q1'], [2, 'E'], [3, 'Q2'], [4, 'E'], [6, 'L']],
  };
  const RUNS_FACTOR = { 3: 0.8, 4: 0.9, 5: 1, 6: 1.15 };
  const r05 = x => Math.max(0, Math.round(x * 2) / 2);

  function phaseOf(i, n, taper, total) {
    if (i === total - 1) return 'Race';
    if (i >= n) return 'Taper';
    const base = Math.ceil(n * 0.35), peak = Math.max(1, Math.round(n * 0.25));
    if (i < base) return 'Base';
    if (i >= n - peak) return 'Peak';
    return 'Build';
  }

  function quality(slot, phase, dist, k, P, beginner) {
    // k = index of this week inside its phase (for progression)
    const pt = key => paceText(P, key);
    const short = dist === '5k' || dist === '10k';
    if (phase === 'Base') {
      if (slot === 'Q2') return ['Easy + strides', `Easy run at ${pt('easy')}, then 6 × 20 s strides with full recovery.`];
      if (beginner) return ['Easy + strides', `Easy run at ${pt('easy')}, finish with ${4 + Math.min(k, 4)} × 20 s strides.`];
      return ['Fartlek', `10 min easy, then ${6 + Math.min(k, 4)} × 1 min brisk (${pt('tempo')}) / 1 min easy, 10 min cool-down.`];
    }
    if (phase === 'Build') {
      if (slot === 'Q1') {
        if (short) return ['Intervals', `Warm up 15 min. ${5 + Math.min(k, 3)} × 800 m at ${pt('interval')}, 400 m jog between. Cool down.`];
        const reps = [[4, '1.5 km'], [5, '1.5 km'], [4, '2 km'], [3, '3 km']][Math.min(k, 3)];
        return ['Cruise intervals', `Warm up 15 min. ${reps[0]} × ${reps[1]} at ${pt('tempo')}, 2 min jog between. Cool down.`];
      }
      if (short) return ['Tempo', `Warm up 10 min, ${15 + Math.min(k, 3) * 5} min continuous at ${pt('tempo')}, cool down.`];
      return ['Hills + strides', `Warm up 15 min. ${6 + Math.min(k, 4)} × 60–90 s uphill at hard effort, jog down. Cool down.`];
    }
    if (phase === 'Peak') {
      if (slot === 'Q1') {
        if (dist === '5k') return ['Race-pace reps', `Warm up 15 min. 5 × 1 km at ${pt('race')}, 2 min jog. Cool down.`];
        if (dist === '10k') return ['Race-pace reps', `Warm up 15 min. 3 × 2 km at ${pt('race')}, 2 min jog. Cool down.`];
        if (dist === 'half') return ['Half-pace blocks', `Warm up 15 min. 2 × ${4 + Math.min(k, 2)} km at ${pt('hmp')}, 3 min jog. Cool down.`];
        return ['Threshold', `Warm up 15 min. 3 × 3 km at ${pt('tempo')}, 2 min jog. Cool down.`];
      }
      return ['Tempo', `Warm up 10 min, ${25 + Math.min(k, 1) * 5} min at ${pt('tempo')}, cool down.`];
    }
    // Taper / Race week
    if (slot === 'Q1') return ['Sharpener', `Warm up 15 min. 4 × 1 km at ${pt('race')}, 2 min jog. Cool down. Should feel controlled.`];
    return ['Easy + strides', `Easy at ${pt('easy')}, 4 × 20 s strides.`];
  }

  function longDetail(phase, dist, km, k, P) {
    const pt = key => paceText(P, key);
    if (phase === 'Peak' && dist === 'full' && k % 2 === 0 && km >= 20) {
      const mp = Math.min(16, Math.round(km * 0.4));
      return ['Long run with MP finish', `${r05(km - mp)} km easy at ${pt('long')}, last ${mp} km at ${pt('mp')}. Practise race fuelling.`];
    }
    if (phase === 'Peak' && dist === 'half' && km >= 14) {
      return ['Long run, fast finish', `Easy at ${pt('long')}; last 4 km at ${pt('hmp')}.`];
    }
    const fuel = km >= 18 ? ' Take carbs every 30–45 min.' : '';
    return ['Long run', `Steady and easy at ${pt('long')}.${fuel}`];
  }

  function generate(profile) {
    const d = DIST[profile.dist];
    const runs = Math.min(6, Math.max(3, +profile.runs || 4));
    const race = parse(profile.date);
    const raceMon = monday(race);
    let startMon = monday(parse(profile.start || today()));
    let total = Math.round((raceMon - startMon) / (7 * 864e5)) + 1;
    let preWeeks = 0;
    if (total > d.maxWeeks) { preWeeks = total - d.maxWeeks; startMon = addDays(raceMon, -(d.maxWeeks - 1) * 7); total = d.maxWeeks; }
    if (total < 1) total = 1;

    const P = paces(profile);
    const taper = Math.min(d.taper, Math.max(0, total - 2));
    const n = total - taper;            // weeks before taper (incl. race week counted in taper when taper>0)
    const beginner = (+profile.weeklyKm || 0) < 15;

    const startKm = Math.max(+profile.weeklyKm || runs * 3, runs * 3);
    let peakKm = Math.max(d.peakKm * RUNS_FACTOR[runs], startKm * 1.05);
    peakKm = Math.min(peakKm, startKm * Math.pow(1.1, Math.max(1, n - 1)));   // keep growth near 10%/week
    // First long run: about 30% of current weekly volume, capped at 75% of this distance's
    // peak long run so the plan always has room to build.
    const startLong = Math.max(3, Math.min(startKm * 0.3, d.peakLong * 0.75));
    let peakLong = Math.min(d.peakLong, peakKm * (runs === 3 ? 0.5 : 0.42));
    if (profile.dist === 'full') peakLong = Math.max(peakLong, Math.min(24, d.peakLong));
    if (profile.dist === 'half') peakLong = Math.max(peakLong, Math.min(16, d.peakLong));
    // The peak long run is always longer than the first one (at least +25%, up to the distance cap).
    peakLong = Math.max(peakLong, Math.min(d.peakLong, startLong * 1.25));

    const taperF = { 0: [], 1: [0.55], 2: [0.75, 0.5], 3: [0.8, 0.65, 0.45] }[taper];
    const taperL = { 0: [], 1: [0], 2: [0.65, 0], 3: [0.75, 0.55, 0] }[taper];

    const longDay = profile.longDay === 'sat' ? 5 : 6;
    const layout = LAYOUT[runs].map(([day, slot]) => [longDay === 5 ? (day + 6) % 7 : day, slot]).sort((a, b) => a[0] - b[0]);

    const weeks = [];
    const phaseCount = {};
    for (let i = 0; i < total; i++) {
      const phase = taper === 0 && i === total - 1 ? 'Race' : phaseOf(i, n, taper, total);
      const k = phaseCount[phase] = (phaseCount[phase] ?? -1) + 1;
      const mon = addDays(startMon, i * 7);
      let vol, longKm;
      if (i < n && !(taper === 0 && i === total - 1)) {
        const t = n > 1 ? i / (n - 1) : 1;
        vol = startKm + (peakKm - startKm) * t;
        longKm = startLong + (peakLong - startLong) * t;
        if (i % 4 === 3 && i < n - 1) { vol *= 0.8; longKm *= 0.75; }
      } else {
        const j = taper ? i - n : 0;
        vol = peakKm * (taperF[j] ?? 0.5);
        longKm = peakLong * (taperL[j] ?? 0);
      }
      const sessions = [];
      const isRaceWeek = i === total - 1;
      const raceIdx = (race.getDay() + 6) % 7;
      const slots = layout.filter(([day, slot]) => !isRaceWeek || (slot !== 'L' && day < raceIdx - 1));
      const easyShare = slots.filter(s => s[1] !== 'L').reduce((a, s) => a + (s[1] === 'E' ? 1 : 1.15), 0);
      const restKm = isRaceWeek ? Math.max(vol - d.km, runs * 2.5) : vol - longKm;
      for (const [day, slot] of slots) {
        const date = ymd(addDays(mon, day));
        if (date < profile.start && i === 0) continue;
        if (slot === 'L') {
          const km = r05(longKm);
          const [title, detail] = longDetail(phase, profile.dist, km, k, P);
          sessions.push({ date, kind: 'L', title, detail, km });
          continue;
        }
        let km = restKm * (slot === 'E' ? 1 : 1.15) / easyShare;
        if (isRaceWeek) km = Math.min(km, slot === 'E' ? 5 : 7);
        km = r05(Math.max(km, 3));
        if (slot === 'E') {
          sessions.push({ date, kind: 'E', title: 'Easy run', detail: `Relaxed, conversational at ${paceText(P, 'easy')}.`, km });
        } else {
          const [title, detail] = quality(slot, phase, profile.dist, k, P, beginner);
          sessions.push({ date, kind: title.startsWith('Easy') ? 'E' : 'Q', title, detail, km });
        }
      }
      if (isRaceWeek) {
        const eve = ymd(addDays(race, -1));
        if (!sessions.some(s => s.date === eve) && sessions.length + 1 < runs) sessions.push({ date: eve, kind: 'E', title: 'Shakeout (optional)', detail: '15–20 min very easy + 3 strides, or rest.', km: 3 });
        sessions.push({ date: profile.date, kind: 'R', title: `Race day: ${d.label}`, detail: P ? `Goal ${fmtTime(profile.goalSec)} ≈ ${fmtPace(P.race)} /km. Start controlled.` : 'Start controlled, finish strong.', km: r05(d.km) });
        sessions.sort((a, b) => a.date < b.date ? -1 : 1);
      }
      weeks.push({ i, phase, start: ymd(mon), sessions, km: r05(sessions.reduce((a, s) => a + s.km, 0)), recovery: i % 4 === 3 && i < n - 1 });
    }
    return { weeks, preWeeks, total, startDate: ymd(startMon), paces: P, layout };
  }

  return { generate, paces, paceText, fmtPace, fmtTime, parseTime, ymd, parse, addDays, monday, today, daysBetween, DAY };
})();
