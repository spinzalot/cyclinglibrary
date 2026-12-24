// A MADE-UP catalog in the Worker's shape (rpz-worker scripts/lib/library-rows.mjs buildCatalog(), v1), for the tests.
// Nothing in it is Peloton's data: names, titles and ids are invented.
//   import { makeCatalog } from './make-catalog.mjs';  makeCatalog({ classes: 20000, seed: 3 })
//   node tests/make-catalog.mjs out.json [classes]      writes one (out.json is git-ignored if named catalog*.json)
import { writeFileSync } from 'node:fs';

export function makeCatalog({ classes = 20000, seed = 3 } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const first = ['Alex', 'Bea', 'Cal', 'Dana', 'Eli', 'Fran', 'Gus', 'Hana', 'Ivo', 'Jo', 'Kit', 'Lena', 'Max', 'Nia', 'Otto', 'Pia', 'Quin', 'Rae', 'Sol', 'Tess'];
  const last = ['Archer', 'Brook', 'Castillo', 'Dorn', 'Ellis', 'Fischer', 'Gray', 'Holm', 'Ibarra', 'Jansen', 'Kerr', 'Lund'];
  const people = Array.from({ length: 38 }, (_, i) => `${first[i % first.length]} ${last[(i * 7) % last.length]}`);
  people.push('Jörg Müller', 'Inés Peña', `${people[0]} & ${people[1]}`);
  const instructors = [...new Set(people)].sort();
  const types = ['Beginner', 'Climb', 'Intervals', 'Low Impact', 'Music', 'Power Zone', 'Pro Cyclist', 'Theme'];
  const kinds = [
    ['Power Zone Ride', ['Power Zone'], 'PZ'], ['Power Zone Endurance Ride', ['Power Zone'], 'PZE'], ['Power Zone Max Ride', ['Power Zone'], 'PZMax'],
    ['Power Zone Recovery Ride', ['Power Zone'], 'PZR'], ['FTP Test Ride', ['Power Zone'], 'FTP'], ['Climb Ride', ['Climb'], null],
    ['HIIT & Hills Ride', ['Intervals', 'Climb'], null], ['Tabata Ride', ['Intervals'], null], ['Low Impact Ride', ['Low Impact'], null],
    ['80s Ride', ['Music'], null], ['Pop Ride', ['Music'], null], ['Rock Ride', ['Music'], null], ['Pro Cyclist Ride', ['Pro Cyclist'], null],
    ['Holiday Ride', ['Theme', 'Music'], null], ['Beginner Ride', ['Beginner'], null], ['Hills & Intervals Ride', ['Intervals'], null],
  ];
  const mins = [5, 10, 15, 20, 20, 30, 30, 30, 30, 45, 45, 45, 60, 60, 75, 90, 120];
  const langs = ['english', 'german', 'spanish'];
  const now = Date.parse('2026-12-20T18:00:00Z') / 1000, start = Date.parse('2018-11-01T12:00:00Z') / 1000;
  const added = ['2026-12-21T15:02:11.000Z', '2026-12-28T15:00:00.000Z'];
  const hex = () => Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');
  const rows = [];
  for (let n = 0; n < classes; n++) {
    const aired = Math.round(now - (now - start) * Math.pow(n / classes, 1.3));   // more classes in recent years
    const [kind, ktypes, rpz] = pick(kinds), min = rpz === 'FTP' ? 20 : pick(mins);
    const lang = rnd() < 0.12 ? (rnd() < 0.6 ? 1 : 2) : 0;
    const title = `${min} min ${kind}${lang === 1 ? ' für Ausdauer' : lang === 2 ? ' de Montaña' : rnd() < 0.04 ? ': Fan Favorites' : ''}`;
    const tys = [...new Set(ktypes)].map((t) => types.indexOf(t)).sort((a, b) => a - b);
    const diff = rnd() < 0.05 ? null : Math.round((3 + rnd() * 6.5) * 100) / 100;
    rows.push([n.toString(16).padStart(8, '0') + hex().slice(8), title,   // the generator repeats, so the number keeps ids unique
      Math.floor(rnd() * instructors.length), aired, min * 60, tys, rpz, lang, diff, 60, rnd() < 0.7 ? 1 : 0,
      n < 40 ? 1 : 0, n % 97 === 50 ? 1 : 0, rpz && n % 50 !== 7 ? 3 : 0, rpz && n % 50 > 7 ? 20 + n % 60 : null]);
  }
  rows.sort((a, b) => b[3] - a[3]);
  return { v: 1, count: rows.length, fields: ['id', 'title', 'instructor', 'aired', 'durS', 'types', 'rpzType', 'lang', 'difficulty', 'pedStart', 'hasTargets', 'addedOn', 'purged', 'hasZones', 'tss'],
    instructors, types, langs, added, rows };
}

if (process.argv[1]?.endsWith('make-catalog.mjs')) {
  const out = process.argv[2];
  if (!out) { console.error('Usage: node tests/make-catalog.mjs <out.json> [classes]'); process.exit(2); }
  const c = makeCatalog({ classes: Number(process.argv[3] || 20000) });
  writeFileSync(out, JSON.stringify(c));
  console.log(`${c.count} made-up classes -> ${out}`);
}
