#!/bin/bash
# flash.sh MAC NAME  — update a factory Galileo Gen 1 (fw 732) to 1.1.0 so it boots its SD card's Linux, then name it.
# Run it on a Linux machine on the boards LAN with the board USB (client port) plugged in. Needs ~/.galileo/firmware.cap (get-capsule.sh)
# KIT_NET=a.b.c picks the LAN if auto-detect is wrong. Needs passwordless sudo for the USB serial. KIT_TTY=/dev/ttyACMn limits it to that one port (other boards stay untouched). MAC: full (98:4f:ee:00:4c:63) or the last 2 bytes (4c63). Proven on 6 boards, Dec 1 2026.
set -u
lan_net(){ [ -n "${KIT_NET:-}" ] && { echo "$KIT_NET"; return; }   # the boards' LAN: first real interface (skips VPN/docker/bridges)
  ip -4 -o addr show scope global | grep -Ev " (wg|docker|br-|veth|tun|tap|virbr)[^ ]*" | grep -o "inet [0-9.]*" | head -n1 | cut -d" " -f2 | sed "s/\.[0-9]*$//"; }
SUF=$(echo "${1:-}" | tr A-Z a-z | tr -d ":-" | grep -o "....$" | sed "s/^\(..\)\(..\)$/\1:\2/"); NAME=${2:-}; NET=$(lan_net)
[[ "$SUF" =~ ^[0-9a-f]{2}:[0-9a-f]{2}$ && "$NAME" =~ ^[a-z][a-z0-9-]{0,15}$ ]] || { echo "usage: flash.sh MAC NAME"; exit 2; }
[ -f $HOME/.galileo/firmware.cap ] || { echo "no ~/.galileo/firmware.cap: run get-capsule.sh first"; exit 1; }
log(){ echo "$(date +%T) [$NAME] $*"; }
for i in $(seq 1 254); do (ping -c1 -W1 $NET.$i >/dev/null 2>&1 &); done; sleep 4
IP=$(ip neigh | grep -i "98:4f:ee:00:$SUF" | cut -d' ' -f1 | head -n1)
if [ -z "$IP" ] && [ -c "${KIT_TTY:-}" ]; then   # factory Linux sometimes never asks for an address (cable plugged in after boot): ask it over USB
  log "not on the LAN yet: asking it for a DHCP lease over $KIT_TTY"
  sudo -n stty -F $KIT_TTY 115200 raw -echo && echo "~sketch downloadGalileo" | sudo -n tee $KIT_TTY >/dev/null; sleep 1
  sudo -n sh -c "timeout 20 sz --escape -c \"/sbin/udhcpc -i eth0 -n -q -t 5\" <> $KIT_TTY 1>&0" >/dev/null 2>&1; sleep 12
  for i in $(seq 1 254); do (ping -c1 -W1 $NET.$i >/dev/null 2>&1 &); done; sleep 4
  IP=$(ip neigh | grep -i "98:4f:ee:00:$SUF" | cut -d' ' -f1 | head -n1)
