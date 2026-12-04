# Give any board a job — design

```
wizard page ──board, need, task──▶ tune-lab /ears/api/job/* ──▶ workshop :8310 ──job-planner──▶ task (what / how / steps)
                                                                     │ ──job-builder in data/workshop/N/──▶ job.py, test.py, plan.txt
                                                                     └─ systemd-run, WORKSHOP=http://127.0.0.1:8310/b/N ──▶ the job for board N
the job for board N:  $WORKSHOP/frame, /frames, /look ─▶ board 7's camera     $WORKSHOP/organ ─▶ organsd ?board=N
                      $WORKSHOP/say ─▶ the hub, in board N's voice            $WORKSHOP/lamp  ─▶ the strip, all job lamps together
```

Board N is an integer 1..7. Its organ is `ORGANS[N].organ` from `kit/host/organs.cjs` (parsed from
`.kiro/steering/serenade.md`; load it with `createRequire`), and its own organ tool is `OWN[organ]`:
G1 lights, G2 heart, G3 light, G4 voice, G5 eyes, G6 ears, G7 memory.

## The workshop (`tools/workshop.mjs`)

Helpers, on 127.0.0.1 only. `/b/<N>/<helper>` is board N; the bare `/<helper>` is board 7 (R7). An N that is not an
integer 1..7 → 400.

| helper | for board N |
|---|---|
| `GET /frame`, `GET /frames?since=` | board 7's camera, for every board (unchanged) |
| `POST /look {question}` | Kiro's eyes on board 7's latest frame; the question sent to the `eyes` agent names board N |
| `POST /say {text}` | the hub's `/heart/api/say` with `organ: ORGANS[N].organ` (replaces the `KIRO_ORGAN` constant) |
| `POST /lamp {color, pattern, level, seconds}` | board N's range `G<N>` in `data/lamp-map.json`; `LAMP_RANGE` stays the fallback for board 7 only; no range → 409 naming the board |
| `GET /organ`, `POST /organ` | board N's own organ, through the organs service (below) |

The BIND listener (the boards' interface) answers 403 for every helper path in both forms (`/frame` … `/organ` and
`/b/<N>/…`). The job API (`/job/*`, `/jobs`, `/boards`) stays where it is.

**Lamps (R4).** One entry per board: `{segment, until, step, breathe}`. A lamp call replaces its board's entry; then the
workshop sends every live segment in ONE strip POST `{segments, size: 10, step, breathe, hold}`: `step` and `breathe`
come from the newest call (boardd applies them to the whole strip, `kit/board/boardd.js`), `hold` is the longest
remaining time rounded up, plus 1 s. One 300 ms timer refreshes the strip lock while any entry is live; when an entry
expires, the workshop POSTs the remaining ones; when none is left it stops, and the hub takes the strip back within
6 s (`server/heart-server.js:184`), as today. A strip POST replaces the whole strip, which is why the lamps go together.

**Organ (R5).** `ORGANS_URL` (default `http://127.0.0.1:8195`, `kit/host/organsd.cjs`).
`GET /b/<N>/organ` → `GET <ORGANS_URL>/<OWN[organ]>?board=N`. `POST /b/<N>/organ` (a JSON object, at most 2 KB) →
`POST <ORGANS_URL>/<OWN[organ]>?board=N` with that body (how the voice sings). Status and body pass through unchanged;
organsd down → 502 `{"error":"the organs service is not answering"}`. GET answers are cached per board for
`ORGAN_CACHE_MS` (250 ms), so a job that polls fast does not hit the hub's state on every call.

| organ | what `$WORKSHOP/organ` does |
|---|---|
| lights | `lamps`: every lamp's colour, level and pattern on the strip |
| heart | `feel`: winding, score, threshold, mm, fresh (a VL53L0X at the wind key) |
| light | `see`: level, base, ratio, flicker, candle yes/no/unknown |
| voice | POST `{text}`: `sing` out of board 4's own jack, seconds played; 409 while busy |
| eyes | `look`: what the phone camera last saw, in words, and its age |
| ears | `listen`: loudness, heard, tune, talk; empty while the phone is not listening |
| memory | `recall`: tunes heard before, last plays |

Every organ answers "not available" when it has no data; it never makes data up.

**Bodies (R2).** `bodyFor(N)` and `helpersFor(N)` replace `BODY` and `HELPER_DOC`. They give the label GN, the organ
and its line above, board 7's camera ("your own camera" on board 7; "board 7's camera, lent to you" on the others),
the lamp (its LED range, or "no lamp range yet: /lamp answers 409"), its voice, `/look`, the GPU, what it cannot do,
and its helper URLs under `http://127.0.0.1:<PORT>/b/<N>` (including `/organ`).

