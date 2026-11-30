#!/bin/bash
# Re-open root telnet on a factory-firmware Galileo via its USB sketch-upload channel (zmodem command).
T=${1:-/dev/ttyACM0}
sudo -n stty -F $T 115200 raw -echo
echo "~sketch downloadGalileo" | sudo -n tee $T >/dev/null
sleep 1
sudo -n sh -c "timeout 20 sz --escape -c '/bin/busybox telnetd -l /bin/sh' <> $T 1>&0" >/dev/null 2>&1
echo "sz rc=$?"
