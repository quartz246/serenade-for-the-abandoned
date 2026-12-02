# DAEMON
A Kiro agent haunts seven resurrected Intel Galileo boards (discontinued 2017) in a dark warehouse.
It moves by **writing**: every token of its spell flashes the LEDs of the board it is on.
You hold one camera. It sees two boards. Catch it before it reaches the host.

## Run
```
npm install
GHOST=test npm start          # scripted stand-in ghost, no Kiro needed
npm start                     # the real ghost: Kiro over ACP (needs kiro-cli, logged in)
BOARDS=boards/boards.json npm start   # drive real Galileos
npm test                      # fairness contract (property tests)
```

## Hardware status (honest)
| | status |
|---|---|
| Galileo Gen 1 #1 on the network, root shell via USB upload channel | measured Nov 30 |
| Reboot time | measured ~66 s |
| SPI frame write to `/dev/spidev1.0` (pxa2xx hardware SPI) | measured, no strip attached yet |
| SK9822 strip lights | not checked (strip arrives Dec 1; pin mux to D11/D13 not checked) |
| USB webcams on Galileo (`uvcvideo.ko` present) | not checked (OTG adapters arrive Dec 3) |

## Kiro
- `.kiro/steering/` — the ghost's voice and spell language; product rules.
- `.kiro/specs/fairness/` — the fairness contract (EARS), mirrored 1:1 by `test/game.test.js`.
- `.kiro/agents/daemon-ghost.json` — the ghost agent (no tools: its only power is the pen).
- `.kiro/settings/mcp.json` — the 7 boards as MCP tools (`server/mcp-boards.js`).
- `.kiro/hooks/` — rule changes re-run the fairness tests.
