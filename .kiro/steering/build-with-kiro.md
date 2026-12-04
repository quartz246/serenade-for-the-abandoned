---
inclusion: always
---
# Build with Kiro — rules for every change to the code

From Dec 3 2026 until submission (Dec 4 2026 14:00 PST) Kiro writes every change to the app's code. People and other
assistants write needs, specs and steering, review diffs, run the hardware and restart services.

- Work from a spec task when one exists (`.kiro/specs/<feature>/tasks.md`) and tick it when done. If there is no spec for a change, write the smallest spec first (requirements, design, tasks).
- Never weaken, skip or delete a test to make it pass. Fix the code, or explain why the test is wrong.
- Board code (`kit/board/*`) runs on Node 4.4.3 on the Galileo boards: ES5 only, no dependencies.
- Do not restart services, deploy to boards, flash boards or touch hardware, with one exception: to check your own work you may restart the two dev services tune-lab and violin-worker (`systemctl --user restart tune-lab.service` or `violin-worker.service`). Never restart daemon-solo (the public hub), organsd, board-brain, ears-worker or notes-worker. Say what else should be restarted or deployed; the people (or the ops assistant) do it.
- Never print, copy or log secrets, `.env` files or `data/kit-ear.code`.
- Keep changes small and inside the files the task names. Another session may be editing other files at the same time; never revert changes you did not make.
- Do not edit anything under `data/`, `media/` or `node_modules/`.
- In reports, label each claim measured, inferred or not checked.
