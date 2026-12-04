#!/usr/bin/env bash
# One Kiro Crew run: the crew-conductor agent wakes the Galileo board agents that are really on the rack, in steering order,
# passes each board's note to the next, then has them hum together.
#   conductor: .kiro/agents/crew-conductor.json   plan: .kiro/crew/serenade-wake.md
#   members:   .kiro/agents/g1.json .. g7.json (organs MCP, BOARD=N); the live ones come from GET /heart/api/state
#   --plan-only: print the plan and exit (no agent install, no gateway, no kirocrew, nothing written under data/)
# Output: data/crew-runs/<UTC stamp>/{result.json,transcript.jsonl,hub-before.json,hub-after.json}
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
KC="$(command -v kirocrew || echo "$HOME/.local/bin/kirocrew")"
PLAN_ONLY=0; [ "${1:-}" = "--plan-only" ] && PLAN_ONLY=1
if [ "$PLAN_ONLY" = 1 ]; then OUT="$(mktemp -d)"; else OUT="$REPO/data/crew-runs/$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$OUT"; fi
STATE="$(curl -s -m 3 http://127.0.0.1:8190/heart/api/state || true)"
# Crew strips mcpServers from project-folder agents, so the agents run from ~/.kiro/agents (installed here) and
# the session starts in a neutral folder with no .kiro/agents of its own (an allowed Crew cwd root).
STAGE="$HOME/workspace/serenade-crew"
[ "$PLAN_ONLY" = 1 ] || mkdir -p "$STAGE"
# Members: boards with real:true, in the wake order from steering (rule line "Wake order: ..."; organ -> board from the JSON block).
MEMBERS_OUT="$(STATE="$STATE" python3 - "$REPO/.kiro/steering/serenade.md" <<'PY'
import json, os, re, sys
md = open(sys.argv[1]).read()
organs = json.loads(re.search(r"```json\n(.*?)```", md, re.S).group(1))["organs"]
board_of = {o["organ"]: o["board"] for o in organs}
order = [w.strip() for w in re.search(r"Wake order: ([a-z, ]+)\.", md).group(1).split(",")]
try:
    boards = json.loads(os.environ["STATE"])["boards"]
    live = [b for b in (board_of[o] for o in order) if boards.get(str(b), {}).get("real") is True]
    print(" ".join("g%d" % b for b in live)); print("Live boards from the hub (real: true): %s." % (", ".join("g%d" % b for b in live) or "none"))
except Exception:
    print("g1 g2 g3 g4 g5 g6"); print("Hub unreachable: using the fallback list g1..g6.")
PY
)"
MEMBERS="$(printf '%s\n' "$MEMBERS_OUT" | sed -n 1p)"; MEMBERS_NOTE="$(printf '%s\n' "$MEMBERS_OUT" | sed -n 2p)"
[ -n "$MEMBERS" ] || { echo "no live boards: nothing to conduct" >&2; exit 2; }
sed -e "s#$REPO#$STAGE#g" -e "s#{{MEMBERS}}#$MEMBERS#" -e "s#{{MEMBERS_NOTE}}#$MEMBERS_NOTE#" "$REPO/.kiro/crew/serenade-wake.md" > "$OUT/plan.md"
if [ "$PLAN_ONLY" = 1 ]; then cat "$OUT/plan.md"; rm -rf "$OUT"; exit 0; fi
"$REPO/tools/crew-install-agents.sh" >/dev/null

# Gateway: reuse a running one, else start it as a capped user unit (dashboard stays on 127.0.0.1:5476).
if ! "$KC" gateway-pid >/dev/null 2>&1 || ! ss -ltn | grep -q '127.0.0.1:5476'; then
  systemd-run --user --unit="kirocrew-gateway-$(date +%s)" -p MemoryMax=4G \
    --setenv=PATH="$PATH" --setenv=HOME="$HOME" --working-directory="$REPO" \
    "$KC" gateway --no-open --no-tunnel
  for _ in $(seq 60); do ss -ltn | grep -q '127.0.0.1:5476' && break; sleep 1; done
fi

printf '%s' "$STATE" > "$OUT/hub-before.json"
set +e
"$KC" chat --headless --agent crew-conductor --cwd "$STAGE" \
  --message-file "$OUT/plan.md" \
  --approval-mode trust --timeout "${CREW_TIMEOUT:-1800}" --json > "$OUT/result.json"
code=$?
set -e
curl -s -m 5 http://127.0.0.1:8190/heart/api/state > "$OUT/hub-after.json" || true
T="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("transcript",""))' "$OUT/result.json" 2>/dev/null || true)"
[ -n "$T" ] && [ -f "$T" ] && cp "$T" "$OUT/transcript.jsonl"
echo "crew run exit=$code  out=$OUT"
python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print({k:r.get(k) for k in ("status","completed","wall_s","credits","exit_code","error")})' "$OUT/result.json" || true
exit $code
