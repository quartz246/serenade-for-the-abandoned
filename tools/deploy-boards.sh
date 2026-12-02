#!/bin/bash
# deploy-boards.sh [board numbers...]  — install/refresh the organ program on Galileos listed in boards/boards.json.
# Runs from this PC; reaches boards through fleet1 with the fleet key. board1 has the strip (STRIP=1).
set -u
cd "$(dirname "$0")/.."
NUMS=${*:-"1 2 3 4 5 6 7"}
for n in $NUMS; do
  ip=$(python3 -c "import json,sys; d=json.load(open('boards/boards.json')); print(d.get('$n',{}).get('ip',''))")
  [ -z "$ip" ] && { echo "board$n: no ip in boards.json, skipped"; continue; }
  env="PORT=8300"; [ "$n" = "1" ] && env="$env
STRIP=1"
  case "$n" in 2|3|6) env="$env
SENSOR=1";; esac          # G2 wind key, G3 dancers, G6 audience: the driver gives up safely if no sensor is wired
  tar -C board -czf - organ.js heart-organ.service $( [ -f board/vl53l0x.js ] && echo vl53l0x.js ) | ssh fleet1 "ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15 -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/galileo_ed25519 root@$ip 'mkdir -p /home/root/heart && tar -C /home/root/heart -xzf - && printf \"%s\n\" \"$env\" > /home/root/heart/organ.env && cp /home/root/heart/heart-organ.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable heart-organ >/dev/null 2>&1; systemctl restart heart-organ; sleep 3; systemctl is-active heart-organ; curl -s 127.0.0.1:8300/status || wget -qO- 127.0.0.1:8300/status'" 2>&1 | sed "s/^/board$n: /"
done
