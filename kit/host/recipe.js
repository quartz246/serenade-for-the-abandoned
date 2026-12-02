// Recipes: what a resurrected board should do, as data, not code. A person's plain-English need becomes a recipe
// (written by an agent, checked here), the recipe is proven on scenarios in the simulator, then it runs on real boards.
// Runs in Node and in the browser (no imports), so the web page can try a recipe live with a slider.
//
// recipe = {
//   name: 'fridge-door', need: 'tell me when the fridge door is left open', summary: 'Red blink after the door is open 60 s',
//   sensor: { board: 2, says: 'distance from the shelf to the fridge door, mm' },
//   when: <condition>,
//   then:      { lights: { board: 1, color: '#ff2200', blink: true }, say: 'The fridge door is open.' },
//   otherwise: { lights: { board: 1, off: true } }            (optional)
// }
// condition = { below: mm, for: s } | { above: mm, for: s }           the sensor reading, held for s seconds (default 0)
//           | { happened: { below|above: mm }, since: 'HH:MM' }        any such reading since that time today
//           | { recent: { below|above: mm }, within: s }               any such reading in the last s seconds
//           | { after: 'HH:MM' } | { before: 'HH:MM' }                  the clock (board's local time)
//           | { silent: board, for: s } | { hot: board, above: °C }      a board's vitals
//           | { all: [c...] } | { any: [c...] } | { not: c }
// scenario = { name, start: 'HH:MM', readings: [[sec, mm|null], ...], silent?: {board: [fromSec, toSec]}, temps?: {board: [[sec, °C]]},
//              expect: [[sec, true|false], ...] }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const mins = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

// ---- checking (agents make mistakes; a bad recipe never reaches a board) ----
export function checkRecipe(r) {
  const errs = [];
  const e = (m) => errs.push(m);
  if (!r || typeof r !== 'object') return ['recipe must be an object'];
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(r.name || '')) e('name: lowercase words joined by dashes');
  if (typeof r.need !== 'string' || !r.need.trim()) e('need: the person\'s words');
  const usesSensor = sensorUsed(r.when);
  if (usesSensor && !(r.sensor && Number.isInteger(r.sensor.board) && r.sensor.board >= 1 && r.sensor.board <= 99)) e('sensor.board: which board has the distance sensor');
  const cond = (c, path, depth) => {
    if (depth > 6) return e(`${path}: nested too deep`);
    if (!c || typeof c !== 'object' || Array.isArray(c)) return e(`${path}: must be a condition object`);
    const k = Object.keys(c);
    if (c.all || c.any) { const list = c.all || c.any; if (!Array.isArray(list) || !list.length || list.length > 8) return e(`${path}: all/any needs 1..8 conditions`); return list.forEach((x, i) => cond(x, `${path}.${c.all ? 'all' : 'any'}[${i}]`, depth + 1)); }
    if (c.not) return cond(c.not, `${path}.not`, depth + 1);
    if (c.hot != null) { if (!Number.isInteger(c.hot) || !(c.above > 0 && c.above < 120)) e(`${path}: hot needs board and above °C`); return; }
    if (c.below != null || c.above != null) {
      const mm = c.below ?? c.above;
      if (!(mm > 0 && mm <= 2000)) e(`${path}: mm must be 1..2000 (the sensor reaches about 2 m)`);
      if (c.for != null && !(c.for >= 0 && c.for <= 86400)) e(`${path}: for must be 0..86400 s`);
      return;
    }
    if (c.happened) { const h = c.happened; if (!((h.below > 0 && h.below <= 2000) || (h.above > 0 && h.above <= 2000))) e(`${path}.happened: needs below or above mm`); if (!HHMM.test(c.since || '')) e(`${path}.since: HH:MM`); return; }
    if (c.recent) { const h = c.recent; if (!((h.below > 0 && h.below <= 2000) || (h.above > 0 && h.above <= 2000))) e(`${path}.recent: needs below or above mm`); if (!(c.within > 0 && c.within <= 86400)) e(`${path}.within: 1..86400 s`); return; }
    if (c.after != null || c.before != null) { if (!HHMM.test(c.after ?? c.before)) e(`${path}: time must be HH:MM`); return; }
    if (c.silent != null) { if (!Number.isInteger(c.silent)) e(`${path}.silent: board number`); return; }
    e(`${path}: unknown condition ${JSON.stringify(k)}`);
  };
  cond(r.when, 'when', 0);
  const act = (a, path) => {
    if (a == null) return;
    if (typeof a !== 'object') return e(`${path}: must be an object`);
    if (a.say != null && (typeof a.say !== 'string' || a.say.length > 160)) e(`${path}.say: up to 160 characters`);
    const l = a.lights;
    if (l != null) {
      if (!Number.isInteger(l.board)) e(`${path}.lights.board: board number`);
      if (!l.off && !COLOR.test(l.color || '')) e(`${path}.lights.color: #rrggbb`);
      if (l.level != null && !(l.level >= 0 && l.level <= 1)) e(`${path}.lights.level: 0..1`);
    }
    if (!a.say && !l) e(`${path}: needs lights or say`);
  };
  if (!r.then) e('then: what to do'); act(r.then, 'then'); act(r.otherwise, 'otherwise');
  return errs;
}

// does a condition read the distance sensor? (hot also has `above`, but reads a board's temperature)
function sensorUsed(c) {
  if (!c || typeof c !== 'object') return false;
  if (c.hot != null || c.silent != null) return false;
  if (c.below != null || c.above != null || c.happened || c.recent) return true;
  return [...(c.all || []), ...(c.any || []), ...(c.not ? [c.not] : [])].some(sensorUsed);
}

