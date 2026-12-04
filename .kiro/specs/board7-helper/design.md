# Board 7 helper — design

- `kit/board/camd.js` (board 7; Node 4, ES5, no dependencies): runs
  `v4l2-ctl -d /dev/video0 --set-fmt-video=width=640,height=480,pixelformat=MJPG --stream-mmap --stream-to=-`,
  splits the MJPEG byte stream into JPEG frames (FFD8 … FFD9), keeps the latest, and serves `GET /frame.jpg` (latest
  frame), `GET /stream` (multipart/x-mixed-replace) and `GET /status` ({frames, fps, since}) on port 8304. Restarts
  v4l2-ctl if it exits. Service file `kit/board/camd.service`.
- `tools/workshop.mjs` (PC; Node 22): HTTP on 127.0.0.1:8310 and on the boards' interface (BIND, default
  192.168.2.21:8310 — only the boards can reach it).
  - camera ingest: reads board 7's `/stream`, keeps the latest frame and the last 10 s of frames in memory.
  - `POST /job/build {board, need}` → creates `data/workshop/<board>/<UTC>-<slug>/`, writes the need, the body
    description and the helper API into it, and runs `kiro-cli chat --no-interactive --agent job-builder` there (the
    Kiro agent writes `job.py` and a `test.py`, runs the test against the live frames, and writes `plan.txt`: one short
    sentence of what the job will do). Then the workshop starts the job as a transient user unit
    (`systemd-run --user -p MemoryMax=6G`, CUDA_VISIBLE_DEVICES=1, python ~/venvs/musicgen/bin/python job.py), stops
    the board's previous job, and speaks `plan.txt` through the helper. Answers {id, plan} (or the error).
  - `GET /job/status`, `POST /job/stop`, `GET /job/log?id=` (the job's stdout), `GET /jobs` (history).
  - helpers for jobs (127.0.0.1 only): `GET /frame` (latest JPEG), `GET /frames?since=` (recent frames), `POST /say
    {text}` → the hub's `/heart/api/say` with organ memory (the phone speaks it), `POST /lamp {color, pattern,
    level, seconds}` → board 7's lamp range from `data/lamp-map.json` (G7) on G1's strip, holding the strip lock while
    it shows, `POST /look {question}` → Kiro eyes (`kiro-cli … --agent eyes`) on the latest frame → its answer.
- `.kiro/agents/job-builder.json`: Kiro agent for job building, tools fs_read, fs_write, shell (its prompt confines it to
  its job folder and the helpers); the prompt describes board 7's body (R1), the helpers, the GPU Python environment
  (torch, transformers; it may download open models from Hugging Face into the job's cache), the speed/accuracy rule (R4)
  and the containment rule (R5).
- Board 7's own agent (agentd, as on boards 1–6; installed by another AI coding assistant): its notes say a job given in words goes to
  `POST http://192.168.2.21:8310/job/build`, and to answer the person with the plan.
