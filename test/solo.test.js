// Single-player rules on the FUNNEL (no loop). The green light is you.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Solo, SOLO_RULES as R } from '../server/solo.js';
import { sees, SEATS, LOCKED, LEVELS, level, safeSeats, campOutcome, routesOf } from '../server/funnel.js';

const words = (n) => Array(n).fill('hush').join(' ');
function run(g, from, to) { for (let t = from; t <= to; t += 50) g.step(t); return to; }

test('the funnel has no loop: G4-G7 can never be reached again from themselves', () => {
  const reach = (from) => { const seen = new Set(), st = [...sees(from)]; while (st.length) { const b = st.pop(); if (seen.has(b)) continue; seen.add(b); st.push(...sees(b)); } return seen; };
  for (const b of [4, 5, 6, 7]) assert.ok(!reach(b).has(b), `G${b}`);
});

test('315 levels, none with a seat that wins by camping, every level different, easy to hard', () => {
  assert.equal(LEVELS.length, 315);
  assert.equal(new Set(LEVELS.map((l) => l.mask)).size, 315);
  for (const L of LEVELS) assert.deepEqual(safeSeats(L.routes), []);
  for (let i = 1; i < LEVELS.length; i++) assert.ok(LEVELS[i].routes.length >= LEVELS[i - 1].routes.length);
});

test('without the locks the back row would win every level (why G6, G7 are locked)', () => {
  for (const L of LEVELS) assert.ok([6, 7].some((w) => L.routes.every((r) => campOutcome(w, r) === 'win')));
});

test('every level: the ghost starts in the back row on an open route; you start on an allowed seat, not seeing it', () => {
  for (const n of [1, 50, 150, 315]) for (const r of [0, 0.3, 0.6, 0.99]) {
    const g = new Solo({ level: n, rng: () => r }); g.start(0);
    assert.ok([6, 7].includes(g.ghost) && g.open.some((rt) => rt[0] === g.ghost));
    assert.ok(SEATS.includes(g.cam));
    assert.ok(!sees(g.cam).includes(g.ghost));
  }
});

test('locked cameras cannot be used', () => {
  const g = new Solo({ level: 1, rng: () => 0 }); g.start(0);
  for (const b of LOCKED) { g.switchTo(b, 0); assert.equal(g.switching, null); }
  g.switchTo(SEATS.find((s) => s !== g.cam), 0); assert.ok(g.switching);
});

test('a jump onto the green board catches you; reaching the host loses; off-route jumps do nothing', () => {
  let g = new Solo({ level: 1, startCam: 4, rng: () => 0 }); g.start(0); // level 1: 6>4>3>1, 6>5>2>1
  assert.equal(g.ghost, 6);
  let end = null; g.on('end', (e) => (end = e));
  g.ghostWrite(words(20) + ' JUMP G4'); run(g, 0, 10000);
  assert.equal(end?.result, 'caught');

  g = new Solo({ level: 1, startCam: 2, rng: () => 0 }); g.start(0); end = null; g.on('end', (e) => (end = e));
  g.ghostWrite(words(20) + ' JUMP G7'); run(g, 0, 10000);
  assert.equal(g.ghost, 6);
  g.ghost = 3; g.history = [6, 4, 3];
  g.ghostWrite(words(20) + ' JUMP G1'); run(g, 10050, 20000);
  assert.equal(end?.result, 'lost');
});

test('you only get light from the 2 boards your camera sees, and nothing while switching', () => {
  const g = new Solo({ level: 1, startCam: 4, rng: () => 0 }); g.start(0); // G4 sees G2, G3
  const fl = []; g.on('flicker', (f) => fl.push(f));
  g.ghost = 3; g.ghostWrite(words(3)); run(g, 0, 1500);
  assert.equal(fl.length, 3);
  g.switchTo(2, 1500); g.ghostWrite(words(2)); run(g, 1550, 2500);
  assert.equal(fl.length, 3);
  run(g, 2550, 4000);
  assert.equal(g.cam, 2);                       // G2 sees G1, G3
  g.ghostWrite(words(2)); run(g, 4050, 5000);
  assert.equal(fl.length, 5);
});

test('shooting its board wins; a miss empties the gun and darkens the board', () => {
  const g = new Solo({ level: 1, rng: () => 0 }); g.start(0);
  let end = null; g.on('end', (e) => (end = e));
  g.shoot(5, 10);
  assert.equal(g.gunCharge(10), 0); assert.ok(g.dark.has(5)); assert.equal(g.phase, 'night');
  g.shoot(g.ghost, 20); assert.equal(g.phase, 'night');
  g.shoot(g.ghost, 10 + R.rechargeMs);
  assert.equal(end?.result, 'won');
});

test('10 s of silence drags it back; WAIT is dark but still silence', () => {
  const g = new Solo({ level: 1, startCam: 2, rng: () => 0 }); g.start(0);
  g.ghostWrite(words(20) + ' JUMP G4');
  const t = run(g, 0, 9000);
  assert.equal(g.ghost, 4);
  const ticks = []; g.on('tick', (x) => ticks.push(x));
  g.ghostWrite(Array(12).fill('WAIT').join(' '));
  run(g, t + 50, t + R.silenceMs + 500);
  assert.equal(ticks.length, 0);
  assert.equal(g.ghost, 6);
});

test('output filter: only plain words reach the board', () => {
  const g = new Solo({ level: 1, rng: () => 0 }); g.start(0);
  g.ghostWrite('hush me@x.com 12345 G9 g3 bind!');
  assert.deepEqual(g.queue, ['hush', 'G3', 'bind']);
});

test('routesOf finds simple paths only', () => {
  assert.deepEqual(routesOf([[6, 4], [4, 2], [2, 1]]), [[6, 4, 2, 1]]);
});
