// Zone review's checks (FEATURES 21k; rpz-worker docs/library/PZIFY.md section 10): TSS, how hard the class is beside Power Zone
// classes, whether each zone change follows the instructor's cue, and the time limits. Pure: no page, no network.
// The same definitions as rpz-worker's tools/pzify/follow-cues (compared on every class): change both together.
// segs: [{a, b, z}], targets: [[start, end, resLo, resHi, cadLo, cadHi]], main: [from, to]; seconds of the video, a segment's and
// main's end exclusive, a target's inclusive. main = between the warm-up and the cool-down.

// ---------- TSS: rpz-worker tools/console/planner-extract.js: a power per zone, 30 s rolling, 4th-power mean ----------
const FTP = [0, .43, .66, .84, .94, 1.17, 1.40, 1.50, 1.60];
const power = z => { const a = Math.floor(z); return FTP[a] + (FTP[a + 1] - FTP[a]) * (z - a); };
/** {tss, perMin} over [from, to); null when shorter than a minute. */
export function tss(segs, from, to) {
  const t = [];
  for (const s of segs) for (let i = Math.max(s.a, from); i < Math.min(s.b, to); i++) t.push(power(s.z));
  if (t.length < 60) return null;
  let roll = 0, sum = 0, n = 0;
  for (let i = 0; i < t.length; i++) { roll += t[i]; if (i >= 30) roll -= t[i - 30]; if (i >= 29) { sum += (roll / 30) ** 4; n++; } }
  const perMin = 100 / 60 * Math.sqrt(sum / n);
  return { tss: perMin * t.length / 60, perMin };
}
/** The middle Power Zone class of each type, TSS per minute between warm-up and cool-down (1,390 classes, Dec 24). */
export const RIDES = [['Power Zone Endurance', 1.03], ['Pro Cyclist', 1.20], ['Real Routes', 1.24], ['Power Zone', 1.32], ['Power Zone Max', 1.67]];
/** Where Jim wants each type (Dec 24): [name, lowest, highest, in words]. */
const AIMS = [[/Low Impact/, 0, 1.03, 'no harder than Endurance'], [/Sweat Steady|Progressi/, 1.03, 1.67, 'above Endurance, below Max'],
  [/HIIT.*Hil/i, 1.03, 1.67, 'between Endurance and Max'], [/Tabata|HIIT/, 1.49, 1.92, 'in the Max range'], [/./, 1.03, 1.67, 'between Endurance and Max']];
/** To one decimal, as shown (the estimate itself is good to about 3%): {same: [types at that number], below, above: a type and its number, or undefined, aim, fits}. */
export function compare(perMin, title) {
  const [, lo, hi, aim] = AIMS.find(a => a[0].test(title)), one = x => Math.round(x * 10) / 10, r = one(perMin);
  return { same: RIDES.filter(x => one(x[1]) === r).map(x => x[0]), below: RIDES.filter(x => one(x[1]) < r).pop(), above: RIDES.find(x => one(x[1]) > r), aim, fits: r < one(lo) ? 'below' : r > one(hi) ? 'above' : 'ok' };
}

// ---------- cues ----------
const LADDER = [3, 3.5, 4, 5, 6, 7], EASY = /Climb|Rolling Hills|Progressi|Sweat Steady/;
const rung = z => { let i = LADDER.length - 1; while (i && LADDER[i] > z) i--; return i + (i < LADDER.length - 1 ? (z - LADDER[i]) / (LADDER[i + 1] - LADDER[i]) : 0); };
const climbLike = title => EASY.test(title) && !/Low Impact/.test(title);
/** One [resLo, resHi, cadLo, cadHi] a second from `from`, gaps filled from before, else after; null when there are none. */
function bySecond(targets, from, to) {
  const n = to - from, A = Array(n).fill(null);
  for (const [s, e, ...v] of [...targets].sort((x, y) => x[0] - y[0])) for (let i = Math.max(0, s - from); i < Math.min(n, e + 1 - from); i++) A[i] = v;
  for (let i = 1; i < n; i++) A[i] ??= A[i - 1];
  for (let i = n - 2; i >= 0; i--) A[i] ??= A[i + 1];
  return n && A[0] ? A : null;
}
/** The targets with cues that come in pairs as one: only resistance changes and only cadence, 5% or more of RxC each, within 12 s. The closest two first. The
 *  change is at the second cue, or at the first when both go down. pairCues() in rpz-worker's scripts/lib/follow-cues.mjs: change both together. */
