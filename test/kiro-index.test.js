import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { parseTasks, parseSummary, redact } from '../tools/kiro-index.mjs';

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

test('parseSummary reads the new format: Kiro files and other files separately', () => {
  const s = parseSummary(`# Kiro run: x

- Seconds: 5

## Files Kiro changed

- \`tools/a.mjs\`

## Other changes during the run (not Kiro's)

- \`web/other.html\`
- \`docs/b.md\`

## npm test

- Pass: 1
`);
  assert.deepEqual(s.files, ['tools/a.mjs']);
  assert.deepEqual(s.other_files, ['web/other.html', 'docs/b.md']);
  assert.equal(s.tests.pass, 1);
});

test('parseSummary old formats give files and an empty other_files', () => {
  assert.deepEqual(parseSummary(SUMMARY).other_files, []);
  const s = parseSummary('## Files Kiro created\n\n- \`kit/x.js\`\n');
  assert.deepEqual(s.files, ['kit/x.js']);
  assert.deepEqual(s.other_files, []);
});

test('parseSummary with neither heading gives empty files and other_files', () => {
  const s = parseSummary('# Kiro run: y\n\n- Seconds: 3\n\n## npm test\n\n- Pass: 2\n');
  assert.deepEqual(s.files, []);
  assert.deepEqual(s.other_files, []);
});

const HOME = os.homedir();
const USER = os.userInfo().username;
const HOST = os.hostname();

test('redact replaces the home folder with ~', () => {
  assert.equal(redact(`cat ${HOME}/kaggle/x.js`), 'cat ~/kaggle/x.js');
});

test('redact replaces assistant scratch paths up to whitespace, quote or backtick', () => {
  assert.equal(redact('see /tmp/claude-1000/abc/scratchpad/a.txt now'), 'see <scratch> now');
  assert.equal(redact('"/tmp/claude-42/x y"'), '"<scratch> y"');
  assert.equal(redact('`/tmp/claude-7/q`'), '`<scratch>`');
});

test('redact replaces the user name as a whole word', () => {
  assert.equal(redact(`owner ${USER} ran it`), 'owner <user> ran it');
  assert.equal(redact(`${USER}x and x${USER}`), `${USER}x and x${USER}`);
});

test('redact replaces the machine name', () => {
  assert.equal(redact(`on ${HOST}: ok`), 'on <pc>: ok');
});

test('redact replaces e-mail addresses', () => {
  assert.equal(redact('mail a.b+c@example.co.uk please'), 'mail <email> please');
});

test('redact handles home and scratch before user name, and leaves clean text alone', () => {
  assert.equal(redact(`${HOME}/${USER}.txt`), '~/<user>.txt');
  const clean = 'Pass: 100, files tools/kiro-index.mjs';
  assert.equal(redact(clean), clean);
});
