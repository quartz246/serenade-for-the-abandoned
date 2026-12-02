# Resurrection Kit

Give a dead board organs. The kit brings old Intel Galileo boards back to life (Intel abandoned them in 2017), then lets your app, or an agent through MCP, light them, read their senses and check their vitals. It works the same on real boards and on simulated ones.

**Serenade for the Abandoned** (`../README.md`) is app #1 built on it. App #2, **Vital signs**, is `examples/vitals.js`, about 40 lines.

```
 your app / Kiro agent
      │  host/fleet.js (JS API)  or  host/mcp.js (MCP tools)
      ▼
 host/relay.cjs  (optional: when your machine can't reach the boards' LAN)
      ▼
 board/boardd.js on each board — /status  /lights  /sense  /pixels
      ├ board/sk9822.js   LED strip on SPI   (DI→IO11, CI→IO13)
      └ board/vl53l0x.js  distance sensor on I2C
```

## Try it with no hardware (1 minute)
```
npm install
KIT_SIM=1 node kit/examples/vitals.js --once     # app #2 on seven simulated boards
node --test test/kit.test.js test/recipe.test.js # renderer, fleet, MCP server, recipes, runner: 14 tests
KIT_SIM=1 node kit/host/runner.js kit/recipes/fridge-door.json    # a recipe on simulated boards
```
`KIT_SIM=1` runs the real board program (`boardd.js`) seven times on this machine, on ports 8301–8307. Board 1 draws its strip in memory. Your app talks to them exactly as it would talk to real boards.

## Bring your own board back (about 15 minutes, most of it waiting)

This was proven on 7 Galileo Gen 1 boards on Dec 1–2 2026; board 7 went through these exact scripts end to end. You need:
- the board;
- its 5 V supply;
- a micro-SD card with Intel's iot-devkit image;
- Ethernet;
- a USB cable to a Linux machine on the same LAN.

| # | Step | Command | What happens |
|---|---|---|---|
| 0 | Get the firmware | `kit/scripts/get-capsule.sh` | Intel deleted it. The Internet Archive kept it. Checked by md5 `edb4432b…`. |
| 1 | Find it | `kit/scripts/discover.sh` | Lists each Galileo (MAC `98:4f:ee:…`) and its state: `factory`, `telnet`, `ssh` or `boardd`. |
| 2 | Flash it | `kit/scripts/flash.sh 4c63 board7` | Opens a shell through USB, checks firmware 732, then writes 1.1.0. After about 10 minutes it boots Linux from the SD card and gets its name. |
| 3 | Lock it | `kit/scripts/lock-ssh.sh 192.168.1.70` | Makes root SSH key-only. The new config is tested on the board (`sshd -t`) before it replaces the old one. |
| 4 | Give it organs | `kit/scripts/install.sh 192.168.1.70 STRIP=1 SENSOR=1` | Installs `boardd` as a service that starts at boot. |
| 5 | Use it | `KIT_BOARDS=boards.json node your-app.js` | `fleet.lights(1, {fill:'#ff8800'})` |

**Why step 2 exists:** factory firmware 732 (2013) ignores the SD card. Version 1.1.0 boots it. If the board is behind another machine, run steps 1–3 there and set `KIT_JUMP=that-host` for step 4.

## The app API (`host/fleet.js`)
```js
import { Fleet } from './kit/host/fleet.js';
const fleet = await Fleet.fromEnv();       // KIT_SIM=1, or KIT_BOARDS=boards.json [+ KIT_RELAY=http://host:8399]
await fleet.status(1);                     // {name, uptime, load, tempC, strip, sensor, lights} or null if silent
await fleet.lights(1, { fill: '#ff8800', level: 0.5 });
await fleet.lights(1, { segments: [{ on: true, color: '#e05050', pattern: [1,0,0,1] }], size: 21, step: 0.25 });
await fleet.lights(1, { pixels: ['#ff0000', '#00ff00'] });
await fleet.sense(2);                      // {mm, at} from the board's distance sensor
```

**Safety:** lights fade out `hold` seconds after your last call. The default is 10 s and the maximum is 3600, so an app that crashes never leaves a strip lit.

## Recipes: from one sentence to a working board
A person types a need: "Tell me when the fridge door is left open."

