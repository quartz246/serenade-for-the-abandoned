# Board 7, the helper that takes any job by being told — requirements

The owner tells board 7 a job in plain words ("when I pack a box it needs two of these; warn me if I close it with
fewer"), and board 7 adapts: Kiro works out how, writes and runs its own program, and acts with what board 7 has. Nothing
job-specific is coded in advance; the shipping check is only the first demo.

- **R1 A body it knows.** Board 7 knows what it has: a Logitech C525 camera (on board 7, /dev/video0), a lamp (its own
  range on G1's LED strip, any colour/pattern — used to show its mood: question, noticing, happy, anger, danger …), a
  voice (speech through the phone, which plays to a Bluetooth speaker), Kiro to think and to look at a picture, and the
  PC's GPU to run programs (the Galileo itself is too weak for vision). It knows what it cannot do.
- **R2 Live eyes.** Board 7 streams its camera to the PC continuously (several frames a second), so a job sees what is
  happening now, not seconds ago.
- **R3 Told, not programmed.** Any job given in words goes to a Kiro job builder that writes the program for it (any
  approach it chooses), tests it on the live camera, says back what it will do, and starts it; a new instruction
  changes or replaces the job; the owner can stop it by saying so.
- **R4 Fast and accurate.** A job reacts at once (well under a second from what happens to the warning) and is
  checked: before it insists, Kiro looks at the moment's frame; if Kiro disagrees, board 7 says so and calms its lamp.
- **R5 Contained.** Jobs run on the PC in their own folder under a memory cap, can reach only board 7's camera and the
  workshop's own say/lamp/look helpers, and never touch the hub's controls, other boards, or anything private.
- **R6 Visible.** Every job's program, its test, its log and what it decided are kept and can be read.
