// Sign-in and the catalog download. The same flow as the RPZ Planner and RPZ Challenges pages: Google or Discord
// proves who you are to rpz-worker's /rpz/api `signin`, which returns an RPZ session ("rpz1.…"). The session is kept
// under the same localStorage key (same origin, spinzalot.github.io), so signing in on any of the three pages works
// for all of them. All checks happen in the Worker; this file only moves tokens around.

const WORKER = 'https://rpz-worker.spinzalot88.workers.dev';
const RPZ_API = WORKER + '/rpz/api';
export const LIBRARY_API = WORKER + '/library/api';
export const GOOGLE_CLIENT = '971118752046-16hom4b3b76gqamdhhi7tjahdjb8ri59.apps.googleusercontent.com';
const DISCORD_CLIENT = '1574563901864157224';
const DISCORD_REDIRECT = 'https://spinzalot.github.io/cyclinglibrary/';   // also in the Worker's DISCORD_EXTRA_REDIRECT_URIS
const TOKEN_KEY = 'rpzToken';
const CACHE_NAME = 'cyclinglibrary-catalog', PROGRESS_CACHE = 'cyclinglibrary-progress';

// A failed call: status 401 (signed out or expired), 403 (not on the testers list; body has riderId and name), others.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `The server answered ${status}.`);
    this.status = status; this.body = body || {};
  }
}

function tokenExp(t) {
  try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).e * 1000; } catch (e) { return 0; }
}
function inside(t) {
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); } catch (e) { return {}; }
}
/** The rider id inside a session: only to tell accounts apart in this browser (the Worker checks the real one). */
export const riderOf = t => inside(t).r || '';
/** The rider's name inside a session, for the menu. */
export const nameOf = t => inside(t).n || '';
// Only an RPZ session counts here (the beta may hold an old Google ID token under the same key).
export function loadToken() {
  try {
    const t = localStorage.getItem(TOKEN_KEY);
    return t && t.startsWith('rpz1.') && tokenExp(t) > Date.now() + 60000 ? t : null;
  } catch (e) { return null; }
}
function saveToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

async function signIn(provider, proof) {
  const res = await fetch(RPZ_API, { method: 'POST', body: JSON.stringify({ action: 'signin', provider, ...proof }) });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new ApiError(res.status, j);
  saveToken(j.data.session);
  return j.data.session;
}
export const signInWithGoogle = idToken => signIn('google', { idToken });

export function discordStart() {
  const nonce = Math.random().toString(36).slice(2);
  try { sessionStorage.setItem('cyclingLibraryDiscord', nonce); } catch (e) {}
  // The filters live in the URL's #; Discord drops it, so keep it for the return.
  try { sessionStorage.setItem('cyclingLibraryHash', location.hash); } catch (e) {}
  location.href = 'https://discord.com/oauth2/authorize?client_id=' + DISCORD_CLIENT + '&response_type=code&scope=identify' +
    '&prompt=none&redirect_uri=' + encodeURIComponent(DISCORD_REDIRECT) + '&state=' + encodeURIComponent('cl-' + nonce);
}
// Back from Discord (?code=…&state=cl-<nonce>, or ?error=…): null when this isn't a Discord return,
// otherwise a promise of the session (rejects when cancelled or refused).
export function finishDiscord() {
  const q = new URLSearchParams(location.search);
  const m = /^cl-(\w+)$/.exec(q.get('state') || '');
  if (!m) return null;
  let nonce = '', hash = '';
  try {
    nonce = sessionStorage.getItem('cyclingLibraryDiscord') || ''; sessionStorage.removeItem('cyclingLibraryDiscord');
    hash = sessionStorage.getItem('cyclingLibraryHash') || ''; sessionStorage.removeItem('cyclingLibraryHash');
  } catch (e) {}
  window.history.replaceState(null, '', location.pathname + hash);
  if (!q.get('code') || m[1] !== nonce) return Promise.reject(new Error('Discord sign-in was cancelled.'));
  return signIn('discord', { code: q.get('code'), redirectUri: DISCORD_REDIRECT });
}

export async function signOut() {
  saveToken(null);
  try { window.google?.accounts.id.disableAutoSelect(); } catch (e) {}
  await forgetProgress();
}

