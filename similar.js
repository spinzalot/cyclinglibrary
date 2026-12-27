// Zone review's "more like this" (FEATURES 21n; rpz-worker docs/library/LIBRARY.md section 13): after one segment's zone is changed,
// the ride's other segments that were alike. Pure: no page, no network.
// segs: [{a, b, z}], targets: [[start, end, resLo, resHi, cadLo, cadHi]], main: [from, to] or null; seconds of the video, as checks.js.
export const NEAR = .05, LENGTH = .25;
const median = list => { const s = [...list].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
/** What Peloton asks for most of a segment: [resistance, cadence], the middle of each range. By the second, so a cue a few seconds off its edge doesn't count. */
function asked(s, targets) {
  const r = [], c = [];
  for (const [a, b, r0, r1, c0, c1] of targets) for (let t = Math.max(a, s.a); t <= Math.min(b, s.b - 1); t++) { r.push((r0 + r1) / 2); c.push((c0 + c1) / 2); }
  return r.length ? [median(r), median(c)] : null;
}
const near = (x, y, by) => Math.abs(x - y) <= by * Math.max(x, y) + 1e-9;
/** The indexes of the segments still at zone `from` that are like segs[i]: the same part of the ride, near its length, and near Peloton's resistance and cadence. */
export function similar(segs, i, from, targets, main) {
  const me = segs[i], want = asked(me, targets), len = s => s.b - s.a;
  const part = s => { const mid = (s.a + s.b) / 2; return !main ? 0 : mid < main[0] ? -1 : mid >= main[1] ? 1 : 0; };
  if (!want) return [];
  return segs.flatMap((s, k) => {
    if (k === i || s.z !== from || part(s) !== part(me) || !near(len(s), len(me), LENGTH)) return [];
    const has = asked(s, targets);
    return has && near(has[0], want[0], NEAR) && near(has[1], want[1], NEAR) ? [k] : [];
  });
}
