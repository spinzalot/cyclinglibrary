// Browser test of the Cycling Library page on a MADE-UP 20,000-class catalog (tests/make-catalog.mjs) with a fake
// Worker: sign-in states (signed out, not a tester, expired, server down), the catalog cache (a reload sends
// If-None-Match and gets 304), every filter's matches and counts checked against an independent count in Node, chart
// taps, the challenge designer (rules, hand picks, live count, save, conflicts, the kept draft), the list drawing only the rows on screen, the Peloton link, sort, filters kept in the URL, Help, sign-out;
// then the phone layout (iPhone 13): the Filters sheet, Classes | Charts tabs, no sideways scrolling.
// Usage: node tests/ui.mjs     Screenshots go to tests/screenshots/ (git-ignored).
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
  const st = { mode: 'ok', calls: [], tag: TAG, designer: true, saves: [], challenges: new Map(), refuse: null };
  ctx.route('https://accounts.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  ctx.route('https://fonts.gstatic.com/**', (r) => r.abort());
  ctx.route(WORKER + '/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, X-Library-Designer', ...(st.designer ? { 'X-Library-Designer': '1' } : {}) };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': 'Authorization, If-None-Match, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT' } });
    const ch = /^\/library\/api\/challenges(?:\/(\w+))?$/.exec(url.pathname);
    if (ch) {
      const json = (status, o) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
      if (st.mode === 'expired') return json(401, { ok: false, error: 'SIGNIN_EXPIRED' });
      if (req.method() === 'GET' && !ch[1]) return json(200, { ok: true, challenges: [...st.challenges.values()].map(({ definition, ...c }) => c) });
      if (req.method() === 'GET') return json(200, { ok: true, challenge: st.challenges.get(ch[1]) });
      if (st.refuse) return json(409, { ok: false, ...st.refuse });
      const b = req.postDataJSON(), id = ch[1] || 'c' + String(st.saves.length).padStart(12, '0'), was = st.challenges.get(id);
      st.saves.push({ method: req.method(), id, ...b });
      const gone = new Set(CAT.rows.filter((r) => r[F.purged]).map((r) => r[F.id]));
      const c = { id, name: b.name, version: (was?.version || 0) + 1, classCount: b.ids.filter((x) => !gone.has(x)).length, savedName: 'Test Rider', savedAt: '2026-12-21T20:00:00.000Z', definition: b.definition };
      st.challenges.set(id, c);
      return json(200, { ok: true, challenge: c });
    }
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
const count = async (page) => Number((await page.textContent('#matchCount')).replace(/,/g, ''));
const optCount = async (page, f, label) => {
  const b = page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
  return Number((await b.locator('.n').textContent()).replace(/,/g, ''));
};
const clickOpt = (page, f, label) => page.locator(`#filters .opt[data-f="${f}"]`, { has: page.locator('.ol', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click();

// Every ?v= names the same release, so a browser never mixes an old file with a new one.
const versions = ['index.html', 'app.js', 'designer.js'].flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/\?v=([\d.-]+\d)/g)].map((m) => m[1]));
const pageVersion = /PAGE_VERSION = '([^']+)'/.exec(readFileSync(join(root, 'app.js'), 'utf8'))[1];
ok(versions.length === 5 && versions.every((v) => v === pageVersion), `every ?v= is the page version (${pageVersion})`);
// The rules file is shared with rpz-worker (its loader works challenges out with it): the copies must be the same.
const shared = join(root, '../rpz-worker/scripts/lib/challenge-rules.mjs');
if (existsSync(shared)) ok(readFileSync(shared, 'utf8') === readFileSync(join(root, 'challenge-rules.js'), 'utf8'), 'challenge-rules.js is the same as rpz-worker\'s');
else console.log('  - challenge-rules.js not compared: rpz-worker is not beside this repo');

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
  await page.click('#challengesBtn');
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
  ok((await page.textContent('#dItems .ditem')).includes(`60+ min PZ${alive(edited).toLocaleString('en-US')} classes`) && await count(page) === visible, 'the list shows it with its count; browsing is back to every class');
  await page.click('#dItems .ditem');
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
  await page.click('#challengesBtn');
  ok(await page.isHidden('#designer'), 'Challenges closes the panel');

  // A tester who isn't a designer browses, with no Challenges button (and no leftover draft opening the panel)
  st.designer = false;
  await page.evaluate(() => localStorage.setItem('cyclingLibraryDraft', JSON.stringify({ name: 'x', rules: [{ q: 'x' }], adds: [], removes: [], dirty: true })));
  await page.reload();
  await page.waitForSelector('#work:not([hidden])');
  ok(await page.isHidden('#challengesBtn') && await page.isHidden('#designer') && await count(page) === visible, 'not a designer: browsing only');
  st.designer = true;
  await page.evaluate(() => localStorage.removeItem('cyclingLibraryDraft'));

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
    await p.tap('#challengesBtn');
    await p.tap('#dNew');
    await p.fill('#dName', 'Phone challenge');
    await p.tap('#dAdd');
    await p.locator('#list .pick').first().scrollIntoViewIfNeeded();
    const had = Number((await p.textContent('#dCount')).replace(/,/g, ''));
    await p.locator('#list .pick', { hasText: '✓ In' }).first().tap();
    ok(had === expected({ ins: [ins], from: '2025-01-01', to: '2025-12-31' }).length && Number((await p.textContent('#dCount')).replace(/,/g, '')) === had - 1, 'designer: filters become a rule; a tap takes a class out');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'designer: no sideways scrolling');
    const tops = await p.evaluate(() => ['challengesBtn', 'signOutBtn'].map((x) => document.getElementById(x).getBoundingClientRect().top));
    ok(tops[0] === tops[1], 'header: the buttons stay on one line' + (tops[0] === tops[1] ? '' : ' ' + await p.evaluate(() => [...document.querySelectorAll('header > *')].map((x) => (x.id || x.className || x.tagName) + ' ' + Math.round(x.getBoundingClientRect().width)).join(', '))));
    await p.locator('#listWrap').evaluate((x) => scrollTo(0, x.getBoundingClientRect().top + scrollY + 900));
    await p.waitForTimeout(150);
    const mini = await p.locator('#dMini').boundingBox();
    ok(mini.y >= 0 && mini.y < 40 && (await p.textContent('#dMini')) === `Challenge: ${had - 1} classes`, 'designer: the count stays in view down the list');
    await p.screenshot({ path: join(shots, `phone-${scheme}-picking.png`) });
    const box = await p.locator('#list .pick').first().boundingBox();
    ok(box.height >= 40 && box.width >= 80, `designer: the add button is big enough to tap (${Math.round(box.width)}×${Math.round(box.height)})`);
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({ path: join(shots, `phone-${scheme}-designer.png`) });
    ok(!perr.length, 'no page errors' + (perr.length ? ': ' + perr.join('; ') : ''));
    await pctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
