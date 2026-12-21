// What a Cycling Library challenge is, and which classes are in it (FEATURES 21c, docs/library/LIBRARY.md section 9).
// THE SAME FILE IN TWO REPOS: rpz-worker scripts/lib/challenge-rules.mjs (the Worker checks definitions with it, the
// loader works them out) and cyclinglibrary challenge-rules.js (the designer's live count). Change both together;
// cyclinglibrary's tests/ui.mjs compares them when the repos sit side by side. No imports, no Node or browser APIs.
//
//   { v: 1, rules: [rule, ...], adds: [class id, ...], removes: [class id, ...] }
//
// A class is in the challenge when ANY rule matches it or it was added by hand, unless it was removed by hand.
// Within a rule every field must match; within a field any value does. Classes Peloton has removed match too (they
// are flagged, not counted), so a rider who took one keeps it.

export const MAX_RULES = 10, MAX_VALUES = 60, MAX_HAND = 1000, MAX_CLASSES = 5000;
const LISTS = ['ins', 'type', 'rpz', 'lang'];   // instructor, Peloton class type, RPZ type ('none' = not PZ), language: by name
export const RULE_FIELDS = [...LISTS, 'len', 'minLen', 'maxLen', 'from', 'to', 'q'];

/** A definition problem, worded for the person designing. */
export class RuleError extends Error {}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isMin = (v) => Number.isInteger(v) && v >= 1 && v <= 600;
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const onlyKeys = (o, keys) => Object.keys(o).every((k) => keys.includes(k));

function checkRule(r) {
  if (!isObj(r) || !onlyKeys(r, RULE_FIELDS)) throw new RuleError('A rule could not be read.');
  const out = {};
  const list = (k, ok) => {
    if (r[k] === undefined) return;
    if (!Array.isArray(r[k]) || r[k].length > MAX_VALUES || !r[k].every(ok)) throw new RuleError('A rule could not be read.');
    if (r[k].length) out[k] = [...new Set(r[k])];
  };
  for (const k of LISTS) list(k, (v) => typeof v === 'string' && v.length > 0 && v.length <= 80);
  list('len', isMin);
  for (const k of ['minLen', 'maxLen']) {
    if (r[k] === undefined) continue;
    if (!isMin(r[k])) throw new RuleError('Lengths are whole minutes, from 1 to 600.');
    out[k] = r[k];
  }
  if (out.minLen && out.maxLen && out.minLen > out.maxLen) throw new RuleError('The shortest length is more than the longest.');
  for (const k of ['from', 'to']) {
    if (r[k] === undefined) continue;
    if (!isDay(r[k])) throw new RuleError('Dates look like 2026-11-28.');
    out[k] = r[k];
  }
  if (out.from && out.to && out.from > out.to) throw new RuleError('The dates are the wrong way round.');
  if (r.q !== undefined) {
    if (typeof r.q !== 'string' || r.q.length > 100) throw new RuleError('Please keep title words under 100 characters.');
    if (r.q.trim()) out.q = r.q.trim();
  }
  if (!Object.keys(out).length) throw new RuleError('A rule needs at least one filter, or it would take in every class.');
  return out;
}

/** The definition rebuilt from its known fields only, or a RuleError. */
export function checkDefinition(d) {
  if (!isObj(d) || d.v !== 1 || !onlyKeys(d, ['v', 'rules', 'adds', 'removes']) || !Array.isArray(d.rules)) {
    throw new RuleError('The challenge could not be read.');
  }
  if (d.rules.length > MAX_RULES) throw new RuleError(`A challenge can have up to ${MAX_RULES} rules.`);
  const hand = (v) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && /^[0-9a-f]{32}$/.test(x))) throw new RuleError('The challenge could not be read.');
    if (v.length > MAX_HAND) throw new RuleError(`Add or remove up to ${MAX_HAND} classes by hand; use a rule for more.`);
    return [...new Set(v)];
  };
  const rules = d.rules.map(checkRule), adds = hand(d.adds), removes = hand(d.removes), out = new Set(removes);
  if (adds.some((x) => out.has(x))) throw new RuleError('A class is both added and removed by hand.');
  if (!rules.length && !adds.length) throw new RuleError('Add a rule or some classes first.');
  return { v: 1, rules, adds, removes };
}

/** Case and accents folded, so "fur" finds "für" (as the page's search box does). */
export const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Days in a rule are America/Chicago days (RPZ's), wherever it is worked out: src/rpz/dates.ts dayStart().
const chicago = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function offset(sec) {
  const p = Object.fromEntries(chicago.formatToParts(new Date(sec * 1000)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - sec;
}
/** Epoch seconds when the day YYYY-MM-DD (plus `days`) starts in Chicago. */
export function dayStart(ymd, days = 0) {
  const [y, m, d] = ymd.split('-').map(Number), guess = Date.UTC(y, m - 1, d + days) / 1000;
  return guess - offset(guess - offset(guess));
}

/**
 * A rule as a test on one class: { key: folded title, ins, types: [names], rpz: name or null, lang, min: whole
 * minutes, aired: epoch seconds or null }.
 */
export function ruleTest(rule) {
  const set = (k) => (rule[k] ? new Set(rule[k]) : null);
  const ins = set('ins'), type = set('type'), rpz = set('rpz'), lang = set('lang'), len = set('len');
  const lo = rule.minLen ?? 0, hi = rule.maxLen ?? Infinity;
  const from = rule.from ? dayStart(rule.from) : -Infinity, to = rule.to ? dayStart(rule.to, 1) : Infinity;
  const words = fold(rule.q ?? '').split(/\s+/).filter(Boolean);
  return (c) => (!ins || ins.has(c.ins)) && (!rpz || rpz.has(c.rpz || 'none')) && c.min >= lo && c.min <= hi && (!len || len.has(c.min)) &&
    (!lang || lang.has(c.lang || 'unknown')) && (!type || c.types.some((t) => type.has(t))) &&
    (c.aired || 0) >= from && (c.aired || 0) < to && words.every((w) => c.key.includes(w));
}

/**
 * The classes of a checked definition. `classes`: every library class as ruleTest() takes it, plus its id.
 * { ids: Set in the given order, byRule: classes each rule matches, unknown: hand adds the library doesn't have }
 */
export function resolve(def, classes) {
  const tests = def.rules.map(ruleTest), adds = new Set(def.adds), removes = new Set(def.removes);
  const ids = new Set(), byRule = tests.map(() => 0), found = new Set();
  for (const c of classes) {
    let hit = false;
    for (let i = 0; i < tests.length; i++) if (tests[i](c)) { byRule[i]++; hit = true; }
    if (adds.has(c.id)) { found.add(c.id); hit = true; }
    if (hit && !removes.has(c.id)) ids.add(c.id);
  }
  return { ids, byRule, unknown: def.adds.filter((x) => !found.has(x)) };
}