fi
[ -z "$IP" ] && { log "MAC ..$SUF not on the LAN (is the Ethernet cable in? with KIT_TTY set, the script asks the board for an address over USB)"; exit 1; }
ME=$(ip -4 route get $IP | grep -o "src [0-9.]*" | cut -d" " -f2)   # serve the capsule on the address the board can reach
log "ip $IP (served from $ME)"
KF=${KIT_KEY:-$HOME/.ssh/galileo_ed25519}; KEYOPT=(); [ -f "$KF" ] && KEYOPT=(-i "$KF")   # key after lock-ssh.sh; empty password on a fresh board
ssh_(){ ssh "${KEYOPT[@]}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=15 -o BatchMode=yes -o LogLevel=ERROR root@$IP "$@" </dev/null; }
if timeout 2 bash -c "</dev/tcp/$IP/22" 2>/dev/null; then FW=$(ssh_ cat /sys/firmware/board_data/flash_version); [ -n "$FW" ] || { log "SSH is open but login failed (locked with another key? set KIT_KEY)"; exit 1; }
  log "already on SD Linux: $FW"; ssh_ "echo $NAME > /etc/hostname; hostname $NAME; sync" && log "named" && exit 0; log "naming FAILED"; exit 1; fi
# find its USB serial: every ttyACM gets telnetd + a marker file named after the tty; the marker found on $IP names its tty
TTY=""
for T in ${KIT_TTY:-/dev/ttyACM*}; do
  [ -c "$T" ] || continue                     # never write to a tty that is not there (it would create a plain file)
  sudo -n stty -F $T 115200 raw -echo && echo "~sketch downloadGalileo" | sudo -n tee $T >/dev/null; sleep 1
  sudo -n sh -c "timeout 20 sz --escape -c \"/bin/busybox telnetd -l /bin/sh\" <> $T 1>&0" >/dev/null 2>&1
  sudo -n sh -c "timeout 20 sz --escape -c \"/bin/touch /tmp/ttymark_${T##*/}\" <> $T 1>&0" >/dev/null 2>&1
done
sleep 2
M=$( { sleep 1; echo "ls /tmp/ | grep ttymark_; rm -f /tmp/ttymark_*"; sleep 3; } | timeout 6 nc $IP 23 | tr -d '\r' | grep -o "^ttymark_ttyACM[0-9]*" | head -n1)
[ -n "$M" ] && TTY=/dev/${M#ttymark_}
[ -z "$TTY" ] && { log "no USB serial reaches $IP"; exit 1; }
log "usb $TTY"
tel(){ { sleep 1; echo "$1"; sleep "$2"; } | timeout $(( $2 + 4 )) nc $IP 23 | tr -d '\r'; }
FW=$(tel "cat /sys/firmware/board_data/flash_version" 3 | grep -o "0x[0-9a-f]*" | head -n1); log "firmware $FW"
[ "$FW" != "0x000002dc" ] && { log "unexpected firmware, stopping"; exit 1; }
(cd $HOME/.galileo && timeout 120 python3 -m http.server 8765 --bind $ME >/dev/null 2>&1 &); sleep 2
tel "mkdir -p /tmp/spi_upgrade /lib/firmware/tmp/spi_upgrade && cd /tmp/spi_upgrade && rm -f galileo_firmware.bin && wget -q -O galileo_firmware.bin http://$ME:8765/firmware.cap && cp galileo_firmware.bin /lib/firmware/tmp/spi_upgrade/ && md5sum galileo_firmware.bin /lib/firmware/tmp/spi_upgrade/galileo_firmware.bin" 40 | grep -c "^edb4432b2d8693d53fabf5950544a597" > /tmp/g_$NAME.md5
[ "$(cat /tmp/g_$NAME.md5)" = "2" ] || { log "checksum FAILED, stopping"; exit 1; }
log "capsule copied, md5 ok"
OUT=$(tel "cd / && sh /opt/cln/galileo/start_spi_upgrade.sh; sleep 25; dmesg | grep -c 'submission success'" 32)
echo "$OUT" | grep -q "Upgrade trigger successful" || { log "trigger FAILED: $(echo "$OUT" | tail -n 3)"; exit 1; }
log "capsule submitted"
sudo -n sh -c "timeout 20 sz --escape -c \"/bin/sync\" <> $TTY 1>&0" >/dev/null 2>&1
sudo -n sh -c "timeout 20 sz --escape -c \"/sbin/reboot -f\" <> $TTY 1>&0" >/dev/null 2>&1
log "reboot -f sent; flashing (keep powered)"
end=$(( $(date +%s) + 840 ))
while [ $(date +%s) -lt $end ]; do
  if timeout 2 bash -c "</dev/tcp/$IP/22" 2>/dev/null; then sleep 8   # sshd can take a while to answer on first boot: only DONE once it does
    R=$(ssh_ "echo $NAME > /etc/hostname; hostname $NAME; sync; echo fw=\$(cat /sys/firmware/board_data/flash_version) \$(grep -o 'root=[^ ]*' /proc/cmdline)")
    case "$R" in fw=0x01010000*) log "DONE $R"; exit 0;; esac; log "ssh not answering yet"; fi
  sleep 15
done
log "TIMEOUT: not back on SSH after 14 min"; exit 1
