// A class's zone graph as SVG (FEATURES 21l; rpz-worker docs/library/TIMER.md), drawn from our own zones in the look of
// sourdoughrides.com's public class graphs. Written from what those pictures show; none of his code is here.
// segs: [{ a, b, z, spin }], seconds from the start of pedalling, b exclusive, no gaps (fromSeg() makes Peloton's gaps spin-ups). z may be a half zone (3.5): its line
// sits between the two zones. Pure: no page, no network, so the tests can use it as it is.
export const COLORS = { 1: '#8482FB', 2: '#32BBFF', 3: '#0ADAA6', 4: '#A6DA0D', 5: '#FFC61C', 6: '#E67C33', 7: '#E54455' };
const DARK = '#1e293b', GRAY = '#64748b', PALE = '#94a3b8', FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif";
const n1 = v => String(Math.round(v * 10) / 10);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** 0:45 is ":45" and 3:05 "3:05", as on his graphs. */
export const span = s => `${s >= 60 ? Math.floor(s / 60) : ''}:${String(s % 60).padStart(2, '0')}`;
const base = z => Math.min(7, Math.max(1, Math.floor(z)));
const part = s => s == null ? '–' : span(s);   // warm-up and cool-down: unknown for Peloton's own zones

/** seg ([start, end, zone, ...], seconds of the video, end inclusive) to segs; neighbors in the same zone become one. Seconds without a zone (Peloton's
 *  own zones leave them between segments) are spin-ups: zone 1 for zone times, 65% of FTP for TSS, drawn along its top, as on sourdoughrides.com's graphs. */
export function fromSeg(seg, ped) {
  const out = [];
  let at = 0;
  for (let i = 0; i < seg.length; i += 3) {
    const s = { a: Math.max(at, seg[i] - ped), b: seg[i + 1] + 1 - ped, z: seg[i + 2] };
    if (s.a > at) out.push({ a: at, b: s.a, z: 1, spin: true });
    if (s.b <= s.a) continue;
    const last = out[out.length - 1];
    if (last && !last.spin && last.z === s.z) last.b = s.b; else out.push(s);
    at = s.b;
  }
  return out;
}

/**
 * The lists' small graph, 200 x 50 stretched to its box, in the look of sourdoughrides.com's small ones: a line in the zones' colors, a dashed line at the top of
 * every zone used, the hardest one's number. packed: "seconds zone seconds zone ..." from the start of pedalling (rpz-worker scripts/lib/zone-graphs.mjs).
 */
export function miniGraph(packed) {
  const v = packed.split(' ').map(Number), n = v.length / 2, used = new Set(), Y = z => n1(50 - (z - .5) * 50 / 7);
  let total = 0, t = 0, g = '';
  for (let i = 0; i < v.length; i += 2) { total += v[i]; used.add(base(v[i + 1])); }
  for (const z of used) g += `<path d="M0 ${n1(50 - z * 50 / 7)}H200" stroke="#000" stroke-opacity=".5" stroke-width=".5" stroke-dasharray="3 2"/>`;
  for (let i = 0; i < v.length; i += 2) {
    const x = n1(t / total * 200);
    t += v[i];
    g += `<path d="M${x} ${Y(v[i + 1])}H${n1(t / total * 200)}${i + 2 < v.length ? 'V' + Y(v[i + 3]) : ''}" stroke="${COLORS[base(v[i + 1])]}"/>`;
  }
  const top = Math.max(...used), y = 50 - top * 50 / 7;   // under its line when there's no room above, as his
  return `<svg viewBox="0 0 200 50" preserveAspectRatio="none" fill="none" stroke-width="${n > 34 ? 1.6 : 2.2}" stroke-linecap="round" aria-hidden="true">${g.replace(/\/>/g, ' vector-effect="non-scaling-stroke"/>')}</svg><b aria-hidden="true" style="top:${n1(y < 10 ? y + 1 : y - 11)}px">${top}</b>`;
}

/** The dark line through the class. Spin-ups run along the top of zone 1. */
const level = s => s.spin ? 1 : s.z - .5;
function line(segs, X, Y) {
  let d = '', y = null;
  for (const s of segs) {
    const next = n1(Y(level(s)));
    d += y === null ? `M${n1(X(s.a))} ${next}` : next === y ? '' : `V${next}`;
    d += `H${n1(X(s.b))}`; y = next;
  }
  return d;
}

/**
 * Each segment's time, always centered on x: above the line, below it in zone 1. In a narrow segment beside a higher one it
 * moves outward, 15 in from the bigger jump, as on his graphs. up and down: distance from the line; xs: the places to try, best first.
 */