export function pairTargets(targets, from, to) {
  const A = bySecond(targets, from, to), x = a => (a[0] + a[1]) / 2 * (a[2] + a[3]) / 2, ch = [], near = [], used = new Set();
  if (!A) return targets;
  for (let i = 1; i < A.length; i++) {
    const p = A[i - 1], q = A[i], r = p[0] !== q[0] || p[1] !== q[1], c = p[2] !== q[2] || p[3] !== q[3];
    if (r || c) ch.push({ t: i, what: r && c ? 'both' : r ? 'r' : 'c', d: Math.log(x(q) / x(p)) });
  }
  const cued = v => v.what !== 'both' && Math.abs(v.d) >= Math.log(1.05) - 1e-9, gap = i => ch[i + 1].t - ch[i].t;
  for (let i = 0; i + 1 < ch.length; i++) if (cued(ch[i]) && cued(ch[i + 1]) && ch[i].what !== ch[i + 1].what && gap(i) <= 12) near.push(i);
  const pairs = [];
  for (const i of near.sort((p, q) => gap(p) - gap(q) || p - q)) if (!used.has(i) && !used.has(i + 1)) { used.add(i).add(i + 1); pairs.push([ch[i].t, ch[i + 1].t, ch[i].d < 0 && ch[i + 1].d < 0]); }
  if (!pairs.length) return targets;
  for (const [a, b, down] of pairs.sort((p, q) => p[0] - q[0])) A.fill(down ? A[b] : A[a - 1], a, b);
  const out = [];
  for (let a = 0, i = 1; i <= A.length; i++) if (i === A.length || A[i].some((v, k) => v !== A[a][k])) { out.push([from + a, from + i - 1, ...A[a]]); a = i; }
  return out;
}
/** Middle resistance x middle cadence, level by level: [[from, to, RxC]]. A ramp under 7 s joins the next level; under 5% apart is one level. */
export function levels(targets, from, to) {
  const n = to - from, v = Array(n).fill(null), key = Array(n).fill('');
  for (const [s, e, r0, r1, c0, c1] of [...targets].sort((x, y) => x[0] - y[0])) for (let i = Math.max(0, s - from); i < Math.min(n, e + 1 - from); i++) { v[i] = (r0 + r1) / 2 * (c0 + c1) / 2; key[i] = [r0, r1, c0, c1].join(); }
  for (let i = 1; i < n; i++) if (v[i] === null) { v[i] = v[i - 1]; key[i] = key[i - 1]; }
  for (let i = n - 2; i >= 0; i--) if (v[i] === null) { v[i] = v[i + 1]; key[i] = key[i + 1]; }
  if (!n || v[0] === null) return [];
  const long = [];
  for (let a = 0, i = 1, carry = null; i <= n; i++) if (i === n || key[i] !== key[i - 1]) { const s = carry ?? a; carry = null; if (i - s < 7 && i < n) carry = s; else long.push([s, i, v[a]]); a = i; }
  const out = [long[0]];
  for (const s of long.slice(1)) {
    const p = out[out.length - 1];
    if (Math.abs(Math.log(s[2] / p[2])) < .05) { p[2] = (p[2] * (p[1] - p[0]) + s[2] * (s[1] - s[0])) / (s[1] - p[0]); p[1] = s[1]; } else out.push(s);
  }
  return out.map(([a, b, x]) => [a + from, b + from, x]);
}
const each = (segs, from, to) => { const z = Array(to - from).fill(0); for (const s of segs) z.fill(s.z, Math.max(0, s.a - from), Math.max(0, s.b - from)); return z; };
function most(z, a, b) { const n = new Map(); for (let i = a; i < b; i++) n.set(z[i], (n.get(z[i]) || 0) + 1); return [...n].reduce((x, y) => (y[1] > x[1] ? y : x))[0]; }
/** Zone 3 stretches (zone by second, from t0) that count as a recovery: as long as the zone 4+ time before them. Climb-like classes only. */
function easySeconds(z, title) {
  const out = new Set();
  if (climbLike(title)) for (let i = 0, t = 0; i < z.length;) {
    let e = i + 1; while (e < z.length && z[e] === z[i]) e++;
    if (z[i] < 3) t = 0; else if (z[i] >= 4) t += e - i; else if (z[i] === 3 && t && e - i >= t) { for (let k = i; k < e; k++) out.add(k); t = 0; }
    i = e;
  }
  return out;
}
/**
 * The instructor's cues between warm-up and cool-down: [{t, pct, from, to, kind}], t = when, pct = the change in RxC, from and to = the zones.
 * kind: 'against' (the zone moves the other way), 'size' (the right way, but not one step for a cue under 20% or two for a bigger one),
 * 'still' (the zone stays), 'ok'. A rest is a rest: never 'against'. Size counts between two work steps only, and not in a
 * Progression (its ladder goes a step at a time) or around a zone 3 recovery.
 */
