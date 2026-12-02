# Serenade for the Abandoned — tasks

- [x] 1. Resurrect the boards: firmware 732 → 1.1.0, boot iot-devkit from SD, name G1..G6 (`tools/gflash.sh`). G7: Dec 2.
- [x] 2. Key-only SSH on G1, validated with `sshd -t` before applying (`tools/lockssh.sh`). G2..G7: next power-on.
- [x] 3. G1 drives the SK9822 strip over SPI (owner saw the first 21 LEDs red, Dec 1).
- [x] 4. Spring engine + steering-loaded rules + 7 property tests (`server/heart.js`, `test/heart.test.js`).
- [x] 5. Hub with the wake chain, live agents, voice, local MCP API (`server/heart-server.js`).
- [x] 6. Board program as a systemd service, deployed to G1 (`board/organ.js`, `tools/deploy-boards.sh`).
- [x] 7. Board relay on fleet1, WireGuard-only (`tools/board-relay.js`).
- [x] 8. Live page `/serenade/` with the waltz and live parts in WebAudio.
- [x] 9. MCP server for Kiro (`server/mcp-serenade.js`).
- [ ] 10. Deploy the organ program to G2..G7 (needs them powered: `tools/deploy-boards.sh 2 3 4 5 6 7`).
- [ ] 11. VL53L0X driver on the boards; wire sensor 1 at the wind key (G2), sensor 2 at the dancers (G3).
- [ ] 12. USB speaker on G4 (voice) when the OTG adapters arrive (Dec 3): the box's voice from the real board.
- [ ] 13. Film the real run for the Devpost video.
