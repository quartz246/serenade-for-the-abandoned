# Kit strip lock: tasks

- [x] 1. Add `opts.stripLock` to `Runner` in `kit/host/runner.js`, defaulting to the exported `STRIP_LOCK` (R1)
- [x] 2. Pass a temp lock path from the runner test in `test/recipe.test.js` and assert the temp file was written (R2, R3)
- [x] 3. Add the test that no file under `test/` refers to the real lock (R3)
- [x] 4. Check other tests for writes to the real lock: none found besides `recipe.test.js` (R2)
- [x] 5. Run `npm test` and compare the real lock's sha256 and mtime before and after (R2)
