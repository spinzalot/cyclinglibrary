// A rider's own power, cadence and heart rate over a class's zone graph, as SVG (FEATURES 21g; rpz-worker docs/library/LIBRARY.md
// section 14). The beta's Graph (redditpz index.html drawPower, drawStrips), drawn over our own graph (zone-graph.js) instead of a
// picture: the power line over the zones, heart rate and cadence in strips below, on the same time axis. Pure: no page, no network.
import { fullGraph, graphTss, phoneGraph } from './zone-graph.js?v=2026-12-29.2';

// Zones as % of FTP: Z1 to 55, Z2 to 75, Z3 to 90, Z4 to 105, Z5 to 120, Z6 to 150. Z7 has no top: its band runs to 170, so a line in
// the middle of it is at 160%, about where Peloton's auto-resistance holds a Z7 effort. Harder efforts flatten at the top.
const PCT = [0, 55, 75, 90, 105, 120, 150, 170];
const PINK = '#d4008f', HR = '#b91c1c', CAD = '#4f46e5', DARK = '#1e293b';
// Peloton's heart-rate zones, % of max.
const HR_ZONES = [0, 65, 75, 85, 95], HR_FILL = ['#dbeafe', '#dcfce7', '#fef9c3', '#ffedd5', '#fee2e2'];
const n1 = v => String(Math.round(v * 10) / 10);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mmss = s => `${s >= 60 ? Math.floor(s / 60) : ''}:${String(s % 60).padStart(2, '0')}`;
const average = v => { const s = v.filter(x => x > 0); return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0; };

/** Where watts lie on the graph: 0 (bottom of zone 1) to 7 (top of zone 7). */
export function zoneAt(watts, ftp) {
  const pct = watts / ftp * 100;
  for (let z = 1; z < PCT.length; z++) if (pct <= PCT[z]) return z - 1 + (pct - PCT[z - 1]) / (PCT[z] - PCT[z - 1]);
  return 7;
}
/** Readings every `step` seconds to one a second, no longer than the class. All zeros = none. */
export function perSecond(v, step, secs) {
  const out = Array.from({ length: Math.min(secs, v.length * step) }, (_, i) => v[Math.floor(i / step)]);
  return out.some(x => x > 0) ? out : [];
}
/** Average, normalized power (30 s rolling, fourth power), kJ, TSS and the seconds in each zone, from watts by the second. */
export function rideStats(w, ftp) {
  let roll = 0, sum4 = 0, n = 0, total = 0;
  const zones = Array(8).fill(0);
  w.forEach((v, i) => {
    total += v; roll += v; if (i >= 30) roll -= w[i - 30];
    if (i >= 29) { sum4 += (roll / 30) ** 4; n++; }
    let z = 1; while (z < 7 && v / ftp * 100 > PCT[z]) z++;
    zones[z]++;
  });
  const mean = total / (w.length || 1), np = n ? (sum4 / n) ** .25 : mean;   // TSS from the unrounded NP
  return { avg: Math.round(mean), np: Math.round(np), kj: Math.round(total / 1000), tss: Math.round(w.length * np * np / (ftp * ftp * 36)), zones };
}
/** A centered running median drops spikes but keeps a step a step; a short average rounds what's left. */
function median(v, n) { const h = n >> 1; return v.map((_, i) => { const w = v.slice(Math.max(0, i - h), i + h + 1).sort((a, b) => a - b); return w[w.length >> 1]; }); }
function smooth(v, n) { const h = n >> 1; return v.map((_, i) => { const w = v.slice(Math.max(0, i - h), i + h + 1); return w.reduce((a, b) => a + b, 0) / w.length; }); }
/** The line through one value a second; points in the middle of a level stretch are left out. */
const lineOf = (v, X, Y) => v.map((x, i) => i && x === v[i - 1] && x === v[i + 1] ? '' : `${i ? 'L' : 'M'}${n1(X(i))} ${n1(Y(x))}`).join('');

