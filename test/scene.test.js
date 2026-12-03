// The scene: the ears learn a real tune's key and tempo from the notes they heard; memory knows a tune it heard before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { learnTune, sameTune } from '../server/scene.js';

const D_MAJOR = [62, 64, 66, 67, 69, 71, 73, 74];
const melody = [0, 2, 4, 2, 0, 4, 7, 4, 5, 3, 1, 3, 4, 2, 0, 0];   // indexes into D major
const play = (beatMs, t0 = 0) => melody.flatMap((k, i) => [{ at: t0 + i * beatMs / 2 * 2, midi: D_MAJOR[k], amp: 10 }, { at: t0 + i * beatMs + beatMs / 2, midi: D_MAJOR[(k + 2) % 8], amp: 4 }]);

test('learnTune: key and tempo of a music-box melody', () => {
  const t = learnTune(play(600));
  assert.equal(t.keyName, 'D major');
  assert.ok(Math.abs(t.bpm - 100) <= 4, `bpm ${t.bpm}`);
  assert.equal(t.degrees.length > 10, true);
  assert.equal(learnTune([{ at: 0, midi: 60, amp: 1 }]), null, 'too few notes: no tune');
});

test('sameTune: the same melody later is recognised, a different one is not', () => {
  const a = learnTune(play(600)), b = learnTune(play(600, 90000));
  const c = learnTune([60, 63, 65, 67, 70, 72, 70, 67, 65, 63, 60, 58, 60, 63, 67, 72].map((m, i) => ({ at: i * 400, midi: m, amp: 8 })));
  assert.ok(sameTune(a, b) >= 0.9);
  assert.ok(sameTune(a, c) < 0.6);
});
