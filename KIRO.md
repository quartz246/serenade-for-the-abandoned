# How we used Kiro

> **Who did what.** Times are MST (UTC-7, the build machine's clock); `docs/kiro-log/` folder names are UTC. Numbers as of Dec 3 2026, 16:47.
>
> - **Nov 30 16:41 – Dec 2 20:12 · another AI coding assistant:** 77 commits before Kiro was on this machine (hub, kit, simulator, pages, audio).
> - **Dec 2 22:03 · Kiro CLI installed.** From 22:12 the boards think with Kiro.
> - **Dec 2 23:31 · Kiro CLI** builds the organ layer from the `galileo-organs` spec (three headless runs, to 00:41).
> - **Dec 3 00:45 · Kiro Crew** runs five board agents as a wake chain on the real rack.
> - **Dec 2 22:25 – Dec 3 12:12 · another AI coding assistant:** 27 more commits, not through Kiro; the last (cdffd56, 12:12) is concert work from before the 12:11 rule (`.kiro/specs/concert-engine/tasks.md`).
> - **From Dec 3 12:11 · our rule:** every code change goes through Kiro (`tools/kiro-task.sh`, agent `builder`). Since 12:14 Kiro CLI has written every code change: 13 "built by Kiro CLI" commits with run logs; the rest are 7 specs and one run-summary note. Files committed after they were built (e.g. Kiro's organs and runner, another AI coding assistant's pre-rule Crew tools and pages) name their author in the commit message; Kiro's run logs keep the build times.
> - **Who writes what:** another AI coding assistant writes the specs, reviews Kiro's diffs and prepares every commit; in "built by Kiro CLI" commits the code is Kiro's.
> - **Kiro's share (inferred):** about 2,300 lines of code and tests (1,372 in its 13 commits, 898 in the organs and runner) and 9 of the 17 agents.
> - **Still on Claude:** the `/kit/` recipe maker (`kit/host/maker.js`), the hub's older DAEMON game (`server/mystery-ai.js`), a `/minds/` switch that can put board agents on Claude (default: Kiro), and a logged fallback for failed Kiro calls (0 of 24 hub calls fell back).

## 1. Kiro IDE, CLI, Web, Crew

We used Kiro CLI 3.8.1 and Kiro Crew 0.14.1, not Kiro IDE (not installed on the build machine) or Kiro Web.

- **Kiro CLI is the boards' mind and our builder.** Our services and build runner call `kiro-cli chat --no-interactive --agent <name>`; 24 of 24 logged hub calls went to Kiro, median 7.7 s (`data/agent_calls.jsonl`).
- **Kiro Crew is the conductor:** one agent spawns the board agents, passes each note on, then starts the hum.

What differed:
- Headless CLI denies tools that need approval (the first organ build lost its shell 3 times), so the runner passes `--trust-tools` with 5 named tools, never `--trust-all-tools`.
- Crew needs an OS sandbox: our first run was refused (`host_sandbox_unavailable`) until `tools/crew-sandbox.sh` added an AppArmor profile.
- Crew drops `mcpServers` from project-folder agents, so `tools/crew-install-agents.sh` installs ours into `~/.kiro/agents`.
- Speed: one `spawn_run` for all six members cut Crew's run on the same box recording from 171.5 s (two at a time, no parts) to 96.2 s (6 parts); the concert now moves on at batch-done (47 s into the waltz run; `data/play/crew-concert*`).

**Evidence:** [docs/kiro-log/](docs/kiro-log/) (23 Kiro build runs, also listed live at `/kiro/`); Crew runs: `data/crew-runs/`.

**Measured:** 160 Kiro CLI sessions from Dec 2 22:12 to Dec 3 16:17 (57 board-brain, 41 serenade-voice, 29 concert-feel, 17 builder, 16 other), and 11 Crew conductor runs with 48 member runs (Kiro's session records).

**Limit:** the concert times are single runs; commit 991abb1's "171 s -> 26 s" counts only to batch-done.

## 2. Custom agents

17 agents in `.kiro/agents/`; 14 are of three kinds (the other three are in the limit):
- **Minds without tools** (Kiro CLI): `board-brain` thinks for each Galileo's agent loop; `serenade-voice` writes the boards' notes and lines; `concert-feel` turns words like "sad" into concert settings; `eyes` (read only) describes a photo from the room phone (so far only a test image). They answer; they cannot act.
- **Bodies** (Kiro Crew members): `g1`–`g7`, one per board, each limited to 5 shared organ tools plus its own sense, through the organs MCP server.
- **Workers:** `builder` (Kiro CLI: read, write, shell, steering as resources, two hooks); `crew-conductor` and `concert-conductor` (Kiro Crew: spawn and watch members).

Impact: every code change follows one agent's rules, and no board's agent can act for another.

**Evidence:** [.kiro/agents/](.kiro/agents/)

**Measured:** 13 of 17 agents have run. Kiro wrote 9 of them (`g1`–`g7`, `builder`, `concert-feel`).

**Limit:** `board-doctor`, `board-minds`, `serenade-conductor` and `g7` have never run.

## 3. Agent hooks

- **Three Kiro IDE hooks** (`.kiro/hooks/*.kiro.hook`, Dec 1–2: spring tests on steering changes, a Node 4 check before deploys, "listen to the boards") never ran: no Kiro IDE is installed.
- **Two Kiro CLI hooks** on `builder`: `agentSpawn` shows `git status --short`, `stop` runs `npm test`.

Our real automation is the build loop in `tools/kiro-task.sh` (task, `npm test`, summary), which Kiro built from its own spec. At 12:53 Dec 3 a Kiro run edited the runner mid-run and crashed it. We wrote requirement R9 and suggested a `sed -i` proof; Kiro found `sed -i` cannot reproduce the crash (it writes a new file; bash keeps reading the old one), wrote an in-place proof, and showed the old runner failing (exit 2) and the new one finishing.

**Evidence:** [docs/kiro-log/20261203T195638Z-workflow-self-edit/output.log](docs/kiro-log/20261203T195638Z-workflow-self-edit/output.log)

**Measured:** hook output in 0 of 17 builder sessions and 0 of 21 run logs; an `npm test` result in 16 of 19 run summaries (latest: 112 pass, 0 fail). Five were written by hand, and say so.

**Limit:** we can't show a hook firing; one leftover process with the `stop` hook's command (12:32 Dec 3) suggests it may fire (inferred).

## 4. Spec-driven development

Each spec has `requirements.md` (numbered R1, R2…, some in EARS form, many with a number to hit), `design.md`, and `tasks.md`, whose tasks cite their requirements (45 of 47 in the five newest specs). Kiro builds the tasks, ticks them and leaves a log per run. Kiro wrote one spec itself (`kiro-workflow`, for its runner) from our requirements.

- **The organs.** One headless run wrote the code for spec tasks 1–6 but could not run it: its shell was denied. Two more runs added tasks 9–10 and passed 14/14, then 16/16 tests; tasks 7–8 (deploy, on-hardware check) are unticked. Kiro flagged that our prompt's port (8194) contradicted the design (8195), and marked three hub field names it could not find as guesses that report "not available" if missing.
- **Spec vs vibe.** The concert engine's tasks 1–8 were vibe-coded by another AI coding assistant, with no spec, in 10 commits (Dec 3 09:39–12:12). From task 9 the tasks went to Kiro, most with a number to hit. Task 9's was "no late blocks": Kiro's first try gave 17, its second 0, and it reported the cost (first sound at 10.5 s instead of 6.2 s).

**Evidence:** [.kiro/specs/](.kiro/specs/)

**Measured:** that first organs run took 243 s (Kiro's session record).

**Limit:** the scene the live hub runs got its spec only at 15:53 Dec 3 (serenade R19–R22); Kiro built it at 16:10 (commit a0d7cf1), live only after the next hub restart.

## 5. Steering docs

The biggest difference: **one steering file (of six) that the code also reads.** `serenade.md` holds a JSON block (each board's organ, the wake and sleep order, the spring's timing, every fixed line) and the voice rules in prose. Three modules read it as config, so one edit changes the engine, the tools and the voices together: `server/heart.js` (the spring and the wake/sleep order), `kit/host/organs.cjs` (the board-to-organ map behind the MCP tools) and `server/serenade-ai.js` (the prose: every board agent's voice rules).

`build-with-kiro.md` (`inclusion: always`) holds the build rules. At 12:30 Dec 3 a task asked Kiro to restart a service. Kiro wrote the code, then stopped: "I held off because `.kiro/steering/build-with-kiro.md` says not to restart services". At 12:55 we had Kiro add a narrow exception there: it may restart the two dev services, never the public hub.

**Evidence:** [docs/kiro-log/20261203T192914Z-concert-feel-engine/output.log](docs/kiro-log/20261203T192914Z-concert-feel-engine/output.log) (lines 18–20)

**Measured:** 3 modules read one steering file as config.

**Limit:** the `builder` prompt also forbade restarts, so the refusal is not steering alone; at 12:14 a default-agent session that predated the build rules did restart that service when asked.

## 6. MCP

Of our three MCP servers, the one that changed what was possible is `organs` (`kit/host/organs-mcp.cjs`, Kiro-built from the spec). Started with `BOARD=N`, it lists only that board's tools; the organs service refuses (403) a board asking for another board's organ. In the 00:45 Crew wake, `g2` read its key sensor (105 mm away, score 3.18 vs threshold 8.65), `g4` sang through its serial jack for 1.5 s, and the conductor passed each note to the next board. Without MCP, a sense would have meant a shell, and nothing would keep a board in its own lane.

The other two: `resurrect-kit` (20 tools to find, flash, lock, light and program boards) and `serenade` (5 tools for the box and its boards).

**Evidence:** [data/crew-runs/20261203T074531Z/](data/crew-runs/20261203T074531Z/)

**Measured:** the live hub's journal went from 0 to 5 notes in that 211.8 s run (4.31 credits).

**Limit:** Kiro CLI sessions have never called an MCP tool (160 sessions, built-in tools only), so `resurrect-kit` and `serenade` have no Kiro calls yet.

## 7. Property-based testing (PBT)

Two seeded property suites:
- **Spring engine** (`test/heart.property.test.js`, by another AI coding assistant on Dec 2, before Kiro): 9 properties on the real steering rules: 7 replay 300 seeded random cases each (6 shrink a failure to its shortest failing prefix), 2 check 2,000 and 500 seeded samples. Requirements: the spring stays in [0, 1]; awake boards always form a prefix of the chain; a run-down sleeps them in reverse order and begs at most once.
- **Least privilege** (`test/organs.test.js`, by Kiro from spec R6): a board may call only the shared tools and its own, and only `boards.json` addresses and this machine get in (2000 seeded cases each).

At 00:39 Dec 2 we broke the engine four ways (no hysteresis, the plea no longer once only, the wind capped at 3 half-turns, no upper clamp on the spring). The property suite failed on each.

**Evidence:** [test/heart.property.test.js](test/heart.property.test.js)

**Measured:** 4 of 4 broken engines caught.

**Limit:** that check ran before Kiro, on the property file only, so it does not show unit tests would miss them; its record is a session transcript.

## 8. Kiro powers

We used no power but wrote one for the kit: `kit/POWER.md` (`resurrect-kit`), with `kit/mcp.json` (the 20-tool server; `KIT_SIM=1` for simulated boards) and `kit/steering/resurrect.md` (show the plan first; change a board only with `confirm:true`). The repo wires the same without a power: `.kiro/settings/mcp.json` starts the server and `.kiro/steering/resurrect.md` includes the kit's rules (`#[[file:kit/steering/resurrect.md]]`).

**Evidence:** [kit/POWER.md](kit/POWER.md)

**Measured:** installed 0 times (no `~/.kiro/powers` folder on the build machine; all 10 Kiro `powers.log` files are empty).

**Limit:** no third-party power either; outside tools (basic-pitch, DDSP, faster-whisper, Piper) come in through our own code.
