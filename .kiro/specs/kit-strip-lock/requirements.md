# Kit strip lock: requirements

Bug: `npm test` wrote "62000" (a fake-clock time) into the real `data/kit-strip.lock`. The hub reads that file to
know a recipe or light show holds the strip, so an expired value there released the strip in the middle of a show.

1. R1: WHEN the recipe runner is given a lock path (`stripLock`), THE SYSTEM SHALL write the strip lock only there. The real `data/kit-strip.lock` (the `STRIP_LOCK` export) is used only when no path is given.
2. R2: THE test suite SHALL never write the real `data/kit-strip.lock`. Tests that run the runner use a temporary path made with `fs.mkdtempSync(os.tmpdir() ...)`.
3. R3: A test SHALL prove R2: the runner under test writes the temporary lock, and no file under `test/` refers to the real lock path.
