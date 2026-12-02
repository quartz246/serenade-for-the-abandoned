# Serenade for the Abandoned — requirements (EARS)

Each requirement names the test or measurement that holds it.

## The spring
1. THE SYSTEM SHALL keep one shared spring level between 0 and 1 for everyone watching. *(heart-server.js; one Heart instance)*
2. WHEN the wind key is turned half a turn (sensor or browser), THE SYSTEM SHALL raise the spring by `halfTurn`, capped at 1. *(test: winding revives…)*
3. WHILE the spring is above 0, THE SYSTEM SHALL lower it so that a full spring runs down in `runDownSeconds`. *(test: a full spring runs down…)*
4. THE SYSTEM SHALL accept at most about 4 half-turns per second from any one browser. *(heart-server.js token bucket)*

## Waking
5. WHEN the spring rises above a board's sleep level plus the hysteresis, THE SYSTEM SHALL make that board eligible to wake. *(test: hysteresis)*
6. THE SYSTEM SHALL wake eligible boards one at a time in chain order (heart, pulse, voice, lights, memory, eyes, ears); a board SHALL NOT wake before every eligible board ahead of it in the chain is awake. *(heart-server.js wakeNext)*
7. WHEN a board wakes, its agent SHALL write one note to the next board in the chain about what its own organ senses, and one part of 24 steps; the note SHALL be spoken in the box's voice and written to the journal. *(serenade-ai.js; data/serenade_log.jsonl)*
8. IF the agent does not answer in 20 s or answers out of format, THEN THE SYSTEM SHALL use the fallback note or a generated fallback part, so the chain never stalls. *(serenade-ai.js validPart / FALLBACK)*
9. WHEN the 7th board wakes, THE SYSTEM SHALL say the `full` line once.

## Sleeping
10. WHEN the spring falls to a board's sleep level, THE SYSTEM SHALL put it to sleep and say its sleep line; boards SHALL fall asleep in reverse chain order. *(test: organs die in steering order)*
11. WHEN the spring first falls below `lowAt` in a run-down, THE SYSTEM SHALL say the plea exactly once. *(test: begs once)*
12. WHEN the spring reaches 0, THE SYSTEM SHALL say the final line once and the heart SHALL sleep last. *(tests)*

## Hardware
13. WHILE board G1 answers on the network, THE SYSTEM SHALL drive its LED strip: one 21-LED segment per board, lit while that board is awake, brighter on its part's notes; while the LIGHTS board sleeps, only the heart's segment keeps a faint beat.
14. IF the hub sends nothing for 10 s, THEN the board program SHALL fade every segment out. *(organ.js watchdog)*
15. THE SYSTEM SHALL mark every board on the web page as real (answering) or simulated, from live status polls.
16. WHEN a wind-key sensor is wired to G2, THE SYSTEM SHALL count one half-turn per blade pass; WHEN a dancer sensor is wired to G3, THE SYSTEM SHALL blend the measured turn rate into the spring. *(tests: key counter, pulse meter)*

## Safety
17. THE SYSTEM SHALL accept wind/sleep/wake/say API calls only from the local machine, never through the public tunnel. *(heart-server.js local())*
18. THE SYSTEM SHALL keep every board reachable: system config changes are validated on the board before they are applied.
