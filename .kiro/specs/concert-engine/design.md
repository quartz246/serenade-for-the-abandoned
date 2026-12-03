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
  - stop: template notes were due and none came → cancel later blocks, emit the pre-rendered final chord.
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