function labels(segs, X, Y, { size, narrow, up, down }) {
  return segs.map((s, i) => {
    const below = s.z < 2 && !s.spin, x0 = X(s.a), x1 = X(s.b), mid = (x0 + x1) / 2, inset = narrow * 15 / 35, text = span(s.b - s.a);
    const wall = o => o && (below ? o.z < s.z : o.z > s.z) ? Math.abs(o.z - s.z) : 0, l = wall(segs[i - 1]), r = wall(segs[i + 1]);
    const side = x1 - x0 >= narrow || s.spin || (!l && !r) ? mid : r >= l ? x1 - inset : x0 + inset;
    return { s, text, x: side, xs: [mid, side], y: Y(level(s)) + (below ? down : -up), half: text.length * size * .28, size };
  });
}
/** Only the labels with room: on no other label and on no upright of the line. The hardest zones choose first. */
function fitting(all, segs, X, Y, right) {
  const kept = [], up = segs.slice(1).map((s, i) => [X(s.a), Y(level(s)), Y(level(segs[i]))]);
  const free = (l, x) => x - l.half > X(segs[0].a) && x + l.half < right && kept.every(k => Math.abs(k.x - x) > k.half + l.half + 2 || Math.abs(k.y - l.y) > l.size) &&
    up.every(([u, p, q]) => Math.abs(u - x) > l.half + 1.5 || Math.min(p, q) > l.y || Math.max(p, q) < l.y - l.size * .8);
  for (const l of [...all].sort((p, q) => q.s.z - p.s.z || (q.s.b - q.s.a) - (p.s.b - p.s.a))) {
    const x = l.xs.find(v => free(l, v));
    if (x !== undefined) kept.push({ ...l, x });
  }
  return kept;
}

/** Seconds in each zone; 3.5 counts in zone 3, as a Sweet Spot does on his graphs. */
export const inZones = segs => segs.reduce((o, s) => { o[base(s.z)] = (o[base(s.z)] || 0) + s.b - s.a; return o; }, {});
/** Target power as a fraction of FTP: mid-zone on the power graph, but zone 1 at 45%, where Peloton's auto-resistance holds it, and spin-ups a flat 65% (not from 0:00: that is warm-up). A half zone is the line above its zone. */
const TARGET = [0, .45, .65, .825, .975, 1.125, 1.35, 1.6], LINE = [0, .55, .75, .9, 1.05, 1.2, 1.5];
/**
 * A class's TSS by Coggan's formula, as rideStats() (power-graph.js) counts a rider's: hours x (NP / FTP)^2 x 100, NP from the 30 s rolling average
 * of the target. The same as sourdoughrides.com's, and as graphTss() in rpz-worker's scripts/lib/zone-graphs.mjs: change all three together.
 */
export function graphTss(segs) {
  const w = segs.flatMap(s => Array(s.b - s.a).fill(s.spin && s.a ? .65 : s.z % 1 && s.z > 1 && s.z < 7 ? LINE[base(s.z)] : TARGET[base(s.z)]));
  if (w.length < 30) return 0;
  let roll = 0, sum4 = 0;
  w.forEach((v, i) => { roll += v; if (i >= 30) roll -= w[i - 30]; if (i >= 29) sum4 += (roll / 30) ** 4; });
  return Math.round(w.length / 36 * Math.sqrt(sum4 / (w.length - 29)));
}

/**
 * The full graph, 1120 x 540. c: { title, who, dur, warm, cool, segs } (seconds; who = "Instructor · Sun 01 Jun 2025").
 * tidy: leave out the times that would lie over each other (his graph writes every one). at (seconds): the timer's moving line.
 */
