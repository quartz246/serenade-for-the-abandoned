# Second Shift

**Second Shift takes old boards and gives them a second shift: Kiro agents and Kiro Crew to think with, and senses to work with. Serenade for the Abandoned is our proof of concept: seven Intel Galileo boards from 2013 playing along with a music box. If old boards can sing, they can do a lot more. Give one a job.**

Intel promised 50,000 of these boards to universities in 2013, then stopped making them in 2017. The world made 62 million tonnes of e-waste in 2022, and less than a quarter of it was recorded as recycled. We wrote a kit that brings an old Galileo up to date, and we used it on all seven. If you have one in a drawer, the kit is for you. Sources: [docs/WHY.md](docs/WHY.md).

*Serenade for the Abandoned* is also the name of the film.

Kiroween 2026 entry, category **Resurrection**.

- **Site:** https://serenade-for-the-abandoned.pages.dev
- **Film (3 minutes):** https://youtu.be/nQ4aYdPNnnI
- **How we used Kiro:** [KIRO.md](KIRO.md)

## What is on the site

| Page | What it does |
|---|---|
| [Wind the box](https://serenade-for-the-abandoned.pages.dev/serenade/) | The concert: pick a music-box tune and hear the boards play along. |
| [Second Shift](https://serenade-for-the-abandoned.pages.dev/wizard/) | Old boards put back to work with Kiro agents. A step-by-step preview: say what you need, pick boards by what they sense, read the tasks. It ends with a real job Kiro built and ran on the boards. |
| [Kiro Concerto](https://serenade-for-the-abandoned.pages.dev/kiro-concerto/) | The film, with subtitles and with a voice. |
| [Build one](https://serenade-for-the-abandoned.pages.dev/build/) | Every build step, the wiring, the printable cases and the parts list. |
| [Hear them](https://serenade-for-the-abandoned.pages.dev/play/) | Recordings of the boards. |

The site is a static copy built from this repository (`npm run pages:build`). The real boards sit in one room; the site never controls them.

## The seven boards

Each board is an Intel Galileo Gen 1 with one sense, called its organ, and its own Kiro agent (`.kiro/agents/g1.json` to `g7.json`). Through the organs MCP server an agent can use its own board's organ and no other board's.

| Board | Organ | What it has |
|---|---|---|
| G1 | lights | a 150-LED strip |
| G2 | heart | a distance sensor at the wind key |
| G3 | light | a second distance sensor, read for its light level and flicker |
| G4 | voice | 1-bit sound out of its serial jack, with no sound card |
| G5 | eyes | a camera in the room, through the hub |
| G6 | ears | a microphone in the room, through the hub |
| G7 | memory | a log of past plays on its SD card |

When someone winds the box, the boards wake in the order heart, light, voice, lights, memory, eyes, ears. Each board's agent writes a note to the next board and its own part. When the spring runs down they stop in reverse order. The order and the voice rules live in one steering file, `.kiro/steering/serenade.md`.

## Run it without hardware

Linux, Node 22.

```
npm ci
npm run try        # seven simulated boards on http://localhost:8190/serenade/
npm test           # the test suite
npm run pages:build   # the static site, into dist/pages
```

`npm run try` runs the real board program seven times on your machine, with built-in lines in place of live agent calls. For live agents, install Kiro CLI, log in (`kiro-cli login`) and run `npm run serenade`.

With real boards: [kit/README.md](kit/README.md) takes a Galileo from its 2013 factory firmware to a board the hub can use.

## Where things are

| Folder | What is in it |
|---|---|
| `.kiro/` | Kiro agents, steering, specs and hooks |
| `server/` | the hub: the spring, the wake chain, the agents' notes and parts |
| `kit/` | the kit: board program, flashing scripts, the organs service and MCP server |
| `tools/` | the concert engine, the wizard's workshop, the site build, the Kiro task runner |
| `web/` | the pages the hub serves |
| `deploy/pages/` | the pages and data that exist only on the static site |
| `test/` | unit, property and end-to-end tests |
| `docs/` | sources for the claims, the build book, wiring diagrams |

## Who wrote what

Kiro CLI wrote the code changes from Dec 3 2026, 12:14, each from a spec in `.kiro/specs/`. Before that, and for the specs, reviews and documents, we worked with another AI coding assistant. [KIRO.md](KIRO.md) gives the dates and the counts.

The repository also holds an early detective game, DAEMON, written Nov 30 – Dec 1 2026 on the same server. Serenade for the Abandoned uses that server as its hub.

## Third-party work and licence

[THIRD_PARTY.md](THIRD_PARTY.md) lists everything we did not write. The code is under the [MIT licence](LICENSE).
