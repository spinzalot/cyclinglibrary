// The Cycling Library browser (rpz-worker docs/library/LIBRARY.md, FEATURES 21b). Signs in, gets the catalog
// (auth.js keeps it in Cache Storage under its ETag), unpacks it into one array per field, then filters, counts and
// draws in the browser: nothing is sent to the Worker while browsing.
import * as auth from './auth.js?v=2026-12-29.1';
import { makeDesigner } from './designer.js?v=2026-12-29.1';
import { makePower } from './power.js?v=2026-12-29.1';
import { makeProgress } from './progress.js?v=2026-12-29.1';
import { makeReview } from './review.js?v=2026-12-29.1';
import { makeRides, takeSync } from './rides.js?v=2026-12-29.1';
import { miniGraph } from './zone-graph.js?v=2026-12-29.1';

takeSync();   // a Library Sync hand-off in the address, before anything else reads it

export const PAGE_VERSION = '2026-12-29.1';   // change with every ?v= (index.html, the imports here, in designer.js, rides.js, power.js and power-graph.js)
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = n => n.toLocaleString('en-US');
const PHONE = matchMedia('(max-width: 820px)');
const PELOTON = id => 'https://members.onepeloton.com/classes/cycling?modal=classDetailsModal&classId=' + encodeURIComponent(id);
/** The class's timer: ours when it has zones here (PZified, or Peloton's own for Power Zone and Christian's), sourdoughrides.com's when Peloton gives its zones but we don't have them (Power Zone, Christian Vande
 *  Velde) and his site has the class; '' when it has none. */
const timerOf = i => D.zoned[i] === 1 || D.zoned[i] === 2 ? 'timer.html?class=' + D.id[i] : D.zoned[i] === 3 ? `https://sourdoughrides.com/ride/${encodeURIComponent(D.id[i])}/timer` : '';
// Search folds case and accents, so "fur" finds "für".
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------------- the catalog, unpacked ----------------
// D.n classes, newest first (the loader's order). Columns: id, title, key (folded title), ins (index into D.ins),
// aired (epoch s), min (rounded minutes), types (array of indexes into D.types), rpz (index into D.rpz), lang,
// diff (NaN when unknown), purged, zoned (1 = our draft zones, 2 = ours, approved or Peloton's own, 3 = only on sourdoughrides.com), tss (-1 = none). Lengths are indexes into D.lens.
let D = null;
const RPZ_ORDER = ['PZ', 'PZE', 'PZMax', 'PZR', 'FTP'];
const RPZ_NAME = { PZ: 'Power Zone', PZE: 'PZ Endurance', PZMax: 'PZ Max', PZR: 'PZ Recovery', FTP: 'FTP test', '': 'Not PZ' };
const LANG_NAME = l => !l ? 'Unknown' : l[0].toUpperCase() + l.slice(1);

