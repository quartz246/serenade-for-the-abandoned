# Front door: design

- `web/mystery/index.html`: one static file with inline CSS and a small inline script. Fonts load from `/fonts/` with `@font-face`. The Source button is a `<span>` in the HTML; the script turns it into a link when `front.json` has a repo.
- `web/mystery/front.json`: `{"film": "/serenade-film-5/", "repo": ""}`. The page and `nav.js` both fetch it with `cache: no-store`.
- Film slot: a link to `film` that shows `film + "poster.jpg"` as its picture. If the picture fails to load, a text card shows instead.
- Live line: `fetch('/heart/api/state')` every 10 s. Count `boards[k].real === true` over keys "1".."7". Failure or a missing `boards` shows "Rack status unavailable", never a number.
- `web/mystery/nav.js`: injects one `<style>` and one `<div id="serenade-nav">` (position fixed, bottom-left, z-index 2147483000). The pill is a `<button>` with `aria-expanded`; the menu is a list of links. Escape or an outside click closes it. It returns at once on `?film=1` or `?kiosk=1`.
- Archive: `git mv` of the three files. They use only same-folder relative paths and absolute `/ws` and `/tts/`, so nothing needs rewriting.
- `server/try.js`: sets env with `??=`-style defaults, then `await import('./mystery-server.js')`. Works on Windows because it does not use shell variable syntax.
- Test: reads files and parses them; it starts nothing.

## The live parts (R10 to R15)

```
index.html ── <script src="/front.js" defer> ──▶ FrontLive.mount(env)
   every 3 s  GET /heart/api/state        (the hub: spring, plays, chain, organs, log, serverNow)   public, as /serenade/ reads it
   every 5 s  GET /ears/api/job/boards    (hub ▶ tune-lab ▶ workshop /boards: truth, building, concert, job)   as the wizard reads it
   on a press GET /ears/api/job/frame     (hub ▶ tune-lab ▶ workshop /frame: board 7's latest JPEG)   the wizard's camera route
```

- **Nothing is opened.** The page only sends GETs to three routes that already exist. Who may read them is decided in front of the page (today the whole host is IP-locked at Cloudflare, and no route has a rule of its own), so the page never assumes an answer: a 401 or 403 becomes the words in R11 and R13. The camera route is `/ears/api/job/frame` only: not `/ears/api/job/stream` (it holds a connection open, and tune-lab allows 20 at most), not the workshop, not the board.
- **`web/mystery/front.js`.** One IIFE that sets one global: `var root = typeof window !== 'undefined' ? window : globalThis; root.FrontLive = {...}`. No `import`, no `export`, no `require`: `package.json` says `"type": "module"`, so the test does not import the file, it reads it and runs it with `node:vm` in an empty context.
  - Pure functions (no DOM, no clock, no network; every input is an argument):
    - `truthOf(jobBoard, hubOrgan)`, `jobWords(jobBoard)`, `tiles(jobRow, hubState)` → seven `{board, label, organ, color, truth, job, lamp}` (R11). `jobRow` is the `boards` array of a good answer, or null; `hubState` is a good, fresh state answer, or null.
    - `ageWords(ms)`, `journal(hubState, max)` → `[{who, to, text, age, kind, color}]`, `spring(hubState)` → `{pct, words}` or null, `awake(hubState)` → organ names in chain order, `jobLines(jobRow)` → `[{who, doing, plan}]`, or null when `jobRow` is null (R12).
    - `sameBytes(a, b)` for two `Uint8Array`s, `camWords(state)` (R13).
    - `goodState(x)` and `goodRow(x)`: is this answer as described (an object with `organs` as an array of 7, `chain` and `log` as arrays, `spring` a number; `boards` an array of 7)? Anything else counts as no answer.
  - `mount(env)`: the only part that touches the page. `env` is `{document, fetch, setTimeout, clearTimeout, setInterval, URL, Blob, now}`; in the browser `mount` is called once with the real ones, when `document` exists. The test calls it with fakes. It finds its elements by id and does nothing for an id that is missing, so the page works while a section is not there yet.
  - Elements are filled with `textContent`, `createElement` and `replaceChildren` only. No `innerHTML`, no `insertAdjacentHTML`, no `document.write`.
  - `index.html` keeps having no `<img` tag (the film test checks that while `film` is empty): the camera's picture element is made by `front.js` when the first picture arrives. Each picture is a `Blob` shown through an object URL, and the URL of the picture before it is revoked.
