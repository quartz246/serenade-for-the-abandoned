# Give any board a job (the wizard for G1 to G7) — requirements

The wizard (`/wizard/`, today board 7 only) lets the owner pick any of the seven Galileo boards, write or say a task, and
have Kiro's agents plan it, build it and start it as that board's job. Kiro works in the workshop on the PC
(`tools/workshop.mjs`) for every board: `job-planner` writes the task, `job-builder` writes and tests the program, the
workshop runs it. Builds on `.kiro/specs/board7-helper/`.

- **R1 Pick a board, with the row's truth.** The wizard shows G1 to G7 in one straight row (never a ring). Each tile says
  whether the board is real, sim or not answering, from the hub's own record, and "not known" when the hub or the
  workshop does not answer; it never claims more than the hub knows. The owner picks one; the chosen board is in the
  page's URL (`?board=N`, default 7).
- **R2 A body for each board.** A draft or a build for board N describes board N: its label (GN), its organ and what that
  organ senses, board 7's camera (its own on board 7, lent to every other board), its own lamp on the strip (or that it
  has none yet), its own voice, Kiro's look, the PC's GPU, and what it cannot do.
- **R3 Told, not programmed, for each board.** A job for any board goes through `job-planner` (the task the owner reads)
  and `job-builder` (the program it tests). One job per board; jobs on several boards can run at the same time; a new
  job on a board replaces that board's job; Stop stops only that board's job.
- **R4 Lamps together.** When jobs on several boards light their lamps, the strip shows all of them at once. While any job
  lamp is on, the show's lamps step aside (the strip lock, as today).
- **R5 Contained.** Each job gets its helpers under its own base (`/b/<N>/`): its own voice, its own lamp, board 7's
  camera, Kiro's look and its own organ. A job reaches its organ only through the workshop, never the organs service or
  the hub directly. The boards' interface (BIND) serves no helpers.
- **R6 Visible.** While Kiro builds, the page shows the builder's output live; then the job's log. Every job's task,
  program, test, build log and job log stay in its folder.
- **R7 Board 7 unchanged.** `/wizard/` (the hub's redirect to `/ears/board7.html`) still opens the wizard, on board 7 by
  default. The bare helper paths (`/frame`, `/frames`, `/say`, `/lamp`, `/look`) stay board 7, so jobs already built
  keep working. The existing workshop tests keep passing unchanged, except the tune-lab passthrough's "always board 7"
  check, which R1 and R3 replace (task 7).

## Several boards, and the concert job (added Dec 3, 21:45, the owner: "i want select multiple. and give em the concert job. like we already got")

- **R8 Several boards at once.** The owner can pick several boards on the wizard (the tiles toggle; the picked boards are
  in the URL as `?boards=2,4,5`, default 7; `?board=N` still works). A typed task goes to each picked board: Kiro writes
  one task per board (each with that board's own body), the owner reads them, and Start builds each board's job.
- **R9 The concert job.** The owner can give the picked boards the concert job: they play in the live concert (the
  concert engine, `tools/concert_engine.py`, started from `/ears/` on the phone as today), and the boards without it sit
  out. A board's concert part is its role in the engine: G1 trumpet (and the drums), G2 bass, G3 strings, G4 the tune,
  G5 flute, G6 flute 2. G7 has no part and cannot take the concert job. One job per board: the concert job replaces a
  board's built job, a newly built job replaces the concert job, and Stop takes the board out of the concert. When no
  board has the concert job, the wizard leaves the concert alone (all six play, as before). The page says that the
  instruments are played by this PC's GPU and that each board's lamp on board 1's strip follows its part.
- **R10 Restarts keep jobs.** A workshop restart keeps a running job running and stoppable (its unit is still active),
  and keeps which boards have the concert job.
