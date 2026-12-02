#!/bin/bash
# get-capsule.sh  — fetch Intel's Galileo firmware 1.1.0 capsule (the file that makes a Gen 1 boot Linux from its SD card).
# Intel took the download down; the Internet Archive kept it. Saves ~/.galileo/firmware.cap and checks its md5.
set -eu
MD5=edb4432b2d8693d53fabf5950544a597
URL='http://web.archive.org/web/20220316083520id_/https://downloadmirror.intel.com/26417/eng/intelgalileofirmwareupdater-1.1.0-linux.zip'
mkdir -p ~/.galileo; cd ~/.galileo
[ -f firmware.cap ] && [ "$(md5sum < firmware.cap | cut -d' ' -f1)" = "$MD5" ] && { echo "already have it: ~/.galileo/firmware.cap"; exit 0; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
curl -fsSL -o "$T/u.zip" "$URL"
python3 -I - "$T/u.zip" "$T/firmware.cap" <<'PY'
import sys, zipfile, io
outer = zipfile.ZipFile(sys.argv[1])
inner = zipfile.ZipFile(io.BytesIO(outer.read(outer.namelist()[0])))   # the updater (a jar) carries the capsule
open(sys.argv[2], 'wb').write(inner.read('capsules/firmware.cap'))
PY
[ "$(md5sum < "$T/firmware.cap" | cut -d' ' -f1)" = "$MD5" ] || { echo "md5 mismatch, not saved"; exit 1; }
mv "$T/firmware.cap" firmware.cap; echo "saved ~/.galileo/firmware.cap (md5 ok)"
