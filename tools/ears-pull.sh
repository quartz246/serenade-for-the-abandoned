#!/bin/bash
# Copy finished Ears recordings (*.wav, not *.wav.part) off a board into data/ears/<board-ip>/ for the cloud agents.
#   tools/ears-pull.sh BOARD_IP [--delete]     (--delete removes each file from the SD card after a verified copy)
set -e
IP=$1; DEL=$2
D=$(cd "$(dirname "$0")/.." && pwd); OUT=$D/data/ears/$IP; mkdir -p "$OUT"
O="-o ConnectTimeout=6 -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -i $HOME/.ssh/galileo_ed25519"
LIST=$(ssh $O root@$IP 'cd /home/root/ears 2>/dev/null && for f in *.wav; do [ -f "$f" ] && echo "$f $(wc -c < "$f")"; done' 2>/dev/null | grep -v -e post-quantum -e "store now" -e "may need" || true)
n=0
while read -r f size; do
  [ -z "$f" ] && continue
  [ -f "$OUT/$f" ] && [ "$(wc -c < "$OUT/$f")" = "$size" ] && continue
  scp -q $O "root@$IP:/home/root/ears/$f" "$OUT/$f"
  if [ "$(wc -c < "$OUT/$f")" = "$size" ]; then n=$((n+1)); [ "$DEL" = --delete ] && ssh $O root@$IP "rm -f /home/root/ears/$f" >/dev/null 2>&1; fi
done <<< "$LIST"
echo "pulled $n new file(s) from $IP into $OUT"
