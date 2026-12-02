#!/bin/bash
# gflash.sh MACSUFFIX NAME  — update a factory Galileo Gen 1 (fw 732) to 1.1.0 so it boots its SD card's Linux, then name it.
# Runs on fleet1. Steps proven on board1/2/3 (Dec 1 2026). Uses the board's USB serial (clloader) + Ethernet.
set -u
SUF=$(echo "$1" | tr A-Z a-z | tr -d ":" | sed "s/^\(..\)\(..\)$/\1:\2/"); NAME=$2; ME=192.168.1.137; CAP=$HOME/.galileo/firmware.cap
log(){ echo "$(date +%T) [$NAME] $*"; }
for i in $(seq 1 254); do (ping -c1 -W1 192.168.1.$i >/dev/null 2>&1 &); done; sleep 4
IP=$(ip neigh | grep -i "98:4f:ee:00:$SUF" | cut -d' ' -f1 | head -n1)
[ -z "$IP" ] && { log "MAC ..$SUF not on the LAN"; exit 1; }
log "ip $IP"
ssh_(){ ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=15 -o BatchMode=yes -o LogLevel=ERROR root@$IP "$@" </dev/null; }
if timeout 2 bash -c "</dev/tcp/$IP/22" 2>/dev/null; then log "already on SD Linux: $(ssh_ cat /sys/firmware/board_data/flash_version)"; ssh_ "echo $NAME > /etc/hostname; hostname $NAME; sync"; log "named"; exit 0; fi
# find its USB serial: every ttyACM gets telnetd + a marker file named after the tty; the marker found on $IP names its tty
TTY=""
for T in /dev/ttyACM*; do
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
  if timeout 2 bash -c "</dev/tcp/$IP/22" 2>/dev/null; then sleep 8
    R=$(ssh_ "echo $NAME > /etc/hostname; hostname $NAME; sync; echo fw=\$(cat /sys/firmware/board_data/flash_version) \$(grep -o 'root=[^ ]*' /proc/cmdline)")
    log "DONE $R"; exit 0; fi
  sleep 15
done
log "TIMEOUT: not back on SSH after 14 min"; exit 1
