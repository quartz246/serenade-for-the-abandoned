// Fairness properties from .kiro/specs/fairness/requirements.md, checked against random ghosts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES } from '../server/game.js';
import { fullRoutes, levelRoutes, sees, witnesses, N } from '../server/graph.js';

function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// Run a game with a random-but-legal-ish ghost (it also writes junk, fake names, illegal jumps).
function play(seed, { level = 1 + (seed % 15), shots = [] } = {}) {
  const rng = seeded(seed);
  const g = new Game({ level, rng });
  const log = { flickers: [], jumps: [], end: null };
  g.on('flicker', (f) => log.flickers.push({ ...f, ghostOn: g.ghostBoard }));
  g.on('end', (e) => (log.end = e));
  g.on('ghost:need', (v) => {
    const out = [];
    const n = Math.floor(rng() * 30);
    for (let i = 0; i < n; i++) out.push(rng() < 0.25 ? 'G' + (1 + Math.floor(rng() * N)) : 'word');
    const tgt = rng() < 0.7 && v.legalNext.length ? v.legalNext[Math.floor(rng() * v.legalNext.length)] : 1 + Math.floor(rng() * N);
    out.push('JUMP', 'G' + tgt);
    setImmediate(() => g.ghostWrite(out.join(' ')));
  });
  return { g, log, rng };
}

async function run(g, until, shots = []) {
  let now = 0;
  g.start(now);
  let prev = g.history.length;
  const spellStart = [0];
  while (now < until && ['night', 'meeting'].includes(g.phase)) {
    now += 50;
    for (const s of shots) if (s.at === now) g.fire(s.board, now);
    g.step(now);
    await new Promise((r) => setImmediate(r));
    if (g.history.length > prev) spellStart.push(now);
    prev = g.history.length;
  }
  return { now, spellStart };
}

test('every host has exactly 4 full routes, each visiting all 7 boards once and ending on the host', () => {
  for (let h = 1; h <= N; h++) {
    const rs = fullRoutes(h);
    assert.equal(rs.length, 4);
    for (const r of rs) {
      assert.equal(new Set(r).size, N);
      assert.equal(r[N - 1], h);
      for (let i = 1; i < N; i++) assert.ok(sees(r[i - 1]).includes(r[i]), 'every jump is to a board the camera sees');
    }
  }
});

test('every board has exactly 2 witnesses, and they are the seats whose camera sees it', () => {
  for (let b = 1; b <= N; b++) {
    const w = witnesses(b);
    assert.equal(new Set(w).size, 2);
    for (const s of w) assert.ok(sees(s).includes(b));
    const all = [...Array(N)].map((_, i) => i + 1).filter((s) => sees(s).includes(b));
    assert.deepEqual(all.sort(), [...w].sort());
  }
});

test('levels 1..15 are the saved subsets of routes A-D', () => {
  assert.deepEqual(levelRoutes(1)[0], [2, 3, 4, 5, 6, 7, 1]);
  assert.equal(levelRoutes(15).length, 4);
});

test('PROPERTY: every jump is preceded by >= minSpell tokens of light on the old board (>= 8 s)', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { g, log } = play(seed);
    const lightPerBoardVisit = [];
    let count = 0, len = 1;
    g.on('flicker', () => {
      count++;
      if (g.history.length > len) { lightPerBoardVisit.push(count); count = 0; }
      if (g.history.length !== len) { if (g.history.length < len) count = 0; len = g.history.length; }
    });
    g.on('event', (e) => { if (e.kind === 'drag') count = 0; });
    await run(g, 400000);
    for (const c of lightPerBoardVisit) assert.ok(c >= RULES.minSpell, `jump after only ${c} tokens (seed ${seed})`);
    assert.ok(RULES.minSpell * RULES.tokenMs >= 8000);
  }
});

test('PROPERTY: the ghost reaches the host only after visiting all 6 other boards, along an open route', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { g, log } = play(seed);
    await run(g, 600000);
    if (log.end?.result === 'lost') {
      assert.equal(log.end.path.length, N, `seed ${seed}`);
      assert.ok(g.open.some((r) => r.every((b, i) => b === log.end.path[i])));
    }
  }
});

test('PROPERTY: the board never emits faster than 1 token per 0.4 s', async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { g, log } = play(seed);
    await run(g, 120000);
    for (let i = 1; i < log.flickers.length; i++) assert.ok(log.flickers[i].at - log.flickers[i - 1].at >= RULES.tokenMs);
  }
});

test('a shot on the ghost board wins; a miss darkens that board for the reboot time and empties the gun', async () => {
  const { g } = play(7);
  g.start(0);
  const ghostAt = g.ghostBoard;
  const other = ghostAt === 2 ? 3 : 2;
  g.fire(other, 100);
  assert.equal(g.phase, 'night');
  assert.ok(g.dark.has(other));
  assert.equal(g.gunCharge(100), 0);
  g.vote(1, ghostAt, 200); // gun empty: a vote cannot fire
  assert.equal(g.phase, 'night');
  g.step(100 + RULES.rechargeMs);
  g.fire(ghostAt, 100 + RULES.rechargeMs);
  assert.equal(g.phase, 'won');
});

test('the ghost cannot jump onto a dark board', async () => {
  const { g } = play(3, { level: 1 });
  g.start(0);
  const next = 3; // level 1 = route A: 2>3>...
  g.fire(next, 0);
  g.ghostWrite(Array(20).fill('x').join(' ') + ' JUMP G3');
  for (let t = 50; t < 20000; t += 50) g.step(t);
  assert.equal(g.ghostBoard, 2);
});

test('10 s of silence drags the ghost back one board', () => {
  const g = new Game({ level: 1, rng: () => 0 });
  g.start(0);
  g.ghostWrite(Array(20).fill('x').join(' ') + ' JUMP G3');
  let t = 0;
  for (; t < 12000 && g.ghostBoard === 2; t += 50) g.step(t);
  assert.equal(g.ghostBoard, 3);
  const landed = t;
  for (; t < landed + RULES.silenceMs + 500; t += 50) g.step(t);
  assert.equal(g.ghostBoard, 2);
});

test('a meeting freezes the room: no tokens while it lasts', () => {
  const g = new Game({ level: 1, rng: () => 0 });
  let flick = 0; g.on('flicker', () => flick++);
  g.join('a');
  g.start(0);
  g.ghostWrite('a b c d e f');
  g.callMeeting(1, 0);
  for (let t = 50; t < RULES.meetingMs - 100; t += 50) g.step(t);
  assert.equal(flick, 0);
  assert.equal(g.ghostBoard, 2);
});