// ---- running: feed readings in, ask whether the recipe is on ----
export class Recipe {
  constructor(recipe, { clock = defaultClock } = {}) {
    this.r = recipe; this.clock = clock;
    this.readings = [];                 // [t ms, mm|null], newest last
    this.seen = {};                     // board -> last time it answered (ms)
    this.temps = {};                    // board -> °C
  }
  reading(mm, t) { this.readings.push([t, mm == null || !(mm > 0) ? null : +mm]); if (this.readings.length > 20000) this.readings.splice(0, 5000); }
  vitals(board, status, t) { if (status) { this.seen[board] = t; if (status.tempC != null) this.temps[board] = status.tempC; } else if (this.seen[board] == null) this.seen[board] = t - 1; }
  on(t) { return !!this.eval(this.r.when, t); }
  eval(c, t) {
    if (c.all) return c.all.every((x) => this.eval(x, t));
    if (c.any) return c.any.some((x) => this.eval(x, t));
    if (c.not) return !this.eval(c.not, t);
    if (c.hot != null) return (this.temps[c.hot] ?? -1) > c.above;          // before below/above: hot also has `above`
    if (c.below != null || c.above != null) {
      const ok = (mm) => mm != null && (c.below != null ? mm < c.below : mm > c.above);
      const need = (c.for || 0) * 1000;
      // walk back from now: the condition must have held continuously for `for` seconds
      let i = this.readings.length - 1;
      while (i >= 0 && this.readings[i][0] > t) i--;
      if (i < 0 || !ok(this.readings[i][1])) return false;
      let since = this.readings[i][0];
      for (let j = i - 1; j >= 0 && ok(this.readings[j][1]); j--) since = this.readings[j][0];
      return t - since >= need;
    }
    if (c.happened) {
      const from = this.clock.atToday(c.since, t);
      if (t < from) return false;
      const h = c.happened;
      return this.readings.some(([rt, mm]) => rt >= from && rt <= t && mm != null && (h.below != null ? mm < h.below : mm > h.above));
    }
    if (c.recent) {
      const h = c.recent, from = t - c.within * 1000;
      return this.readings.some(([rt, mm]) => rt >= from && rt <= t && mm != null && (h.below != null ? mm < h.below : mm > h.above));
    }
    if (c.after != null) return this.clock.minutes(t) >= mins(c.after);
    if (c.before != null) return this.clock.minutes(t) < mins(c.before);
    if (c.silent != null) { const s = this.seen[c.silent]; return s != null && t - s >= (c.for || 30) * 1000; }
    return false;
  }
}

// local wall clock by default; scenarios use a fake one that starts at a given HH:MM
export const defaultClock = {
  minutes: (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); },
  atToday: (hhmm, t) => { const d = new Date(t); d.setHours(+hhmm.slice(0, 2), +hhmm.slice(3, 5), 0, 0); return d.getTime(); },
};
export function scenarioClock(startHHMM) {
  const base = mins(startHHMM) * 60000;          // t = 0 is startHHMM on "day 0"
  return { minutes: (t) => Math.floor(((base + t) % 86400000) / 60000), atToday: (hhmm, t) => Math.floor((base + t) / 86400000) * 86400000 + mins(hhmm) * 60000 - base };
}

// ---- proving: run a recipe through a scenario second by second ----
export function runScenario(recipe, sc) {
  const r = new Recipe(recipe, { clock: scenarioClock(sc.start || '12:00') });
  const end = Math.max(0, ...(sc.readings || []).map((x) => x[0]), ...(sc.expect || []).map((x) => x[0])) + 1;
  const reads = [...(sc.readings || [])].sort((a, b) => a[0] - b[0]);
  const exp = new Map((sc.expect || []).map(([s, v]) => [s, v]));
  const trace = [], fails = [];
  let k = 0, mm = null;
  const temp = (b, s) => { let v = null; for (const [ts, c] of (sc.temps && sc.temps[b]) || []) if (ts <= s) v = c; return v; };
  const boards = new Set([...JSON.stringify(recipe.when).matchAll(/"(?:silent|hot)":(\d+)/g)].map((m) => +m[1]));
  for (let s = 0; s <= end; s++) {
    while (k < reads.length && reads[k][0] <= s) mm = reads[k++][1];
    const t = s * 1000;
    r.reading(mm, t);
    for (const b of boards) { const off = sc.silent && sc.silent[b] && s >= sc.silent[b][0] && s < sc.silent[b][1]; r.vitals(b, off ? null : { tempC: temp(b, s) }, t); }
    const on = r.on(t);
    trace.push([s, mm, on]);
    if (exp.has(s) && exp.get(s) !== on) fails.push(`at ${s}s (${clockLabel(sc.start, s)}) expected ${exp.get(s) ? 'ON' : 'off'}, was ${on ? 'ON' : 'off'}`);
  }
  return { name: sc.name, ok: fails.length === 0 && exp.size > 0, fails: exp.size ? fails : ['scenario has no expectations'], trace };
}
export function clockLabel(start, s) { const m = (mins(start || '12:00') + Math.floor(s / 60)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

// what the lights should be while the recipe is on (blink = 1 s on, 1 s off)
export function lightsFor(action) {
  const l = action && action.lights;
  if (!l) return null;
  if (l.off) return { board: l.board, body: { off: true } };
  return { board: l.board, body: { segments: [{ on: true, color: l.color, level: l.level ?? 0.8, pattern: l.blink ? [1, 0] : null }], size: 150, step: 0.5, breathe: 0.2, hold: 5 } };
}
