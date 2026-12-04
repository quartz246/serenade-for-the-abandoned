# Give any board a job — tasks

- [x] 1. This spec: requirements, design, tasks. _R1–R7_
- [x] 2. Helpers for each board under `/b/<N>/` (`tools/workshop.mjs`, `test/workshop.test.js`) per design: `ORGANS`
  and `OWN` from `kit/host/organs.cjs`; `/b/<N>/<helper>` (N not 1..7 → 400; bare = board 7); frame, frames and look
  serve board 7's camera to every board (look's question names the board); say speaks as `ORGANS[N].organ`; lamp uses
  `G<N>` (`LAMP_RANGE` the fallback for board 7 only; no range → 409 naming the board); BIND answers 403 for every
  helper path in both forms. Tests, after the existing ones: `/b/2/say` speaks as heart and bare `/say` still as
  memory; `/b/1/lamp` sends a segment starting at LED 1, `/b/3/lamp` → 409 (no G3 in the test map); `/b/2/frame` is a
  JPEG; `/b/9/say` → 400; on BIND `/b/2/say` and `/b/2/frame` → 403. _R5, R7_
- [x] 3. Lamps of several boards at once (`tools/workshop.mjs`, `test/workshop.test.js`) per design. Tests: `/b/1/lamp`
  for 1 s, then `/b/7/lamp` for 3 s → the newest strip POST has segments starting at 1 and 20; about 1.5 s later a POST
  has only the one at 20; the strip lock stays fresh while either shows; earlier tests' lamps expire first, and the
  existing one-lamp test still sees exactly one segment. _R4_
- [x] 4. The board's own organ at `/b/<N>/organ` (`tools/workshop.mjs`, `test/workshop.test.js`) per design. Tests with
  a fake organsd (`ORGANS_URL`): `/b/2/organ` reaches it as `GET /feel?board=2` and its answer passes through; a second
  GET within 250 ms does not reach it; `POST /b/4/organ {"text":"hi"}` reaches it as `POST /sing?board=4`; bare
  `/organ` is board 7 (`/recall?board=7`); fake organsd down → 502; on BIND `/organ` and `/b/2/organ` → 403. _R5_
- [x] 5. A body for each board (`tools/workshop.mjs`, `.kiro/agents/job-planner.json`, `.kiro/agents/job-builder.json`,
  `test/workshop.test.js`) per design: `bodyFor(N)`, `helpersFor(N)`; `/job/draft` takes a board; the prompts name the
  board; the builder's env and the unit's env; agent prompts without board 7 wording, plus the two new builder rules;
  both agents pass `kiro-cli agent validate --path`. Tests: the fake kiro-cli also records `$WORKSHOP` and `$BOARD`; a
  board 2 draft prompt names board 2, heart and `/organ`; a board 2 build lands in `data/2/…`, its `body.md` and
  `helpers.md` say heart and `/b/2/`, the unit has `WORKSHOP=…/b/2` and `BOARD=2`, the builder's `WORKSHOP` ends in
  `/b/2`, the plan is spoken as heart; a board 7 build describes the camera as its own; a draft for board 9 → 400.
  _R2, R3_
- [x] 6. The board row's data and live build output (`tools/workshop.mjs`, `test/workshop.test.js`) per design:
  `GET /boards`; `build` in `/job/status`; `run()` with `onData`; `build.log` written live; `/job/log?kind=`; a job left
  "building" by a restart becomes "failed". Tests: the fake hub answers `GET /heart/api/state` with board 2 real and
  board 3 sim → `/boards` says real, sim, and "not answering" for the others; the hub down → "not known"; a slow fake
  build (the word SLOWBUILD: prints a line, sleeps 1.5 s) → mid-build `/job/status` shows `build.id` in state building,
  and `kind=build` already holds the printed line; `kind=nope` → 400. _R1, R6_
- [x] 7. Tune-lab passes the board through (`tools/tune-lab.mjs`, `test/workshop.test.js`) per design. The passthrough
  test checked the old "always board 7" rule (board7-helper task 4), which R1 and R3 replace: it now asserts that
  board 3 passes as 3, a missing board becomes 7, board 9 → 400 with no workshop call, `/api/job/boards` and
  `kind=build` pass through, and the helpers are still never reached. _R1, R3, R7_
- [x] 8. The wizard page `web/ears/wizard.html` (from `web/ears/board7.html`, which is then removed), served by
  `tools/tune-lab.mjs` at `/ears/wizard`, `/ears/wizard.html`, `/ears/board7` and `/ears/board7.html`, per design. Tests
  in `test/workshop.test.js`: all four paths serve the page; the page has the board row, calls `api/job/boards`, asks
  for `kind=build`, and sends the board in draft, build and stop. _R1, R3, R6, R7_
- [ ] 9. (the people, on hardware) Restart workshop.service, then tune-lab; through the new page, board 7's camera job
  still works and one other board runs a real job on film. _R1–R7_
- [x] 10. The builder finds its agent and may run its test (`tools/workshop.mjs`, `test/workshop.test.js`) per "Running
  the builder" in design.md. Tests: the fake kiro-cli fails like the real one (no `.kiro/agents/<agent>.json` in its
  folder → `agent "<agent>" not found`, exit 4) and records its arguments; a build's folder holds a byte-identical copy
  of the repo's `job-builder.json`; the builder gets `--trust-tools=shell`, the planner and the eyes do not. _R3, R5_
- [x] 11. The concert job and restarts in the workshop (`tools/workshop.mjs`, `test/workshop.test.js`) per "Several
  boards, and the concert job" in design.md: `CONCERT_PARTS`, the band and `concert.json`, `POST`/`GET /job/concert`, the
  mute poller, stop and build leave the band, `concert` in `/boards` and `/job/status`, running jobs survive a restart.
  Tests with a fake concert engine (`CONCERT_URL`; no test reaches the real one): the band and its mute; a new engine
  (overrides emptied) gets the mute again within a poll or two; board 7 → 400; a building board → 409;
  a board's running job is stopped when it joins; stop leaves the band; the last one out sends `{"mute": null}`; the engine
  down is not an error; `CONCERT_PARTS` agrees with `ROLES` in `tools/concert_engine.py`; a second workshop on the same
  data keeps a running job (unit active) running and stoppable and keeps the band. _R9, R10_
- [x] 12. Tune-lab passes the concert job through (`tools/tune-lab.mjs`, `test/workshop.test.js`) per design: `POST` and
  `GET /api/job/concert`, bad boards → 400 with no workshop call; the tests' tune-lab copies get `VIOLIN_WORKER` and
  `NOTES_WORKER` pointing at nothing. _R9_
- [x] 13. The page picks several boards and gives them the concert (`web/ears/wizard.html`, `test/workshop.test.js`) per
  "The page (R8, R9)" in design.md. Tests: the page source has `?boards=` handling, one draft per picked board,
  `api/job/concert`, "Give them the concert", the G7 rule, the `./` link and the GPU truth line; the existing page test
  passes unchanged. _R8, R9_
- [x] 14. The engine's drone and final chord honour mute (`tools/concert_engine.py`, `test/concert_engine_test.py`): today
  `drone_lines()` always plays strings (G3) and bass or flute, and `prepare_ending()` always plays strings, bass, flute and
  flute 2, whatever is muted (read Dec 3), so a board left out of the concert still plays while the tune is learned and in
  the final chord. Both leave out the muted roles (the union of `feel.mute` and `overrides.mute`, as `arrange` gets); a drone
  block or an ending with no role left is not emitted; the ending is prepared again when the muted roles change. Tests
  (plain asserts, no models). _R9_
