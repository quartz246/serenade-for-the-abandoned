# ops/systemd: the Serenade rack as real user units

**Status: draft. Nothing in this folder is linked, enabled or started yet.**
Written by another AI coding assistant (the lead's docs workflow, plan item 17), not by Kiro. Kiro run
20261203T225311Z-spring-chain lists the 13 unit files only because they were written while it ran; see the
attribution note in its summary.md. The public /kiro/ page lists them under that run too
(web/mystery/kiro/data.json, read 16:32), because tools/kiro-index.mjs reads only a run's "Files changed" section.

Drafted Dec 3 2026, 15:53–16:10 machine clock (UTC-7), and corrected after a fact check from 16:29. The sources
are the live units, read only with `systemctl --user cat` and `show` and `ss -ltnp`, plus the user journal, the
kernel log, `nvidia-smi` and `nmcli`.

- The app must stay up, free and unrestricted, until judging ends on **Jan 29 2027 at 13:00 PT** (14:00 on
  this machine's clock; rules :99 and :229). These units alone cannot ensure that: see "Not covered by these units".
- Measured at 16:02 on Dec 3, and still true at 16:30:
  - 10 of the 12 services below are transient `systemd-run` units in `$XDG_RUNTIME_DIR/systemd/transient/`,
    so a reboot drops them.
  - 9 of those 10 have `Restart=no`, so a crash drops them too.
  - Only daemon-solo and board-brain have unit files, and only those two are enabled.
- Linger is on for this user (`loginctl show-user` says `Linger=yes`). An enabled user target therefore
  starts at boot with no login.

Once enabled, `serenade-rack.target` should bring all twelve services back after a reboot or a crash and keep
retrying (inferred from `Restart=always`, `StartLimitIntervalSec=0` and `Linger=yes`; no reboot or crash test run
yet).

## The units

Paths in "Listens / writes" are under `web/mystery/`. Each MemoryMax is today's value; none is new. "Peak" is the
most memory each service is known to have used: the highest "memory peak" the user journal logged for it since
Nov 30 (systemd logs one at some stops, not all), or its MemoryPeak since its last start (`systemctl --user show`,
16:30 Dec 3), whichever is higher.

| Unit | What it does | Listens / writes | MemoryMax | Peak | Today |
|---|---|---|---|---|---|
| daemon-solo | The hub: every page, the heart (spring, wake chain) and the kit (recipes). The cloudflared tunnel points here. | 127.0.0.1:8190 | 5G | 307 MiB | unit file, enabled |
| board-brain | Lends Kiro (or Claude) to the agents on the boards | 192.168.2.21:8302, 127.0.0.1:8303 | 5G | 2 GiB: hit the old 2G cap (OOM, 00:31 Dec 3); 587 MiB since 00:39 | unit file, enabled |
| organsd | Organ tools for the boards and the g1–g7 Kiro agents (built by Kiro CLI) | 0.0.0.0:8195 | 512M | 264 MiB | transient, Restart=always |
| strip-mapper | The lamp-map page, plus the senses relay | 0.0.0.0:8193; `live/senses.json` every 200 ms | 200M | 25 MiB | transient, Restart=no |
| g2-sensor-live | Board2's winding sensor over SSH | `live/g2.json` every 150 ms | 300M | 24 MiB | transient, Restart=no |
| fleet-live | Board discovery and status; starts the G3 candle stream | `fleet/status.json` every 1 s; `live/g3.json` | 400M | 141 MiB | transient, Restart=no |
| ears-worker | Phone clips to words and notes (faster-whisper; mainly GPU 1, plus 256 MiB on GPU 0) | 127.0.0.1:8194 | 4G | 957 MiB | transient, Restart=no |
| notes-worker | basic-pitch: music to notes | 127.0.0.1:8196 | 3G | 414 MiB | transient, Restart=no |
| violin-worker | DDSP violin and the concert engine (GPU 1 only) | 127.0.0.1:8198 | 6G | 1.2 GiB (journal, 13:38 and 15:44 stops; 43 starts on Dec 3) | transient, Restart=no |
| tune-lab | The /ears/ lab: detection, violin and concert jobs, the Kiro "feel" | 127.0.0.1:8197 | 1G | 615 MiB (journal, 13:35 stop) | transient, Restart=no |
| kiro-index | Data for the /kiro/ page | `kiro/data.json` every 5 s | 300M | 31 MiB | transient, Restart=no |
| phone-awake | ADB wake keys to the room phone, every 600 s | 192.168.2.10:5555 | 100M | 3 MiB | transient, Restart=no |
| serenade-rack.target | Wants all twelve; WantedBy=default.target | | | | new |

**strip-mapper, g2-sensor-live and fleet-live carry the winding and candle senses, so they are not optional.**
The hub reads both senses from `live/senses.json`:

- Winding: board2's sensor → g2-sensor-live → `live/g2.json` → strip-mapper → `live/senses.json` → hub.
- Candle: board3's sensor → the stream that fleet-live starts → `live/g3.json` → strip-mapper → `senses.json` → hub.

At 15:57, GET /heart/api/state showed `senses.heart` fresh, aimed, with threshold 8.65, and `senses.light`
fresh. At 16:18 and 16:31 both were null: all six boards had been offline since about 15:58. If strip-mapper,
g2-sensor-live or fleet-live is down, or board 2 or 3 is off, the hub stops feeling the key or the candle.

tune-lab has peaked at 615 MiB of its 1 GiB (journal, 13:35 stop); its 15:52 run reached 585 MiB within 11
minutes. A feel runs kiro-cli inside this unit (tools/tune-lab.mjs:176), and one kiro-cli held 477–533 MiB RSS at
board-brain's 00:31 OOM (kernel log). A feel during an audio decode (tune-lab.mjs:25, :122) could therefore hit
the cap (inferred, not tested).

## What changed from today

Everything else is copied from `systemctl --user cat`. Two checks were run on Dec 3, and again after the
corrections:

- A script expanded `%h` and compared the drafts with the live units. ExecStart, WorkingDirectory,
  MemoryMax, Environment and EnvironmentFile match for 11 of the 12 units. phone-awake differs only as
  listed below.
- `systemd-analyze --user verify` passes on all 13 files (exit 0; it also prints one line about
  claimbrand-bridge.service, another project's missing unit file, which does not affect these units).

The changes:

- **All units:**
  - `Restart=always`, `RestartSec=3`, and `StartLimitIntervalSec=0`, so systemd never gives up.
  - `PartOf=serenade-rack.target` and `WantedBy=serenade-rack.target`.
  - The home folder is written as `%h`, which resolves to the same paths.
- **daemon-solo:** a new Description (the old one still said "DAEMON single-player prototype"). RestartSec
  goes from 2 to 3.
- **board-brain:** `After=network-online.target` is dropped. The user manager has no such unit
  (`LoadState=not-found`), so it never ordered anything. If the LAN address comes up late at boot, the bind
  fails and the unit retries every 3 s (inferred from kit/host/brain.cjs:98, which has no error handler; not
  tested).
- **organsd:** RestartSec goes from 100 ms to 3 s.
- **The other 9:** Restart goes from no to always.
- **phone-awake:**
  - Its stamp goes to the journal. Before, it was appended to a session scratch file under /tmp, which a
    reboot deletes and which nothing else reads.
  - WorkingDirectory is set like the other units. Before, it was the home folder.
- **Clock:** every unit carries `#Environment=TZ=America/Los_Angeles`, commented out. See "Clock" below.

## Not in this folder

- **cloudflared**, the public tunnel. It is a system unit, already enabled and active, and its config sends
  the public hostname to 127.0.0.1:8190. A user target cannot order itself against a system unit.
- **The Kiro Crew gateway** (`kirocrew gateway`, 127.0.0.1:5476).
  - Today it is a transient unit. `tools/crew-run.sh` and `tools/crew-concert.sh` start one whenever none
    is running.
  - The hub never calls it: server/ and kit/ contain no reference to it.
  - Its peak so far is 2,151 MiB, under an 8G cap set with `systemctl set-property`.
- **`tools/night-watch.sh`**, the board temperature guard. It is not running, and it still points at
  192.168.1.70 through fleet1, while `boards/boards.json` has board1 at 192.168.2.25.
- **The boards' own services** (boardd and agentd). They run on the boards.
- **One-shot runs:** Kiro task runs (`tools/kiro-task.sh`) and Crew runs.
- **A health check** (GET /heart/api/health plus a 5-minute timer). It is planned but not written yet.
- **192.168.2.21:8321** is strata-arc-lan.service, another project's system unit (`ss -ltne` shows its cgroup);
  the app does not use it.

## Not covered by these units

The units keep the services running. These also decide whether judges find a working app until Jan 29:

- **The Cloudflare IP lock.** The public hostname is IP-locked to the owner at Cloudflare (server/kit-server.js:97;
  review-digest rules-4), so judges may be blocked whatever these units do. Owner.
- **Board power at night.** The boards are switched off at night (plan B6). All six have been offline since about
  15:58 today (fleet/status.json, read 16:32), and the senses with them. Owner (B6).
- **Kiro access after Dec 31.** Redeemed hackathon credits expire Dec 31 at 23:59 PT (rules :136; review-critic
  point 5); whether another Kiro plan covers January: not checked. Without Kiro, board-brain's Kiro provider fails
  with no silent fallback (kit/host/brain.cjs:8), and tune-lab's feel fails too (tools/tune-lab.mjs:176). Owner.
- **This PC's 192.168.2.21 after a reboot** (see "Hard-coded addresses").

## Install

- **Who:** the lead or the owner, never Kiro. The steering (`.kiro/steering/build-with-kiro.md:12`) lets Kiro
  restart only tune-lab and violin-worker.
- **When:** not during filming, and not during a Crew run or a Kiro run.
- **First:** commit `ops/`. It is untracked today (see "Live working tree").
- **What restarts:** step 2 restarts each of the 10 transient services once. They are back within seconds where
  measured: violin-worker answers 6.2–6.6 s after start (journal, four restarts 15:52–16:17 Dec 3), notes-worker
  after 0.6 s. ears-worker loads Whisper on its first clip after the restart (not measured). The hub and
  board-brain do not restart.

**Order matters.** Do not link `serenade-rack.target` before step 4. Once the target is loaded, its `Wants=`
keeps a stopped transient unit loaded, so its transient file stays and step 2 cannot replace it. This
follows from systemd's unit garbage-collection rules; it was not tested here. The loop checks for it
and stops.

```bash
R=~/kaggle/kiroween/daemon/ops/systemd
U=~/.config/systemd/user
T="$XDG_RUNTIME_DIR/systemd/transient"
B=~/.local/state/serenade-rack/backup-$(date +%Y%m%dT%H%M%S)
mkdir -p "$B"

# 1. Check the files (offline, touches nothing) and save today's transient definitions.
#    verify exits 0; its one line about claimbrand-bridge.service (another project's missing unit file) is not ours.
systemd-analyze --user verify "$R"/*.service "$R"/serenade-rack.target
for u in organsd strip-mapper g2-sensor-live fleet-live ears-worker notes-worker violin-worker tune-lab kiro-index phone-awake; do
  systemctl --user cat "$u.service" > "$B/$u.transient.service"
done

# 2. The 10 transient units, one at a time. The least critical go first; the senses chain goes last.
for u in kiro-index phone-awake tune-lab notes-worker violin-worker ears-worker organsd fleet-live g2-sensor-live strip-mapper; do
  systemctl --user stop "$u.service"
  systemctl --user reset-failed "$u.service" 2>/dev/null
  for i in 1 2 3 4 5; do [ -e "$T/$u.service" ] || break; sleep 1; done
  if [ -e "$T/$u.service" ]; then
    systemctl --user start "$u.service"          # brings back today's transient unit at once
    echo "STOP: $u is still transient (see Troubleshooting)"; break
  fi
  systemctl --user link "$R/$u.service"
  systemctl --user daemon-reload
  systemctl --user start "$u.service"
  sleep 3
  echo "$u: $(systemctl --user is-active "$u.service")  $(systemctl --user show -p FragmentPath --value "$u.service")"
done

# 3. The hub and board-brain: swap the unit file under the running process. No restart.
systemctl --user disable daemon-solo.service board-brain.service    # removes their default.target links
mv "$U/daemon-solo.service" "$U/board-brain.service" "$B/"
systemctl --user link "$R/daemon-solo.service" "$R/board-brain.service"
systemctl --user daemon-reload
systemctl --user show -p ActiveState,MainPID,NRestarts daemon-solo.service board-brain.service   # same PIDs as before

# 4. The target: link it, then enable it at boot with every unit inside it.
systemctl --user link "$R/serenade-rack.target"
systemctl --user daemon-reload
systemctl --user enable serenade-rack.target daemon-solo.service board-brain.service organsd.service \
  strip-mapper.service g2-sensor-live.service fleet-live.service ears-worker.service notes-worker.service \
  violin-worker.service tune-lab.service kiro-index.service phone-awake.service
systemctl --user start serenade-rack.target      # starts only units that are not already running

# 5. The job board: close the rows of the old units (the 4 OVERDUE at 16:31, and the daemon-solo row from Nov 30,
#    which the rack now covers), then register the rack. `job` reads --log as a file and flags STALE after
#    20 min without a write; strip-mapper rewrites senses.json every 200 ms.
for n in ears-worker strip-mapper fleet-live g2-sensor-live daemon-solo; do
  job done --name "$n" --result "replaced by serenade-rack.target"
done
job start --lane kiroween --name serenade-rack --host local --unit serenade-rack.target \
  --log ~/kaggle/kiroween/daemon/web/mystery/live/senses.json \
  --goal "rig up through Jan 29 14:00 MST (judging ends 13:00 PT)" \
  --eta-min $(( ($(date -d '2027-01-29 14:00' +%s) - $(date +%s)) / 60 ))
```

`daemon-reload` reloads the whole user manager, so it also picks up any unit-file edits another project left
unloaded. It restarts nothing.

## Check after install

```bash
systemctl --user is-enabled serenade-rack.target daemon-solo board-brain organsd strip-mapper g2-sensor-live \
  fleet-live ears-worker notes-worker violin-worker tune-lab kiro-index phone-awake      # 13 x "enabled"
systemctl --user list-dependencies serenade-rack.target                                  # 12 units, all green
ls "$XDG_RUNTIME_DIR/systemd/transient/" | grep -E '^(organsd|strip-mapper|g2-sensor-live|fleet-live|ears-worker|notes-worker|violin-worker|tune-lab|kiro-index|phone-awake)\.service$'   # prints nothing
curl -s http://127.0.0.1:8190/heart/api/state | python3 -c 'import json,sys; s=json.load(sys.stdin)["senses"]; print(s.get("heart") is not None, s.get("light") is not None)'   # True True (needs boards 2 and 3 on and online)
journalctl --user -u phone-awake -n 3 --no-pager                                         # a "wake keys sent" line within 10 min
systemctl --user kill -s KILL kiro-index.service; sleep 5; systemctl --user show -p NRestarts,ActiveState kiro-index.service   # NRestarts 1, active
```

The full test is a real reboot, followed by the same checks. It has not been run.

## Everyday use

- `systemctl --user restart tune-lab.service` restarts one unit; the rest keep running.
- `systemctl --user stop serenade-rack.target` stops all twelve, the public hub included, so do not use it as a
  quiet-hours switch during judging (rules :229). For quiet hours, stop only the board-facing units
  (strip-mapper, g2-sensor-live, fleet-live, phone-awake) and keep daemon-solo up. The owner decides (B6).
- `systemctl --user start serenade-rack.target` brings them all back.
- To restart the hub, use `tools/safe-restart.sh`. It refuses while players of the old DAEMON game are connected
  (server/mystery-server.js:74) but does not count /serenade/ viewers, so check `viewers` in GET
  /heart/api/state first.
- `journalctl --user -u <unit> -f` shows a unit's log. phone-awake now logs here too.
- Start and stop these services with `systemctl`, not `systemd-run`. The `Run: systemd-run ...` comments at
  the top of `tools/*-worker.py` describe the old way. Once a unit file exists, `systemd-run --unit=<same name>`
  refuses to start.

## Clock

Measured at 15:56 on Dec 3. Re-checked at 16:37, with the same result for the three venv Pythons; system
tzdata is 2026f.

| What | Reads |
|---|---|
| `date`, timedatectl, systemd, the journal | America/Vancouver, 15:56 MST (UTC-7) |
| Node v22.23.2 (ICU tz 2026a), no TZ | 14:56 (UTC-8) |
| Node with `TZ=America/Los_Angeles` | 14:56 (UTC-8), no change |
| Python 3 (system tzdata), no TZ | 15:56 MST (UTC-7) |
| Python with `TZ=America/Los_Angeles` | 14:56 PST (UTC-8) |

Recipes use Node's local clock (`getHours` and `setHours` in `kit/host/recipe.js:124-125`). They therefore
already run on UTC-8, an hour behind `date` on this machine. UTC-8 is also PT, the zone the hackathon rules
use.

Uncommenting `Environment=TZ=America/Los_Angeles` in every unit puts all twelve on UTC-8:

- The Node units do not change.
- The Python workers and phone-awake's `date` stamp move from UTC-7 to UTC-8.
- The journal's own timestamps stay on the system zone.

Decide once for all units: a mix is worse than either choice. review-critic.md point 2 recommends adding
`Environment=TZ=America/Los_Angeles` to the Node and Python units at the 18:45 restart. Measured here, that
changes only the Python workers and phone-awake; the Node units, recipes included, already run on UTC-8. The
line stays commented until the owner or the lead decides.

## Things to know

- **Hard-coded addresses:** board1 is 192.168.2.25 (strip-mapper), board2 is 192.168.2.24 (g2-sensor-live), the
  phone is 192.168.2.10 (phone-awake), and this PC is 192.168.2.21 (board-brain). They are fixed only inside these
  units. If one changes, edit the unit, run `systemctl --user daemon-reload`, and restart that unit.
  - The boards and the phone use DHCP, and the routers are known to re-issue addresses (review-digest
    secrets-8). A lease change would break the senses, the strip, and the board identity in organsd and
    board-brain, with no alert.
  - This PC: 192.168.2.21 is not in NetworkManager's profile for eno1 (`nmcli`: ipv4.method auto, no static
    address; 16:35 and 16:45). NetworkManager's own DHCP lease is 192.168.2.23, and this router's leases never
    expire (lease time 4294967295 s), so "valid_lft forever" in `ip addr` does not prove a static address here.
    Whether .21 comes back after a reboot: not checked. If it does not, board-brain cannot bind and the boards'
    agents get no replies (inferred).
  - Owner: DHCP reservations for boards 1–7 and the phone, and a fixed 192.168.2.21 for this PC (none checked).
- **GPU:** violin-worker uses only GPU 1, the RTX 3060 (it sets CUDA_VISIBLE_DEVICES, tools/violin-worker.py:6).
  ears-worker works on GPU 1 but also holds a 256 MiB CUDA context on GPU 0, the RTX 3090 (nvidia-smi, 16:16 and
  16:32), because it passes device_index=1 without CUDA_VISIBLE_DEVICES (tools/ears-worker.py:18). Owner or lead
  decision: `Environment=CUDA_VISIBLE_DEVICES=1` plus `Environment=EARS_GPU=0` in ears-worker.service would keep
  it off the 3090 (a change from today's unit; not tested). Whether the driver is ready when the user manager
  starts at boot: not checked. If the GPU is missing at start, violin-worker may come up on the CPU (inferred).
- **Secrets:** daemon-solo reads its secrets from `%h/kaggle/.env`, as it does today, and no unit holds a
  secret value. That file is shared with other projects. A hub-only file holding just OPENAI_API_KEY would
  narrow it; that is the owner's call.
- **Live working tree:** the units run the code in `~/kaggle/kiroween/daemon` as it is on disk, and
  `systemctl --user link` points at the files in this folder.
  - An edit under `web/mystery/` is live at once (server/mystery-server.js:36 reads each file per request), and
    so is a file read on every call, such as the voice rules in `.kiro/steering/serenade.md`
    (server/serenade-ai.js:20). Other code changes take effect at the unit's next restart, and unit-file edits
    at the next daemon-reload.
  - `ops/` is untracked today (`git status`: `?? ops/`). Commit it before step 2, or a `git clean -fd` or
    `git stash -u` deletes the files these links point to.
  - To run production from a frozen copy after the deadline: change WorkingDirectory in the copy's 12 service
    files, then run `systemctl --user disable` on the 13 units, `link` the copy's 13 files, `enable` them
    again, `daemon-reload`, and restart the target, which restarts the public hub too (not tested):
    `sed -i 's#^WorkingDirectory=%h/kaggle/kiroween/daemon$#WorkingDirectory=%h/<frozen copy>#' *.service`

## Troubleshooting and rollback

- **"STOP: X is still transient":** something still references X. Run
  `systemctl --user show -p WantedBy,RequiredBy,ConsistsOf X.service`. If serenade-rack.target is listed,
  it was linked too early. Fix it with `systemctl --user disable serenade-rack.target` (this also removes
  its link), then `systemctl --user daemon-reload`, then rerun step 2 for the units that are left.
- **A unit will not come up:** read `journalctl --user -u X -n 50`. The unit retries every 3 s until you
  run `systemctl --user stop X`.
- **Hub and board-brain back on their old files (no restart).** Use B, the backup folder from step 1:
  ```bash
  systemctl --user disable daemon-solo.service board-brain.service    # also removes the links
  mv "$B/daemon-solo.service" "$B/board-brain.service" ~/.config/systemd/user/
  systemctl --user daemon-reload
  systemctl --user enable daemon-solo.service board-brain.service
  ```
- **Nothing from this folder at boot:** `systemctl --user disable serenade-rack.target`.
- **The other 10 units** run the same commands as before, so leaving them linked is the safe state. Their
  transient definitions are saved in `$B/*.transient.service`.
