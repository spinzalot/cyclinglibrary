// Zone review's checks (checks.js) on made-up classes: node tests/checks.mjs
import { tss, compare, cues, limits } from '../checks.js';
import { similar } from '../similar.js';
let bad = 0;
const ok = (c, what, got) => { console.log(c ? '  ✓' : '  ✗', what, c ? '' : JSON.stringify(got)); if (!c) bad++; };
/** [seconds, zone, resistance, cadence] a piece, from 0:00. */
const made = list => { let t = 0; const segs = [], targets = []; for (const [n, z, r, c] of list) { segs.push({ a: t, b: t + n, z }); targets.push([t, t + n - 1, r, r, c, c]); t += n; } return { segs, targets, n: t }; };
const kinds = (list, title = '30 min HIIT Ride', main = null) => { const m = made(list); return cues(m.segs, m.targets, main, title).map(c => c.kind).join(); };
const over = (list, title = '30 min HIIT Ride') => limits(made(list).segs, null, title).map(l => (l.hard ? 'never: ' : 'rarely: ') + l.text);

const hour = tss([{ a: 0, b: 3600, z: 4 }], 0, 3600);
ok(Math.abs(hour.tss - 88.4) < .1 && Math.abs(hour.perMin - 1.473) < .001, 'an hour at zone 4 (94% of FTP): 88 TSS, 1.47 a minute', hour);
ok(tss([{ a: 0, b: 40, z: 4 }], 0, 40) === null, 'nothing under a minute');
const c = compare(1.47, '30 min HIIT & Hills Ride');
ok(c.below[0] === 'Power Zone' && c.above[0] === 'Power Zone Max' && c.fits === 'ok', 'between the Power Zone types beside it', c);
ok(compare(1.24, 'x').same.join() === 'Pro Cyclist,Real Routes' && compare(1.3, 'x').same.join() === 'Power Zone' && compare(1.74, 'x').fits === 'ok' && compare(1.76, 'x').fits === 'above', 'to one decimal, as shown: the same number is the same level');
ok(compare(1.2, '20 min Tabata Ride').fits === 'below' && compare(1.2, '30 min Sweat Steady: Low Impact Ride').fits === 'above' && !compare(2, 'x').above && !compare(.8, 'x').below, 'each type has its aim; nothing beside the hardest and the easiest');

ok(kinds([[60, 2, 30, 80], [60, 4, 40, 80], [60, 5, 44, 80], [60, 1, 25, 80]]) === 'ok,ok,ok', 'up with the cue, one step for 10%');
ok(kinds([[60, 4, 40, 80], [60, 3.5, 44, 80]]) === 'against', 'the zone falls when RxC rises');
ok(kinds([[60, 4, 40, 80], [60, 4, 44, 80]]) === 'still', 'the zone stays');
ok(kinds([[60, 3.5, 40, 80], [60, 6, 44, 80]]) === 'size' && kinds([[60, 3.5, 40, 80], [60, 4, 56, 80]]) === 'size' && kinds([[60, 3.5, 40, 80], [60, 5, 56, 80]]) === 'ok', 'too big for 10%; too small for 40%; two steps fit');
ok(kinds([[60, 3.5, 40, 80], [60, 4, 56, 80]], '30 min Progression Ride') === 'ok', 'a Progression goes a step at a time');
ok(kinds([[60, 4, 50, 70], [60, 1, 42, 90]]) === 'ok', 'an easy spin is a rest, not a zone against the cue');
ok(kinds([[60, 4, 40, 80], [60, 3, 41, 80]]) === '', 'under 5% is no cue');
ok(kinds([[60, 5, 44, 80], [90, 3, 40, 80]], '30 min Climb Ride') === 'ok' && kinds([[60, 5, 44, 80], [90, 3, 40, 80]]) === 'size', 'a long enough zone 3 is a recovery in a climb only');
ok(kinds([[60, 2, 25, 80], [8, 2, 40, 80], [30, 6, 40, 105], [60, 1, 25, 80]]) === 'ok,ok', 'resistance, then cadence 8 s later: one cue, at the second');
ok(kinds([[60, 2, 25, 80], [15, 2, 40, 80], [30, 6, 40, 105], [60, 1, 25, 80]]) === 'still,ok,ok', '15 s apart: two cues');
ok(kinds([[60, 6, 45, 95], [10, 1, 45, 70], [60, 1, 30, 70]]) === 'ok', 'both down: one cue, at the first');
ok(kinds([[60, 2, 30, 80], [60, 1, 40, 80], [60, 4, 60, 80]], 'x', [120, 180]) === '', 'nothing in or at the edge of the warm-up');