1. **An agent writes a recipe** (`host/maker.js`). A recipe is small JSON with a sensor, a condition (held for, since, before or after a time, board silent or hot) and an action (light or speak). The agent also writes 2–4 scenarios: when the recipe must turn ON, and the near miss where it must stay off.
2. **The kit checks the recipe and runs every scenario in the simulator** (`host/recipe.js`). If anything fails, the agent sees exactly what failed and gets one more try. If today's senses can't meet the need, it says which part would.
3. **The runner** (`host/runner.js`) runs proven recipes on the boards every second. It lights the strip and speaks when a recipe turns on.
   - Real boards need `confirm:true` and the owner's machine. The public page never touches real boards.
   - The browser runs the same engine for the "try it yourself" panel.

| Recipe | What it does |
|---|---|
| `recipes/fridge-door.json` | red blink once the door has been open for 60 s |
| `recipes/pillbox.json` | amber reminder 9:00–12:00 if nobody has reached into the box since 6:00 |
| `recipes/porch-light.json` | warm light for 30 s when someone comes to the door after dark |
| `recipes/board-doctor.json` | red when a board stops answering or overheats |

**Measured, Dec 2 2026.** 8 fresh needs went through the live agent (Claude Sonnet, standing in for a Kiro agent):
- 7 came back proven on the first try, in 10–17 s each.
- "Let me know when the dryer stops" was refused, with a part named: a vibration sensor or a clamp-on current sensor.
- **Limits:** "proven" means the recipe passes the agent's own scenarios. A person still reads the plain summary before running it on a real board.


| Tool | Does |
|---|---|
| `boards_list`, `board_status` | which boards answer, and their temperature, load, strip and sensor |
| `board_lights`, `board_see` | light the strip, then read back what it actually shows (LED runs and colors) |
| `board_sense` | the latest distance reading |
| `boards_discover` | scan the LAN for Galileos and their states |
| `board_flash`, `board_lock_ssh`, `board_install` | bring a board back. **Nothing happens without `confirm:true`**: the agent gets the plan first. A simulated fleet never runs them. |
| `job_log` | follow a flash running in the background |
| `recipe_make`, `recipe_try` | a plain-English need becomes a recipe, proven in the simulator |
| `recipe_run`, `recipe_stop` | run a proven recipe on the boards (`confirm:true` for real ones) |

Add it to Kiro with `kit/mcp.json` (or the `.kiro/settings/mcp.json` in this repo). `steering/resurrect.md` tells the agent the safe order of steps. It also lists the lessons that cost us a board for an hour.

## Make it yours
- `templates/steering-hardware.md` — a steering file for your board's measured facts.
- `templates/organ-spec.md` — a requirements template (EARS) for giving a board one organ, with each requirement tied to a test.
- Another board? `boardd.js` needs only Node 4+ and, for the strip, libmraa. On a Raspberry Pi or a BeagleBone, swap `sk9822.open()` for your SPI library. The HTTP API stays the same.

## What is measured (Dec 2 2026)
| Claim | Status |
|---|---|
| Steps 0–3 (capsule, discover, flash, lock) | measured on 6 boards with the scripts these came from (`tools/gflash.sh`, `tools/lockssh.sh`), then on board 7 (Dec 2, 09:40–09:52 PST) with the kit scripts themselves: discover found it, flash.sh took firmware 732 → 1.1.0 (`0x01010000`, root on SD) in 4 min, lock-ssh.sh made logins key-only, install.sh started boardd. Running them found and fixed 3 bugs: the LAN guess picked a VPN address (the board could not fetch the capsule; the md5 check stopped it before anything was written), DONE was printed before SSH answered, and a re-run after lock-ssh logged in without the key yet said "named". The factory board also never asked for a network address; flash.sh now asks it over USB (KIT_TTY) — that step was run by hand on board 7, not yet through the script. |
| `boardd.js` on a real Galileo | measured on boards 1 and 7. Board 1 (Dec 2, ~01:00 MST): installed with `install.sh` via a jump host, starts at boot, drives the strip over SPI at ~15 frames/s; a `fill` request read back as 150 lit pixels from `/pixels`. Strip power was unplugged, so not yet seen by eye with the kit version. |
| `boardd.js` renderer, fleet API, MCP server (14 tools), recipes, runner | 14 tests pass, on simulated boards |
| VL53L0X driver | not checked (no sensor wired yet). It reports "nothing wired" cleanly when no sensor is present (measured). |
| Loading `POWER.md` as a Kiro Power | not checked |
