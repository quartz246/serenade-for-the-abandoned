# Concert engine — tasks

Status note: tasks 1–8 were written by hand (another AI coding assistant) on Dec 3 before the "every change through Kiro" rule
(commit cdffd56). From task 9 on, Kiro builds; another AI coding assistant writes the spec, reviews the diff and runs the tests.

- [x] 1. `tools/concert_engine.py`: ears, beat, loop, analyse, clock/follow, planner, arranger, stop, rehearse. _R1–R5, R9_ (by hand)
- [x] 2. `tools/violin-worker.py`: controls2/play2, calibration, render_block, engine HTTP API. _R4_ (by hand)
- [x] 3. `tools/tune-lab.mjs`: engine passthrough, rehearse via the engine, real-strip show from block envelopes. _R4, R9_ (by hand)
- [x] 4. `web/ears/index.html`: Rehearse report + player; Live concert on the engine. _R1, R5, R9_ (by hand)
- [x] 5. `kit/host/mcp.js`: concert_status, concert_steer (+ test list). _R8_ (by hand)
- [x] 6. Clock: grid search near the prediction + two-window least squares (speed and its trend). _R3, R6_ (by hand)
- [x] 7. Planner: render queue; half-loop blocks when steady, 2 s blocks while the speed changes. _R5, R6_ (by hand)
- [x] 8. Rehearsal at 32 kHz with a smooth spring run-down. _R9_ (by hand)
- [x] 9. **On time (R7).** In `tools/concert_engine.py`: keep an estimate of render time per block (exponential average of
  `render_ms` per number of lines); plan each block so that it is ready at least `render estimate + 2.5 s` before its
  start (the phone polls every 0.5 s and must download and decode it); run the planner on a timer every 0.5 s in live
  mode (not only when a piece of sound arrives). In `rehearse()`: count a block as late when `ready_sim > start - 1.0`
  (simulated ready time = the feed time that planned it + its render time) and report `late_blocks`. Test: the rehearsal
  on `web/mystery/play/box.wav` reports `late_blocks: 0` and still `longest_gap_s: 0`. _R7, R9_
- [ ] 10. **Run-down (R6).** While the speed changes, re-plan blocks that are planned but not yet due when the clock has
  moved more than 40 ms for their first note (drop and re-render; the page cancels a dropped block by id). Test: rehearsal
  with run-down reports ≥ 70% violin-in-step for every run-down block. _R3, R6_
- [x] 11. (built by Kiro; all five tests pass first run, no bug found in the engine) **Unit tests** `test/concert_engine_test.py` (plain asserts, runnable with the ddsp venv python): find_beat on a
  synthetic 0.5 s grid (±2 ms), find_loop on a repeated random note pattern (±10 ms), analyse picks I–IV–V–I on a
  synthetic cadence, voicing moves the least, the clock follows a synthetic 10% slow-down within 1%. _R2, R3, R4_
- [x] 12. **Feel + variety in the engine (R10, R11).** (built by Kiro; rehearsal checks run by another AI coding assistant: dark+no trumpet+variety 1 → late 0, gap 0, no trumpet, minor-leaning chords) Per design "Feel": `tools/concert_engine.py` (feel in Engine,
  set_feel, form/mute/intensity/style/harmony/drone/variety/seed, seeded variety in arrange and the form; feel in status;
  `rehearse(..., feel=None)` passes it to the engine) and `tools/violin-worker.py` (`render_block(..., reverb=)`, feel on
  `/engine/start` and `/engine/rehearse`). Test file `test/concert_feel_test.py` (plain asserts, run with
  `~/venvs/ddsp/bin/python test/concert_feel_test.py`, importing `tools/concert_engine.py` only — no models): on a synthetic
  template, harmony dark gives more minor chords than bright; mute removes the role from arrange's output; the same seed
  gives the same arrangement and a different seed a different one (voicing or form) when variety is 1; intensity scales the
  note amps. Then restart the worker and check a rehearsal still reports `late_blocks: 0` and `longest_gap_s: 0`. _R10, R11_
