# Pages host: design

```
browser ──▶ Pages (static: dist/pages/)            index.html, front.js, nav.js, front.json, fonts, /build/img/…
        └─▶ Pages Function functions/[[path]].js   GET|HEAD /heart/api/state, /ears/api/job/boards, /ears/api/job/frame
                 └─▶ UPSTREAM (the tunnel, the hub :8190), with UPSTREAM_HEADER: UPSTREAM_TOKEN when both are set
links to other pages ──▶ https://kiro.viaboxwarehouse.com/<path> (the tunnel, unchanged)
```

## `tools/pages-build.mjs` (R1, R5, R6)

- Flags: `--src <dir>` (default `web/mystery`), `--out <dir>` (default `dist/pages`), `--link-base <url>` (default `https://kiro.viaboxwarehouse.com`, must be http(s), trailing `/` dropped). No dependencies: `node:fs`, `node:path`, `node:child_process`.
- Safety before the wipe: the out dir may not be `/`, the repo root, the source dir, or a folder that holds the source dir.
- File list. Without `--src`: `git ls-files --cached --others --exclude-standard` in `web/mystery` (tracked files and untracked files git does not ignore, so ignored room photos and films are never published), plus `front.json`. With `--src`: a walk of the directory. A listed file must still exist on disk.
- Entries: `index.html` (required), `front.js`, `nav.js` (when present), and `front.json`. `index.html` does not load `nav.js` today; it is an entry because the owner named it, and it is the pill every other page loads.
- References. In each entry the build finds same-origin paths (a `/` not followed by `/`):
  - any quoted string that is a path: HTML attribute values (`src`, `href`, …) and JavaScript string literals, including inline `<script>`;
  - CSS `url(...)`, in `<style>` and inside JavaScript strings;
  - in `front.json`, every string value that is a path.
- Each reference (query and hash set aside) is sorted by its path:
  1. `/` or `/index.html`: the copied landing page; left as it is.
  2. An R2 allow-list path: served by the Function; left as it is.
  3. An API path (a segment `api`, or a `/ws` end): left as it is. It is not served, so it is listed as broken.
  4. An asset (the last segment has an extension other than `.html`/`.htm`): if the file is listed and at most 25 MiB, it is copied and left as it is. If it exists on disk but is not listed (ignored by git) or is too big (skipped), it is rewritten to `LINK_BASE` (the tunnel serves it). If it does not exist at all, it is left as it is and listed as broken.
  5. Anything else is a page (`/kit/`, `/wizard`, `/kiro-concerto/`): rewritten to `LINK_BASE` + path + query + hash.
- Rewriting changes only the path text inside the quotes or `url()`. `front.json` is parsed, rewritten value by value and written back as JSON.
- Broken links (R5) are found after writing, from the files in the out dir: every same-origin reference still there that is not `/`, not a file in the out dir, and not an allow-list path.
- Then `deploy/pages/functions/` and `deploy/pages/_headers` are copied in. The build fails (exit 1) above 20,000 files.
- It prints: each skipped file with its size, the rewritten links (`file: /path -> URL`), the broken links (or "none"), and `totals: N files, B bytes, S skipped`.

## `deploy/pages/functions/[[path]].js` (R2)

- `export async function onRequest(context)` calls `handle(context.request, context.env)`; `handle` is exported for the test.
- Order: method not GET/HEAD → 405 (`allow: GET, HEAD`); exact allow-list path → proxy; path under a blocked prefix → 403; else `env.ASSETS.fetch(request)`.
- Proxy: `fetch(UPSTREAM + path + search, {method, headers, redirect: 'manual', signal})`. The request sends only `accept` and, when both env values are set, `UPSTREAM_HEADER: UPSTREAM_TOKEN`. No visitor headers or cookies go upstream. The body is read inside the 5 s window (`AbortController`). A throw, a timeout, a 3xx (a redirect could carry the header to another host, or be a login page) or a 5xx (the tunnel answers 502/530 when this machine is off) is 503 `{"error":"rack offline","offline":true}`. Any other status (a 403 from the frame route, say) is passed on with its body, `content-type`, `cache-control` (`no-store` when absent) and `x-content-type-options: nosniff` (`_headers` does not apply to Function responses).
- The Function's own answers are JSON with `cache-control: no-store`. No answer carries an error message or any env value.
- Pages runs a root `[[path]].js` for every request unless a `_routes.json` narrows it; the fall-through to `ASSETS` makes that work either way.

