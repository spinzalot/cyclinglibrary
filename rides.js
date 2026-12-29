// My rides (FEATURES 21f; rpz-worker docs/library/LIBRARY.md section 10): the Library Sync bookmark's hand-off, the
// workouts file, what's stored, and deleting it. A sync arrives in the address (#ls=…), which browsers never send
// anywhere; it's kept in this browser until the Worker has saved it, so signing in or a lost connection loses nothing.
import { LIBRARY_SYNC } from './bookmark.js?v=2026-12-29.1';
import { IPHONE, makeTour, openPeloton, pelotonAddress } from './tour.js?v=2026-12-29.1';
import { takeMaxHr } from './power.js?v=2026-12-29.1';
import { matchCsv } from './csv.js?v=2026-12-29.1';

const WAITING = 'cyclingLibraryRides', NAME = 'cyclingLibraryPeloton', PART = 2000;   // the Worker takes 2,000 classes a call
const $ = id => document.getElementById(id);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const classes = n => plural(n, 'class', 'classes');
// The Library Sync Shortcut's iCloud link (tools/library-sync-shortcut.txt is its code). Each re-share makes a new one.
// Empty = iPhones are offered the workouts file only.
const SHORTCUT = 'https://www.icloud.com/shortcuts/e289e9ad317246f887a49dfd1521633a';

