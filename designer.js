// The challenge designer (FEATURES 21c; rpz-worker docs/library/LIBRARY.md section 9): a panel over the class list.
// The page's own filters are the rule editor: set them, then "Add these filters as a rule". Each class in the list
// gets a button to add it or take it out by hand. The count is worked out here, over the whole catalog, with the
// same code the weekly refresh uses (challenge-rules.js); a save sends the definition and the classes it gives.
// Every tester gets the panel too (21f): the list, a challenge's progress with their rides, and My rides (rides.js);
// only designers get New challenge and Edit.
import { resolve, ruleTest, checkDefinition, MAX_CLASSES } from './challenge-rules.js?v=2026-12-22.1';

const DRAFT_KEY = 'cyclingLibraryDraft';
const $ = id => document.getElementById(id);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * page: { esc, api(method, path, body), tag(), classes(): every class as challenge-rules.js takes it plus `purged`,
 *   index(id): its place in the catalog, getFilters(): the filters in use as a rule, setFilters(rule | null), words(rule): [text],
 *   render(): draw the page again, mayDesign(), rides: rides.js's panel }
 */
export function makeDesigner(page) {
  const { esc } = page;
  let open = false, list = null, draft = null, busy = false;
  let set = new Set(), byRule = [], live = 0, scope = 'all', editing = -1, note = null;   // note: {text, bad, action, label}
  let view = null, onRides = false;   // view: a challenge's progress {id, name, live: [ids], gone: [ids], rode: Map(id → [first, last]), show}

  // ---------- the draft: { id, base, name, rules, adds: Set, removes: Set, dirty } ----------
  const definition = () => ({ v: 1, rules: draft.rules, adds: [...draft.adds], removes: [...draft.removes] });
  function store() {   // kept in the browser until saved or discarded, so a reload or a closed tab loses nothing
    try {
      if (draft?.dirty) localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, adds: [...draft.adds], removes: [...draft.removes] }));
      else localStorage.removeItem(DRAFT_KEY);
    } catch (e) {}
  }
  function work() {
    const all = page.classes(), def = definition(), now = resolve(def, all.filter(c => !c.purged));
    set = resolve(def, all).ids;                    // what a save sends: classes Peloton has removed too
    live = now.ids.size; byRule = now.byRule;       // what's shown counts only those still there
  }
  function changed() { draft.dirty = true; note = null; work(); store(); page.render(); }
  function begin(d) {
    draft = { id: null, base: null, name: '', rules: [], dirty: false, ...d, adds: new Set(d.adds || []), removes: new Set(d.removes || []) };
    editing = -1; scope = draft.rules.length || draft.adds.size ? 'in' : 'all';
    work();
  }
  function restore() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY));
      if (!d) return;
      if (d.rules.length || d.adds.length) checkDefinition({ v: 1, rules: d.rules, adds: d.adds, removes: d.removes });
      open = true; begin({ ...d, dirty: true });
      note = { text: 'Your unsaved changes are back.' };
    } catch (e) { try { localStorage.removeItem(DRAFT_KEY); } catch (x) {} }
  }

  // ---------- the Worker ----------
  async function call(fn) {
    if (busy) return;
    busy = true; draw();
    try { await fn(); }
    catch (e) {
      if (e.status === 401) { busy = false; return page.signedOut(); }
      const b = e.body || {};
      note = { bad: true, text: e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and try again.' : e.message,
        ...(b.reload ? { action: 'reload', label: 'Reload' } : b.stale ? { action: 'theirs', label: 'Open the newer one (drops your changes)' } : {}) };
    }
    busy = false;
    page.render();
  }
  const loadList = () => call(async () => { list = (await page.api('GET', '/challenges')).challenges; });
  /** A challenge's progress. Classes Peloton removed count only when ridden, so a ride never disappears. */
  const openView = id => call(async () => {
    const p = await page.api('GET', `/challenges/${id}/progress`), rode = new Map(p.rides.map(([c, a, b]) => [c, [a, b]]));
    const all = page.classes(), known = p.classes.filter(c => page.index(c) !== undefined), gone = known.filter(c => all[page.index(c)].purged);
    view = { id: p.challenge.id, name: p.challenge.name, live: known.filter(c => !all[page.index(c)].purged), gone, rode, show: view?.id === id ? view.show : 'all' };
    note = null;
    page.setFilters(null);
  });
  const total = () => view.live.length + view.gone.filter(c => view.rode.has(c)).length;
  const openOne = id => call(async () => {
    const { challenge: c } = await page.api('GET', '/challenges/' + id);
    view = null;
    begin({ id: c.id, base: c.version, name: c.name, ...c.definition });
    page.setFilters(null);
    note = live !== c.classCount ? { text: `Last saved or refreshed with ${plural(c.classCount, 'class', 'classes')}; its rules give ${live.toLocaleString('en-US')} now.` } : null;
    store();
  });
  const save = () => call(async () => {
    const bad = m => { throw Object.assign(new Error(m), { status: 0 }); };
    if (!draft.name.trim()) { $('dName').focus(); bad('Give the challenge a name first.'); }
    if (set.size > MAX_CLASSES) bad(`A challenge can have up to ${MAX_CLASSES.toLocaleString('en-US')} classes. Narrow its rules.`);
    const body = { name: draft.name.trim(), definition: checkDefinition(definition()), ids: [...set], tag: page.tag() };
    const { challenge: c } = draft.id ? await page.api('PUT', '/challenges/' + draft.id, { ...body, baseVersion: draft.base }) : await page.api('POST', '/challenges', body);
    Object.assign(draft, { id: c.id, base: c.version, name: c.name, dirty: false });
    list = null; store();
    note = c.classCount === live ? { text: `Saved: ${plural(live, 'class', 'classes')}.` }
      : { bad: true, text: `Saved, but the server counted ${plural(c.classCount, 'class', 'classes')} and this page ${live.toLocaleString('en-US')}. Tell Jim.` };
  });

  // ---------- drawing ----------
  function rulesHtml() {
    if (!draft.rules.length) return '<p class="muted small">No rules yet. Set the filters as you would to browse, then add them as a rule. New classes that match join by themselves at each weekly refresh.</p>';
    return '<ol class="rules">' + draft.rules.map((r, i) => `<li class="rule${i === editing ? ' on' : ''}"><span class="rw">${page.words(r).map(esc).join(' · ')}</span>
      <span class="muted num">${plural(byRule[i], 'class', 'classes')}</span>
      <button type="button" class="linkbtn" data-d="edit" data-i="${i}" aria-label="Edit rule ${i + 1}">Edit</button><button type="button" class="linkbtn" data-d="drop" data-i="${i}" aria-label="Remove rule ${i + 1}">Remove</button></li>`).join('') + '</ol>' +
      (draft.rules.length > 1 ? '<p class="muted small">A class is in when it matches any one of the rules.</p>' : '');
  }
  function draw() {
    const el = $('designer');
    el.hidden = !open; $('challengesBtn').setAttribute('aria-expanded', open);
    document.body.classList.toggle('designing', !!(open && (draft || view)));
    $('dMini').hidden = !(open && (draft || view));
    if (!open) return;
    $('dList').hidden = !!(draft || view || onRides); $('dEdit').hidden = !draft; $('dView').hidden = !view; $('ridesView').hidden = !onRides;
    $('dNew').hidden = !page.mayDesign();
    $('dNote').hidden = !note;
    if (note) {
      $('dNote').className = 'dnote' + (note.bad ? ' bad' : '');
      $('dNote').innerHTML = esc(note.text) + (note.action ? ` <button type="button" class="linkbtn" data-d="${note.action}">${esc(note.label)}</button>` : '');
    }
    if (onRides) return page.rides.draw();
    if (view) {
      const n = total(), done = view.rode.size;
      $('vName').textContent = view.name;
      $('vDone').textContent = done.toLocaleString('en-US');
      $('vOf').textContent = `of ${plural(n, 'class', 'classes')} done` + (n ? ` · ${done && done < n ? Math.min(99, Math.max(1, Math.round(done / n * 100))) : done ? 100 : 0}%` : '');
      $('vBar').max = n || 1; $('vBar').value = done;
      $('vNone').hidden = done > 0;
      $('vEdit').hidden = !page.mayDesign();
      $('dMini').textContent = `Done: ${done.toLocaleString('en-US')} of ${n.toLocaleString('en-US')}`;
      for (const b of $('vShow').children) b.setAttribute('aria-pressed', b.dataset.show === view.show);
      for (const id of ['vEdit', 'vBack']) $(id).disabled = busy;
      return;
    }
    if (!draft) {
      $('dItems').innerHTML = !list ? `<p class="muted small">${busy ? 'Loading…' : 'Not loaded. <button type="button" class="linkbtn" data-d="again">Try again</button>'}</p>`
        : list.map(c => `<button type="button" class="ditem" data-d="open" data-id="${esc(c.id)}"${busy ? ' disabled' : ''}><b>${esc(c.name)}</b><span class="muted small">${plural(c.classCount, 'class', 'classes')}${page.mayDesign() ? ` · saved by ${esc(c.savedName || 'someone')}, ${esc(new Date(c.savedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}` : ''}</span></button>`).join('')
          || '<p class="muted small">No challenges yet.</p>';
      return;
    }
    if (document.activeElement !== $('dName')) $('dName').value = draft.name;
    $('dCount').textContent = live.toLocaleString('en-US'); $('dWord').textContent = live === 1 ? 'class' : 'classes';
    $('dMini').textContent = `Challenge: ${plural(live, 'class', 'classes')}`;
    $('dParts').textContent = [draft.adds.size && `${draft.adds.size} added by hand`, draft.removes.size && `${draft.removes.size} removed by hand`,
      set.size > live && `plus ${set.size - live} Peloton has removed`].filter(Boolean).join(' · ');
    $('dRules').innerHTML = rulesHtml();
    const now = page.getFilters(), some = Object.keys(now).length > 0;
    let more = 0;
    if (some) { const t = ruleTest(now); for (const c of page.classes()) if (!c.purged && t(c) && !set.has(c.id)) more++; }
    $('dAdd').textContent = editing >= 0 ? `Update rule ${editing + 1} with these filters` : 'Add these filters as a rule';
    $('dAdd').disabled = !some;
    $('dStop').hidden = editing < 0;
    $('dHint').textContent = !some ? 'No filters are set.' : editing >= 0 ? '' : more ? `Brings in ${plural(more, 'more class', 'more classes')}.` : 'Brings in nothing new for now.';
    for (const b of $('dScope').children) b.setAttribute('aria-pressed', b.dataset.scope === scope);
    $('dSave').disabled = busy || !draft.dirty; $('dSave').textContent = busy ? 'Working…' : 'Save';
    $('dClose').textContent = draft.dirty ? 'Discard changes' : 'All challenges';
    $('dClose').disabled = busy;
  }

  // ---------- events ----------
  $('challengesBtn').onclick = () => {
    open = !open; note = null;
    page.render();
    if (open) { scrollTo(0, 0); if (!draft && !view && !onRides && !list) loadList(); }
  };
  function toList() {
    view = null; onRides = false; note = null;
    if (!draft && page.mayDesign()) restore();   // an unsaved draft a sync arrived over
    page.setFilters(null); page.render();
    if (!list) loadList();
  }
  function toRides() { open = true; view = null; onRides = true; note = null; page.render(); page.rides.open(); }
  $('vBack').onclick = $('rBack').onclick = toList;
  $('dRides').onclick = $('vSync').onclick = toRides;
  $('vEdit').onclick = () => openOne(view.id);
  $('vShow').addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b) { view.show = b.dataset.show; page.render(); } });
  $('dNew').onclick = () => { begin({}); note = null; page.render(); $('dName').focus(); };
  $('dName').addEventListener('input', () => { draft.name = $('dName').value.slice(0, 80); draft.dirty = true; store(); draw(); });
  $('dAdd').onclick = () => {
    let rule;
    try { [rule] = checkDefinition({ v: 1, rules: editing >= 0 ? [page.getFilters()] : [page.getFilters(), ...draft.rules] }).rules; }
    catch (e) { note = { bad: true, text: e.message }; return draw(); }
    if (editing >= 0) draft.rules[editing] = rule; else draft.rules.push(rule);
    editing = -1; scope = 'in';
    page.setFilters(null);
    changed();
  };
  $('dStop').onclick = () => { editing = -1; page.setFilters(null); page.render(); };
  $('dScope').addEventListener('click', e => { const b = e.target.closest('[data-scope]'); if (b) { scope = b.dataset.scope; page.render(); } });
  $('dSave').onclick = save;
  function close() {
    draft = null; note = null; editing = -1; scope = 'all'; store();
    page.setFilters(null); page.render();
    if (!list) loadList();
  }
  $('dClose').onclick = () => { if (!draft.dirty || confirm('Discard your unsaved changes to this challenge?')) close(); };
  $('designer').addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (!b || busy) return;
    const i = Number(b.dataset.i);
    if (b.dataset.d === 'open') openView(b.dataset.id);
    else if (b.dataset.d === 'again') loadList();
    else if (b.dataset.d === 'reload') location.reload();
    else if (b.dataset.d === 'theirs') openOne(draft.id);
    else if (b.dataset.d === 'edit') { editing = i; scope = 'all'; page.setFilters(draft.rules[i]); page.render(); }
    else if (b.dataset.d === 'drop') {
      draft.rules.splice(i, 1);
      if (editing >= 0) { editing = -1; page.setFilters(null); }
      changed();
    }
  });
  $('list').addEventListener('click', e => {
    const b = e.target.closest('.pick'); if (!b || !draft) return;
    const c = page.classes()[Number(b.dataset.c)], id = c.id;
    if (set.has(id)) { draft.adds.delete(id); if (draft.rules.some(r => ruleTest(r)(c))) draft.removes.add(id); }
    else if (!draft.removes.delete(id)) draft.adds.add(id);
    changed();
    document.querySelector(`#list .pick[data-c="${b.dataset.c}"]`)?.focus({ preventScroll: true });
  });

  return {
    draw,
    start() { if (page.mayDesign()) restore(); },
    toRides() { draft = null; toRides(); },
    forget() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) {} },
    /** While a challenge is open: which classes the list may show (null = all), and each row's button. */
    mask() {
      if (open && view) {   // 2: shown even though Peloton removed it (a class you rode)
        const m = new Uint8Array(page.classes().length), want = c => view.show === 'all' || (view.show === 'done') === view.rode.has(c);
        for (const c of view.live) if (want(c)) m[page.index(c)] = 1;
        for (const c of view.gone) if (want(c)) m[page.index(c)] = view.rode.has(c) ? 2 : 1;
        return m;
      }
      if (!open || !draft || scope === 'all') return null;
      const ids = scope === 'in' ? [...set] : [...draft.adds, ...draft.removes], m = new Uint8Array(page.classes().length);
      for (const id of ids) { const i = page.index(id); if (i !== undefined) m[i] = 1; }
      return m;
    },
    pick(i, id, title) {
      if (open && view) {
        const r = view.rode.get(id); if (!r) return '<span class="rode todo">To do</span>';
        const day = s => new Date(s * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        return `<span class="rode"${day(r[0]) !== day(r[1]) ? ` title="First ridden ${day(r[0])}, last ${day(r[1])}"` : ''}>✓ ${day(r[1])}</span>`;
      }
      if (!open || !draft) return '';
      const isIn = set.has(id), text = isIn ? (draft.adds.has(id) ? '✓ Added' : '✓ In') : draft.removes.has(id) ? 'Removed' : '+ Add';
      return `<button type="button" class="pick${isIn ? ' in' : ''}" data-c="${i}" aria-pressed="${isIn}" aria-label="${isIn ? 'Take out' : 'Add'} ${esc(title)}">${text}</button>`;
    },
  };
}
