#!/bin/bash
# install.sh IP [STRIP=1] [SENSOR=1] [LEDS=150] [MAXBR=4] [NAME=x]  — install or refresh boardd on one board, start it at boot,
# and print its /status. Runs from your machine; set KIT_JUMP=host when the boards sit behind another machine (its key must
# be KIT_KEY there, default ~/.ssh/galileo_ed25519). The board needs only Node 4 (iot-devkit has it); no npm.
set -u
cd "$(dirname "$0")/../board"
IP=${1:-}; shift || true
[[ "$IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || { echo "usage: install.sh IP [STRIP=1] [SENSOR=1] [LEDS=n] [MAXBR=n] [NAME=x]"; exit 2; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
cp boardd.js sk9822.js vl53l0x.js boardd.service "$T/"
echo "PORT=8300" > "$T/boardd.env"
for kv in "$@"; do
  [[ "$kv" =~ ^(STRIP|SENSOR|LEDS|MAXBR|NAME)=[A-Za-z0-9._-]{1,32}$ ]] || { echo "bad setting: $kv"; exit 2; }
  echo "$kv" >> "$T/boardd.env"
done
KEY=${KIT_KEY:-'~/.ssh/galileo_ed25519'}
SSH="ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15 -o BatchMode=yes -o IdentitiesOnly=yes -i $KEY root@$IP"
REMOTE='mkdir -p /home/root/kit && tar -C /home/root/kit -xzf - && cp /home/root/kit/boardd.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable boardd >/dev/null 2>&1; systemctl restart boardd; sleep 12; systemctl is-active boardd; curl -s 127.0.0.1:8300/status || wget -qO- 127.0.0.1:8300/status; echo'
if [ -n "${KIT_JUMP:-}" ]; then tar -C "$T" -czf - . | ssh -o ConnectTimeout=15 -o BatchMode=yes "$KIT_JUMP" "$SSH '$REMOTE'"
else tar -C "$T" -czf - . | ${SSH/'~'/$HOME} "$REMOTE"; fi
