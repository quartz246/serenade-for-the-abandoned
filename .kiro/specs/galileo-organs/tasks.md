# Galileo organs — tasks

- [x] 1. `kit/host/organs.cjs`: pure logic per design (organ map read from `.kiro/steering/serenade.md`, toolsFor, allowed, boardForIp, checkMood, clip, view). _R1, R3, R4_
- [x] 2. `test/organs.test.js`: property test (seeded, 2000 cases) for allowed() and boardForIp(); unit tests for mood, clip, view with missing senses. _R6_
- [x] 3. `kit/host/organsd.cjs`: HTTP service on :8195, identity by source IP, fixed handlers only, hub reads/writes, sing via Piper + board-say.sh. _R2, R3, R4_
- [x] 4. `kit/board/organ`: Node 4 ES5 CLI, no deps. _R2, R3_
- [x] 5. `kit/host/organs-mcp.cjs`: stdio MCP, BOARD=N exposes only that board's tools. _R5_
- [x] 6. `.kiro/agents/g1.json`…`g7.json`. _R5_
- [ ] 7. Deploy: organsd as a user service; `organ` to each board's /home/root/galileo-agent/; append its usage to AGENT_NOTES. _R2_
- [ ] 8. On hardware: board 2's agent answers "is anyone winding you?" with `organ feel`. _R6_
- [x] 9. `hum` tool for every board (R2): organs.cjs COMMON gains 'hum'; organsd POSTs hub /heart/api/hum {organ, seconds ≤ 60, kind hum|ah} (503 until the hub has it); organ CLI + MCP + g agents + tests updated. _R2, R5, R6_
- [x] 10. `view()` for `listen` and `look` uses the hub's real fields (senses.ears, scene.heard/tune/talk/look); unit tests with real-shaped and null data. _R3, R6_
- [x] 11. Fresh-clone fix: `test/fixtures/boards.json` (7 boards, RFC 5737 addresses 192.0.2.11-17, MACs 02:00:00:00:00:0N); `test/organs.test.js` reads it instead of gitignored `boards/boards.json`; `organsd.cjs` falls back to `boards/boards.example.json` (one log line) when `boards/boards.json` is missing; `ORGANS_BOARDS` and `o.boardsFile` still win. _R6_
