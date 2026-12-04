# Kiro workflow — design

## Runner: `tools/kiro-task.sh` (bash, no new dependencies, no jq)
1. Parse: optional `--dry-run`, then `<slug>` (`[a-z0-9][a-z0-9-]*`), then the task text or `-f <file>`.
2. Refuse (exit 2) if the task matches a key pattern (R5). Only the task text is scanned. The runner never opens `.env` or `data/kit-ear.code`.
3. Log folder: `docs/kiro-log/<date -u +%Y%m%dT%H%M%SZ>-<slug>/`. `--dry-run` prints the command and this path, then stops (R6).
4. Before: snapshot of `git status --porcelain -uall` (paths under `docs/kiro-log/`, `.env` files and everything under `data/` left out (Kiro may not edit `data/`, so a change there is never Kiro's; a run once listed `data/lamp-map.json` and `data/senses-config.json`, changed by an incident and restored by a person, as Kiro's), and so is anything under `web/mystery/live/` and the file `web/mystery/fleet/status.json`, which the hub rewrites during a run; all of these are in `skip_path`) with a sha256 per path; snapshot of the ticked (`- [x]`) lines of every `.kiro/specs/*/tasks.md`.
5. Run Kiro with the exact command of R1, output teed to a temp file; then strip ANSI codes and redact key-looking strings into `output.log`.
6. After: new status snapshot, and hashes of every path dirty before or after. Changed = in the after status but not the before status, or hash differs (R3). Ticked tasks = `[x]` lines that are new.
7. Run `npm test` (`node --test`), parse `# pass` and `# fail` (R4).
8. Write `summary.md`. Exit: Kiro's code if non-zero, else 1 if tests failed, else 0.

## Agent and steering
- `.kiro/agents/builder.json`: tools `fs_read fs_write shell grep glob`, `mcpServers` empty, resources `file://.kiro/steering/**/*.md`, hooks `agentSpawn` and `stop`. `kiro-cli agent validate` accepts these hook names and rejects unknown ones (measured).
- `.kiro/steering/build-with-kiro.md`: `inclusion: always`, the build rules.

## Limits
Hashes catch edits, not who made them: concurrent edits by others during a run cannot be fully excluded. Everything under `data/` is never listed (`skip_path`), because the steering rules forbid Kiro from editing it. Files under `media/` and `node_modules/` are not special-cased by the runner; the steering rules forbid Kiro from editing them too.

## Edit-proof runner (R9)
Bash reads a script from disk while it runs. An in-place edit of `tools/kiro-task.sh` during a run (Kiro is allowed to edit it) moves the read offset onto the wrong text, and the runner dies with a syntax error before it writes `output.log` and `summary.md`. Under systemd the dead runner also takes the unit's other processes, Kiro included, with it. So all code is in functions (`main` plus helpers), and the last line is exactly `main "$@"; exit $?`. Bash parses each whole function, and that whole last line, before running them, so it never reads the file again once `main` starts. Rules: no command outside a function; do not change the last line. We did not choose to `exec` a copy from `$TMP`: the runner finds the repo root from `$0`. Note: an editor or `sed -i` that writes a new file and renames it leaves the running bash on the old inode and was never a problem. Only in-place writes to the same inode break an old-style runner.


## No caps (R10)
Owner ruling, Dec 3 2026: no lock between runs and no time limit. Runs go in parallel. The runner has no `flock` and no `timeout`; kiro-cli runs as written in R1. The builder agent's stop hook is `node --test test/*.test.js </dev/null 2>&1 | tail -15`, the fast suite without the ~100 s hub e2e (`test/*.test.mjs`). After Kiro finishes, the runner runs the full `npm test` only if a file Kiro changed is under `server/` or `kit/` (all changed files if no Kiro session was found), else the fast suite; `summary.md` names which one ran. Since runs overlap, "files changed" (R3) can include another run's edits; R12 narrows this down.

## Attribution (R12)
Before the run the runner lists the names of the files in `~/.kiro/sessions/cli/` (names only). After the run, `attribute_changes` (one `node -e` call) looks at the `.json` files that are new, reads only `cwd` from each, and keeps those equal to the repo root. For those it reads the `.jsonl` turns and collects the `input.path` of every `write` tool call and the `input.command` of every `shell` tool call. A changed file is "Kiro's" if it equals a write path (resolved against the root) or appears, as repo-relative or absolute text with a path boundary on both sides, in a shell command. Only file names from the runner's own changed list are printed; no session text is stored. Limits: a file Kiro changed through a command that does not name it (a glob, `git checkout .`, a formatter run over a directory) is listed as "not Kiro's"; a file someone else changed that Kiro also names is listed as Kiro's. Runs may overlap (R10): among the new sessions of this repo, the runner keeps those whose first user message (first `Prompt` line of the `.jsonl`) contains the first 200 characters of its own prompt. If none matches, it uses all of them and `summary.md` says so. Two runs with identical prompts cannot be told apart. Files changed by an overlapping run are still listed as changed in this run, and only the session match keeps them out of "Files Kiro changed".
