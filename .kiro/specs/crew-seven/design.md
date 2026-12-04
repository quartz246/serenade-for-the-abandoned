# Crew seven: design

- R1: `organs-mcp.cjs` loads `MOOD_WORDS` with `require('../../server/moods.js')` (Node >= 22.12 loads ESM), with a dynamic `import()` fallback awaited in `handle`. The `lamp` schema and description are built from it. No copy of the list.
- R2/R3: `serenade.md` lists its JSON `organs` in board order, so the wake order is read from its rule line "Wake order: heart, light, ..." and each organ is mapped to its board number with the JSON block. The script fetches the state with one read-only GET (3 s timeout), keeps boards with `real: true`, and builds `MEMBERS` (e.g. `g2 g3 g4 g1 g7 g5 g6`). On failure it uses `g1..g6` and says "hub unreachable" in the plan.
- The plan template `serenade-wake.md` has placeholders `{{MEMBERS}}` and `{{MEMBERS_NOTE}}`. The script substitutes them into `$OUT/plan.md`. Wave 2 pairs are taken in order from the list, two at a time, the last one alone if odd.
- R5: `--plan-only` runs after the plan is written and prints it, before agent install and gateway start. The output dir is a temp dir in that mode, so no `data/` file is written.