- **`index.html`.** Two sections after `<ul class="btns">`, in the page's own type and palette (VT323 headings, IBM Plex Sans text, `--panel`, `--line`, teal and candle amber): `<section id="service">` (heading, the words of R10, `<div id="boards">`, the legend, the link `<a id="wiz" class="btn" href="/wizard">`) and `<section id="work">` (heading, `#spring` with its bar, `#awake`, `#journal`, `#jobs`, `#camBtn`, `#cam`, `#camMsg`). A tile's top edge takes its board's colour; "real" is teal, every other truth is dim. The row is a grid of 7 columns from 700 px and of 4 below. The page still has no sideways scroll at 390 px.
- **Words.** "awake" and "asleep" on this page mean woken by the spring (`organs[].alive`); a board that answers on the network is "real" (R11) and counted as "answering" (R2).
- **Test.** `node:vm` for the pure functions. For `mount`: a fake document whose `getElementById` gives small recording objects, a fake `fetch` that logs each URL and answers from a table, and fake timers the test steps by hand.

## After the browser check (task 13, R12, R13, R16)

Seen in headless Chrome on the live hub at 1280 px and 390 px (Dec 3, 23:30 to 23:45), and what follows from it:

- **The journal told one thing about every line.** The closing line said each note is written by Kiro, over eight fixed falling-asleep lines. Now every entry carries its kind in plain words, from `kind` only: `kindWords(kind)` in `front.js` gives "note", "fixed line", "spoken" or "". The legend under the journal says who writes a note in each of the three cases the code has (Kiro; Claude when a Kiro call fails; a built-in line when no model answers). An entry does not say who wrote it: the hub's `log` has no such field.
- **The journal hid the notes.** After a play the newest eight entries are the run-down. `mount` now shows everything the hub gives (14), oldest first, as `/serenade/` does. `journal()` keeps its rule (newest first, capped); `mount` reverses what it gets.
- **The camera was under the journal.** `#camBox` moves up, between the jobs and the journal.
- **A film that is not there.** `front.json` is in the repo and the film folder is not. The inline script puts the plain card back when the poster's `error` event fires: the words "The film is not in this copy of the site.", no link, no broken picture.
- **An empty gauge looked like a stray line**: it gets a 1 px edge and 10 px of height.
- **`/favicon.ico` answered 404** on every load: the head gets `<link rel="icon" href="data:,">`.

## How it is built (R17, task 16)

- `<section id="built">` sits between `#service` and `#work`, in the same look. The render goes across the column; the two wiring pictures sit side by side from 560 px width and one under the other below that. Each picture is a `<figure>` with a `<figcaption>`; the two wiring pictures are links to the full PNG.
- The pictures are real `<img>` tags in the HTML (they must show without script), all under `/build/img/`. Until now a test said the page has no `<img` at all while `front.json` has no film; what it protects is the film card, so it now says: the film card holds no picture, and every `<img` on the page loads from `/build/img/`.
- The scaled copies are made once from the tracked PNGs (Pillow: 1200 px and 1400 px wide, JPEG quality 82) and are tracked, so a fresh clone shows them. `.jpg` is in the hub's type table (`server/mystery-server.js`); `.webp` is not.
- The words are R17's, word for word. The camera and the microphone are named as such; the line after the list says they are not wired to their boards, as `/build/` does.