export function unpack(c) {
  if (!c || c.v !== 1 || !Array.isArray(c.rows) || !Array.isArray(c.fields)) throw new Error('The class data came back in an unexpected shape.');
  const at = k => { const i = c.fields.indexOf(k); if (i < 0) throw new Error(`The class data has no "${k}" field.`); return i; };
  const fId = at('id'), fTitle = at('title'), fIns = at('instructor'), fAired = at('aired'), fDur = at('durS'), fTypes = at('types'),
    fRpz = at('rpzType'), fLang = at('lang'), fDiff = at('difficulty'), fPurged = at('purged'), fZones = c.fields.indexOf('hasZones'), fTss = c.fields.indexOf('tss');   // -1: an older catalog
  const n = c.rows.length;
  const d = {
    n, id: new Array(n), title: new Array(n), key: new Array(n), ins: new Uint16Array(n), aired: new Float64Array(n),
    min: new Uint16Array(n), len: new Uint8Array(n), types: new Array(n), rpz: new Uint8Array(n), lang: new Uint8Array(n),
    diff: new Float32Array(n), purged: new Uint8Array(n), zoned: new Uint8Array(n), tss: new Int16Array(n),
    insNames: c.instructors.map(String), typeNames: c.types.map(String), langs: c.langs.map(String), rpzList: null, lens: null,
  };
  const rpzSeen = new Set(), minSeen = new Set();
  for (const r of c.rows) { rpzSeen.add(r[fRpz] || ''); minSeen.add(Math.round((r[fDur] || 0) / 60)); }
  d.rpzList = [...RPZ_ORDER.filter(t => rpzSeen.has(t)), ...[...rpzSeen].filter(t => t && !RPZ_ORDER.includes(t)).sort(), ...(rpzSeen.has('') ? [''] : [])];
  const rpzAt = new Map(d.rpzList.map((t, i) => [t, i]));
  d.lens = [...minSeen].sort((a, b) => a - b);
  const lenAt = new Map(d.lens.map((m, i) => [m, i]));
  let newest = 0;
  for (let i = 0; i < n; i++) {
    const r = c.rows[i];
    d.id[i] = r[fId]; d.title[i] = r[fTitle]; d.key[i] = fold(r[fTitle]);
    d.ins[i] = r[fIns]; d.aired[i] = r[fAired] || 0; if (d.aired[i] > newest) newest = d.aired[i];
    d.min[i] = Math.round((r[fDur] || 0) / 60); d.len[i] = lenAt.get(d.min[i]);
    d.types[i] = Array.isArray(r[fTypes]) ? r[fTypes] : [];
    d.rpz[i] = rpzAt.get(r[fRpz] || ''); d.lang[i] = r[fLang];
    d.diff[i] = r[fDiff] == null ? NaN : r[fDiff]; d.purged[i] = r[fPurged] ? 1 : 0; d.zoned[i] = fZones >= 0 ? r[fZones] : 0; d.tss[i] = fTss >= 0 ? r[fTss] ?? -1 : -1;
  }
  d.newest = newest;
  // Year aired (local time), as an index from the first year: the year chart's buckets.
  d.year = new Uint16Array(n);
  let y0 = 9999, y1 = 0;
  for (let i = 0; i < n; i++) { const y = new Date(d.aired[i] * 1000).getFullYear(); d.year[i] = y; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  for (let i = 0; i < n; i++) d.year[i] -= y0;
  d.year0 = n ? y0 : 0; d.yearCount = n ? y1 - y0 + 1 : 0;
  // Instructors and types listed by how many classes they have in the whole library: a fixed order, so a choice
  // doesn't move under your finger when the counts change.
  const insAll = new Uint32Array(d.insNames.length), typeAll = new Uint32Array(d.typeNames.length);
  for (let i = 0; i < n; i++) { insAll[d.ins[i]]++; for (const t of d.types[i]) typeAll[t]++; }
  d.insOrder = [...d.insNames.keys()].sort((a, b) => insAll[b] - insAll[a] || a - b);
  d.typeOrder = [...d.typeNames.keys()].sort((a, b) => typeAll[b] - typeAll[a] || a - b);
  d.withTss = d.tss.reduce((a, t) => a + (t >= 0), 0);
  d.removed = d.purged.reduce((a, b) => a + b, 0);
  return d;
}

// ---------------- filters (kept in the URL after #, so a view can be bookmarked or shared) ----------------
// Within one filter, any chosen value matches (Denis OR Matt); across filters, all must match (Denis AND 45 min).
// Values are kept by name, not index, so a link still works after a refresh adds an instructor.
const F = { ins: new Set(), type: new Set(), rpz: new Set(), len: new Set(), lang: new Set(), minLen: '', maxLen: '', tss: false, minTss: '', maxTss: '', from: '', to: '', q: '', removed: false, sort: 'new' };   // tss: only classes with one
const FACETS = ['ins', 'type', 'rpz', 'len', 'lang'];
const SORTS = ['new', 'old', 'long', 'short', 'hard', 'easy', 'ins', 'title'];

const minutesIn = v => /^\d{1,3}$/.test(v || '') && +v >= 1 && +v <= 600 ? +v : '';   // a length typed or in the address, else ''
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const f of FACETS) F[f] = new Set((p.get(f) || '').split('|').filter(Boolean));
  F.from = /^\d{4}-\d\d-\d\d$/.test(p.get('from') || '') ? p.get('from') : '';
  F.to = /^\d{4}-\d\d-\d\d$/.test(p.get('to') || '') ? p.get('to') : '';
  for (const k of ['minLen', 'maxLen', 'minTss', 'maxTss']) F[k] = minutesIn(p.get(k));
  F.tss = p.get('tss') === '1';
  F.q = (p.get('q') || '').slice(0, 100);
  F.removed = p.get('removed') === '1';
  F.sort = SORTS.includes(p.get('sort')) ? p.get('sort') : 'new';
}
function writeHash() {
  const p = new URLSearchParams();
  for (const f of FACETS) if (F[f].size) p.set(f, [...F[f]].join('|'));
  for (const k of ['minLen', 'maxLen', 'minTss', 'maxTss']) if (F[k]) p.set(k, F[k]);
  if (F.tss) p.set('tss', '1');
  if (F.from) p.set('from', F.from);
  if (F.to) p.set('to', F.to);
  if (F.q.trim()) p.set('q', F.q.trim());
  if (F.removed) p.set('removed', '1');
  if (F.sort !== 'new') p.set('sort', F.sort);
  const h = p.toString();
  history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : ''));
}
// Names in the URL → index masks over the unpacked lists (unknown names are dropped).
const lenName = i => String(D.lens[i]);
const valueNames = { ins: i => D.insNames[i], type: i => D.typeNames[i], rpz: i => D.rpzList[i] || 'none', len: lenName, lang: i => D.langs[i] || 'unknown' };
const listSize = f => ({ ins: D.insNames.length, type: D.typeNames.length, rpz: D.rpzList.length, len: D.lens.length, lang: D.langs.length })[f];
function mask(f) {
  if (!F[f].size) return null;
  const m = new Uint8Array(listSize(f)); let any = false;
  for (let i = 0; i < m.length; i++) if (F[f].has(valueNames[f](i))) { m[i] = 1; any = true; }
  return any ? m : new Uint8Array(m.length);   // chosen names that no longer exist match nothing, visibly (count 0)
}
const dayStart = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime() / 1000; };

