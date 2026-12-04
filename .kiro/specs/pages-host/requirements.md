# Pages host: requirements

A Cloudflare Pages copy of the landing page only (the owner, Dec 4: "just the landing page"). The landing page is `/`:
`web/mystery/index.html` with `front.js`, `nav.js`, `front.json` and the files they load. Every other page stays on the
tunnel only (`https://kiro.viaboxwarehouse.com`, the hub on :8190). The rack, Kiro CLI and the speaker stay on this
machine. Pages serves static files (at most 25 MiB per file, 20,000 files) and Pages Functions under `functions/`.
Notation: EARS.

1. **R1 The build.** `tools/pages-build.mjs` shall wipe `dist/pages/` and then write into it only the landing page and what it loads.
   - It shall copy `web/mystery/index.html` to `dist/pages/index.html`, and every same-origin file that `index.html`, `front.js` and `nav.js` load as an asset (scripts, styles, fonts, images in `src=`, CSS `url(...)`, image `href`s such as `/build/img/*.png`). It shall find them by parsing those three files, not from a fixed list. It shall always copy `web/mystery/front.json`, even when git does not track it.
   - In the copied `index.html`, `front.js` and `nav.js` only (never in the sources), it shall rewrite every same-origin link to another page (`/build/`, `/kit/`, `/play/`, `/kiro/`, `/serenade/`, `/wizard`, and any other path that is not a copied file or an anchor) to `${LINK_BASE}<path>`. `LINK_BASE` comes from `--link-base` (default `https://kiro.viaboxwarehouse.com`). It shall do the same for string values in the copied `front.json` that are site paths to files not copied (for example the film).
   - When a file is larger than 25 MiB, it shall skip that file and list it with its size.
   - It shall print the totals (files, bytes, skipped) and the list of rewritten links.
   - It shall copy `deploy/pages/functions/` and `deploy/pages/_headers` into `dist/pages/`.
   - When `--src <dir>` is given, it shall read the file list by walking that directory instead of asking git. When `--out <dir>` is given, it shall write there instead of `dist/pages/`.
2. **R2 The read-only Function.** (R11 replaces the proxy of the two `/ears/api/job/` routes.) `deploy/pages/functions/[[path]].js` shall pass a short allow-list of read-only calls to the upstream, `env.UPSTREAM` (default `https://kiro.viaboxwarehouse.com`).
   - When the method is GET or HEAD and the path is exactly `/heart/api/state`, `/ears/api/job/boards` or `/ears/api/job/frame`, it shall fetch the same path and query string from the upstream.
   - When the method is GET or HEAD and the path is any other path under `/heart/`, `/ears/`, `/strip/`, `/minds/`, `/kit/api/` or `/brain/`, it shall answer 403 with `{"error":"read-only mirror: run it on the rack"}`.
   - When the method is not GET or HEAD, on any path, it shall answer 405.
   - For any other path, it shall answer with the static file (`env.ASSETS.fetch(request)`), so 404 pages still work.
   - If `env.UPSTREAM_HEADER` and `env.UPSTREAM_TOKEN` are both set, it shall add that header with that value to the upstream request. It shall never log the token or put it in a response.
   - If the upstream fails, answers 5xx or a redirect, or takes longer than 5 s, it shall answer 503 with `{"error":"rack offline","offline":true}`.
   - It shall copy only `content-type` and `cache-control` from the upstream response, and add `cache-control: no-store` when the upstream sent none.
3. **R3 Headers.** `deploy/pages/_headers` shall give `/*` the headers `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`, and `*.mp3` the header `Cache-Control: public, max-age=86400`.
4. **R4 Same origin.** `web/mystery/index.html` and `web/mystery/front.js` shall call the three routes of R2 relative to the origin, with no host written in. They shall be changed only if they write a host in, and then with the smallest fix.
5. **R5 Broken links.** The build shall print a "broken links" list: each same-origin `src` or asset reference left in the copied files that points to no file in `dist/pages/` and is not served by the Function (R2). For the real landing page the list shall be empty.
6. **R6 Script.** `npm run pages:build` shall run the build. No dependency shall be added.
7. **R7 Tests.** `test/pages.test.js` shall check R1, R2 and R5 with no network and no server.
   - The Function, imported and called with fake requests, a fake `env` and a stub `fetch` on `globalThis`: GET `/heart/api/state` is passed on, with the header when it is set; POST `/heart/api/state` is 405; GET `/strip/api/map` is 403; GET `/ears/api/job/draft` is 403; an unknown path goes to `ASSETS`; a throwing upstream is 503 with `offline: true`; the token is in no response body or header.
   - The build, run on a small fixture directory (`--src`) into a temp directory (`--out`): it skips a sparse file larger than 25 MiB, copies `functions/`, rewrites the fixture page's `href="/kit/"` to the link base and leaves its own asset `src` as it is.

