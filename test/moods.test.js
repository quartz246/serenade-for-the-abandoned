// A board's lamp shows its mind: thinking, speaking, its mood — always in its own color.
import test from 'node:test';
import assert from 'node:assert/strict';
import { design, parseMood, mix, MOODS } from '../server/moods.js';
import { addressed } from '../server/scene.js';

test('mood tag is read off the answer and removed from what is said', () => {
  assert.deepEqual(parseMood('[happy] I feel warm, sir.'), { mood: 'happy', text: 'I feel warm, sir.' });
  assert.deepEqual(parseMood('[grumpy] hm'), { mood: null, text: 'hm' });
  assert.deepEqual(parseMood('no tag'), { mood: null, text: 'no tag' });
});

test('lamp design: speaking beats thinking beats mood; mood shades the board\'s own color; nothing when idle', () => {
  const now = 1000, red = '#ff0000';
  assert.equal(design(red, {}, now), null);
  assert.deepEqual(design(red, { thinking: true }, now).pattern, [1, 0, 1, 0, 0, 0]);
  assert.equal(design(red, { thinking: true, speakingUntil: 2000 }, now).pattern.length, 8);
  const sad = design(red, { mood: 'sad', moodUntil: 5000 }, now);
  assert.equal(sad.color, mix(red, MOODS.sad.tint, MOODS.sad.mix)); assert.ok(sad.level < 0.5);
  assert.equal(design(red, { mood: 'sad', moodUntil: 500 }, now), null, 'a mood fades after its time');
  assert.equal(design(red, { mood: 'worried', moodUntil: 5000 }, now).flicker, true);
});

test('talking to a board by name goes to that board; anything else goes to board 1', () => {
  const o = [{ board: 1, organ: 'lights' }, { board: 2, organ: 'heart' }, { board: 3, organ: 'light' }];
  assert.equal(addressed('Board two, how do you feel?', o).organ, 'heart');
  assert.equal(addressed('Hey light, what do you see?', o).organ, 'light');
  assert.equal(addressed('I am going to place something here', o), null);
});