// ---------------- one pass: the matches, and every filter's counts ----------------
// The year chart is counted the same way, without the Aired filter, so every year stays to tap.
// A filter's counts are for the classes the OTHER filters let through, so each number is what you'd get by adding
// that value (as a shop's filters do). A row failing exactly one filter counts toward that filter only.
let R = null;   // { matched: Int32Array, counts: {ins, type, rpz, len, lang}, removedHere, ms }
export function run() {
  const t0 = performance.now();
  const n = D.n, m = { ins: mask('ins'), type: mask('type'), rpz: mask('rpz'), len: mask('len'), lang: mask('lang') };
  const counts = { ins: new Uint32Array(D.insNames.length), type: new Uint32Array(D.typeNames.length), rpz: new Uint32Array(D.rpzList.length),
    len: new Uint32Array(D.lens.length), lang: new Uint32Array(D.langs.length) };
  const from = F.from ? dayStart(F.from) : -Infinity, to = F.to ? dayStart(F.to) + 86400 : Infinity;
  const words = fold(F.q).split(/\s+/).filter(Boolean);
  const matched = new Int32Array(n); let k = 0, removedHere = 0;
  const yearOf = D.year, years = new Uint32Array(D.yearCount);
  const { ins, types, rpz, len, lang, aired, purged, key, min } = D;
  const lo = F.minLen || 0, hi = F.maxLen || Infinity, only = designer.mask();
  const tss = D.tss, tssOn = !designer.building(), loT = tssOn && F.minTss || 0, hiT = tssOn && F.maxTss || Infinity, must = tssOn && F.tss;   // a challenge's rules know no TSS
  const add = (which, i) => {
    if (which === 0) counts.ins[ins[i]]++;
    else if (which === 1) { for (const t of types[i]) counts.type[t]++; }
    else if (which === 2) counts.rpz[rpz[i]]++;
    else if (which === 3) counts.len[len[i]]++;
    else counts.lang[lang[i]]++;
  };
  rows: for (let i = 0; i < n; i++) {
    if (min[i] < lo || min[i] > hi || (only && !only[i])) continue;
    if (tss[i] < 0 ? must : tss[i] < loT || tss[i] > hiT) continue;
    for (const w of words) if (!key[i].includes(w)) continue rows;
    const dated = aired[i] >= from && aired[i] < to;
    if (purged[i] && !F.removed) { if (dated) removedHere++; continue; }
    let miss = dated ? 0 : 1, which = dated ? -1 : 5;
    if (m.ins && !m.ins[ins[i]]) { if (++miss > 1) continue; which = 0; }
    if (m.type) { let hit = false; for (const t of types[i]) if (m.type[t]) { hit = true; break; } if (!hit) { if (++miss > 1) continue; which = 1; } }
    if (m.rpz && !m.rpz[rpz[i]]) { if (++miss > 1) continue; which = 2; }
    if (m.len && !m.len[len[i]]) { if (++miss > 1) continue; which = 3; }
    if (m.lang && !m.lang[lang[i]]) { if (++miss > 1) continue; which = 4; }
    if (miss === 1) { if (which < 5) add(which, i); else years[yearOf[i]]++; continue; }
    matched[k++] = i;
    for (let w = 0; w < 5; w++) add(w, i);
    years[yearOf[i]]++;
  }
  R = { matched: sortRows(matched.subarray(0, k)), counts, years, removedHere, ms: performance.now() - t0 };
  return R;
}
function sortRows(a) {
  const { aired, min, diff, ins, title } = D, by = F.sort;
  if (by === 'new') return a;   // the catalog is newest first already
  const out = Array.from(a);
  const tie = (x, y) => aired[y] - aired[x];
  const hasDiff = (x, y, f) => (isNaN(diff[x]) - isNaN(diff[y])) || f();
  const cmp = {
    old: (x, y) => aired[x] - aired[y],
    long: (x, y) => min[y] - min[x] || tie(x, y),
    short: (x, y) => min[x] - min[y] || tie(x, y),
    hard: (x, y) => hasDiff(x, y, () => diff[y] - diff[x]) || tie(x, y),
    easy: (x, y) => hasDiff(x, y, () => diff[x] - diff[y]) || tie(x, y),
    ins: (x, y) => ins[x] - ins[y] || tie(x, y),   // instructor names are stored sorted, so the index order is A–Z
    title: (x, y) => title[x].localeCompare(title[y]) || tie(x, y),
  }[by];
  return Int32Array.from(out.sort(cmp));
}

// ---------------- drawing ----------------
let session = null;
function render() {
  run();
  writeHash();
  designer.draw();   // first: it shows or hides the list drawn below
  renderFilters();
  renderActive();
  renderCharts();
  renderList(true);
}

// ---------------- the challenge designer (designer.js) ----------------
let mayDesign = false, catalogTag = '', ruleRows = null, rowAt = null;
const power = makePower({
  esc, api: (method, path, body) => auth.api(session, method, path, body), signedOut: () => showSignin('Your sign-in expired. Please sign in again.'),
  name: () => rides.name(), graphs: id => { const i = indexOf(id); return i !== undefined && (D.zoned[i] === 1 || D.zoned[i] === 2); },
  changed: () => { drawn = ''; if (R) drawRows(); designer.redrawList(); },
});
const indexOf = id => (rowAt ||= new Map(D.id.map((x, i) => [x, i]))).get(id);
const rides = makeRides({
  power, about: id => { const i = indexOf(id); return i === undefined ? null : { title: D.title[i], ins: D.insNames[D.ins[i]] }; },
  esc, api: (method, path, body) => auth.api(session, method, path, body), rider: () => auth.riderOf(session), forgetProgress: auth.forgetProgress,
  signedOut: () => showSignin('Your sign-in expired. Please sign in again; a sync that wasn’t saved is kept.'),
  classes: () => Array.from({ length: D.n }, (_, i) => ({ id: D.id[i], title: D.title[i], ins: D.insNames[D.ins[i]], aired: D.aired[i], min: D.min[i] })),
});
const designer = makeDesigner({
  mayDesign: () => mayDesign, rides, progress: makeProgress({ esc, graph: power.button, zones: { on: () => zonesOn, set: showZones, html: graphHtml, later: loadHis }, link: PELOTON, mark: (id, on) => auth.api(session, on ? 'PUT' : 'DELETE', '/marks/' + id),
    signedOut: () => showSignin('Your sign-in expired. Please sign in again; the last mark wasn’t saved.') }),
  // One type per class, so the grid adds up: RPZ's, else Peloton's first ("Music (Cycling)" → "Music").
  item: i => ({ id: D.id[i], title: D.title[i], ins: D.insNames[D.ins[i]], aired: D.aired[i], min: D.min[i], gone: !!D.purged[i], i, timer: timerOf(i), tss: D.tss[i],
    type: D.rpzList[D.rpz[i]] || (D.typeNames[D.types[i][0]] || 'Other').replace(/ \(Cycling\)$/, '') }),
  esc, api: (method, path, body) => auth.api(session, method, path, body), progressOf: id => auth.challengeProgress(session, id), tag: () => catalogTag,
  signedOut: () => showSignin('Your sign-in expired. Please sign in again; your changes are kept.'),
  review: makeReview({ esc, api: (method, path, body) => auth.api(session, method, path, body), link: PELOTON, phone: () => PHONE.matches,
    signedOut: () => showSignin('Your sign-in expired. Please sign in again; zones you hadn’t saved are still open.'),
    item(id) {
      const i = (rowAt ||= new Map(D.id.map((x, n) => [x, n]))).get(id);
      return i === undefined ? null : { title: D.title[i], instructor: D.insNames[D.ins[i]], aired: D.aired[i], date: dateFmt.format(new Date(D.aired[i] * 1000)) };
    } }),
  classes() {
    return ruleRows ||= Array.from({ length: D.n }, (_, i) => ({ id: D.id[i], key: D.key[i], ins: D.insNames[D.ins[i]], types: D.types[i].map(t => D.typeNames[t]),
      rpz: D.rpzList[D.rpz[i]] || null, lang: D.langs[D.lang[i]] || null, min: D.min[i], aired: D.aired[i], purged: D.purged[i] }));
  },
  index: indexOf,
  getFilters() {
    const r = {};
    for (const f of FACETS) if (F[f].size) r[f] = f === 'len' ? [...F.len].map(Number) : [...F[f]];
    for (const k of ['minLen', 'maxLen', 'from', 'to']) if (F[k]) r[k] = F[k];
    if (F.q.trim()) r.q = F.q.trim();
    return r;
  },
  setFilters(r) {
    resetFilters();
    for (const f of FACETS) F[f] = new Set((r?.[f] || []).map(String));
    for (const k of ['minLen', 'maxLen', 'from', 'to', 'q']) F[k] = r?.[k] || '';
    $('q').value = F.q;
  },
  words(r) {
    const each = (k, f) => (r[k] ? [r[k].map(f).join(' or ')] : []);
    return [...each('ins', v => v), ...each('type', v => v), ...each('rpz', NAMES.rpz), ...each('len', NAMES.len), ...(r.minLen || r.maxLen ? [lengthRange(r)] : []),
      ...each('lang', NAMES.lang), ...(r.from || r.to ? [dateRange(r)] : []), ...(r.q ? [`title has “${r.q}”`] : [])];
  },
  render,
});

