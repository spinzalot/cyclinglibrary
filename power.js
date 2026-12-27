// Saved power (FEATURES 21g; rpz-worker docs/library/LIBRARY.md section 14): which of my last 5 rides are saved, the ⚡ Graph button on
// their classes, and the popup that draws one over the class's zones (power-graph.js), with the beta's switches. The switches, FTP and
// max heart rate use the beta's own localStorage keys (same site), so what a rider set there holds here too.
import { fromSeg } from './zone-graph.js?v=2026-12-27.2';
import { rideGraph } from './power-graph.js?v=2026-12-27.2';

const $ = id => document.getElementById(id);
const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
const LIMITS = { ftp: [50, 600], max: [120, 230] };
const inRange = (kind, v) => { const n = Number(v); return n >= LIMITS[kind][0] && n <= LIMITS[kind][1] ? n : 0; };

/** Peloton's max heart rate, from a sync: fills an empty Max or an earlier one of Peloton's, never one typed by hand. Stays in this browser. */
export function takeMaxHr(v) {
  const n = inRange('max', Math.round(v));
  if (n && (!get('rpzMaxHr') || get('rpzMaxHrFrom') === 'peloton')) { put('rpzMaxHr', String(n)); put('rpzMaxHrFrom', 'peloton'); }
}