export function fullGraph(c, { tidy = false, at = null } = {}) {
  const W = 1020, H = 360, band = H / 7, X = t => 60 + t / c.dur * W, Y = v => H - v * band, time = inZones(c.segs);
  const text = (x, y, size, weight, fill, t, more = '') => `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${more}>${t}</text>`;
  let g = '';
  for (let z = 7; z >= 1; z--) {
    const y = n1(H - z * band), h = n1(band), ink = z >= 3 && z <= 5 ? DARK : '#fff', mid = H - (z - .5) * band + 5;
    g += `<path fill="${COLORS[z]}" fill-opacity=".35" d="M60 ${y}h${W}v${h}H60z"/><path fill="${COLORS[z]}" d="M0 ${y}h60v${h}H0z"/>` +
      text(30, mid, 15, 700, ink, 'Z' + z) + (time[z] ? text(30, mid + 14, 10, 500, ink, span(time[z])) : '');
  }
  g += `<path stroke="#fff" stroke-width="2" d="${[1, 2, 3, 4, 5, 6].map(z => `M60 ${n1(H - z * band)}h${W}`).join('')}"/>`;
  g += `<path fill="none" stroke="${DARK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="${line(c.segs, X, Y)}"/>`;
  const all = labels(c.segs, X, Y, { size: 10, narrow: 35, up: 8, down: 16 });
  g += `<g font-size="10" font-weight="600" fill="${DARK}">${(tidy ? fitting(all, c.segs, X, Y, 1080) : all).map(l => `<text x="${n1(l.x)}" y="${n1(l.y)}">${l.text}</text>`).join('')}</g>`;
  for (let m = 0; m * 60 <= c.dur; m += 5) g += `<path stroke="#e2e8f0" d="M${n1(X(m * 60))} 360v8"/>` + text(X(m * 60), 384, 11, 500, GRAY, m);
  if (at !== null) g += `<path stroke="#ef4444" stroke-width="3" d="M${n1(X(at))} 0v360"/>`;
  const stat = (x, name, v, size) => text(x, 48, size ? 10 : 11, 500, PALE, name, ' letter-spacing=".5"') + text(x, 68, size || 14, size ? 700 : 600, DARK, v);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="540" viewBox="0 0 1120 540" font-family="${FONT}"><path fill="#fff" d="M0 0h1120v540H0z"/>` +
    text(32, 50, 22, 600, DARK, esc(c.title)) + text(32, 74, 14, 400, GRAY, esc(c.who)) +
    stat(732, 'WARM UP', part(c.warm)) + stat(822, 'MAIN SET', c.warm == null || c.cool == null ? '–' : span(c.dur - c.warm - c.cool)) + stat(912, 'COOL DOWN', part(c.cool)) + stat(1022, 'TSS', graphTss(c.segs), 20) +
    `<g transform="translate(20 88)" text-anchor="middle">${g}</g></svg>`;
}

/**
 * The same look at a phone's own size (W x H in CSS px, text stays readable), for the timer: from..to is the part shown,
 * at (seconds) the moving line.
 */
export function phoneGraph(c, { W = 358, H = 240, from = 0, to = c.dur, at = null } = {}) {
  const x0 = 26, top = 2, h = H - 20, band = h / 7, X = t => x0 + (t - from) / (to - from) * (W - x0), Y = v => top + h - v * band;
  const segs = c.segs.filter(s => s.b > from && s.a < to).map(s => ({ ...s, a: Math.max(s.a, from), b: Math.min(s.b, to) }));
  let g = '';
  for (let z = 7; z >= 1; z--) g += `<path fill="${COLORS[z]}" fill-opacity=".35" d="M${x0} ${n1(Y(z))}H${W}v${n1(band)}H${x0}z"/><path fill="${COLORS[z]}" d="M0 ${n1(Y(z))}h${x0}v${n1(band)}H0z"/><text x="${x0 / 2}" y="${n1(Y(z - .5) + 4)}" fill="${z >= 3 && z <= 5 ? DARK : '#fff'}" font-weight="700">Z${z}</text>`;
  g += `<path stroke="#fff" d="${[1, 2, 3, 4, 5, 6].map(z => `M${x0} ${n1(Y(z))}H${W}`).join('')}"/>`;
  g += `<path fill="none" stroke="${DARK}" stroke-width="2" stroke-linejoin="round" d="${line(segs, X, Y)}"/>`;
  const part = to - from < c.dur;
  // A label tells the segment's whole length, also when only a part of it is in view.
  const all = labels(segs, X, Y, { size: 11, narrow: 24, up: 5, down: 13 }).map((l, i) => { const o = c.segs.find(v => v.b > segs[i].a), t = span(o.b - o.a); return { ...l, text: t, half: t.length * 3.1 }; });
  g += `<g fill="${DARK}" font-weight="600">${fitting(all, segs, X, Y, W).map(l => `<text x="${n1(l.x)}" y="${n1(l.y)}">${l.text}</text>`).join('')}</g>`;
  const every = part ? 60 : c.dur > 2700 ? 600 : 300;
  for (let t = Math.ceil(from / every) * every; t <= to; t += every) g += `<text x="${n1(Math.min(W - 7, X(t)))}" y="${H - 3}" fill="${GRAY}" font-weight="500">${t / 60}</text>`;
  if (at !== null) g += `<path stroke="#ef4444" stroke-width="2" d="M${n1(X(at))} ${top}v${n1(h)}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}" font-size="11" text-anchor="middle">${g}</svg>`;
}
