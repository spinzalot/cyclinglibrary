// A challenge's progress (FEATURES 21f; the look, 21j), laid out as RPZ Challenges' library grid and sourdoughrides.com's: a row per
// class length and a column per type, "5/9" in each tile; a tile, a row, a column or the corner picks the list beside it
// (25 at a time, Show done, Ridden | Aired). With one length or one type that grid is a single line, so instructors
// (first names) take its place; when several layouts say something, a switch picks between them, remembered per challenge.
// More than 7 columns, and more columns than rows: turned round, so the numbers stay readable. Types get short names
// there, explained under the grid. The circle before a class marks it done by hand (gray ✓; a synced ride is green).
const PREFS = 'cyclingLibraryProgress', STEP = 25;
const RPZ_ORDER = ['FTP', 'PZ', 'PZE', 'PZMax', 'PZR'];   // sourdoughrides.com's order; other types follow, biggest first
const SHORT = { PZMax: 'PZM', 'Low Impact': 'LI', Intervals: 'INT', Music: 'MUS', Theme: 'THM', Climb: 'CLB', Beginner: 'BEG', Groove: 'GRV',
  Progression: 'PRG', 'Live DJ': 'DJ', 'Pro Cyclist': 'PRO', 'Power Zone': 'PWR', Other: 'OTH' };
