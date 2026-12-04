# Galileo organs — design

```
board N: agentd (Kiro thinks) ──shell──▶ organ feel        (Node 4 CLI on the board, /home/root/galileo-agent/organ)
                                            │ HTTP, caller identified by source IP
                                            ▼
host:  kit/host/organsd.cjs  :8195  ── reads ──▶ hub GET  127.0.0.1:8190/heart/api/state  (senses, scene, lamps, minds)
       (checked handlers only)      ── writes ─▶ hub POST /heart/api/mood {organ,mood,seconds}
                                                  hub POST /heart/api/say  {text,organ,kind:'say'|'note',to?}
                                    ── sing ───▶ Piper TTS (tts/.venv) → tools/board-say.sh <board4-ip> wav speech
Kiro:  .kiro/agents/gN.json ──MCP──▶ kit/host/organs-mcp.cjs (BOARD=N) ──HTTP──▶ organsd (as board N, from localhost)
```

## Files
- `kit/host/organs.cjs` — pure logic, no I/O: `ORGANS` (board→organ from serenade.md JSON), `COMMON = ['me','lamp','say','note','hum']`,
  `OWN = {lights:'lamps', heart:'feel', light:'see', voice:'sing', eyes:'look', ears:'listen', memory:'recall'}`,
  `toolsFor(board)`, `allowed(board, tool)`, `boardForIp(ip, boards)`, `checkMood(word, words)`, `clip(text, 200)`,
  and `view(tool, state)` which turns hub state into the tool's answer (plain JSON, "not available" when missing).
- `kit/host/organsd.cjs` — HTTP service. `GET /tools`, `GET /<tool>`, `POST /<tool>` (JSON body). Identity = source IP → board;
  from 127.0.0.1 / the host's own LAN IP a `?board=N` is required. Binds `ORGANS_BIND` (default 0.0.0.0) `ORGANS_PORT` (8195).
- `kit/host/organs-mcp.cjs` — stdio MCP server (JSON-RPC 2.0, protocol 2024-11-05, no deps). Tools = `toolsFor(BOARD)`, each forwards to organsd.
- `kit/board/organ` — Node 4 (ES5) CLI for the board: `organ <tool> [args]`, prints JSON, exit 0/1. Server from `ORGANS_URL`
  (default `http://192.168.2.21:8195`).
- `.kiro/agents/g1.json`…`g7.json` — Kiro custom agents.
- `test/organs.test.js` — node:test, incl. a property test with seeded random boards/tools/IPs (no deps).

## Hub contract (kiroween-23 adds the two POSTs; until then organsd answers 503 "hub has no mood/say yet")
- mood: `{organ, mood ∈ MOOD_WORDS, seconds ≤ 60}` → lamp shaded by the hub's existing mood layer.
- say: `{text ≤ 200, organ, kind, to?}` → journal + page + phone speaker.
- hum: `{organ, seconds ≤ 60, kind: 'hum'|'ah'}` → that board joins the choir on the phone speaker and control room (WebAudio formant voices, its own chord tone).

## Sing (voice board only)
Piper wav (speaker per organ, as `server/tts.js` PIPER_VOICE['organ:voice']) → `tools/board-say.sh 192.168.2.31 file speech`.
One at a time (busy → 409). Returns `{seconds}` measured from the wav length.