## `deploy/pages/_headers` (R3)

```
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/*.mp3
  Cache-Control: public, max-age=86400
```

## Same origin (R4)

`index.html` reads `/heart/api/state` and `/front.json`; `front.js` reads `/heart/api/state`, `/ears/api/job/boards`, `/ears/api/job/frame` and `/front.json`. All are written as paths, with no host, so nothing is changed in them.

## Tests (R7)

`test/pages.test.js`: imports the Function by file URL and calls `handle` with `new Request(...)`, a fake `env` and a stub `globalThis.fetch` (restored after). Runs the build with `node tools/pages-build.mjs --src <tmp fixture> --out <tmp out> --link-base https://rack.example` through `spawnSync`; the fixture has `index.html` (`href="/kit/"`, `src="/img/a.png"`, `<video src="/big.mp4">`), `img/a.png`, and a 26 MiB sparse `big.mp4` made with `truncateSync`.

## Previews on the mirror (R8 to R12)

```
dist/pages/
  index.html, front.js, nav.js, front.json      landing copies: /serenade/ and /wizard/ stay local, camera false, snapshot words
  serenade/index.html                           R9: deploy/pages/site/serenade/index.html + the run data inlined
  wizard/index.html                             R8: deploy/pages/site/wizard/index.html + the snapshot and the job inlined
  evidence/wizard-boards-2026-12-04.json        the snapshot, byte for byte; the Function reads it for /ears/api/job/boards
  evidence/wizard-job-2026-12-03.json, evidence/serenade-run-2026-12-03.jsonl   the raw records, linked from the previews
```

### Build (`tools/pages-build.mjs`)

- `--site <dir>`: the preview pages. Default `deploy/pages/site` when `--src` is not given; none with `--src` (the fixture
  tests build the landing page alone, as before). The previews are on ("mirror mode") when a site dir is in use.
- Every `.html`, `.js` and `.css` file in the site dir is an entry (parsed, rewritten, checked for broken links); other
  files are copied. A page link whose folder has an `index.html` in the site dir stays on the mirror, written with its
  trailing `/` (`/wizard` → `/wizard/`). Every other page link goes to `LINK_BASE` as before.
- The data. A page holds `<script type="application/json" id="preview-data" data-preview="wizard|serenade"></script>`;
  the build fills it after rewriting (so the data is never rewritten), with `<` escaped as `\u003c`:
  - `wizard`: `{snapshot: <the boards file, parsed>, job: <the job file, parsed>}`.
  - `serenade`: `{organs: [{board, organ, color, dieAt, timbre}], rules: {runDownSeconds, halfTurn, hysteresis, lowAt,
    wakeGapSeconds}, lines: {notes: {organ: [{at, text}]}, sleep: {organ: {at, text}}, full, low, zero, anyone}}`. Organs and
    numbers come from the JSON block of `.kiro/steering/serenade.md` (`loadRules`); no text is taken from it. Every text
    comes from the jsonl: all notes of each board in file order, the first sleep line of each board, the first line of
    each fixed kind.
- The three evidence files are copied unchanged to `evidence/`.
- Mirror edits to the landing copies, each must match exactly once or the build fails (exit 1) and names it:
  `index.html` "Open the wizard" → "Open the wizard preview"; the board legend gets "On this copy the board row is a
  snapshot from Dec 4, not live." in front; `<h3>Jobs</h3>` → `<h3>Jobs (snapshot from Dec 4)</h3>`. The copied
  `front.json` gets `"camera": false`. The build prints them under "mirror edits".

### Function

- `ALLOW` (proxied) is now `/heart/api/state` only. `/ears/api/job/boards` → `ASSETS.fetch(GET /evidence/wizard-boards-2026-12-04.json)`;
  a 2xx is passed on as `application/json`, `cache-control: no-store`, `x-preview: snapshot`, `nosniff` (HEAD: no body);
  anything else is 503 `{"error":"snapshot missing"}`. `/ears/api/job/frame` → 403. Both are checked before the proxy
  and the blocked prefixes, so the upstream is never called for them.
- The build's own list of routes the Function serves (for the broken-link check) keeps all three paths.

### The previews

