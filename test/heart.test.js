import test from 'node:test';
import assert from 'node:assert/strict';
import { Heart, loadRules, KeyCounter, PulseMeter } from '../server/heart.js';

const rules = loadRules();
const run = (h, from, secs, step = 250) => { for (let t = from; t <= from + secs * 1000; t += step) h.tick(t); return from + secs * 1000; };

test('steering file defines 7 organs on boards 1..7; the heart sleeps last, the light just before it', () => {
  assert.equal(rules.organs.length, 7);
  assert.deepEqual(rules.organs.map((o) => o.board).sort(), [1, 2, 3, 4, 5, 6, 7]);
  const order = [...rules.organs].sort((a, b) => b.dieAt - a.dieAt).map((o) => o.organ);
  assert.equal(order.at(-1), 'heart');
  assert.equal(order.at(-2), 'light');
});

test('a full spring runs down in runDownSeconds and organs die in steering order, each exactly once', () => {
  const h = new Heart({ rules, now: 0 });
  run(h, 0, rules.runDownSeconds + 5);
  const deaths = h.drain().filter((e) => e.type === 'sleep').map((e) => e.organ);
  const want = [...rules.organs].sort((a, b) => b.dieAt - a.dieAt).map((o) => o.organ);
  assert.deepEqual(deaths, want);
  assert.equal(h.spring, 0);
  assert.ok(h.dead);
});

test('the box begs once per run-down, and says its final line once at zero', () => {
  const h = new Heart({ rules, now: 0 });
  run(h, 0, rules.runDownSeconds + 5);
  const ev = h.drain();
  assert.equal(ev.filter((e) => e.type === 'low').length, 1);
  assert.equal(ev.filter((e) => e.type === 'zero').length, 1);
});

test('winding revives organs in reverse order, with hysteresis (no flapping at the edge)', () => {
  const h = new Heart({ rules, now: 0, spring: 0 });
  h.drain();
  const revived = [];
  for (let i = 0; i < 20; i++) { h.wind(1); revived.push(...h.drain().filter((e) => e.type === 'wake').map((e) => e.organ)); }
  assert.equal(h.spring, 1);
  assert.deepEqual(revived, [...rules.organs].sort((a, b) => a.dieAt - b.dieAt).map((o) => o.organ));
  // sitting exactly at an organ's death level after a revive must not revive/kill it repeatedly
  const g = new Heart({ rules, now: 0, spring: 0.56 }); g.drain();
  g.measure(0.551, 1); g.measure(0.556, 1); g.measure(0.552, 1);
  assert.equal(g.drain().length, 0);
});

test('the heart (dieAt 0) is alive whenever there is any spring at all', () => {
  const h = new Heart({ rules, now: 0, spring: 0.01 });
  assert.equal(h.organs.find((o) => o.organ === 'heart').alive, true);
  run(h, 0, 5);
  assert.equal(h.organs.find((o) => o.organ === 'heart').alive, false);
});

test('key counter: one half-turn per blade pass, debounced', () => {
  const k = new KeyCounter();
  const seq = [200, 180, 50, 40, 55, 70, 85, 120, 45, 50, 150, 30];
  assert.equal(seq.reduce((n, mm) => n + k.push(mm), 0), 3);
});

test('pulse meter: flag period -> spring level, inverse of the waltz speed', () => {
  const h = new Heart({ rules, now: 0, spring: 0.5 });
  const rps = h.waltz().rps, p = new PulseMeter();
  let t = 0, lvl = null;
  for (let i = 0; i < 6; i++) { lvl = p.push(40, t); p.push(200, t + 100); t += 1000 / rps; }
  assert.ok(Math.abs(lvl - 0.5) < 0.02, `level ${lvl}`);
  assert.equal(p.push(200, t + 20000), 0);   // platform stopped
});

test('hub senses: stale or missing senses.json means no sense; the lamp map accepts {start,count} and [first,last]', async () => {
  const { readSenses, readLamps } = await import('../server/heart-server.js');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const d = mkdtempSync('/tmp/scratch/senses-'), f = d + '/s.json', m = d + '/m.json';
  writeFileSync(f, JSON.stringify({ now: 1000, heart: { winding: true, fresh: true }, light: { candle: null, level: 40, fresh: false } }));
  assert.equal(readSenses(1500, f, d + '/none/').heart.winding, true);
  assert.equal(readSenses(1500, f, d + '/none/').light, null, 'not fresh: ignored');
  assert.equal(readSenses(9000, f, d + '/none/').heart, null, 'older than 3 s: ignored');
  writeFileSync(m, JSON.stringify({ lamps: { G1: [1, 10], G2: { start: 11, count: 12 }, G9: [1, 2] } }));
  assert.deepEqual(readLamps(m), { 1: { start: 1, count: 10 }, 2: { start: 11, count: 12 } });
  assert.equal(readLamps(d + '/missing.json'), null);
});