**Job API changes.**
- `POST /job/draft {board?, need}`: board missing → 7; not an integer 1..7 → 400. The planner prompt names the board and
  carries `bodyFor(N)`.
- `POST /job/build`: the builder prompt names the board; `body.md` and `helpers.md` are board N's; the builder's
  kiro-cli runs with env `WORKSHOP=http://127.0.0.1:<PORT>/b/<N>`, `CAMERA` and `BOARD=N` (so `test.py` lights the right
  lamp); the job unit gets `-E WORKSHOP=<that base>` and `-E BOARD=N`; the plan is spoken in board N's voice.
- `GET /boards` → `{boards: [seven × {board, label, organ, color, truth, lamp, building, job}]}`. Organ and colour from
  `ORGANS`; `truth` from the hub's `GET /heart/api/state` `organs[]` (`real` → "real", `sim` → "sim", neither →
  "not answering"; the hub down → "not known"; cached 2 s); `lamp` is true when the board has a lamp range; `job` is
  the board's current or last job `{id, state, plan}`, or null.
- `GET /job/status?board=N` adds `build`: the board's newest build `{id, need, createdAt, state, error}` (state
  "building" while Kiro works), or null.
- Live build output (R6): `run()` takes an `onData` callback; `build()` appends kiro-cli's stdout and stderr to the job's
  `build.log` as they arrive (the final clean write stays). `GET /job/log?id=&kind=build` → `build.log` with terminal
  codes stripped, last 20 KB; `kind=job` (the default) is today's job log; any other kind → 400.
- On load, a job left "building" by a restart becomes "failed" (error: "the workshop restarted during the build").