/**
 * c: the class, as fullGraph's. ride: { ftp, step, watts, cadence, heartrate }.
 * o: { ftp, maxHr, power, hr, cad (shown?), hide (no power or heart-rate numbers), smooth, tall, name, W }. W: a phone's width in px, for the phone's
 * layout; left out: the full graph, 1120 wide, as it's copied. Returns { svg, width, height }.
 */
export function rideGraph(c, ride, o) {
  const phone = !!o.W, W = o.W || 1120, k = phone ? .75 : 1;
  const head = phone ? 24 : 0, plotH = phone ? 220 : 360;   // phone: a line of our own over the graph for the name and TSS
  const x0 = phone ? 26 : 80, x1 = phone ? W : 1100, top = phone ? head + 2 : 88, X = s => x0 + (x1 - x0) * s / c.dur, Y = z => top + plotH - plotH * z / 7;
  const all = key => perSecond(ride[key], ride.step, c.dur), w = all('watts'), cad = all('cadence'), hr = all('heartrate');
  const power = o.power && o.ftp > 0 && w.length > 0, st = power && rideStats(w, o.ftp), nums = power && !o.hide;
  const text = (x, y, size, weight, fill, t, anchor = 'middle') => `<text x="${n1(x)}" y="${n1(y)}" font-size="${n1(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${t}</text>`;
  const strips = [o.hr && hr.length && 'hr', o.cad && cad.length && 'cad'].filter(Boolean), stripH = (phone ? 72 : 130) * (o.tall ? 2 : 1);
  const cut = phone ? head + 240 : strips.length || (power && o.hide) ? 478 : nums ? 478 : 540, H = cut + strips.length * stripH + (nums ? (phone ? 24 : 52) : 0);
  let g = `<path fill="#fff" d="M0 0h${W}v${n1(H)}H0z"/>` + (phone ? phoneGraph(c, { W, H: 240 }).replace('<svg ', `<svg y="${head}" `) : fullGraph(c, { tidy: true }));
  if (!phone && cut < 540) g += `<path fill="#fff" d="M0 ${cut}h${W}v${540 - cut}H0z"/>`;

  if (power) {
    const d = lineOf(o.smooth ? smooth(median(w, 7), 3) : w, X, v => Y(zoneAt(v, o.ftp))), thick = phone ? 1.6 : 2.8;
    g += `<g fill="none" stroke-linejoin="round" data-trace="power"><path stroke="#fff" stroke-opacity=".9" stroke-width="${thick * 2.2}" d="${d}"/><path stroke="${PINK}" stroke-width="${thick}" d="${d}"/></g>`;
    // My time in each zone, at the top of its box; my TSS beside the class's; my name in the line's color.
    st.zones.forEach((s, z) => { if (s) g += text(phone ? 13 : 50, Y(z) + (phone ? 9 : 14), phone ? 8.5 : 12, 700, z >= 3 && z <= 5 ? DARK : '#fff', mmss(s)); });
    if (phone) g += text(2, 16, 13, 700, PINK, esc(o.name), 'start');
    else g += text(W / 2, 62, 18, 700, PINK, esc(o.name)) + text(1052, 48, 11, 500, PINK, 'MINE', 'start') + text(1052, 68, 20, 700, PINK, st.tss, 'start');
  }
  if (phone) g += `<text x="${W - 2}" y="16" font-size="12" font-weight="600" fill="${DARK}" text-anchor="end">TSS ${graphTss(c.segs)}${power ? `<tspan fill="${PINK}"> · mine ${st.tss}</tspan>` : ''}</text>`;
  if (!o.hide && o.ftp > 0) for (let z = 1; z <= 6; z++) {   // the watts between the zones
    const t = String(Math.round(o.ftp * PCT[z] / 100)), size = 12 * (phone ? .8 : 1), wide = t.length * size * .6 + 5;
    g += `<rect x="${n1(x1 - wide - 3)}" y="${n1(Y(z) - size * .65)}" width="${n1(wide)}" height="${n1(size * 1.3)}" rx="3" fill="#fff"/>` + text(x1 - wide / 2 - 3, Y(z) + size * .36, size, 700, '#334155', t);
  }
  strips.forEach((what, i) => { g += strip(what, cut + i * stripH); });
  if (nums) {
    const parts = phone ? [`${st.avg}W`, `NP ${st.np}W`, `${st.kj}kJ`] : [`Power: ${st.avg}W`, `NP: ${st.np}W`, `Output: ${st.kj}kJ`];
    if (cad.length && !strips.includes('cad')) parts.push((phone ? 'RPM ' : 'RPM: ') + average(cad));   // a strip shows its own
    if (hr.length && !strips.includes('hr')) parts.push((phone ? 'HR ' : 'HR: ') + average(hr));
    g += text(phone ? 2 : x0, H - (phone ? 7 : 20), phone ? 12 : 17, 700, DARK, parts.join(phone ? ' · ' : '\u2003'), 'start');
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${n1(H)}" viewBox="0 0 ${W} ${n1(H)}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif">${g}</svg>`, width: W, height: H };

  function strip(what, y) {
    const isHr = what === 'hr', raw = isHr ? hr : cad, color = isHr ? HR : CAD, seen = raw.filter(v => v > 0), yT = y + stripH * .12, yB = y + stripH * .88, max = isHr ? o.maxHr : 0;
    const most = Math.max(...seen), least = Math.min(...seen);
    const lo = isHr ? Math.floor(Math.min(least, max ? max * .5 : least) / 10) * 10 - 10 : 40, hi = isHr ? Math.ceil(Math.max(most, max) / 10) * 10 + 5 : 120;
    const SY = v => yB - (yB - yT) * (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo);
    let s = `<g data-trace="${what}">`;
    if (max) HR_ZONES.forEach((p, z) => {
      const a = SY(max * p / 100), b = SY(z < 4 ? max * HR_ZONES[z + 1] / 100 : hi);
      if (a - b > .1) s += `<path fill="${HR_FILL[z]}" d="M${x0} ${n1(b)}H${n1(x1)}V${n1(a)}H${x0}z"/>`;
    });
    if (!isHr) s += `<path stroke="#cbd5e1" stroke-dasharray="4 4" d="${[80, 90, 100].map(v => `M${x0} ${n1(SY(v))}H${n1(x1)}`).join('')}"/>`;
    s += `<path fill="none" stroke="#e5e7eb" d="M${x0} ${n1(yT)}H${n1(x1)}V${n1(yB)}H${x0}z"/><path fill="none" stroke="${color}" stroke-width="${phone ? 1.4 : 2}" stroke-linejoin="round" d="${lineOf(o.smooth ? smooth(raw, 5) : raw, X, SY)}"/>`;
    const mid = y + stripH / 2, number = !isHr || !o.hide;   // the average heart rate is private
    s += text(x0 / 2, mid - (number ? 5 * k : -5 * k), phone ? 10 : 15, 700, color, isHr ? 'HR' : 'RPM') + (number ? text(x0 / 2, mid + 16 * k, phone ? 12 : 19, 700, color, average(raw)) : '');
    if (!isHr) for (const v of phone && !o.tall ? [80, 100] : [80, 90, 100]) s += text(x1 - 3, SY(v) - 2, 12 * k, 600, '#94a3b8', v, 'end');
    if (max) HR_ZONES.forEach((p, z) => {
      const yz = SY(z < 4 ? max * (p + HR_ZONES[z + 1]) / 200 : (max * .95 + hi) / 2);
      if (yz > yT + 6 * k && yz < yB - 4 * k) s += text(x1 - 3, yz + 4 * k, 12 * k, 700, '#64748b', 'Z' + (z + 1), 'end');
    });
    return s + '</g>';
  }
}
