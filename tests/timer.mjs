// Browser test of the timer page (timer.html) with a fake Worker, a fake Peloton and a clock the test moves.
// Usage: node tests/timer.mjs     Screenshots go to tests/screenshots/ (git-ignored).
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { fromSeg, fullGraph, graphTss, phoneGraph } from '../zone-graph.js';
import { rideStats } from '../power-graph.js';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), shots = join(root, 'tests/screenshots');
mkdirSync(shots, { recursive: true });
let passes = 0, failures = 0;
const ok = (c, m) => { c ? passes++ : failures++; console.log(`  ${c ? '✓' : '✗ FAILED:'} ${m}`); };

const LIVE = 'https://spinzalot.github.io/cyclinglibrary/', WORKER = 'https://rpz-worker.spinzalot88.workers.dev';
const A = 'a'.repeat(32), P = 'b'.repeat(32), N = 'c'.repeat(32), G = 'e'.repeat(32), T0 = new Date('2026-12-24T18:00:00Z').getTime();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), TOKEN = 'rpz1.' + b64({ r: 'rider-1', n: 'Rider', e: T0 / 1000 + 86400 }) + '.sig';
// Made up: 10 minutes. Pedalling starts at 60 s of the video. 0:00 Z2, 3:00 Z6 for 8 s, 3:08 Z1, 4:00 Z3.5, 6:00 Z5, 7:00 Z7 for 20 s, 7:20 Z1.
const SEG = [60, 239, 2, 240, 247, 6, 248, 299, 1, 300, 419, 3.5, 420, 479, 5, 480, 499, 7, 500, 659, 1];
const cls = (id, title) => ({ id, title, instructor: 'Zoë <b>Rider</b>', aired: 1750000000, dur: 600 });
const ANSWERS = { [A]: { ok: true, class: cls(A, '10 min HIIT & Hills Ride'), zones: { seg: SEG, ped: 60, draft: true, warm: 180, cool: 60 }, elsewhere: false },
  [P]: { ok: true, class: cls(P, '10 min Power Zone Ride'), zones: null, elsewhere: true },
  // Peloton's own zones (copied from the Planner): a spin-up at 2:00-2:30 with no zone, no warm-up or cool-down known.
  [G]: { ok: true, class: cls(G, '10 min Power Zone Ride'), zones: { seg: [60, 179, 2, 210, 659, 4], ped: 60, draft: false, warm: null, cool: null }, elsewhere: false }, [N]: { ok: true, class: cls(N, '10 min Pop Ride'), zones: null, elsewhere: false } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

console.log('The graph');
{
  const segs = fromSeg(SEG, 60), ride = { title: 'A & <b>', who: 'x', dur: 600, warm: 180, cool: 60, segs };
  ok(segs[0].a === 0 && segs.at(-1).b === 600 && fromSeg([60, 69, 2, 70, 79, 2], 60).length === 1, 'zones count from the start of pedalling; neighbors in one zone are joined');
  const all = fullGraph(ride), tidy = fullGraph(ride, { tidy: true });
  ok(all.includes('A &amp; &lt;b&gt;') && !all.includes('<b>') && !/NaN|undefined/.test(all + phoneGraph(ride)), 'names are escaped, nothing is NaN');
  ok(all.includes('>:08<') && all.match(/font-weight="700"/g).length === 8 && tidy.length <= all.length, 'every time is written; tidy never writes more');
  ok(String([1, 2, 3, 3.5, 4, 5, 6, 7].map(z => graphTss([{ a: 0, b: 3600, z }]))) === '20,42,68,81,95,127,182,256', 'an hour in each zone: 100 x (target / FTP) squared');
  const back = (...v) => { let t = 0; return v.map(([z, n, spin]) => ({ z, spin, a: t, b: t += n })); }, five = Array(5).fill([[5, 240], [1, 180]]).flat().slice(0, 9);
  const denis = back([1, 180], [1, 210, true], [1, 90], [3, 60], [4, 60], [5, 60], [1, 60], ...five, [1, 60]);
  ok(graphTss(denis) === 66 && graphTss([{ a: 0, b: 29, z: 7 }]) === 0, 'Denis, Oct 17 2026: 66, as on sourdoughrides.com; nothing under 30 s');
  const mid = [0, .45, .65, .825, .975, 1.125, 1.35, 1.6];
  ok(rideStats(denis.flatMap(s => Array(s.b - s.a).fill((s.spin ? .65 : mid[s.z]) * 137)), 137).tss === 66, 'a rider on every target gets the TSS of the class');
  const pz = fromSeg([62, 179, 2, 210, 659, 4], 60);
  ok(JSON.stringify(pz) === JSON.stringify([{ a: 0, b: 2, z: 1, spin: true }, { a: 2, b: 120, z: 2 }, { a: 120, b: 150, z: 1, spin: true }, { a: 150, b: 600, z: 4 }]),
    'seconds without a zone (Peloton’s own zones) become spin-ups, from the start of pedalling');
  ok(graphTss(pz) === graphTss(fromSeg([60, 61, 1, 62, 209, 2, 210, 659, 4], 60)) &&
    graphTss(fromSeg([600, 1259, 4], 0)) === graphTss(fromSeg([0, 599, 1, 600, 1259, 4], 0)), 'a spin-up counts as mid zone 2 for TSS, but from 0:00 as zone 1');
  const pzAll = fullGraph({ title: 'PZ', who: 'x', dur: 600, warm: null, cool: null, segs: pz });
  ok(!/NaN|undefined/.test(pzAll) && (pzAll.match(/>–</g) || []).length === 3, 'no warm-up or cool-down known: the header says – for all three');
}

const browser = await chromium.launch();
async function open(device = {}) {
  const ctx = await browser.newContext(device), page = await ctx.newPage(), st = { mode: 'ok', asks: 0, errors: [], w: null, graph: [] };
  page.on('pageerror', (e) => st.errors.push(e.message));
  await page.clock.install({ time: T0 });
  await ctx.route(LIVE + '**', (r) => { const f = new URL(r.request().url()).pathname.replace('/cyclinglibrary/', '') || 'index.html'; return r.fulfill({ status: 200, contentType: TYPES[extname(f)], body: readFileSync(join(root, f)) }); });
  await ctx.route('https://accounts.google.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await ctx.route('https://sourdoughrides.com/**', (r) => r.fulfill({ contentType: 'text/html', body: 'his timer' }));
  await ctx.route(WORKER + '/**', (r) => {
    const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
    st.asks++;
    const id = r.request().url().split('/timer/')[1], say = (status, o) => r.fulfill({ status, headers: h, contentType: 'application/json', body: JSON.stringify(o) });
    if (st.mode === 'expired') return say(401, { ok: false, error: 'SIGNIN_EXPIRED' });
    return ANSWERS[id] ? say(200, ANSWERS[id]) : say(404, { ok: false, error: 'This class isn’t in the library yet.' });
  });
  await ctx.addInitScript(() => { window.locks = 0; Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { window.locks++; const l = new EventTarget(); l.release = async () => { window.locks--; l.dispatchEvent(new Event('release')); }; return l; } } }); });
  st.signIn = async () => { await page.goto(LIVE + 'help.html'); await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN); };
  return { ctx, page, st };
}
const read = (page) => page.evaluate(() => { const t = (i) => document.getElementById(i).textContent; return { zone: t('rZone'), left: t('rLeft'), next: document.querySelector('#rNext li').textContent, done: t('rDone'), go: t('rGo'), hint: document.getElementById('rHint').hidden ? '' : t('rHint') }; });
const ready = (page) => page.waitForSelector('#rTimer:not([hidden])');
const go = async (page, s) => { await page.clock.runFor(s * 1000); return read(page); };

