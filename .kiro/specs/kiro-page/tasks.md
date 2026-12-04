# Kiro page — tasks

- [x] 1. `tools/kiro-index.mjs` per design (data.json, runs/<dir>.json, --once), read-only on the R4 paths. _R1–R4_
- [x] 2. `web/mystery/kiro/index.html` per design: Now, Specs, Runs, run detail; light/dark; 400 px. _R1–R3, R5_
- [x] 3. `test/kiro-index.test.js`: parseTasks and parseSummary on fixtures; `npm test` passes. _R1, R2_
- [x] 4. **Nothing private, nothing missing.** In `tools/kiro-index.mjs`: a `redact(text)` applied to every string it
  writes (prompts, summaries, outputs, tails, file lists): the home folder (`os.homedir()`) → `~`, assistant scratch paths
  (`/tmp/claude-<n>/…/scratchpad` and anything under `/tmp/claude-<n>/`) → `<scratch>`, the user name
  (`os.userInfo().username`, as a word) → `<user>`, the machine name (`os.hostname()`) → `<pc>`, e-mail addresses →
  `<email>`. Also list plain-file runs `docs/kiro-log/<UTC>-<slug>.log` (output only, no summary). Tests for redact in
  `test/kiro-index.test.js`. _R4, R2_