// The whole library. A copy is kept in the browser's Cache Storage under its ETag (a hash of the content) and sent
// back as If-None-Match, so a repeat visit gets a 304 instead of the ~2 MB download (about 650 KB over the wire).
// onProgress(text) is called with what's happening, for the loading screen.
async function stored(token, path, onProgress) {
  let cache = null, saved = null, tag = null;
  try {
    cache = await caches.open(CACHE_NAME);
    saved = await cache.match(LIBRARY_API + path);
    tag = saved?.headers.get('ETag') || null;
  } catch (e) { cache = null; }   // no Cache Storage (private mode, file://): download every time
  onProgress(tag ? 'Checking for newer class data…' : 'Downloading the class library…');
  const res = await fetch(LIBRARY_API + path, { headers: { Authorization: 'Bearer ' + token, ...(tag ? { 'If-None-Match': tag } : {}) } });
  if (res.status === 401) saveToken(null);
  const designer = res.headers.get('X-Library-Designer') === '1';   // may build challenges (the Worker checks again)
  const reviewer = res.headers.get('X-Library-Reviewer') === '1';   // may review zones (likewise)
  const power = res.headers.get('X-Library-Power');   // my saved rides (power.js); never in the stored copy
  if (res.status === 304 && saved) return { data: await saved.json(), tag, designer, reviewer, power, fromCache: true };
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
  if (tag) onProgress('Downloading newer class data…');
  const text = await res.text();
  const data = JSON.parse(text);
  if (cache) {
    try {
      await cache.put(LIBRARY_API + path, new Response(text, {
        headers: { 'Content-Type': 'application/json', ETag: res.headers.get('ETag') || '' },
      }));
    } catch (e) { /* storage full: next visit downloads again */ }
  }
  return { data, tag: res.headers.get('ETag') || '', designer, reviewer, power, fromCache: false };
}

export const catalog = (token, onProgress = () => {}) => stored(token, '/catalog', onProgress);
/** The zones for the lists' small graphs, kept the same way: {first 12 of the class id: "seconds zone ..."}. About 260 KB, once per version. */
export const zoneGraphs = async token => (await stored(token, '/zone-graphs', () => {})).data.zones;

// One call to the library's other routes (challenges, rides); the answer's JSON, or an ApiError.
export async function api(token, method, path, body) {
  const res = await fetch(LIBRARY_API + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 401) saveToken(null);
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new ApiError(res.status, j);
  return j;
}

// A challenge's classes, my rides of them and my marks. A copy is kept in the browser, the class list (the same for
// everyone) apart from my part of it, each under the stamp the Worker gave it. The stamps go along with the next request,
// and the Worker sends only what has changed since: usually nothing. Always asks, so what's shown is never old.
const readJson = async (cache, url) => { try { return await (await cache.match(url))?.json() || null; } catch (e) { return null; } };
export async function challengeProgress(token, id) {
  const path = `/challenges/${id}/progress`, classesUrl = LIBRARY_API + path + '/classes', mineUrl = LIBRARY_API + path + '/mine?rider=' + encodeURIComponent(riderOf(token));
  let cache = null, list = null, mine = null;
  try { cache = await caches.open(PROGRESS_CACHE); } catch (e) {}   // no Cache Storage: everything is sent every time
  if (cache) [list, mine] = await Promise.all([readJson(cache, classesUrl), readJson(cache, mineUrl)]);
  if (mine && mine.of !== list?.stamp) mine = null;   // my rides of an older class list (another rider here has seen the newer one)
  const held = new URLSearchParams({ ...(list ? { classes: list.stamp } : {}), ...(mine ? { rides: mine.stamp } : {}) });
  const p = await api(token, 'GET', path + (list ? '?' + held : ''));
  const newList = p.classes ? { stamp: p.stamps?.classes, classes: p.classes } : list;
  const newMine = p.rides ? { stamp: p.stamps?.rides, of: p.stamps?.classes, rides: p.rides, marks: p.marks } : mine;
  if (cache && p.stamps) {
    try {
      if (newList !== list) await cache.put(classesUrl, new Response(JSON.stringify(newList)));
      if (newMine !== mine) await cache.put(mineUrl, new Response(JSON.stringify(newMine)));
    } catch (e) { /* storage full: sent again next time */ }
  }
  return { challenge: p.challenge, classes: newList.classes, rides: newMine.rides, marks: newMine.marks };
}
/** Forgets those copies: on signing out, and with Delete my rides. */
export async function forgetProgress() { try { await caches.delete(PROGRESS_CACHE); } catch (e) {} }
