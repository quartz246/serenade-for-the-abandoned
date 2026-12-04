# Crew seven: requirements

Problems (measured): the Crew conductor names a fixed set of boards (g2, g3, g4, g1, g5), so board 6 (ears) and board 7 (memory) are never conducted when online. In the Dec 3 run (data/crew-runs/20261203T074531Z) the `lamp` tool refused 4 of 5 first moods because its schema did not list the allowed words.

1. R1: THE `lamp` tool of `kit/host/organs-mcp.cjs` SHALL declare its `mood` parameter with `enum` equal to `MOOD_WORDS` read from `server/moods.js`, and SHALL list those words in its description.
2. R2: WHEN `tools/crew-run.sh` starts, THE SYSTEM SHALL read `GET /heart/api/state` and build the member list from the boards with `real: true`, in steering wake order (read from the JSON block of `.kiro/steering/serenade.md`), as `gN` agent names, and put it in the plan sent to the conductor.
3. R3: IF the hub cannot be reached, THEN THE SYSTEM SHALL use g1..g6 and say so in the plan.
4. R4: THE conductor SHALL conduct exactly the members it is given: wave 1 wakes them in order with notes, wave 2 hums them in pairs. No fixed board list appears in the plan template or the conductor prompt.
5. R5: WHEN `tools/crew-run.sh` is given `--plan-only`, THE SYSTEM SHALL print the plan and exit before installing agents, starting the gateway or calling kirocrew.
6. R6: THE enum SHALL be proven by `test/organs-mcp-enum.test.js` over stdio only (no HTTP server, no tool call).
