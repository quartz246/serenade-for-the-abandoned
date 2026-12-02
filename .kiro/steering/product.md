---
inclusion: always
---
# Serenade for the Abandoned — product

Intel launched the Galileo in 2013 and killed it in 2017. We found seven of them, still in their boxes, and one old
wind-up music box. Serenade for the Abandoned brings them back: wind the box, and the boards wake one by one, write
to each other about what they sense, and sing along with the waltz using parts they compose on the spot. When the
spring runs down they fall asleep again, until someone else comes. A small piece about abandonment and coming back.

Category: Resurrection (dead hardware, revived with Kiro).

## What is real, what is simulated (never blur this)
- Real: 7 Intel Galileo Gen 1 boards, firmware updated 2013 → 1.1.0 and booted from SD (iot-devkit Linux), each
  running `board/organ.js`. Board G1 drives a real 150-LED SK9822 strip over SPI.
- Real: the boards' notes and parts are written live by language-model agents, every play.
- Simulated until wired: any board that is not answering on the network is drawn on the web page as "sim".
  The page must always say which boards are real. Never claim hardware we did not measure.
- The wind-key and dancer sensors (VL53L0X) are optional; without them, the web page's key winds the spring.

## Rules for the code
- `.kiro/steering/serenade.md` is the single source of truth for wake/sleep order, voice, and lines.
- The hub (`server/heart-server.js`) owns the one shared spring. Browsers can only wind (rate-limited); the
  mutating API is local-only (MCP), never reachable through the public tunnel.
- The board program runs on Node 4 (no npm on the boards): plain JavaScript, no dependencies.
- Any change to a board's system config must be validated on the board before it is applied
  (e.g. `sshd -t -f new_config` before swapping sshd_config). A bad config once locked us out of board1.
- The boards stand in one straight row behind the box. Never draw or describe them in a ring.
