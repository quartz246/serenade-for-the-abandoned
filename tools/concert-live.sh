#!/usr/bin/env bash
# The serenade's line to the room. The concert gateway (tools/concert-gate.mjs, 127.0.0.1:8312) is reached from the
# mirror through a public tunnel (user unit concert-tunnel). This reads the tunnel's public address from its journal
# and writes it to deploy/pages/serenade/live.json, the one place the page learns it from. Run it after the tunnel
# starts, then build and deploy the mirror. With no tunnel it writes {"api": ""}: the page then plays recorded runs.
#   tools/concert-live.sh           write live.json from the running tunnel and check that the gateway answers through it
#   tools/concert-live.sh none      write {"api": ""} (recorded runs only)
set -euo pipefail
cd "$(dirname "$0")/.."
out=deploy/pages/serenade/live.json
if [ "${1:-}" = none ]; then echo '{"api":""}' > "$out"; echo "live.json: no gateway (recorded runs only)"; exit 0; fi
# the journal can hold the addresses of earlier starts: take the newest one through which the gateway answers
url=""
for u in $(journalctl --user -u concert-tunnel --no-pager -o cat 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tac | awk '!seen[$0]++' | head -5); do
  if curl -fsS -m 10 "$u/api/concert/hello" 2>/dev/null | grep -q '"ok":true'; then url=$u; break; fi
done
if [ -z "$url" ]; then echo '{"api":""}' > "$out"; echo "no tunnel address in the journal of concert-tunnel answers: live.json emptied" >&2; exit 1; fi
printf '{"api":"%s"}\n' "$url" > "$out"
echo "live.json: $url (the gateway answers through it)"
