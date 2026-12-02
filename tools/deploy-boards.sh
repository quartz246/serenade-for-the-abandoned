#!/bin/bash
# deploy-boards.sh [board numbers...]  — Serenade's boards: install the Resurrection Kit's board program (boardd) on the
# Galileos in boards/boards.json, through fleet1. G1 drives the strip (STRIP=1); G2 (wind key) and G3 (dancers) read
# a VL53L0X (SENSOR=1; boardd carries on without one). Retires the older heart-organ program first (same port;
# systemd 216 on iot-devkit has no "disable --now").
set -u
cd "$(dirname "$0")/.."
NUMS=${*:-"1 2 3 4 5 6 7"}
B='ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15 -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/galileo_ed25519'
for n in $NUMS; do
  ip=$(python3 -c "import json; d=json.load(open('boards/boards.json')); print(d.get('$n',{}).get('ip',''))")
  [ -z "$ip" ] && { echo "board$n: no ip in boards.json, skipped"; continue; }
  opts=(); [ "$n" = "1" ] && opts+=(STRIP=1); case "$n" in 2|3) opts+=(SENSOR=1);; esac
  ssh fleet1 "$B root@$ip 'systemctl stop heart-organ >/dev/null 2>&1; systemctl disable heart-organ >/dev/null 2>&1; true'"
  KIT_JUMP=fleet1 bash kit/scripts/install.sh "$ip" "${opts[@]}" 2>&1 | sed "s/^/board$n: /"
done
