// Browser test of the Cycling Library page on a MADE-UP 20,000-class catalog (tests/make-catalog.mjs) with a fake
// Worker: sign-in states (signed out, not a tester, expired, server down), the catalog cache (a reload sends
// If-None-Match and gets 304), every filter's matches and counts checked against an independent count in Node, chart
// taps, the list drawing only the rows on screen, the Peloton link, sort, filters kept in the URL, Help, sign-out;
// then the phone layout (iPhone 13): the Filters sheet, Classes | Charts tabs, no sideways scrolling.
// Usage: node tests/ui.mjs     Screenshots go to tests/screenshots/ (git-ignored).
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { makeCatalog } from './make-catalog.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'tests/screenshots');
mkdirSync(shots, { recursive: true });

const CAT = makeCatalog({ classes: 20000, seed: 3 });
const CAT_JSON = JSON.stringify(CAT);
const TAG = '"lib-test0001"';
const WORKER = 'https://rpz-worker.spinzalot88.workers.dev';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = 'rpz1.' + b64({ r: 'rider-1', e: Math.floor(Date.now() / 1000) + 86400 }) + '.sig';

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

// The fake Worker. mode: 'ok' | 'denied' | 'expired' | 'down'. Records each catalog request's If-None-Match and answer.
function fakeWorker(ctx) {
  const st = { mode: 'ok', calls: [] };
  ctx.route('https://accounts.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  ctx.route('https://fonts.gstatic.com/**', (r) => r.abort());
  ctx.route(WORKER + '/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': 'Authorization, If-None-Match' } });
    if (url.pathname !== '/library/api/catalog') return route.fulfill({ status: 404, headers: cors, body: '{"ok":false,"error":"Unknown request."}' });
    const inm = req.headers()['if-none-match'] || null, auth = req.headers().authorization || '';
    const answer = (status, body, extra = {}) => { st.calls.push({ inm, status }); return route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json', ...extra }, body }); };
    if (st.mode === 'down') return answer(503, '{"ok":false,"error":"The class data is being updated. Try again in a minute."}');
    if (st.mode === 'expired' || auth !== 'Bearer ' + TOKEN) return answer(401, '{"ok":false,"error":"SIGNIN_EXPIRED"}');
    if (st.mode === 'denied') return answer(403, '{"ok":false,"error":"The Cycling Library is open to its testers only for now.","riderId":"rider-1","name":"Test Rider"}');
    if (inm === TAG) return answer(304, '', { ETag: TAG });
    return answer(200, CAT_JSON, { ETag: TAG, 'Cache-Control': 'private, no-cache' });
  });
  return st;
}
const count = async (page) => Number((await page.textContent('#matchCount')).replace(/,/g, ''));
const optCount = async (page, f, label) => {
  const b = page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
  return Number((await b.locator('.n').textContent()).replace(/,/g, ''));
};
const clickOpt = (page, f, label) => page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click();

const browser = await chromium.launch();
try {
  // ================= desktop =================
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
  ok((await page.textContent('#dataStatus')).startsWith(visible.toLocaleString('en-US') + ' classes · newest aired'), 'header: class count and newest air date');
  const domRows = await page.locator('#list .row').count();
  ok(domRows > 5 && domRows < 80, `list: only rows on screen are drawn (${domRows} of ${visible})`);
  const newest = CAT.rows.find((r) => !r[F.purged]);
  ok((await page.locator('#list .row .t').first().textContent()) === newest[F.title], 'list: newest class first');
  const href = await page.locator('#list .row .t').first().getAttribute('href');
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
  await page.click('#signOutBtn');
  await page.waitForSelector('#gateSignin:not([hidden])');
  ok(!(await page.evaluate(() => localStorage.getItem('rpzToken'))), 'Sign out: session removed');
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await ctx.close();

  // ================= phone =================
  for (const [name, scheme] of [['iPhone 13', 'light'], ['iPhone 13', 'dark']]) {
    console.log(`Phone (${name}, ${scheme})`);
    const pctx = await browser.newContext({ ...devices[name], colorScheme: scheme });
    fakeWorker(pctx);
    await pctx.addInitScript((t) => localStorage.setItem('rpzToken', t), TOKEN);
    const p = await pctx.newPage();
    const perr = [];
    p.on('pageerror', (e) => perr.push(e.message));
    await p.goto(BASE);
    await p.waitForSelector('#work:not([hidden])');
    ok(!(await p.isVisible('#filters')) && await p.isVisible('#openFilters') && await p.isVisible('#list .row'), 'filters hidden behind the Filters button; the list shows');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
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
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'charts: no sideways scrolling');
    await p.screenshot({ path: join(shots, `phone-${scheme}-charts.png`), fullPage: true });
    await p.locator('#chYear .col[data-year="2025"]').tap();
    ok(await count(p) === expected({ ins: [ins], from: '2025-01-01', to: '2025-12-31' }).length, 'tapping a year column filters');
    await p.tap('#tabList');
    ok(await p.isVisible('#list .row') && !(await p.isVisible('#chIns')), 'Classes tab: the list again');
    ok(!perr.length, 'no page errors' + (perr.length ? ': ' + perr.join('; ') : ''));
    await pctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
