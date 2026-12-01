// Single-player rules: the green light is you.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Solo, SOLO_RULES as R } from '../server/solo.js';
import { sees, N } from '../server/graph.js';

const words = (n) => Array(n).fill('hush').join(' ');
function run(g, from, to) { for (let t = from; t <= to; t += 50) g.step(t); return to; }

test('you and the ghost can never see each other at the same time (all 49 placements)', () => {
  for (let cam = 1; cam <= N; cam++) for (let gh = 1; gh <= N; gh++) {
    const youSeeIt = sees(cam).includes(gh), itSeesYou = sees(gh).includes(cam);
    assert.ok(!(youSeeIt && itSeesYou), `cam ${cam} ghost ${gh}`);
  }
});

test('it sees your green exactly when it can jump onto you', () => {
  for (let cam = 1; cam <= N; cam++) for (let gh = 1; gh <= N; gh++) {
    const g = new Solo({ startCam: cam, rng: () => 0 }); g.start(0); g.ghost = gh;
    const seesGreen = g.ghostSees().some((s) => s.green);
    assert.equal(seesGreen, sees(gh).includes(cam));
  }
});

test('spawn is out of sight both ways', () => {
  for (let cam = 1; cam <= N; cam++) for (const r of [0, 0.99]) {
    const g = new Solo({ startCam: cam, rng: () => r }); g.start(0);
    assert.ok(!sees(cam).includes(g.ghost) && !sees(g.ghost).includes(cam) && g.ghost !== cam);
  }
});

test('a jump onto the green board catches you', () => {
  const g = new Solo({ startCam: 1, rng: () => 0 }); g.start(0); // ghost spawns on G4
  g.ghost = 6; g.history = [6];                                  // G6 sees G7 and G1 (green)
  let end = null; g.on('end', (e) => (end = e));
  g.ghostWrite(words(20) + ' JUMP G1');
  run(g, 0, 12000);
  assert.equal(end?.result, 'caught');
});

test('you only get light from the 2 boards your camera sees, and nothing while switching', () => {
  const g = new Solo({ startCam: 1, rng: () => 0 }); g.start(0);
  const fl = []; g.on('flicker', (f) => fl.push(f));
  g.ghost = 2; g.ghostWrite(words(3)); run(g, 0, 1500);
  assert.equal(fl.length, 3);                 // G2 is in view of camera 1
  g.switchTo(5, 1500); g.ghostWrite(words(2)); run(g, 1550, 2500);
  assert.equal(fl.length, 3);                 // static while switching
  run(g, 2550, 4000);                         // now on camera 5 (sees 6, 7): G2 out of view
  g.ghostWrite(words(2)); run(g, 4050, 5000);
  assert.equal(fl.length, 3);
});

test('shooting its board wins; a miss empties the gun and darkens the board', () => {
  const g = new Solo({ startCam: 1, rng: () => 0 }); g.start(0);
  let end = null; g.on('end', (e) => (end = e));
  g.shoot(2, 10);
  assert.equal(g.gunCharge(10), 0); assert.ok(g.dark.has(2)); assert.equal(g.phase, 'night');
  g.shoot(g.ghost, 20);                      // gun empty: nothing happens
  assert.equal(g.phase, 'night');
  g.shoot(g.ghost, 10 + R.rechargeMs);
  assert.equal(end?.result, 'won');
});

test('10 s of silence drags it back; WAIT is dark but still silence', () => {
  const g = new Solo({ startCam: 1, rng: () => 0 }); g.start(0);
  const from = g.ghost;
  g.ghostWrite(words(20) + ` JUMP G${sees(from)[0]}`);
  let t = run(g, 0, 9000);
  assert.equal(g.ghost, sees(from)[0]);
  const ticks = []; g.on('tick', (x) => ticks.push(x));
  g.ghostWrite(Array(12).fill('WAIT').join(' '));
  run(g, t + 50, t + R.silenceMs + 500);
  assert.equal(ticks.length, 0);
  assert.equal(g.ghost, from);
});

test('output filter: only plain words reach the board', () => {
  const g = new Solo({ startCam: 1, rng: () => 0 }); g.start(0);
  g.ghostWrite('hush me@x.com 12345 G9 g3 bind!');
  assert.deepEqual(g.queue, ['hush', 'G3', 'bind']);
});
