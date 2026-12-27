// Browser test of the Cycling Library page on a MADE-UP 20,000-class catalog (tests/make-catalog.mjs) with a fake
// Worker: sign-in states (signed out, not a tester, expired, server down), the catalog cache (a reload sends
// If-None-Match and gets 304), every filter's matches and counts checked against an independent count in Node, chart
// taps, the challenge designer (rules, hand picks, live count, save, conflicts, the kept draft), the list drawing only the rows on screen, the Peloton link, sort, filters kept in the URL, Help, sign-out;
// then the phone layout (iPhone 13 and the narrow iPhone SE): the Filters sheet, Classes | Charts tabs, no sideways scrolling.
// Usage: node tests/ui.mjs [desktop | phone | review | zones | power]   (one part only, so they can run side by side)     Screenshots go to tests/screenshots/ (git-ignored).
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { makeCatalog } from './make-catalog.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'tests/screenshots');
mkdirSync(shots, { recursive: true });

const CAT = makeCatalog({ classes: 20000, seed: 3 });
// Three classes to review zones for: a Tabata, a HIIT class and, much older, a Progression. Titles only, so every count still holds.
const ZONED = [300, 40, 9000].map((n) => CAT.rows.findIndex((r, i) => i >= n && !r[4 + 8]));   // [12] = purged
['30 min Tabata Ride', '30 min HIIT Ride', '30 min Progression Ride'].forEach((t, i) => { CAT.rows[ZONED[i]][1] = t; });
for (const [k, v] of [['hasZones', 1], ['tss', 55]]) CAT.rows[ZONED[0]][CAT.fields.indexOf(k)] = v;   // the Tabata has a timer
const GRAPHS = JSON.stringify({ v: 1, zones: { [CAT.rows[ZONED[0]][0].slice(0, 12)]: '300 2 20 6 10 1 20 7 60 3.5 1390 1' } });
const CAT_JSON = JSON.stringify(CAT);
const TAG = '"lib-test0001"';
const WORKER = 'https://rpz-worker.spinzalot88.workers.dev';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = 'rpz1.' + b64({ r: 'rider-1', n: 'Zoë Rider', e: Math.floor(Date.now() / 1000) + 86400 }) + '.sig';

// ---- an independent count of what the page should show (not the page's code) ----
const F = Object.fromEntries(CAT.fields.map((f, i) => [f, i]));
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function expected({ ins = [], type = [], rpz = [], len = [], lang = [], from = null, to = null, q = '', removed = false } = {}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const day = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime() / 1000; };
  return CAT.rows.filter((r) => (!ins.length || ins.includes(CAT.instructors[r[F.instructor]])) &&
    (!type.length || r[F.types].some((t) => type.includes(CAT.types[t]))) &&
    (!rpz.length || rpz.includes(r[F.rpzType] || 'none')) &&
    (!len.length || len.includes(Math.round(r[F.durS] / 60))) &&
    (!lang.length || lang.includes(CAT.langs[r[F.lang]])) &&
    (from == null || r[F.aired] >= day(from)) && (to == null || r[F.aired] < day(to) + 86400) &&
    words.every((w) => fold(r[F.title]).includes(w)) && (removed || !r[F.purged]));
}

// ---- static server for the page ----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(p === '/' ? 'i.html' : p)] || 'text/plain' }); res.end(readFileSync(join(root, p === '/' ? 'index.html' : p))); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log('  ✓', what); } else { failures++; console.log('  ✗', what); } };

