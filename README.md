# Serenade for the Abandoned

Intel launched the Galileo in 2013 and abandoned it in 2017. We found seven of them, still in their boxes, and one
old wind-up music box. Wind the key, and the boards wake one by one. Each board writes a note to the next about
what it senses, then writes its own part and sings along with the waltz, so every play is different. When the
spring runs down, they fall asleep again, one by one, until someone else comes.

**Live:**
- https://kiro.viaboxwarehouse.com/serenade/: one shared music box; everyone on the page winds the same spring.
- https://kiro.viaboxwarehouse.com/kit/: **Old boards, new jobs.** Type what you need in plain words, and an agent turns it into a recipe for a resurrected board, tested in a simulator.

**Why it matters.** Old single-board computers (Galileos, first Raspberry Pis, Edisons, BeagleBones) sit in drawers as e-waste. We give them new jobs.
- Serenade is built on the **Resurrection Kit**. The kit brings a dead board back in about 15 minutes, then makes it useful to anyone who can say what they need.
- For example, "Blink when grandma's pill box isn't opened by 9am" becomes a recipe. The kit checks the recipe and tests it on scenarios in a simulator, and only then runs it on a real board.
- Measured on Dec 2:
  - 7 of 7 everyday needs the current sensors can handle came back proven on the agent's first try, in 10–17 s each.
  - A need the sensors can't handle ("when the dryer stops") got an honest answer instead: it needs a vibration sensor.
- Serenade is the first thing we built with it: the boards learning to sing again.

## Reviewer quick start (2 minutes, no hardware, no accounts, works offline)
```
npm install
npm run try                 # open http://localhost:8190/serenade/ and click the wind key
```
`npm run try` starts seven simulated boards. Each one runs the real board program on this machine. Its board notes are written offline, from fallback lines. With the Claude CLI installed, `npm run serenade` writes them live.

To check that it works:
- `npm test`: 76 tests, including the spring's property tests, the kit and the recipes. Then open `/kit/`: with no agent online it falls back to the closest built-in recipe and says so.
- `npm run kit:vitals`: app #2 on the same kit.
- `npm run kit:mcp`: the MCP server an agent uses.

## Built on the Resurrection Kit (`kit/`): bring your own dead board back
Recipes are the kit's apps, written as data, not code. Four built-in recipes ship with it: fridge door left open, pill box not opened by 9am, porch light at night, board doctor. Any plain sentence can become a new one:
- on the `/kit/` page;
- with the MCP tool `recipe_make`;
- with `recipe_run`, which runs a proven recipe on the real boards. Real boards need `confirm:true`.

Serenade is app #1 on a reusable kit that anyone can point at their own abandoned boards:
- scripts that take a factory Intel Galileo to Linux and SSH in about 15 minutes;
- a board program with lights, sense and vitals over HTTP;
- a JS API and an MCP server, so agents can do the same;
- a simulator, steering, spec templates and a Kiro Power entry.

App #2 (`kit/examples/vitals.js`, about 40 lines) shows every board's temperature and load on the strip. See [kit/README.md](kit/README.md).

## What is real (measured, Dec 2 2026)
| | status |
|---|---|
| 7 of 7 Galileo Gen 1 boards updated from 2013 firmware (732) to 1.1.0, booting Linux from SD, SSH (board 7 with the kit's own scripts, Dec 2) | measured |
| Board G1 drives a 150-LED SK9822 strip over SPI (DI→IO11, CI→IO13), 182 frames/s raw | measured |
| Kit board program (`kit/board/boardd.js`) running as a service on G1 and G7, live-controlled by the hub | measured (Dec 2): G1 answers through the relay and its strip program draws what the hub sends |
| Each board's note and part written live by a language model (Claude standing in for Kiro agents) | measured |
| G2..G7 running the board program | not yet (they were powered off overnight) |
| Wind-key / dancer distance sensors (VL53L0X) | driver written, not tested (not wired) |
| The box's voice from a real speaker on a board | not yet (USB adapters arrive Dec 3) |

The web page always shows which boards are real (answering on the network) and which are simulated.

## How it works
```
 browsers ──ws──▶ hub (server/heart-server.js) ──▶ kit Fleet ──▶ relay (fleet1) ──▶ Galileos (kit/board/boardd.js)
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
- `.kiro/settings/mcp.json`:
  - `server/mcp-serenade.js`: Kiro can read the box, wind it, put a board to sleep or wake it, and speak through it.
  - `kit/host/mcp.js`: Kiro can find, revive, lock and light the boards. Every board change needs `confirm:true`.
- `.kiro/agents/`:
  - `board-doctor` revives boards with the kit.
  - `serenade-conductor` runs the box during a show.
- `.kiro/steering/resurrect.md` pulls in the kit's safety rules. Each rule cost us real time.
- `test/heart.property.test.js`: property tests on the spring (300 random action scripts each, seeded, shrinking to the shortest failing prefix).
  - Checked properties: spring bounds; awake boards always form a prefix of the chain; sleep and wake events alternate; run-down order; the waltz and the dancer meter are inverses; the key counter.
  - Four deliberately broken engines were each caught.

## Run
```
npm install
npm run try                                   # offline: 7 simulated boards, fallback lines, no voice
npm run serenade                              # hub + page on :8190 with live agents (Claude CLI) and the real boards
npm test                                      # 76 tests
kit/scripts/flash.sh <mac> <name>             # resurrect a factory Galileo (on a machine on its LAN)
tools/deploy-boards.sh [1..7]                 # install the kit's board program on Serenade's boards
```

Earlier games built on the same boards (DAEMON, the mystery) are in `archive/` and `server/`.