const MOST_COLS = 7;
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US');
const day = s => new Date(s * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Ridden, or marked by hand. */
const isDone = c => !!(c.rode || c.marked);
/** First names, with a last initial where two instructors share one ("Sam Y."); co-taught: "Ann & Bo". */
export function shortNames(names) {
  const first = n => n.includes(' & ') ? n.split(' & ').map(x => x.split(' ')[0]).join(' & ') : n.split(' ')[0] || 'Unknown', seen = {};
  for (const n of names) seen[first(n)] = (seen[first(n)] || 0) + 1;
  return new Map(names.map(n => { const f = first(n), last = n.includes(' & ') ? '' : n.split(' ').at(-1); return [n, seen[f] > 1 && last && last !== f ? `${f} ${last[0]}.` : f]; }));
}
/** Each type's short name for the grid: the ones above, else its initials or first three letters; a clash gets a number. */
export function shortTypes(types) {
  const used = new Set(), out = new Map(), take = (t, s) => { out.set(t, s); used.add(s); };
  for (const t of types) if (SHORT[t] || RPZ_ORDER.includes(t)) take(t, SHORT[t] || t);
  for (const t of types) {
    if (out.has(t)) continue;
    const words = t.split(/[^\p{L}\d]+/u).filter(Boolean), s = (words.length > 1 ? words.map(w => w[0]).join('').slice(0, 3) : t.slice(0, 3)).toUpperCase();
    let x = s, n = 2;
    while (used.has(x)) x = s.slice(0, 2) + n++;
    take(t, x);
  }
  return out;
}
// The three things a grid can have on its sides, and the layouts, in the order preferred.
const DIMS = ['min', 'type', 'ins'], VIEWS = { 'min-type': 'Length × type', 'ins-type': 'Instructor × type', 'ins-min': 'Instructor × length' };
/** items: [{id, title, ins, aired, min, type, gone, rode: [first, last] | null, marked}] → each side's values in order, and
 *  the layouts worth offering: both sides with more than one value; failing that, the one with the longest side. */
export function sidesOf(items) {
  const count = { min: new Map(), type: new Map(), ins: new Map() };
  for (const c of items) for (const d of DIMS) count[d].set(c[d], (count[d].get(c[d]) || 0) + 1);
  const rank = t => (RPZ_ORDER.indexOf(t) + 1) || 99, most = d => (a, b) => count[d].get(b) - count[d].get(a) || String(a).localeCompare(String(b));
  const values = { min: [...count.min.keys()].sort((a, b) => a - b), type: [...count.type.keys()].sort((a, b) => rank(a) - rank(b) || most('type')(a, b)), ins: [...count.ins.keys()].sort(most('ins')) };
  let views = Object.keys(VIEWS).filter(v => v.split('-').every(d => values[d].length > 1));
  if (!views.length) views = [Object.keys(VIEWS).reduce((a, b) => { const n = v => Math.max(...v.split('-').map(d => values[d].length)); return n(b) > n(a) ? b : a; })];
  return { values, views };
}
/** One layout: {rows, cols: the side's name, tiles: Map(JSON [row, col] → {n, done})}. */
export function gridOf(items, view, values) {
  let [rows, cols] = view.split('-');
  if (values[cols].length > MOST_COLS && values[cols].length > values[rows].length) [rows, cols] = [cols, rows];
  const tiles = new Map();
  for (const c of items) {
    const k = JSON.stringify([c[rows], c[cols]]), t = tiles.get(k) || { n: 0, done: 0 };
    t.n++; if (isDone(c)) t.done++;
    tiles.set(k, t);
  }
  return { rows, cols, tiles };
}

/** page: { esc, zones: { on(), set(on), html(i): a class's small graph or '', later(): fetch the ones from elsewhere }, link(id): the class on Peloton, mark(id, on): a promise, signedOut() } */
export function makeProgress(page) {
  const { esc } = page;
  let items = [], id = '', sides = null, view = '', short = null, types = null, picked = {}, recent = false, limit = STEP, note = null;   // picked: {min?, type?, ins?}; empty = every class; recent: the 📈 list
  let prefs = { showDone: false, by: 'ridden', asc: false, views: {} };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch (e) {}
  const keep = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (e) {} };
  const label = (d, v) => d === 'min' ? v : (d === 'ins' ? short : types).get(v);
  const spoken = (d, v) => d === 'min' ? v + ' min' : v === 'PZMax' ? 'PZM' : v || 'Unknown';
  const isPicked = c => Object.entries(picked).every(([d, v]) => c[d] === v);

  function drawGrid() {
    const { rows, cols, tiles } = gridOf(items, view, sides.values), n = Object.keys(picked).length, all = !n && !recent;
    const head = (d, v, scope) => {
      const done = items.every(c => c[d] !== v || isDone(c));
      return `<th scope="${scope}"${done ? ' class="full"' : ''}><button type="button" data-${d}="${esc(v)}" aria-pressed="${n === 1 && picked[d] === v}" aria-label="${esc(spoken(d, v))}${done ? ': all done' : ''}" title="${esc(spoken(d, v))}">${done ? '<span class="tick">✓</span>' : ''}${esc(label(d, v))}</button></th>`;
    };
    // The numbers are as big as the longest one lets them be in this many columns (styles.css works it out from these).
    const grid = $('vGrid'), across = sides.values[cols].length;
    grid.style.setProperty('--cols', across);
    grid.style.setProperty('--chars', Math.max(...[...tiles.values()].map(t => `${t.n}/${t.n}`.length)));
    $('vSplit').classList.toggle('wide', across > 8);
    grid.classList.toggle('names', rows === 'ins'); grid.classList.toggle('topnames', cols === 'ins');
    grid.innerHTML = `<thead><tr><th><button type="button" data-all aria-pressed="${all}" aria-label="All classes" title="All classes">${view.includes('min') ? 'min' : 'All'}</button></th>${sides.values[cols].map(v => head(cols, v, 'col')).join('')}</tr></thead><tbody>` +
      sides.values[rows].map(a => `<tr>${head(rows, a, 'row')}${sides.values[cols].map(b => {
        const x = tiles.get(JSON.stringify([a, b]));
        if (!x) return '<td class="none"><span aria-hidden="true">–</span></td>';
        const one = n === 2 && picked[rows] === a && picked[cols] === b, inside = n === 1 && (picked[rows] === a || picked[cols] === b);
        return `<td class="${x.done === x.n ? 'full ' : ''}${inside ? 'inside' : ''}"><button type="button" data-${rows}="${esc(a)}" data-${cols}="${esc(b)}" aria-pressed="${one}" aria-label="${esc(spoken(rows, a))} ${esc(spoken(cols, b))}: ${x.done} of ${x.n} done">${x.done}/${x.n}</button></td>`;
      }).join('')}</tr>`).join('') + '</tbody>';
    const told = view.includes('type') ? sides.values.type.filter(t => !RPZ_ORDER.includes(t)) : [];   // riders know the PZ ones
    fit();
    $('vKey').hidden = !told.length;
    $('vKey').innerHTML = told.map(t => `<span><b>${esc(types.get(t))}</b> ${esc(t)}</span>`).join(' · ');
    $('vViews').hidden = sides.views.length < 2;
    $('vViews').innerHTML = sides.views.map(v => `<button type="button" data-view="${v}" aria-pressed="${v === view}">${VIEWS[v]}</button>`).join('');
  }
  // Two pixels of leeway: browsers round a table's columns up.
  const fit = () => { const g = $('vGrid').parentElement; g.classList.toggle('scrolls', g.scrollWidth - g.clientWidth > 2); };
  new ResizeObserver(fit).observe($('vGrid').parentElement);
  function drawList() {
    const all = items.filter(c => isPicked(c) && (!recent || isDone(c))), done = all.filter(isDone).length, left = all.length - done;
    const by = recent ? 'ridden' : prefs.showDone ? prefs.by : 'aired', dir = prefs.asc && !recent ? -1 : 1;
    const list = all.filter(c => recent || prefs.showDone || !isDone(c)).sort((a, b) =>
      (by === 'ridden' && (isDone(b) - isDone(a) || !!b.rode - !!a.rode || (a.rode && dir * (b.rode[1] - a.rode[1])))) || dir * (b.aired - a.aired) || (a.id < b.id ? -1 : 1));
    $('vPicked').textContent = recent ? 'Done, last ridden first' : !Object.keys(picked).length ? 'Classes' : ['ins', 'min', 'type'].filter(d => d in picked).map(d => spoken(d, picked[d])).join(' ');
    $('vCounts').innerHTML = recent ? `<b class="ok">${fmt(done)} ✓</b>` : !left ? `<b class="ok">All ${fmt(done)} ✓</b> 🎉` : (done ? `<b class="ok">${fmt(done)} ✓</b> · ` : '') + (left === 1 ? 'Just 1 left!' : `${fmt(left)} left!`);
    $('vShowDone').checked = prefs.showDone; $('vShowDone').closest('label').hidden = !done || recent;
    $('vSort').hidden = recent;
    for (const b of $('vSort').children) {
      const on = b.dataset.by === by;
      b.setAttribute('aria-pressed', on);
      b.textContent = (b.dataset.by === 'ridden' ? 'Ridden' : 'Aired') + (on ? (prefs.asc ? ' ↑' : ' ↓') : '');
      b.disabled = b.dataset.by === 'ridden' && !prefs.showDone;
      b.title = b.disabled ? 'Tick Show done to sort by when you rode' : '';
    }
    $('vList').innerHTML = list.slice(0, limit).map(c => `<li${isDone(c) ? ' class="done"' : ''}><div class="title">${c.rode ? '<span class="mk ok" title="From your synced rides">✓</span>' : `<button type="button" class="mk" data-id="${c.id}" aria-pressed="${!!c.marked}" aria-label="${c.marked ? 'Marked done by hand: tap to undo' : 'Mark done'}: ${esc(c.title)}, ${esc(c.ins)}, ${day(c.aired)}"><i>${c.marked ? '✓' : ''}</i></button>`}<span>${esc(c.title)}</span></div>
      <p class="muted">${esc(c.ins)} · ${c.min} min · ${esc(spoken('type', c.type))} · Aired ${day(c.aired)}${c.tss >= 0 ? ` · TSS\u00a0${c.tss}` : ''}${c.gone ? ' · removed by Peloton' : ''}${c.rode ? ` · Ridden ${day(c.rode[1])}${day(c.rode[0]) !== day(c.rode[1]) ? `, first ${day(c.rode[0])}` : ''}` : c.marked ? ' · marked done by you' : ''}</p>
      ${page.zones.html(c.i)}<a class="btn" href="${page.link(c.id)}" target="_blank" rel="noopener" aria-label="${esc(c.title)} on Peloton">Peloton</a>${c.timer ? ` <a class="btn" href="${esc(c.timer)}" target="_blank" rel="noopener" aria-label="Timer for ${esc(c.title)}">Timer</a>` : ''} ${page.graph(c.id, c.title)}</li>`).join('') ||
      '<li class="muted">All done here! 🎉</li>';
    $('vZones').checked = page.zones.on(); page.zones.later();
    $('vMore').hidden = list.length <= limit;
    $('vMore').textContent = `Show more (${fmt(list.length - limit)} more)`;
  }
  function drawTop() {
    const done = items.filter(isDone).length, n = items.length;
    $('vDone').textContent = `${fmt(done)}/${fmt(n)}`;
    $('vOf').textContent = `(${n ? Math.floor(done / n * 100) : 0}%)`;   // rounded down: 100% only when complete
    $('vToGo').textContent = (n - done ? `${fmt(n - done)} to go.` : 'All done! 🎉') + ' Tap a cell, row or column to see its classes.';
    if (!done) recent = false;
    $('vRecentBox').hidden = !done; $('vRecent').setAttribute('aria-pressed', recent);
    $('vBar').max = n || 1; $('vBar').value = done;
    $('vNone').hidden = items.some(c => c.rode);
    $('vNote').hidden = !note;
    if (note) { $('vNote').className = 'dnote' + (note.bad ? ' bad' : ''); $('vNote').innerHTML = esc(note.text) + (note.undo ? ' <button type="button" class="linkbtn">Undo</button>' : ''); }
  }
  function pick(what, done = false) { picked = what; recent = done; $('vSoon').hidden = true; limit = STEP; note = null; drawTop(); drawGrid(); drawList(); }
  // Shown at once, put back if the Worker says no. One call at a time, so quick taps are stored in the order made.
  let queue = Promise.resolve();
  function mark(c, on) {
    const redraw = () => { if (items.includes(c)) { drawTop(); drawGrid(); drawList(); } };
    c.marked = on;
    note = { text: `${on ? 'Marked done' : 'Mark taken off'}: ${c.title}, ${c.ins}.`, undo: on && c };
    redraw();
    queue = queue.then(() => page.mark(c.id, on)).catch(e => {
      if (e.status === 401) return page.signedOut();
      c.marked = !on;
      note = { bad: true, text: `Couldn’t save that: ${e instanceof TypeError ? 'no connection to the server.' : e.message} ${c.title} is back as it was.` };
      redraw();
    });
  }
  $('vList').addEventListener('click', e => {
    const b = e.target.closest('button.mk'), c = b && items.find(x => x.id === b.dataset.id); if (!c) return;
    const at = [...$('vList').children].indexOf(b.closest('li'));
    mark(c, !c.marked);
    ($('vList').querySelector(`button.mk[data-id="${c.id}"]`) || $('vList').children[at]?.querySelector('button.mk'))?.focus({ preventScroll: true });
  });
  $('vNote').addEventListener('click', e => { if (e.target.closest('button') && note?.undo) mark(note.undo, false); });

  $('vGrid').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const what = {};
    for (const d of DIMS) if (b.dataset[d] !== undefined) what[d] = d === 'min' ? Number(b.dataset.min) : b.dataset[d];
    pick(what);
    [...$('vGrid').querySelectorAll('button')].find(x => DIMS.every(d => x.dataset[d] === b.dataset[d]))?.focus({ preventScroll: true });
    toSide();
  });
  function toSide() {   // on a phone the list is below the grid
    if (matchMedia('(max-width: 820px)').matches) $('vSide').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  $('vRecent').onclick = () => { pick({}, !recent); if (recent) toSide(); };
  $('vBuddies').onclick = () => { $('vSoon').hidden = !$('vSoon').hidden; };
  $('vViews').addEventListener('click', e => {
    const v = e.target.closest('button')?.dataset.view; if (!v || v === view) return;
    view = v; prefs.views = { ...prefs.views, [id]: v }; keep();
    pick({});
    $('vViews').querySelector(`[data-view="${v}"]`).focus({ preventScroll: true });
  });
  $('vZones').addEventListener('change', () => page.zones.set($('vZones').checked));
  $('vShowDone').addEventListener('change', () => { prefs.showDone = $('vShowDone').checked; keep(); limit = STEP; drawList(); });
  $('vSort').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.getAttribute('aria-pressed') === 'true') prefs.asc = !prefs.asc; else { prefs.by = b.dataset.by; prefs.asc = false; }
    keep(); drawList();
  });
  $('vMore').onclick = () => { limit += STEP; drawList(); };

  return {
    redraw() { drawList(); },
    /** Draws a challenge; a different one (or none before) starts with every class picked. */
    show(challenge, name, list) {
      items = list; id = challenge; sides = sidesOf(items); short = shortNames(sides.values.ins); types = shortTypes(sides.values.type);
      view = sides.views.includes(prefs.views?.[id]) ? prefs.views[id] : sides.views[0];
      $('vName').textContent = name;
      const who = sides.values.ins;
      $('vAbout').textContent = `${who.length === 1 ? who[0] : 'Several instructors'} · ${fmt(items.length)} ${items.length === 1 ? 'class' : 'classes'}`;
      pick({});
    },
  };
}
