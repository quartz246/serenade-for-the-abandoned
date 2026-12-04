# Mapper G7: design

- `tools/strip-map.cjs` (new, pure, no I/O): `makeDefault(board1)`, `mergeMap(saved, def)`, `resolveMap(saved|null, def)`, `clampLamps(cur, posted)`, `freeRun`.
- `tools/strip-mapper.cjs` keeps the file reads and writes. `readMap` = `resolveMap(parsed file, DEFAULT)`. The POST `/api/map` handler uses `clampLamps`. Because `readMap` already merged G7 into `order`, the save keeps its lamp with no other change.
- Merge rules: a group counts as present when it is in `order` and `lamps`. Missing groups are inserted after their default predecessor if the saved list has it, else at the end. The lamp uses the default range unless it overlaps any saved lamp or passes the strip end, then the first free run of the same length. If no run fits, the group is left out.
- The merge copies; the saved object is never changed. The merged map reaches disk only when the owner presses Save.
- `tools/strip-mapper.html` already draws everything from `map.rack`, `map.order` and `map.lamps`. It only needs G7 in `COLORS` (`#c45bff`) and `NAMES` (`memory`).