- Serenade: the real page's CSS, markup and drawing code; its audio code (`SCALE`, `hz`, `MELODY`, `BASS`, `TIMBRE`,
  `audioStart`, `note`, `tickAudio`, `clickSound`) kept as is, `playVoice` and the WebSocket removed. A local `Heart`
  (the same rules as `server/heart.js`: wind adds `halfTurn`, the spring runs down in `runDownSeconds`, a board sleeps at
  `dieAt` and wakes at `dieAt + hysteresis`, "low" once below `lowAt`) feeds the same `S` the drawing and audio read.
  The wake chain follows `server/heart-server.js`: one board at a time in the `dieAt` order, the next one after
  `wakeGapSeconds` + min(4 s, 35 ms per character of the note). Parts: `fallbackPart` from `server/serenade-ai.js`
  (chord tones on beat 1), and the page says that on the rack each board's agent writes its own part.
  Reduced motion: no typing effect, the dancers and the key stand still.
- Wizard: `web/ears/wizard.html`'s CSS and markup for the header, the board row and the cards; no camera, no concert. The
  walkthrough is five steps written from `tools/workshop.mjs` (job-planner writes the task; job-builder writes `job.py`
  and `test.py`, runs `test.py` on the live frames of board 7's camera, writes `plan.txt`; the workshop starts the job and
  the board says the plan), marked "how it works", then the recorded job, its log lines shown one by one.

## No dates (R13)

- `DATE_EDITS` in `tools/pages-build.mjs`: `[file, from, to]` replacements on the landing copies, applied when present
  (the sources lost their dates in an earlier commit, so zero matches is fine): "The film arrives Dec 4" → "The film is
  coming soon.", "Source code (published Dec 4)" → "Source code (coming soon)" in `index.html`, `front.js`, `nav.js`,
  `front.json` (as a JSON string value). Each applied edit is printed under "mirror edits". They run in every build,
  with or without a site dir.
- The R10 mirror edits drop "Dec 4": the legend says "On this copy the board row is a snapshot of the seven boards, not
  live."; the jobs heading is `<h3>Jobs (snapshot)</h3>`.
- `datesIn(file, text)`: the visible strings of one written file.
  - `.html`: drop comments, `<style>`, and the `preview-data` block; take the string literals of other inline
    `<script>`s; drop the rest of the scripts and the tags, keeping `alt`, `title`, `aria-label`, `placeholder` and
    meta `content` values; decode `&amp;`, `&nbsp;`, `&#NN;`.
  - `.js`: string and template literals, found by a small scanner that skips comments.
  - `.json`: every string value.
  - The pattern: a month (Jan..Dec, short or full, capitalised, optional `.`) next to a day number either way round
    (`Dec 4`, `4 December`), or an ISO date `YYYY-MM-DD`.
- Scanned: every written entry (landing copies and site pages). Not scanned: `evidence/`, the preview data, `functions/`.
  "dates left: none" or the list `file: "match" in "…context…"`; any match is exit 1 after the other lists are printed.
- Previews: the dated words become "a real run", "a real job on board 7", "a snapshot of the seven boards"; the wizard
  tiles say `real (snapshot)`; the job card says "A real job on board 7, built and tested by Kiro." instead of
  `job.recorded`; log lines are shown with their leading `HH:MM(:SS)` removed.
- Test: the wizard script runs in `node:vm` with a stub `document` (elements by id, `createElement`, text nodes), a
  `setTimeout` that queues, and `matchMedia`; after Start every queued timer runs and the text of every element is
  checked with the date and clock patterns.

## Self-contained mirror (R14)

This replaces the link base of the first diagram, rule 4's and rule 5's rewrites, and R10's "every other page link
keeps pointing at the tunnel". `--link-base` is gone; nothing is rewritten to another host.

### Pages the landing links to

| Link | On the mirror | Why |
|---|---|---|
| `/serenade/`, `/wizard` | the previews (R8, R9) | as before |
| `/build/` | copied (`COPY_PAGES`) | static: pictures, models, three.js, no network call |
| `/play/` | copied (`COPY_PAGES`), with `play/concert/` | static: tracks, parts and the concert data |
| `/kiro/` | dropped | it polls `data.json` and `runs/*.json`, which `tools/kiro-index.mjs` writes and git ignores. A snapshot from the tracked logs would show a start date on every run (R13), and 66 of the 160 tracked log files hold dates; it could only pass by editing the recorded logs. |
| `/kit/` | dropped | it needs the rack (recipes run on the boards) |