function optBtn(f, i, label, n, on) {
  return `<button type="button" class="opt${n ? '' : ' zero'}" data-f="${f}" data-v="${i}" aria-pressed="${on}"><span class="ol">${esc(label)}</span><span class="n num">${fmt(n)}</span></button>`;
}
function facetHtml(f, label, order) {
  const c = R.counts[f];
  return order.map(i => optBtn(f, i, label(i), c[i], F[f].has(valueNames[f](i)))).join('');
}
function renderFilters() {
  const find = fold($('insFind').value.trim());
  const insIdx = D.insOrder.filter(i => !find || fold(D.insNames[i]).includes(find) || F.ins.has(D.insNames[i]));
  $('fIns').innerHTML = facetHtml('ins', i => D.insNames[i], insIdx) || '<p class="muted small">No instructor by that name.</p>';
  $('fType').innerHTML = facetHtml('type', i => D.typeNames[i], D.typeOrder);
  $('fRpz').innerHTML = facetHtml('rpz', i => RPZ_NAME[D.rpzList[i]] || D.rpzList[i], [...D.rpzList.keys()]);
  $('fLen').innerHTML = facetHtml('len', i => String(D.lens[i]), [...D.lens.keys()]);
  $('fLang').innerHTML = facetHtml('lang', i => LANG_NAME(D.langs[i]), [...D.langs.keys()]);
  for (const k of ['minLen', 'maxLen']) if (document.activeElement !== $(k)) $(k).value = F[k];
  $('from').value = F.from; $('to').value = F.to;
  for (const k of ['minTss', 'maxTss']) if (document.activeElement !== $(k)) $(k).value = F[k];
  $('onlyTss').checked = F.tss; $('tssN').textContent = `(${fmt(D.withTss)})`; $('selTss').textContent = F.tss || F.minTss || F.maxTss ? '· on' : '';
  $('removed').checked = F.removed;
  $('removedN').textContent = D.removed ? `(${fmt(F.removed ? D.removed : R.removedHere)})` : '';
  $('removed').closest('label').hidden = !D.removed;
  const sel = f => F[f].size ? `· ${F[f].size}` : '';
  $('selIns').textContent = sel('ins'); $('selType').textContent = sel('type'); $('selRpz').textContent = sel('rpz');
  $('selLen').textContent = sel('len') || (F.minLen || F.maxLen ? '· on' : ''); $('selLang').textContent = sel('lang');
  $('selAired').textContent = F.from || F.to ? '· on' : '';
  const y = new Date().getFullYear();
  $('quickDates').innerHTML = [[`${y}`, `${y}-01-01`, ''], [`${y - 1}`, `${y - 1}-01-01`, `${y - 1}-12-31`], ['Last 12 months', isoDay(Date.now() - 365 * 864e5), ''], ['Since 2024', '2024-01-01', '']]
    .map(([l, a, b]) => `<button type="button" class="opt" data-from="${a}" data-to="${b}" aria-pressed="${F.from === a && F.to === b}"><span class="ol">${l}</span></button>`).join('');
  const k = R.matched.length;
  $('matchCount').textContent = fmt(k); $('matchWord').textContent = k === 1 ? 'class' : 'classes';
  $('doneCount').textContent = `${fmt(k)} ${k === 1 ? 'class' : 'classes'}`;
  const nf = activeCount();
  $('filterBadge').textContent = nf; $('filterBadge').hidden = !nf;
  $('sort').value = F.sort;
  if (document.activeElement !== $('q')) $('q').value = F.q;
}
const isoDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const tssUsed = () => !designer.building() && (F.tss || F.minTss || F.maxTss);
const activeCount = () => FACETS.reduce((a, f) => a + F[f].size, 0) + (F.minLen || F.maxLen ? 1 : 0) + (tssUsed() ? 1 : 0) + (F.from || F.to ? 1 : 0) + (F.q.trim() ? 1 : 0) + (F.removed ? 1 : 0);

