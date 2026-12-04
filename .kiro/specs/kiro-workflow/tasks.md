# Kiro workflow — tasks

- [x] 1. Write the spec: requirements, design, tasks (R1–R8).
- [x] 2. Write `.kiro/agents/builder.json` and pass `kiro-cli agent validate` (R7).
- [x] 3. Write `.kiro/steering/build-with-kiro.md` (R8).
- [x] 4. Runner skeleton: argument parsing, slug check, `-f`, `--dry-run` (R1, R6).
- [x] 5. Runner secret refusal; never read `.env` or `data/kit-ear.code` (R5).
- [x] 6. Runner evidence: log folder, `prompt.md`, `output.log` without ANSI (R2).
- [x] 7. Runner changed files by status diff plus hash change, and ticked spec tasks (R3, R2).
- [x] 8. Runner `npm test` counts, `summary.md`, exit code (R4, R2).
- [x] 9. Check: `bash -n`, dry run, validate, `npm test`, a refusal check (R1–R8).
- [x] 10. Runner skips `web/mystery/live/*` and `web/mystery/fleet/status.json` in `skip_path` (R3).
- [x] 11. Runner is edit-proof: all code in functions, last line `main "$@"; exit $?`; proved with a throwaway repo and a fake `kiro-cli` that edits the runner mid-run (R9).
- [x] 12. Runner skips everything under `data/` in `skip_path`, so `summary.md` never lists it (R3).
- [x] 13. Runner takes an exclusive `flock` on `.git/kiro-task.lock` after finding ROOT, waits and prints the waiting line once, skips it for `--dry-run`; proved with a throwaway repo, a fake `kiro-cli` that sleeps and two runs at once (R10). Reverted by task 16.
- [x] 14. Runner wraps kiro-cli in `timeout 40m` and says "timed out after 40 min" on exit code 124; builder stop hook is `timeout 300 npm test </dev/null 2>&1 | tail -15`; agent still validates (R11). Reverted by task 16.
- [x] 15. Runner splits the changed files into "Files Kiro changed" and "Other changes during the run (not Kiro's)" from Kiro's own session log; proved with a throwaway repo, a fake `kiro-cli` and a fake session in a temp HOME (R12).
- [x] 16. Remove the lock and time limits (owner ruling): no flock, no `timeout 40m`; stop hook is the fast suite; runner runs full `npm test` only if Kiro changed `server/` or `kit/`, else `node --test test/*.test.js`; attribution picks the session whose first user message holds the first 200 characters of the prompt, else all, and says so (R10, R12).
- [x] 17. Runner skips only `web/mystery/live/*.json` (not the whole folder) and `web/mystery/fleet/status.json` in `skip_path`, so edits to `web/mystery/live/index.html` are listed (R3).
- [x] 18. Runner passes `--model "$KIRO_MODEL" --effort "$KIRO_EFFORT"` (defaults `claude-opus-5.5`, `high`), prints them in the dry run, records them in `summary.md`; `builder.json` gets `"model": "claude-opus-5.5"` and still validates (R13).