ok(over([[60, 1, 20, 80], [40, 7, 60, 90], [120, 1, 20, 80]]).some(t => t.startsWith('never: 0:40 at zone 7')), '40 s of zone 7');
ok(over([[60, 1, 20, 80], [30, 7, 60, 90], [120, 1, 20, 80]]).length === 0, '30 s is fine');
const run = [[70, 5, 50, 80], [40, 4, 45, 80], [70, 5, 50, 80]];
ok(over([...run, [200, 1, 20, 80], [60, 3, 30, 80]]).some(t => t.includes('2:20 at zone 5 and up in one run')), '2:20 of zone 5 in one zone 4+ run');
ok(over([[70, 5, 50, 80], [5, 2, 20, 80], [70, 5, 50, 80]]).every(t => !t.includes('one run')), 'any zone 2 ends the run');
const easy = [[100, 5, 50, 80], [100, 3, 46, 80], [100, 5, 50, 80]], short = [[100, 5, 50, 80], [60, 3, 46, 80], [100, 5, 50, 80]];
ok(over(easy, 'Climb').every(t => !t.includes('one run')) && over(short, 'Climb').some(t => t.includes('one run')) && over(easy).some(t => t.includes('one run')), 'a zone 3 ends it when as long as the run, in climb-like classes only');
const tab = Array.from({ length: 20 }, (_, i) => i % 2 ? [10, 1, 20, 80] : [20, 6, 50, 90]);
ok(over(tab).some(t => t.startsWith('never: 3:20 at zone 5 and up without')) && over(tab.slice(0, 16)).every(t => !t.includes('without')), 'ten rounds of 20/10 are 3:20 without a recovery; eight are fine', over(tab));
ok(over([...tab.slice(0, 15), [25, 1, 20, 80], ...tab.slice(0, 15)]).every(t => !t.includes('without')) && over([...tab.slice(0, 15), [24, 1, 20, 80], ...tab.slice(0, 15)]).some(t => t.includes('5:20')), '25 s is a recovery, 24 s is not');
ok(over([[60, 5, 50, 80], [61, 1, 20, 80], [60, 5, 50, 80]]).length === 0 && over([[180, 4, 45, 80], [60, 1, 20, 80], [60, 5, 50, 80]]).some(t => t.includes('0:30 short of recovery')), 'recovery by set: 1:1 at zone 5, 2:1 at zone 4');

// "More like this" (similar.js): the first 30 s effort (index 1) was zone 4 before its change
const like = (list, main = null, i = 1, from = 4) => { const m = made(list); return similar(m.segs, i, from, m.targets, main).join(); };
const rest = [40, 1, 30, 80], eff = [30, 5, 50, 90];
ok(like([rest, eff, rest, [34, 4, 51, 90], rest, [30, 4, 50, 87]]) === '3,5', 'efforts a little longer or a little different');
ok(like([rest, eff, rest, [56, 4, 50, 90], rest, [20, 4, 50, 90]]) === '', 'not much longer or shorter ones');
ok(like([rest, eff, rest, [30, 4, 54, 90], rest, [30, 4, 50, 80]]) === '', 'not when Peloton asks for something else');
ok(like([rest, eff, rest, [30, 5, 50, 90], rest, [30, 3, 50, 90]]) === '', 'only those at the zone it had');
ok(like([rest, eff, rest, [30, 4, 50, 90], rest, [30, 4, 50, 90]], [0, 145]) === '3', 'the cool-down is not the main set');
{ const m = made([rest, eff, rest, [30, 4, 50, 90]]); m.segs[2].b -= 4; m.segs[3].a -= 4;
  ok(similar(m.segs, 1, 4, m.targets, null).join() === '3', 'a start some seconds before the cue still matches');
  ok(similar(m.segs, 1, 4, [], null).length === 0, 'nothing without Peloton\'s targets'); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