const NAMES = { ins: v => v, type: v => v, rpz: v => RPZ_NAME[v === 'none' ? '' : v] || v, len: v => v + ' min', lang: v => LANG_NAME(v === 'unknown' ? '' : v) };
const lengthRange = r => r.minLen && r.maxLen ? `${r.minLen}–${r.maxLen} min` : r.minLen ? `${r.minLen} min or longer` : `${r.maxLen} min or shorter`;
const tssWords = () => { const r = F.minTss && F.maxTss ? `TSS ${F.minTss}–${F.maxTss}` : F.minTss ? `TSS ${F.minTss} or more` : F.maxTss ? `TSS ${F.maxTss} or less` : ''; return !r ? 'Has a TSS' : F.tss ? r : r + ', or none'; };
function renderActive() {
  const chips = [], label = NAMES;
  for (const f of FACETS) for (const v of F[f]) chips.push(`<button type="button" class="chip" data-f="${f}" data-name="${esc(v)}" aria-label="Remove ${esc(label[f](v))}">${esc(label[f](v))} <span aria-hidden="true">✕</span></button>`);
  if (F.minLen || F.maxLen) chips.push(`<button type="button" class="chip" data-f="range" aria-label="Remove the length limits">${esc(lengthRange(F))} <span aria-hidden="true">✕</span></button>`);
  if (tssUsed()) { const t = tssWords(); chips.push(`<button type="button" class="chip" data-f="tss" aria-label="Remove: ${t}">${t} <span aria-hidden="true">✕</span></button>`); }
  if (F.from || F.to) chips.push(`<button type="button" class="chip" data-f="aired" aria-label="Remove the aired dates">${esc(dateRange(F))} <span aria-hidden="true">✕</span></button>`);
  if (F.q.trim()) chips.push(`<button type="button" class="chip" data-f="q" aria-label="Remove the title search">“${esc(F.q.trim())}” <span aria-hidden="true">✕</span></button>`);
  if (F.removed) chips.push(`<button type="button" class="chip" data-f="removed" aria-label="Hide removed classes">With removed classes <span aria-hidden="true">✕</span></button>`);
  if (chips.length > 1) chips.push('<button type="button" class="linkbtn" id="clearAll">Clear all</button>');
  $('active').innerHTML = chips.join('');
  $('active').hidden = !chips.length;
}
const shortDate = s => new Date(dayStart(s) * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const dateRange = r => r.from && r.to ? `${shortDate(r.from)} – ${shortDate(r.to)}` : r.from ? `Since ${shortDate(r.from)}` : `Until ${shortDate(r.to)}`;

// ---------------- charts (the dataviz skill: one series each, so one color and no legend; values at the bar's
// tip; the bar is the tap target and filters by its value; every number is also in the Filters lists) ----------------
const TOP_INS = 12;
function renderCharts() {
  const m = R.matched, k = m.length;
  const ins = new Uint32Array(D.insNames.length), type = new Uint32Array(D.typeNames.length);
  for (const i of m) {
    ins[D.ins[i]]++;
    for (const t of D.types[i]) type[t]++;
  }
  const insTop = [...ins.keys()].filter(i => ins[i]).sort((a, b) => ins[b] - ins[a] || a - b);
  const rest = insTop.slice(TOP_INS), restN = rest.reduce((a, i) => a + ins[i], 0);
  $('chIns').innerHTML = bars(insTop.slice(0, TOP_INS).map(i => ({ f: 'ins', v: D.insNames[i], label: D.insNames[i], n: ins[i] }))
    .concat(rest.length ? [{ label: `${rest.length} other instructor${rest.length === 1 ? '' : 's'}`, n: restN }] : []), k);
  $('chType').innerHTML = bars([...type.keys()].filter(i => type[i]).sort((a, b) => type[b] - type[a] || a - b)
    .map(i => ({ f: 'type', v: D.typeNames[i], label: D.typeNames[i], n: type[i] })), k);
  // Every year from the first with a class to the last (empty years show as gaps), counted without the Aired filter.
  const yc = R.years, used = [...yc.keys()].filter(j => yc[j]);
  const allYears = used.length ? Array.from({ length: used.at(-1) - used[0] + 1 }, (_, j) => D.year0 + used[0] + j) : [];
  const max = Math.max(1, ...yc), yTotal = yc.reduce((a, b) => a + b, 0);
  const inRange = y => (!F.from || F.from <= `${y}-12-31`) && (!F.to || F.to >= `${y}-01-01`);
  $('chYear').innerHTML = allYears.length ? allYears.map(y => {
    const n = yc[y - D.year0], on = F.from === `${y}-01-01` && F.to === `${y}-12-31`, out = (F.from || F.to) && !inRange(y);
    return `<button type="button" class="col${out ? ' out' : ''}" data-year="${y}" aria-pressed="${on}" aria-label="${y}: ${fmt(n)} classes" data-tip="${y}|${n}|${yTotal}">
      <span class="cv num">${n ? compact(n) : ''}</span><span class="ct"><span class="cf" style="height:${(n / max * 100).toFixed(1)}%"></span></span><span class="cl num">’${String(y).slice(2)}</span></button>`;
  }).join('') : '<p class="muted small">No classes match.</p>';
  if (!k) { $('chIns').innerHTML = $('chType').innerHTML = '<p class="muted small">No classes match.</p>'; }
  $('yearNote').hidden = !(F.from || F.to);
}
// Column caps are narrow: 1.9k for thousands (the exact number is in the tooltip and the label read aloud).
const compact = n => n < 1000 ? String(n) : (n < 9950 ? (n / 1000).toFixed(1) : Math.round(n / 1000)) + 'k';
function bars(items, total) {
  const max = Math.max(1, ...items.map(b => b.n));
  return items.map(b => {
    const on = b.f && F[b.f].has(b.v);
    const attrs = b.f ? `data-f="${b.f}" data-name="${esc(b.v)}" aria-pressed="${on}"` : 'disabled';
    return `<button type="button" class="bar" ${attrs} aria-label="${esc(b.label)}: ${fmt(b.n)} classes" data-tip="${esc(b.label)}|${b.n}|${total}">
      <span class="bl">${esc(b.label)}</span><span class="bt"><span class="bf" style="width:${(b.n / max * 100).toFixed(1)}%"></span><span class="bv num">${fmt(b.n)}</span></span></button>`;
  }).join('');
}

// ---------------- small zone graphs in the lists (zone-graph.js): ours from one file of every class's zones, fetched after the list shows;
// Power Zone and Christian Vande Velde classes show sourdoughrides.com's own small graph, asked for only once the scrolling stops ----------------
let zonesOn = true, graphs = null, asked = false;
try { zonesOn = localStorage.getItem('cyclingLibraryZones') !== '0'; } catch (e) {}
const isHis = i => D.zoned[i] === 3;
const hasGraph = i => zonesOn && D.zoned[i] > 0 && D.tss[i] >= 0;   // his FTP tests have a page, no graph and no TSS
function graphHtml(i) {
  if (!hasGraph(i)) return '';
  const packed = graphs?.[D.id[i].slice(0, 12)];
  const inside = isHis(i) ? `<img alt="" data-his="https://cdn.sourdoughrides.com/${encodeURIComponent(D.id[i])}/mini_graph.svg#svgView(preserveAspectRatio(none))">` : packed ? miniGraph(packed) : '';
  return `<a class="mini" href="${esc(timerOf(i))}" target="_blank" rel="noopener" aria-label="Zones and timer: ${esc(D.title[i])}">${inside}</a>`;
}
let hisWait = 0;
const his = new Set();   // shown before: the browser has them, so no wait
function loadHis() {
  const load = all => document.querySelectorAll('img[data-his]').forEach(m => {
    if (!all && !his.has(m.dataset.his)) return;
    m.onerror = () => m.remove();   // he has none for this class
    his.add(m.dataset.his); m.src = m.dataset.his; m.removeAttribute('data-his');
  });
  load(false); clearTimeout(hisWait); hisWait = setTimeout(load, 180, true);
}
async function loadGraphs() {
  if (graphs || asked || !zonesOn || !D) return;
  asked = true;
  try { graphs = await auth.zoneGraphs(session); drawn = ''; drawRows(); designer.redrawList(); }
  catch (e) { asked = false; }   // the list works without them; the next visit or switch asks again
}
function showZones(on) {
  zonesOn = on;
  try { localStorage.setItem('cyclingLibraryZones', on ? '1' : '0'); } catch (e) {}
  $('showZones').checked = on;
  renderList(true); designer.redrawList(); loadGraphs();
}
const tssHtml = t => t >= 0 ? `<span title="Training stress score, from the class’s zones">TSS ${t}</span>` : '';

// ---------------- the class list: only the rows on screen are in the page (about 30 of 20,000). On a phone a class with a graph has a taller row,
// so tops holds where each one starts ----------------
let tops = new Int32Array(1), drawn = '';
function renderList(reset) {
  const list = $('list'), k = R.matched.length, css = getComputedStyle(list), px = name => parseFloat(css.getPropertyValue(name)) || 72;
  const low = px('--rowh'), tall = px('--rowz'), plain = designer.building();
  tops = new Int32Array(k + 1);
  for (let j = 0; j < k; j++) tops[j + 1] = tops[j] + (!plain && hasGraph(R.matched[j]) ? tall : low);
  list.style.height = tops[k] + 'px';
  $('noneMsg').hidden = k > 0;
  if (reset) drawn = '';
  drawRows();
}
/** The row at y pixels down the list. */
function rowAtY(y) { let a = 0, b = tops.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; }
function drawRows() {
  const list = $('list');
  if (!R || list.offsetParent === null) return;   // hidden (phone, Charts tab)
  const k = R.matched.length, top = list.getBoundingClientRect().top;
  const first = Math.max(0, rowAtY(-top) - 8), last = Math.min(k, rowAtY(innerHeight - top) + 9);
  const sig = first + ':' + last + ':' + k;
  if (sig === drawn) return;
  drawn = sig;
  let h = '';
  for (let j = first; j < last; j++) h += rowHtml(R.matched[j], j);
  list.innerHTML = h;
  loadHis();
}
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
function rowHtml(i, j) {
  const types = D.types[i].map(t => D.typeNames[t]).join(', ');
  const rpz = D.rpzList[D.rpz[i]];
  const lang = D.langs[D.lang[i]];
  const diff = isNaN(D.diff[i]) ? '' : `<span title="Peloton’s difficulty estimate">Difficulty ${D.diff[i].toFixed(1)}</span>`;
  const pick = designer.pick(i, D.id[i], D.title[i]), timer = !pick && timerOf(i), mine = pick ? '' : power.button(D.id[i], D.title[i]), graph = pick ? '' : graphHtml(i);
  return `<div class="row${D.purged[i] ? ' gone' : ''}${timer ? ' timed' : ''}${graph ? ' zones' : ''}" role="listitem" style="top:${tops[j]}px;height:${tops[j + 1] - tops[j]}px">
    <a class="t" href="${PELOTON(D.id[i])}" target="_blank" rel="noopener">${esc(D.title[i])}</a>
    <div class="m"><b>${esc(D.insNames[D.ins[i]])}</b><span>${dateFmt.format(new Date(D.aired[i] * 1000))}</span><span class="num">${D.min[i]} min</span>${rpz ? `<span class="pill">${esc(rpz)}</span>` : ''}${D.purged[i] ? '<span class="pill gone">Removed</span>' : ''}</div>
    ${pick || (timer ? `${mine && '<span class="acts">' + mine}<a class="btn timer" href="${esc(timer)}" target="_blank" rel="noopener" aria-label="Timer for ${esc(D.title[i])}">Timer</a>${mine && '</span>'}` : '')}${graph}
    <div class="m s">${types ? `<span>${esc(types)}</span>` : ''}${lang && lang !== 'english' ? `<span>${esc(LANG_NAME(lang))}</span>` : ''}${diff}${tssHtml(D.tss[i])}${graph && D.zoned[i] === 1 ? '<span class="dz" title="Made by a rule, not checked by a reviewer yet">Draft zones</span>' : ''}</div>
  </div>`;
}
let rafPending = false;
const onScroll = () => { if (rafPending || !R) return; rafPending = true; requestAnimationFrame(() => { rafPending = false; drawRows(); }); };
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', () => { if (R) renderList(true); });

// ---------------- events ----------------
function toggle(f, name) {
  F[f].has(name) ? F[f].delete(name) : F[f].add(name);
  render();
}
function resetFilters() {
  for (const f of FACETS) F[f].clear();
  F.from = F.to = F.q = F.minLen = F.maxLen = F.minTss = F.maxTss = ''; F.removed = F.tss = false; $('q').value = ''; $('insFind').value = '';
}
function clearAll() { resetFilters(); render(); }
$('filters').addEventListener('click', e => {
  const b = e.target.closest('button.opt');
  if (!b) return;
  if (b.dataset.from !== undefined) {   // quick dates: tap again to clear
    const on = F.from === b.dataset.from && F.to === b.dataset.to;
    F.from = on ? '' : b.dataset.from; F.to = on ? '' : b.dataset.to;
    return render();
  }
  toggle(b.dataset.f, valueNames[b.dataset.f](Number(b.dataset.v)));
});
$('active').addEventListener('click', e => {
  if (e.target.closest('#clearAll')) return clearAll();
  const b = e.target.closest('.chip'); if (!b) return;
  const f = b.dataset.f;
  if (f === 'aired') F.from = F.to = '';
  else if (f === 'range') F.minLen = F.maxLen = '';
  else if (f === 'tss') { F.minTss = F.maxTss = ''; F.tss = false; }
  else if (f === 'q') { F.q = ''; $('q').value = ''; }
  else if (f === 'removed') F.removed = false;
  else F[f].delete(b.dataset.name);
  render();
});
$('charts').addEventListener('click', e => {
  const b = e.target.closest('.bar[data-f], .col'); if (!b) return;
  hideTip();
  if (b.dataset.year) {   // a year column: that whole year (tap again to clear)
    const y = b.dataset.year, on = F.from === `${y}-01-01` && F.to === `${y}-12-31`;
    F.from = on ? '' : `${y}-01-01`; F.to = on ? '' : `${y}-12-31`;
    return render();
  }
  toggle(b.dataset.f, b.dataset.name);
});
['clearAll2', 'clearAll3'].forEach(id => { $(id).onclick = clearAll; });
let qTimer = 0;
$('q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(() => { F.q = $('q').value; render(); }, 120); });
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(qTimer); F.q = $('q').value; render(); $('q').blur(); } });
$('insFind').addEventListener('input', () => renderFilters());
// Applied while typing, and only when the value changed: a redraw as the box loses focus would swallow the very click
// (a class's button, a filter) that took the focus away.
let lenTimer = 0;
for (const k of ['minLen', 'maxLen', 'minTss', 'maxTss']) {
  const apply = () => {
    clearTimeout(lenTimer);
    const v = minutesIn($(k).value); if (v === F[k]) return;
    if (/Tss/.test(k) && !F.minTss && !F.maxTss) F.tss = true;   // a first TSS limit: only the classes that have one. Unticked, the others stay in the list
    F[k] = v; render();
  };
  $(k).addEventListener('input', () => { clearTimeout(lenTimer); lenTimer = setTimeout(apply, 200); });
  $(k).addEventListener('change', () => { apply(); $(k).value = F[k]; });
}
$('from').addEventListener('change', () => { F.from = $('from').value; render(); });
$('to').addEventListener('change', () => { F.to = $('to').value; render(); });
$('onlyTss').addEventListener('change', () => { F.tss = $('onlyTss').checked; render(); });
$('removed').addEventListener('change', () => { F.removed = $('removed').checked; render(); });
$('sort').addEventListener('change', () => { F.sort = $('sort').value; render(); scrollTo(0, 0); });
$('showZones').checked = zonesOn;
$('showZones').addEventListener('change', () => showZones($('showZones').checked));
addEventListener('hashchange', () => { if (D) { readHash(); render(); } });