export function cues(segs, targets, main, title) {
  const from = segs[0].a, to = segs[segs.length - 1].b, z = each(segs, from, to), l = levels(pairTargets(targets, from, to), from, to), out = [];
  const [m0, m1] = main || [from, to], body = z.map((x, i) => (i + from >= m0 && i + from < m1 ? x : 0)), easy = easySeconds(body, title);
  for (let i = 1; i < l.length; i++) {
    const [p, q] = [l[i - 1], l[i]], t = q[0];
    if (t < m0 + 8 || t + 8 > m1) continue;   // the warm-up's end and the cool-down's start: Peloton's blocks and targets change a few seconds apart
    const Lp = p[1] - p[0], Lq = q[1] - q[0], k = t - from, d = q[2] / p[2] - 1;
    const was = most(z, Math.max(p[0] - from, k - 20), k - Math.min(5, Math.floor(Lp / 3))), is = most(z, k + Math.min(5, Math.floor(Lq / 3)), Math.min(q[1] - from, k + 20));
    let kind = 'ok';
    if (is === was) kind = 'still';
    else if ((is > was) !== (d > 0)) kind = is >= 3 ? 'against' : 'ok';
    else if (is >= 3 && was >= 3 && !/Progressi/.test(title) && !easy.has(k - 6) && !easy.has(k + 6)) {
      if (Math.abs(Math.abs(rung(is) - rung(was)) - (Math.max(1 + d, 1 / (1 + d)) - 1 + 1e-6 >= .2 ? 2 : 1)) > .5) kind = 'size';
    }
    out.push({ t, pct: Math.round(d * 100), from: was, to: is, kind });
  }
  return out;
}

// ---------- limits ----------
/** What goes past Jim's limits: [{t, text, hard}], t = where it starts, hard = never allowed (the others: rarely). 2 s of slack each. */
export function limits(segs, main, title) {
  const from = segs[0].a, to = segs[segs.length - 1].b, [m0, m1] = main || [from, to], z = each(segs, from, to).map((x, i) => (i + from >= m0 && i + from < m1 ? x : 0));
  const easy = easySeconds(z, title), out = [], n = z.length, say = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const add = (i, text, hard) => out.push({ t: i + from, text, hard });
  const stretch = (zone, max, text, hard) => { for (let i = 0, a = -1; i <= n; i++) if (i < n && z[i] >= zone) { if (a < 0) a = i; } else if (a >= 0) { if (i - a > max + 2) add(a, `${say(i - a)} ${text}`, hard); a = -1; } };
  stretch(7, 30, 'at zone 7 (up to 0:30)', true);
  stretch(6, 60, 'at zone 6 and up (rarely over 1:00)', false);
  stretch(4, 480, 'at zone 4 and up (rarely over 8:00)', false);
  // Zone 5 and up, added until 25 s at zone 1 or 2 (Peloton's "30 s" is often 28 or 29); and inside one run at zone 4 and up, which any zone 1 or 2 ends. A zone 3 recovery ends both.
  let a = 0, a0 = 0, r = 0, h = 0, h0 = 0;
  const endA = () => { if (a > 182) add(a0, `${say(a)} at zone 5 and up without 0:25 of recovery (up to 3:00)`, true); a = 0; };
  const endH = () => { if (h > 122) add(h0, `${say(h)} at zone 5 and up in one run at zone 4 and up (up to 2:00)`, true); h = 0; };
  for (let i = 0; i <= n; i++) {
    const v = i < n ? z[i] : 0;
    if (i === n || easy.has(i)) { endA(); endH(); r = 0; } else if (v < 3) { endH(); if (++r >= 25) endA(); } else { r = 0; if (v >= 5) { if (!a++) a0 = i; if (!h++) h0 = i; } }
  }
  // Recovery by set (a rest of 1:00 ends one): zone 5 and up 1:1, zone 4 2:1, zone 3 4:1. The last set runs into the cool-down.
  let s = null, rest = 0;
  for (let i = 0; i < n; i++) {
    if (z[i] === 0) { s = null; rest = 0; continue; }
    if (z[i] < 3 || easy.has(i)) { if (s) { s.rest++; rest++; } continue; }
    if (s && rest >= 60) { if (s.rest < s.owed - 5) add(s.i, `a set ${say(Math.round(s.owed - s.rest))} short of recovery`, false); s = null; }
    s ??= { i, owed: 0, rest: 0 }; rest = 0; s.owed += z[i] >= 5 ? 1 : z[i] >= 4 ? .5 : .25;
  }
  return out.sort((x, y) => x.t - y.t);
}
