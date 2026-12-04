# Board 7 helper — tasks

- [x] 1. `kit/board/camd.js` + `kit/board/camd.service` per design; `test/camd.test.js` runs camd against a fake
  v4l2-ctl (a script that prints two JPEGs) and checks /frame.jpg, /stream and /status. _R2_
- [x] 2. `tools/workshop.mjs` per design (camera ingest, job build/status/stop/log/jobs, helpers say/lamp/look/frame),
  `.kiro/agents/job-builder.json`, `ops/systemd/workshop.service`; `test/workshop.test.js` with a fake camera stream, a
  fake kiro-cli (writes job.py, test.py, plan.txt) and a fake hub: build → job unit command line, plan spoken, stop works,
  helpers answer, nothing listens beyond 127.0.0.1 and BIND. _R1, R3, R5, R6_
- [ ] 3. (another AI coding assistant) install camd and agentd on board 7, start the workshop, give board 7 a real job by voice, film it. _R4_
- [x] 4. The job wizard page `web/ears/board7.html` (opened at `/ears/board7`, served by `tools/tune-lab.mjs`): the owner's words → Kiro writes
  the task (what, how, steps; `POST /job/draft`, agent `.kiro/agents/job-planner.json`) → he reads it and presses Start
  (`POST /job/build` with the task) → live frame, state, log and Stop. Tune-lab passes through only draft/build/status/stop/log/frame
  for board 7; build answers at once and the page polls. Tests in `test/workshop.test.js`. _R3, R5, R6_
