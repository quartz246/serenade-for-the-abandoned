# Kiro workflow — requirements

From Dec 3 2026 until submission (Dec 4 2026 14:00 PST) every change to the app's code is made by Kiro. People and
other assistants write needs, specs and steering, review diffs, run the hardware and restart services. This feature
is the one command that runs a Kiro build task and the evidence it leaves.

- **R1 One command.** WHEN a person runs `tools/kiro-task.sh <slug> "<task text>"` or `tools/kiro-task.sh <slug> -f <file>`,
  THE SYSTEM SHALL run, from the repo root and headless, `kiro-cli chat --no-interactive --trust-workspace --agent builder --trust-tools=fs_read,fs_write,grep,glob,shell "<task>"`.
- **R2 Evidence.** WHEN a run ends, THE SYSTEM SHALL have written `docs/kiro-log/<UTC yyyymmddThhmmssZ>-<slug>/` holding
  `prompt.md` (the task exactly as given), `output.log` (Kiro's full output with ANSI colour codes stripped) and
  `summary.md` (start and end time in UTC, seconds, Kiro's exit code, the files changed during the run, the npm test
  result, and the spec tasks ticked during the run).
- **R3 Files changed.** THE SYSTEM SHALL list as changed the files in `git status --porcelain` after the run and not before it,
  plus the files already dirty before the run whose content hash changed during it. THE SYSTEM SHALL say in
  `summary.md` that concurrent edits by others cannot be fully excluded. THE SYSTEM SHALL NOT list or hash any `.json` file under
  `web/mystery/live/` or the file `web/mystery/fleet/status.json`: the hub rewrites them while a run is going. Other files under `web/mystery/live/` (such as `index.html`) are listed like any other file. THE SYSTEM SHALL NOT list or hash anything under `data/`: the build rules forbid Kiro from editing `data/`, so a change there is never Kiro's (it comes from an incident or a person), and listing it would credit Kiro with someone else's work.
- **R4 Tests.** WHEN Kiro finishes, THE SYSTEM SHALL run `npm test` and record the pass and fail counts. IF Kiro exited
  non-zero or any test failed, THEN THE SYSTEM SHALL exit non-zero.
- **R5 No secrets.** IF the task text contains something that looks like a key (`sk-...`, `AIza...`, `AKIA...`, `ghp_...`,
  `-----BEGIN ... PRIVATE KEY-----`), THEN THE SYSTEM SHALL refuse to run. THE SYSTEM SHALL NOT read or print
  `data/kit-ear.code` or any `.env` file.
- **R6 Dry run.** WHEN `--dry-run` is given, THE SYSTEM SHALL print the exact command and the log folder and run nothing.
- **R7 Builder agent.** THE SYSTEM SHALL provide `.kiro/agents/builder.json`: built-in tools for reading, writing, shell,
  grep and glob (no MCP servers); the steering files in `.kiro/steering/` as resources; a hook on agent spawn that shows
  `git status --short | head -40`; a hook when the agent stops that runs the fast suite (R10). It SHALL pass
  `kiro-cli agent validate --path`.
- **R8 Build rules.** THE SYSTEM SHALL provide `.kiro/steering/build-with-kiro.md` with `inclusion: always`, holding the build rules.
- **R9 Edit-proof.** WHEN the runner's own file is edited or replaced while a run is going, THE SYSTEM SHALL still finish that run and write `output.log` and `summary.md`.

- **R10 No caps.** Owner ruling, Dec 3 2026, verbatim: "do it, but here's the thing, i want you to remove all those caps, let kiro work as fast as it wants to no kneecapping it." THE SYSTEM SHALL NOT lock runs against each other and SHALL NOT put a time limit on kiro-cli. Runs may go in parallel with no time limit. THE SYSTEM SHALL run the builder agent's stop hook as `node --test test/*.test.js </dev/null 2>&1 | tail -15` (the fast suite, without the hub e2e in `test/*.test.mjs`, no timeout), and the agent SHALL still pass `kiro-cli agent validate --path`. WHEN Kiro has finished, THE SYSTEM SHALL run the full `npm test` only if a file Kiro changed is under `server/` or `kit/` (if no Kiro session is found, any changed file counts), else `node --test test/*.test.js`, and `summary.md` SHALL say which one ran.
- **R12 Honest attribution.** WHEN a run ends, THE SYSTEM SHALL split the files changed during the run (R3) in `summary.md` into "Files Kiro changed" (changed during the run AND named in a `write` path or a `shell` command text of Kiro's own session log, compared in repo-relative and absolute form) and "Other changes during the run (not Kiro's)" (all the rest). THE SYSTEM SHALL take Kiro's session from `~/.kiro/sessions/cli/<id>.json` and `<id>.jsonl`: only sessions created during the run whose `cwd` is this repo. Runs may overlap (R10), so among those THE SYSTEM SHALL take the one whose first user message contains the first 200 characters of this run's prompt. IF none matches, THEN THE SYSTEM SHALL use all of them and say so in `summary.md`. THE SYSTEM SHALL NOT read any other session and SHALL NOT copy any session content into the logs. IF no such session is found, THEN `summary.md` SHALL say so and keep the single list of changed files.

- **R13 Model and effort.** Owner request, Dec 3 2026 ~18:15, verbatim: "change effort of kiro to claude fable 5.2 effort high". Claude Fable 5.2 is not available in Kiro CLI 3.8.1 (`--model claude-fable-5.2` answers "The model 'claude-fable-5.2' is not available"). The strongest Claude it offers is `claude-opus-5.5`, and `--model claude-opus-5.5 --effort high` works. So builds use `claude-opus-5.5` at effort `high`. THE SYSTEM SHALL pass `--model "$KIRO_MODEL" --effort "$KIRO_EFFORT"` to kiro-cli, with defaults `KIRO_MODEL=claude-opus-5.5` and `KIRO_EFFORT=high`. THE SYSTEM SHALL print both in the dry run and record "Model: ... · Effort: ..." in `summary.md`. `.kiro/agents/builder.json` SHALL set `"model": "claude-opus-5.5"`, so an interactive builder session uses it too, and it SHALL still pass `kiro-cli agent validate --path`.
