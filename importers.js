// Parsers for Strava / Garmin exports. Each returns [{id,date,km,sec,hr,name,src}] (running only).
window.RC_IMPORT = (() => {
  const { ymd, parseTime } = window.RC_PLAN;

  function csv(text) {
    const rows = []; let row = [], f = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = ''; if (row.some(v => v !== '')) rows.push(row); row = [];
      } else f += c;
    }
    row.push(f); if (row.some(v => v !== '')) rows.push(row);
    return rows;
  }

  const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isNaN(n) ? 0 : n; };
  const isRun = t => /run/i.test(t || '') && !/ski|wheelchair/i.test(t || '');
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  // Strava export dates are UTC, e.g. "Nov 3, 2024, 6:12:45 AM"
  function stravaDate(s) {
    const m = /([A-Za-z]{3})\w*\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?/i.exec(s || '');
    if (m) {
      let h = +m[4] % 12; if ((m[7] || '').toUpperCase() === 'PM') h += 12; if (!m[7]) h = +m[4];
      return new Date(Date.UTC(+m[3], MONTHS[m[1].toLowerCase()], +m[2], h, +m[5], +m[6]));
    }
    const d = new Date(s); return isNaN(d) ? null : d;
  }
  // Garmin dates are local, e.g. "2024-11-03 06:12:45"
  function localDate(s) {
    const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s || '');
    return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  }

  function fromCsv(text, unit) {
    const rows = csv(text);
    if (rows.length < 2) throw new Error('The CSV file is empty.');
    const h = rows[0].map(x => x.trim());
    const col = (...names) => { for (const n of names) { const i = h.findIndex(x => x.toLowerCase() === n.toLowerCase()); if (i >= 0) return i; } return -1; };
    const out = [];
    if (col('Activity ID') >= 0 && col('Activity Date') >= 0) {           // Strava bulk export activities.csv
      const iId = col('Activity ID'), iD = col('Activity Date'), iT = col('Activity Type'), iN = col('Activity Name');
      const iDist = col('Distance'), iMov = col('Moving Time'), iEl = col('Elapsed Time'), iHr = col('Average Heart Rate');
      for (const r of rows.slice(1)) {
        if (!isRun(r[iT])) continue;
        const d = stravaDate(r[iD]); if (!d) continue;
        let km = num(r[iDist]); if (km > 400) km /= 1000;                       // some exports store metres
        const sec = num(r[iMov]) || num(r[iEl]);
        if (km <= 0) continue;
        out.push({ id: 'strava-' + r[iId], date: ymd(d), km: +km.toFixed(2), sec: Math.round(sec), hr: Math.round(num(r[iHr])) || 0, name: (r[iN] || '').slice(0, 60), src: 'Strava' });
      }
      return out;
    }
    if (col('Activity Type') >= 0 && col('Date') >= 0 && col('Distance') >= 0) { // Garmin Connect Activities.csv
      const iT = col('Activity Type'), iD = col('Date'), iDist = col('Distance'), iTime = col('Time', 'Moving Time', 'Elapsed Time'), iN = col('Title'), iHr = col('Avg HR');
      for (const r of rows.slice(1)) {
        if (!isRun(r[iT])) continue;
        const d = localDate(r[iD]); if (!d) continue;
        let km = num(r[iDist]); if (unit === 'mi') km *= 1.609344;
        if (km <= 0) continue;
        const sec = parseTime(String(r[iTime] || '').split('.')[0]);
        out.push({ id: 'garmin-' + r[iD] + '-' + km.toFixed(2), date: ymd(d), km: +km.toFixed(2), sec, hr: Math.round(num(r[iHr])) || 0, name: (r[iN] || '').slice(0, 60), src: 'Garmin' });
      }
      return out;
    }
    throw new Error('Unrecognised CSV. Use Strava’s activities.csv or Garmin Connect’s Activities.csv.');
  }

  const hav = (a, b) => {
    const R = 6371, r = Math.PI / 180;
    const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  };

  function fromGpx(text, file) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const type = doc.querySelector('trk > type')?.textContent || '';
    if (type && !isRun(type) && !/^\d+$/.test(type)) return [];
    const pts = [...doc.getElementsByTagName('trkpt')];
    if (pts.length < 2) throw new Error(file + ': no track points.');
    let km = 0, prev = null, hrSum = 0, hrN = 0;
    for (const p of pts) {
      const c = [+p.getAttribute('lat'), +p.getAttribute('lon')];
      if (prev) km += hav(prev, c);
      prev = c;
      const hr = p.getElementsByTagNameNS('*', 'hr')[0];
      if (hr) { hrSum += +hr.textContent; hrN++; }
    }
    const t0 = new Date(pts[0].getElementsByTagName('time')[0]?.textContent);
    const t1 = new Date(pts[pts.length - 1].getElementsByTagName('time')[0]?.textContent);
    if (isNaN(t0)) throw new Error(file + ': track has no timestamps.');
    const name = doc.querySelector('trk > name')?.textContent || file;
    return [{ id: 'gpx-' + t0.getTime(), date: ymd(t0), km: +km.toFixed(2), sec: Math.round((t1 - t0) / 1000) || 0, hr: hrN ? Math.round(hrSum / hrN) : 0, name: name.slice(0, 60), src: 'GPX' }];
  }

  function fromTcx(text, file) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const out = [];
    for (const a of doc.getElementsByTagName('Activity')) {
      const sport = a.getAttribute('Sport') || '';
      if (sport && !isRun(sport)) continue;
      const id = a.getElementsByTagName('Id')[0]?.textContent;
      const t0 = new Date(id);
      if (isNaN(t0)) continue;
      let m = 0, s = 0, hrW = 0;
      for (const lap of a.getElementsByTagName('Lap')) {
        const kids = [...lap.children];
        const get = n => kids.find(k => k.localName === n);
        const lm = +(get('DistanceMeters')?.textContent || 0), ls = +(get('TotalTimeSeconds')?.textContent || 0);
        m += lm; s += ls;
        const avg = get('AverageHeartRateBpm');
        if (avg) hrW += (+avg.textContent.trim() || 0) * ls;
      }
      if (m <= 0) continue;
      out.push({ id: 'tcx-' + t0.getTime(), date: ymd(t0), km: +(m / 1000).toFixed(2), sec: Math.round(s), hr: s ? Math.round(hrW / s) : 0, name: file.slice(0, 60), src: 'TCX' });
    }
    return out;
  }

  async function parseFiles(files, unit) {
    const acts = [], errors = [];
    for (const f of files) {
      const name = f.name.toLowerCase();
      try {
        if (name.endsWith('.fit') || name.endsWith('.zip')) throw new Error(f.name + ': FIT/ZIP files aren’t supported. Export as GPX or TCX, or use the CSV activity list.');
        const text = await f.text();
        if (name.endsWith('.csv')) acts.push(...fromCsv(text, unit));
        else if (name.endsWith('.gpx')) acts.push(...fromGpx(text, f.name));
        else if (name.endsWith('.tcx')) acts.push(...fromTcx(text, f.name));
        else throw new Error(f.name + ': unsupported file type.');
      } catch (e) { errors.push(e.message); }
    }
    return { acts, errors };
  }

  return { parseFiles, fromCsv, fromGpx, fromTcx, csv };
})();
