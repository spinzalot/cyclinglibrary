// One class's zone graph and timer (FEATURES 21l; rpz-worker docs/library/TIMER.md): timer.html?class=<class id>. A page of its own, so it
// opens in the middle of a class without the class library's download. #at=<seconds> starts it that far into the class, as
// sourdoughrides.com's timer does; the Library Timer bookmark (tools/timer-sync.js) opens it that way.
// Times count from the start of pedalling: 0 is when the class countdown ends.
import * as auth from './auth.js?v=2026-12-29.2';
import { IPHONE } from './tour.js?v=2026-12-29.2';
import { TIMER_SYNC } from './timer-bookmark.js?v=2026-12-29.2';
import { COLORS, fromSeg, fullGraph, phoneGraph } from './zone-graph.js?v=2026-12-29.2';
/** Spin-ups: the seconds Peloton gives no zone in its own (Power Zone, Christian Vande Velde). */
const zoneName = s => s.spin ? 'Spin up' : 'Zone ' + s.z;

// The Library Timer Shortcut's iCloud link (tools/timer-sync-shortcut.txt is its code). Each re-share makes a new one. Empty = not offered.
const ANDROID = !IPHONE && /Android/i.test(navigator.userAgent);
const SHORTCUT = 'https://www.icloud.com/shortcuts/03bb048d250246819d3088ef7eae0068';
const KEY = 'cyclingLibraryTimer', CLOSE = 240, BEFORE = 60;   // the close-up: four minutes, one of them behind
const $ = id => document.getElementById(id);
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const id = (/^[0-9a-f]{32}$/.exec(new URLSearchParams(location.search).get('class') || '') || [''])[0];

// ---------- the clock: running since a moment on the device's own clock, so a locked phone or a reload loses nothing ----------
let clock = { on: false, start: 0, at: 0 }, ride = null;   // start: when the class was at 0 (ms); at: seconds, while stopped
const now = () => clock.on ? (Date.now() - clock.start) / 1000 : clock.at;
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ id, ...clock, saved: Date.now() })); } catch (e) {} };
function setClock(at, on) { clock = { on, start: Date.now() - at * 1000, at }; keep(); }
function restore() {
  try {
    const k = JSON.parse(localStorage.getItem(KEY));
    if (k?.id === id && Date.now() - k.saved < 6 * 3600e3 && [k.start, k.at].every(Number.isFinite)) clock = { on: !!k.on, start: k.start, at: k.at };
  } catch (e) {}
}
/** #at=754: running, 12:34 into the class. Taken out of the address, so a reload doesn't jump back. */
function takeAt() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has('at')) return false;
  const at = Number(p.get('at'));
  history.replaceState(null, '', location.pathname + location.search);
  if (!(at > 0 && at < 6 * 3600) || (ride && at >= ride.dur)) return false;
  setClock(Math.floor(at), true);
  return true;
}

