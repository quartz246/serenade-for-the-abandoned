# Front door: design

- `web/mystery/index.html`: one static file with inline CSS and a small inline script. Fonts load from `/fonts/` with `@font-face`. The Source button is a `<span>` in the HTML; the script turns it into a link when `front.json` has a repo.
- `web/mystery/front.json`: `{"film": "/serenade-film-5/", "repo": ""}`. The page and `nav.js` both fetch it with `cache: no-store`.
- Film slot: a link to `film` that shows `film + "poster.jpg"` as its picture. If the picture fails to load, a text card shows instead.
- Live line: `fetch('/heart/api/state')` every 10 s. Count `boards[k].real === true` over keys "1".."7". Failure or a missing `boards` shows "Rack status unavailable", never a number.
- `web/mystery/nav.js`: injects one `<style>` and one `<div id="serenade-nav">` (position fixed, bottom-left, z-index 2147483000). The pill is a `<button>` with `aria-expanded`; the menu is a list of links. Escape or an outside click closes it. It returns at once on `?film=1` or `?kiosk=1`.
- Archive: `git mv` of the three files. They use only same-folder relative paths and absolute `/ws` and `/tts/`, so nothing needs rewriting.
- `server/try.js`: sets env with `??=`-style defaults, then `await import('./mystery-server.js')`. Works on Windows because it does not use shell variable syntax.
- Test: reads files and parses them; it starts nothing.
