# Concert engine — tasks

Status note: tasks 1–8 were written by hand (another AI coding assistant) on Dec 3 before the "every change through Kiro" rule
(commit cdffd56). From task 9 on, Kiro builds; Claude writes the spec, reviews the diff and runs the tests.

- [x] 1. `tools/concert_engine.py`: ears, beat, loop, analyse, clock/follow, planner, arranger, stop, rehearse. _R1–R5, R9_ (by hand)
- [x] 2. `tools/violin-worker.py`: controls2/play2, calibration, render_block, engine HTTP API. _R4_ (by hand)
- [x] 3. `tools/tune-lab.mjs`: engine passthrough, rehearse via the engine, real-strip show from block envelopes. _R4, R9_ (by hand)
- [x] 4. `web/ears/index.html`: Rehearse report + player; Live concert on the engine. _R1, R5, R9_ (by hand)
- [x] 5. `kit/host/mcp.js`: concert_status, concert_steer (+ test list). _R8_ (by hand)
- [x] 6. Clock: grid search near the prediction + two-window least squares (speed and its trend). _R3, R6_ (by hand)
- [x] 7. Planner: render queue; half-loop blocks when steady, 2 s blocks while the speed changes. _R5, R6_ (by hand)
- [x] 8. Rehearsal at 32 kHz with a smooth spring run-down. _R9_ (by hand)
- [ ] 9. **On time (R7).** In `tools/concert_engine.py`: keep an estimate of render time per block (exponential average of
  `render_ms` per number of lines); plan each block so that it is ready at least `render estimate + 2.5 s` before its
  start (the phone polls every 0.5 s and must download and decode it); run the planner on a timer every 0.5 s in live
  mode (not only when a piece of sound arrives). In `rehearse()`: count a block as late when `ready_sim > start - 1.0`
  (simulated ready time = the feed time that planned it + its render time) and report `late_blocks`. Test: the rehearsal
  on `web/mystery/play/box.wav` reports `late_blocks: 0` and still `longest_gap_s: 0`. _R7, R9_
- [ ] 10. **Run-down (R6).** While the speed changes, re-plan blocks that are planned but not yet due when the clock has
  moved more than 40 ms for their first note (drop and re-render; the page cancels a dropped block by id). Test: rehearsal
  with run-down reports ≥ 70% violin-in-step for every run-down block. _R3, R6_
- [ ] 11. **Unit tests** `test/concert_engine_test.py` (plain asserts, runnable with the ddsp venv python): find_beat on a
  synthetic 0.5 s grid (±2 ms), find_loop on a repeated random note pattern (±10 ms), analyse picks I–IV–V–I on a
  synthetic cadence, voicing moves the least, the clock follows a synthetic 10% slow-down within 1%. _R2, R3, R4_
