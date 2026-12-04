# Kiro page — design

- `tools/kiro-index.mjs` (Node 22, no dependencies): every 5 s builds the page's data and writes it atomically (write to a
  temp file, then rename) into `web/mystery/kiro/`:
  - `data.json`: `{updated, specs: [{name, title, done, total, tasks: [{n, done, title, by: "kiro"|"hand"|null}]}],
    runs: [{dir, slug, started, seconds, exit, tests: {pass, fail, exit}, files: [...], ticked: [...], running}],
    now: [{dir, slug, started, seconds_so_far, tail: [last 25 output lines]}]}`.
  - `runs/<dir>.json` for each run: `{prompt, summary, output}` (output: the last 400 lines of output.log).
  - Parsing: tasks are lines `- [ ] N. …` / `- [x] N. …` (indented continuation lines belong to the task); "by" is
    "kiro" when the line says built by Kiro, "hand" when it says by hand. summary.md fields come from its lines
    ("Start (UTC)", "Seconds", "Kiro exit code", the "Files changed" list, the npm test block's Exit code / Pass / Fail,
    and the ticked list). A run is running when it has no summary.md and a `kiro-cli` process is alive started after the
    folder's time, or the folder is younger than 2 hours with an output.log still growing.
  - Only the paths in R4 are read; folder names are checked against `^[0-9]{8}T[0-9]{6}Z-[a-z0-9-]+$`.
  - Exported pure functions (parseTasks, parseSummary) for the test; `node tools/kiro-index.mjs` runs the loop,
    `node tools/kiro-index.mjs --once` writes once and exits.
- `web/mystery/kiro/index.html`: served by the hub as a static page at `/kiro/` (like `/play/`); fetches `data.json` every
  4 s. Sections: Now (live tails), Specs (progress bar per spec, tasks with a tick or an empty box and a small "Kiro" /
  "by hand" tag), Runs (table; a click opens the run's prompt, summary and output from `runs/<dir>.json`). Light and dark,
  works at 400 px.
- `test/kiro-index.test.js` (node:test, part of `npm test`): parseTasks and parseSummary on small fixtures copied from the
  real files' format.
- Ops (another AI coding assistant, not Kiro): a user service runs `node tools/kiro-index.mjs`.
