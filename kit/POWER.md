---
name: resurrect-kit
displayName: Resurrection Kit
description: Bring abandoned single-board computers (Intel Galileo Gen 1 first) back to life and give them organs — LED strip, distance sensor, vitals — for your agent to use. Works on simulated boards with no hardware.
keywords: [hardware, galileo, iot, resurrection, led, sensor, mcp, raspberry-pi, retro]
---
# Resurrection Kit

When the user wants to revive an old board, light an LED strip on one, read a sensor on one, or check that their boards are alive, use the `resurrect-kit` MCP tools and follow `steering/resurrect.md`.

- Start with `boards_list` (or `boards_discover` for boards that were never set up).
- Every change to a board (`board_flash`, `board_lock_ssh`, `board_install`) is done twice:
  - first without `confirm`, to show the plan;
  - then with `confirm:true`, once the user agrees.
- After `board_lights`, call `board_see` before you say what the strip shows.
- With `KIT_SIM=1` every tool runs against seven simulated boards. Use this to try an app before touching hardware.

Docs: `README.md` (the 15-minute guide, the app API, what is measured). Templates for your own board: `templates/`.