## Previews on the mirror (the owner, Dec 4)

"instead of saying wizard is closed to visitor just show a preview, not linked to my boards, just overall same with board
status, just show preview, wind the box should play the waltz and its version of the synth, no need for the boards
voiceover, just let it be in writing, as kiro agents talk".

The mirror gets two preview pages that run only in the visitor's browser and never reach the rack. The real pages on the
tunnel do not change: no file under `web/` and no server code is edited. R2's proxy of `/ears/api/job/boards` and
`/ears/api/job/frame` is replaced by R11.

8. **R8 Preview wizard** at `/wizard/` (source `deploy/pages/site/wizard/index.html`).
   - It shall look like `web/ears/wizard.html` (title, words, colours, the board row G1..G7 in one straight row) and shall make no network call (no `fetch`, `WebSocket`, `XMLHttpRequest` or `EventSource`; nothing under `/ears/` or `/heart/`).
   - At the top it shall say: "Preview. The real wizard runs on the seven boards in the owner's room."
   - The board row shall show the seven boards with organ, colour and status from `docs/evidence/wizard-boards-2026-12-04.json`, copied into the build unchanged, and shall say it is a snapshot from Dec 4.
   - When the visitor types a job and presses Start, it shall play a written walkthrough (planner reads the need → builder writes `job.py` and `test.py` → tests on the camera → plan sentence → the job runs), then the real recorded job from `docs/evidence/wizard-job-2026-12-03.json` (need, plan, log lines), labelled as a real run on board 7. It shall say that the preview replays this recorded job and that the visitor's words are not sent anywhere.
9. **R9 Preview wind-the-box** at `/serenade/` (source `deploy/pages/site/serenade/index.html`).
   - It shall look like `web/mystery/serenade/index.html` (the key, the spring, the seven boards in a row, the notes panel, colours, fonts), and shall never open `/heart/ws` nor fetch `/tts/` (no `fetch`, `WebSocket`, `XMLHttpRequest` or `EventSource` at all).
   - When the key is wound (pointer, touch or keyboard), it shall start the waltz from that page's browser synth (its `MELODY`, `audioStart`, `tickAudio` and the boards' parts) and run a local spring: the spring winds up, the boards wake one at a time in the order heart, light, voice, lights, memory, eyes, ears (about one every 6 to 7 s), the music thins as the spring runs down, the boards fall asleep in reverse with their sleep lines, and "Please. Wind me." appears when it is low.
   - It shall play no voice audio. Every board line it shows shall be a text from `docs/evidence/serenade-run-2026-12-03.jsonl` of the same board and kind (a note when a board wakes, its sleep line when it sleeps, "full" when all seven are awake, "low", "zero", "anyone"). The notes panel shall say "Written by each board's Kiro agent in a real run on Dec 3."
   - It shall respect `prefers-reduced-motion`, work on a 390 px wide phone and by keyboard, and start sound only after a user gesture.
10. **R10 The landing page on the mirror.** In the copies only (`pages-build.mjs`), when the previews are built:
    - links to `/serenade/` and `/wizard` shall point to the mirror's own `/serenade/` and `/wizard/`; every other page link keeps pointing at the tunnel;
    - the wizard block shall never say "The wizard is closed to visitors right now.": the board row reads `/ears/api/job/boards`, which the Function answers with the snapshot (R11); the block shall say the row is a snapshot from Dec 4, and its link shall say it opens a preview;
    - the copied `front.json` shall have `"camera": false`;
    - `/heart/api/state` stays proxied, read-only.
11. **R11 The Function on the mirror.**
    - When the path is `/ears/api/job/boards` (GET or HEAD), it shall answer 200 with the static snapshot (`/evidence/wizard-boards-2026-12-04.json` from `ASSETS`) and the header `x-preview: snapshot`, and shall never call the upstream. If the snapshot cannot be read, it shall answer 503 `{"error":"snapshot missing"}`.
    - When the path is `/ears/api/job/frame`, it shall answer 403 `{"error":"the camera is off on this mirror"}` and never call the upstream.
    - Everything else is as in R2.