let waiting = null;   // the hand-off's text, also in localStorage
try { waiting = localStorage.getItem(WAITING); } catch (e) {}
/** Takes a sync out of the address, first thing (before the filters read it, or a sign-in leaves the page). */
export function takeSync() {
  if (!location.hash.startsWith('#ls=')) return;
  waiting = location.hash.slice(1);
  try { localStorage.setItem(WAITING, waiting); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
}
function dropWaiting() { waiting = null; try { localStorage.removeItem(WAITING); } catch (e) {} }

async function unpacked(t) {
  const bytes = Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
}
/**
 * {rides, full, name, skipped, v, traces, maxHr} from the hand-off; throws when it can't be read. v 1 = a Library Sync from before Dec 26,
 * without power. traces: the newest 5 rides' power ([] when there is none, or it can't be read: the rides still count).
 */
export async function readSync(text) {
  const p = new URLSearchParams(text.replace(/\+/g, '%2B'));
  const rides = await unpacked(p.get('ls'));
  let traces = [];
  try { if (p.get('pw')) traces = await unpacked(p.get('pw')); } catch (e) {}
  if (!Array.isArray(rides) || rides.length > 50000 || !rides.every(r => Array.isArray(r) && r.length === 3 && /^[0-9a-f]{32}$/.test(r[0]))) throw new Error('shape');
  return { rides, full: p.get('f') === '1', name: (p.get('u') || '').slice(0, 60), skipped: Number(p.get('k')) || 0,
    v: Number(p.get('v')) || 1, traces: Array.isArray(traces) ? traces.slice(0, 5) : [], maxHr: Number(p.get('mhr')) || 0 };
}

/** page: { esc, api(method, path, body), signedOut(), forgetProgress(), power (power.js), about(classId): {title, ins} or null, rider(): my rider id, classes(): [{id, title, ins, aired, min}], render() } */
export function makeRides(page) {
  const { esc, power } = page;
  let traces = null, maxHr = 0, oldSync = false;   // the last sync's power, kept until the page closes in case saving is turned on now; oldSync: it was a Library Sync that reads none
  let me = null, busy = '', note = null, sync = null, left = null, loadFailed = false;   // me: {count, syncedAt, power: saving it?}; sync: a hand-off to confirm; left: a file's unmatched rides

  const knownName = () => { try { const k = JSON.parse(localStorage.getItem(NAME)); return k?.rider === page.rider() ? k.name : null; } catch (e) { return null; } };
  const keepName = name => { try { localStorage.setItem(NAME, JSON.stringify({ rider: page.rider(), name })); } catch (e) {} };

  async function call(what, fn) {
    if (busy) return;
    busy = what; draw();
    try { await fn(); }
    catch (e) {
      if (e.status === 401) { busy = ''; return page.signedOut(); }
      note = { bad: true, text: e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and try again.' : e.message, ...(waiting ? { action: 'retry', label: 'Try again' } : {}) };
    }
    busy = ''; draw();
  }
  const load = () => call('Loading…', async () => { loadFailed = true; me = await page.api('GET', '/rides'); loadFailed = false; });
  /** Sends the rides in parts. {had: any stored before, changed: new or ridden again}. */
  async function send(rides) {
    let had = null, changed = 0, now = null;
    for (let i = 0; i === 0 || i < rides.length; i += PART) {
      const r = await page.api('POST', '/rides', { rides: rides.slice(i, i + PART) });
      had ??= r.hadRides; changed += r.changed;
      now = { count: r.count, marks: r.marks, syncedAt: r.syncedAt, power: r.power };
    }
    me = now;   // the last part's answer has the totals, so nothing more to ask
    return { had, changed };
  }
  const saveSync = () => call('Saving your rides…', async () => {
    const s = sync, { had, changed } = await send(s.rides);
    if (s.name) keepName(s.name);
    dropWaiting(); sync = null; left = null;
    traces = s.traces; maxHr = s.maxHr; oldSync = s.v < 2;
    let more = '';
    if (me.power && traces.length) {   // the rides are in: trouble here loses none, and the next sync brings the same power again
      try { await savePower(); more = ` The power of your newest ${plural(traces.length, 'ride')} is in too.`; }
      catch (e) { if (e.status === 401) throw e; more = ' The power of your newest rides couldn’t be saved; the next sync tries again.'; }
    }
    if (me.power) takeMaxHr(maxHr);
    note = { text: `Synced${s.name ? ' from ' + s.name : ''}: ${classes(s.rides.length)} read, ${changed.toLocaleString('en-US')} new or ridden again.` +
      (s.skipped ? ` Peloton couldn’t return ${plural(s.skipped, 'workout')}; the rest are in.` : '') + more,
      ...(!s.full && !had ? { bad: true, text: 'That sync had only your newest rides, and none were saved here before. Read them all once to fill in the rest.', action: 'all', label: 'Read all my rides' } : {}) };
  });
  /** A sync waiting to be saved: straight in when it's from the Peloton account seen before, else ask first. */
  async function handle() {
    note = null;
    try { sync = await readSync(waiting); }
    catch (e) {
      dropWaiting();
      note = { bad: true, text: 'That sync couldn’t be read, so nothing was saved. Read all your rides again.', action: 'all', label: 'Read all my rides' };
      return load();
    }
    if (sync.name && knownName()?.toLowerCase() === sync.name.toLowerCase()) return saveSync();
    await load();
  }
  async function savePower() { const r = await page.api('POST', '/power', { traces }); power.set(r.saved); }
  /** The switch. Off deletes what's saved, after asking; on takes the power of a sync that just came in. */
  function turn(on) {
    const n = power.rides().length;
    if (!on && n && !confirm(`Turn this off? It deletes the power saved from your last ${plural(n, 'ride')}.`)) return draw();
    call(on ? 'Turning it on…' : 'Turning it off…', async () => {
      const r = await page.api('PUT', '/power', { on });
      me.power = r.power; power.set(r.saved); note = null;
      if (on) takeMaxHr(maxHr);
      if (on && traces?.length) await savePower();
    });
  }
  const saveFile = file => call('Reading your file…', async () => {
    note = left = null;
    const m = matchCsv(await file.text(), page.classes());
    if (!m.cycling) throw new Error('That file has no cycling classes.');
    const { changed } = m.rides.length ? await send(m.rides) : { changed: 0 };
    left = m;
    note = { text: `From your file: ${m.matched.toLocaleString('en-US')} of ${plural(m.cycling, 'class ride')} matched the library, ${classes(changed)} new or ridden again.` };
  });
  const remove = () => {
    if (!confirm('Delete all your rides from the Cycling Library, the classes you marked by hand, and your saved power? Your Peloton account isn’t touched.')) return;
    call('Deleting…', async () => {
      const { deleted, marks, powerRides } = await page.api('DELETE', '/rides');
      await page.forgetProgress();
      forget(); left = null; me = { count: 0, marks: 0, syncedAt: null, power: me?.power === undefined ? undefined : false }; power.set([]);
      note = { text: `Deleted: ${classes(deleted)}${marks ? ` and ${plural(marks, 'hand mark')}` : ''}${powerRides ? `, and the power of ${plural(powerRides, 'ride')}` : ''}. Nothing about your rides is stored here now.` };
    });
  };
  async function copy(text, said) {
    try { await navigator.clipboard.writeText(text); note = { text: said }; }
    catch (e) { note = { bad: true, text: 'Couldn’t copy. Type this in Safari’s address bar: ' + text.replace('https://', '') }; }
    draw();
  }
  /** Peloton in Safari (iPhone); all: read every ride. Says what to do there, and what to do if the app opened after all. */
  let lastAll = false;
  function openPhone(all) {
    lastAll = all;
    const text = 'Opening Peloton in Safari… There, tap Share › Library Sync.' + (all ? ' It reads all your rides this time. If Peloton asks you to sign in, do that, then come back and tap Read all my rides again.' : '');
    note = { text, action: 'copy', label: 'It opened the Peloton app instead' };
    tour?.say(text);
    draw();
    openPeloton(all);
  }
  async function copyPhone() {
    await copy(pelotonAddress(lastAll), 'Address copied. Open Safari, paste it in the address bar, then tap Share › Library Sync.');
    tour?.say(note.text);
  }
  const tour = SHORTCUT && IPHONE ? makeTour({ shortcut: SHORTCUT, open: openPhone, copy: copyPhone }) : null;
  function readAll() {
    if (IPHONE) return openPhone(true);
    open(pelotonAddress(true), '_blank', 'noopener');
    note = { text: 'Peloton opened in a new tab. Tap the Library Sync bookmark there to read all your rides.' };
    draw();
  }

  function draw() {
    const other = sync && knownName();
    $('rAsk').hidden = !sync || !!busy;
    if (sync) {
      $('rAskText').innerHTML = (other ? `This sync is from <b>${esc(sync.name || 'an unnamed account')}</b>; your last one here was from <b>${esc(other)}</b>. ` : `This sync is from the Peloton account <b>${esc(sync.name || '(no name)')}</b>. `) +
        `Is that you? It has ${classes(sync.rides.length)}.`;
    }
    $('rStatus').innerHTML = busy ? esc(busy) : me ? (me.count ? `<b class="num">${me.count.toLocaleString('en-US')}</b> ${me.count === 1 ? 'class' : 'classes'} ridden · last saved ${esc(new Date(me.syncedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}` : 'No rides saved yet.') + (me.marks ? ` · ${me.marks.toLocaleString('en-US')} marked by hand` : '')
      : loadFailed ? 'Not loaded. <button type="button" class="linkbtn" data-r="load">Try again</button>' : '';
    $('rNote').hidden = !note || !!busy;
    if (note) {
      $('rNote').className = 'dnote' + (note.bad ? ' bad' : '');
      $('rNote').innerHTML = esc(note.text) + (note.action ? ` <button type="button" class="linkbtn" data-r="${note.action}">${esc(note.label)}</button>` : '');
    }
    const lost = left ? [...left.unsure.map(t => t + ' (identical classes: the file can’t say which; Library Sync can)'), ...left.unknown] : [];
    $('rLeft').hidden = !lost.length || !!busy;
    if (lost.length) {
      $('rLeftSum').textContent = `${plural(lost.length, 'ride')} not matched`;
      $('rLeftList').innerHTML = lost.slice(0, 200).map(t => `<li>${esc(t)}</li>`).join('') + (lost.length > 200 ? `<li>and ${(lost.length - 200).toLocaleString('en-US')} more</li>` : '');
    }
    $('rMark').hidden = IPHONE; $('rPhone').hidden = !tour;
    $('rTour').classList.toggle('primary', !me?.count); $('rPhoneOpen').classList.toggle('primary', !!me?.count);   // once synced, opening Peloton is the main thing
    $('rDelete').hidden = !(me?.count || me?.marks || me?.power);
    $('rPowerBox').hidden = me?.power === undefined;   // not loaded, or a Worker from before it
    if (me?.power !== undefined) {
      const mine = power.rides();
      $('rPower').checked = me.power;
      $('rPowerText').innerHTML = !me.power ? 'Off: nothing is saved. On, each Library Sync saves your newest 5 rides, to draw over a class’s zones.' + (traces?.length ? ' Your last sync brought them: turn this on and they’re saved now.' : '')
        : oldSync ? `Your Library Sync is from before this and brings no power. ${IPHONE ? 'Tap <b>Set up Library Sync</b> and add the shortcut again, in place of the old one' : 'Drag or copy the bookmark again, in place of the old one'}, then sync.`
          : mine.length ? 'Your newest 5 rides, from your last sync. Only you see them.' : 'Your next Library Sync saves your newest 5 rides.';
      $('rPowerList').innerHTML = mine.map(([w, id, t]) => {
        const c = page.about(id), b = c && power.button(id, c.title);
        return `<li><span><b>${esc(c ? c.title : 'A class the library doesn’t have yet')}</b><br><span class="muted small">${c ? esc(c.ins) + ' · ' : ''}${esc(power.day(t))}</span></span>${b ? b.replace('<button ', `<button data-ride="${w}" `) : '<span class="muted small">No zones here</span>'}</li>`;
      }).join('');
    }
    for (const b of $('ridesView').querySelectorAll('button, input')) b.disabled = !!busy;
  }

  $('rBookmark').href = LIBRARY_SYNC;
  $('rCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(LIBRARY_SYNC); note = { text: 'Copied. Paste it as a bookmark’s address, named Library Sync.' }; }
    catch (e) { note = { bad: true, text: 'Couldn’t copy. Drag the button to your bookmarks bar instead.' }; }
    draw();
  };
  $('rFile').addEventListener('change', () => { const f = $('rFile').files[0]; $('rFile').value = ''; if (f) saveFile(f); });
  $('rFileBtn').onclick = () => $('rFile').click();
  $('rAll').onclick = $('rPhoneAll').onclick = readAll;
  $('rTour').onclick = () => tour.show();
  $('rPhoneOpen').onclick = () => openPhone(false);
  $('rDelete').onclick = remove;
  $('rPower').onchange = () => turn($('rPower').checked);
  $('rYes').onclick = saveSync;
  $('rNo').onclick = () => { dropWaiting(); sync = null; note = { text: 'Dropped: nothing was saved.' }; draw(); };
  $('ridesView').addEventListener('click', e => {
    const a = e.target.closest('[data-r]')?.dataset.r;
    if (a === 'load') load(); else if (a === 'all') readAll(); else if (a === 'copy') copyPhone(); else if (a === 'retry') (sync ? saveSync() : handle());
  });

  function forget() { dropWaiting(); sync = traces = null; maxHr = 0; oldSync = false; try { localStorage.removeItem(NAME); } catch (e) {} }
  return { draw, forget, name: () => knownName() || '', hasSync: () => !!waiting, open() { if (waiting && !sync) handle(); else { if (!sync) note = null; load(); } } };
}