try {
  console.log('The timer');
  const { page, st, ctx } = await open({ viewport: { width: 1100, height: 1400 } });
  await st.signIn();
  await page.goto(LIVE + 'timer.html?class=' + A); await ready(page);
  await page.clock.pauseAt(T0 + 60e3);   // from here time moves only with go()
  let r = await read(page);
  ok(r.zone === 'Zone 2' && r.left === '3:00' && r.next === 'Next: Zone 60:08' && r.go === 'Start' && /countdown reaches 0/.test(r.hint), 'before the start: the first zone, what comes next, what to do');
  ok(await page.isVisible('#rDraft') && (await page.textContent('#rAbout')).startsWith('Zoë <b>Rider</b> · '), 'draft zones say so; names are text');
  ok((await go(page, 30)).left === '3:00', 'it waits for Start');
  await page.click('#rGo'); await page.clock.runFor(250);   // the page looks at the clock five times a second
  r = await go(page, 175);
  ok(r.left === '0:05' && r.done === '2:55 done' && await page.evaluate(() => document.getElementById('rNow').classList.contains('soon')), 'five seconds left: the card says a change is near');
  r = await go(page, 5);
  ok(r.zone === 'Zone 6' && r.left === '0:08' && (await page.textContent('#rSay')) === 'Zone 6 for 8 seconds', 'the 8 s effort starts on its second');
  r = await go(page, 60);
  ok(r.zone === 'Zone 3.5' && r.done === '4:00 done', 'a half zone is named');
  await page.click('[data-by="10"]'); await page.click('[data-by="-1"]');
  ok((await read(page)).done === '4:09 done', '+10 and −1 move the clock');
  ok(await page.evaluate(() => window.locks) === 1, 'the screen is kept on while it runs');
  const line = () => page.evaluate(() => [...document.querySelectorAll('#rClose path[stroke="#ef4444"]')].map((p) => p.getAttribute('d')).join());
  const l1 = await line(); await go(page, 10); ok(l1 === await line() , 'in the middle of the class the close-up slides under the line');
  await page.screenshot({ path: join(shots, 'timer-computer.png'), fullPage: true });
  await page.click('#rGo'); r = await go(page, 60);
  ok(r.done === '4:19 done' && r.go === 'Go on' && await page.evaluate(() => window.locks) === 0, 'Pause holds the place and lets the screen sleep');
  await page.reload(); await ready(page);
  ok((await read(page)).done === '4:19 done', 'a reload keeps a paused place');
  await page.click('#rGo'); await go(page, 1); await page.reload(); await ready(page);
  await page.clock.setSystemTime(T0 + 3600e3); await page.clock.runFor(300);
  ok((await read(page)).hint.startsWith('Class done'), 'after the phone slept past the end, the class is done, not stuck');
  await page.click('#rAgain'); ok((await read(page)).done === '0:00 done', 'Start over goes back to 0');

  console.log('#at=');
  await page.clock.resume();
  await page.goto('about:blank'); await page.goto(LIVE + `timer.html?class=${A}#at=184.7`); await ready(page);
  r = await read(page);
  ok(r.zone === 'Zone 6' && r.go === 'Pause' && page.url() === LIVE + 'timer.html?class=' + A, `starts there, running, and leaves the address (${r.done})`);
  await go(page, 20); await page.reload(); await ready(page);
  ok(['3:24 done', '3:25 done'].includes((await read(page)).done), 'a reload carries on, it doesn’t jump back');
  await page.evaluate(() => { location.hash = '#at=430'; }); await page.waitForFunction(() => document.getElementById('rZone').textContent === 'Zone 7');
  ok(true, 'the same tab opened again with a new #at= moves');
  for (const bad of ['600', '-5', 'x', '']) {
    await page.evaluate(() => localStorage.removeItem('cyclingLibraryTimer')); await page.goto('about:blank');
    await page.goto(LIVE + `timer.html?class=${A}#at=${bad}`); await ready(page); r = await read(page);
    ok(r.done === '0:00 done' && r.go === 'Start', `#at=${bad || '(empty)'} is ignored`);
  }
  await page.goto('about:blank'); await page.goto(LIVE + `timer.html?class=${P}#at=100`); await page.waitForURL('https://sourdoughrides.com/**');
  ok(/^https:\/\/sourdoughrides\.com\/ride\/b{32}\/timer#at=10[1-3]$/.test(page.url()), 'a Power Zone class goes on to sourdoughrides.com at the same second');
  await page.goto('about:blank'); await page.goto(LIVE + `timer.html?class=${G}#at=125`); await ready(page);
  r = await read(page);
  ok(r.zone === 'Spin up' && r.next === 'Next: Zone 47:30' && page.url().endsWith('?class=' + G), `a Power Zone class with Peloton’s zones stays here; a spin-up is named (${r.zone}, ${r.next})`);
  await page.goto(LIVE + `timer.html?class=${N}`); await page.waitForFunction(() => /no zones yet/.test(document.getElementById('rMsg').textContent));
  ok(await page.isHidden('#rTimer') && await page.isVisible('#rClass'), 'a class without zones says there is no timer');
  await page.goto(LIVE + 'timer.html?class=' + 'd'.repeat(32)); await page.waitForFunction(() => /isn’t in the library/.test(document.getElementById('rMsg').textContent));
  ok(true, 'a class the library doesn’t have says so');
  const asks = st.asks; await page.goto(LIVE + 'timer.html'); await page.waitForSelector('#rSync[open]');
  await page.goto(LIVE + 'timer.html?class=<img>'); await page.waitForSelector('#rSync[open]');
  ok(st.asks === asks, 'without a class it asks the Worker nothing and shows the set-up');

  console.log('Signed out');
  await page.evaluate(() => localStorage.clear()); await page.goto('about:blank');
  await page.goto(LIVE + `timer.html?class=${A}#at=60`); await page.waitForSelector('#rSignin:not([hidden])');
  await page.click('#rSignin'); await page.waitForURL(LIVE);
  await page.evaluate((t) => localStorage.setItem('rpzToken', t), TOKEN); await page.clock.runFor(30000);
  await page.reload(); await page.waitForURL(LIVE + 'timer.html?class=' + A); await ready(page);
  r = await read(page); ok(/^1:3\d done$/.test(r.done) && r.go === 'Pause', `signing in comes back to the class, the clock still right (${r.done})`);
  st.mode = 'expired'; await page.reload(); await page.waitForSelector('#rSignin:not([hidden])'); ok(true, 'an expired sign-in offers to sign in'); st.mode = 'ok';

  console.log('The Library Timer bookmark');
  const code = JSON.parse(/TIMER_SYNC = (".*");/.exec(readFileSync(join(root, 'timer-bookmark.js'), 'utf8'))[1]), sc = readFileSync(join(root, 'tools/timer-sync-shortcut.txt'), 'utf8').trim();
  ok(code.length < 5000 && !/[%\n]/.test(code) && code === 'javascript:void(' + sc.replace(/;$/, '') + ')', `${code.length} characters, no percent sign or line break, the shortcut is the same code`);
  await ctx.route('https://members.onepeloton.com/**', (x) => x.fulfill({ contentType: 'text/html', body: '<h1>Peloton</h1>' }));
  await ctx.route('https://api.onepeloton.com/**', (x) => {
    const u = new URL(x.request().url()), h = { 'Access-Control-Allow-Origin': 'https://members.onepeloton.com', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Authorization' };
    if (x.request().method() === 'OPTIONS') return x.fulfill({ status: 204, headers: h });
    if (x.request().headers().authorization !== 'Bearer good') return x.fulfill({ status: 401, headers: h, body: '{}' });
    return x.fulfill({ headers: h, contentType: 'application/json', body: JSON.stringify(u.pathname === '/api/me' ? { id: 'me' } : u.pathname.endsWith('/workouts') ? { data: st.w ? [st.w] : [] } : { seconds_since_pedaling_start: st.graph }) });
  });
  await page.goto('https://members.onepeloton.com/home/');
  await page.evaluate(() => { localStorage.setItem('a', JSON.stringify({ access_token: 'stale', expiresAt: 5e9 })); localStorage.setItem('b', JSON.stringify({ access_token: 'good', expiresAt: 4e9 })); });
  const tap = () => page.evaluate((c) => { let n = 0; window.completion = () => { n++; }; (0, eval)(c); return n; }, sc);
  const w = (id, status = 'IN_PROGRESS') => ({ id: 'w', status, ride: { id, title: 'HIIT', duration: 600 } });
  for (const [set, text] of [[[null, []], 'No class in progress'], [[w(A, 'COMPLETE'), [5]], 'No class in progress'], [[w('0'.repeat(32)), [5]], 'isn\'t a class'], [[w(A), []], 'no ride time yet'], [[w(A), [599]], 'already over']]) {
    [st.w, st.graph] = set; await tap();
    await page.waitForFunction((t) => document.getElementById('rpzTimerSync')?.textContent.includes(t), text); ok(true, `says "${text}"`);
  }
  await page.goto(LIVE + 'help.html'); await page.evaluate((t) => { localStorage.setItem('rpzToken', t); localStorage.removeItem('cyclingLibraryTimer'); }, TOKEN);
  await page.goto('https://members.onepeloton.com/home/'); [st.w, st.graph] = [w(A), [1, 2, 300.6]];
  ok(await tap() === 1, 'as a Shortcut it calls completion() at once');
  await page.waitForURL(LIVE + 'timer.html**'); await ready(page);
  ok(/^5:0[2-4] done$/.test((await read(page)).done), `it opens the class at the second you're at, plus 2 (${(await read(page)).done})`);
  ok(!st.errors.length, 'no page errors' + st.errors.join('; '));
  await ctx.close();

  for (const name of ['iPhone 13', 'iPhone SE']) {
    console.log(name);
    const p = await open(devices[name]); await p.st.signIn();
    await p.page.goto(LIVE + `timer.html?class=${A}#at=170`); await ready(p.page);
    ok(await p.page.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'no sideways scrolling');
    ok(await p.page.evaluate(() => document.querySelector('#rGo').getBoundingClientRect().bottom <= innerHeight), 'the zone, what is next and the buttons fit without scrolling');
    ok(await p.page.evaluate(() => new Set([...document.querySelectorAll('.rkeys .btn')].map((b) => Math.round(b.getBoundingClientRect().top))).size === 1), 'the buttons share one line');
    ok(await p.page.evaluate(() => [...document.querySelectorAll('.rkeys .btn, #rZone')].every((b) => b.scrollWidth <= b.clientWidth) && document.getElementById('rZone').offsetHeight < 45), 'no button or zone name is cut or wrapped');
    ok(await p.page.isHidden('#rMark') && await p.page.isVisible('#rSync summary'), 'no bookmark on an iPhone');
    await p.page.evaluate(() => { document.querySelector('#rSync').open = true; });
    ok(await p.page.isVisible('#rShortcut') && await p.page.isHidden('#rNoShortcut')
      && /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/.test(await p.page.getAttribute('#rShortcut', 'href')), 'the button for the Library Timer shortcut');
    await p.page.screenshot({ path: join(shots, `timer-${name.replace(' ', '-')}.png`), fullPage: true });
    ok(!p.st.errors.length, 'no page errors' + p.st.errors.join('; '));
    await p.ctx.close();
  }
  console.log('Pixel 5');
  {
    const p = await open(devices['Pixel 5']); await p.st.signIn();
    await p.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await p.page.goto(LIVE + 'timer.html'); await p.page.waitForSelector('#rSync[open]');
    ok(await p.page.isVisible('#rDroid') && await p.page.isHidden('#rMark') && await p.page.isHidden('#rPhone') && await p.page.isHidden('#rNoShortcut'), 'Android gets its own steps, no dragging');
    await p.page.click('#rCopyDroid'); await p.page.waitForFunction(() => /^Copied/.test(document.getElementById('rCopied').textContent));
    ok(await p.page.evaluate(() => navigator.clipboard.readText()) === code && await p.page.textContent('#rCopyDroid') === 'Copied ✓', 'it copies the whole bookmark and the button says so');
    ok(await p.page.evaluate(() => document.documentElement.scrollWidth <= screen.width), 'no sideways scrolling');
    await p.page.screenshot({ path: join(shots, 'timer-Pixel-5.png'), fullPage: true });
    await p.page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
    await p.page.click('#rCopyDroid'); await p.page.waitForFunction(() => /in Chrome itself/.test(document.getElementById('rCopied').textContent)); ok(true, 'a failed copy says what to do');
    ok(!p.st.errors.length, 'no page errors' + p.st.errors.join('; '));
    await p.ctx.close();
  }
} finally { await browser.close(); }
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
