// Pure lamp-map logic for tools/strip-mapper.cjs (no files, no network), so tests can use it.
'use strict';

const makeDefault = board1 => ({
  leds: 150, board1,
  rack: { top: ['G1', 'G7'], middle: ['G3', 'G2'], bottom: ['G6', 'G5', 'G4'] },   // left -> right as you face the rack
  order: ['G1', 'G7', 'G2', 'G3', 'G6', 'G5', 'G4'],                                // the strip's path
  lamps: { G1: { start: 1, count: 10 }, G7: { start: 25, count: 10 }, G2: { start: 45, count: 10 }, G3: { start: 70, count: 10 }, G6: { start: 95, count: 10 }, G5: { start: 115, count: 10 }, G4: { start: 135, count: 10 } },
  measured: { G1: 'Dec 2: owner saw LEDs 1-10 in G1 lamp' },
});

// First start in 1..leds-count+1 where `count` LEDs are all free of the given lamps; 0 if none.
function freeRun(lamps, count, leds) {
  const used = new Array(leds + 2).fill(false);
  for (const l of Object.values(lamps)) for (let k = 0; k < l.count; k++) used[l.start + k] = true;
  for (let s = 1; s + count - 1 <= leds; s++) {
    let ok = true;
    for (let k = 0; k < count && ok; k++) if (used[s + k]) ok = false;
    if (ok) return s;
  }
  return 0;
}
const overlaps = (lamps, start, count) => Object.values(lamps).some(l => start < l.start + l.count && l.start < start + count);

// Insert g into list right after its predecessor in defList (if the saved list has it), else at the end.
function insertLike(list, g, defList) {
  const out = list.slice(), i = defList.indexOf(g), prev = i > 0 ? defList[i - 1] : null;
  const at = prev ? out.indexOf(prev) : -1;
  out.splice(at >= 0 ? at + 1 : out.length, 0, g);
  return out;
}

// Add groups that DEFAULT has and the saved map lacks. Never moves or resizes a saved lamp. Returns a new object.
function mergeMap(saved, def) {
  const out = { ...saved, rack: { ...saved.rack }, order: (saved.order || []).slice(), lamps: { ...(saved.lamps || {}) } };
  const leds = out.leds || def.leds;
  for (const g of def.order) {
    if (out.order.includes(g) && out.lamps[g]) continue;
    const d = def.lamps[g]; if (!d) continue;
    let lamp = out.lamps[g];
    if (!lamp) {
      const start = overlaps(out.lamps, d.start, d.count) || d.start + d.count - 1 > leds ? freeRun(out.lamps, d.count, leds) : d.start;
      if (!start) continue;   // no room: leave the group out rather than overlap
      lamp = { start, count: d.count };
    }
    out.lamps[g] = lamp;
    if (!out.order.includes(g)) out.order = insertLike(out.order, g, def.order);
    for (const row of Object.keys(def.rack)) {
      if (!def.rack[row].includes(g) || Object.values(out.rack).some(r => (r || []).includes(g))) continue;
      out.rack[row] = insertLike(out.rack[row] || [], g, def.rack[row]);
    }
  }
  return out;
}

// Saved map (parsed JSON or null) -> the map to serve.
function resolveMap(saved, def) {
  if (saved && saved.order) return mergeMap(saved, def);
  return { ...def, measured: (saved && saved.measured) || def.measured };
}

// Clamp posted lamps for the groups in cur.order; returns only the ones posted.
function clampLamps(cur, posted) {
  const lamps = {};
  for (const g of cur.order) {
    const l = (posted || {})[g]; if (!l) continue;
    lamps[g] = { start: Math.max(1, Math.min(cur.leds, l.start | 0)), count: Math.max(0, Math.min(cur.leds, l.count | 0)) };
  }
  return lamps;
}

module.exports = { makeDefault, mergeMap, resolveMap, clampLamps, freeRun };
