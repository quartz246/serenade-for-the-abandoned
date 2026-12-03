import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks, parseSummary } from '../tools/kiro-index.mjs';

const TASKS = `# Concert engine — tasks

Status note.

- [x] 1. \`tools/concert_engine.py\`: ears, beat, loop. _R1–R5, R9_ (by hand)
- [x] 9. **On time (R7).** In \`tools/concert_engine.py\`: keep an estimate
  of render time per block. _R7, R9_
- [ ] 10. **Run-down (R6).** (built by Kiro) While the speed changes,
re-plan blocks.
- [ ] 11. Plain sentence without bold. More text.
`;

test('parseTasks reads done, number, title and who built it', () => {
  const t = parseTasks(TASKS);
  assert.equal(t.length, 4);
  assert.deepEqual(t.map((x) => x.n), [1, 9, 10, 11]);
  assert.deepEqual(t.map((x) => x.done), [true, true, false, false]);
  assert.deepEqual(t.map((x) => x.by), ['hand', null, 'kiro', null]);
  assert.equal(t[1].title, 'On time (R7).');
  assert.equal(t[3].title, 'Plain sentence without bold.');
});

test('parseTasks ignores text that is not a task line', () => {
  assert.deepEqual(parseTasks('# x\n\n- plain bullet\n- [ ] no number\n'), []);
});

const SUMMARY = `# Kiro run: concert-rundown

- Start (UTC): 2026-12-03T20:17:22Z
- End (UTC): 2026-12-03T20:27:34Z
- Seconds: 612
- Kiro exit code: 0

## Files changed during the run

- \`tools/concert_engine.py\`
- \`web/ears/index.html\`

Found by comparing git status.

## npm test

- Exit code: 0
- Pass: 100
- Fail: 2

\`\`\`
# pass 100
- Pass: 999
\`\`\`

## Spec tasks ticked during the run

- .kiro/specs/kiro-workflow/tasks.md: 1-9
- .kiro/specs/concert-engine/tasks.md: - [x] 10. **A.**- [x] 11. B.
`;

test('parseSummary reads the run fields', () => {
  const s = parseSummary(SUMMARY);
  assert.equal(s.start, '2026-12-03T20:17:22Z');
  assert.equal(s.seconds, 612);
  assert.equal(s.exit, 0);
  assert.deepEqual(s.files, ['tools/concert_engine.py', 'web/ears/index.html']);
  assert.deepEqual(s.tests, { pass: 100, fail: 2, exit: 0 });
  assert.deepEqual(s.ticked, ['kiro-workflow: 1-9', 'concert-engine: 10, 11']);
});

test('parseSummary on an empty or partial summary gives nulls', () => {
  const s = parseSummary('');
  assert.equal(s.seconds, null);
  assert.equal(s.exit, null);
  assert.deepEqual(s.files, []);
  assert.deepEqual(s.tests, { pass: null, fail: null, exit: null });
});