// Phone: the filters are a full-screen sheet; Classes | Charts tabs.
$('openFilters').onclick = () => { $('filters').classList.add('open'); document.body.classList.add('sheet'); $('filters').scrollTop = 0; };
$('closeFilters').onclick = () => { $('filters').classList.remove('open'); document.body.classList.remove('sheet'); renderList(true); };
function setView(v) {
  document.body.classList.toggle('view-list', v === 'list'); document.body.classList.toggle('view-charts', v === 'charts');
  $('tabList').setAttribute('aria-selected', v === 'list'); $('tabCharts').setAttribute('aria-selected', v === 'charts');
  if (v === 'list') renderList(true);
}
$('tabList').onclick = () => setView('list');
$('tabCharts').onclick = () => setView('charts');
PHONE.addEventListener('change', () => { if (!PHONE.matches) $('closeFilters').click(); if (R) renderList(true); });

// The bars' tooltip: count, share of the matches, and what a tap does. Pointer hover only (phones show the
// numbers on the bars; a tap filters).
function showTip(el, x, y) {
  const [label, n, total] = el.dataset.tip.split('|');
  const pct = Number(total) ? Math.round(Number(n) / Number(total) * 1000) / 10 : 0;
  const tip = $('tip');
  tip.innerHTML = `<b class="num">${fmt(Number(n))}</b> ${Number(n) === 1 ? 'class' : 'classes'} · <span class="num">${pct}%</span><br><span class="muted">${esc(label)}${el.disabled ? '' : el.getAttribute('aria-pressed') === 'true' ? ' · tap to remove the filter' : ' · tap to filter'}</span>`;
  tip.hidden = false;
  const w = tip.offsetWidth;
  tip.style.left = Math.min(innerWidth - w - 8, Math.max(8, x + 12)) + 'px';
  tip.style.top = (y + 16) + 'px';
}
function hideTip() { $('tip').hidden = true; }
$('charts').addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse') return;
  const b = e.target.closest('[data-tip]');
  b ? showTip(b, e.clientX, e.clientY) : hideTip();
});
$('charts').addEventListener('pointerleave', hideTip);
$('charts').addEventListener('focusin', e => { const b = e.target.closest('[data-tip]'); if (b && b.matches(':focus-visible')) { const r = b.getBoundingClientRect(); showTip(b, r.left, r.bottom - 10); } });
$('charts').addEventListener('focusout', hideTip);

