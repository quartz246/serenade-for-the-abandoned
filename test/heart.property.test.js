// Property tests for the spring engine: random action sequences, fixed seeds, no dependencies.
// Each property runs RUNS random scripts of winds, dancer measurements and clock ticks against the real steering rules.
// A failure prints the seed and the shortest failing prefix, so it can be replayed exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Heart, loadRules, KeyCounter, PulseMeter } from '../server/heart.js';

const rules = loadRules();
const RUNS = +process.env.PROP_RUNS || 300;
const chain = [...rules.organs].sort((a, b) => a.dieAt - b.dieAt).map((o) => o.organ);   // wake order: heart first

// small seeded PRNG (mulberry32) so every failure is replayable
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (r, n) => Math.floor(r() * n);

// a random script: winds (1..6 half-turns), dancer readings (0..1 or junk), clock ticks (0..20 s)
function script(r, len, { wind = true, measure = true } = {}) {
  const ops = [];
  for (let i = 0; i < len; i++) {
    const k = pick(r, 10);
    if (wind && k < 3) ops.push(['wind', 1 + pick(r, 6)]);
    else if (measure && k < 4) ops.push(['measure', [r(), r(), -1, 2, NaN][pick(r, 5)]]);
    else ops.push(['tick', pick(r, 4) === 0 ? r() * 20000 : r() * 1500]);
  }
  return ops;
}
function play(ops, check, spring = pick(rng(ops.length), 2)) {
  const h = new Heart({ rules, now: 0, spring });
  let t = 0;
  check(h, null);
  for (const [op, v] of ops) {
    if (op === 'wind') h.wind(v); else if (op === 'measure') h.measure(v); else h.tick(t += v);
    check(h, op);
  }
  return h;
}
// run a property over RUNS seeds; on failure, shrink to the shortest failing prefix and report it
function forAll(name, gen, prop) {
  for (let seed = 1; seed <= RUNS; seed++) {
    const ops = gen(rng(seed));
    try { prop(ops); } catch (e) {
      if (!Array.isArray(ops[0])) assert.fail(`${name}: seed ${seed}: ${JSON.stringify(ops)}\n${e.message}`);
      let n = 1; for (; n < ops.length; n++) { try { prop(ops.slice(0, n)); } catch { break; } }
      assert.fail(`${name}: seed ${seed}, failing after ${n} ops: ${JSON.stringify(ops.slice(0, n))}\n${e.message}`);
    }
  }
}

test('property: the spring never leaves [0, 1], whatever is done to it', () => {
  forAll('bounds', (r) => script(r, 80), (ops) => play(ops, (h) => assert.ok(h.spring >= 0 && h.spring <= 1, `spring ${h.spring}`)));
});

test('property: the boards awake always form a prefix of the chain (no board awake while one before it sleeps)', () => {
  forAll('prefix', (r) => script(r, 80), (ops) => play(ops, (h) => {
    const alive = chain.map((n) => h.organs.find((o) => o.organ === n).alive);
    const firstDead = alive.indexOf(false);
    if (firstDead >= 0) assert.ok(alive.slice(firstDead).every((a) => !a), `awake: ${alive.map(Number).join('')}`);
  }));
});

test('property: outside the hysteresis band a board is awake exactly when the spring is above its sleep level', () => {
  forAll('levels', (r) => script(r, 80), (ops) => play(ops, (h) => {
    for (const o of h.organs) {
      const s = h.spring;
      if (o.dieAt === 0) { assert.equal(o.alive, s > 0, `${o.organ} at ${s}`); continue; }
      if (s <= o.dieAt) assert.equal(o.alive, false, `${o.organ} awake at ${s} <= ${o.dieAt}`);
      if (s >= o.dieAt + rules.hysteresis) assert.equal(o.alive, true, `${o.organ} asleep at ${s}`);
    }
  }));
});

test('property: left alone, the spring only runs down and nothing wakes', () => {
  forAll('rundown', (r) => script(r, 60, { wind: false, measure: false }), (ops) => {
    let last = Infinity;
    const h = play(ops, (h2) => { assert.ok(h2.spring <= last + 1e-12); last = h2.spring; }, 1);
    assert.equal(h.drain().filter((e) => e.type === 'wake').length, 0);
  });
});

