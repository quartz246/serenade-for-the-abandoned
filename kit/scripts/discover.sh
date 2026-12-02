#!/bin/bash
# discover.sh [a.b.c]  — find Intel Galileo boards (MAC 98:4f:ee:…) on this machine's LAN and say what state each is in.
# Run it on a machine on the boards' LAN. Output, one line per board:  IP MAC STATE
#   factory = no shell on the network yet (firmware 732: use flash.sh)   telnet = USB trick already opened a shell
#   ssh     = boots Linux from SD, ready for lock-ssh.sh + install.sh     boardd = the kit's board program answers on :8300
set -u
ME=$(ip -4 route get 1.1.1.1 2>/dev/null | grep -o 'src [0-9.]*' | cut -d' ' -f2)
P=${1:-${ME%.*}}
[[ "$P" =~ ^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || { echo "usage: discover.sh a.b.c (got '$P')"; exit 2; }
for i in $(seq 1 254); do (ping -c1 -W1 "$P.$i" >/dev/null 2>&1 &); done; sleep 4
ip neigh | grep -i " lladdr 98:4f:ee" | while read -r ip _ _ _ mac _; do
  s=factory
  timeout 2 bash -c "</dev/tcp/$ip/23" 2>/dev/null && s=telnet
  timeout 2 bash -c "</dev/tcp/$ip/22" 2>/dev/null && s=ssh
  timeout 2 bash -c "</dev/tcp/$ip/8300" 2>/dev/null && s=boardd
  echo "$ip $mac $s"
done | sort -t. -k4 -n
