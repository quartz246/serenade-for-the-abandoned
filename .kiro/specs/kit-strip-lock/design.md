# Kit strip lock: design

- `kit/host/runner.js` keeps `export const STRIP_LOCK` and its default path, because `server/heart-server.js` and `server/light-ask.js` import it.
- `Runner` takes `opts.stripLock` (default `STRIP_LOCK`) and stores it as `this.stripLock`. `tick()` creates the parent directory of `this.stripLock` and writes `String(t)` there while a recipe holds the strip.
- `test/recipe.test.js` creates a temp dir with `mkdtempSync`, passes `<tmp>/hold.lock`, asserts the file holds the last tick time (62000), and removes the dir.
- A second test scans `test/*.js` for the real lock's name or the export name (the pattern is built in pieces so the test does not match itself).
- Out of scope: other code that creates a `Runner` without `stripLock` (`kit/host/mcp.js` in simulated mode, `server/kit-server.js`) keeps the real default, since that is production behaviour.