- A page link is sorted as: `/`; a preview (site folder); a copy page (`build`, `play`, when `<name>/index.html` is in the file list), written `/<name>/`; else it is left as it is and then dropped.
- Drop edits, on the landing copies (`index.html`, `front.js`, `nav.js`), for every link that is not `/`, a preview, a copy page or a file: an HTML `<li>` whose only content is `<a … href="<link>">…</a>` is removed with its line; a JS array entry `['words', '<link>'],` is removed. Each removal is printed under "mirror edits". Whatever is still left is a broken link.
- Copy pages. `<name>/index.html` is an entry; every `.html` or folder link (`href="concert/?c=x"`) and every `.js` file it references is an entry too (recursively), except files under a `vendor/` folder (third-party, copied as they are). Entries are scanned for absolute paths as before (`/nav.js`: the landing copy) and for relative ones: quoted strings that are a relative file path with a known extension, and `href`s that are a relative folder. Each target in the file list (and at most 25 MiB) is copied.
- Runtime paths (`RUNTIME`), read from the scripts. Each rule names its file, the template text it stands for, and how the paths are found:
  - `build/index.html`: `img/3d-case-${b.g}.png`, `img/3d-explode-${b.g}.png` and `stl/lid-${b.g}-${b.organ.toLowerCase()}.stl`, for each `{ g:'G…', organ:'…' }` in its `BOARDS`. (`${src}` and `${h}` are filled from literals the scan already finds: `STEPS` images and `FILES`.)
  - `build/viewer.js`: `'stl/' + name + '.stl'` for each `part('…')` name and `lid-${b.g}-${b.organ}` of its own `BOARDS`.
  - `play/index.html`: `'+k+'.wav'` for each key of its `const v={…}`.
  - `play/concert/index.html`: `../${name}.json`, `../${name}-${m}.mp3` for each `?c=` the play page links, the default name, and each `setSrc('…')` mode.
  - Guard: in each entry, every templated or concatenated path (a `${…}` or `' + x + '` with a known extension) must be one of the rules' templates, or the build fails and names it, so a changed page cannot lose a file silently.
- Aliases (`ALIASES`): `build/stl/lid-G3-light.stl` ← `build/stl/lid-G3-pulse.stl`. The build page's Files list names G3's lid after its organ (light); the model file keeps its old name (pulse), so the link is broken on the tunnel too. The copy is byte for byte, used only while the source has no such file, and printed under "mirror edits".
- A track over 25 MiB in a copy page: skipped, and the line holding its `<div class="c">` card (and its `src`) is removed from the copy.

### Film and source code

- The film is usable when `film` is `https?://` with no "viaboxwarehouse", and `poster` is that too or a site path to a file that is copied. Otherwise the copy's `<div class="film" id="film">…</div>` is removed and the copied `front.json` gets `film: ""`, `poster: ""` (the landing script then never looks for the card); printed as "film card dropped (…)".
- `SOURCE_EDITS`: "Source code (not published yet)" → "Source code (coming soon)" on the landing copies, applied like `DATE_EDITS`.

### Checks

- `viaboxLeft`: every file in the out dir except `functions/` is read as bytes; each match of /viaboxwarehouse/i is listed as `file:line`. "viaboxwarehouse left: none", or the list and exit 1 after the other lists.
- Broken links: every entry (landing, site, copy pages): absolute references as before, relative references against the entry's folder, and the runtime paths.
- Dates left (R13): the entries, and the copied `.json` files a page loads (`play/*.json`). Not `evidence/`, `functions/`, `vendor/`.

### Tests

- The fixture build: `href="/kit/"` is left and listed as broken (no rewrite), the big file is skipped and listed as broken.
- R14: the real build has no "viaboxwarehouse" outside `functions/`; `index.html` and `nav.js` have no `/kit/` or `/kiro/`, the film card is gone and `front.json`'s film is empty while the source's is a site path; the copied `/build/` page's module script runs in `node:vm` with a stub `document`, and every `src` and `href` it writes, every `img`, every viewer `stl/…` path, the import map and `viewer.js` are files on the mirror; every `src` of the copied `/play/`, its `.wav` parts and the concert data and tracks are on the mirror; a fixture with a viaboxwarehouse link exits 1 and lists `file:line`; a fixture `play/` with a sparse 26 MiB track loses that card and keeps the other.