/** page: { esc, api(method, path, body), signedOut(), name(): my Peloton name or '', graphs(classId): has it our zones?, changed(): redraw the lists } */
export function makePower(page) {
  const { esc } = page, opened = new Map();   // rides fetched this visit
  let rides = [], cls = '', data = null, at = '', failed = '', shot = 0;   // rides: [workout, class, epoch s], newest first
  const sw = { power: true, hr: get('rpzShowHr') === '1', cad: get('rpzShowCad') === '1', hide: get('rpzPrivate') !== '0', smooth: get('rpzSmooth') !== '0', tall: get('rpzTall') === '1' };
  const KEYS = { hr: 'rpzShowHr', cad: 'rpzShowCad', hide: 'rpzPrivate', smooth: 'rpzSmooth', tall: 'rpzTall' };

  function set(list) {
    rides = list;
    for (const w of opened.keys()) if (!rides.some(r => r[0] === w)) opened.delete(w);
    if ($('powerBox').open && !rides.some(r => r[1] === cls)) $('powerBox').close();
    page.changed();
  }
  const of = id => rides.filter(r => r[1] === id);
  const day = (t, more = {}) => new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...more });
  /** The Graph button for a class, or '' when no ride of it is saved or it has no zones of ours. */
  const button = (id, title) => of(id).length && page.graphs(id) ? `<button type="button" class="btn graph" data-power="${esc(id)}" aria-label="My power over the zones of ${esc(title)}">⚡ Graph</button>` : '';

  function open(id, workout) {
    const mine = of(id);
    if (!mine.length) return;
    cls = id; at = workout || mine[0][0];
    $('wRide').innerHTML = mine.map(r => `<option value="${r[0]}">${esc(day(r[2]))}</option>`).join('');
    $('wRide').value = at; $('wRide').hidden = mine.length < 2;
    $('wWhen').textContent = mine.length > 1 ? '' : 'Ridden ' + day(mine[0][2], { weekday: 'short' });
    $('wMax').value = get('rpzMaxHr') || '';
    if (!$('powerBox').open) $('powerBox').showModal();
    load();
  }
  async function load() {
    const want = at;
    data = opened.get(want) || null; failed = ''; $('wSaid').textContent = '';
    if (!data) {
      $('wGraph').innerHTML = ''; draw();
      try {
        const r = await page.api('GET', '/power/' + want);
        if (r.zones) opened.set(want, r);
        if (want === at) r.zones ? data = r : failed = 'This class has no zones here, so there is no graph for it.';
      } catch (e) {
        if (want !== at) return;
        if (e.status === 401) { $('powerBox').close(); return page.signedOut(); }
        failed = e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and try again.' : e.message;
      }
      if (want !== at) return;
    }
    if (data) $('wFtp').value = data.ride.ftp || get('rpzFtp') || '';
    draw();
  }
  const klass = () => {
    const z = data.zones, c = data.class;
    return { title: c.title, who: [c.instructor, c.aired && new Date(c.aired * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })].filter(Boolean).join(' · '),
      dur: c.dur, warm: z.warm, cool: z.cool, segs: fromSeg(z.seg, z.ped) };
  };
  const options = () => ({ ...sw, ftp: inRange('ftp', $('wFtp').value), maxHr: inRange('max', $('wMax').value), name: page.name() });
  function draw() {
    const has = data && { power: data.ride.watts.some(v => v > 0), hr: data.ride.heartrate.some(v => v > 0), cad: data.ride.cadence.some(v => v > 0) };
    for (const b of $('wKeys').querySelectorAll('[data-sw]')) {
      const k = b.dataset.sw, missing = has && k in has && !has[k];
      b.setAttribute('aria-pressed', sw[k] && !missing); b.disabled = !data || !!missing;
      if (k in KEYS && k !== 'hide' && k !== 'smooth' && k !== 'tall') b.title = missing ? `This ride has no ${k === 'hr' ? 'heart rate' : 'cadence'}` : '';
    }
    const o = options(), noMax = !!data && sw.hr && has.hr && !o.maxHr, noFtp = !!data && sw.power && !o.ftp;
    $('wMaxBox').classList.toggle('need', noMax); $('wFtpBox').classList.toggle('need', noFtp);
    $('wMsg').textContent = failed || (!data ? 'Getting your ride…' : noFtp ? 'Enter your FTP to draw your power.' : noMax ? 'Enter your max heart rate to shade the heart-rate zones.' : '');
    $('wMsg').hidden = !$('wMsg').textContent;
    $('wCopy').disabled = $('wShare').disabled = !data || noFtp;
    $('wDraft').hidden = !data?.zones.draft;
    $('wPeloton').hidden = !data;
    if (!data) return;
    $('wPeloton').href = 'https://members.onepeloton.com/profile/workouts/' + encodeURIComponent(data.ride.id);
    const wide = $('wGraph').clientWidth;
    $('wGraph').innerHTML = rideGraph(klass(), data.ride, { ...o, W: wide < 640 ? Math.max(260, wide) : 0 }).svg;
  }
  /** The full graph as a PNG at twice its size, with what's switched on now. */
  async function picture() {
    const g = rideGraph(klass(), data.ride, options()), img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(g.svg);
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = g.width * 2; cv.height = Math.round(g.height * 2);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return new Promise((yes, no) => cv.toBlob(b => b ? yes(b) : no(new Error('no picture')), 'image/png'));
  }
  async function send(share) {
    const n = ++shot;
    $('wSaid').textContent = '';
    try {
      if (share) await navigator.share({ files: [new File([await picture()], 'my-ride.png', { type: 'image/png' })] });
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })]);   // the promise itself: Safari wants the write within the tap
      if (n === shot && !share) $('wSaid').textContent = 'Graph copied. Paste it into Discord.';
    } catch (e) { if (n === shot && e.name !== 'AbortError') $('wSaid').textContent = share ? 'Couldn’t share the graph.' : 'Couldn’t copy the graph.'; }
  }

  document.addEventListener('click', e => { const b = e.target.closest('[data-power]'); if (b) open(b.dataset.power, b.dataset.ride); });
  $('wKeys').addEventListener('click', e => {
    const k = e.target.closest('[data-sw]')?.dataset.sw;
    if (!k) return;
    sw[k] = !sw[k]; if (KEYS[k]) put(KEYS[k], sw[k] ? '1' : '0');
    draw();
  });
  // Kept only while it's a value in range; an empty box forgets it, so the ride's FTP, or Peloton's max at the next sync, comes back.
  const typed = (el, kind, key, from) => $(el).addEventListener('input', () => {
    const raw = $(el).value.trim(), v = inRange(kind, raw);
    if (raw === '') { put(key, null); if (from) put(from, null); } else if (v) { put(key, String(v)); if (from) put(from, 'me'); }
    draw();
  });
  typed('wFtp', 'ftp', 'rpzFtp'); typed('wMax', 'max', 'rpzMaxHr', 'rpzMaxHrFrom');
  $('wRide').onchange = () => { at = $('wRide').value; load(); };
  $('wClose').onclick = () => $('powerBox').close();
  $('powerBox').addEventListener('click', e => { if (e.target === $('powerBox')) $('powerBox').close(); });
  $('powerBox').addEventListener('close', () => { at = ''; data = null; $('wGraph').innerHTML = ''; });
  $('wCopy').onclick = () => send(false); $('wShare').onclick = () => send(true);
  $('wShare').hidden = !navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] });
  let w = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; if ($('powerBox').open) draw(); } });

  return { set, button, day, rides: () => rides,
    /** From the catalog answer's X-Library-Power: "on;workout.class.time;…", or null while saving is off. */
    fromHeader(h) { set((h || '').split(';').slice(1).map(r => r.split('.')).map(([a, b, t]) => [a, b, Number(t)])); } };
}
