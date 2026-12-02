# Serenade for the Abandoned — design

```
 browsers ──ws /heart/ws──┐                     ┌── G1 organ.js ── SPI ── 150-LED strip
 (wind key, waltz audio)  │                     ├── G2 organ.js ── VL53L0X at the wind key   (when wired)
                          ▼                     ├── G3 organ.js ── VL53L0X at the dancers    (when wired)
 Kiro ──MCP stdio──▶ heart-server.js ──HTTP──▶ board-relay (fleet1, WireGuard only) ──▶ G4..G7 organ.js
   (mcp-serenade.js)     │  heart.js (spring engine, pure, tested)
                         │  serenade-ai.js (each board's agent: note + part)
                         │  tts.js (the box's voice, cached per line)
                         └─ .kiro/steering/serenade.md  (order, thresholds, voice, lines: loaded at start)
```

- **heart.js**: pure engine. `wind()`, `measure()`, `tick(now)`; emits `sleep`/`wake`/`low`/`zero` events. Time
  only enters through `tick`, so every rule is a deterministic test (test/heart.test.js).
- **heart-server.js**: the one shared spring; the wake chain (one board at a time; the next board's agent starts
  writing while the current note is shown); pushes organ states to G1 when they change (≤ every 2 s keep-alive);
  polls every board's `/status` every 5 s; reads sensors at ~8 Hz when present; local-only API for MCP.
- **serenade-ai.js**: two calls per board, in parallel: the note (to the next board, from what its organ senses)
  and the part (24 eighth-note steps, A natural minor, validated). Fallbacks keep the chain moving.
- **organ.js** (on each Galileo, Node 4, no deps): `/status`, `/sensor`, `POST /organs`; G1 renders 7 segments
  at ~20 fps with breathing, the flicker of a board falling asleep, a fade-in on waking, and pulses on its part.
- **Web page** (`web/mystery/serenade/`): the box, the dancers turning at the waltz speed, the row of boards,
  the boards' journal, the waltz and every awake board's part synthesized in the browser (WebAudio), slowing and
  drifting out of tune as the spring runs down.
- **Board fleet tools**: `tools/gflash.sh` (firmware + SD boot), `tools/lockssh.sh` (key-only SSH, validated),
  `tools/deploy-boards.sh` (install the organ program as a systemd service), `tools/board-relay.js`.
