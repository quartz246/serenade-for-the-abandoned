---
inclusion: fileMatch
fileMatchPattern: ["kit/board/**", "kit/scripts/**", "boards/**"]
---
# Hardware facts for <your board> (mark each one: measured / inferred / not checked)

- Board: <model, CPU, RAM>. Labels on the boards: <B1..Bn>. MACs and IPs are in `boards/boards.json`.
- Firmware as found: <version>. What it does with the SD card: <boots it / ignores it>. How it was updated: <script, checksum>.
- OS after resurrection: <distro + version>. Node: <version>. SSH: <version, which PermitRootLogin values it understands>.
- Strip: <chip>, <n> LEDs, DI → <pin>, CI → <pin>, <SPI bus>, <Hz>. Power: <supply>, brightness cap <n/31>.
- Sensor: <chip>, <bus>, address <0x..>, wired to <board> at <where>.
- Network: <how the host reaches the boards; relay bound to <addr> only>.
- Things that broke and how to avoid them: <one line each, with the date>.