test('property: each board alternates sleep and wake events (never sleeps twice in a row), matching its state', () => {
  forAll('alternate', (r) => script(r, 120), (ops) => {
    const h = new Heart({ rules, now: 0, spring: 1 });
    const state = Object.fromEntries(h.organs.map((o) => [o.organ, o.alive]));
    let t = 0;
    for (const [op, v] of ops) {
      if (op === 'wind') h.wind(v); else if (op === 'measure') h.measure(v); else h.tick(t += v);
      for (const e of h.drain()) {
        if (e.type === 'sleep') { assert.equal(state[e.organ], true, `${e.organ} slept twice`); state[e.organ] = false; }
        if (e.type === 'wake') { assert.equal(state[e.organ], false, `${e.organ} woke twice`); state[e.organ] = true; }
      }
      for (const o of h.organs) assert.equal(o.alive, state[o.organ], `${o.organ} state drifted from its events`);
    }
  });
});

test('property: one run-down sleeps the boards in exact reverse chain order and begs at most once', () => {
  forAll('order', (r) => { const s = r(); return [['wind', Math.ceil(s / rules.halfTurn)], ...script(r, 40, { wind: false, measure: false })]; }, (ops) => {
    const h = new Heart({ rules, now: 0, spring: 0 });
    let t = 0;
    for (const [op, v] of ops) { if (op === 'wind') h.wind(v); else h.tick(t += v); }
    h.tick(t + rules.runDownSeconds * 1000 + 1000);
    const ev = h.drain().filter((e) => e.type !== 'wind' && e.type !== 'wake');
    const sleeps = ev.filter((e) => e.type === 'sleep').map((e) => e.organ);
    assert.deepEqual(sleeps, chain.slice(0, sleeps.length).reverse());
    assert.ok(ev.filter((e) => e.type === 'low').length <= 1);
    assert.equal(ev.filter((e) => e.type === 'zero').length, 1);
    assert.equal(ev.at(-1).type, 'zero', 'the final line comes last');
  });
});

test('property: the waltz turns faster with more spring (monotone), and stops only at zero', () => {
  const r = rng(7);
  for (let i = 0; i < 2000; i++) {
    const a = r(), b = r(), lo = Math.min(a, b), hi = Math.max(a, b);
    const w = (s) => new Heart({ rules, spring: s }).waltz().rps;
    assert.ok(w(lo) <= w(hi));
    assert.ok(w(hi) > 0);
  }
  assert.equal(new Heart({ rules, spring: 0 }).waltz().rps, 0);
});

test('property: the dancer meter inverts the waltz (measured turn rate -> the spring that made it)', () => {
  const r = rng(11);
  for (let i = 0; i < 500; i++) {
    const s = 0.02 + 0.98 * r();
    const rps = new Heart({ rules, spring: s }).waltz().rps;
    const m = new PulseMeter();
    let t = 0;
    for (let k = 0; k < 4; k++) { m.push(40, t); m.push(120, t + 100); t += 1000 / rps; }
    assert.ok(Math.abs(m.level() - s) < 1e-6, `s ${s} -> ${m.level()}`);
  }
});

test('property: the wind-key counter counts each blade pass once, whatever the noise between passes', () => {
  forAll('key', (r) => {
    const passes = pick(r, 12), readings = [];
    for (let p = 0; p < passes; p++) {
      for (let k = 1 + pick(r, 5); k--;) readings.push(10 + r() * 49);              // blade in front: < near
      for (let k = pick(r, 4); k--;) readings.push(60 + r() * 30);                   // in the dead band: no change
      readings.push(91 + r() * 400);                                                  // blade gone: > far
      for (let k = pick(r, 4); k--;) readings.push([null, 0, -5, 91 + r() * 900, 60 + r() * 30][pick(r, 5)]);   // junk + far + band
    }
    return [passes, readings];
  }, ([passes, readings]) => {
    const kc = new KeyCounter();
    assert.equal(readings.reduce((n, mm) => n + kc.push(mm), 0), passes);
  });
});
