# Mapper G7: requirements

Board 7 (memory) gets its own lamp on the existing 150-LED strip. No strip cut. LEDs 11-44 are free in the saved map.

1. R1: THE default map SHALL include G7 on the top shelf beside G1 (rack top `[G1, G7]`), in the strip order `[G1, G7, G2, G3, G6, G5, G4]`, with lamp start 25, count 10.
2. R2: WHEN a saved map lacks a group the default has, THE reader SHALL merge it in: into the rack at the default's position, into the order right after its default predecessor (G7 after G1), and into the lamps at the default range. THE merge SHALL NOT move or resize any saved lamp. IF the default range overlaps a saved lamp, THEN THE merge SHALL use the first free run of the same length.
3. R3: WHEN the map is saved, THE mapper SHALL keep the G7 lamp like any other. THE page SHALL show G7 in the rack and the order, selectable and nudgeable, in the memory colour `#c45bff` from `.kiro/steering/serenade.md`.
4. R4: THE tests in `test/strip-mapper-map.test.js` SHALL cover: G7 merged into a G1-G6 map; saved lamps unchanged; the overlap case; a saved map that already has G7 unchanged. THE tests SHALL NOT start the mapper or touch the strip.
5. R5: `node --check tools/strip-mapper.cjs` and `node --test test/strip-mapper-map.test.js` SHALL pass.