// ---------------- sign-in and loading ----------------
function gate(which, msg) {
  for (const k of ['Loading', 'Signin', 'Denied', 'Error']) $('gate' + k).hidden = k.toLowerCase() !== which;
  if (which === 'loading') $('loadingMsg').textContent = msg || 'Loading…';
  if (which === 'error') $('errorMsg').textContent = msg || '';
  $('emptyState').hidden = false; $('work').hidden = true;
  document.body.classList.add('gated'); $('menuPages').hidden = true;
}
function gateMsg(msg) { $('gateMsg').textContent = msg || ''; $('gateMsg').hidden = !msg; }

let googleReady = false;
function setupGoogle() {   // Google's script loads async; render its button once it's there
  if (googleReady || !window.google?.accounts?.id) return;
  googleReady = true;
  google.accounts.id.initialize({ client_id: auth.GOOGLE_CLIENT, callback: r => signedIn(auth.signInWithGoogle(r.credential)) });
  google.accounts.id.renderButton($('googleBtn'), { theme: 'outline', size: 'large', text: 'signin_with' });
}
function showSignin(msg) {
  gate('signin'); gateMsg(msg);
  $('menuWho').hidden = true; $('menuPages').hidden = true; $('dataStatus').textContent = '';
  setupGoogle();
  if (!googleReady) { const t = setInterval(() => { setupGoogle(); if (googleReady) clearInterval(t); }, 200); setTimeout(() => clearInterval(t), 15000); }
}
async function signedIn(sessionPromise) {
  gate('loading', 'Signing in…'); gateMsg('');
  try { start(await sessionPromise); }
  catch (e) { showSignin(e.message); }
}
async function start(token) {
  session = token;
  try {   // signing in for the timer page: back to it
    const back = sessionStorage.getItem('cyclingLibraryReturn'); sessionStorage.removeItem('cyclingLibraryReturn');
    if (/^timer\.html\?class=[0-9a-f]{32}$/.test(back || '')) return location.replace(back);
  } catch (e) {}
  let saved = null;
  gate('loading', 'Checking your sign-in…');
  $('who').textContent = auth.nameOf(token) ? `Signed in as ${auth.nameOf(token)}` : 'Signed in'; $('menuWho').hidden = false;
  try {
    const { data, tag, designer: designs, reviewer, power: rideList } = await auth.catalog(token, m => gate('loading', m));
    gate('loading', 'Getting the classes ready…');
    D = unpack(data); catalogTag = tag; ruleRows = rowAt = null; mayDesign = designs; $('zonesBtn').hidden = !reviewer; saved = rideList;
  } catch (e) {
    if (e.status === 401) return showSignin(e.body?.error === 'SIGNIN_EXPIRED' ? 'Your sign-in expired. Please sign in again.' : '');
    if (e.status === 403) {
      $('deniedName').textContent = e.body.name || 'Your account';
      $('deniedId').textContent = e.body.riderId || '';
      return gate('denied');
    }
    return gate('error', e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and try again.' : e.message);
  }
  $('dataStatus').textContent = `${fmt(D.n - D.removed)} classes tracked${D.newest ? ' · newest aired ' + dateFmt.format(new Date(D.newest * 1000)) : ''}`;
  $('emptyState').hidden = true; $('work').hidden = false;
  document.body.classList.remove('gated');
  $('menuPages').hidden = false;
  readHash();
  designer.start();
  power.fromHeader(saved);
  if (rides.hasSync()) designer.toRides(); else render();
  graphs = null; asked = false; loadGraphs();
}
async function signOut() { designer.forget(); rides.forget(); await auth.signOut(); location.reload(); }
$('signOutBtn').onclick = signOut;
$('deniedOut').onclick = async () => { await auth.signOut(); location.reload(); };   // keeps a sync that's waiting: it may be the other account's
$('retryBtn').onclick = () => { const t = auth.loadToken(); t ? start(t) : showSignin(); };
$('discordBtn').onclick = () => auth.discordStart();

// ---------------- the menu ----------------
function menu(open) { $('menu').hidden = !open; $('menuBtn').setAttribute('aria-expanded', open); }
$('menuBtn').onclick = () => menu($('menu').hidden);
document.addEventListener('click', e => { if (!e.target.closest('#menuBtn')) menu(false); }, true);   // a choice in it, or a tap anywhere else
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('menu').hidden) { menu(false); $('menuBtn').focus(); } });
$('menu').addEventListener('focusout', e => { if (e.relatedTarget && !e.relatedTarget.closest('#menu, #menuBtn')) menu(false); });
function go(where) { if (D && !$('work').hidden) ({ classes: designer.toClasses, challenges: designer.toList, rides: designer.toRides, zones: designer.toZones })[where](); }
$('menu').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
$('brand').addEventListener('click', e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go('classes'); });

