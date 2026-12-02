# Serenade for the Abandoned

Intel launched the Galileo in 2013 and abandoned it in 2017. We found seven of them, still in their boxes, and one
old wind-up music box. Wind the key, and the boards wake one by one. Each board writes a note to the next about
what it senses, then writes its own part and sings along with the waltz, so every play is different. When the
spring runs down, they fall asleep again, one by one, until someone else comes.

**Live:** https://kiro.viaboxwarehouse.com/serenade/ — one shared music box; everyone on the page winds the same spring.

## What is real (measured, Dec 2 2026)
| | status |
|---|---|
| 6 of 7 Galileo Gen 1 boards updated from 2013 firmware (732) to 1.1.0, booting Linux from SD, SSH | measured |
| Board G1 drives a 150-LED SK9822 strip over SPI (DI→IO11, CI→IO13), 182 frames/s raw | measured |
| Board program (`board/organ.js`) running as a service on G1, live-controlled by the hub | measured |
| Each board's note and part written live by a language model (Claude standing in for Kiro agents) | measured |
| G2..G7 running the board program | not yet (they were powered off overnight) |
| Wind-key / dancer distance sensors (VL53L0X) | driver written, not tested (not wired) |
| The box's voice from a real speaker on a board | not yet (USB adapters arrive Dec 3) |

The web page always shows which boards are real (answering on the network) and which are simulated.

## How it works
```
 browsers ──ws──▶ hub (server/heart-server.js) ──▶ board relay (fleet1) ──▶ Galileos (board/organ.js)
                     │ heart.js        the spring: wind, run down, who may be awake
                     │ serenade-ai.js  each board's agent: a note to the next board + its own 24-step part
                     │ tts.js          the box's voice
                     └ .kiro/steering/serenade.md   wake/sleep order, thresholds, voice, lines (loaded at start)
```

## Kiro
- `.kiro/steering/serenade.md` — the single source of truth: wake order, sleep levels, the boards' voice, the lines. The engine loads its JSON block; the agents get its prose.
- `.kiro/steering/product.md`, `hardware.md` — what is real vs simulated; measured hardware facts.
- `.kiro/specs/serenade/` — requirements (EARS, each mapped to a test or measurement), design, tasks.
- `.kiro/hooks/` — rule changes re-run the engine tests; board-program changes deploy to the boards; a manual "listen to the boards" check.
- `.kiro/settings/mcp.json` — `server/mcp-serenade.js`: Kiro can read the box, wind it, put a board to sleep or wake it, and speak through it.

## Run
```
npm install
npm start                                     # hub + page on :8190 (mystery-server hosts /serenade/)
HEART_SIM=1 SERENADE_AI=off TTS=off npm start # offline: no boards, fallback lines, no voice
node --test test/heart.test.js                # the spring engine (7 tests)
tools/gflash.sh <mac-suffix> <name>           # resurrect a factory Galileo (runs on fleet1)
tools/deploy-boards.sh [1..7]                 # install the board program
```

Earlier games built on the same boards (DAEMON, the mystery) are in `archive/` and `server/`.