12. **R12 Tests** in `test/pages.test.js`, with no network and no server:
    - the preview pages contain no `/heart/ws`, no `/tts/`, no `/ears/` and no network call;
    - every board line in the built serenade preview's data equals a text of the same board and kind in the jsonl;
    - the real landing page, built into a temp dir, links `/serenade/` and `/wizard/` locally and the other pages to the tunnel, carries the snapshot words, and its `front.json` has `camera: false`;
    - the Function serves the snapshot (with `x-preview: snapshot`) for boards, never 401 or 403 (the only answers that make `front.js` say "closed"), and 403 for frame, with no upstream call.

## No dates on the mirror (the owner, Dec 4)

"remove mention of dates played Dec 2". This replaces the dated words of R8, R9 and R10 ("a snapshot from Dec 4",
"a real run on Dec 3", "recorded on board 7 on Dec 3").

13. **R13 No dates a visitor can read** on the mirror (`dist/pages/` after `npm run pages:build`): no "Dec 2", "Dec 3", "Dec 4", "December", `2026-12-..`, weekday names, or clock times shown as when something was played, recorded or will arrive.
    - Preview pages (`deploy/pages/site/**`): the recorded material is labelled without dates ("Written by each board's Kiro agent in a real run.", "a real job on board 7", "a snapshot of the seven boards"). The data may keep its timestamps (the inlined data, the `evidence/` files), but the page shall not show them: no `recorded` text from the job file, no clock time at the start of a log line, nothing rendered from `at`.
    - Landing copies (`pages-build.mjs`, on the copies only, never the sources): "The film arrives Dec 4" → "The film is coming soon."; "Source code (published Dec 4)" → "Source code (coming soon)" (also in `nav.js` and `front.js` when present). Any other visible date in the copied `index.html`, `front.js`, `nav.js`, `front.json` likewise. The mirror edits of R10 carry no date.
    - The build shall print a "dates left" check: it scans the visible text of every copied `.html` (text, and the `alt`, `title`, `aria-label`, `placeholder` and meta `content` attributes, and the string literals of inline scripts) and the string literals of every copied `.js` and string values of every copied `.json`, for month names (Jan..Dec, full or short) next to a day number and for ISO dates. When any remain, it shall list them and fail (exit 1). The `evidence/` records, the inlined preview data and `functions/` are data, not page text, and are not scanned.
    - Tests in `test/pages.test.js`, with no network and no server: the real build has no such date in its visible text (and no weekday name, "December" or clock time); the wizard preview, run in a stub page, shows no date or clock time after Start; a fixture page with "Dec 4" fails the build and is listed.

## Self-contained mirror (the owner, Dec 4)

"all links need to never link to a viaboxwarehouse.com link", and "build one links to viaboxwarehouse, it need be
rebuilt for pages.dev". This replaces the link base of R1 and R10: no link on the mirror goes to the tunnel.

14. **R14 Nothing a visitor's browser sees or loads on the mirror points at viaboxwarehouse.com.** No `href`, `src`, `poster`, CSS `url()`, `fetch`, WebSocket or text URL in `dist/pages` (except `functions/`) contains "viaboxwarehouse". The mirror is self-contained.
    - The build shall no longer rewrite any link to the tunnel (`--link-base` is removed). For each page the landing page links to, `pages-build.mjs` decides:
      - `/serenade/`, `/wizard/`: the previews (R8, R9).
      - `/play/`: copied with every track and part it loads, and the concert page it links (`concert/?c=…`) with the data and tracks that page builds at runtime. A track over 25 MiB is skipped and its card is dropped from the copy.
      - `/build/` ("Build one"): copied, never dropped, with every image, model, script and download it loads or links, including the paths its scripts build at runtime (`src="${src}"`, `href="${h}"`, `img/3d-case-${b.g}.png`, `'stl/' + name + '.stl'`, …), found by reading those scripts. A link to a page that needs the rack, or to viaboxwarehouse, points at the mirror's own copy or preview, or becomes plain text. A live call is replaced by a static snapshot from tracked files. It shall render fully with no broken links.
      - `/kiro/`: copied if it works from static files; if it needs live data, a static snapshot from tracked files, or its button is dropped. Never a broken page.
      - `/kit/` and every other page that needs the rack: its button (`<li>`) and its nav entry are dropped from the copies.
    - The film card: while `front.json`'s `film` is not an http(s) URL away from viaboxwarehouse (with a poster that is one too, or a file on the mirror), the film card is dropped from the copied `index.html` and `film` and `poster` are emptied in the copied `front.json`.
    - The source-code button stays "Source code (coming soon)", not a link, while `front.json`'s `repo` is empty.
    - The Function's upstream for `/heart/api/state` is not a link and may stay; no page shall show it.
    - Copied pages get the R13 "dates left" check and the R14 check, for every page and file they link or load.
    - The build shall fail (exit 1) when any written file outside `functions/` contains "viaboxwarehouse", listing each file and line. The broken-links check shall cover every copied page, including the paths its scripts build.
    - Tests in `test/pages.test.js`, with no network and no server: the real build has "viaboxwarehouse" in no file except under `functions/`; a fixture page with such a link fails the build and is listed; the dropped buttons and nav entries are gone from the copies; the copied `/build/` page, run in a stub page, links and loads only files on the mirror; every track and part of the copied `/play/` is on the mirror; a track over 25 MiB loses its card.