// ---------------- help ----------------
// help.html holds the text (loaded the first time Help opens). A ? with data-help="h-…" opens Help at that topic;
// Help in the menu (data-help="") opens it with every topic collapsed. One topic open at a time.
let helpLoaded = null;
function loadHelp() {
  return helpLoaded || (helpLoaded = fetch('help.html?v=' + PAGE_VERSION).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(t => {
    const c = new DOMParser().parseFromString(t, 'text/html').getElementById('helpContent');
    $('helpBody').innerHTML = (c ? c.innerHTML : '<p class="muted">Help is unavailable right now.</p>') + `<p class="small muted pagever">Page version ${PAGE_VERSION}</p>`;
    $('helpBody').querySelectorAll('details').forEach(x => x.addEventListener('toggle', () => {
      if (x.open) $('helpBody').querySelectorAll('details[open]').forEach(o => { if (o !== x) o.open = false; });
    }));
  }).catch(() => { helpLoaded = null; $('helpBody').innerHTML = '<p class="muted">Couldn’t load help. Check your connection and try again.</p>'; }));
}
async function openHelp(id) {
  if (!$('helpView').open) $('helpView').showModal();
  await loadHelp();
  $('helpBody').querySelectorAll('details').forEach(d => { d.open = false; });
  const t = id && $('helpBody').querySelector('#' + CSS.escape(id));
  if (t) { t.open = true; t.scrollIntoView({ block: 'start' }); }
  else $('helpView').scrollTop = 0;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-help]');
  if (b) { e.preventDefault(); e.stopPropagation(); openHelp(b.dataset.help); return; }
  const a = e.target.closest('#helpBody a[href^="#h-"]');   // links between topics
  if (a) { e.preventDefault(); openHelp(a.getAttribute('href').slice(1)); }
}, true);
$('helpClose').onclick = () => $('helpView').close();
$('helpView').addEventListener('click', e => { if (e.target === $('helpView')) $('helpView').close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('filters').classList.contains('open') && !$('helpView').open) $('closeFilters').click(); });

// For the tests (tests/ui.mjs): the timing of the last filter pass.
window.__library = { last: () => R && { matched: R.matched.length, ms: R.ms }, version: PAGE_VERSION };

// ---------------- start ----------------
{
  const discord = auth.finishDiscord(), token = auth.loadToken();
  if (discord) signedIn(discord);
  else if (token) start(token);
  else showSignin();
}