- [x] 13. **Feel from words (R10).** (built by Kiro; API checks run on Dec 3, page not tried in a browser) `.kiro/agents/concert-feel.json` (no tools; prompt: turn the owner's words into the feel
  JSON of the design, only that JSON); `tools/tune-lab.mjs` `POST /api/feel` and the feel/seed on `/api/rehearse` per design;
  `web/ears/index.html`: Feel box, "Set the feel" with the settings as chips, Rehearse with a new seed each press, "Same
  again", Live concert sends the feel. Test: `curl -s -X POST localhost:8190/ears/api/feel -d '{"text":"tender and sad, no
  trumpet"}'` returns a feel with harmony dark and trumpet muted; a rehearsal with that feel reports it back. _R10, R11_
- [x] 14. (built by Kiro; streamed + non-streamed rehearsal checked through the lab on Dec 3, page parsed but not tried in a browser) **Rehearse plays as it goes (R12).** Per design "Rehearse streaming": `tools/concert_engine.py` (rehearse
  writes pieces as they become final, keeps the full file and report at the end), `tools/violin-worker.py` (stream flag,
  thread, `/engine/rehearse-status`), `tools/tune-lab.mjs` (passthrough, `stream`), `web/ears/index.html` (play pieces as
  they arrive, report + full player at the end). Test: a streamed rehearsal of `box` gives its first piece within 8 s of the
  start, every piece n is ready before `first + 4 n + 1.5 s` (no stall), the full file equals the pieces joined (same length
  ± 0.1 s), and a non-streamed rehearsal still works as before. _R12_
- [x] 15. **A feel you can hear (R10, R11).** The owner heard no difference between feels. Measured causes: the first
  20–25 s (drone + first section) are the same for every feel; the lab forces every form to start with "soft"; a feel
  without "variety" means variety 0, so every press is the same; typing in the Feel box without pressing "Set the feel"
  is ignored. Fix: (1) the page turns the Feel box's text into settings first if it changed (Rehearse and Live); (2) the
  lab adds `variety: 0.5` when the feel has none; (3) the lab no longer forces "soft" first; (4) the opening follows the
  feel: the drone's register, loudness, instruments (dark: low strings + bass; bright: high strings + flute) and, with
  waltz, a pulse on the beats; (5) a new feel key `motion` (still | flowing | lively): strings hold, break the chord on
  the beats, or play eighth-note figures; the flute holds long notes, moves per beat, or adds passing notes; the
  concert-feel agent sets it (sad → still, joyful → lively); (6) register: dark voicings sit lower, bright higher.
  Test (measured on `box`, same seed): "tender and sad" vs "grand and joyful" differ in the first 30 s by ≥ 3 dB in the
  boards' loudness or ≥ 15% in their spectral centroid, and in note density (onsets per second); two presses without a
  seed differ; late_blocks 0, gaps 0, the feel and engine tests still pass. _R10, R11_
- [ ] 16. **Live never stuck on the drone; no crash (R2, R4, R5).** Measured on the owner's live run: the engine heard
  only 66 notes in 133 s through the phone mic (the recording gives ~3 notes/s), never found the loop, and stayed in the
  drone — only board 3 played. And a feel like "a quiet lullaby, no trumpet" crashes arrange with "ValueError: min() arg
  is an empty sequence" (a candidate list emptied by the register shift). Fix: (1) arrange never fails: every candidate
  list falls back to the nearest chord tone in range; regression test with the lullaby feel's settings; (2) live
  diagnostics: the engine keeps what it was fed; `GET /engine/heard?seconds=30` writes `data/ears/lab/live-heard.wav` and
  returns the notes per 5 s; `status()` has `notes_last_10s`; the Live status line on the page shows "hearing the box:
  N notes in the last 10 s"; (3) free mode: when the loop is not found within 25 s of the drone starting (beat known,
  ≥ 12 notes heard), the boards come in anyway: each block follows the beat and bars, with chords chosen from the notes
  heard in the previous bar, the form's sections and instruments as usual, the violin on the chord's top tone instead of
  the melody; if the loop is found later, the engine switches to the locked play-along at the next block; (4) the loop
  search reaches 60 s loops. Test: a rehearsal where the box's notes are thinned to 0.5 notes/s (a rehearse option
  `thin: 0.15`, keeping 15% of the heard notes) brings every board in by 45 s with no gap; the normal rehearsal still
  locks the loop at about 15 s with late 0 and gaps 0; all tests pass. _R2, R4, R5_
