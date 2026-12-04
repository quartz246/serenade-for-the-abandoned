# Concert engine — design

## Pieces
- `tools/concert_engine.py` — the engine (pure Python + numpy): `Engine.feed(pcm16k, t_start)`, `status()`, `set()`,
  `blocks_after(id)`; `rehearse()` (simulated real time) and `box_stream()` (the recording looped, optional run-down).
  - ears: rolling 5 s window → notes-worker; notes accepted once (onset older than 0.35 s), deduped.
  - `find_beat`: onset-grid coherence over 0.28–1.0 s, prefers a beat in 0.4–0.85 s when its fit is close.
  - `find_loop`: per-pitch-class onset trains at 50 Hz, smoothed, normalised autocorrelation; refined to 2 ms by note matching.
  - `analyse`: beats, meter (accent ratio), bars (pairs of bars when bars < 1.2 s), key (Krumhansl − out-of-scale penalty),
    chords per bar (diatonic triads by held weight − semitone clash, small continuity and I/IV/V bonus), melody (top line,
    notes on beats or long).
  - clock: template time θ (k·L + τ) ↔ stream time; `follow()` lays the last 9 s of notes over the tune's pattern for a
    grid of speeds/offsets (near the prediction), then least-squares on matched notes in a 9 s and a 4.5 s window — the
    difference of the two slopes gives the speed's trend (spring run-down).
  - planner: drone blocks (strings on tonic + fifth) on the beat until the loop is found, then blocks of half a loop
    (cut on a bar) while steady, 2 s blocks (cut on a beat) while the speed changes; a render queue (one thread).
  - arranger `arrange(A, section, style, intensity, mute, th0, th1)` → lines of notes per role.
  - stop: template notes were due and none came → cancel later blocks, emit the pre-rendered final chord. Under phrase
    lock (no real loop, task 21) the template is not the box's tune, so the stop comes only from what is heard: no note
    for 4 s and the last 2 s at under a quarter of the level heard while notes came, or no note for 8 s at any level.
  - come back (task 21): when ended, notes that keep coming after the stop (≥ 3 notes, onsets spread over ≥ 1.5 s, from
    1 s after the stop, in the last 6 s; the final chord's own onsets come all at once) start the play-along again at
    once: the phrase or the real loop, the clock re-found, no new page press. Idle already carries on when sound returns.
- `tools/violin-worker.py` (:8198) — DDSP instruments on the RTX 3060 (violin, flute, flute2, trumpet, tenor sax):
  `controls2`/`play2` (explicit note ends, rests, swell, slide, vibrato), per-instrument level calibration, `render_block`
  (stems → pan → hall reverb → soft limiter; lamp envelopes per board), HTTP `/engine/{start,feed,set,rehearse}` (POST),
  `/engine/{status,blocks}` (GET).
- `tools/tune-lab.mjs` (:8197, proxied at `/ears/` by `server/kit-server.js`) — `/api/engine/*` passthrough (block paths →
  `api/audio/<file>`), `/api/rehearse`, `/api/live/playing` drives the real LED strip from a block's envelopes.
- `web/ears/index.html` — Rehearse (report + player) and Live concert (2.5 s mic clips with their AudioContext time; blocks
  scheduled on the same clock minus output latency and a user sync offset; cancel = fade).
- `kit/host/mcp.js` — `concert_status`, `concert_steer`.

## Measured (commit cdffd56, owner's box recording, 80 s steady + smooth run-down to 0.75×)
- Loop found at 15 s (10.532 s, match 0.87); 0 s gaps; steady blocks 90–100% of violin notes within 50 ms (median 3–28 ms).
- Run-down blocks 0–100% (mixed). Live (headless Chrome, fake mic): 4 of 14 blocks reached the page 0.3–1.4 s late.

## Feel (R10, R11)
A feel is a JSON object; every key optional, missing keys = the engine's defaults:
```json
{"form": ["soft", "melody", "counter", "tutti", "breath", "grand"],
 "mute": ["trumpet"], "intensity": 1.0, "style": "auto", "harmony": "auto", "reverb": 0.42,
 "drone": true, "variety": 0.5, "motion": "still", "seed": 1234}
```
- `form`: the sections in order once the loop is found (names from SECTIONS); after the last, it keeps going round its
  last three. `mute`: roles never used (strings, violin, bass, flute, trumpet, inner). `intensity`: 0.4–1.3, scales every
  section's intensity. `style`: auto | waltz | legato. `harmony`: auto | bright (favour major chords) | dark (favour minor
  chords) — a bias in the chord choice (± 0.12 × the bar's weight). `reverb`: 0.15–0.8, the hall's wet level in
  `render_block`. `drone`: whether the strings hold a chord while the tune is being learned. `variety`: 0–1, how much each
  performance varies. `seed`: integer; same seed + feel + recording = same concert.
- `motion`: still | flowing | lively. Strings hold / break the chord on the beats / play eighth-note figures (never faster
  than 0.2 s, else on the beats); the flute holds / moves per beat / adds passing notes between beats (never faster than 0.12 s).
- Register: dark feels (harmony dark, or intensity ≤ 0.7 without a harmony) sit lower — strings, bass, inner, trumpet, and
  the violin's melody an octave down; bright feels (harmony bright, or intensity ≥ 1.1 or lively) sit higher.
- The opening (drone) follows the feel: dark = low strings + bass, bright = higher strings + flute, loudness from the
  intensity (compressed below 1 so a quiet feel stays audible); with style waltz (or auto + lively) the waltz texture, the low
  or high note on 1 and the strings' chord on 2 and 3. An empty feel opens as before (strings only, held).
- The lab adds `variety: 0.5` when the feel has none and no longer forces the form to start with "soft"; the page turns the
  Feel box's text into settings before Rehearse and Live when it changed since the last "Set the feel".
- Variety, all drawn from `numpy.random.default_rng(seed * 7919 + block_number)` so it is repeatable:
  form — with probability `variety`, swap two neighbouring sections after the first (the first never moves) and pick the
  repeating tail's next section at random among its last three; strings — pick among the 3 cheapest voicings with
  probability `variety` (else the cheapest); flute — pick between the 2 nearest notes with probability `variety / 2`;
  bass passing notes — on with probability `0.5 + variety / 2`; with style auto, flip waltz/legato for a section with
  probability `0.3 × variety`.
- Engine: `Engine(..., feel=None)`, `set_feel(feel)` (re-analyses the loop if already found), feel in `status()`.
  Worker: `POST /engine/start {"feel": …}`, `POST /engine/rehearse {…, "feel": …}`; `render_block(…, reverb=…)`.
- Words → feel: a Kiro agent `.kiro/agents/concert-feel.json` (no tools) returns only the JSON above; `tools/tune-lab.mjs`
  `POST /api/feel {"text"}` runs `kiro-cli chat --no-interactive --agent concert-feel`, keeps only known keys within their
  ranges, and answers `{feel, by: "kiro" | "default", ms}`. `/api/rehearse` takes `{source, rundown, feel, seed}` (a new
  random seed when none) and answers with the feel and seed used.
- Page `/ears/`: a Feel box + "Set the feel" (shows the settings as chips); Rehearse uses the feel and a new seed every
  press; "Same again" repeats the last seed; Live concert sends the feel with `api/engine/start`.

## Rehearse streaming (R12)
- Worker: `POST /engine/rehearse` with `"stream": true` returns at once `{id}` and runs the rehearsal in a thread. After
  each feed at simulated time t, the room mix (box + every block rendered so far) is final up to `t - 3 s` (3 s covers
  the stop detection, which can still cut blocks a little before t; blocks planned later always start after t). It writes
  each finished 4 s piece as `data/ears/lab/rehearse-<id>-<n>.wav` (32 kHz stereo, same levels as the full file) and, at
  the end, the full file and the report. `GET /engine/rehearse-status?id=` → `{pieces, piece_seconds: 4, done, report?}`.
- Lab: passthrough for both (piece paths → `api/audio/<file>`); `/api/rehearse` with `stream: true` answers `{id}`.
- Page: Rehearse starts the stream, polls every 0.5 s, fetches each piece and schedules it back to back on one
  AudioContext (piece n at `t0 + 4 n`, t0 = first piece's arrival + 1.5 s), lamps follow nothing new; when done it shows the
  report and fills the normal player with the full file (for replay / scrubbing). Same again and Feel work as before.

## Concert styles (R13, task 17)
- Feel key `genre`: classical (default, today's concert unchanged) | jazz | pop | ambient | cinematic. `GENRES` in `concert_engine.py` holds each style's
  default form, wet level, motion, hall (impulse response length, reverb time, smoothing), block tail and whether it has percussion; an explicit feel key wins.
- Chords (`analyse(..., genre)`; per bar `cpcs` tones, `cvoi` the strings' three, `cnames`): jazz seventh chords (maj7, m7, 7; ii–V–I bonus), pop favours
  I–V–vi–IV, ambient sus2/add9 (one chord per two bars), cinematic leans minor and sits low.
- Texture (`arrange(..., genre)`): jazz walking bass (`walking_bass`), swung flute eighths, comping stabs, sax leads the tune (`role_instrument`);
  pop eighth-note chord pulse, root-on-every-beat bass; ambient long swells and no violin/trumpet; cinematic low driving eighths and a trumpet fanfare in tutti/grand.
- Percussion: a line `perc` of hits (`drum_hits`: pop kick/snare/hats, jazz ride+brush, cinematic timpani with a build), synthesized in code
  (`synth_hit`, `perc_track`) inside `render_block`; no pre-roll; its lamp is board 1. Classical and ambient have none.
- Hall: `render_block(..., genre)` convolves with that genre's impulse response (`make_ir`); classical keeps its old one. The engine passes `genre` to the
  renderer only when it is not classical.
- Page: a style picker by the Feel box; the concert-feel agent sets `genre` from words and the picker follows. Measured by `tools/measure_genres.py`.