## Undated data (R13a)

- `EVIDENCE` in `tools/pages-build.mjs` maps each published name to its source and a cleaning step:
  `wizard-boards.json` ← `wizard-boards-2026-12-04.json` (job ids lose `-YYYYMMDDTHHMMSSZ`), `wizard-job.json` ←
  `wizard-job-2026-12-03.json` (no `recorded`), `serenade-run.jsonl` ← `serenade-run-2026-12-03.jsonl` (no `at`),
  `rack-state.json` (R15). The preview data is built from the same cleaned values, so the page and the file agree.
- `dataDatesLeft(name, text)`: the raw text, with `DATE_RE`, `/\b\d{8}T\d{4,6}Z?\b/` and `/December/i`; run on every
  written file's name, every written `.json`/`.jsonl` (with `evidence/`; not `functions/`), and each inlined
  `preview-data` block. Listed under "dates left" with the page-text hits.

## Rack status on the mirror (R15)

- Function: `STATE = '/evidence/rack-state.json'`, `BOARDS_FILE = '/evidence/wizard-boards.json'`, both through one
  `fromAssets(request, env, path)` (the old `snapshot`). No `proxy`, no `UPSTREAM`, no token. Frame stays 403 with
  `{"error":"no camera on this mirror"}`.
- `rackState()`: reads the snapshot, checks its organ names against the steering file, and adds `organs` (board, organ,
  colour, `alive` = `real` = the snapshot's `boards[n].real === true`), `chain` (organs by `dieAt`), `log` (first note of
  each organ in chain order from the run, then the run's first "full" line), and `spring` (+ `springWords` when the
  snapshot has no spring: the rules' bound, `max(dieAt)`, as "Spring above 75%"). front.js's `goodState` accepts it;
  with no `at` and no `serverNow` the journal keeps log order and shows no age.
- `MIRROR_EDITS` become `[file, from, to, count]` (exact count, else the build fails), applied in mirror mode:
  - `index.html`: the live line's static text (from the snapshot count), `showLive`'s null and 0 branches (null: keep the
    line; 0 is drawn like any count), "answering" → "awake"; "What the boards are doing right now" ×2 → "What the boards
    do"; the intro sentence; the board legend (whole paragraph); the journal label after its `<h3>`; the journal legend's
    failure clause; R17's film block after `</h1>` and its CSS before `</style>`; `.do a` colour.
  - `front.js`: `'Spring ' + pct + '%'` → `(str(hubState.springWords) || …)`; `'Awake now: '` → `'Awake: '`; the hub,
    wizard, camera and jobs messages → neutral or `''`; `hubmsg` always hidden; the wizard block always the link;
    `'closed'` → `'shut'` and `'not answering'` → `'quiet'` (internal names, every occurrence).
- `COPY_EDITS` on copied pages (`build/index.html`): the "asleep" and two "simulator" phrases.
- `FORBIDDEN` (case-insensitive, "off" as a word): checked on `visibleStrings` of every written `.html`/`.js`/`.json`
  outside `vendor/`, the lines of `.jsonl`, and the string literals of `functions/`. "forbidden words left: none" or
  the list; exit 1.

## The waltz recording (R16)

- `deploy/pages/site/serenade/index.html`: `<audio id="waltz" src="/play/boards-hum-together.mp3" loop preload="none">`.
  On a wind (a user gesture) `audioStart()` makes, once, an `AudioContext` with `createMediaElementSource(audio)` → a
  gain (so the fade works on iOS too, where `audio.volume` is fixed); without Web Audio it uses `audio.volume`. Gain =
  `sqrt(spring)` (full at 100%, fading, 0 at zero), muted by the sound button. `tick()` pauses the audio at zero; the
  next wind calls `play()` again (it resumes where it paused). The oscillator synth (`SCALE`, `hz`, `MELODY`, `BASS`,
  `TIMBRE`, `note`, `tickAudio`, `clickSound`) is removed; the boards' lights still pulse on `fallbackPart`.

## The film (R17)

- Mirror mode: the `<div class="film" id="film">` card is removed (as in R14) and `<div class="video"><iframe …></iframe></div><p class="watch"><a href="https://youtu.be/nQ4aYdPNnnI">Watch on YouTube</a></p>`
  is inserted right after `</h1>`. CSS: `.video { position:relative; aspect-ratio:16/9; width:100% }` and the iframe
  fills it (`position:absolute; inset:0; border:0`). The copied `front.json`: `film` = the YouTube URL, `poster` = "",
  so the landing script's poster card never runs. `_headers` has no CSP, so none is changed.

## The real pages, copied (R18, R19)

This replaces "The previews" above and R16's file path: `deploy/pages/site/` is gone, and with it R8's and R9's
hand-written pages. Mirror mode no longer needs a site dir: it is on for the real build (no `--src`) or with `--site`.

```
web/mystery/serenade/index.html ─┐                         ┌─ deploy/pages/copies/serenade-engine.js  (+ Heart, fallbackPart from server/)
                                 ├─ PAGE_COPIES edits ─────┤  deploy/pages/copies/serenade-audio.js
web/ears/wizard.html ────────────┘  (exact counts)         └─ deploy/pages/copies/wizard-standin.js
        → rewriteText → fillData (preview-data) → dist/pages/serenade/index.html, dist/pages/wizard/index.html
```

- `PAGE_COPIES` in `tools/pages-build.mjs`: `{out, src, data, edits}`. Each edit is `[from, to, count]` (the build fails
  and names it unless `from` is in the page exactly `count` times) or `{span: [start, end], to}` (both markers once; the
  text from `start` through `end` is replaced). The sources are read, never written. The copies are entries like the
  landing copies: rewritten, filled with `preview-data`, checked for broken links, dates, forbidden words and
  viaboxwarehouse. `/serenade/` and `/wizard` links stay on the mirror because these outputs exist.
- `serverSource(file, head)`: the text of `export <head>…` up to its matching `}`, without `export `, byte for byte
  (`class Heart ` in `server/heart.js`, `function fallbackPart(` in `server/serenade-ai.js`). It replaces
  `/*HEART*/` and `/*FALLBACK_PART*/` in the engine.

### `/serenade/` (R18)

- Transport: `ws = new WebSocket(…'/heart/ws')` → `ws = new LocalHeart()`. `LocalHeart` has `readyState 1`, `send()`,
  `onmessage`, `onclose` (never called). Its clock is one `setInterval` of 100 ms that catches up in 100 ms steps (at
  most 10 minutes), so a throttled tab and the tests see the same run. Each step is the hub's clock: the spring is held
  while a board is waking (`heart.t = t`), else `heart.tick(t)`; the events: wind (first wind after 10 minutes, or the
  first ever: "anyone"), sleep (an awake board's sleep line from the run), low and zero ("full" re-armed); then
  `wakeNext`. State goes to the page at most every 250 ms and at once after a wind; a `say` at once. Entries carry
  `seq` (an order number) where the hub sends `at`; the page's three `e.at` reads become `e.seq` (R13a: no time in the
  copy). Winds are not rate-limited: the hub's bucket shares one spring between viewers; here there is one.
- `preview-data` (serenade) gains `real`: the boards real in the rack snapshot.
- Audio: the real page's block from `// ---------- audio:` through the `#sound` handler becomes
  `serenade-audio.js` (R16's code: the `<audio id="waltz">` track, gain = sqrt(spring), pause at zero, "♪ sound muted";
  `clickSound` and `playVoice` do nothing; `A` is `null`, so `draw()` pulses the lights on the page clock). It wraps
  `ws.onmessage` so the volume follows each state.
- Words: the footer (static and the template) says the box plays in the visitor's browser with our waltz recording
  and no voice, the notes are replayed from a real run, and the real boards are real in a snapshot; the tile title
  likewise; "fall asleep again" → "go back to sleep"; the journal panel gets one small line, "Written by each board's
  Kiro agent in a real run. The record." Above 860 px the journal's max-height gives that line's 28 px back
  (`calc(52vh - 28px)`, added after the real stylesheet), so the three panels still end above the stage's bottom.
- Controls: Enter or Space on the key winds once (keyboard repeat keeps winding). The header gets
  `<a class="job" id="job" href="/wizard/">Give a board a job</a>` before the sound button, styled like it in gold.

### `/wizard/` (R19)

- The page's six `fetch(` become `standIn(` (`wizard-standin.js`, a global defined before the page script). The speech
  button stays hidden (`SR = null`): browser speech recognition sends audio to a service.
- The stand-in answers from `preview-data` (wizard: `{snapshot, job}`, as before), with the workshop's shapes:
  `boards`; `status` (G7: the snapshot's running job and the recorded log in full, until Start); `draft` (600 ms; G7:
  `{task: {what: the visitor's words, how: how job-planner works, steps: how job-builder works}}`; other boards: 409 with
  "This copy has one recorded job, on G7. Pick G7 to see it replayed."); `build` (G7: building for 6 steps × 1.6 s, its
  build log a walkthrough marked "How it works on the rack (this copy builds nothing)", then the recorded job: running,
  its plan, a log line every 1.4 s, clock times removed); `log`; `stop`; `concert` (GET: no board; POST: 403 "The concert
  plays with the boards in the owner's room. This copy does not start it."); `stream` and `frame`: 403.
- Words: the board legend becomes the snapshot legend (with its link); tiles say `real (snapshot)`; a "Preview." line
  under the intro says it replays one real job recorded on board 7 (link to the record) and sends the words nowhere;
  the failure words of the concert, workshop and camera messages are neutral; the concert link `./` (the hub's concert
  page) → `/play/`; the camera's `alt` says there are no frames on this copy.

### Tests

- R12 and R16's checks of the hand-written sources now read the fragments in `deploy/pages/copies/`.
- R16's run: the spring is held while the seven wake (about 7 s each), so the last wait before zero is 120 s, not 70 s.
- R13's wizard run uses the copy: draft, Start, every timer for 60 s of page time, `fetch` throwing.

## Only our own waltz on /play/ (R20)

- `BOX_FILES` (the §5.2 list for `web/mystery/play/`) and `OWN_TRACKS` (§5.1's) are constants in `pages-build.mjs`,
  exported for the test, which checks them against THIRD_PARTY.md, so the list cannot drift from the notice silently.
- Never copied: `decide` (absolute references) and `want` (relative and runtime paths) skip an excluded file; `want`
  records it as a hit.
- Copied pages, in every build: `dropBoxCards` drops each one-line `<div class="c">…</div>` card that names an excluded
  file, before its relative references are read (so `concert/?c=crew-concert` is never queued).
- Real build only (`BOX_EDITS`, exact through `applyEdits`): `/play/`'s subtitle, "The same crew run", and the span from
  `<div id="parts"></div>` through its script (the `.wav` parts) → `</div>` (the `.w` wrapper's close); `/play/concert/`'s
  default `crew-concert` → `crew-concert-waltz` and its two "box's tune" phrases → "the waltz" (the waltz concert's ears
  heard our waltz: `data/play/crew-concert-waltz.log`).
- Runtime paths (R14's `RUNTIME`) are now read from the written copy, not the source, so a script the copy removed
  builds nothing and the concert's default is the copy's.
- The check: every written file name, every line of every text file (also `functions/` and `evidence/`) for the
  excluded names (not inside a longer name: `crew-concert.json` never matches `crew-concert-waltz.json`), and the R15
  visitor text for the recording's words. Printed as "box recordings left (R20)"; any hit exits 1.


## How it works on `/wizard/` (R28)

- Static markup at the end of `<main>` (`<section id="how">`), no script: the step logic (`show()`) only hides
  `#s1`..`#s4`, so the section is always there. The top link is a `.howlink` line under the preview note.
- Cards are `.hw` (the `.task` panel with a 4 px top edge in `--g7: #c45bff`); the two camera cards are a `.pair` grid,
  one column under 560 px, two above. Images are `width:100%; height:auto` with their real `width`/`height`
  attributes, so the space is kept before they load. The program excerpt is `pre.code`: one line per line from 720 px,
  wrapped below it, so nothing scrolls sideways at 390 px. The board's line is `.speaks` (VT323, gold).
- Words that R15's check refuses ("closed", "off") are avoided in the joining sentences: "the flap was shut", "does
  not make it speak".
- Build: no new code. A page of its own already brings the files beside its `index.html`; the pictures are named by
  absolute path (`/wizard/how/…`), so the broken-links check covers them.
- Tests: the section's place and its headings, the board line and the excerpt; each picture in the output byte for byte,
  named once, with alt, width, height and `loading="lazy"`; no date, clock time, host, R15 word, failure word or other
  assistant in the section, and no host on the page.
