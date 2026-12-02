# Fairness contract — design
- `server/graph.js`: mount (camera i sees i+1, i+2), the 4 full routes per host, the 15 levels (subsets of routes A–D, LEVELS.md).
- `server/game.js`: deterministic engine; time enters only through `step(now)`, so every rule is testable with a fake clock.
- Jump legality = history + target is a prefix of an open route. The ghost may change its mind between open routes; the crowd only ever knows the set.
- Light routing happens in `server/index.js`: a flicker goes only to seats whose camera sees that board and whose own board is up.
- Reboot time 66 s is measured on a real Galileo Gen 1 (factory image), Nov 30 2026.