- [x] 17. **Concert styles (R13).** A feel key `genre`: classical (today) | jazz | pop | ambient | cinematic.
  - Chords: classical triads; jazz seventh chords (maj7, m7, 7) and ii–V motion where it fits the box's notes; pop
    favours I–V–vi–IV-like choices among the fitting chords; ambient sus2/add9 colours; cinematic leans minor.
  - Texture: jazz walking bass (quarter notes, chord tones and approach notes) and swung eighths, sax lead on the tune;
    pop a steady eighth-note string/flute pulse with the tune as a hook; ambient long swells, no pulse; cinematic low
    strings in driving eighths and a trumpet fanfare at the peak sections.
  - Percussion: a new line kind synthesized in code in render_block (kick, snare, hi-hat, ride/brush, timpani-like low
    hit), on the beat grid: pop kick 1+3 / snare 2+4 / hats eighths; jazz soft ride + brush; cinematic low hits on
    downbeats at the build; none for classical and ambient. Its lamp: board 1 pulses on the hits.
  - Hall: reverb per genre (club, short bright, huge, big hall).
  - Page: a style picker (Classical, Jazz, Pop, Ambient, Cinematic) by the Feel box; the concert-feel agent sets genre
    from words. Rehearse, Same again and Live use it.
  - Test: rehearsals of `box` with each genre (same seed): late 0, gaps 0; measured differences: jazz has seventh chords
    in its chord list, pop and jazz and cinematic have percussion (onsets/low-frequency energy) and classical/ambient
    none, ambient has the lowest onset density and the most reverb; unit tests for the jazz chords, walking bass and
    the drum patterns; all tests pass. _R13_
- [x] 18. (built by Kiro; unit test + syntax checks only, services not restarted, page not tried in a browser) **Concert debug view (R14).** The owner wants to see, during a live concert or rehearsal, what each board and the
  engine are doing and why. (1) Engine event log: a ring buffer (last 500) with a sequence number and time for every
  step: feed (chunk time and length, mic RMS, notes accepted, notes in the last 10 s, notes-worker ms), beat/key found,
  every loop-search attempt (best length, score, match), state changes (listening, drone, free, locked, ended), the
  clock (speed, trend, fit), plan (block id, section, roles, start, length, lead time), render (block id, ms, level per
  role), drop/cancel, stop; also appended as JSON lines to `data/ears/sessions/engine-<start>.jsonl`. (2)
  `GET /engine/debug?after=<seq>` → `{engine summary, events since seq, boards: {board: {role, instrument, colour,
  state (silent/waiting/playing), level now, section, last block id, last render ms}}}`; the lab passes it through.
  (3) The lab logs every strip POST from show() (time, board levels sent, ok/error, ms) and serves the last 100 at
  `GET /api/show/log`. (4) Page `/ears/`: a section "What each board is doing" under the Live concert: one card per
  board (organ, instrument, state, level bar, lamp colour and level sent to the strip, section, last block and its render
  ms), an engine card (state, notes in the last 10 s, mic level, beat, key, loop, speed, fit) and a live timeline of the
  events and calls (feed → notes-worker ms, render ms, strip POST result), newest first; polls every 1 s while a live
  concert or a rehearsal runs. _R14_
