# Truth pages: design

- Build book: edit the strings in place (BOARDS, STEPS and PARTS arrays, the truth list, the wake-order line). Keep the markup.
- Rate: `tools/strip-mapper.cjs` writes `senses.json` every 200 ms from `g2.json`. `tools/sensor-live.cjs` writes `g2.json` with `rate` = readings in the last 2 s / 2. Measured now: g2 rate 25, g3 rate 24. The page text says "about 25 times a second".
- Minds: the subtitle gets an element id and `render()` fills in the count from `s.boards.length`.
- Archive: `git mv`-style move (files are untracked or tracked; use `mv`). Inside the moved `heart-setup.html`, the link to `wiring-video.html` stays relative in the same folder, and `wiring.png` becomes `../../wiring.png`. A grep of web, server, kit, tools found no other links.
