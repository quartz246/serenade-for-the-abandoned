# Front door: requirements

The app URL `/` must show Serenade for the Abandoned, not the earlier DAEMON project. Notation: EARS.

1. **R1** The page at `/` shall open with the tagline and the "why it matters" block, copied word for word from `docs/WHY.md` (the `[1]`-`[3]` source markers are left out, because the page shows no Sources list), followed by a film slot and one line saying what a visitor can do here. If `docs/WHY.md` does not exist, the tagline shall be "Seven abandoned 2013 computers, woken by a music box, each one a Kiro agent".
2. **R2** While the page is open, it shall read `GET /heart/api/state` every 10 s and show "N of 7 boards awake on the rack", where N is the number of entries in `boards` with `real === true`. When N is 0 it shall show "The rack is asleep right now (boards off). Winding still works in the simulator." If the request fails or the reply has no `boards`, it shall show no number.
3. **R3** The page shall show six buttons in this order: Wind the box (`/serenade/`), Old boards, new jobs (`/kit/`), Build one (`/build/`), Hear them (`/play/`), How Kiro runs it (`/kiro/`), Source code (the repo URL).
4. **R4** The film link and the repo URL shall come from `web/mystery/front.json` (`{"film": ..., "repo": ...}`). While `repo` is empty, the Source button shall read "Source code (published Dec 4)" and shall not be a link.
5. **R5** `web/mystery/nav.js` shall add a fixed-position "Serenade" pill at the bottom-left of any page that includes it. Clicking it opens a menu with the same six links. It shall not change the page's layout. It shall not appear when the URL has `?film=1` or `?kiosk=1`.
6. **R5a** The pages `/kit/`, `/build/`, `/play/`, `/kiro/` and `/live/` shall each include `<script src="/nav.js" defer></script>` once, with no other change. `/serenade/` shall not be changed.
7. **R6** The DAEMON page (`index.html`, `app.js`, `style.css`) shall live in `web/mystery/archive/daemon/` and load at `/archive/daemon/`.
8. **R7** The page shall use the fonts in `web/mystery/fonts/`, a dark palette with teal and candle amber, work at 390 px width and by keyboard with a visible focus ring, have text contrast of at least 4.5:1, and make no external requests.
9. **R8** `package.json` shall be named `serenade-for-the-abandoned`, describe itself with the tagline, and have a `start` script running `server/try.js`. `server/try.js` shall set KIT_SIM=1, SERENADE_AI=off, MYSTERY_AI=test, TTS=off, PORT (default 8190), and point STRIP_MAPPER, BRAIN_CTL and TUNE_LAB at `http://127.0.0.1:9`, then import `server/mystery-server.js`. The `try` script shall keep working.
10. **R9** `test/front.test.js` shall check R1 and R3-R8 statically, without starting a server.