## Dates in data and file names (the owner, Dec 4)

The previous run left dates a visitor can reach: the evidence file names (`/evidence/wizard-boards-2026-12-04.json`) and
the job record's `recorded` field. This extends R13 and replaces its "the data may keep its timestamps".

13a. **R13a** In the copies only (`pages-build.mjs`; `docs/evidence/*` is never edited):
    - the evidence files are published undated: `/evidence/wizard-boards.json`, `/evidence/wizard-job.json`, `/evidence/serenade-run.jsonl` (and `/evidence/rack-state.json`, R15). The previews and the Function use these names.
    - the copied job record has no `recorded` field; a job `id` loses its `YYYYMMDDTHHMMSSZ` part; the copied run has no `at` (no page orders by it: the run is in order, and the previews keep its order). The inlined preview data is the same as the published files.
    - the R13 check also covers every written file name and the raw text of every copied `.json`/`.jsonl` and of the inlined preview data: no month-plus-day, no ISO date (`YYYY-MM-DD` or `YYYYMMDDTHHMM…`), no "December". Numeric epoch-ms fields are allowed. Any hit is listed and exits 1.
    - R14 stays: no "viaboxwarehouse" anywhere outside `functions/` (and, after R15, none inside it either).

## The rack never looks broken on the mirror (the owner, Dec 4)

"i said on the rack status bro dont say unavailble or shit like that. and i said the wind need be the waltz with the
music synth created". Then: "youtube video on top https://youtu.be/NaiLgnlj2S4". R15 replaces R2's proxy and R10's
"`/heart/api/state` stays proxied".