- [x] 19. (built by Kiro; rehearsals, stub-engine test and /engine/heard checked on Dec 3; not tried on the real box) **Live fixes from the owner's real-box run (Dec 3, 17:17).** Measured in that run: (1) in free mode the inner
  voice and the trumpet were 17–24 dB under the mix (inaudible; rehearsal had them about −7 dB): make every role audible
  in every mode (free, locked, drone) — target each playing role within −12 dB of the mix; (2) after the page stopped
  feeding at 54 s, the engine planned 11 more blocks (to 152 s): when no piece of sound has arrived for 4 s, stop
  planning and go idle (no ending chord); (3) the engine keeps the last 120 s it was fed; `GET /engine/heard?seconds=N`
  writes `data/ears/sessions/heard-<time>.wav` and returns its notes per 5 s, and the session JSONL gets the path — so a
  real-box run can be analysed afterwards (why the loop was not found); (4) free mode decided at 28.4 s but its first
  block started at 37.8 s: start the first free block at the next bar after the decision when a render can be ready in
  time (lead as today), so the boards join ~8 s sooner. Test: rehearsal with no_loop: every role within −12 dB in free
  tutti blocks, first free block ≤ 32 s; a stub engine fed then starved goes idle within 5 s with no new blocks;
  /engine/heard writes a WAV of the right length; normal rehearsal unchanged (late 0, gap 0, in step ≥ 80%). _R4, R5, R14_
- [x] 20. (built by Kiro; rehearsals and unit tests checked on Dec 3; not tried on the real box) **Phrase lock: play along from ~27 s (owner's request; he chose a 25 s window).** Live, after the first 25 s of music (beat known,
  enough notes), take that window, rounded to whole bars on the beat grid, as a provisional loop ("phrase lock"): the
  template = the notes heard in it; play along exactly as when a loop is locked (the clock follows the beat and speed,
  the form builds up, blocks as today) but with the violin on the chord's top tone instead of doubling the box's melody
  (a longer real tune would clash). Keep searching for the real loop in the background; when found, switch to the real
  locked play-along at the next block (violin back on the melody). This replaces the drone→free path when it triggers
  (free mode stays as a fallback if the phrase cannot be built). Test: rehearsal with no_loop: the full concert (all
  roles) starts by about 30 s, gap 0, late 0; the normal rehearsal locks the real loop and plays the melody as before
  (in step ≥ 80%); unit test with a stub engine: a long non-repeating tune triggers phrase lock at ~25 s. _R2, R5_
- [x] 21. (built by Kiro; unit test + rehearsals through the restarted worker on Dec 3; not tried on the real box) **No false stop under phrase lock; ended comes back (R5).** Measured on the owner's real-box run (Dec 3,
  19:03–19:06, phone mic): phrase lock at 33.6 s, no real loop; at 97.9 s the state became "ended" while the box played
  (heard notes kept rising 409 → 494 over 30 s) and stayed silent until a new page press. Cause: the stop rule "template
  notes were due and none came" uses the provisional 25 s phrase, which is not the box's tune, so a gap in what the phone
  hears looks like a stop. Fix in `tools/concert_engine.py` (per design "stop" / "come back"): (1) under phrase lock the
  stop comes only from what is heard (no note for 4 s and a low level, or no note for 8 s); (2) when ended and notes keep
  coming, the engine plays along again by itself (phrase or real loop). Test (`test/concert_engine_test.py`): a no-loop
  tune heard thinly (gaps up to 3.5 s) for 120 s: never "ended", no gap longer than 1 s between blocks from the first
  phrase block to 120 s; the same engine, once the tune stops, ends; a forced stop followed by more notes plays again.
  Normal rehearsal unchanged (loop at about 15 s, in step ≥ 80%, late 0, gap 0). _R5_
