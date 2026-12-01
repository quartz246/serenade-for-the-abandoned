// qfn order A: board logs, the prediction loop, seats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, Board, verifyChain, RULES } from '../server/predict.js';
import { SeatAgents, TestGhost } from '../server/predict-agents.js';

const words = (n) => Array(n).fill('hush').join(' ');
const run = (r, a, b) => { for (let t = a; t <= b; t += 50) r.step(t); return b; };

test('a board log is a hash chain; tampering with any line breaks it', () => {
  const b = new Board(4);
  for (let i = 0; i < 5; i++) b.flash(i * 400);
  assert.ok(verifyChain(b.lines));
  const bad = b.lines.map((l) => ({ ...l })); bad[2].counter = 99;
  assert.ok(!verifyChain(bad));
});

test('every line is published the moment it is written: server ledger + the boards that watch it', () => {
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  r.ghostWrite(words(3)); run(r, 0, 1500);
  const g = r.ghost;
  assert.equal(r.boards[g].counter, 3);
  assert.equal(r.ledger.filter((e) => e.board === g).length, 3);
  for (const w of r.witnesses(g)) assert.equal(r.neighbourCopies[w][g], r.boards[g].prev);
  for (const b of Object.values(r.boards)) if (b.id !== g) assert.equal(b.seen, 3);   // every light sensor counted 3 flashes
});

test('token meter: never more than one token per 0.4 s; a jump needs 20 tokens', () => {
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  const ticks = []; r.on('tick', (t) => ticks.push(t.at));
  const from = r.ghost, to = r.allowedFrom(from)[0];
  r.ghostWrite(words(5) + ' JUMP G' + to); run(r, 0, 4000);
  assert.equal(r.ghost, from);                     // 7 tokens: too short
  r.ghostWrite(words(13) + ' JUMP G' + to); run(r, 4050, 12000);
  assert.equal(r.ghost, to);
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] - ticks[i - 1] >= RULES.tokenMs);
});

test('a call resolves the instant the ghost enters a board: hit, miss, or expired after 10 s', () => {
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  const res = []; r.on('result', (x) => res.push(x));
  const from = r.ghost, [a, b] = [r.allowedFrom(from)[0], 99];
  const seats = r.seats.map((s) => s.seat);
  r.call(seats[0], a, 0); r.call(seats[1], b, 0);
  r.ghostWrite(words(20) + ' JUMP G' + a); run(r, 0, 9000);
  assert.equal(res.find((x) => x.seat === seats[0]).result, 'hit');
  assert.equal(res.find((x) => x.seat === seats[1]).result, 'miss');
  r.call(seats[2], a, 9000); run(r, 9050, 19100);
  assert.equal(res.find((x) => x.seat === seats[2]).result, 'expired');
  assert.equal(r.stats.agent.calls, 3); assert.equal(r.stats.agent.hits, 1);
});

test('a human taking a seat replaces an agent; leaving gives it back', () => {
  const r = new Room();
  const n = r.seats.length;
  const s = r.join('abe');
  assert.equal(r.seats.filter((x) => x.kind === 'agent').length, n - 1);
  r.leave(s);
  assert.equal(r.seats.filter((x) => x.kind === 'agent').length, n);
});

test('reaching the host ends the round; all board chains verify', () => {
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  let end = null; r.on('roundEnd', (e) => (end = e));
  let t = 0;
  while (r.phase === 'night' && t < 120000) { r.ghostWrite(words(20) + ' JUMP G' + r.allowedFrom(r.ghost)[0]); t = run(r, t + 50, t + 9000); }
  assert.ok(end);
  assert.equal(end.path.at(-1), r.map.host);
  assert.ok(Object.values(end.chains).every(Boolean));
});

test('scripted seat agents make calls and get scored', () => {
  const r = new Room({ rng: () => 0.3 }); new SeatAgents(r, () => 0.3); new TestGhost(r, () => 0.3);
  r.startRound(0); run(r, 0, 90000);
  assert.ok(r.stats.agent.calls > 0);
});

test('light: every board counts every flash; the board line carries colour (if its camera sees it) and loudness rank', () => {
  const r = new Room({ rng: () => 0.5 }); r.startRound(0);
  r.ghostWrite('hush G5'); run(r, 0, 1000);
  const g = r.ghost;
  for (const b of Object.values(r.boards)) if (b.id !== g) assert.equal(b.seen, 2);
  const last = r.boards[r.witnesses(g)[0]].lines.at(-1);
  assert.equal(last.colour, '#2ec4ff'); assert.ok(last.loud >= 1);
  assert.ok(Object.values(r.boards).every((b) => verifyChain(b.lines)));
});

test('sound: the ghost is loudest at its own board, ranks are a permutation', () => {
  const r = new Room({ rng: () => 0.5 });
  for (const src of [1, 2, 3, 4, 5, 6, 7]) {
    const L = r.loudness(src);
    assert.equal(L[src].rank, 1);
    assert.deepEqual(Object.values(L).map((x) => x.rank).sort(), [1, 2, 3, 4, 5, 6, 7]);
  }
});

test('locate: resolved instantly, one per 5 s per seat', () => {
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  const s = r.seats[0].seat;
  assert.equal(r.locate(s, r.ghost, 0).result, 'hit');
  assert.equal(r.locate(s, r.ghost, 1000), null);
  assert.equal(r.locate(s, 99, 5000).result, 'miss');
  assert.deepEqual(r.stats.locate, { hits: 1, calls: 2 });
});

test('CANARY: hidden room state never reaches the ghost prompt', async () => {
  const { buildPrompt, GHOST_SYSTEM } = await import('../server/predict-agents.js');
  const r = new Room({ rng: () => 0 }); r.startRound(0);
  r.calls.set(r.seats[0].seat, { board: '__ZQX__', at: 0, legal: 2, kind: 'agent' });   // crowd's pending call
  for (const b of Object.values(r.boards)) if (b.id !== r.ghost) { b.seen = -98765; b.counter = -98765; b.loudRank = '__LOUDCANARY__'; }
  r.stats.human.hits = -424242;
  const v = r.ghostView(0, 'canary run');
  const text = GHOST_SYSTEM + '\n' + buildPrompt(['on G' + v.board], v);
  for (const c of ['__ZQX__', '-98765', '__LOUDCANARY__', '-424242']) assert.ok(!text.includes(c), `leaked ${c}`);
  // and the view object itself carries none of it
  const raw = JSON.stringify(v);
  for (const c of ['__ZQX__', '-98765', '__LOUDCANARY__', '-424242']) assert.ok(!raw.includes(c), `view leaked ${c}`);
});
