// Zone review (FEATURES 21e; rpz-worker docs/library/LIBRARY.md section 13), for the library's reviewers: the PZify rule's draft
// zones over Peloton's resistance and cadence targets, to accept, edit and approve. designer.js shows and hides it.
// A profile's seg is [start, end, zone, ...] in seconds of the video, end inclusive; here segments are {a, b, z} with b
// exclusive, and times are shown from the pedalling start, as on the bike.
import { tss, compare, cues, limits } from './checks.js?v=2026-12-29.1';
import { similar } from './similar.js?v=2026-12-29.1';

const $ = id => document.getElementById(id);
const ZONES = [1, 2, 3, 3.5, 4, 5, 6, 7], STEP = 5, SHOWN = 60;
const mmss = t => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const isProgression = t => /Progression|Progressive/.test(t);
const KINDS = [['prog', 'Progression', isProgression], ['ss', 'Sweat Steady', t => /Sweat Steady/.test(t)], ['tab', 'Tabata', t => /Tabata/.test(t)],
  ['hh', 'HIIT & Hills', t => /HIIT.*Hills/.test(t)], ['hiit', 'HIIT', t => /HIIT/.test(t)], ['climb', 'Climb', t => /Climb/.test(t)], ['other', 'Intervals and others', () => true]];
const kindOf = t => KINDS.find(k => k[2](t))[0];
/** Half and quarter zones (Jim's Sheet has some) take the color of the zone they start in; 3.5 has its own. */
const color = z => `var(--z${z === 3.5 ? '35' : clamp(Math.floor(z), 1, 7)})`;

export const fromSeg = seg => { const o = []; for (let i = 0; i < seg.length; i += 3) o.push({ a: seg[i], b: seg[i + 1] + 1, z: seg[i + 2] }); return o; };
export const toSeg = list => list.flatMap(s => [s.a, s.b - 1, s.z]);

