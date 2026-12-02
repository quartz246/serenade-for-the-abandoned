#!/bin/bash
# Play any audio file (mp3/wav/...) through a Galileo's serial jack, as 1-bit audio.
#   tools/board-say.sh BOARD_IP FILE [speech|music]
# Converts here (ffmpeg -> 115200 Hz float -> sd1bit), copies, plays on /dev/ttyS1, restores the console.
# Measured Dec 2 on board4: speech understandable with hiss; square-wave notes (tools/uart-square.py) are hiss-free.
set -e
IP=$1; IN=$2; KIND=${3:-speech}
D=$(cd "$(dirname "$0")/.." && pwd)
FF=${FFMPEG:-/home/user/devpost/hybridai/bench/.venv-video/lib/python3.12/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2}
T=$(mktemp -d); trap 'rm -rf $T' EXIT
SD=$D/tools/sd1bit; [ -x "$SD" ] || gcc -O2 -o "$SD" "$D/tools/sd1bit.c"
if [ "$KIND" = speech ]; then AF="highpass=f=150,lowpass=f=4000,acompressor=threshold=-20dB:ratio=4:attack=5:release=80,loudnorm=I=-14:TP=-1.5"
else AF="lowpass=f=6000,acompressor=threshold=-18dB:ratio=3,loudnorm=I=-14:TP=-1.5"; fi
"$FF" -v error -y -i "$IN" -af "$AF,apad=pad_dur=0.4" -ac 1 -ar 115200 -f f32le $T/a.f32
python3 -c "
import numpy as np; y=np.fromfile('$T/a.f32',dtype=np.float32); y=y/max(1e-9,np.abs(y).max())*0.95; y=y[:len(y)-len(y)%10]; y.tofile('$T/a.f32')"
"$SD" $T/a.f32 $T/a.bin 1 0.85 2>/dev/null
O="-o ConnectTimeout=6 -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -i $HOME/.ssh/galileo_ed25519"
scp -q $O $T/a.bin root@$IP:/tmp/say.bin
ssh $O root@$IP 'stty -F /dev/ttyS1 115200 raw -echo -opost; cat /tmp/say.bin > /dev/ttyS1; sleep 0.3; stty -F /dev/ttyS1 sane 115200' 2>&1 | grep -v -e post-quantum -e "store now" -e "may need" || true
echo "played $(basename "$IN") on $IP"