env (new): `ORGANS_URL` (http://127.0.0.1:8195), `ORGAN_CACHE_MS` (250). The others as in `.kiro/specs/board7-helper/`.

## The agents
`.kiro/agents/job-planner.json` and `.kiro/agents/job-builder.json` lose their board 7 wording: the prompt the workshop
sends says which board it is and carries that board's body. `job-builder` keeps its speed and containment rules and
gains two: `WORKSHOP` is your board's own helper base (helpers.md has it) — never fall back to the bare
`http://127.0.0.1:8310`, which is board 7; reach your organ only through `$WORKSHOP/organ`, never organsd (:8195) or
the hub directly. Both files pass `kiro-cli agent validate --path`.

**Running the builder (measured Dec 3, kiro-cli 3.8.1).** Kiro CLI finds local agents only in `<cwd>/.kiro/agents`,
and build() runs it in the job folder, so build() copies the repo's `.kiro/agents/job-builder.json` into
`<job folder>/.kiro/agents/` before each run (without it: `agent "job-builder" not found`, exit 4). In non-interactive
mode a shell command is denied unless trusted, so the builder runs as
`kiro-cli chat --no-interactive --agent job-builder --trust-tools=shell`; the agent's permission rule allows its file
writes in `./**` (the job folder). The planner and the eyes run in the repo root and keep their calls.

## Tune-lab (`tools/tune-lab.mjs`)
- The board comes from the POST body (draft, build, stop) or `?board=` (status); missing → 7; not an integer 1..7 → 400
  without calling the workshop.
- `GET /api/job/boards` → the workshop's `/boards`. `GET /api/job/log?id=&kind=job|build` passes `kind` (other → 400).
- `/api/job/frame` and `/api/job/stream` stay as they are; the helpers still answer 404.
- The page `web/ears/wizard.html` is served at `/ears/wizard`, `/ears/wizard.html`, `/ears/board7` and
  `/ears/board7.html`, so the hub's `/wizard/` redirect works without a hub restart.

## The page (`web/ears/wizard.html`, made from `web/ears/board7.html`, which is then removed)
- A row of seven tiles, G1 to G7, in one straight row (it scrolls sideways on a phone; never a ring). Each tile: label,
  organ, colour, truth, "no lamp" when it has no range, its job state. A tile never says "real" unless `/boards` says
  so; when the workshop does not answer, the tiles say "not known".
- The chosen board is in `?board=` (default 7). Draft and Start send the board. A task belongs to the board it was
  written for: switching boards clears it, and a late draft answer for another board is dropped. Start is disabled
  while that board builds. The mic button stays.
- Right side: board 7's camera, labelled as the camera every board can use; under it, the chosen board's card: state,
  plan and Stop; "Kiro at work": the build log (`kind=build`) of `status.build.id`, live while it builds, then that
  last build's log (and its error when it failed); the job log.

## Several boards, and the concert job (R8–R10)

**The concert job, in the workshop.** env `CONCERT_URL` (default `http://127.0.0.1:8198`, the violin worker's engine API,
`tools/violin-worker.py`) and `CONCERT_POLL_MS` (1000).
- `CONCERT_PARTS`, board → `{roles, part}`: 1 `['trumpet','perc']` "trumpet", 2 `['bass']` "bass", 3 `['strings']`
  "strings", 4 `['violin']` "the tune", 5 `['flute']` "flute", 6 `['inner']` "flute 2". The board of each role is `ROLES` in
  `tools/concert_engine.py` (with `ROLES['perc']`); a test parses that file and checks the two agree.
- The band: the set of boards with the concert job, saved to `<WORKSHOP_DATA>/concert.json` (`{"boards":[...]}`) on every
  change and loaded at start.
- `POST /job/concert {boards: [N, …]}`: 1 to 6 entries, each an integer 1..6, duplicates dropped; board 7 → 400
  `{"error":"board 7 has no part in the concert"}`; anything else → 400 `{"error":"board: 1..7"}`; a board that is building →
  409. Each board's running built job is stopped (reason "replaced by the concert job") and the board joins the band.
  Answer: the same as `GET /job/concert`.
- `GET /job/concert` → `{boards, parts, mute, engine}`: `boards` the band (sorted), `parts` CONCERT_PARTS, `mute` the roles the
  wizard mutes now (empty when the band is empty), `engine` `{answering, state, applied}` from the last poll (`applied`:
  the engine's own mute override equals `mute`).
- Who plays: when the band is not empty, the wanted mute is the roles of boards 1..6 not in the band, sorted. The engine
  plays without the union of its `feel.mute` (the owner's feel words) and its `overrides.mute` (`concert_engine.py` 741,
  967, 1047), so the wizard only sets the override, and the feel's mute stays the engine's own. An engine start
  (`/engine/start`, the phone's Live concert) replaces the engine and its overrides (`violin-worker.py` 568). So a poller, every CONCERT_POLL_MS while the band is not
  empty, reads `GET <CONCERT_URL>/engine/status` (1.5 s timeout) and, when `overrides.mute` (sorted) differs from the wanted
  mute, sends `POST <CONCERT_URL>/engine/set {"mute": [...]}`. When the band becomes empty it sends `{"mute": null}` once
  (the engine's mute is its own again) and stops. The engine not answering is not an error (`engine.answering: false`).
  Known: the worker creates an idle engine on a status call when it has none (`violin-worker.py` 597); while the band is
  set, the wizard's mute wins over a manual `concert_steer` mute.
- `POST /job/stop {board}` also takes the board out of the band (answer `left: true`; `stopped` is true when it stopped a
  job or left the band). A board in the band whose new built job starts leaves the band (where the previous job is
  stopped).
- `/boards` entries and `/job/status` gain `concert`: the board's part (e.g. "bass") while it is in the band, else null.
- Restarts (R10): on load, a job saved as running whose unit is still active (`systemctl --user is-active`) stays running
  and is the board's current job (the newest one per board); one whose unit is gone becomes "ended". The listeners start
  after this check.

**Tune-lab.** `POST /api/job/concert {boards}` → the workshop's `POST /job/concert` (boards: an array of 1 to 7 values, each
passing the board rule; else 400 without calling the workshop); `GET /api/job/concert` → `GET /job/concert`. Every tune-lab
copy the tests start gets `VIOLIN_WORKER` and `NOTES_WORKER` pointing at nothing (`http://127.0.0.1:9`), so no test reaches
the real instruments worker (tune-lab pushes the instrument picks to it 3 s after start).

**The page (R8, R9).**
- The tiles toggle; at least one board stays picked. `?boards=2,4,5` (sorted, unique; `?board=N` read as one board; default
  7), kept with `history.replaceState`. A tile shows "concert: <part>" while its board is in the band.
- Step 1 names the picked boards. "Write the task" asks for one task per picked board, at the same time; step 2 shows one
  card per board (what, how, steps, or that board's error). Start builds every picked board whose task came back and that
  is not building. Changing the picks clears the tasks, and a late draft answer for a board no longer picked is dropped.
- "Give them the concert": sends the picked boards except G7 to `api/job/concert`; disabled with "G7 has no part in the
  concert" when only G7 is picked. Then: "In the concert: G2 (bass), G4 (the tune). Start the live concert on the concert
  page (`./`, i.e. /ears/) on the phone, and wind the box", the engine's answer (answering, state, applied), and the truth
  line: the instruments are played by this PC's GPU; each board's lamp on board 1's strip follows its part.
- Right side: board 7's camera (unchanged), then one card per picked board: state (building, running, the concert part, no
  job), plan, Stop, "Kiro at work" (its build log) and "What the job wrote" (its job log); the first card's logs open.
- The existing page test keeps passing unchanged (its title, the row, and the call shapes `api('draft', { board: … need`,
  `api('build', { board: … task`, `api('stop', { board })`, `api('status?board=' +`).
