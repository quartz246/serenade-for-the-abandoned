# Kiro page — requirements

One page, kiro.viaboxwarehouse.com/kiro/, where the owner (and later the judges) see what Kiro is building.

- **R1 Specs and tasks.** Every spec in `.kiro/specs/*/` with its tasks from `tasks.md`: done or open, the task's title
  (the bold part or first sentence), and whether it was built by hand or by Kiro when the line says so; a progress count
  per spec.
- **R2 Runs.** Every Kiro run in `docs/kiro-log/<UTC>-<slug>/`, newest first: when, the slug, how long, Kiro's exit code,
  npm test pass/fail, files changed, tasks ticked; opening a run shows its prompt, summary and output.
- **R3 Now.** Runs in progress (a run folder without `summary.md` whose Kiro is still running): slug, how long so far, and
  the last lines of its output, refreshing every few seconds.
- **R4 Safe.** Read-only. It reads only `.kiro/specs/*/tasks.md` (and the spec's first heading) and `docs/kiro-log/*/`
  (prompt.md, summary.md, output.log — the runner already redacts key-looking strings); never `data/`, `.env*`,
  `data/kit-ear.code` or anything else.
- **R4b Nothing about the PC.** The page shows no home folder, user name, machine name, e-mail or assistant scratch path
  (the owner: "no sensitive info folder path etc or my pc"); they are replaced by ~, <user>, <pc>, <email>, <scratch>.
- **R5 Anywhere.** Works on a phone and a laptop, light and dark.
