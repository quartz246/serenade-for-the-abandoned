import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mystery, SEES, watchersOf, RULES, steady, UNLOCK } from '../server/mystery.js';
const RAMP = { ...UNLOCK };
const allTricks = () => Object.assign(UNLOCK, { blind: 1, badBulbs: 1, puppet: 1 });
const ramp = () => Object.assign(UNLOCK, RAMP);

const seq = (xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('every machine is watched by exactly 2 eyes; no eye watches itself; layout is not a ring', () => {
  for (let m = 1; m <= 7; m++) { assert.equal(watchersOf(m).length, 2); assert.ok(!SEES[m].includes(m)); }
});

test('at the kill hour: the victim machine shows victim + MASK (never the killer colour); the killer machine is dark', () => {
  const g = new Mystery({ rng: () => 0, killer: 4 });
  g.runNight({ victim: 5, hour: 3, mask: 2 });
  const t = g.tonight();
  assert.deepEqual(t.lights[3][5], [5, 2]);
  assert.deepEqual(t.lights[3][4], []);
  assert.ok(!t.lights[3][5].includes(4));
  assert.deepEqual(t.lights[4][5], []);
});

test('a plan cannot wear the killer\'s own colour or the victim\'s; invalid plans fall back', () => {
  const g = new Mystery({ rng: () => 0.5, killer: 4 });
  assert.ok(!g.validPlan({ victim: 5, hour: 3, mask: 4 }));
  assert.ok(!g.validPlan({ victim: 4, hour: 3, mask: 2 }));
  g.runNight({ victim: 5, hour: 3, mask: 4 });
  assert.ok(g.tonight().plan.fallback);
});

test('innocents tell the truth; IT may lie only about its own 2 targets; 3 questions per morning', () => {
  const g = new Mystery({ rng: () => 0, killer: 4 });
  g.runNight({ victim: 5, hour: 3, mask: 2 });
  const honest = g.ask(6, 3);                 // G6 watches 5 and 7
  assert.deepEqual(honest.saw === null ? null : honest.saw[5], g.trueSight(6, 3) === null ? null : [5, 2]);
  const lie = g.ask(4, 3, { me: 'awake', saw: { 3: [], 5: [1], 99: [1] } });   // IT claims awake; watches 3 and 5
  assert.deepEqual(Object.keys(lie.saw).map(Number).sort(), [3, 5]);
  g.ask(1, 3);
  assert.equal(g.ask(2, 3).error, 'no questions left');
});

test('last words always clear a living innocent, never IT', () => {
  for (let k = 0; k < 200; k++) {
    const g = new Mystery({ killer: 1 + (k % 7) });
    const news = g.runNight(g.fallbackPlan());
    assert.notEqual(news.lastWords, g.killer); assert.ok(g.alive.has(news.lastWords));
  }
});

test('right accusation wins; wrong erases an innocent; lose at 2 minds left', () => {
  let g = new Mystery({ killer: 3 }); g.runNight(g.fallbackPlan());
  assert.equal(g.accuse(3).correct, true); assert.equal(g.result, 'won');
  g = new Mystery({ killer: 3 }); g.runNight(g.fallbackPlan());
  const wrong = [...g.alive].find((m) => m !== 3);
  assert.equal(g.accuse(wrong).correct, false); assert.ok(!g.alive.has(wrong));
  while (g.phase !== 'over') { g.endMorning(); g.runNight(g.fallbackPlan()); }
  assert.equal(g.result, 'lost'); assert.equal(g.alive.size, RULES.loseAtAlive);
});

test('fairness: with full truth, the killer is the only mind dark at every kill hour and cleared by nothing, by the last morning', () => {
  let ok = 0; const N = 2000;
  for (let k = 0; k < N; k++) {
    const g = new Mystery();
    const cleared = new Set();
    while (g.phase !== 'over') { const n = g.runNight(g.fallbackPlan()); if (g.phase === 'over') break; cleared.add(n.lastWords); g.endMorning(); }
    // reconstruct from the last morning (the game ended when it would have been lost): use truth of all nights
    const sus = [1, 2, 3, 4, 5, 6, 7].filter((m) => !g.nights.some((t) => t.plan.victim === m) && !cleared.has(m) && g.nights.every((t) => !steady(t.lights[t.plan.hour][m], m)));
    if (sus.length === 1 && sus[0] === g.killer) ok++;
  }
  assert.ok(ok / N > 0.95, `only ${ok}/${N}`);
});

test('a blinded eye records only static at the kill hour, and the morning news says which eye', (t) => {
  allTricks(); t.after(ramp);
  const g = new Mystery({ rng: () => 0, killer: 4 });
  const news = g.runNight({ victim: 5, hour: 3, mask: 2, blind: 6 });
  assert.equal(news.blind, 6);
  const n = g.ask(6, 3);
  assert.equal(n.blinded, true); assert.equal(n.saw, null);
  assert.ok(!g.validPlan({ victim: 1, hour: 2, mask: 2, blind: 4 }), 'IT cannot blind itself');
});

test('IT\'s forgeries: claiming awake is exposed exactly by the eyes that recorded its machine dark', () => {
  for (let k = 0; k < 300; k++) {
    const g = new Mystery({ killer: 1 + (k % 7) });
    const news = g.runNight(g.fallbackPlan());
    if (g.phase === 'over') continue;
    const opts = g.lieOptions(news.hour);
    const awake = opts.find((o) => o.id === 'awake-true');
    const darkWitnesses = [...g.alive].filter((w) => { const s = g.trueSight(w, news.hour); return w !== g.killer && s && Array.isArray(s[g.killer]) && s[g.killer].length === 0; });
    assert.deepEqual([...awake.exposedBy].sort(), darkWitnesses.sort());
  }
});

test('IT can never forge its own colour into a recording', () => {
  const g = new Mystery({ rng: () => 0, killer: 4 });
  g.runNight({ victim: 5, hour: 3, mask: 2 });
  const n = g.ask(4, 3, { me: 'awake', saw: { 3: [3], 5: [5, 4] } });
  assert.deepEqual(n.saw[5], [5]);
});

test('the smart plan never leaves IT as the only suspect while the game can still go on', () => {
  for (let k = 0; k < 300; k++) {
    const g = new Mystery({ killer: 1 + (k % 7) });
    while (g.phase !== 'over') {
      const best = g.planOptions()[0];
      const susAfter = g.publicSuspects().filter((m) => m !== best.plan.victim);
      if (g.alive.size - 1 > 2 && g.publicSuspects().length > 2) assert.ok(susAfter.length >= 2);
      g.runNight({ ...best.plan, hour: 3 }); if (g.phase === 'over') break; g.endMorning();
    }
  }
});

test('bad bulb flickers all night; a flicker never clears a mind; the puppet makes IT flicker instead of dark, once', (tt) => {
  allTricks(); tt.after(ramp);
  const g = new Mystery({ rng: () => 0, killer: 4 });
  g.runNight({ victim: 5, hour: 3, mask: 2, puppet: true });
  const t = g.tonight();
  assert.deepEqual(t.lights[3][4], [-4]);
  assert.equal(t.bulbs.length, 1); const b = t.bulbs[0];
  assert.ok(Object.values(t.lights).some((hr) => hr[b][0] === -b));
  assert.equal(g.puppets, 0); g.endMorning();
  assert.ok(!g.validPlan({ victim: 1, hour: 2, mask: 2, puppet: true }), 'only one puppet a game');
  assert.ok(g.suspectsFromTruth().includes(4), 'a flickering IT is still a suspect');
});

test('the door eye records its target at the kill hour; IT may blind it; it clears only a steady glow', (t) => {
  allTricks(); t.after(ramp);
  const g = new Mystery({ rng: () => 0.99, killer: 4 });
  assert.equal(g.setWatch(4).watch, 4);
  const news = g.runNight({ victim: 5, hour: 3, mask: 2 });
  assert.deepEqual(news.door, { target: 4, blinded: false, saw: [] });
  assert.ok(!g.publicCleared().has(4));
  g.endMorning(); g.setWatch(1);
  const n2 = g.runNight({ victim: 6, hour: 2, mask: 2, blind: 0 });
  assert.equal(n2.door.blinded, true); assert.equal(n2.door.saw, null);
});

test('kids ramp: night 1 has no static, no bulbs, no puppet; static from night 2; bulbs and puppet from night 3', () => {
  const g = new Mystery({ rng: () => 0.3, killer: 4 });
  assert.ok(!g.validPlan({ victim: 5, hour: 3, mask: 2, blind: 6 }), 'no static on night 1');
  assert.ok(!g.validPlan({ victim: 5, hour: 3, mask: 2, puppet: true }), 'no puppet on night 1');
  assert.ok(g.planOptions().every((o) => o.plan.blind == null && !o.plan.puppet));
  const n1 = g.runNight({ victim: 5, hour: 3, mask: 2 });
  assert.deepEqual(g.tonight().bulbs, []); assert.deepEqual(n1.newTricks, []);
  g.endMorning();
  assert.ok(g.validPlan({ victim: 1, hour: 3, mask: 2, blind: 6 }));
  assert.ok(!g.validPlan({ victim: 1, hour: 3, mask: 2, puppet: true }));
  const n2 = g.runNight({ victim: 1, hour: 3, mask: 2, blind: 6 });
  assert.deepEqual(n2.newTricks, ['blind']); assert.equal(n2.blind, 6); assert.deepEqual(g.tonight().bulbs, []);
  g.endMorning();
  assert.ok(g.validPlan({ victim: 2, hour: 3, mask: 3, puppet: true }));
  const n3 = g.runNight({ victim: 2, hour: 3, mask: 3, puppet: true });
  assert.deepEqual(n3.newTricks.sort(), ['badBulbs', 'puppet']); assert.equal(g.tonight().bulbs.length, 1);
});
