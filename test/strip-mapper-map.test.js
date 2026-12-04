import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const { makeDefault, mergeMap, resolveMap, clampLamps } = createRequire(import.meta.url)('../tools/strip-map.cjs');

const DEF = makeDefault('0.0.0.0');
const saved16 = () => ({
  leds: 150, board1: 'x',
  rack: { top: ['G1'], middle: ['G3', 'G2'], bottom: ['G6', 'G5', 'G4'] },
  order: ['G1', 'G2', 'G3', 'G6', 'G5', 'G4'],
  lamps: { G1: { start: 3, count: 8 }, G2: { start: 45, count: 10 }, G3: { start: 70, count: 10 }, G6: { start: 95, count: 10 }, G5: { start: 115, count: 10 }, G4: { start: 135, count: 10 } },
  savedAt: 'then',
});

test('DEFAULT has G7 on the top shelf, after G1, at LEDs 25-34', () => {
  assert.deepStrictEqual(DEF.rack.top, ['G1', 'G7']);
  assert.deepStrictEqual(DEF.order, ['G1', 'G7', 'G2', 'G3', 'G6', 'G5', 'G4']);
  assert.deepStrictEqual(DEF.lamps.G7, { start: 25, count: 10 });
});

test('merge gives G7 when the saved map has only G1-G6', () => {
  const m = resolveMap(saved16(), DEF);
  assert.deepStrictEqual(m.rack.top, ['G1', 'G7']);
  assert.deepStrictEqual(m.order, ['G1', 'G7', 'G2', 'G3', 'G6', 'G5', 'G4']);
  assert.deepStrictEqual(m.lamps.G7, { start: 25, count: 10 });
});

test('merge never changes the existing lamps or the input', () => {
  const s = saved16(), before = JSON.stringify(s);
  const m = mergeMap(s, DEF);
  for (const g of Object.keys(s.lamps)) assert.deepStrictEqual(m.lamps[g], s.lamps[g]);
  assert.deepStrictEqual(m.rack.middle, s.rack.middle);
  assert.deepStrictEqual(m.rack.bottom, s.rack.bottom);
  assert.strictEqual(m.savedAt, 'then');
  assert.strictEqual(JSON.stringify(s), before);
});

test('overlap with a saved lamp picks the first free 10-LED run', () => {
  const s = saved16();
  s.lamps.G1 = { start: 20, count: 10 };   // 20-29 overlaps 25-34
  const m = mergeMap(s, DEF);
  assert.deepStrictEqual(m.lamps.G1, { start: 20, count: 10 });
  assert.deepStrictEqual(m.lamps.G7, { start: 1, count: 10 });   // 1-10 is the first free run
  s.lamps.G2 = { start: 1, count: 12 };    // now 1-12 is taken too
  assert.deepStrictEqual(mergeMap(s, DEF).lamps.G7, { start: 30, count: 10 });   // 13-19 is only 7 wide
});

test('a saved map that already has G7 is unchanged', () => {
  const s = saved16();
  s.order = ['G1', 'G2', 'G7', 'G3', 'G6', 'G5', 'G4'];
  s.rack.top = ['G7', 'G1'];
  s.lamps.G7 = { start: 40, count: 4 };
  const m = resolveMap(JSON.parse(JSON.stringify(s)), DEF);
  assert.deepStrictEqual(m, s);
});

test('no saved map gives DEFAULT with G7; save keeps G7 lamps', () => {
  const m = resolveMap(null, DEF);
  assert.ok(m.order.includes('G7'));
  const cur = resolveMap(saved16(), DEF);
  const lamps = clampLamps(cur, { G7: { start: 26, count: 10 } });
  assert.deepStrictEqual(lamps.G7, { start: 26, count: 10 });
});
