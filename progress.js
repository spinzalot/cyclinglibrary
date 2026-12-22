// A challenge's progress (FEATURES 21f), laid out as RPZ Challenges' library grid: a row per class length and a column
// per type, "5/9" in each tile; a tile, a row, a column or the corner picks the list beside it (25 at a time, Show done,
// Ridden | Aired). A challenge with more types than lengths is turned round, types down the side: few narrow columns
// fit a phone, and long type names get the room.
const PREFS = 'cyclingLibraryProgress', STEP = 25;
const RPZ_ORDER = ['PZR', 'PZE', 'PZ', 'PZMax', 'FTP'];   // the beta's order; other types follow, biggest first
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US');
const day = s => new Date(s * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** items: [{id, title, ins, aired, min, type, gone, rode: [first, last] | null}] → {rows, cols, turned, tiles: Map('min|type' → {n, done})} */
export function gridOf(items) {
  const count = {}, tiles = new Map();
  for (const c of items) {
    count[c.type] = (count[c.type] || 0) + 1;
    const k = c.min + '|' + c.type, t = tiles.get(k) || { n: 0, done: 0 };
    t.n++; if (c.rode) t.done++;
    tiles.set(k, t);
  }
  const rank = t => (RPZ_ORDER.indexOf(t) + 1) || 99;
  const types = Object.keys(count).sort((a, b) => rank(a) - rank(b) || count[b] - count[a] || a.localeCompare(b));
  const lens = [...new Set(items.map(c => c.min))].sort((a, b) => a - b), turned = types.length > lens.length;
  return { rows: turned ? types : lens, cols: turned ? lens : types, turned, tiles };
}

/** page: { esc, link(id): the class on Peloton } */
export function makeProgress(page) {
  const { esc } = page;
  let items = [], grid = null, min = null, type = null, limit = STEP;   // min, type: what's picked; both null = every class
  let prefs = { showDone: false, by: 'ridden', asc: false };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch (e) {}
  const keep = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (e) {} };
  const minName = m => m + 'm';

  function drawGrid() {
    const { rows, cols, turned, tiles } = grid, name = (v, isType) => isType ? esc(v) : minName(v);
    const full = f => items.every(c => !f(c) || c.rode);
    const head = (v, isType, scope) => {
      const on = isType ? type === v && min === null : min === v && type === null, done = full(c => (isType ? c.type : c.min) === v);
      return `<th scope="${scope}"${done ? ' class="full"' : ''}><button type="button" data-${isType ? 'type' : 'min'}="${esc(v)}" aria-pressed="${on}">${name(v, isType)}${done ? '<span class="tick"> ✓</span>' : ''}</button></th>`;
    };
    $('vGrid').classList.toggle('turned', turned);
    $('vGrid').innerHTML = `<thead><tr><th><button type="button" data-all aria-pressed="${min === null && type === null}">All</button></th>${cols.map(v => head(v, !turned, 'col')).join('')}</tr></thead><tbody>` +
      rows.map(r => `<tr>${head(r, turned, 'row')}${cols.map(c => {
        const [m, t] = turned ? [c, r] : [r, c], x = tiles.get(m + '|' + t);
        if (!x) return '<td class="none"></td>';
        const one = min === m && type === t, inside = !one && (min === null || min === m) && (type === null || type === t);
        return `<td class="${x.done === x.n ? 'full ' : ''}${inside ? 'inside' : ''}"><button type="button" data-min="${m}" data-type="${esc(t)}" aria-pressed="${one}" aria-label="${m} min ${esc(t)}: ${x.done} of ${x.n} done">${x.done}/${x.n}</button></td>`;
      }).join('')}</tr>`).join('') + '</tbody>';
  }
  function drawList() {
    const all = items.filter(c => (min === null || c.min === min) && (type === null || c.type === type)), done = all.filter(c => c.rode).length, left = all.length - done;
    const by = prefs.showDone ? prefs.by : 'aired', dir = prefs.asc ? -1 : 1;
    const list = all.filter(c => prefs.showDone || !c.rode).sort((a, b) =>
      (by === 'ridden' && (!!b.rode - !!a.rode || (a.rode && dir * (b.rode[1] - a.rode[1])))) || dir * (b.aired - a.aired) || (a.id < b.id ? -1 : 1));
    $('vPicked').textContent = min === null && type === null ? 'All classes' : [min !== null && minName(min), type].filter(Boolean).join(' ');
    $('vCounts').innerHTML = !left ? `<b class="ok">All ${fmt(done)} ✓</b> 🎉` : (done ? `<b class="ok">${fmt(done)} ✓</b> · ` : '') + (left === 1 ? 'Just 1 left!' : `${fmt(left)} left!`);
    $('vShowDone').checked = prefs.showDone; $('vShowDone').closest('label').hidden = !done;
    for (const b of $('vSort').children) {
      const on = b.dataset.by === by;
      b.setAttribute('aria-pressed', on);
      b.textContent = (b.dataset.by === 'ridden' ? 'Ridden' : 'Aired') + (on ? (prefs.asc ? ' ↑' : ' ↓') : '');
      b.disabled = b.dataset.by === 'ridden' && !prefs.showDone;
      b.title = b.disabled ? 'Tick Show done to sort by when you rode' : '';
    }
    $('vList').innerHTML = list.slice(0, limit).map(c => `<li${c.rode ? ' class="done"' : ''}><a href="${page.link(c.id)}" target="_blank" rel="noopener">${c.rode ? '✓ ' : ''}${esc(c.title)}</a>
      <span class="small muted">${esc(c.ins)} · Aired ${day(c.aired)}${c.gone ? ' · removed by Peloton' : ''}${c.rode ? ` · <b class="ok">Ridden ${day(c.rode[1])}</b>${day(c.rode[0]) !== day(c.rode[1]) ? `, first ${day(c.rode[0])}` : ''}` : ''}</span></li>`).join('') ||
      '<li class="muted">All done here! 🎉</li>';
    $('vMore').hidden = list.length <= limit;
    $('vMore').textContent = `Show more (${fmt(list.length - limit)} more)`;
  }
  function pick(m, t) { min = m; type = t; limit = STEP; drawGrid(); drawList(); }

  $('vGrid').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const m = b.dataset.min === undefined ? null : Number(b.dataset.min), t = b.dataset.type ?? null;
    pick(m, t);
    [...$('vGrid').querySelectorAll('button')].find(x => (x.dataset.min ?? null) === (b.dataset.min ?? null) && (x.dataset.type ?? null) === t)?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 820px)').matches) $('vSide').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  $('vShowDone').addEventListener('change', () => { prefs.showDone = $('vShowDone').checked; keep(); limit = STEP; drawList(); });
  $('vSort').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.getAttribute('aria-pressed') === 'true') prefs.asc = !prefs.asc; else { prefs.by = b.dataset.by; prefs.asc = false; }
    keep(); drawList();
  });
  $('vMore').onclick = () => { limit += STEP; drawList(); };

  return {
    /** Draws a challenge; a different one (or none before) starts with every class picked. */
    show(name, list) {
      items = list; grid = gridOf(items);
      const done = items.filter(c => c.rode).length, n = items.length;
      $('vName').textContent = name;
      $('vDone').textContent = `${fmt(done)}/${fmt(n)}`;
      $('vOf').textContent = `(${n ? Math.floor(done / n * 100) : 0}%) · ${fmt(n - done)} to go`;   // rounded down: 100% only when complete
      $('vBar').max = n || 1; $('vBar').value = done;
      $('vNone').hidden = done > 0;
      pick(null, null);
    },
  };
}