// ---------- keeping the screen on ----------
let lock = null, asking = false;
async function awake() {
  if (!clock.on) { lock?.release().catch(() => {}); $('rAwake').hidden = true; return; }
  if (lock || asking || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  asking = true;
  try {
    const got = await navigator.wakeLock.request('screen');
    lock = got; got.addEventListener('release', () => { lock = null; });
    $('rAwake').hidden = true;
    if (!clock.on) got.release().catch(() => {});
  } catch (e) { $('rAwake').hidden = !clock.on; }   // started from the address: some browsers want a tap first
  asking = false;
}

// ---------- drawing ----------
let shown = '', said = -1;
const inkOn = z => Math.floor(z) >= 3 && Math.floor(z) <= 5 ? '#1e293b' : '#fff', colorOf = z => COLORS[Math.min(7, Math.max(1, Math.floor(z)))];
function draw(force) {
  if (!ride) return;
  if (clock.on && now() >= ride.dur) { setClock(ride.dur, false); awake(); }
  const t = Math.floor(Math.max(0, Math.min(ride.dur, now()))), over = t >= ride.dur, sig = t + '|' + clock.on;
  if (sig === shown && !force) return;
  shown = sig;
  const found = ride.segs.findIndex(s => t < s.b), i = over || found < 0 ? ride.segs.length - 1 : found, s = ride.segs[i], left = Math.max(0, s.b - t), next = ride.segs.slice(i + 1, i + 4);
  $('rHint').textContent = over ? 'Class done. Well ridden!' : clock.on ? '' : t ? 'Paused.' : 'Press Start when the class countdown reaches 0.';
  $('rHint').hidden = clock.on;
  $('rNow').style.cssText = `background:${colorOf(s.z)};color:${inkOn(s.z)}`;
  $('rNow').classList.toggle('soon', clock.on && left <= 5 && next.length > 0);
  $('rZone').textContent = zoneName(s); $('rOf').textContent = `for ${mmss(s.b - s.a)}`; $('rLeft').textContent = mmss(left);
  $('rNext').innerHTML = next.map((n, k) => `<li><i style="background:${colorOf(n.z)}"></i>${k ? '' : 'Next: '}${zoneName(n)}<b class="num">${mmss(n.b - n.a)}</b></li>`).join('') || '<li>Then the class is done</li>';
  $('rGo').textContent = clock.on ? 'Pause' : t && !over ? 'Go on' : 'Start'; $('rGo').disabled = over;
  $('rAgain').hidden = clock.on || !t;
  $('rDone').textContent = mmss(t) + ' done'; $('rToGo').textContent = mmss(ride.dur - t) + ' left';
  const W = Math.max(280, Math.min(720, $('rClose').clientWidth)), from = Math.max(0, Math.min(ride.dur - CLOSE, t - BEFORE));
  $('rClose').innerHTML = phoneGraph(ride, { W, from, to: Math.min(ride.dur, from + CLOSE), at: t });
  $('rWhole').hidden = ride.dur <= CLOSE;
  $('rWhole').innerHTML = $('rTimer').clientWidth >= 640 ? fullGraph(ride, { tidy: true, at: t }) : phoneGraph(ride, { W, at: t });
  if (clock.on && said !== i) { said = i; $('rSay').textContent = `${zoneName(s)} for ${s.b - s.a} seconds`; }
}

// ---------- the class ----------
function say(text, signin) { $('rMsg').textContent = text; $('rMsg').hidden = !text; $('rSignin').hidden = !signin; }
async function open() {
  const token = auth.loadToken();
  if (!token) return say('Sign in to the Cycling Library to use its timer. It brings you back here.', true);
  let r;
  try { r = await auth.api(token, 'GET', '/timer/' + id); }
  catch (e) {
    if (e.status === 401) return say('Your sign-in expired. Sign in again and you’ll come back here.', true);
    return say(e instanceof TypeError ? 'Couldn’t reach the server. Check your connection and reload this page.' : e.message);
  }
  const c = r.class, z = r.zones;
  if (r.elsewhere) {   // its zones are Peloton's own: sourdoughrides.com has its timer. One more second for the second page to load.
    const at = clock.on ? '#at=' + (Math.floor(now()) + 1) : '';
    try { localStorage.removeItem(KEY); } catch (e) {}
    say('Opening this class’s timer on sourdoughrides.com…');
    return location.replace(`https://sourdoughrides.com/ride/${id}/timer${at}`);
  }
  const day = c.aired ? new Date(c.aired * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  document.title = c.title + ' · Timer';
  $('rTitle').textContent = c.title; $('rAbout').textContent = [c.instructor, day].filter(Boolean).join(' · ');
  $('rPeloton').href = 'https://members.onepeloton.com/classes/cycling?modal=classDetailsModal&classId=' + id;
  $('rClass').hidden = false;
  if (!z) return say('This class has no zones yet, so there is no timer for it.');
  $('rDraft').hidden = !z.draft;
  ride = { title: c.title, who: $('rAbout').textContent, dur: c.dur, warm: z.warm, cool: z.cool, segs: fromSeg(z.seg, z.ped) };
  if (now() >= ride.dur) setClock(0, false);   // an old run, or an #at= past the end
  say(''); $('rTimer').hidden = false;
  draw(true); awake();
}

// ---------- events ----------
$('rGo').onclick = () => { setClock(Math.max(0, now()), !clock.on); said = -1; draw(true); awake(); };
$('rAgain').onclick = () => { setClock(0, false); said = -1; draw(true); };
document.querySelector('.rkeys').addEventListener('click', e => {
  const by = Number(e.target.closest('[data-by]')?.dataset.by);
  if (by) { setClock(Math.max(0, Math.min(ride.dur, now() + by)), clock.on); draw(true); }
});
$('rSignin').onclick = () => { try { if (id) sessionStorage.setItem('cyclingLibraryReturn', 'timer.html?class=' + id); } catch (e) {} location.href = './'; };
setInterval(draw, 200);
document.addEventListener('visibilitychange', () => { draw(true); awake(); });
document.addEventListener('pointerdown', awake);
addEventListener('hashchange', () => { if (takeAt()) { said = -1; draw(true); awake(); } });
let w = innerWidth;
addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(true); } });

$('rBookmark').href = TIMER_SYNC;
$('rBookmark').onclick = e => { e.preventDefault(); $('rCopied').textContent = 'Drag it to your bookmarks bar, then tap it on Peloton during a class.'; };
$('rCopy').onclick = $('rCopyDroid').onclick = async () => {
  try { await navigator.clipboard.writeText(TIMER_SYNC); $('rCopyDroid').textContent = 'Copied ✓'; $('rCopied').textContent = ANDROID ? 'Copied. Now steps 2 to 4.' : 'Copied. Paste it as a bookmark’s address, named Library Timer.'; }
  catch (e) { $('rCopied').textContent = ANDROID ? 'Couldn’t copy. Open this page in Chrome itself, not inside another app, and try again.' : 'Couldn’t copy. Drag the button to your bookmarks bar instead.'; }
};
$('rDroid').hidden = !ANDROID; $('rMark').hidden = IPHONE || ANDROID; $('rPhone').hidden = !IPHONE || !SHORTCUT; $('rNoShortcut').hidden = !IPHONE || !!SHORTCUT;
if (SHORTCUT) $('rShortcut').href = SHORTCUT;

if (id) { restore(); takeAt(); open(); }
else { say('Pick a class in the Cycling Library and tap its Timer button, or set up Library Timer here.'); $('rSync').open = true; }