const savedList = (st) => [...st.saved.values()].map((t) => [t.w, t.c, t.at]).sort((a, b) => b[2] - a[2]);
// The fake Worker. mode: 'ok' | 'denied' | 'expired' | 'down'. Records each catalog request's If-None-Match and answer.
function fakeWorker(ctx) {
  const st = { mode: 'ok', calls: [], tag: TAG, designer: true, saves: [], challenges: new Map(), refuse: null, rides: new Map(), marks: new Set(), markCalls: [], failMark: 0, syncedAt: null, posts: [], failRides: 0, rideGets: 0, reviewer: false, zones: new Map(), zoneSaves: [], opens: [], power: false, saved: new Map(), powerPosts: [], failPower: 0 };
  ctx.route('https://accounts.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  st.his = [];
  ctx.route('https://cdn.sourdoughrides.com/**', (r) => { st.his.push(r.request().url()); return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 50"><path d="M0 25H200" stroke="red"/></svg>' }); });
  ctx.route(WORKER + '/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, X-Library-Designer, X-Library-Reviewer, X-Library-Power', ...(st.power && url.pathname === '/library/api/catalog' ? { 'X-Library-Power': ['on', ...savedList(st).map((r) => r.join('.'))].join(';') } : {}), ...(st.reviewer ? { 'X-Library-Reviewer': '1' } : {}), ...(st.designer ? { 'X-Library-Designer': '1' } : {}) };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': 'Authorization, If-None-Match, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE' } });
    const say = (status, o) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
    const zn = /^\/library\/api\/zones(?:\/(\w+))?$/.exec(url.pathname);
    if (zn) {
      if (st.mode === 'expired') return say(401, { ok: false, error: 'SIGNIN_EXPIRED' });
      const z = st.zones.get(zn[1]);
      if (!zn[1]) return say(200, { ok: true, zones: [...st.zones].map(([id, p]) => [id, p.status === 'approved' ? 1 : 0, p.author ? 1 : 0]) });
      if (req.method() === 'PUT') {
        const b = req.postDataJSON();
        if (b.baseVersion !== z.version) return say(409, { ok: false, stale: true, error: 'These zones changed since you opened them. Open the class again.' });
        st.zoneSaves.push({ id: zn[1], ...b });
        Object.assign(z, { seg: b.seg, status: b.approve ? 'approved' : 'draft', author: 'Test Rider', version: z.version + 1 });
      }
      return say(200, { ok: true, profile: z });
    }
    const prog = /^\/library\/api\/challenges\/(\w+)\/progress$/.exec(url.pathname);
    if (prog) {
      const c = st.challenges.get(prog[1]);
      // The Worker's stamps, made from the data itself here: only what the page doesn't hold is sent.
      const stamp = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
      const stamps = { classes: stamp([c.id, c.version]), rides: stamp([[...st.rides], [...st.marks]]) }, q = url.searchParams;
      const sameList = q.get('classes') === stamps.classes, same = sameList && q.get('rides') === stamps.rides;
      st.opens.push(same ? 'same' : sameList ? 'mine' : 'all');
      return say(200, { ok: true, challenge: { id: c.id, name: c.name }, stamps, ...(sameList ? {} : { classes: c.ids }),
        ...(same ? {} : { rides: c.ids.filter((x) => st.rides.has(x)).map((x) => [x, ...st.rides.get(x)]), marks: c.ids.filter((x) => st.marks.has(x)) }) });
    }
    const mk = /^\/library\/api\/marks\/(\w+)$/.exec(url.pathname);
    if (mk) {
      if (st.failMark) { st.failMark--; return say(500, { ok: false, error: 'Something went wrong.' }); }
      const on = req.method() === 'PUT';
      st.markCalls.push([req.method(), mk[1]]); on ? st.marks.add(mk[1]) : st.marks.delete(mk[1]);
      return say(200, { ok: true, marked: on });
    }
    if (url.pathname === '/library/api/rides') {
      if (st.mode === 'expired') return say(401, { ok: false, error: 'SIGNIN_EXPIRED' });
      if (req.method() === 'GET') st.rideGets++;
      if (req.method() === 'GET') return say(200, { ok: true, count: st.rides.size, marks: st.marks.size, syncedAt: st.syncedAt, power: st.power });
      if (req.method() === 'DELETE') { const deleted = st.rides.size, marks = st.marks.size, powerRides = st.saved.size; st.rides.clear(); st.marks.clear(); st.saved.clear(); st.power = false; st.syncedAt = null; return say(200, { ok: true, deleted, marks, powerRides }); }
      if (st.failRides) { st.failRides--; return say(500, { ok: false, error: 'Something went wrong.' }); }
      const { rides } = req.postDataJSON(), hadRides = st.rides.size > 0; let changed = 0;
      st.posts.push(rides);
      for (const [id, a, b] of rides) { const w = st.rides.get(id); if (!w || a < w[0] || b > w[1]) { changed++; st.rides.set(id, w ? [Math.min(a, w[0]), Math.max(b, w[1])] : [a, b]); } }
      st.syncedAt = '2026-12-22T20:00:00.000Z';
      return say(200, { ok: true, hadRides, changed, count: st.rides.size, marks: st.marks.size, syncedAt: st.syncedAt, power: st.power });
    }
    const pwr = /^\/library\/api\/power(?:\/(\w+))?$/.exec(url.pathname);
    if (pwr) {
      if (st.mode === 'expired') return say(401, { ok: false, error: 'SIGNIN_EXPIRED' });
      if (req.method() === 'PUT') { st.power = req.postDataJSON().on; if (!st.power) st.saved.clear(); return say(200, { ok: true, power: st.power, saved: savedList(st) }); }
      if (req.method() === 'POST') {
        if (st.failPower) { st.failPower--; return say(500, { ok: false, error: 'Something went wrong.' }); }
        const { traces } = req.postDataJSON(); st.powerPosts.push(traces);
        for (const t of traces) st.saved.set(t.w, t);
        for (const [w] of savedList(st).slice(5)) st.saved.delete(w);
        return say(200, { ok: true, power: true, saved: savedList(st) });
      }
      const t = st.saved.get(pwr[1]), c = t && CAT.rows.find((r) => r[0] === t.c);
      st.powerGets = (st.powerGets || 0) + 1;
      if (!t) return say(404, { ok: false, error: 'That ride isn’t saved any more. Library Sync saves your newest 5.' });
      return say(200, { ok: true, ride: { id: t.w, at: t.at, ftp: t.ftp, step: t.s, watts: t.p, cadence: t.r, heartrate: t.h }, class: { id: t.c, title: c[F.title], instructor: 'Emma Lovewell', aired: c[F.aired], dur: 1800 },
        zones: { seg: POWER_SEG, ped: 60, draft: true, warm: 300, cool: 120 }, elsewhere: false });
    }
    const ch = /^\/library\/api\/challenges(?:\/(\w+))?$/.exec(url.pathname);
    if (ch) {
      const json = (status, o) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
      if (st.mode === 'expired') return json(401, { ok: false, error: 'SIGNIN_EXPIRED' });
      if (req.method() === 'GET' && !ch[1]) return json(200, { ok: true, challenges: [...st.challenges.values()].map(({ definition, ids, ...c }) => c) });
      if (req.method() === 'GET') return json(200, { ok: true, challenge: st.challenges.get(ch[1]) });
      if (st.refuse) return json(409, { ok: false, ...st.refuse });
      const b = req.postDataJSON(), id = ch[1] || 'c' + String(st.saves.length).padStart(12, '0'), was = st.challenges.get(id);
      st.saves.push({ method: req.method(), id, ...b });
      const gone = new Set(CAT.rows.filter((r) => r[F.purged]).map((r) => r[F.id]));
      const c = { id, name: b.name, version: (was?.version || 0) + 1, classCount: b.ids.filter((x) => !gone.has(x)).length, savedName: 'Test Rider', savedAt: '2026-12-21T20:00:00.000Z', definition: b.definition, ids: b.ids };
      st.challenges.set(id, c);
      return json(200, { ok: true, challenge: c });
    }
    if (url.pathname === '/library/api/zone-graphs') { st.graphs = (st.graphs || 0) + 1; return route.fulfill({ status: req.headers()['if-none-match'] === '"g"' ? 304 : 200, headers: { ...cors, ETag: '"g"', 'Content-Type': 'application/json' }, body: GRAPHS }); }
    if (url.pathname !== '/library/api/catalog') return route.fulfill({ status: 404, headers: cors, body: '{"ok":false,"error":"Unknown request."}' });
    const inm = req.headers()['if-none-match'] || null, auth = req.headers().authorization || '';
    const answer = (status, body, extra = {}) => { st.calls.push({ inm, status }); return route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json', ...extra }, body }); };
    if (st.mode === 'down') return answer(503, '{"ok":false,"error":"The class data is being updated. Try again in a minute."}');
    if (st.mode === 'expired' || auth !== 'Bearer ' + TOKEN) return answer(401, '{"ok":false,"error":"SIGNIN_EXPIRED"}');
    if (st.mode === 'denied') return answer(403, '{"ok":false,"error":"The Cycling Library is open to its testers only for now.","riderId":"rider-1","name":"Test Rider"}');
    if (inm === st.tag) return answer(304, '', { ETag: st.tag });
    return answer(200, CAT_JSON, { ETag: st.tag, 'Cache-Control': 'private, no-cache' });
  });
  return st;
}
/** ☰, then a page of the menu: classes | challenges | rides. */
const go = async (page, where) => { await page.click('#menuBtn'); await page.click(`#menu #menuPages [data-go="${where}"]`); };
const count = async (page) => Number((await page.textContent('#matchCount')).replace(/,/g, ''));
const optCount = async (page, f, label) => {
  const b = page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
  return Number((await b.locator('.n').textContent()).replace(/,/g, ''));
};
const clickOpt = (page, f, label) => page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click();

// Every ?v= names the same release, so a browser never mixes an old file with a new one.
const versions = ['index.html', 'app.js', 'designer.js', 'rides.js', 'review.js', 'power.js', 'power-graph.js', 'timer.html', 'timer.js'].flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/\?v=([\d.-]+\d)/g)].map((m) => m[1]));
const pageVersion = /PAGE_VERSION = '([^']+)'/.exec(readFileSync(join(root, 'app.js'), 'utf8'))[1];
ok(versions.length === 25 && versions.every((v) => v === pageVersion), `every ?v= is the page version (${pageVersion})`);
/** 21m: small zone graphs and TSS in the lists, the TSS filter, the Show zones switch. */
async function zoneListTests(browser, name, opts) {
  const ctx = await browser.newContext(opts), st = fakeWorker(ctx), phone = !!opts.hasTouch, errs = [], say = (c, m) => ok(c, `${name}: ${m}`);
  await ctx.addInitScript((t) => { try { localStorage.setItem('rpzToken', t); } catch (e) {} }, TOKEN);   // about:blank has no storage
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  const tab = CAT.rows[ZONED[0]], tss = (f) => CAT.rows.filter((r) => !r[F.purged] && f(r[F.tss])).length;
  const open = async (hash = '') => { await p.goto('about:blank'); await p.goto(BASE + hash); await p.waitForSelector('#work:not([hidden]) #list .row'); };
  await open();
  await p.waitForFunction(() => document.querySelector('#list .mini img[src]'));
  // Every row on screen: its graph, its TSS, its place under the row before it
  const rows = await p.evaluate(() => [...document.querySelectorAll('#list .row')].map((r) => ({ id: r.querySelector('.t').href.split('classId=')[1], top: parseFloat(r.style.top), h: parseFloat(r.style.height), box: r.scrollHeight, his: r.querySelector('.mini img')?.getAttribute('src') || '', text: r.textContent, zones: r.classList.contains('zones') })));
  const of = (id) => CAT.rows.find((r) => r[0] === id);
  say(rows.every((r) => r.zones === (of(r.id)[F.hasZones] === 3 && of(r.id)[F.tss] !== null) && (r.zones ? r.his === `https://cdn.sourdoughrides.com/${r.id}/mini_graph.svg#svgView(preserveAspectRatio(none))` : !r.his)), 'classes with a graph on sourdoughrides.com show it, others none');
  say(rows.every((r) => (of(r.id)[F.tss] === null ? !/TSS/.test(r.text) : r.text.includes(`TSS ${of(r.id)[F.tss]}`))), 'each class with a TSS shows it');
  say(rows.every((r, i) => !i || r.top === rows[i - 1].top + rows[i - 1].h) && rows.every((r) => r.box <= r.h) && (new Set(rows.map((r) => r.h)).size === (phone ? 2 : 1)), phone ? 'taller rows only for classes with a graph, one under the other' : 'rows of one height');
  say(await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'no sideways scrolling');
  // Fast scrolling asks for none of the graphs passed by
  const before = st.his.length;
  await p.evaluate(async () => { for (let k = 1; k <= 12; k++) { scrollTo(0, k * 9000); await new Promise((r) => requestAnimationFrame(r)); } });   // in the page: no pauses of the test's own
  say(st.his.length === before, 'scrolling past asks sourdoughrides.com for nothing');
  await p.waitForTimeout(400);
  say(st.his.length > before && st.his.length - before < 40, `stopping asks for the ones on screen (${st.his.length - before})`);
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(200);
  const oldest = CAT.rows.filter((r) => !r[F.purged]).at(-1);
  say((await p.locator('#list .row .t').last().textContent()) === oldest[F.title] && await p.evaluate(() => { const l = document.getElementById('list').getBoundingClientRect(), r = document.querySelector('#list .row:last-child').getBoundingClientRect(); return Math.abs(l.bottom - r.bottom) < 1; }), 'the end of the list is the oldest class');
  // One of ours
  await open('#q=tabata&from=' + new Date(tab[F.aired] * 1000 - 864e5).toISOString().slice(0, 10) + '&to=' + new Date(tab[F.aired] * 1000 + 864e5).toISOString().slice(0, 10));
  const row = p.locator(`#list .row:has(a[href="timer.html?class=${tab[0]}"])`);
  await row.locator('.mini svg').waitFor();
  say(await row.locator('.mini svg path[stroke="#E54455"]').count() === 1 && (await row.locator('.mini b').textContent()) === '7' && (await row.textContent()).includes('TSS 55') && await row.locator('.dz').isVisible(), 'ours: drawn from its zones, the hardest zone\'s number, TSS, marked as a draft');
  say(await row.locator('a.mini').getAttribute('href') === 'timer.html?class=' + tab[0], 'a tap on it opens the timer');
  await p.screenshot({ path: join(shots, `zones-${name.replace(' ', '-')}.png`) });
  // The TSS filter
  const filters = async (on) => { if (phone) await p.tap(on ? '#openFilters' : '#closeFilters'); };
  const type = async (id, v) => { await p.fill('#' + id, v); await p.waitForTimeout(300); };
  await open(); await filters(true);
  await type('minTss', '40'); await type('maxTss', '50');
  say(await p.isChecked('#onlyTss') && await count(p) === tss((t) => t >= 40 && t <= 50), 'a TSS range: only classes that have one, in the range');
  await p.uncheck('#onlyTss');
  say(await count(p) === tss((t) => t === null || (t >= 40 && t <= 50)) && (await p.textContent('#active')).includes('TSS 40–50, or none'), 'unticked: classes without a TSS stay in the list');
  await type('maxTss', '60');
  say(!(await p.isChecked('#onlyTss')) && await p.evaluate(() => location.hash) === '#minTss=40&maxTss=60', 'another limit leaves the tick as it was; kept in the address');
  await p.check('#onlyTss'); await type('minTss', ''); await type('maxTss', '');
  say(await count(p) === tss((t) => t !== null) && (await p.textContent('#active')).includes('Has a TSS'), 'the tick alone: every class with a TSS');
  await filters(false);
  await p.locator('#active .chip[data-f="tss"]').click();
  say(await count(p) === tss(() => true) && !(await p.isChecked('#onlyTss')), 'its chip takes it off');
  // The switch
  await p.uncheck('#showZones');
  say(await p.locator('#list .mini').count() === 0 && (await p.locator('#list .row').first().textContent()).length > 10, 'Show zones off: no graphs');
  const asked = st.his.length, graphs = st.graphs; await p.reload(); await p.waitForSelector('#list .row'); await p.waitForTimeout(400);
  say(!(await p.isChecked('#showZones')) && await p.locator('#list .mini').count() === 0 && st.his.length === asked && st.graphs === graphs, 'remembered after a reload, and nothing fetched for them');
  // A challenge's list
  const ids = [tab[0], ...CAT.rows.filter((r) => r[F.hasZones] === 3 && r[F.tss] !== null && !r[F.purged]).slice(0, 5).map((r) => r[0]), CAT.rows.find((r) => !r[F.rpzType] && !r[F.purged] && !r[F.hasZones])[0]];
  st.challenges.set('c00000000000z', { id: 'c00000000000z', name: 'Mixed', version: 1, classCount: 7, savedName: 'Jim', savedAt: '2026-12-21T20:00:00.000Z', definition: {}, ids });
  await go(p, 'challenges'); await p.click('#dItems .ditem'); await p.waitForSelector('#vList li');
  say(await p.locator('#vList .mini').count() === 0 && await p.locator('#vList li').count() === 7 && (await p.textContent('#vList')).replace(/\u00a0/g, ' ').includes('TSS 55'), 'a challenge: the same switch, off; TSS shown');
  await p.check('#vZones'); await p.locator('#vList .mini svg').waitFor(); await p.waitForTimeout(400);
  say(await p.locator('#vList .mini').count() === 6 && await p.locator('#vList .mini img[src]').count() === 5 && await p.evaluate(() => localStorage.getItem('cyclingLibraryZones')) === '1' && await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'on: the graphs show there too');
  await p.locator('#vSide').screenshot({ path: join(shots, `zones-challenge-${name.replace(' ', '-')}.png`) });
  // Building a challenge: no TSS filter, no graphs, and a TSS filter in use doesn't hide classes from its rules
  await go(p, 'classes'); await p.goto(BASE + '#tss=1'); await p.waitForTimeout(300);
  await go(p, 'challenges'); await p.click('#dNew');
  say(await count(p) === tss(() => true) && await p.locator('#list .mini').count() === 0 && await p.locator('[data-sec="tss"]').isHidden(), 'building a challenge leaves TSS and graphs out');
  say(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await ctx.close();
}
/** The Timer button follows the class: ours, sourdoughrides.com's, or none. */
async function timerButtons(page) {
  const seen = await page.evaluate(() => [...document.querySelectorAll('#list .row')].map((r) => [r.querySelector('.t').href.split('classId=')[1], r.querySelector('.timer')?.getAttribute('href') || '']));
  const want = (id) => { const r = CAT.rows.find((x) => x[0] === id); return r[F.hasZones] === 1 ? 'timer.html?class=' + id : r[F.hasZones] === 3 ? `https://sourdoughrides.com/ride/${id}/timer` : ''; };
  return seen.length > 5 && seen.every(([id, href]) => href === want(id)) && new Set(seen.map(([, h]) => h.slice(0, 5)));
}
// The rules file is shared with rpz-worker (its loader works challenges out with it): the copies must be the same.
const shared = join(root, '../rpz-worker/scripts/lib/challenge-rules.mjs');
if (existsSync(shared)) ok(readFileSync(shared, 'utf8') === readFileSync(join(root, 'challenge-rules.js'), 'utf8'), 'challenge-rules.js is the same as rpz-worker\'s');
else console.log('  - challenge-rules.js not compared: rpz-worker is not beside this repo');

// ---- rider tracking (21f): a tester who isn't a designer ----
const LIVE = 'https://spinzalot.github.io/cyclinglibrary/';
const T0 = Date.UTC(2026, 11, 1, 12, 0) / 1000, DAY = 86400;
/** Peloton, faked: signed in as `name`, with these workouts (newest first), 100 a page. broken: indexes it answers 500 for. */
async function fakePeloton(ctx, p) {
  await ctx.route('https://members.onepeloton.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Workouts</h1>' }));
  await ctx.route('https://api.onepeloton.com/**', (r) => {
    const u = new URL(r.request().url()), h = { 'Access-Control-Allow-Origin': 'https://members.onepeloton.com', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Authorization' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
    const json = (o) => r.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify(o) });
    if (r.request().headers().authorization !== 'Bearer good') return r.fulfill({ status: 401, headers: h, body: '{}' });
    if (u.pathname === '/api/me') return json({ id: 'a'.repeat(32), username: p.name, ...p.me });
    const one = /^\/api\/workout\/(\w+)(\/performance_graph)?$/.exec(u.pathname);
    if (one) { (p.asked ||= []).push(u.pathname + u.search); const x = p.power?.(one[1], !!one[2]); return x ? json(x) : r.fulfill({ status: 404, headers: h, body: '{}' }); }
    const limit = +u.searchParams.get('limit'), at = +u.searchParams.get('page') * limit;
    p.pages.push([limit, at]);
    if (p.broken.some((b) => b >= at && b < at + limit)) return r.fulfill({ status: 500, headers: h, body: '{}' });
    return json({ data: p.workouts.slice(at, at + limit), page_count: Math.ceil(p.workouts.length / 100), total: p.workouts.length });
  });
  await ctx.route(LIVE + '**', (r) => {
    const f = new URL(r.request().url()).pathname.replace('/cyclinglibrary/', '') || 'index.html';
    return r.fulfill({ status: 200, contentType: TYPES[extname(f)], body: readFileSync(join(root, f)) });
  });
}
const visibleCount = () => CAT.rows.filter((r) => !r[F.purged]).length;
async function trackingTests(ctx, page, st) {
  console.log('Rider tracking');
  // One challenge: 250 classes, two of them removed by Peloton.
  const gone = CAT.rows.filter((r) => r[F.purged]).slice(0, 2), live = CAT.rows.filter((r) => !r[F.purged]).slice(0, 248), ids = [...live, ...gone].map((r) => r[F.id]);
  st.challenges.clear(); st.rides.clear(); st.posts.length = 0;
  st.challenges.set('c00000000000a', { id: 'c00000000000a', name: 'Two fifty', version: 1, classCount: 248, savedName: 'Jim', savedAt: '2026-12-21T20:00:00.000Z', definition: { v: 1, rules: [], adds: ids, removes: [] }, ids });
  const w = (row, t, over = {}) => ({ id: 'w', start_time: t, fitness_discipline: 'cycling', ride: { id: row[F.id] }, ...over });
  // 230 workouts, newest first: live[0] twice, one removed class, a Just Ride, a run, and classes outside the challenge.
  const others = CAT.rows.slice(5000, 5224);
  const p = { name: 'BikeRider', pages: [], broken: [150], workouts: [w(live[0], T0), w(live[1], T0 - DAY), w(gone[0], T0 - 2 * DAY), w(live[0], T0 - 3 * DAY),
    { ...w(live[2], T0 - 4 * DAY), ride: { id: '0'.repeat(32) } }, w(live[3], T0 - 4 * DAY, { fitness_discipline: 'running' }), ...others.map((r, i) => w(r, T0 - (10 + i) * DAY))] };
  await fakePeloton(ctx, p);
  const mark = /LIBRARY_SYNC = (".*");/.exec(readFileSync(join(root, 'bookmark.js'), 'utf8')), code = JSON.parse(mark[1]);
  ok(code.length < 5000 && !/[%\n]/.test(code), `the bookmark: ${code.length} characters (Android Chrome cuts at 5,000), no percent sign or line break`);
  const sync = async (hash = '') => {   // tap the bookmark on Peloton; ends on the library page
    await page.goto('https://members.onepeloton.com/profile/workouts' + hash);
    await page.evaluate(() => { localStorage.setItem('old', JSON.stringify({ body: { access_token: 'stale' }, expiresAt: 5e9 })); localStorage.setItem('auth', JSON.stringify({ body: { access_token: 'good' }, expiresAt: 4e9 })); });
    p.pages.length = 0;
    await page.evaluate((c) => { location.href = c; }, code);
    await page.waitForURL(LIVE + '**');
  };
  const note = (t) => page.waitForFunction((x) => !document.getElementById('rNote').hidden && document.getElementById('rNote').textContent.includes(x), t);
  // The same code as an Apple Shortcut: iOS defines completion(), which must be called at once
  const sc = readFileSync(join(root, 'tools/library-sync-shortcut.txt'), 'utf8').trim();
  ok(code === 'javascript:void(' + sc.replace(/;$/, '') + ')', 'the shortcut is the same code as the bookmark');
  const sp = await ctx.newPage();
  const told = async (url) => { await sp.goto(url); return sp.evaluate((c) => { let n = 0; window.completion = () => { n++; }; (0, eval)(c); return [n, document.body.lastElementChild.textContent]; }, sc); };
  await sp.route('https://example.com/', (r) => r.fulfill({ contentType: 'text/html', body: 'x' }));
  const away = await told('https://example.com/');
  ok(away[0] === 1 && away[1].includes('run this shortcut there'), 'the shortcut on another site: says where to run it');
  await sp.goto('https://members.onepeloton.com/profile/workouts');
  await sp.evaluate(() => { localStorage.clear(); localStorage.setItem('auth', JSON.stringify({ access_token: 'good' })); });
  const here = await told('https://members.onepeloton.com/profile/workouts');
  await sp.waitForURL(LIVE + '**');
  ok(here[0] === 1 && here[1].includes('Reading'), 'the shortcut on Peloton: tells iOS it is done at once, reads on, and opens the library');
  await sp.evaluate(() => localStorage.clear());
  await sp.goto('https://members.onepeloton.com/profile/workouts'); await sp.evaluate(() => localStorage.clear());
  await sp.close();
  // Arriving signed out: the sync waits through the sign-in.
  await sync();
  await page.waitForSelector('#gateSignin:not([hidden])');
  ok(!(await page.evaluate(() => location.hash)) && st.posts.length === 0, 'signed out: the sync is taken out of the address and kept, nothing sent');
  await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN);
  await page.reload();
  await page.waitForSelector('#rAsk:not([hidden])');
  ok((await page.textContent('#rAskText')).includes('BikeRider') && st.posts.length === 0, 'the first sync asks whether the Peloton name is yours before saving');
  await page.screenshot({ path: join(shots, 'desktop-rides.png') });
  st.failRides = 1;
  await page.click('#rYes');
  await note('went wrong');
  ok(!!(await page.evaluate(() => localStorage.getItem('cyclingLibraryRides'))), 'a failed save keeps the sync');
  await page.click('#rNote [data-r="retry"]');
  await note('Synced from BikeRider');
  // 230 workouts less 1 broken (index 150), 1 Just Ride, 1 run, 1 repeat = 226 classes
  const got = new Map(st.posts.flat().map((r) => [r[0], r]));
  ok(got.size === 226 && String(got.get(live[0][F.id])) === String([live[0][F.id], T0 - 3 * DAY, T0]) && !got.has(live[3][F.id]), 'sent: every cycling class once, first and last ride; no Just Ride, no run');
  ok((await page.textContent('#rNote')).includes('226 classes read, 226 new') && (await page.textContent('#rNote')).includes('couldn’t return 1 workout'), 'says how many, and that Peloton couldn’t return one workout');
  ok((await page.textContent('#rStatus')).startsWith('226 classes ridden') && !(await page.evaluate(() => localStorage.getItem('cyclingLibraryRides'))), 'My rides shows the total; nothing left waiting');
  // Progress: 2 live + 1 removed of 249, as the beta's grid. Expected tiles counted here from the catalog.
  const typeOf = (r) => r[F.rpzType] || CAT.types[r[F.types][0]], minOf = (r) => r[F.durS] / 60;
  const mine = [...live, gone[0]], doneIds = new Set([live[0], live[1], gone[0]].map((r) => r[F.id]));
  const pickOf = (f) => { const a = mine.filter(f); return [a.filter((r) => doneIds.has(r[F.id])).length, a.length]; };
  const tile = (m, t) => page.locator(`#vGrid td button[data-min="${m}"][data-type="${t}"]`);
  const items = () => page.locator('#vList li a[href*="onepeloton"]').count();
  await page.click('#rBack');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#dView:not([hidden])');
  ok((await page.textContent('#vDone')) === '3/249' && (await page.textContent('#vOf')) === '(1%)' && (await page.textContent('#vToGo')).startsWith('246 to go.'), 'progress: a removed class counts only because it was ridden (3 of 249)');
  ok(await page.isHidden('#vEdit') && await page.isHidden('#vNone') && await page.isHidden('#filters') && await page.isHidden('#listWrap'), 'the grid and its list have the page to themselves; no Edit for a tester');
  const shown = await page.$$eval('#vGrid td button', (bs) => bs.map((b) => [b.dataset.min, b.dataset.type, b.textContent]));
  ok(shown.length > 20 && shown.every(([m, t, x]) => x === pickOf((r) => minOf(r) === +m && typeOf(r) === t).join('/')) && shown.reduce((a, x) => a + +x[2].split('/')[1], 0) === 249, `every tile's score is right (${shown.length} tiles, 249 classes)`);
  const lens = new Set(mine.map(minOf)).size, types = new Set(mine.map(typeOf)).size;
  ok(await page.locator('#vGrid tbody tr').count() === (types > 7 && types > lens ? types : lens), `${types} types and ${lens} lengths: lengths go down the side unless there are too many types`);
  ok((await page.textContent('#vPicked')) === 'Classes' && await items() === 25 && (await page.textContent('#vMore')) === 'Show more (221 more)', 'starts on every class still to do, 25 at a time');
  const timers = await page.$$eval('#vList li', (ls) => ls.map((l) => [l.querySelector('a.btn').href.split('classId=')[1], l.querySelectorAll('a.btn')[1]?.getAttribute('href') || '']));
  ok(timers.some(([, h]) => h) && timers.every(([id, h]) => h === (CAT.rows.find((r) => r[F.id] === id)[F.hasZones] === 3 ? `https://sourdoughrides.com/ride/${id}/timer` : '')), 'a Timer button beside Peloton, for the classes that have one');
  await page.click('#vMore');
  ok(await items() === 50 && (await page.textContent('#vMore')) === 'Show more (196 more)', 'Show more: 25 more');
  // The other layouts
  const insOf = (r) => CAT.instructors[r[F.instructor]];
  const { shortNames, sidesOf } = await import('../progress.js').catch(() => import('data:text/javascript,' + encodeURIComponent(readFileSync(join(root, 'progress.js'), 'utf8'))));
  const sn = shortNames(['Sam Yo', 'Sam Lee', 'Denis Morton', 'Ann Bo & Cy Di', 'Multiple Instructors']);
  ok([...sn.values()].join('|') === 'Sam Y.|Sam L.|Denis|Ann & Cy|Multiple', 'first names, a last initial only where two share one');
  const mk = (min, type, ins) => ({ min, type, ins }), views = (...a) => sidesOf(a).views.join();
  ok(views(mk(45, 'PZ', 'A'), mk(45, 'PZE', 'B')) === 'ins-type' && views(mk(45, 'PZ', 'A'), mk(60, 'PZ', 'B')) === 'ins-min' && views(mk(45, 'PZ', 'A'), mk(60, 'PZE', 'A')) === 'min-type' &&
    views(mk(45, 'PZ', 'A'), mk(45, 'PZ', 'B')) === 'ins-type', 'one length: instructor × type; one type: instructor × length; one instructor: length × type; both one: by instructor');
  ok(await page.locator('#vViews button').count() === 3 && (await page.locator('#vViews [aria-pressed="true"]').textContent()) === 'Length × type', 'all three vary: a switch, starting on length × type');
  await page.click('#vViews [data-view="ins-type"]');
  const byIns = await page.$$eval('#vGrid td button', (bs) => bs.map((b) => [b.dataset.ins, b.dataset.type, b.textContent]));
  ok(byIns.every(([i, t, x]) => x === pickOf((r) => insOf(r) === i && typeOf(r) === t).join('/')) && byIns.reduce((a, x) => a + +x[2].split('/')[1], 0) === 249, `instructor × type: every tile's score is right (${byIns.length} tiles)`);
  const i0 = insOf(live[0]), who = pickOf((r) => insOf(r) === i0);
  await page.click(`#vGrid th button[data-ins="${i0}"]`);
  ok((await page.textContent('#vPicked')) === i0 && await items() === Math.min(25, who[1] - who[0]), 'an instructor: their classes, the full name over the list');
  await page.click('#vBack'); await page.click('#dItems .ditem'); await page.waitForSelector('#vGrid td');
  ok((await page.locator('#vViews [aria-pressed="true"]').textContent()) === 'Instructor × type', 'the layout is remembered for that challenge');
  await page.click('#vViews [data-view="min-type"]');
  // Corner, tile, row, column
  const say = (t) => (t === 'PZMax' ? 'PZM' : t);
  const [m0, t0] = [minOf(live[0]), typeOf(live[0])], one = pickOf((r) => minOf(r) === m0 && typeOf(r) === t0);
  await tile(m0, t0).click();
  ok((await page.textContent('#vPicked')) === `${m0} min ${say(t0)}` && (await page.textContent('#vCounts')).startsWith(one[0] + ' ✓') && await items() === Math.min(25, one[1] - one[0]), `a tile: ${m0} min ${t0}, its ${one[1] - one[0]} left`);
  await page.click(`#vGrid th button[data-min="${m0}"]`);
  const row = pickOf((r) => minOf(r) === m0);
  ok((await page.textContent('#vPicked')) === m0 + ' min' && await items() === Math.min(25, row[1] - row[0]) && await page.locator('#vGrid td.inside').count() === shown.filter((x) => +x[0] === m0).length, 'a length: every type of it, its tiles outlined');
  await page.click(`#vGrid th button[data-type="${t0}"]`);
  const colm = pickOf((r) => typeOf(r) === t0);
  ok((await page.textContent('#vPicked')) === say(t0) && await items() === Math.min(25, colm[1] - colm[0]), 'a type: every length of it');
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: join(shots, 'desktop-progress.png') });
  await page.click('#vGrid [data-all]');
  ok(await page.isDisabled('#vSort [data-by="ridden"]'), 'Ridden is off while done ones are hidden');
  await page.check('#vShowDone');
  ok(await page.locator('#vList li.done').count() === 3 && (await page.locator('#vList li').first().textContent()).includes('Ridden Dec 1, 2026, first Nov 28, 2026') && (await page.textContent('#vMore')) === 'Show more (224 more)', 'Show done: last ridden first, with the dates');
  ok((await page.locator('#vList li').nth(2).textContent()).includes('removed by Peloton'), 'the removed one says so');
  await page.click('#vSort [data-by="aired"]');
  const airs = mine.map((r) => r[F.aired]).sort((a, b) => b - a), firstTitle = () => page.locator('#vList li a.btn').first().getAttribute('href');
  ok((await firstTitle()).endsWith(mine.find((r) => r[F.aired] === airs[0])[F.id]), 'Aired: newest first');
  await page.click('#vSort [data-by="aired"]');
  ok((await firstTitle()).endsWith(mine.find((r) => r[F.aired] === airs.at(-1))[F.id]), 'Aired again: oldest first');
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  await go(page, 'challenges');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  ok(await page.isChecked('#vShowDone'), 'Show done is remembered');
  // Marking by hand
  await page.uncheck('#vShowDone');
  const first = page.locator('#vList li').first(), mid = await first.locator('.mk').getAttribute('data-id');
  st.failMark = 1;
  await first.locator('.mk').click();
  await page.waitForSelector('#vNote.bad');
  ok((await page.textContent('#vDone')) === '3/249' && (await first.locator('.mk').getAttribute('data-id')) === mid && !st.marks.size, 'a mark that can\'t be saved goes back, and says so');
  await first.locator('.mk').click();
  ok((await page.textContent('#vDone')) === '4/249' && (await first.locator('.mk').getAttribute('data-id')) !== mid && (await page.textContent('#vNote')).startsWith('Marked done'), 'the circle marks a class done: the score moves and it leaves the to-do list');
  await page.click('#vNote button');
  ok((await page.textContent('#vDone')) === '3/249' && (await first.locator('.mk').getAttribute('data-id')) === mid, 'Undo brings it back');
  await first.locator('.mk').click();
  await page.waitForFunction(() => document.getElementById('vDone').textContent === '4/249');
  await page.waitForTimeout(100);
  ok(st.markCalls.map((c) => c[0]).join() === 'PUT,DELETE,PUT' && st.marks.has(mid), 'quick taps are saved in the order made');
  await page.check('#vShowDone');
  await page.click('#vSort [data-by="ridden"]');
  const fourth = page.locator('#vList li').nth(3);
  ok(await page.locator('#vList span.mk.ok').count() === 3 && (await fourth.textContent()).includes('marked done by you') && (await fourth.locator('.mk').getAttribute('aria-pressed')) === 'true', 'Show done: the hand mark after the three rides, which have no circle to tap');
  await page.screenshot({ path: join(shots, 'desktop-marks.png') });
  await page.click('#vBack');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  ok((await page.textContent('#vDone')) === '4/249', 'opened again: the mark is kept');
  ok(st.opens[0] === 'all' && st.opens.at(-1) === 'mine', 'opened again after a mark: only my rides and marks are sent, not the class list');
  await page.click('#vBack');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  ok(st.opens.at(-1) === 'same' && (await page.textContent('#vDone')) === '4/249' && await page.locator('#vList span.mk.ok').count() === 3 && await page.locator('#vList button.mk[aria-pressed="true"]').count() === 1,
    'opened with nothing changed: nothing is sent, and the score, rides and mark are all there');
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  await go(page, 'challenges');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  ok(st.opens.at(-1) === 'same' && (await page.textContent('#vDone')) === '4/249', 'after a reload too');
  // Another rider in this browser saw a newer class list: my copy of my rides belongs to the older one, so it's asked for again.
  await page.evaluate(async () => {
    const c = await caches.open('cyclinglibrary-progress'), url = (await c.keys()).find((r) => r.url.includes('/mine?')).url, mine = await (await c.match(url)).json();
    await c.put(url, new Response(JSON.stringify({ ...mine, of: 'older', rides: [] })));
  });
  await page.click('#vBack');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  ok(st.opens.at(-1) === 'mine' && (await page.textContent('#vDone')) === '4/249', 'rides kept from an older class list are not used with a newer one');
  // The score card's buttons (21j)
  await page.click('#vBuddies');
  ok((await page.textContent('#vSoon')).includes('isn’t in the library yet') && await page.isVisible('#vSoon'), '👥 says buddies aren’t in the library yet');
  await page.uncheck('#vShowDone');
  await page.click('#vRecent');
  const recent = await page.$$eval('#vList li', (l) => l.map((x) => x.textContent));
  ok(recent.length === 4 && recent[0].includes('Ridden Dec 1, 2026') && recent[3].includes('marked done by you') && await page.isHidden('#vSort') && await page.isHidden('#vSoon'), '📈 lists what’s done, last ridden first, hand marks last');
  await page.click('#vRecent');
  ok((await page.textContent('#vPicked')) === 'Classes' && await items() === 25 && !(await page.isChecked('#vShowDone')), '📈 again: back to every class, Show done as it was');
  await page.click('#vSyncBtn');
  ok(await page.isVisible('#ridesView') && await page.isHidden('#dView') && (await page.getAttribute('#ridesBtn', 'aria-current')) === 'page', '↻ opens My rides, and the menu says so');
  // Short type names, explained under the grid, with the full ones for screen readers
  const { shortTypes, gridOf } = await import('../progress.js').catch(() => import('data:text/javascript,' + encodeURIComponent(readFileSync(join(root, 'progress.js'), 'utf8'))));
  const odd = ['PZMax', 'PZ', 'Low Impact', 'Power Zone', 'Heart Rate Zone', 'Tabata', 'Tabloid', 'DJ Set', 'Live DJ'], sh = shortTypes(odd);
  ok(odd.map((t) => sh.get(t)).join() === 'PZM,PZ,LI,PWR,HRZ,TAB,TA2,DS,DJ', 'short type names: the known ones, others by initials or letters, never two the same');
  const turned = (t, l) => { const v = { type: Array.from({ length: t }, (_, i) => 'T' + i), min: Array.from({ length: l }, (_, i) => i) }; return gridOf([], 'min-type', v).rows; };
  ok(turned(7, 1) === 'min' && turned(8, 8) === 'min' && turned(8, 6) === 'type', 'lengths down the side; types only with more than 7 of them and more than lengths');
  await go(page, 'challenges');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#vList li');
  const key = await page.textContent('#vKey'), lit = page.locator('#vGrid th button[data-type="Low Impact"]');
  ok(key.includes('LI Low Impact') && !key.includes('PZE') && (await lit.textContent()) === 'LI' && (await lit.getAttribute('aria-label')) === 'Low Impact', 'the grid says LI, the line under it Low Impact, and so does a screen reader');
  const sizes = await page.$$eval('#vGrid td button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), b.scrollWidth > b.clientWidth]; }));
  ok(Math.max(...sizes.map((x) => x[0])) - Math.min(...sizes.map((x) => x[0])) <= 1 && new Set(sizes.map((x) => x[1])).size === 1 && !sizes.some((x) => x[2]), `every tile is the same size (${sizes[0][0]}×${sizes[0][1]}) and its number fits`);
  ok(await page.$eval('.gridwrap', (g) => g.scrollWidth <= g.clientWidth), 'a grid with many lengths and types fits its card');
  await go(page, 'classes');
  ok(await page.isVisible('#listWrap') && await count(page) === visibleCount() && await page.locator('#list .row').count() > 5 && await page.isHidden('#designer'), '☰ › Classes: browsing is back, the list drawn');
  // The next sync: only the newest page, a week back, saved without asking.
  p.workouts.unshift(w(live[4], T0 + DAY)); p.broken = []; st.posts.length = 0; const getsBefore = st.rideGets;
  await sync();
  await note('Synced');
  ok(p.pages.length === 1 && st.posts.flat().length === 4 && st.posts.flat().some((r) => r[0] === live[4][F.id]), 'the next sync reads one page and sends the last week');
  ok((await page.textContent('#rNote')).includes('4 classes read, 1 new'), 'and saves it without asking');
  ok(st.rideGets === getsBefore, 'the total comes with the answer to the sync: no second call');
  // Another Peloton account in the same browser
  p.name = 'SomeoneElse'; st.posts.length = 0;
  await sync();
  await page.waitForSelector('#rAsk:not([hidden])');
  ok((await page.textContent('#rAskText')).includes('SomeoneElse') && (await page.textContent('#rAskText')).includes('BikeRider'), 'another Peloton name: asks first, naming both');
  await page.click('#rNo');
  await note('nothing was saved');
  ok(st.posts.length === 0, 'No: nothing sent');
  p.name = 'BikeRider';
  // Delete, then an ordinary sync says the older rides are missing; a full read brings them back.
  page.once('dialog', (d) => d.accept());
  await page.click('#rDelete');
  await note('Deleted: 227 classes and 1 hand mark');
  ok(st.rides.size === 0 && st.marks.size === 0 && (await page.textContent('#rStatus')) === 'No rides saved yet.' && await page.isHidden('#rDelete') && !(await page.evaluate(() => localStorage.getItem('cyclingLibraryPeloton'))), 'Delete my rides: gone here and there, and the Peloton name forgotten');
  ok(!(await page.evaluate(() => caches.has('cyclinglibrary-progress'))), 'and the copies of opened challenges with my rides in them');
  await sync();
  await page.click('#rYes');
  await note('only your newest rides');
  ok(st.rides.size === 4, 'an ordinary sync after a delete says the older rides are missing');
  await sync('#libfull');
  await note('228 classes read');
  ok(st.rides.size === 228 && p.pages.length === 3, 'Read all my rides reads every page again');
  // A sync that can't be read
  await page.goto('about:blank');
  await page.goto(LIVE + '#ls=broken&f=1&u=BikeRider&v=1');
  await note('couldn’t be read');
  ok(st.rides.size === 228, 'an unreadable sync saves nothing and offers a full read');
  // The workouts file
  st.rides.clear(); st.posts.length = 0;
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`, utc = (s) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' (+00:00)';
  const line = (r, t, over = {}) => [utc(t), CAT.instructors[r[F.instructor]], r[F.durS] / 60, over.d || 'Cycling', over.t || r[F.title], utc(r[F.aired])].map(cell).join(',');
  const csv = ['Workout Timestamp,Instructor Name,Length (minutes),Fitness Discipline,Title,Class Timestamp', line(live[5], T0), line(live[5], T0 + DAY), line(live[6], T0),
    line(live[7], T0, { t: '5 min Cool Down Ride' }), line(live[8], T0, { d: 'Running' })].join('\n');
  await page.setInputFiles('#rFile', { name: 'BikeRider_workouts.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await note('From your file: 3 of 4 class rides matched');
  ok(st.posts.flat().length === 2 && String(st.rides.get(live[5][F.id])) === String([T0, T0 + DAY]) && (await page.textContent('#rLeftSum')) === '1 ride not matched' && (await page.textContent('#rLeftList')).includes('Cool Down'), 'a workouts file: matched by title, time and length; the rest listed');
  // Identical classes (Peloton's programs: same title, instructor, length and time)
  const { matchCsv } = await import('../csv.js');
  const tw = (id, ins) => ({ id, title: '60 min Power Zone Endurance Ride', ins, aired: 1652450400, min: 60 }), twins = [tw('b1', 'Ben A'), tw('b2', 'Ben A'), tw('c1', 'Chris D')];
  const file = (...rs) => 'Workout Timestamp,Instructor Name,Length (minutes),Fitness Discipline,Title,Class Timestamp\n' +
    rs.map(([d, i]) => `2022-06-0${d} 10:00 (UTC),${i},60,Cycling,60 min Power Zone Endurance Ride,2022-05-13 14:00 (UTC)`).join('\n');
  const m1 = matchCsv(file([1, 'Ben A'], [3, 'Chris D']), twins), m2 = matchCsv(file([5, 'Ben A'], [1, 'Ben A'], [2, 'Ben A']), twins), at = (d) => Date.UTC(2022, 5, d, 10) / 1000;
  ok(m1.rides.length === 1 && m1.rides[0][0] === 'c1' && m1.unsure.length === 1, 'two identical classes, one ride: not guessed, listed');
  ok(JSON.stringify(m2.rides) === JSON.stringify([['b1', at(1), at(5)], ['b2', at(2), at(2)]]) && m2.matched === 3 && !m2.unsure.length, 'two identical classes, three rides: both count');
  ok(matchCsv(file([1, 'Ben A'], [1, 'Ben A']), twins).rides.length === 0, 'the same ride twice in a file is one ride');
  await page.setInputFiles('#rFile', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2') });
  await note('isn’t a Peloton workouts file');
  ok(st.posts.length === 1, 'another CSV: refused, nothing sent');
  // Help and privacy
  await page.click('#ridesView .hq');
  await page.waitForSelector('#helpView[open] #h-rides[open]');
  await page.click('#helpClose');
  await page.click('#ridesView [data-help="h-privacy"]');
  await page.waitForSelector('#helpView[open] #h-privacy[open]');
  ok(true, 'Help: My rides’ ? and “What’s kept about you” open their topics');
  await page.click('#helpClose');
  await page.goto(BASE);
  await page.waitForSelector('#work:not([hidden])');   // settled: the next test changes the Worker's answers
}

// ---- my power over the zones (21g) ----
/** 30 minutes for the graph: a warm-up, efforts in zones 6 and 4 with rests, a cool-down. */
const POWER_ZONES = [[300, 2], ...Array.from({ length: 11 }, (_, i) => [[60, i % 2 ? 4 : 6], [65, 1.5]]).flat(), [5, 2], [120, 1]];
const POWER_SEG = (() => { let t = 60; return POWER_ZONES.flatMap(([s, z]) => { t += s; return [t - s, t - 1, z]; }); })();
async function powerTests(browser, name, opts) {
  const phone = !!opts.hasTouch, say = (c, m) => ok(c, `${name}: ${m}`), errs = [];
  const ctx = await browser.newContext({ ...opts, ...(phone ? {} : { permissions: ['clipboard-read', 'clipboard-write'] }) }), st = fakeWorker(ctx), page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errs.push(e.message));
  // Six finished rides, newest first: two of the Tabata class, a Power Zone class, two others, and one too many; around them what must be left out.
  const tab = CAT.rows[ZONED[0]], pz = CAT.rows.find((r) => r[F.hasZones] === 3 && !r[F.purged]), rest = CAT.rows.filter((r) => !r[F.hasZones] && !r[F.purged]).slice(0, 3), wid = (n) => String(n).repeat(32);
  const w = (n, row, over = {}) => ({ id: wid(n), start_time: T0 - n * DAY, fitness_discipline: 'cycling', status: 'COMPLETE', total_work: 5e5, ride: { id: row[F.id] }, ...over });
  const at = (s) => { let t = 0; return POWER_ZONES.find(([n]) => (t += n) > s)[1]; }, W = [0, 90, 130, 165, 195, 225, 270, 320];
  const watts = (s) => W[Math.floor(at(s))] + (s * 37) % 21 - 10, secs = Array.from({ length: 1800 }, (_, i) => i + 1);
  const p = { name: 'BikeRider', pages: [], broken: [], me: { default_max_heart_rate: 181.4, cycling_ftp: 199 },
    workouts: [w(8, tab, { status: 'IN_PROGRESS' }), w(9, tab, { total_work: 0 }), w(7, tab, { fitness_discipline: 'running' }), { ...w(6, tab), ride: { id: '0'.repeat(32) } }, w(1, tab), w(2, pz), w(3, tab), w(4, rest[0]), w(5, rest[1]), { ...w(6, rest[2]), id: 'b'.repeat(32) }]
      .sort((a, b) => b.start_time - a.start_time),
    power: (id, graph) => !graph ? (id === wid(4) ? null : { ftp_info: { ftp: 200 } }) : { seconds_since_pedaling_start: secs, metrics: [{ slug: 'output', values: secs.map((s) => watts(s - 1)) },
      ...(id === wid(3) ? [] : [{ slug: 'cadence', values: secs.map((s) => 70 + at(s - 1) * 5 + s % 5) }, { slug: 'heart_rate', values: secs.map((s) => (s === 7 ? null : Math.round(110 + 45 * Math.min(1, s / 900)))) }])] } };
  await fakePeloton(ctx, p);
  const code = JSON.parse(/LIBRARY_SYNC = (".*");/.exec(readFileSync(join(root, 'bookmark.js'), 'utf8'))[1]);
  const sync = async () => {
    await page.goto('https://members.onepeloton.com/profile/workouts');
    await page.evaluate(() => localStorage.setItem('auth', JSON.stringify({ body: { access_token: 'good' }, expiresAt: 4e9 })));
    p.asked = [];
    await page.evaluate((c) => { location.href = c; }, code);
    await page.waitForURL(LIVE + '**');
  };
  const note = (t) => page.waitForFunction((x) => !document.getElementById('rNote').hidden && document.getElementById('rNote').textContent.includes(x), t);
  const free = () => page.waitForFunction(() => !document.getElementById('rPower').disabled);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= screen.width);
  await page.goto(LIVE); await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN);

  // Off: a sync brings the power, the page sends none of it
  await sync(); await page.waitForSelector('#rAsk:not([hidden])'); await page.click('#rYes'); await note('Synced from BikeRider');
  say(!(await page.isChecked('#rPower')) && !st.powerPosts.length && !st.saved.size && await page.evaluate(() => localStorage.getItem('rpzMaxHr')) === null && !(await page.evaluate(() => localStorage.getItem('cyclingLibraryRides'))), 'off to start: a sync saves the rides and drops their power, sending none');
  say(p.asked.filter((u) => u.endsWith('performance_graph?every_n=1')).length === 5, 'the bookmark reads the newest 5 finished rides');
  // On: the sync that just came in is saved, without another
  await page.click('#rPower'); await page.waitForSelector('#rPowerList li'); await free();
  const sent = st.powerPosts[0], mean = (f, k) => Math.round([0, 1, 2, 3, 4].reduce((a, i) => a + f(k * 5 + i), 0) / 5);
  say(sent.map((t) => t.w[0]).join('') === '12345' && sent.every((t) => t.s === 5 && t.p.length === 360 && t.p.every((v, k) => v === mean(watts, k))), 'on: the last sync is saved at once, each ride as true 5 s averages');
  say(sent[0].h[1] === Math.round([6, 8, 9, 10].reduce((a, s) => a + Math.round(110 + 45 * s / 900), 0) / 4) && !sent[2].h.length && !sent[2].r.length && sent[0].ftp === 200 && sent[3].ftp === 199, 'a missing second is left out of the average; no heart rate stays none; the FTP of the ride, else my own');
  say(await page.evaluate(() => localStorage.getItem('rpzMaxHr')) === '181', 'Peloton’s max heart rate stays in this browser');
  say(await page.locator('#rPowerList li').count() === 5 && await page.locator('#rPowerList .graph').count() === 2 && (await page.textContent('#rPowerList')).includes('No zones here') && await fits(), 'My rides lists the 5, with Graph on those of a class with our zones');
  await page.locator('#rPowerBox').scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `power-rides-${name.replace(' ', '-')}.png`) });
  // The next sync: sent again without asking; trouble with it loses no rides
  st.failPower = 1; await sync(); await note('couldn’t be saved');
  say((await page.textContent('#rNote')).includes('Synced from BikeRider') && st.saved.size === 5, 'when the power can’t be saved, the rides are, and it says so');
  await sync(); await note('The power of your newest 5 rides is in too');
  // An older Library Sync
  await page.goto('about:blank');
  const { deflateRawSync } = await import('node:zlib');
  await page.goto(LIVE + '#ls=' + deflateRawSync(JSON.stringify([[tab[0], T0, T0]])).toString('base64url') + '&f=0&u=BikeRider&k=0&v=1'); await note('1 class read');
  say((await page.textContent('#rPowerText')).includes('brings no power') && st.saved.size === 5, 'a Library Sync from before: says to set it up again, and keeps what is saved');

  // In the class list, after a reload: known from the catalog's own answer
  await page.goto('about:blank'); const gets = st.rideGets;
  const dayOf = (d) => new Date((tab[F.aired] + d * DAY) * 1000).toISOString().slice(0, 10);
  await page.goto(LIVE + `#q=tabata&from=${dayOf(-1)}&to=${dayOf(1)}`); await page.waitForSelector('#list .graph');
  const row = page.locator('#list .row:has(.graph)');
  say(await row.count() === 1 && await row.locator(`a.timer[href="timer.html?class=${tab[0]}"]`).isVisible() && st.rideGets === gets && await fits() && await row.evaluate((r) => r.scrollHeight <= r.clientHeight + 1), 'the class list: Graph beside Timer on that class only, with no request of its own');
  await row.scrollIntoViewIfNeeded(); await row.screenshot({ path: join(shots, `power-list-${name.replace(' ', '-')}.png`) });
  await row.locator('.graph').click();
  await page.waitForSelector('#wGraph svg [data-trace="power"]');
  const svg = () => page.evaluate(() => { const s = document.querySelector('#wGraph svg'); return { text: s.textContent, h: +s.getAttribute('height'), w: +s.getAttribute('width'), traces: [...s.querySelectorAll('[data-trace]')].map((t) => t.dataset.trace).join() }; });
  const sw = (k) => page.click(`#wKeys [data-sw="${k}"]`), on = (k) => page.getAttribute(`#wKeys [data-sw="${k}"]`, 'aria-pressed');
  let g = await svg();
  say(g.traces === 'power' && g.text.includes('BikeRider') && !/\dW(?!ARM)|NP|kJ/.test(g.text) && await on('hide') === 'true' && await page.inputValue('#wFtp') === '200' && await page.isVisible('#wDraft'), 'the graph: my line and name over the zones, Private on (no watts), the ride’s FTP, marked as a draft');
  say(phone ? g.w < 400 : g.w === 1120, phone ? 'drawn at the phone’s size' : 'the full graph');
  const plain = g.h;
  await sw('hr'); await sw('cad'); g = await svg();
  say(g.traces === 'power,hr,cad' && g.h > plain && await page.isHidden('#wMsg'), 'HR and RPM: a strip each');
  await page.screenshot({ path: join(shots, `power-private-${name.replace(' ', '-')}.png`) });
  await sw('hide'); g = await svg();
  const { rideStats, perSecond } = await import('../power-graph.js'), stats = rideStats(perSecond(sent[0].p, 5, 1800), 200);
  say(g.text.includes(`${stats.avg}W`) && g.text.includes(`${stats.np}W`) && g.text.includes(`${stats.kj}kJ`) && g.text.includes('110') && g.text.includes(String(stats.tss)), `Private off: my numbers (${stats.avg} W, NP ${stats.np}, ${stats.kj} kJ, TSS ${stats.tss}) and the watts between the zones`);
  await page.screenshot({ path: join(shots, `power-${name.replace(' ', '-')}.png`) });
  const before = g.h; await sw('tall'); say((await svg()).h > before * 1.15, 'Tall: taller strips');
  await sw('tall'); await sw('smooth'); say(await on('smooth') === 'false', 'Smooth turns off');
  await sw('power'); say((await svg()).traces === 'hr,cad' && !(await svg()).text.includes('kJ'), 'Pwr off: my line and its numbers go');
  await sw('power');
  await page.fill('#wFtp', '20'); say((await page.textContent('#wMsg')).includes('Enter your FTP') && await page.isDisabled('#wCopy'), 'an FTP out of range: asks for one, nothing to copy');
  await page.fill('#wFtp', '250'); say((await svg()).text.includes('138') && await page.evaluate(() => localStorage.getItem('rpzFtp')) === '250', 'another FTP: drawn against it, and remembered');
  await page.fill('#wMax', ''); say((await page.textContent('#wMsg')).includes('max heart rate') && await page.evaluate(() => localStorage.getItem('rpzMaxHr')) === null, 'no max heart rate: asks for one');
  await page.fill('#wMax', '185');
  // The other ride of the class has no heart rate or cadence
  say(await page.locator('#wRide option').count() === 2, 'two rides of the class: a picker');
  await page.selectOption('#wRide', wid(3)); await page.waitForFunction(() => document.querySelector('#wGraph svg') && document.querySelector('#wKeys [data-sw="hr"]').disabled);
  say((await svg()).traces === 'power' && await page.isDisabled('#wKeys [data-sw="cad"]') && await page.inputValue('#wFtp') === '200', 'a ride without heart rate or cadence: those are off');
  await page.selectOption('#wRide', wid(1)); await page.waitForFunction(() => document.querySelectorAll('#wGraph [data-trace]').length === 3);
  say(await page.evaluate(() => { const b = document.getElementById('powerBox'); return b.scrollWidth <= b.clientWidth; }) && await fits(), 'nothing runs off the side');
  if (!phone) {
    await page.click('#wCopy'); await page.waitForFunction(() => document.getElementById('wSaid').textContent);
    const png = await page.evaluate(async () => { const [i] = await navigator.clipboard.read(), b = await createImageBitmap(await i.getType('image/png')); return [b.width, b.height]; });
    say((await page.textContent('#wSaid')).startsWith('Graph copied') && png[0] === 2240 && png[1] === (478 + 260 + 52) * 2, `Copy: the full graph as a picture (${png.join(' × ')})`);
  }
  await page.click('#wClose');
  const asked = st.powerGets; await page.click('#list .graph'); await page.waitForSelector('#wGraph [data-trace="hr"]');
  say(st.powerGets === asked, 'opened again: not fetched again, and the switches as left');
  await page.keyboard.press('Escape');
  // A challenge's list
  st.challenges.set('c00000000000p', { id: 'c00000000000p', name: 'Power', version: 1, classCount: 2, savedName: 'Jim', savedAt: '2026-12-21T20:00:00.000Z', definition: {}, ids: [tab[0], pz[0], rest[0][0]] });
  await go(page, 'challenges'); await page.click('#dItems .ditem'); await page.waitForSelector('#vList li');
  if (await page.isVisible('#vShowDone')) await page.check('#vShowDone');
  say(await page.locator('#vList .graph').count() === 1 && await fits(), 'a challenge: Graph on that class');
  // Off again
  await go(page, 'rides'); await page.waitForSelector('#rPowerList li'); await free();
  page.once('dialog', (d) => d.dismiss()); await page.click('#rPower');
  say(await page.isChecked('#rPower') && st.saved.size === 5, 'turning it off asks first; No keeps it');
  page.once('dialog', (d) => d.accept()); await page.click('#rPower'); await page.waitForFunction(() => !document.querySelector('#rPowerList li')); await free();
  say(!(await page.isChecked('#rPower')) && !st.power && !st.saved.size, 'off: the saved rides are deleted');
  await go(page, 'classes'); say(await page.locator('#list .row').count() > 0 && await page.locator('#list .graph').count() === 0, 'and the Graph buttons are gone');
  // Delete my rides takes it all
  await sync(); await note('Synced'); await page.click('#rPower'); await page.waitForSelector('#rPowerList li'); await free();
  page.once('dialog', (d) => d.accept()); await page.click('#rDelete'); await note('the power of 5 rides');
  say(!st.saved.size && !st.power && !(await page.isChecked('#rPower')) && await page.locator('#rPowerList li').count() === 0, 'Delete my rides: the saved power goes too, and saving is off');
  say(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await ctx.close();
}

// ---- zone review (21e) ----
/** A made-up profile: [seconds, zone, resistance, cadence] a piece, the video starting 60 s before the pedalling. */
function zoned(list) {
  let t = 60; const seg = [], targets = [];
  for (const [sec, z, r, c] of list) { seg.push(t, t + sec - 1, z); targets.push([t, t + sec - 1, r - 5, r + 5, c - 5, c + 5]); t += sec; }
  return { seg, ruleSeg: seg, targets, status: 'draft', author: null, version: 1, updatedAt: '2026-12-24T12:00:00.000Z', ped: 60, main: [60 + list[0][0], t - 60] };
}
async function reviewTests(browser, name, opts) {
  console.log(`Zone review (${name})`);
  const ctx = await browser.newContext(opts), st = fakeWorker(ctx), phone = !!opts.hasTouch, errs = [];
  const [tab, hiit, prog] = ZONED.map((i) => CAT.rows[i][0]);
  const tabata = Array.from({ length: 48 }, (_, i) => i % 2 ? [10, 1, 25, 80] : [20, 6, 60, 95]);
  st.zones.set(tab, zoned([[300, 2, 30, 85], ...tabata, [720, 1, 28, 80], [60, 1, 25, 80]]));
  st.zones.set(hiit, zoned([[300, 2, 30, 85], [600, 3.5, 45, 80], [840, 5, 55, 80], [60, 1, 25, 80]]));
  st.zones.set(prog, zoned([[300, 2, 30, 85], [300, 2, 35, 85], [180, 3, 40, 85], [120, 3.5, 45, 85], [60, 4, 50, 85], [180, 2, 25, 85], [600, 5, 55, 80], [60, 1, 25, 80]]));
  await ctx.addInitScript((t) => localStorage.setItem('rpzToken', t), TOKEN);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  let asked = 0, yes = false;
  p.on('dialog', (d) => { asked++; return yes ? d.accept() : d.dismiss(); });
  const text = (s) => p.textContent(s), tap = (s) => p.locator(s).click(), Z = (w) => tap(`#zClass [data-z="${w}"]`), fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const shown = async () => [await text('.zseg b'), await text('.zseg .num')].join(', ');
  await p.goto(BASE); await p.waitForSelector('#work:not([hidden])');
  await p.click('#menuBtn');
  ok(await p.isHidden('#zonesBtn'), 'not offered to a designer who isn\'t a reviewer');
  st.reviewer = true;
  await p.reload(); await p.waitForSelector('#work:not([hidden])');
  await go(p, 'zones'); await p.waitForSelector('.zitem');
  ok((await p.$$eval('.zitem', (b) => b.map((x) => x.dataset.id))).join() === [prog, hiit, tab].join(), 'the Progression first, though the oldest; then newest first');
  ok((await p.locator('.zitem .zb').allTextContents()).every((t) => t === 'Draft') && (await text('#zCount')).startsWith('3 classes to review'), 'each one labelled a draft');
  ok(await p.isHidden('#listWrap') && await p.isHidden('#dList') && await fits(), 'the review has the page to itself, nothing runs off the screen');
  await p.screenshot({ path: join(shots, `zones-${name}-list.png`) });
  await p.selectOption('#zKind', 'tab');
  ok(await p.locator('.zitem').count() === 1, 'one type of class only');
  await p.selectOption('#zKind', '');

  await tap(`.zitem[data-id="${prog}"]`); await p.waitForSelector('#zSvg');
  ok(await p.isVisible('#zSide') === !phone && await fits(), phone ? 'the class has the screen to itself' : 'the list stays beside the class');
  ok(await p.locator('.zbar').count() === 8 && await p.locator('.ztar').count() === 16 && await shown() === 'Segment 3 of 8, 10:00 to 13:00', 'the graph: zones, resistance and cadence; times from the pedalling start');
  ok((await text('#zClass')).includes('resistance 35–45, cadence 80–90. The rule said 3') && (await text('#zClass h2')).includes('Draft') && (await text('[data-z="approve"]')) === 'Accept draft' && await p.isDisabled('[data-z="save"]'), 'what Peloton asks and what the rule said; nothing to save yet');
  ok(await p.$$eval('#zClass button', (b) => b.every((x) => { const r = x.getBoundingClientRect(), c = document.getElementById('zClass').getBoundingClientRect(); return r.left >= c.left && r.right <= c.right; })), 'every button inside the card');
  await p.screenshot({ path: join(shots, `zones-${name}-class.png`), fullPage: true });
  // The checks (21k): TSS, the comparison, the cues and the limits, following the edits
  const sum = await text('.zsum'), key = () => text('.zkey');
  ok(/^\s*\d+\s*TSS/.test(sum) && /\d\.\d\s*TSS\/min \(ex WU & CD\)/.test(sum) && /Like a ride (between|below|above|at the level of) .*Power Zone/.test(sum), 'TSS, TSS/min to one decimal and the Power Zone rides beside it');
  ok((await key()).includes('0 against the cue') && (await text('.zlim .hard')).includes('at zone 5 and up'), 'the cues counted; ten minutes of zone 5 in red');
  await p.locator('.zlim .hard button').first().click(); ok((await text('.zseg b')) === 'Segment 7 of 8', 'a limit\'s time goes to its segment');
  for (let i = 0; i < 4; i++) await Z('prev');
  await tap('[data-zone="5"]');
  ok((await key()).includes('1 against the cue') && await p.locator('.zcue.against').count() === 1, 'zone 3 made 5: the next step up is now a step down, in red');
  await Z('next'); ok((await text('.zsay.against')).includes('RxC up 13%, the zone goes the other way, 5 to 3.5'), 'and in words');
  await p.screenshot({ path: join(shots, `zones-${name}-alert.png`), fullPage: true });
  await Z('prev'); await Z('next'); await Z('next');
  await p.locator('#zGraph').evaluate((g) => g.scrollIntoView({ block: 'center' }));
  const mark = await p.locator('.zcue.against circle').boundingBox();
  await p.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2); ok((await text('.zseg b')) === 'Segment 4 of 8', 'a tap on a mark picks the segment it starts');
  await Z('undo'); ok((await key()).includes('0 against the cue'), 'undone, and the mark is gone');
  // Pick by tapping the graph, above a low bar too
  await p.locator('#zGraph').evaluate((g) => g.scrollIntoView({ block: 'center' }));
  const box = await p.locator('#zSvg').boundingBox();
  const at = async (min, y) => p.mouse.click(box.x + (34 + (min / 30) * (box.width - 40)), box.y + y);
  await at(24, 60); ok((await text('.zseg b')) === 'Segment 7 of 8', 'a tap on the graph picks the segment there');
  await at(16.5, 30); ok((await text('.zseg b')) === 'Segment 6 of 8', 'above a low bar too');
  await Z('prev'); await Z('prev');
  // Edit: zone, ends, split, join, undo
  await tap('[data-zone="5"]');
  ok((await p.getAttribute('[data-zone="5"]', 'aria-pressed')) === 'true' && (await text('[data-z="approve"]')) === 'Approve my version' && (await text('#zClass h2')).includes('Not saved'), 'a zone changed: approve says it\'s my version');
  await Z('b+'); await Z('a-');
  ok(await shown() === 'Segment 4 of 8, 12:55 to 15:05', 'both ends moved by 5 seconds');
  await Z('split'); ok((await text('.zseg b')) === 'Segment 4 of 9', 'split in two');
  await Z('undo'); await Z('join'); ok(await shown() === 'Segment 4 of 7, 12:55 to 16:00', 'undone; joined with the next');
  await Z('undo'); await Z('undo'); await Z('undo');
  ok(await shown() === 'Segment 4 of 8, 13:00 to 15:00', 'undo goes back a step at a time');
  for (let i = 0; i < 14; i++) await Z('b+');
  ok(await shown() === 'Segment 4 of 8, 13:00 to 15:55', 'the next segment keeps 5 seconds');
  for (let i = 0; i < 11; i++) await Z('undo');
  ok(await p.isDisabled('[data-z="undo"]') === false, 'steps left to undo');
  // Leaving with unsaved changes asks; the menu keeps them
  await Z('skip'); ok(asked === 1 && (await text('#zClass h2')).includes('Progression'), 'Skip asks before dropping changes');
  await go(p, 'classes'); await go(p, 'zones'); ok((await text('#zClass h2')).includes('Not saved'), 'another page and back: the changes are still there');
  await Z('save'); await p.waitForFunction(() => document.getElementById('zNote').textContent.includes('Draft saved'));
  const s1 = st.zoneSaves[0];
  ok(s1.id === prog && s1.approve === false && s1.baseVersion === 1 && s1.seg[11] === 5 && s1.seg.every((v, i) => i % 3 || !i || v === s1.seg[i - 2] + 1), 'saved as a draft, without gaps');
  ok((await text('#zClass h2')).includes('Edited draft') && (await p.locator(`.zitem[data-id="${prog}"] .zb`).textContent()) === 'Edited draft', 'and labelled so');
  await Z('approve'); await p.waitForFunction(() => document.querySelector('#zClass h2').textContent.includes('HIIT'));
  ok(st.zoneSaves[1].approve && st.zoneSaves[1].baseVersion === 2 && (await text('#zNote')).startsWith('Approved: 30 min Progression Ride'), 'approved, and the next class opens');
  // Someone else saved it first
  st.zones.get(hiit).version = 5;
  await Z('approve'); await p.waitForFunction(() => document.getElementById('zNote').textContent.includes('changed since'));
  ok(st.zoneSaves.length === 2 && (await text('#zClass h2')).includes('HIIT'), 'a stale save says so and stays');
  // Short efforts: too narrow to tap, so ‹ ›
  await Z('skip'); await p.waitForFunction(() => document.querySelector('#zClass h2').textContent.includes('Tabata'));
  await Z('next'); await Z('next');
  ok(await shown() === 'Segment 4 of 51, 5:30 to 5:50' && await fits(), 'a Tabata: from effort to effort with ›');
  await p.screenshot({ path: join(shots, `zones-${name}-tabata.png`), fullPage: true });
  if (phone) {
    ok(await p.$$eval('#zClass button:not([hidden]), #zBack', (b) => b.every((x) => x.getBoundingClientRect().height >= 40 && x.getBoundingClientRect().width >= 32)), 'every button is big enough for a finger');
    await tap('#zBack'); ok(await p.isVisible('#zSide') && await p.isHidden('#zClass'), 'back to the list');
  }
  await tap('[data-show="done"]');
  ok(await p.locator('.zitem').count() === 1 && (await p.locator('.zitem .zb').textContent()) === 'Approved', 'Approved lists it');
  await tap('.zitem'); await p.waitForFunction(() => document.querySelector('#zClass h2').textContent.includes('Approved'));
  ok(await p.isDisabled('[data-z="approve"]'), 'an approved class opens too, nothing to approve until changed');
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await ctx.close();
}
/** 21n: a zone changed, and the same change offered for the ride's similar segments. */
async function similarTests(browser, name, opts) {
  const ctx = await browser.newContext(opts), st = fakeWorker(ctx), errs = [], say = (c, m) => ok(c, `${name}, more like this: ${m}`);
  const [tab, hiit] = ZONED.map((i) => CAT.rows[i][0]);
  st.reviewer = true;
  // Efforts of 30 s at 7:00, 8:10, 9:20 and 10:30 (index 3, 5, 7, 9), then one of 56 s that is no match
  st.zones.set(hiit, zoned([[300, 2, 30, 85], [90, 3, 40, 80], [30, 1, 25, 80], [30, 4, 50, 95], [40, 1, 25, 80], [30, 4, 50, 95], [40, 1, 25, 80], [34, 4, 51, 95], [36, 1, 25, 80], [30, 4, 50, 95], [40, 1, 25, 80], [56, 4, 50, 95], [984, 2, 32, 85], [60, 1, 25, 80]]));
  st.zones.set(tab, zoned([[300, 2, 30, 85], ...Array.from({ length: 48 }, (_, i) => i % 2 ? [10, 1, 25, 80] : [20, 6, 60, 95]), [720, 1, 28, 80], [60, 1, 25, 80]]));
  await ctx.addInitScript((t) => localStorage.setItem('rpzToken', t), TOKEN);
  const p = await ctx.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  const Z = (w) => p.locator(`#zClass [data-z="${w}"]`).click(), zone = (z) => p.locator(`[data-zone="${z}"]`).click(), bar = () => p.locator('.zmore').count(), said = () => p.textContent('.zmore');
  const zones = async () => { await Z('save'); await p.waitForFunction(() => document.getElementById('zNote').textContent.includes('Draft saved')); return st.zoneSaves.at(-1).seg.filter((_, i) => i % 3 === 2).join(); };
  const inView = (s) => p.locator(s).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  await p.goto(BASE); await p.waitForSelector('#work:not([hidden])'); await go(p, 'zones'); await p.waitForSelector('.zitem');
  await p.locator(`.zitem[data-id="${hiit}"]`).click(); await p.waitForSelector('#zSvg');
  await Z('next'); await Z('next');
  say(await bar() === 0, 'nothing offered before a change');
  await p.locator('.zpick').evaluate((e) => scrollBy(0, e.getBoundingClientRect().top - 100));   // room for the bar below
  const y = (await p.locator('[data-zone="5"]').boundingBox()).y; await zone(5);
  say((await said()).includes('3 more like this: 4 → 5') && (await p.locator('.zmtimes button').allTextContents()).join() === '8:10,9:20,10:30' && await p.locator('.zwould').count() === 3, 'the three like it, by time and dashed on the graph; not the 56 s one');
  say(/TSS \d+ → \d+, no new limits/.test(await said()), 'TSS and limits, before accepting');
  say(await inView('.zmore') && Math.abs((await p.locator('[data-zone="5"]').boundingBox()).y - y) < 1, 'the bar is on the screen, and the zone buttons stay where they were');
  await p.screenshot({ path: join(shots, `zones-${name}-similar.png`) });
  await p.locator('#zClass').screenshot({ path: join(shots, `zones-${name}-similar-card.png`) });
  // The zone buttons at the very bottom of the screen: the bar still leaves them free
  await zone(4); await p.locator('.zpick').evaluate((e) => scrollBy(0, e.getBoundingClientRect().bottom - innerHeight + 4)); await zone(5);
  say(await p.evaluate(() => { const b = document.querySelector('.zmore').getBoundingClientRect(); return [...document.querySelectorAll('.zpick button')].every((x) => { const r = x.getBoundingClientRect(); return r.bottom <= b.top || r.right <= b.left; }); }), 'the bar never covers the zone buttons');
  await zone(6); say((await said()).includes('3 more like this: 4 → 6'), 'another zone: still from what it was');
  await zone(4); say(await bar() === 0, 'back to what it was: no offer');
  await zone(5);
  await p.locator('.zmtimes button').nth(1).click();
  say((await p.textContent('[data-z="yes"]')) === 'Accept 2' && await p.locator('.zwould.out').count() === 1, 'a time tapped is left out');
  await p.locator('#zGraph').evaluate((g) => g.scrollIntoView({ block: 'start' }));
  const g = await p.locator('#zSvg').boundingBox(), hit = async (sec) => p.mouse.click(g.x + 34 + sec / 1800 * (g.width - 40), (await p.locator('#zSvg').boundingBox()).y + 60);
  await hit(505); say((await p.textContent('[data-z="yes"]')) === 'Accept 1' && (await p.textContent('.zseg b')) === 'Segment 4 of 14', 'and on the graph, without leaving my segment');
  await hit(505); await Z('yes');
  say((await said()).includes('Changed 2 more to zone 5') && await p.locator('.zwould').count() === 0, 'accepted, and says so');
  await p.locator('.zmore [data-z="unaccept"]').click();
  say((await p.textContent('[data-z="yes"]')) === 'Accept 2', 'Undo: the offer is back as it was');
  await p.locator('.zmtimes button').nth(1).click(); await Z('yes'); await Z('undo'); await Z('undo');
  say(await bar() === 0 && (await p.getAttribute('[data-zone="4"]', 'aria-pressed')) === 'true' && !(await p.textContent('#zClass h2')).includes('Not saved'), 'the page\'s own Undo twice: theirs, then mine');
  await zone(5); await Z('no'); say(await bar() === 0, 'Skip closes it');
  await Z('next'); await Z('next'); await zone(5); say(await bar() === 0, 'and doesn\'t ask about those again');
  await zone(6); say((await said()).includes('2 more like this: 4 → 6'), 'a different change is offered');
  say(await zones() === '2,3,1,5,1,6,1,4,1,4,1,4,2,1', 'an offer left open changes nothing when saved');
  for (let i = 0; i < 6; i++) await Z('next');
  await zone(3.5); await Z('yes');
  say(await zones() === '2,3,1,5,1,6,1,3.5,1,3.5,1,4,2,1', 'accepted changes are saved');
  // A Tabata: many
  await Z('skip'); await p.waitForFunction(() => document.querySelector('#zClass h2').textContent.includes('Tabata'));
  await zone(5);
  say((await said()).includes('23 more') && await inView('.zmore') && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '23 in a Tabata, the bar still fits');
  say(await p.$$eval('.zmore button', (b) => b.every((x) => x.getBoundingClientRect().height >= 40 && x.getBoundingClientRect().width >= 40)), 'every button is big enough for a finger');
  await p.screenshot({ path: join(shots, `zones-${name}-similar-tabata.png`) });
  say(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await ctx.close();
}

const browser = await chromium.launch();
const PART = process.argv[2];
try {
  // ================= desktop =================
  if (!PART || PART === 'desktop') {
  console.log('Desktop (1400×900)');
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const st = fakeWorker(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // Signed out
  await page.goto(BASE);
  await page.waitForSelector('#gateSignin:not([hidden])');
  ok(await page.isVisible('#discordBtn'), 'signed out: the sign-in screen with Discord');
  await page.click('#menuBtn');
  ok((await page.locator('#menu button:visible').allTextContents()).join() === 'spinzalot,Help', 'signed out: the menu has only Help');
  await page.keyboard.press('Escape');

  // Not a tester (403)
  st.mode = 'denied';
  await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN);
  await page.reload();
  await page.waitForSelector('#gateDenied:not([hidden])');
  ok((await page.textContent('#deniedName')) === 'Test Rider' && (await page.textContent('#deniedId')) === 'rider-1', '403: shows the name and rider id to send to Jim');

  // Down (503), then Try again
  st.mode = 'down';
  await page.reload();
  await page.waitForSelector('#gateError:not([hidden])');
  ok((await page.textContent('#errorMsg')).includes('being updated'), '503: the error screen with the Worker\'s message');
  st.mode = 'ok';
  await page.click('#retryBtn');
  await page.waitForSelector('#work:not([hidden])');
  const visible = expected().length;
  ok(await count(page) === visible, `loads: ${visible} classes shown (removed ones hidden)`);
  ok(st.calls.at(-1).status === 200 && st.calls.at(-1).inm === null, 'first load: a full download (no copy yet)');
  ok((await page.textContent('#dataStatus')).startsWith(visible.toLocaleString('en-US') + ' classes tracked · newest aired'), 'under the title: class count and newest air date');
  // The menu
  ok(await page.isHidden('#menu') && (await page.textContent('#brand')) === 'spinzalot', 'spinzalot top left; the menu starts closed');
  await page.click('#menuBtn');
  ok((await page.locator('#menu button:visible').allTextContents()).join() === 'spinzalot,Classes,Challenges,My rides,Help,Sign out' && (await page.textContent('#who')) === 'Signed in as Zoë Rider', '☰: Classes, Challenges, My rides, Help, who is signed in, Sign out');
  await page.keyboard.press('Escape');
  ok(await page.isHidden('#menu') && await page.evaluate(() => document.activeElement.id === 'menuBtn'), 'Escape closes it, back on ☰');
  await page.click('#menuBtn'); await page.click('#classesTitle');
  ok(await page.isHidden('#menu'), 'a tap elsewhere closes it');
  const domRows = await page.locator('#list .row').count();
  ok(domRows > 5 && domRows < 80, `list: only rows on screen are drawn (${domRows} of ${visible})`);
  const newest = CAT.rows.find((r) => !r[F.purged]);
  ok((await page.locator('#list .row .t').first().textContent()) === newest[F.title], 'list: newest class first');
  const href = await page.locator('#list .row .t').first().getAttribute('href');
  { const kinds = await timerButtons(page); ok(kinds && kinds.has('') && kinds.has('https'), 'Timer buttons: Power Zone classes to sourdoughrides.com, classes without zones none'); }
  ok(href === `https://members.onepeloton.com/classes/cycling?modal=classDetailsModal&classId=${newest[F.id]}` &&
    (await page.locator('#list .row .t').first().getAttribute('target')) === '_blank', 'list: the title links to the class on Peloton, in a new tab');
  await page.screenshot({ path: join(shots, 'desktop-all.png') });

  // Instructor
  const insA = CAT.instructors[3], insB = CAT.instructors[10];
  await clickOpt(page, 'ins', insA);
  ok(await count(page) === expected({ ins: [insA] }).length, `instructor ${insA}: ${expected({ ins: [insA] }).length} classes`);
  ok(await optCount(page, 'ins', insB) === expected({ ins: [insB] }).length, 'instructor counts: another instructor shows what adding them would give');
  ok(await optCount(page, 'len', '45') === expected({ ins: [insA], len: [45] }).length, 'length counts follow the instructor filter');
  await clickOpt(page, 'ins', insB);
  ok(await count(page) === expected({ ins: [insA, insB] }).length, 'two instructors: either one (OR)');
  // Length (AND across filters)
  await clickOpt(page, 'len', '45');
  ok(await count(page) === expected({ ins: [insA, insB], len: [45] }).length, 'plus 45 min: both filters (AND)');
  ok(await page.locator('#active .chip').count() === 3, 'chips: one per filter value in use');
  // Instructor finder
  await page.fill('#insFind', 'muller');
  ok(await page.locator('#fIns .opt').count() === 3 && await page.locator('#fIns .opt', { hasText: 'Jörg Müller' }).count() === 1, 'instructor finder: "muller" finds Jörg Müller (selected ones stay listed)');
  await page.fill('#insFind', '');
  await page.dispatchEvent('#insFind', 'input');
  // Peloton type, RPZ type, language
  await page.click('#active .linkbtn');
  ok(await count(page) === visible, 'Clear all: back to every class');
  await clickOpt(page, 'type', 'Climb');
  ok(await count(page) === expected({ type: ['Climb'] }).length, 'Peloton type Climb (classes with two types count)');
  await clickOpt(page, 'rpz', 'Not PZ');
  ok(await count(page) === expected({ type: ['Climb'], rpz: ['none'] }).length, 'RPZ type "Not PZ"');
  await page.click('#clearAll2');
  await clickOpt(page, 'rpz', 'PZ Endurance');
  await clickOpt(page, 'lang', 'German');
  ok(await count(page) === expected({ rpz: ['PZE'], lang: ['german'] }).length, 'PZ Endurance in German');
  await page.click('#clearAll2');
  // Title words (any order, accents and capitals folded)
  await page.fill('#q', 'HILLS hiit');
  await page.waitForFunction((n) => document.getElementById('matchCount').textContent.replace(/,/g, '') === String(n), expected({ q: 'hills hiit' }).length, { timeout: 2000 }).catch(() => {});
  ok(await count(page) === expected({ q: 'hills hiit' }).length, 'title words: every word, any order, any capitals');
  await page.fill('#q', 'fur');
  await page.waitForTimeout(300);
  ok(await count(page) === expected({ q: 'für' }).length && await count(page) > 0, 'title words: "fur" finds "für"');
  await page.fill('#q', '');
  await page.waitForTimeout(300);
  // Aired dates
  await page.fill('#from', '2024-03-01'); await page.dispatchEvent('#from', 'change');
  await page.fill('#to', '2024-06-30'); await page.dispatchEvent('#to', 'change');
  ok(await count(page) === expected({ from: '2024-03-01', to: '2024-06-30' }).length, 'aired from–to, both days included');
  // Removed classes
  await page.click('#clearAll2');
  await page.check('#removed');
  ok(await count(page) === CAT.rows.length, 'Include removed: every class');
  const goneAt = CAT.rows.findIndex((r) => r[F.purged]);
  await page.evaluate((j) => { const l = document.getElementById('list'); scrollTo(0, l.getBoundingClientRect().top + scrollY + j * 72 - 100); }, goneAt);
  await page.waitForTimeout(150);
  ok(await page.locator('#list .row.gone .pill.gone', { hasText: 'Removed' }).count() >= 1, 'removed classes are marked "Removed"');
  await page.evaluate(() => scrollTo(0, 0));
  await page.uncheck('#removed');

  // Charts: a type bar filters, a second tap removes it; a year column sets that year
  const firstType = await page.locator('#chType .bar').first().getAttribute('data-name');
  await page.locator('#chType .bar').first().click();
  ok(await count(page) === expected({ type: [firstType] }).length && (await page.locator('#chType .bar').first().getAttribute('aria-pressed')) === 'true', `chart: tapping the "${firstType}" bar filters by it`);
  await page.locator('#chType .bar[aria-pressed="true"]').click();
  ok(await count(page) === visible, 'chart: tapping it again removes the filter');
  await page.locator('#chYear .col[data-year="2022"]').click();
  ok(await count(page) === expected({ from: '2022-01-01', to: '2022-12-31' }).length, 'chart: tapping 2022 shows that year');
  ok(await page.locator('#chYear .col').count() === 9 && await page.locator('#chYear .col.out').count() === 8, 'year chart: every year still shown, the others faded');
  const y22ins = CAT.instructors[7];
  await clickOpt(page, 'ins', y22ins);
  ok(await count(page) === expected({ ins: [y22ins], from: '2022-01-01', to: '2022-12-31' }).length, 'a year and an instructor together');
  ok((await page.locator('#chYear .col[data-year="2021"]').getAttribute('aria-label')) === `2021: ${expected({ ins: [y22ins], from: '2021-01-01', to: '2021-12-31' }).length} classes`, 'year chart: another year shows what tapping it would give');
  await page.locator('#active .chip', { hasText: y22ins }).click();
  ok((await page.locator('#chYear .col[data-year="2026"] .cv').textContent()) === (expected({ from: '2026-01-01', to: '2026-12-31' }).length / 1000).toFixed(1) + 'k', 'year chart: thousands shown as 3.9k');
  await clickOpt(page, 'ins', y22ins);
  await page.locator('#active .chip', { hasText: y22ins }).click();
  const insBars = await page.locator('#chIns .bar').count();
  ok(insBars === 13 && await page.locator('#chIns .bar:disabled').count() === 1, 'instructor chart: 12 bars, then the others together');
  const top = await page.locator('#chIns .bar').first().getAttribute('data-name');
  const topN = expected({ from: '2022-01-01', to: '2022-12-31', ins: [top] }).length;
  ok((await page.locator('#chIns .bar .bv').first().textContent()).replace(/,/g, '') === String(topN), 'instructor chart: the top bar\'s number matches');
  await page.locator('#chIns .bar').first().hover();
  ok(await page.isVisible('#tip') && (await page.textContent('#tip')).includes('%'), 'chart: pointing at a bar shows its share');
  await page.screenshot({ path: join(shots, 'desktop-2022.png') });
  await page.click('#active .chip');

  // Scrolling the list: the last row is the oldest class; still few rows in the page
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(150);
  const oldest = CAT.rows.filter((r) => !r[F.purged]).at(-1);
  ok((await page.locator('#list .row .t').last().textContent()) === oldest[F.title] && await page.locator('#list .row').count() < 80, 'scrolled to the end: the oldest class, still only rows on screen');
  // Sort
  await page.selectOption('#sort', 'old');
  ok((await page.locator('#list .row .t').first().textContent()) === oldest[F.title], 'sort: oldest first');
  await page.selectOption('#sort', 'long');
  const longest = Math.max(...expected().map((r) => r[F.durS]));
  ok((await page.locator('#list .row .m').first().textContent()).includes(`${longest / 60} min`), 'sort: longest first');

  // Speed: one filter pass over 20,000 classes
  await clickOpt(page, 'lang', 'Spanish');
  const t = await page.evaluate(() => window.__library.last());
  ok(t.ms < 40, `one filter pass: ${t.ms.toFixed(1)} ms for 20,000 classes`);

  // URL keeps the filters; a reload revalidates with If-None-Match and gets 304
  const hashBefore = await page.evaluate(() => location.hash);
  ok(hashBefore.includes('lang=spanish') && hashBefore.includes('sort=long'), 'the address keeps filters and sort');
  const before = await count(page);
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  ok(st.calls.at(-1).inm === TAG && st.calls.at(-1).status === 304, 'reload: sends If-None-Match and gets 304 (the copy in Cache Storage)');
  ok(await count(page) === before && (await page.inputValue('#sort')) === 'long', 'reload: the same filters and sort from the address');

  // Help: a ? opens its topic
  await page.click('.fhead .hq');
  await page.waitForSelector('#helpView[open] #h-filters[open]');
  ok(await page.isVisible('#h-filters .hb'), 'Help: the Filters ? opens the Filters topic');
  ok((await page.textContent('#helpBody .pagever')).includes('Page version'), 'Help: shows the page version');
  await page.click('#helpClose');

  // ---- the challenge designer ----
  await page.click('#clearAll2');
  await page.selectOption('#sort', 'new');
  const num = async (sel) => Number((await page.textContent(sel)).replace(/,/g, ''));
  const setLen = async (id, v) => { await page.fill('#' + id, v); await page.dispatchEvent('#' + id, 'change'); };
  await setLen('minLen', '60');
  ok(await count(page) === expected().filter((r) => r[F.durS] >= 3600).length && (await page.textContent('#active')).includes('60 min or longer'), 'length: at least 60 minutes');
  await setLen('maxLen', '75');
  ok(await count(page) === expected({ len: [60, 75] }).length && (await page.evaluate(() => location.hash)).includes('minLen=60&maxLen=75'), 'length: 60 to 75, kept in the address');
  await page.click('#clearAll2');
  ok((await page.inputValue('#minLen')) === '' && await count(page) === visible, 'Clear all clears the length limits');

  ok(await page.locator('#list .pick').count() === 0, 'no add buttons while just browsing');
  await go(page, 'challenges');
  ok(await page.isHidden('#listWrap') && await page.isHidden('#filters') && await page.isHidden('#classesTitle'), 'Challenges has the page to itself');
  await page.waitForFunction(() => document.getElementById('dItems').textContent.includes('No challenges yet'));
  await page.click('#dNew');
  await page.fill('#dName', '60+ min PZ');
  ok(await page.isDisabled('#dAdd') && await num('#dCount') === 0, 'a new challenge is empty; no rule without filters');
  // Rule 1: PZ and PZ Endurance, 60 or longer. Rule 2: one instructor, 60 or longer.
  const insC = CAT.instructors[4];
  const long = (r) => r[F.durS] >= 3600, rule1 = (r) => ['PZ', 'PZE'].includes(r[F.rpzType]) && long(r), rule2 = (r) => CAT.instructors[r[F.instructor]] === insC && long(r);
  const all = CAT.rows, alive = (f) => all.filter((r) => f(r) && !r[F.purged]).length;
  await clickOpt(page, 'rpz', 'Power Zone'); await clickOpt(page, 'rpz', 'PZ Endurance'); await setLen('minLen', '60');
  ok((await page.textContent('#dHint')).includes(alive(rule1).toLocaleString('en-US') + ' more'), 'says how many classes the filters would bring in');
  await page.click('#dAdd');
  ok(await num('#dCount') === alive(rule1) && await count(page) === alive(rule1), `rule 1: ${alive(rule1)} classes, live; the list shows the challenge`);
  ok((await page.textContent('#dRules .rw')) === 'Power Zone or PZ Endurance · 60 min or longer' && await page.locator('#active .chip').count() === 0, 'the rule in words; the filters are cleared');
  await clickOpt(page, 'ins', insC); await setLen('minLen', '60');
  await page.click('#dAdd');
  const either = (r) => rule1(r) || rule2(r);
  ok(await num('#dCount') === alive(either), 'two rules: classes matching either, each once');
  ok((await page.locator('#dRules .rule').first().textContent()).includes(`${alive(rule1)} classes`), 'each rule shows its own count, on the same terms as the total');
  await page.screenshot({ path: join(shots, 'desktop-designer.png') });
  // By hand: take the first one out, add one that no rule matches.
  const outRow = all.find((r) => either(r) && !r[F.purged]);
  await page.locator('#list .pick').first().click();
  ok(await num('#dCount') === alive(either) - 1 && (await page.textContent('#dParts')).includes('1 removed by hand'), 'taking a class out by hand');
  await page.click('#dScope [data-scope="all"]');
  await clickOpt(page, 'type', 'Climb'); await setLen('maxLen', '45');
  const inRow = expected({ type: ['Climb'] }).find((r) => r[F.durS] <= 2700 && !either(r));
  await page.locator('#list .pick', { hasText: '+ Add' }).first().click();
  ok(await num('#dCount') === alive(either) && (await page.textContent('#dParts')).includes('1 added by hand'), 'adding one by hand, straight after typing a length (the click is not lost)');
  await page.click('#clearAll2');
  await page.click('#dScope [data-scope="hand"]');
  ok(await count(page) === 2 && await page.locator('#list .pick', { hasText: 'Removed' }).count() === 1 && await page.locator('#list .pick', { hasText: 'Added' }).count() === 1, 'By hand: both, each marked');
  // Undo and redo a hand pick
  await page.locator('#list .pick', { hasText: 'Removed' }).click();
  ok(await num('#dCount') === alive(either) + 1 && await count(page) === 1, 'putting it back undoes the removal');
  await page.click('#dScope [data-scope="in"]');
  await page.locator('#list .pick', { hasText: '✓ In' }).first().click();
  // It also survives looking elsewhere
  await go(page, 'classes');
  ok(await page.isHidden('#designer') && await page.locator('#list .pick').count() === 0, '☰ › Classes while building: just the class list');
  await go(page, 'rides');
  ok(await page.isVisible('#ridesView') && await page.isHidden('#dEdit'), '☰ › My rides while building');
  await go(page, 'challenges');
  ok(await page.isVisible('#dEdit') && await num('#dCount') === alive(either) && await page.isVisible('#listWrap') && await page.locator('#list .pick').count() > 0, '☰ › Challenges: the challenge being built is back as it was');
  // The draft survives a reload; nothing was saved yet
  await page.reload();
  await page.waitForSelector('#dEdit:not([hidden])');
  ok(st.saves.length === 0 && (await page.inputValue('#dName')) === '60+ min PZ' && await num('#dCount') === alive(either) && (await page.textContent('#dNote')).includes('back'), 'a reload keeps the unsaved challenge');
  // Save
  await page.click('#dSave');
  await page.waitForFunction(() => document.getElementById('dNote').textContent.startsWith('Saved'));
  const sent = st.saves[0], want = new Set(all.filter(either).map((r) => r[F.id])); want.delete(outRow[F.id]); want.add(inRow[F.id]);
  ok(sent.method === 'POST' && sent.tag === TAG && sent.ids.length === want.size && sent.ids.every((x) => want.has(x)), `save sends exactly the challenge's ${want.size} classes (removed ones too) and the catalog's tag`);
  ok(JSON.stringify(sent.definition) === JSON.stringify({ v: 1, rules: [{ rpz: ['PZ', 'PZE'], minLen: 60 }, { ins: [insC], minLen: 60 }], adds: [inRow[F.id]], removes: [outRow[F.id]] }), 'save sends the definition');
  ok(await page.isDisabled('#dSave') && !(await page.evaluate(() => localStorage.getItem('cyclingLibraryDraft'))), 'saved: nothing left to save, no draft kept');
  // Edit a rule, then save over it
  await page.locator('#dRules [data-d="edit"]').nth(1).click();
  ok((await page.inputValue('#minLen')) === '60' && (await page.textContent('#active')).includes(insC) && (await page.textContent('#dAdd')).includes('Update rule 2'), 'Edit puts the rule\'s filters back');
  await setLen('minLen', '90');
  await page.click('#dAdd');
  const edited = (r) => rule1(r) || (CAT.instructors[r[F.instructor]] === insC && r[F.durS] >= 5400);
  ok(await num('#dCount') === alive(edited) && await page.locator('#dRules .rule').count() === 2, 'Update rule changes that rule only');
  st.refuse = { error: 'Blake saved a newer version of this challenge. Open it again to see it.', stale: true };
  await page.click('#dSave');
  await page.waitForSelector('#dNote.bad [data-d="theirs"]');
  ok(await num('#dCount') === alive(edited) && !(await page.isDisabled('#dSave')), 'someone saved first: told so, the changes kept');
  st.refuse = { error: 'The class library was updated since this page loaded.', reload: true };
  await page.click('#dSave');
  await page.waitForSelector('#dNote.bad [data-d="reload"]');
  st.refuse = null; st.tag = '"lib-test0002"';
  await page.click('#dNote [data-d="reload"]');
  await page.waitForFunction(() => document.getElementById('dNote').textContent.includes('back'));
  await page.click('#dSave');
  await page.waitForFunction(() => document.getElementById('dNote').textContent.startsWith('Saved'));
  ok(st.saves[1].method === 'PUT' && st.saves[1].baseVersion === 1 && st.saves[1].tag === '"lib-test0002"', 'new class data: Reload keeps the changes and saves with the new tag');
  // Back to the list, open it again, remove a rule, discard
  await page.click('#dClose');
  await page.waitForSelector('#dItems .ditem');
  ok((await page.textContent('#dItems .ditem')).includes(`60+ min PZ${alive(edited).toLocaleString('en-US')} classes`) && await count(page) === visible, 'the list shows it with its count; the filters are back to every class');
  await page.click('#dItems .ditem');
  await page.waitForSelector('#dView:not([hidden])');
  ok((await page.textContent('#vDone')) === `0/${alive(edited).toLocaleString('en-US')}` && await page.isVisible('#vNone'), 'opening one shows its progress; with no rides, a way to sync them');
  await page.click('#vEdit');
  await page.waitForSelector('#dRules .rule');
  ok(await num('#dCount') === alive(edited) && await page.isHidden('#dNote'), 'opened again: the same count');
  await page.locator('#dRules [data-d="drop"]').first().click();
  ok(await page.locator('#dRules .rule').count() === 1 && (await page.textContent('#dClose')) === 'Discard changes', 'Remove takes a rule away');
  page.once('dialog', (d) => d.accept());
  await page.click('#dClose');
  ok(await page.isVisible('#dItems') && !(await page.evaluate(() => localStorage.getItem('cyclingLibraryDraft'))) && st.saves.length === 2, 'Discard drops the changes, saving nothing');
  await page.click('#dList .hq');
  await page.waitForSelector('#helpView[open] #h-challenges[open]');
  await page.click('#helpClose');
  ok(true, 'Help: the Challenges ? opens its topic');
  await page.click('#brand');
  ok(await page.isHidden('#designer') && await page.isVisible('#listWrap'), 'spinzalot goes to the classes');

  // A tester who isn't a designer browses (and no leftover draft opens the panel)
  st.designer = false;
  await page.evaluate(() => localStorage.setItem('cyclingLibraryDraft', JSON.stringify({ name: 'x', rules: [{ q: 'x' }], adds: [], removes: [], dirty: true })));
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  ok(await page.isVisible('#listWrap') && await page.isHidden('#designer') && await count(page) === visible, 'not a designer: the panel starts closed');
  st.designer = true;
  await page.evaluate(() => localStorage.removeItem('cyclingLibraryDraft'));

  st.designer = false;
  await trackingTests(ctx, page, st);
  st.designer = true;

  // Help on its own page
  await page.goto(BASE + 'help.html');
  ok(await page.locator('main').count() === 1 && await page.evaluate(() => document.querySelector('h1').getBoundingClientRect().left === document.querySelector('#helpContent details').getBoundingClientRect().left), 'help.html opens on its own');
  await page.goto(BASE);
  await page.waitForSelector('#work:not([hidden])');

  // Expired sign-in
  st.mode = 'expired';
  await page.reload();
  await page.waitForSelector('#gateSignin:not([hidden])');
  ok((await page.textContent('#gateMsg')).includes('expired') && !(await page.evaluate(() => localStorage.getItem('rpzToken'))), '401: back to sign-in, the old session dropped');
  st.mode = 'ok';
  // Sign out
  await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN);
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  await page.click('#menuBtn');
  await page.click('#signOutBtn');
  await page.waitForSelector('#gateSignin:not([hidden])');
  ok(!(await page.evaluate(() => localStorage.getItem('rpzToken'))) && !(await page.evaluate(() => caches.has('cyclinglibrary-progress'))), 'Sign out: session and the copies of my rides removed');
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await ctx.close();

  }
  // ================= phone =================
  // Not Safari (Chrome on an iPhone): x-safari-https: hands the address to Safari. An iPad calls itself a Mac.
  if (!PART || PART === 'phone') for (const [who, ua, touch] of [['Chrome on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1', 5],
    ['Safari on an iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 5], ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 0]]) {
    const c = await browser.newContext({ userAgent: ua });
    fakeWorker(c);
    await c.addInitScript(([t, n]) => { localStorage.setItem('rpzToken', t); Object.defineProperty(navigator, 'maxTouchPoints', { get: () => n }); }, [TOKEN, touch]);
    const q = await c.newPage(), asked = [];
    const cdp = await c.newCDPSession(q); await cdp.send('Page.enable'); cdp.on('Page.frameRequestedNavigation', (e) => asked.push(e.url));
    await q.goto(BASE); await q.waitForSelector('#work:not([hidden])'); await go(q, 'rides');
    ok(await q.isVisible('#rPhone') === !!touch && await q.isVisible('#rMark') === !touch, `${who}: ${touch ? 'the shortcut' : 'the bookmark'}`);
    if (who.startsWith('Chrome')) {
      await q.click('#rPhoneOpen'); await q.waitForTimeout(300);
      ok(asked.includes('x-safari-https://members.onepeloton.com/home/'), 'Chrome on an iPhone hands Peloton\'s address to Safari');
    }
    await c.close();
  }
  for (const [name, scheme] of PART && PART !== 'phone' ? [] : [['iPhone 13', 'light'], ['iPhone SE', 'dark']]) {
    console.log(`Phone (${name}, set to ${scheme})`);
    const pctx = await browser.newContext({ ...devices[name], colorScheme: scheme });
    const pst = fakeWorker(pctx);
    const some = (f, n) => CAT.rows.filter((r) => !r[F.purged] && f(r)).slice(0, n).map((r) => r[F.id]);
    const five = [10, 15, 20, 30, 45].map((m) => m * 60);
    for (const [id, name, ids] of [['c1', 'Many types', some((r) => five.includes(r[F.durS]) && !['PZR', 'FTP'].includes(r[F.rpzType]), 900)], ['c2', 'Many lengths', some((r) => r[F.rpzType] && r[F.durS] >= 900, 600)]]) {
      pst.challenges.set(id, { id, name, version: 1, classCount: ids.length, savedName: 'Jim', savedAt: '2026-12-21T20:00:00.000Z', definition: {}, ids });
      ids.slice(0, 250).forEach((x) => pst.rides.set(x, [T0, T0]));
    }
    await pctx.addInitScript((t) => localStorage.setItem('rpzToken', t), TOKEN);
    const p = await pctx.newPage();
    const perr = [];
    p.on('pageerror', (e) => perr.push(e.message));
    await p.goto(BASE);
    await p.waitForSelector('#work:not([hidden])');
    ok(!(await p.isVisible('#filters')) && await p.isVisible('#openFilters') && await p.isVisible('#list .row'), 'filters hidden behind the Filters button; the list shows');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'no sideways scrolling');
    await p.screenshot({ path: join(shots, `phone-${scheme}-list.png`) });
    await p.tap('#openFilters');
    ok(await p.isVisible('#filters.open') && await p.isVisible('#closeFilters'), 'Filters opens full screen');
    const ins = CAT.instructors[5];
    await p.locator('#fIns .opt', { hasText: ins }).first().tap();
    const n = expected({ ins: [ins] }).length;
    ok((await p.textContent('#closeFilters')).includes(n.toLocaleString('en-US')), `the sheet's button says how many: "Show ${n} classes"`);
    await p.screenshot({ path: join(shots, `phone-${scheme}-filters.png`) });
    await p.tap('#closeFilters');
    ok(!(await p.isVisible('#filters')) && await count(p) === n && (await p.textContent('#filterBadge')) === '1', 'Show closes it; the count and the Filters badge');
    await p.tap('#tabCharts');
    ok(await p.isVisible('#chIns') && !(await p.isVisible('#listWrap')), 'Charts tab: charts, no list');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'charts: no sideways scrolling');
    await p.screenshot({ path: join(shots, `phone-${scheme}-charts.png`), fullPage: true });
    await p.locator('#chYear .col[data-year="2025"]').tap();
    ok(await count(p) === expected({ ins: [ins], from: '2025-01-01', to: '2025-12-31' }).length, 'tapping a year column filters');
    await p.tap('#tabList');
    ok(await p.isVisible('#list .row') && !(await p.isVisible('#chIns')), 'Classes tab: the list again');
    ok(await p.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(245, 245, 245)', `light, on a phone set to ${scheme}`);
    await p.tap('#menuBtn');
    ok(await p.evaluate(() => { const r = document.getElementById('menu').getBoundingClientRect(); return r.left >= 0 && r.right <= screen.width && [...document.querySelectorAll('#menu button:not([hidden])')].every((b) => b.getBoundingClientRect().height >= 40); }), 'the menu fits, each line big enough to tap');
    await p.screenshot({ path: join(shots, `phone-${scheme}-menu.png`) });
    await p.tap('#challengesBtn');
    await p.waitForSelector('#dItems .ditem');
    await p.screenshot({ path: join(shots, `phone-${scheme}-challenges.png`) });
    await p.tap('#dNew');
    await p.fill('#dName', 'Phone challenge');
    await p.tap('#dAdd');
    await p.locator('#list .pick').first().scrollIntoViewIfNeeded();
    const had = Number((await p.textContent('#dCount')).replace(/,/g, ''));
    await p.locator('#list .pick', { hasText: '✓ In' }).first().tap();
    ok(had === expected({ ins: [ins], from: '2025-01-01', to: '2025-12-31' }).length && Number((await p.textContent('#dCount')).replace(/,/g, '')) === had - 1, 'designer: filters become a rule; a tap takes a class out');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'designer: no sideways scrolling');
    await p.locator('#listWrap').evaluate((x) => scrollTo(0, x.getBoundingClientRect().top + scrollY + 900));
    await p.waitForTimeout(150);
    const mini = await p.locator('#dMini').boundingBox();
    ok(mini.y >= 0 && mini.y < 40 && (await p.textContent('#dMini')) === `Challenge: ${had - 1} classes`, 'designer: the count stays in view down the list');
    await p.screenshot({ path: join(shots, `phone-${scheme}-picking.png`) });
    const box = await p.locator('#list .pick').first().boundingBox();
    ok(box.height >= 40 && box.width >= 80, `designer: the add button is big enough to tap (${Math.round(box.width)}×${Math.round(box.height)})`);
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({ path: join(shots, `phone-${scheme}-designer.png`) });
    // A challenge shaped like Leanne's (8 types, 5 lengths) and one with more lengths than types, on a phone
    p.once('dialog', (d) => d.accept());
    await p.tap('#dClose');
    await p.waitForSelector('#dItems .ditem');
    for (const [name, down] of [['Many types', 'type'], ['Many lengths', 'min']]) {
      await p.evaluate(() => scrollTo(0, 0));
      await p.locator('#dItems .ditem', { hasText: name }).tap();
      await p.waitForSelector('#dView:not([hidden]) #vGrid td');
      ok(await p.locator(`#vGrid tbody th button[data-${down}]`).count() >= 5 && !(await p.$$eval('#vGrid td button', (bs) => bs.some((b) => b.scrollWidth > b.clientWidth || parseFloat(getComputedStyle(b).fontSize) < 9))) && await p.evaluate(() => { return ['.gridwrap', '#vScore', '#vSide'].every((x) => { const g = document.querySelector(x); return g.scrollWidth <= g.clientWidth; }) && document.documentElement.scrollWidth <= screen.width; }), `${name}: ${down === 'type' ? 'types' : 'lengths'} down the side, the grid fits the screen, its numbers fit their tiles`);
      await p.screenshot({ path: join(shots, `phone-${scheme}-grid-${down}.png`) });
      await p.locator('#vGrid td button').first().tap();
      await p.waitForFunction(() => { const r = document.getElementById('vSide').getBoundingClientRect(); return r.top < innerHeight / 2; });
      await p.evaluate(() => scrollTo(0, 0));
      for (const v of await p.$$eval('#vViews button', (bs) => bs.map((b) => b.dataset.view))) {
        await p.tap(`#vViews [data-view="${v}"]`);
        ok(await p.evaluate(() => { const g = document.getElementById('vScore'); return g.scrollWidth <= g.clientWidth && document.documentElement.scrollWidth <= screen.width; }), `${name}, ${v}: nothing runs off the screen`);
        ok(await p.evaluate(() => { const g = document.querySelector('.gridwrap'), o = (e) => getComputedStyle(e).overflowX; return o(document.getElementById('vScore')) === 'visible' && (g.scrollWidth - g.clientWidth > 2) === (o(g) === 'auto'); }), `${name}, ${v}: only a grid too wide for its card can be moved sideways`);
        await p.screenshot({ path: join(shots, `phone-${scheme}-${down}-${v}.png`), fullPage: false });
      }
      await p.tap('#vBack');
      await p.waitForSelector('#dItems .ditem');
    }
    // What let the page slide sideways on Jim's iPhone (Dec 22): fields under 16px (iPhones zoom in on them), boxes that needn't scroll
    const small = await p.$$eval('input:not([type="checkbox"]):not([type="file"]), select', (f) => f.filter((x) => parseFloat(getComputedStyle(x).fontSize) < 16).map((x) => x.id));
    ok(!small.length, 'every field is 16px or more, so an iPhone doesn\'t zoom in' + (small.length ? ': ' + small.join() : ''));
    // My rides on an iPhone: the file, not the bookmark
    await p.tap('#dRides');
    const linked = !/const SHORTCUT = '';/.test(readFileSync(join(root, 'rides.js'), 'utf8'));
    ok(await p.isVisible('#rPhone') === linked, linked ? 'My rides on an iPhone: the shortcut' : 'My rides on an iPhone: no shortcut offered until it has a link');
    ok(await p.isHidden('#rMark') && await p.isVisible('#rFileBtn') && await p.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'My rides on an iPhone: the workouts file, no bookmark, no sideways scrolling');
    await p.screenshot({ path: join(shots, `phone-${scheme}-rides.png`) });
    // The set-up tour: three pages, kept across a reload (steps 1 and 2 leave for another app)
    await p.tap('#rTour');
    for (const n of [1, 2, 3]) {
      ok((await p.textContent('#tOf')) === `Step ${n} of 3` && await p.locator('.tstep:visible').count() === 1 && await p.evaluate(() => { const t = document.getElementById('tour'); return t.scrollWidth <= t.clientWidth; }), `tour page ${n}: alone, nothing runs off the side`);
      await p.screenshot({ path: join(shots, `phone-${scheme}-tour${n}.png`) });
      if (n === 2) {
        ok(/^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/.test(await p.getAttribute('#tShortcut', 'href')), 'tour page 2 has the shortcut\'s link');
        await p.reload(); await p.waitForSelector('#work:not([hidden])');
        await go(p, 'rides'); await p.tap('#rTour');
        ok((await p.textContent('#tOf')) === 'Step 2 of 3', 'a reload comes back to the same page of the tour');
      }
      if (n < 3) await p.tap('#tNext');
    }
    // Opening Peloton: its Home page, which the Peloton app doesn't claim (it claims /profile/workouts), so iOS stays in Safari
    await pctx.route('https://members.onepeloton.com/**', (r) => r.fulfill({ contentType: 'text/html', body: 'Peloton' }));
    await p.tap('#tOpen');
    await p.waitForURL('https://members.onepeloton.com/home/');
    ok(true, 'the tour opens Peloton\'s Home page in the same tab');
    await p.goto(BASE); await p.waitForSelector('#work:not([hidden])');
    await go(p, 'rides'); await p.tap('#rPhoneAll');
    await p.waitForURL('https://members.onepeloton.com/home/#libfull');
    ok(true, 'Read all my rides opens Peloton the same way, with #libfull');
    ok(!perr.length, 'no page errors' + (perr.length ? ': ' + perr.join('; ') : ''));
    await pctx.close();
  }
  if (!PART || PART === 'zones') await Promise.all([zoneListTests(browser, 'computer', { viewport: { width: 1400, height: 900 } }), zoneListTests(browser, 'iPhone 13', devices['iPhone 13']), zoneListTests(browser, 'iPhone SE', devices['iPhone SE'])]);
  if (!PART || PART === 'power') {
    const { rideStats, zoneAt, perSecond } = await import('../power-graph.js'), hour = rideStats(Array(3600).fill(200), 200);
    ok(hour.tss === 100 && hour.np === 200 && hour.kj === 720 && hour.zones[4] === 3600, 'an hour at FTP: TSS 100, all of it in zone 4');
    ok(Math.abs(zoneAt(110, 200) - 1) < 1e-9 && zoneAt(0, 200) === 0 && Math.abs(zoneAt(320, 200) - 6.5) < 1e-9 && zoneAt(999, 200) === 7, 'watts on the graph: 55% on the line over zone 1, 160% in the middle of zone 7, the top at most');
    ok(perSecond([1, 2], 5, 7).join('') === '1111122' && !perSecond([0, 0], 5, 10).length, 'readings by the second, no longer than the class; all zeros are none');
    await Promise.all([powerTests(browser, 'computer', { viewport: { width: 1400, height: 900 } }), powerTests(browser, 'iPhone 13', devices['iPhone 13']), powerTests(browser, 'iPhone SE', devices['iPhone SE'])]);
  }
  if (!PART || PART === 'review') await Promise.all([reviewTests(browser, 'computer', { viewport: { width: 1400, height: 900 } }),
    reviewTests(browser, 'iPhone 13', devices['iPhone 13']), reviewTests(browser, 'iPhone SE', devices['iPhone SE']),
    similarTests(browser, 'computer', { viewport: { width: 1400, height: 900 } }), similarTests(browser, 'iPhone 13', devices['iPhone 13']), similarTests(browser, 'iPhone SE', devices['iPhone SE'])]);
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