/** page: { esc, api(method, path, body), item(id): {title, instructor, date, aired} or null, link(id), signedOut(), phone(): the phone layout? } */
export function makeReview(page) {
  const { esc } = page;
  let list = null, show = 'todo', kind = '', limit = SHOWN, busy = false, note = null;
  let at = null, segs = [], sel = 0, undo = [];   // at: the open class {id, profile, item}; undo: earlier [segs, sel]
  // offer: the same zone change for the ride's similar segments, {src, from, to, list, out} (list: their indexes; out: those left out); done: how many the
  // last Accept changed, and its offer; skipped: "from>to:start" of every segment not to be offered again. Any other edit ends an offer.
  let offer = null, done = null, skipped = new Set();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const edited = () => !!at && !same(toSeg(segs), at.profile.seg);
  const leave = () => !edited() || confirm('Drop your unsaved changes to this class?');
  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

  async function call(fn) {
    if (busy) return;
    busy = true; note = null; draw();
    try { await fn(); }
    catch (e) {
      if (e.status === 401) { busy = false; return page.signedOut(); }
      note = { bad: true, text: e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and try again.' : e.message };
    }
    busy = false; draw();
  }

  // ---------- the list: Progressions first (the rule knows them least), then newest ----------
  const loadList = () => call(async () => {
    const { zones } = await page.api('GET', '/zones');
    list = zones.map(([id, approved, touched]) => ({ id, approved, touched, c: page.item(id) })).filter(x => x.c)
      .sort((x, y) => isProgression(y.c.title) - isProgression(x.c.title) || y.c.aired - x.c.aired);
  });
  const rows = () => (list || []).filter(x => (show === 'todo') === !x.approved && (!kind || kindOf(x.c.title) === kind));
  const badge = x => x.approved ? '<span class="zb ok">Approved</span>' : x.touched ? '<span class="zb mine">Edited draft</span>' : '<span class="zb">Draft</span>';

  const open = id => call(async () => {
    const { profile } = await page.api('GET', '/zones/' + id);
    set(id, profile);
    if (page.phone()) scrollTo(0, 0);
  });
  function set(id, profile) {
    at = { id, profile, item: page.item(id), rule: fromSeg(profile.ruleSeg || profile.seg) };
    segs = fromSeg(profile.seg); undo = []; offer = done = null; skipped = new Set();
    sel = Math.max(0, segs.findIndex(s => s.z >= 3));
  }
  function next(id) {   // the class after this one in the list as it was
    const r = rows(), i = r.findIndex(x => x.id === id);
    return (r[i + 1] || r.find(x => x.id !== id))?.id;
  }
  const save = approve => call(async () => {
    const id = at.id, then = approve ? next(id) : null;
    const { profile } = await page.api('PUT', '/zones/' + id, { seg: toSeg(segs), approve, baseVersion: at.profile.version });
    const x = list?.find(y => y.id === id);
    if (x) { x.approved = approve ? 1 : 0; x.touched = 1; }
    const title = at.item.title;
    if (then && show === 'todo') { set(then, (await page.api('GET', '/zones/' + then)).profile); note = { text: `Approved: ${title}. Here is the next one.` }; if (page.phone()) scrollTo(0, 0); }
    else { set(id, profile); note = { text: approve ? 'Approved.' : 'Draft saved. New drafts won’t replace it.' }; }
  });

  // ---------- editing ----------
  function change(fn) {
    const before = [segs.map(s => ({ ...s })), sel];
    fn();
    if (!same(before[0], segs)) { undo.push(before); offer = done = null; }
    note = null; draw();
  }
  const setZone = z => {
    const from = offer?.src === sel ? offer.from : segs[sel].z;   // 5, then 6: still the change from what it was
    if (z === segs[sel].z) return;
    change(() => { segs[sel].z = z; });
    const list = z === from ? [] : similar(segs, sel, from, at.profile.targets, at.profile.main || null).filter(i => !skipped.has(key(from, z, i)));
    // Kept with nothing to offer too: it remembers what the zone was.
    offer = { src: sel, from, to: z, list, out: new Set() }; draw();
    // On a phone the bar takes the whole width: keep the zone buttons above it, to try another zone.
    const bar = page.phone() && document.querySelector('.zmore'), under = bar ? document.querySelector('.zpick').getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top : 0;
    if (under > 0) scrollBy(0, under);
  };
  const key = (from, to, i) => `${from}>${to}:${segs[i].a}`;
  const taking = o => o.list.filter(i => !o.out.has(i));
  const withOffer = o => segs.map((s, i) => o.list.includes(i) && !o.out.has(i) ? { ...s, z: o.to } : s);
  function accept() {
    const o = offer, n = taking(o).length;
    if (!n) return;
    for (const i of o.out) skipped.add(key(o.from, o.to, i));
    change(() => { segs = withOffer(o); });
    done = { n, offer: o }; draw();
  }
  function skipOffer() {
    for (const i of [offer.src, ...offer.list]) skipped.add(key(offer.from, offer.to, i));
    offer = { ...offer, list: [], out: new Set() }; draw();
  }
  const leaveOut = i => { if (!offer.out.delete(i)) offer.out.add(i); draw(); };
  /** One step back. Right after an Accept, its offer is there again, to leave some out or skip. */
  function undoOne() {
    const back = done && done.offer;
    [segs, sel] = undo.pop(); offer = back || null; done = null;
    if (back) for (const i of back.out) skipped.delete(key(back.from, back.to, i));
    draw();
  }
  /** Moves one end; the neighbor gives or takes the time. Neither gets shorter than 5 s (or than it already was). */
  const move = (end, by) => change(() => {
    const l = end === 'a' ? segs[sel - 1] : segs[sel], r = end === 'a' ? segs[sel] : segs[sel + 1];
    if (!l || !r) return;
    l.b = r.a = clamp(l.b + by, Math.min(l.b, l.a + STEP), Math.max(l.b, r.b - STEP));
  });
  /** In two: where Peloton's targets change nearest the middle, else in the middle. */
  const split = () => change(() => {
    const s = segs[sel], mid = (s.a + s.b) / 2;
    const cuts = at.profile.targets.map(t => t[0]).filter(t => t >= s.a + STEP && t <= s.b - STEP).sort((x, y) => Math.abs(x - mid) - Math.abs(y - mid));
    const cut = cuts[0] ?? s.a + Math.round((mid - s.a) / STEP) * STEP;
    if (cut < s.a + STEP || cut > s.b - STEP) return;
    segs.splice(sel, 1, { ...s, b: cut }, { ...s, a: cut });
  });
  const join = () => change(() => { if (segs[sel + 1]) { segs[sel].b = segs[sel + 1].b; segs.splice(sel + 1, 1); } });

  // ---------- checks (checks.js) ----------
  /** Everything checked for the zones as they are now. */
  const check = (list = segs) => {
    const p = at.profile, title = at.item.title, [t0, t1] = [list[0].a, list[list.length - 1].b], main = p.main || null;
    return { all: tss(list, t0, t1), part: tss(list, ...(main || [t0, t1])), main, cues: p.targets.length ? cues(list, p.targets, main, title) : [], limits: limits(list, main, title) };
  };
  const zone = z => `zone ${z}`, moved = c => `RxC ${c.pct > 0 ? 'up' : 'down'} ${Math.abs(c.pct)}%`;
  const SAYS = { against: c => `the zone goes the other way, ${c.from} to ${c.to}`, size: c => `the zone goes the right way, but ${c.from} to ${c.to} is not the size of the cue (one step under 20%, two from 20%)`, still: c => `the zone stays at ${c.from}`, ok: c => `${zone(c.from)} to ${c.to}` };
  function summary(k) {
    const n = kind => k.cues.filter(c => c.kind === kind).length, t0 = segs[0].a, r = k.part && compare(k.part.perMin, at.item.title);
    const side = x => `${x[0]} (${x[1].toFixed(1)})`;
    const where = r && (r.same.length ? `at the level of ${r.same.join(' and ')}` : r.below && r.above ? `between ${side(r.below)} and ${side(r.above)}` : r.above ? `below ${side(r.above)}` : `above ${side(r.below)}`);
    const list = k.limits.map(l => `<li class="${l.hard ? 'hard' : 'soft'}"><button type="button" class="linkbtn" data-at="${l.t}">${mmss(l.t - t0)}</button> ${esc(l.text)}</li>`).join('');
    return `<div class="zsum"><div><b class="num">${k.all ? Math.round(k.all.tss) : '–'}</b><span>TSS</span></div>
        <div><b class="num">${k.part ? k.part.perMin.toFixed(1) : '–'}</b><span>TSS/min${k.main ? ' (ex WU & CD)' : ' (whole class)'}</span></div>
        ${r ? `<p>Like a ride ${esc(where)}.<br><span class="${r.fits === 'ok' ? 'fits' : 'off'}">${r.fits === 'ok' ? `✓ As planned: ${esc(r.aim)}` : `${r.fits === 'above' ? 'Harder' : 'Easier'} than planned (the plan: ${esc(r.aim)})`}</span></p>` : ''}</div>
      <p class="zkey"><span class="against"><i>!</i> ${n('against')} against the cue</span><span class="size"><i>≠</i> ${n('size')} not the cue’s size</span><span class="still"><i>↑</i> ${n('still')} where the zone stays</span></p>
      ${list ? `<ul class="zlim">${list}</ul>` : ''}`;
  }

  /** The bar at the bottom: the offer, or what Accept just did. */
  function offerBar(k) {
    if (done) return `<div class="zmore" role="status"><p><b>Changed ${done.n} more</b> to zone ${done.offer.to}.</p><div class="zmbtns"><button type="button" class="btn" data-z="unaccept">Undo</button></div></div>`;
    if (!offer?.list.length) return '';
    const t0 = segs[0].a, n = taking(offer).length, after = check(withOffer(offer)), tss = x => x.all ? Math.round(x.all.tss) : '–';
    const more = hard => Math.max(0, after.limits.filter(l => l.hard === hard).length - k.limits.filter(l => l.hard === hard).length), never = more(true), rare = more(false);
    const limit = never ? `<span class="hard">adds ${plural(never, 'red limit', 'red limits')}</span>` : rare ? `adds ${plural(rare, 'amber limit', 'amber limits')}` : 'no new limits';
    return `<div class="zmore" role="group" aria-label="The same change for similar segments"><p><b>${offer.list.length} more like this: ${offer.from} → ${offer.to}</b> <span class="small">${n ? `TSS ${tss(k)} → ${tss(after)}, ${limit}` : 'All left out'}</span></p>
      <div class="zmtimes">${offer.list.map(i => `<button type="button" data-out="${i}" aria-pressed="${!offer.out.has(i)}" aria-label="Change the segment at ${mmss(segs[i].a - t0)}">${mmss(segs[i].a - t0)}</button>`).join('')}</div>
      <div class="zmbtns"><button type="button" class="btn" data-z="no">Skip</button><button type="button" class="btn primary" data-z="yes"${n ? '' : ' disabled'}>${n === offer.list.length ? 'Accept' : `Accept ${n}`}</button></div></div>`;
  }

  // ---------- drawing ----------
  function graph(W, k) {
    const x0 = 34, x1 = W - 6, t0 = segs[0].a, t1 = segs[segs.length - 1].b, H = page.phone() ? 160 : 210, band = H / 7, P = page.phone() ? 44 : 52;
    const X = t => x0 + (t - t0) / (t1 - t0) * (x1 - x0), f = n => n.toFixed(1);
    let g = '';
    for (let z = 1; z <= 7; z++) g += `<rect x="${x0}" y="${f(H + 14 - z * band)}" width="${f(x1 - x0)}" height="${f(band)}" class="${z % 2 ? 'zband' : 'znone'}"/><text x="${x0 - 6}" y="${f(H + 18 - (z - .5) * band)}" text-anchor="end">Z${z}</text>`;
    const top = z => H + 14 - Math.min(z, 7) * band, would = new Set(offer ? offer.list : []);
    const bar = (s, i) => {
      const w = X(s.b) - X(s.a), y = top(s.z);
      return `<rect class="zbar${i === sel ? ' on' : ''}" data-i="${i}" x="${f(X(s.a))}" y="${f(y)}" width="${f(Math.max(1, w - (w > 4 ? 1 : 0)))}" height="${f(H + 14 - y)}" style="fill:${color(s.z)}"/>` +
        ((w > 16 || i === sel) && !would.has(i) ? `<text class="zn" x="${f(X((s.a + s.b) / 2))}" y="${f(y - 4)}" text-anchor="middle">${s.z}</text>` : '');
    };
    g += segs.map((s, i) => i === sel ? '' : bar(s, i)).join('') + bar(segs[sel], sel);   // the chosen one last: its outline on top
    // The offer: each similar segment dashed at the zone it would get; one left out dashed as it is.
    for (const i of would) {
      const s = segs[i], out = offer.out.has(i), z = out ? s.z : offer.to, x = X(s.a), w = Math.max(3, X(s.b) - x), y = top(z);
      g += `<rect class="zwould${out ? ' out' : ''}" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(H + 14 - y)}"${out ? '' : ` style="fill:${color(z)}"`}/>` +
        (w > 16 ? `<text class="zn" x="${f(x + w / 2)}" y="${f(Math.min(y, top(s.z)) - 4)}" text-anchor="middle">${z}</text>` : '');
    }
    // Peloton's targets under it, on the same time axis: each a range, low to high.
    const s = segs[sel], T = at.profile.targets;
    const strip = (y, name, lo, hi) => {
      const min = Math.floor(Math.min(...T.map(t => t[lo])) / 10) * 10, max = Math.max(min + 10, Math.ceil(Math.max(...T.map(t => t[hi])) / 10) * 10), Y = v => y + P - (v - min) / (max - min) * P;
      return `<text x="${x0}" y="${y - 6}">${name}</text><rect class="zband" x="${x0}" y="${y}" width="${f(x1 - x0)}" height="${P}"/><text x="${x0 - 6}" y="${y + 9}" text-anchor="end">${max}</text><text x="${x0 - 6}" y="${y + P}" text-anchor="end">${min}</text>` +
        T.map(t => { const a = clamp(t[0], t0, t1), b = clamp(t[1] + 1, t0, t1); return b > a ? `<rect class="ztar${a < s.b && b > s.a ? ' on' : ''}" x="${f(X(a))}" y="${f(Y(t[hi]))}" width="${f(Math.max(1, X(b) - X(a)))}" height="${f(Math.max(2, Y(t[lo]) - Y(t[hi])))}"/>` : ''; }).join('');
    };
    const my = H + 30, y1 = H + 62, y2 = y1 + P + 24, end = T.length ? y2 + P : H + 14;
    if (T.length) g += strip(y1, 'Peloton resistance (%)', 2, 3) + strip(y2, 'Peloton cadence (rpm)', 4, 5);
    // The cues, between the zones and the targets: quiet arrows first, so the alerts lie on top.
    const order = { still: 0, size: 1, against: 2 };
    g += k.cues.filter(c => c.kind !== 'ok').sort((p, q) => order[p.kind] - order[q.kind]).map(c => {
      const x = X(c.t), up = c.pct > 0 ? -1 : 1, tip = `<title>${mmss(c.t - t0)}: ${moved(c)}, ${esc(SAYS[c.kind](c))}</title>`;
      if (c.kind === 'still') return `<path class="zcue still" d="M${f(x - 3)} ${f(my - 3 * up)}L${f(x)} ${f(my + 4 * up)}L${f(x + 3)} ${f(my - 3 * up)}">${tip}</path>`;
      return `<g class="zcue ${c.kind}">${tip}${c.kind === 'against' ? `<line x1="${f(x)}" x2="${f(x)}" y1="14" y2="${my - 8}"/>` : ''}<circle cx="${f(x)}" cy="${my}" r="7"/><text x="${f(x)}" y="${my + 4}" text-anchor="middle">${c.kind === 'against' ? '!' : '≠'}</text></g>`;
    }).join('');
    const every = (t1 - t0) > 3000 ? 10 : 5;
    for (let m = 0; m * 60 <= t1 - t0; m += every) g += `<text x="${f(X(t0 + m * 60))}" y="${end + 15}" text-anchor="${m * 60 > t1 - t0 - 60 ? 'end' : 'middle'}">${m}</text>`;
    return `<svg id="zSvg" viewBox="0 0 ${W} ${end + 20}" width="${W}" height="${end + 20}" role="img" aria-label="Zones over the class, with Peloton’s resistance and cadence targets under them" data-x0="${x0}" data-x1="${x1}" data-my="${my}">${g}</svg>`;
  }
  /** What Peloton asks over a segment, and the rule's zone for most of it. */
  function about(s, k) {
    const T = at.profile.targets.filter(t => t[0] < s.b && t[1] >= s.a), lo = k => Math.min(...T.map(t => t[k])), hi = k => Math.max(...T.map(t => t[k]));
    const by = new Map();
    for (const r of at.rule) { const n = Math.min(r.b, s.b) - Math.max(r.a, s.a); if (n > 0) by.set(r.z, (by.get(r.z) || 0) + n); }
    const rule = [...by].sort((x, y) => y[1] - x[1])[0]?.[0];
    return (T.length ? `Peloton: resistance ${lo(2)}–${hi(3)}, cadence ${lo(4)}–${hi(5)}. ` : '') + (rule === undefined ? '' : `The rule said <b>${rule}</b>${by.size > 1 ? ' for most of it' : ''}.`) +
      k.cues.filter(c => c.t >= s.a - 5 && c.t < s.b - 5).slice(0, 3).map(c => `<br><span class="zsay ${c.kind}">${mmss(c.t - segs[0].a)}: ${moved(c)}, ${esc(SAYS[c.kind](c))}.</span>`).join('');
  }
  function drawClass() {
    const p = at.profile, c = at.item, s = segs[sel], t0 = segs[0].a, k = check(), isEdited = edited(), off = busy ? ' disabled' : '';
    const nudge = (end, name, t, can) => `<div class="znudge"><span>${name}</span><button type="button" class="btn" data-z="${end}-" aria-label="${name} 5 seconds earlier"${can ? '' : ' disabled'}>−5 s</button><b class="num">${mmss(t - t0)}</b><button type="button" class="btn" data-z="${end}+" aria-label="${name} 5 seconds later"${can ? '' : ' disabled'}>+5 s</button></div>`;
    const state = p.status === 'approved' ? '<span class="zb ok">Approved</span>' : p.author ? '<span class="zb mine">Edited draft</span>' : '<span class="zb">Draft</span>';
    $('zClass').innerHTML = `<h2>${esc(c.title)} ${state}${isEdited ? ' <span class="zb mine">Not saved</span>' : ''}</h2>
      <p class="muted small">${esc(c.instructor)} · ${esc(c.date)} · <a href="${esc(page.link(at.id))}" target="_blank" rel="noopener">Peloton ↗</a>${p.author ? ` · ${p.status === 'approved' ? 'approved' : 'edited'} by ${esc(p.author)}` : ' · zones drafted by the rule, not checked yet'}</p>
      ${summary(k)}
      <div id="zGraph">${graph(Math.max(280, Math.floor($('zClass').clientWidth - (page.phone() ? 20 : 36))), k)}</div>
      <div class="zseg"><button type="button" class="btn" data-z="prev" aria-label="Previous segment"${sel ? '' : ' disabled'}>‹</button>
        <p><b>Segment ${sel + 1} of ${segs.length}</b><br><span class="num">${mmss(s.a - t0)} to ${mmss(s.b - t0)}</span> <span class="muted">(${mmss(s.b - s.a)})</span></p>
        <button type="button" class="btn" data-z="next" aria-label="Next segment"${sel < segs.length - 1 ? '' : ' disabled'}>›</button></div>
      <p class="muted small">${about(s, k)}</p>
      <div class="zpick" role="group" aria-label="Zone of this segment">${ZONES.map(z => `<button type="button" data-zone="${z}" aria-pressed="${z === s.z}" aria-label="Zone ${z}" style="background:${color(z)}">${z}</button>`).join('')}</div>
      ${ZONES.includes(s.z) ? '' : `<p class="small">Now ${s.z}.</p>`}
      <div class="znudges">${nudge('a', 'Starts', s.a, sel > 0)}${nudge('b', 'Ends', s.b, sel < segs.length - 1)}</div>
      <div class="dline"><button type="button" class="btn" data-z="split"${s.b - s.a < 2 * STEP ? ' disabled' : ''}>Split in two</button><button type="button" class="btn" data-z="join"${sel < segs.length - 1 ? '' : ' disabled'}>Join with next</button><button type="button" class="btn" data-z="undo"${undo.length ? '' : ' disabled'}>Undo</button></div>
      <div class="zfoot"><button type="button" class="btn" data-z="skip"${off}>Skip</button><button type="button" class="btn" data-z="save"${busy || !isEdited ? ' disabled' : ''}>Save draft</button>
        <button type="button" class="btn primary" data-z="approve"${busy || (p.status === 'approved' && !isEdited) ? ' disabled' : ''}>${busy ? 'Working…' : isEdited ? 'Approve my version' : p.status === 'approved' ? 'Approved' : 'Accept draft'}</button></div>
      ${busy ? '' : offerBar(k)}`;
  }
  function draw() {
    if ($('zoneView').hidden) return;
    $('zNote').hidden = !note;
    if (note) { $('zNote').textContent = note.text; $('zNote').className = 'dnote' + (note.bad ? ' bad' : ''); }
    $('zoneView').classList.toggle('picked', !!at);
    const r = rows(), left = (list || []).filter(x => !x.approved).length;
    $('zCount').textContent = list ? `${plural(left, 'class', 'classes')} to review, ${(list.length - left).toLocaleString('en-US')} approved. Progressions first, then newest.` : '';
    for (const b of $('zShow').children) b.setAttribute('aria-pressed', b.dataset.show === show);
    $('zKind').value = kind;
    $('zList').innerHTML = !list ? `<p class="muted small">${busy ? 'Loading…' : 'Not loaded. <button type="button" class="linkbtn" data-z="again">Try again</button>'}</p>`
      : r.slice(0, limit).map(x => `<button type="button" class="zitem" data-id="${esc(x.id)}"${x.id === at?.id ? ' aria-current="true"' : ''}><span><b>${esc(x.c.title)}</b><span class="muted small">${esc(x.c.instructor)} · ${esc(x.c.date)}</span></span>${badge(x)}</button>`).join('')
        || `<p class="muted small">${show === 'todo' ? 'Nothing left to review here.' : 'Nothing approved here yet.'}</p>`;
    $('zMore').hidden = r.length <= limit;
    $('zMore').textContent = `Show more (${(r.length - limit).toLocaleString('en-US')} left)`;
    $('zClass').hidden = !at;
    if (at) drawClass();
  }

  // ---------- events ----------
  const again = (sel2) => { const el = document.querySelector(sel2); if (el && !el.disabled) el.focus({ preventScroll: true }); };   // redrawn: keep the keyboard where it was
  $('zShow').addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b) { show = b.dataset.show; limit = SHOWN; draw(); } });
  $('zKind').innerHTML = '<option value="">All types</option>' + KINDS.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('');
  $('zKind').onchange = () => { kind = $('zKind').value; limit = SHOWN; draw(); };
  $('zMore').onclick = () => { limit += SHOWN; draw(); };
  $('zBack').onclick = () => { if (!leave()) return; at = null; note = null; draw(); scrollTo(0, 0); };
  $('zList').addEventListener('click', e => {
    if (e.target.closest('[data-z="again"]')) return loadList();
    const b = e.target.closest('[data-id]'); if (b && !busy && b.dataset.id !== at?.id && leave()) open(b.dataset.id);
  });
  $('zClass').addEventListener('click', e => {
    if (busy) return;
    const svg = e.target.closest('#zSvg');
    if (svg) {   // by place, not by bar: a 20 s effort is a few pixels wide, and low bars are short
      const box = svg.getBoundingClientRect(), x0 = Number(svg.dataset.x0), x1 = Number(svg.dataset.x1), t0 = segs[0].a, t1 = segs[segs.length - 1].b;
      const t = t0 + ((e.clientX - box.left) / box.width * svg.viewBox.baseVal.width - x0) / (x1 - x0) * (t1 - t0);
      const y = (e.clientY - box.top) / box.height * svg.viewBox.baseVal.height, my = Number(svg.dataset.my), wide = 14 * svg.viewBox.baseVal.width / box.width;
      const near = Math.abs(y - my) > 14 ? null : check().cues.filter(c => c.kind !== 'ok').map(c => [Math.abs(c.t - t) / (t1 - t0) * (x1 - x0), c]).filter(c => c[0] <= wide).sort((p, q) => p[0] - q[0])[0];
      const pick = near ? near[1].t + 5 : t;   // a mark: the segment its cue starts
      const i = pick >= t1 ? segs.length - 1 : clamp(segs.findIndex(s => pick < s.b), 0, segs.length - 1);
      if (!near && offer?.list.includes(i)) return leaveOut(i);
      sel = i;
      return draw();
    }
    const l = e.target.closest('[data-at]');
    if (l) { sel = Math.max(0, segs.findIndex(s => Number(l.dataset.at) < s.b)); return draw(); }
    const z = e.target.closest('[data-zone]');
    if (z) { setZone(Number(z.dataset.zone)); return again(`#zClass [data-zone="${z.dataset.zone}"]`); }
    const o = e.target.closest('[data-out]');
    if (o) { const y = o.parentElement.scrollTop; leaveOut(Number(o.dataset.out)); document.querySelector('.zmtimes').scrollTop = y; return again(`#zClass [data-out="${o.dataset.out}"]`); }
    const b = e.target.closest('[data-z]'); if (!b) return;
    const what = b.dataset.z;
    if (what === 'prev' || what === 'next') { sel = clamp(sel + (what === 'next' ? 1 : -1), 0, segs.length - 1); draw(); }
    else if (/^[ab][+-]$/.test(what)) move(what[0], what[1] === '+' ? STEP : -STEP);
    else if (what === 'split') split();
    else if (what === 'join') join();
    else if (what === 'undo') undoOne();
    else if (what === 'yes') { accept(); return again('#zClass [data-z="unaccept"]'); }
    else if (what === 'no') { skipOffer(); return again(`#zClass [data-zone="${segs[sel].z}"]`); }
    else if (what === 'unaccept') { undoOne(); return again('#zClass [data-z="yes"]'); }
    else if (what === 'save') return save(false);
    else if (what === 'approve') return save(true);
    else if (what === 'skip') { const n = next(at.id); if (n && leave()) open(n); return; }
    again(`#zClass [data-z="${CSS.escape(what)}"]`);
  });
  let w = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(); } });   // not on a phone's toolbar sliding away
  addEventListener('beforeunload', e => { if (edited()) e.preventDefault(); });

  return { draw, open() { if (!list) loadList(); else draw(); } };
}
