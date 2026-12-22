// A Peloton workouts file (CSV), matched to the library's classes in the browser: the file never leaves the device.
// The same rules as RPZ Challenges' sync (rpz-worker src/rpz/match.ts): the same half hour, length and title first; else
// the same length and loose title within 12 hours and the same instructor. Some classes are identical in the file (Peloton's
// PZ programs: two by one instructor, same title, length and release time). They all count once there are at least as many
// rides as classes (each different time, so most likely one of each); with fewer, which one is unknown and none is guessed.
const normal = t => String(t ?? '').replace(/[‘’‛′]/g, "'").replace(/[“”‟″]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
const loose = t => String(t ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const keyOf = (sec, min, title) => Math.round(sec / 1800) * 1800 + '|' + min + '|' + normal(title);
const WINDOW = 12 * 3600;

const ZONES = { EDT: 'America/New_York', EST: 'America/New_York', CDT: 'America/Chicago', CST: 'America/Chicago', MDT: 'America/Denver', MST: 'America/Denver',
  PDT: 'America/Los_Angeles', PST: 'America/Los_Angeles', HST: 'Pacific/Honolulu', BST: 'Europe/London', GMT: 'UTC', UTC: 'UTC', CET: 'Europe/Paris', CEST: 'Europe/Paris' };
const formats = {};
function offset(sec, tz) {
  const f = formats[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(sec * 1000)).map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - sec;
}
/** "2025-10-22 16:30 (-05)" or "(CDT)" → epoch seconds, or null. An unknown zone reads as US Eastern. */
export function readTime(ts) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*(?:\(([^)]+)\))?/.exec(String(ts ?? '').trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000, tz = (m[6] || '').trim().toUpperCase();
  const num = /^([+-])?(\d{1,2}):?(\d{2})?$/.exec(tz);
  if (num) return wall - (num[1] === '-' ? -1 : 1) * (Number(num[2]) * 60 + Number(num[3] || 0)) * 60;
  const zone = ZONES[tz] || 'America/New_York';
  return wall - offset(wall - offset(wall, zone), zone);   // twice: settles a clock-change day
}

/** Quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch !== '"') field += ch; else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}

/**
 * classes: [{id, title, ins, aired, min}]. Returns {rides: [[id, first, last]], cycling: rows in the file with a class,
 * matched: of those, unknown: [text] not in the library, unsure: [text] identical classes with too few rides to tell}.
 */
export function matchCsv(text, classes) {
  const rows = parseCsv(text.replace(/^\uFEFF/, '')), head = (rows.shift() || []).map(s => s.trim().toLowerCase());
  const col = Object.fromEntries(['workout timestamp', 'instructor name', 'length (minutes)', 'fitness discipline', 'title', 'class timestamp'].map(n => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error('That isn’t a Peloton workouts file. Choose the one from Peloton’s Download Workouts button; its name ends in _workouts.csv.');
    return [n, i];
  }));
  const exact = new Map(), near = new Map(), put = (m, k, c) => { const a = m.get(k); a ? a.push(c) : m.set(k, [c]); };
  for (const c of classes) { put(exact, keyOf(c.aired, c.min, c.title), c); put(near, c.min + '|' + loose(c.title), c); }
  const out = { rides: [], cycling: 0, matched: 0, unknown: [], unsure: [] }, got = new Map(), alike = new Map();   // alike: identical classes → their rides
  const add = (id, at) => { const was = got.get(id); if (was) { was[1] = Math.min(was[1], at); was[2] = Math.max(was[2], at); } else got.set(id, [id, at, at]); };
  for (const r of rows) {
    if ((r[col['fitness discipline']] || '').trim().toLowerCase() !== 'cycling') continue;
    const title = (r[col.title] || '').trim(), aired = readTime(r[col['class timestamp']]), at = readTime(r[col['workout timestamp']]);
    if (!title || aired === null || at === null) continue;   // Just Ride: no class
    out.cycling++;
    const min = Number(r[col['length (minutes)']]), ins = loose(r[col['instructor name']]), label = `${title} · ${r[col['instructor name']] || 'no instructor'} · ${String(r[col['class timestamp']]).slice(0, 10)}`;
    let fit = exact.get(keyOf(aired, min, title)) || [];
    if (fit.length > 1) { const same = fit.filter(c => loose(c.ins) === ins); if (same.length) fit = same; }
    if (!fit.length) {
      fit = (near.get(min + '|' + loose(title)) || []).filter(c => Math.abs(c.aired - aired) <= WINDOW && loose(c.ins) === ins);
      const best = Math.min(...fit.map(c => Math.abs(c.aired - aired)));
      fit = fit.filter(c => Math.abs(c.aired - aired) === best);
    }
    if (!fit.length) { out.unknown.push(label); continue; }
    if (fit.length > 1) {
      if (!fit.every(c => loose(c.ins) === ins)) { out.unsure.push(label); continue; }
      const ids = fit.map(c => c.id).sort(), k = ids.join(), g = alike.get(k) || { ids, rides: new Map() };
      g.rides.set(at, label); alike.set(k, g);
      continue;
    }
    out.matched++;
    add(fit[0].id, at);
  }
  for (const { ids, rides } of alike.values()) {
    if (rides.size < ids.length) { out.unsure.push(...rides.values()); continue; }
    [...rides.keys()].sort((a, b) => a - b).forEach((at, i) => add(ids[i % ids.length], at));   // oldest first, so a later file deals them the same way
    out.matched += rides.size;
  }
  out.rides = [...got.values()];
  return out;
}
