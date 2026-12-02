#!/bin/bash
# night-watch.sh — overnight health log for board1 + the hub, every 10 min. Stops the organ program if the chip passes 85 °C.
LOG=${1:-/home/user/kaggle/kiroween/daemon/data/night-watch.log}
B='ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15 -o BatchMode=yes -i ~/.ssh/galileo_ed25519 root@192.168.1.70'
for i in $(seq 1 60); do
  R=$(timeout 40 ssh fleet1 "$B 'echo \$(cat /sys/class/thermal/thermal_zone0/temp) \$(cut -d\" \" -f1 /proc/loadavg) \$(systemctl is-active heart-organ) \$(free -m | awk \"/Mem/{print \\\$4}\")'" 2>&1 | tail -n 1)
  set -- $R; T=${1:-NA}
  H=$(curl -s -m 5 127.0.0.1:8190/heart/api/state | python3 -c "import json,sys; d=json.load(sys.stdin); print('spring', d['spring'], 'plays', d['plays'], 'real', ''.join(str(o['board']) for o in d['organs'] if o['real']))" 2>/dev/null)
  echo "$(date -Is) board1 temp_mC=$T load=${2:-NA} organ=${3:-NA} freeMB=${4:-NA} | hub: ${H:-DOWN}" >> "$LOG"
  if [[ "$T" =~ ^[0-9]+$ ]] && [ "$T" -gt 85000 ]; then timeout 30 ssh fleet1 "$B 'systemctl stop heart-organ'"; echo "$(date -Is) TOO HOT: stopped heart-organ on board1" >> "$LOG"; fi
  sleep 600
done
