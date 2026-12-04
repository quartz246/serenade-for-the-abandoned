# Serenade for the Abandoned — tasks

- [x] 1. Resurrect the boards: firmware 732 → 1.1.0, boot iot-devkit from SD, name G1..G6 (`tools/gflash.sh`). G7: Dec 2.
- [x] 2. Key-only SSH on G1, validated with `sshd -t` before applying (`tools/lockssh.sh`). G2..G7: next power-on.
- [x] 3. G1 drives the SK9822 strip over SPI (owner saw the first 21 LEDs red, Dec 1).
- [x] 4. Spring engine + steering-loaded rules + 7 tests (`server/heart.js`, `test/heart.test.js`); 9 property tests (`test/heart.property.test.js`).
- [x] 5. Hub with the wake chain, live agents, voice, local MCP API (`server/heart-server.js`).
- [x] 6. Board program as a systemd service, deployed to G1 (`board/organ.js`, `tools/deploy-boards.sh`).
- [x] 7. Board relay on fleet1, WireGuard-only (`tools/board-relay.js`).
- [x] 8. Live page `/serenade/` with the waltz and live parts in WebAudio.
- [x] 9. MCP server for Kiro (`server/mcp-serenade.js`).
- [x] 10a. Kit boardd on G1 (owner: "allowed", Dec 2). systemd 216 has no `disable --now`; deploy script fixed.
- [ ] 10b. boardd on G2..G7 when powered (`tools/deploy-boards.sh 2 3 4 5 6 7`). (needs them powered: `tools/deploy-boards.sh 2 3 4 5 6 7`).
- [ ] 11. VL53L0X driver on the boards; wire sensor 1 at the wind key (G2), sensor 2 at the dancers (G3).
- [ ] 12. USB speaker on G4 (voice) when the OTG adapters arrive (Dec 3): the box's voice from the real board.
- [ ] 13. Film the real run for the Devpost video.

## Resurrection Kit (`kit/`): the reusable layer; Serenade is app #1
- [x] 14. `boardd.js` with /status /lights /sense /pixels and a watchdog fade; `sk9822.js`; the simulator runs the same program (`test/kit.test.js`).
- [x] 15. `Fleet` API (sim / direct / relay); the hub drives the boards through it, falling back to organ.js's /organs.
- [x] 16. MCP server `kit/host/mcp.js` (10 tools; board changes need confirm:true); the relay on fleet1 allows the kit paths.
- [x] 17. Scripts: get-capsule, discover, flash, lock-ssh, install, generalized from the proven fleet1 scripts.
- [x] 18. App #2 Vital signs (`kit/examples/vitals.js`); POWER.md, steering, templates; `.kiro/agents` board-doctor + serenade-conductor.
- [ ] 19. Run the kit's flash.sh on G7 (first board resurrected with the kit version, on camera).
- [ ] 20. Load POWER.md in Kiro and the agents in Kiro CLI (not checked).
- [x] 21. Recipes (`kit/host/recipe.js`, `maker.js`, `runner.js`): a plain-English need becomes checked JSON, proven on scenarios in the simulator, then runs on the boards. 4 built-in recipes; `/kit/` page; MCP recipe_make/try/run/stop. Measured: 7/7 doable needs proven first try (10–17 s); 1 refused with the part it needs.
- [ ] 22. Wire a VL53L0X and run one recipe (fridge door or pill box) on the real boards, on camera.
- [x] 23. Spring chain with the scene (R19–R22): heart-server.js wakeNext/sleep no longer return early because a scene
  exists (only a recent conversation pauses new wakes; music never does); quiet() routes notes and sleep lines to the
  journal during a hush or talk; the run-down holds while an eligible board waits; the lamp blinks while Kiro composes;
  scene.js music-stopped fix; board 7 and the eyes in the lists (heart-server.js, brain.cjs, scene.js); "Is anyone
  there?" on the first wind after 10 min of rest; e2e test `test/hub.e2e.test.mjs` with a fake 15.6 s Kiro. _R19–R22_
- [x] 24. Ears flicker at the real key (R23): measured in data/serenade_log.jsonl, every ears sleep came at spring
  0.75 (their dieAt), not from hearing; "full" repeated on each ears re-wake. heart-server.js says "full" once per wind
  (re-armed by "low"/zero); e2e `test/hub-ears.e2e.test.mjs` replays spring 0.75–0.93 with flickering sound. _R23_