15. **R15 No failure wording about the rack.** On pages.dev nobody can reach the rack.
    - The Function answers GET/HEAD `/heart/api/state` with the static `/evidence/rack-state.json` from `ASSETS` (header `x-preview: snapshot`; 503 `{"error":"snapshot missing"}` if it cannot be read). The upstream proxy is removed: no `UPSTREAM`, no token, no request to any other host.
    - `evidence/rack-state.json` is built from `docs/evidence/rack-state-snapshot.json`: its `boards`, `plays` and `snapshot` unchanged, plus what the landing page needs to draw it (`organs` with the steering colours and `alive` = that board is real in the snapshot, `chain` = the wake order, `log` = the first note of each board in wake order from `docs/evidence/serenade-run-2026-12-03.jsonl`, then its "full" line, no `at`, no `serverNow`). The spring: the snapshot's `spring` when it has one; otherwise the lower bound the rules give (all seven awake means the spring is above the ears' sleep level, 75%), shown as "Spring above 75%".
    - Landing copies: the live line reads "N of 7 boards awake on the rack" (N from the snapshot), written into the copy and styled as the normal live line. "What the boards are doing right now" (jump link and heading) → "What the boards do". The section shows the spring, the boards awake and the plays count from the snapshot. "What the boards are writing" shows the run's notes with each writing board's name (front.js's journal rendering), labelled "Written by each board's Kiro agent in a real run.", no times. The board legend says only what "real" means and that the row is a snapshot. The journal legend drops its failure clause ("The agents think with Kiro; if a Kiro call fails, … built-in line."), keeping "written by that board's Kiro agent for the next board" and the fixed-line and spoken definitions. The intro says "Or give a board a job in the wizard." with a link to the wizard preview.
    - Error-path messages in the copies (`index.html`'s live line, `front.js`'s hub, wizard, camera and jobs messages, the Function's answers) are neutral or empty; internal state names that a scan would read as text (`'closed'`, `'not answering'`) are renamed consistently in the `front.js` copy.
    - The build fails (exit 1), listing each hit, if any of these remain (case-insensitive) in the visitor text of a written file (the R13 scan: HTML text and attributes, script string literals, JSON strings; plus `.jsonl` lines and the Function's strings; not `vendor/`): "unavailable", "asleep", "off" (a word), "not answering", "offline", "closed", "simulator", "rack is off", "right now", "hub is not answering", "if a Kiro call fails".
    - Copied `/build/`: "They fall asleep in reverse" and its two "simulator" phrases are reworded on the copy.
16. **R16 The wind-the-box preview plays our synthesized waltz recording** (replaces R9's browser synth).
    - The preview plays `/play/boards-hum-together.mp3` (our A-minor music-box waltz with the boards humming, made by our own synth; copied into the build). Winding starts it (only after the user gesture); it loops while the spring is up; its volume follows the spring (full when wound, fading as it runs down, silent at zero); it pauses at zero and resumes on the next wind. The sound button mutes it.
    - No oscillator waltz (`createOscillator`, `MELODY`, `tickAudio`), no `box.wav`, and no track made from the real box recording (THIRD_PARTY.md §5.2).
17. **R17 The film on top.** On the mirror's landing copy the first block under the `<h1>` is a responsive 16:9 `<iframe src="https://www.youtube-nocookie.com/embed/NaiLgnlj2S4" title="Serenade for the Abandoned, the film" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy">`, followed by a plain link "Watch on YouTube" to `https://youtu.be/NaiLgnlj2S4`. It replaces the film card (dropped). The copied `front.json` has `film: "https://youtu.be/NaiLgnlj2S4"`, `poster: ""`. Works at 390 px and by keyboard. `_headers` has no CSP; if one is added, it must allow `https://www.youtube-nocookie.com` in `frame-src`.
17a. **R17a Tests** (numbered R18 until the owner's R18 below) in `test/pages.test.js`, no network, no server: the Function serves the state snapshot (byte for byte, `x-preview: snapshot`) and never calls `fetch`, whatever the env; its source has no `fetch(` but `ASSETS.fetch(` and no "viaboxwarehouse"; the built state keeps the snapshot's `boards` and `plays` and front.js's rules read it as a good state with seven awake and the journal in wake order; the forbidden words are absent from the built output and a fixture with one fails the build; the serenade preview references `boards-hum-together.mp3` and has no oscillator waltz and no `box.wav`; the built `index.html`'s first block after the `<h1>` is the iframe with video id `NaiLgnlj2S4`; no dated file name and no date in the raw data files.

## The demo is the page we built (the owner, Dec 4)

"the demo is basically https://serenade-for-the-abandoned.pages.dev/serenade/ it needs to match what we built., along
this is the wizard needs be added". R18 replaces R9's hand-written look-alike (and R16's file path); R19 replaces R8's.

18. **R18 `/serenade/` is a copy of the real page.** `tools/pages-build.mjs` shall build `/serenade/index.html` from `web/mystery/serenade/index.html` (never edited), keeping its markup, styles, layout, elements, words, key, spring gauge, board tiles, lamps, journal, controls and drawing code byte for byte where possible. It replaces only:
    - the transport: `new WebSocket(…/heart/ws)` becomes a local engine in the page that the page's own wind control drives (`send({type:'wind'})`) and that hands the page's own `onmessage` handler the hub's message shapes (`{type:'state', spring, turns, dead, waltz, organs:[{board, organ, color, timbre, alive, eligible, real, part}], plays, chain, log, …}` and `{type:'say', kind, from, text, voice}`). The engine runs the hub's rules: `Heart` from `server/heart.js` and `fallbackPart` from `server/serenade-ai.js`, copied in by the build; the steering file's numbers (wake order by `dieAt`, `runDownSeconds`, `halfTurn`, `hysteresis`, `lowAt`, `wakeGapSeconds`); the wake chain of `server/heart-server.js` (one board at a time, the next after `wakeGapSeconds` + min(4 s, 35 ms a character), the spring held while a board is waking, "full" once per wind, "Is anyone there?" on the first wind after rest). Every board line comes from the recorded run (`/evidence/serenade-run.jsonl`, as in R9). The boards real in the rack snapshot are shown as real.
    - the audio: our waltz recording (R16), no `/tts/` voice, no oscillator synth.
    - the words R13, R14 and R15 forbid, and the claims a static copy cannot make ("answering now", "one shared music box"): reworded on the copy, each edit exact (the build fails if one does not match).
    - The page labels the notes as written by each board's Kiro agent in a real run, and says it plays in the visitor's browser.
    - The hand-written `deploy/pages/site/serenade/index.html` (R9) is removed.
19. **R19 The wizard on the demo.**
    - `/serenade/` shall have a clear "Give a board a job" link to `/wizard/` in its header, next to the sound button, in the same pill style.
    - `/wizard/` shall be built from `web/ears/wizard.html` (never edited), keeping its markup, styles and script, with its calls to the workshop (`api/job/…`) answered by a local stand-in in the page, so it makes no network call (no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` or speech service). The stand-in answers with the workshop's shapes (`tools/workshop.mjs`): the board row from the snapshot (`/evidence/wizard-boards.json`, tiles marked "(snapshot)"), a task that is the walkthrough of how job-planner and job-builder work (labelled as such, never as Kiro's answer), a build whose log walks through job-builder's steps, then the real job recorded on board 7 (`/evidence/wizard-job.json`: its plan and its log lines, without clock times) replayed line by line. Boards other than G7 get a plain answer that this copy has one recorded job, on G7. The camera and the concert are not run; their words are neutral (R15).
    - The page says it replays one real job recorded on board 7 and that the visitor's words are not sent anywhere.
    - The hand-written `deploy/pages/site/wizard/index.html` (R8) is removed.
19a. **R19a Tests** (numbered R20 until the owner's R20 below) in `test/pages.test.js`, no network, no server: every element id of `web/mystery/serenade/index.html` is in the built `/serenade/`, its `<style>` lines and drawing code are there byte for byte, with the server's `Heart` and `fallbackPart`; it has no `/heart/ws`, no `WebSocket`, no `/tts/`; a scripted run of the engine wakes the seven boards in the steering order and puts them to sleep in reverse, with lines from the run only; `/serenade/` links `/wizard/`; every element id of `web/ears/wizard.html` is in the built `/wizard/`, which has no network call in its text and, run in a stub page with a `fetch` that throws, makes none through draft, Start and the replay, shows the recorded log without clock times and no date.

## Only our own waltz on /play/ (the owner, Dec 4)

"go": drop every music-box-recording track from the pages.dev mirror and keep only our own waltz recordings. The box's
tune is not identified, so its copyright is not cleared (THIRD_PARTY.md §5.2). This narrows R14's "/play/: copied with
every track and part it loads".

20. **R20 No track made from the real music box.** In `tools/pages-build.mjs` (copies only; `web/**` is never edited):
    - The mirror shall never hold a file made from the real music box, as listed in THIRD_PARTY.md §5.2 for
      `web/mystery/play/`: `box.wav`, `call-and-answer.wav`, `eyes.wav`, `heart.wav`, `light.wav`, `lights.wav`,
      `voice.wav`, `together.wav`, `boards-hum-your-box.mp3`, `hum-along-along.mp3`, `hum-along-4min-along.mp3`,
      `concert-3min-along.mp3`, `crew-concert-along.mp3`, `hum-along-choir.mp3`, `hum-along-4min-choir.mp3`,
      `crew-concert-choir.mp3`, `concert-3min-choir.mp3`, `crew-concert.json`, and the old page `index.html.bak-loop`.
      `/play/` keeps only the files §5.1 lists as made from our waltz: `waltz-steady.mp3`, `boards-hum-together.mp3`,
      `boards-dreaming.mp3`, `crew-concert-waltz-along.mp3`, `crew-concert-waltz-choir.mp3`, `crew-concert-waltz.json`.
    - In the copied `/play/` page, each card that plays or links an excluded file is dropped, and so are the parts list
      and its script (the `.wav` parts). The subtitle about "the music box recording" and MusicGen becomes a line about
      our waltz; "The same crew run" (the dropped card's crew) becomes "A Kiro Crew run". In the copied `/play/concert/`
      page the default concert is `crew-concert-waltz`, and "the box's tune" becomes "the waltz". Each edit is exact (the
      build fails if one does not match). No broken player or link.
    - The build shall fail (exit 1), listing each hit under "box recordings left (R20)", when a written file has an
      excluded name, a written text file names one, a path a copied script builds is one, or the visitor text says
      "music box recording", "your box", "your recording", "the box's tune/melody/notes", "audio.m4a" or "MusicGen".
    - Tests in `test/pages.test.js`, no network, no server: the build's list equals the files §5.2 lists in
      `web/mystery/play/` and its kept list equals §5.1's; the real build writes no excluded file and names none, and
      `/play/` holds exactly our waltz files and its two pages; the copied `/play/` shows only our waltz's cards with no
      word about the recording; the copied concert page, run in a stub page, loads `crew-concert-waltz` and names the
      waltz; in a fixture a box card is dropped and its file not copied, and a reference left outside a card fails the
      build and is listed.

## The serenade plays the concert as it plays now (the owner, Dec 4)

"the serenade https://serenade-for-the-abandoned.pages.dev/serenade/ can you maatch how the concert plays now, with the
mcp servers and so on, you do it please not kiro". Then: "in fact we can go as far as allow to select the different
instruments per board, and feel as we got, and show boards lights on the serenade, and allow the gpu 3060 to create the
tunes live, and allow different music box waltz (in addition the one created)". Then: "as people use the wind me, they
can record their own tunes, and these get saved, and can be played from hear them … each play is different".

Written directly by another AI coding assistant at the owner's word ("you do it please not kiro"), not by a Kiro CLI run. R21 replaces
R16 and R18 (the copy of the Dec 1 page with the waltz track); R19's link, R13, R14, R15 and R20 stay.

21. **R21 `/serenade/` is the concert.** The mirror's page is `deploy/pages/serenade/index.html`, taken as it is (its
    data tag filled like before). It keeps the real page's look, its eight ids (`c`, `wind`, `g`, `gl`, `journal`,
    `boards`, `foot`, `sound`) and the "Give a board a job" link.
    - When the key is wound (pointer, touch, Enter or Space) the spring winds in one go and a concert of the real
      concert engine (`tools/concert_engine.py`) plays: the sound in pieces of four seconds, the seven boards in a row
      with their lamps at the levels the engine gave them, and the engine's own events in words (the ears listening,
      key and beat found, the phrase known, each section and who plays, the boards slowing with the box, the last chord).
    - The spring gauge is the life the box has left. The boards wake in the steering order with notes from the recorded
      run (`/evidence/serenade-run.jsonl`), and go back to sleep in reverse after the last chord, with the run's lines.
    - The page says how it works now: a microphone, AI ears, neural instruments on an RTX 3060, one sense and one Kiro
      agent per board, each agent's own tool on the `organs` MCP server, a Kiro agent that writes the arrangement.
    - It makes no call to the rack's routes (`/heart/`, `/ears/`, `/strip/`, `/minds/`), names no other host in its text
      but its fonts, builds no date, and uses no oscillator tune and nothing made from the real box (R20).
22. **R22 Live when the room answers, recorded otherwise.**
    - `deploy/pages/serenade/live.json` is `{"api": ""}` or `{"api": "https://<one host>"}`: the public address of the
      concert gateway (`tools/concert-gate.mjs`), never a viaboxwarehouse name.
    - When the gateway answers `hello` with `live: true`, the visitor chooses the tune, an instrument for each of the
      six playing boards and a feel (a sentence the `concert-feel` Kiro agent turns into the arrangement), and the
      RTX 3060 makes that concert as they listen. The gateway serves only the concert (`/api/concert/…`), one render at
      a time, with limits per visitor and per day, and never while the owner's own concert is on.
    - When it does not answer, is busy or fails before any sound, the page plays a recorded run of the same engine on
      that tune (`deploy/pages/serenade/runs/<tune>.json` and its pieces), with no failure wording (R15).
    - The tunes are our waltz and four public-domain tunes (Brahms's Lullaby, The Blue Danube, Greensleeves, Silent
      Night), all played by our own music-box synth (`tools/box-tunes.mjs`); no recording of anyone's.
23. **R23 Concerts are kept.** Every concert a visitor makes is saved by the gateway with a running number. The copied
    `/play/` gets a "Concerts made here" card (`deploy/pages/play/made.html`) that lists them newest first with a player
    each and a link that plays them again on `/serenade/` with the lamps (`?play=<id>`), and lists the mirror's recorded
    runs. A visitor's typed sentence is never published: the list shows the tune, the instruments and the arrangement.
24. **R24 Tests** in `test/pages.test.js` (no network, no server): the built `/serenade/` is the page with only its
    data filled in and keeps the eight ids; it names no rack route and no other host; every file beside the page is on
    the mirror; each recorded run is whole (a piece and its lamps for every four seconds, the engine's key, beat, plan
    and log events, all six playing at some point, no clock time); `/play/` has the card and no other inline script.
    Seen in headless Chrome at 1280 px and 390 px: a wind plays the run to its end, the boards wake in order and go
    back to sleep in reverse. `tools/concert-gate.mjs` has its own tests (`test/concert-gate.test.js`).

## Coloured tags on the board tiles (the owner, Dec 4)

"boards should show senses built in like tags or labels colored".

21. **R21 What is built into each board, as coloured tags.** In `deploy/pages/wizard/index.html` only (`web/**` is never edited):
    - The `ORGAN` table gives each organ a `tags` array beside `sense` and `tool`: lights `colour`, `brightness`, `pattern`;
      heart `distance`, `a hand near`; light `light level`, `flicker`, `candle`; voice `speaks`, `sings`; eyes `camera`,
      `says what it saw`; ears `loudness`, `a known tune`, `talking`; memory `tunes heard`, `last plays`.
    - On "Pick the boards" each tile shows them as a `<span class="tags">` of `<span class="tag">` pills, under its sentence
      and above "its tool": rounded, 1 px border, 14 px text, padding 2px 9px, text and border in the board's own colour
      (the snapshot's `color`, already on the tile's edge; each one has contrast 4.5:1 or more on the panel and on a picked
      tile). The tile's 4 px top border takes the same colour; a picked tile keeps its gold frame.
    - The task's "Senses with: its <organ> …" line on the next step shows the same tags.
    - No other wording and no suggestion logic change.
    - A test in `test/pages.test.js`: every organ in the table has at least two tags, and the built `/wizard/` has the tag
      markup (each tile's pills, in order, in its colour; the task line's pills).

## After the first live hours (the owner, Dec 4)

"ask kiro dont change the describe it dont work"; "after the serenade plays, save button added on the box, or start
over"; "clean up … /play/ design match home and remove older plays and test runs"; "changing the instrument mid play
should update the music played live". R25 narrows R23 (a concert is kept only when saved); R26 replaces the copied
`/play/` of R14 and R20 with a page of its own. Written directly by another AI coding assistant at the owner's word.

25. **R25 Save or start over.** When a concert ends, two buttons come up on the box: "Save this concert" (only for a
    concert made live) and "Start over". Save asks the gateway (`POST /api/concert/save {id}`) to keep it: it gets a
    running number and joins the list. A concert that is not saved can be heard again for an hour and is then let go.
    "Ask Kiro" always says what happened (the arrangement Kiro wrote and in how many seconds, the same sentence asked
    again, no answer, the limit), and the feel box and the instrument menus work whenever the gateway answers, also
    while the room's own concert has the stage; the page then says so and plays a recorded run.
26. **R26 `/play/` is "Hear them", a page of its own** (`deploy/pages/play/index.html`) in the home page's look (its
    fonts, colours, kicker and shared menu). It lists the concerts visitors saved, newest first, and the five recorded
    runs, each with a player and a link that plays it on `/serenade/` with the lamps, and one line linking the Kiro
    Crew run (`/play/concert/`). The older tracks of `web/mystery/play/` are not on the mirror any more, except the
    three files the Crew concert page loads. Nothing on it speaks of the box recording (R20), and a visitor's
    sentence is never shown.
27. **R27 An instrument changed while a concert plays is heard in that concert.** A live concert runs on the worker's
    live engine in real time (the gateway feeds it the tune and mixes its blocks into the pieces the page plays), so
    `POST /api/concert/set {id, instruments}` reaches the blocks still to be made. The owner's own concert always comes
    first: it ends a visitor's session at once.

## How Second Shift works, with pictures (the owner, Dec 4)

"the Second Shift page must explain how Second Shift works, in detail, with pictures, using the real mug job on board 7".

28. **R28 "How it works" on `/wizard/`.** In `deploy/pages/wizard/index.html` only (`web/mystery/ears/` is never edited):
    - A section `#how`, always shown (not a step), after the four steps' sections and inside `<main>`; a "How it works"
      link to `#how` near the top, before the steps. The preview note stays as it is.
    - Five numbered steps of the one real job "Two mugs per box" on board 7: you say what you need (the typed words,
      the real page's picture), Kiro writes the task (job-planner, the plan it wrote), Kiro builds the program
      (job-builder, about 40 seconds from Start to running, a real excerpt of the program), the board looks (two camera
      pictures, each with Kiro's eyes' answer), the board speaks ("Two mugs, good to ship.", large, in gold). Then
      "What does what" and "What this run did not show" (the one-mug warning was not given in this run; a first version
      with an object detector got the count wrong).
    - The page's own look: VT323 headings, the card with a coloured top edge in G7's purple (`#c45bff`). At 390 px the
      pictures stack and nothing is wider than the page; at 1440 px the two camera cards sit side by side.
    - The pictures `deploy/pages/wizard/how/real-page.jpg`, `mug-one.jpg`, `mug-two.jpg` are used as they are; the build
      copies them to `wizard/how/` (files beside a page, R21) and its broken-links check finds them. Each `<img>` has
      width, height, `loading="lazy"` and a real alt text.
    - Words: plain; no date or clock time; no other host; no assistant named but Kiro; none of R15's words nor "failed",
      "broken", "error". The board supplies the picture; the Kiro agent on the PC looks at it. The board is never said
      to have warned about one mug. The page still makes no network call (R12).
    - Tests in `test/pages.test.js`.
