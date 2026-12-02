---
inclusion: fileMatch
fileMatchPattern: ["kit/board/**", "kit/scripts/**", "kit/host/**", "tools/*.sh", "boards/**"]
---
# Hardware facts (measured unless marked)

- Boards: Intel Galileo Gen 1 (Quark X1000, 400 MHz, 256 MB). Labels G1..G7; MACs and IPs in `boards/boards.json`.
- Factory firmware 732 (2013) ignores the SD card. `tools/gflash.sh` updates a board to firmware 1.1.0 over
  Ethernet (Intel's capsule, md5 edb4432b2d8693d53fabf5950544a597) and names it. After the capsule trigger use
  `reboot -f` over the USB loader; a plain `reboot` can hang in shutdown. Power-cycling before the reset is safe:
  the flash is only written after reset.
- After the update each board boots iot-devkit 3.5 from SD: Node 4.4.3, Python 2, libmraa 1.0, OpenSSH 6.6
  (understands `without-password`, not `prohibit-password`). Root SSH is key-only (`tools/lockssh.sh`).
- G1 light strip: SK9822, 150 LEDs, DI → IO11, CI → IO13 via `mraa.Spi(0)` (mraa sets the Gen 1 mux), 1 MHz.
  Measured 182 frames/s raw; the organ program draws at ~20 fps. Strip power from a separate 5 V 6 A supply;
  global brightness capped at 4/31 (≈0.5 A, inferred).
- Network: boards sit on 192.168.1.x behind fleet1. The hub reaches them through `tools/board-relay.js` on
  fleet1 (bound to its WireGuard address only, forwards only to listed boards).
- Distance sensors: VL53L0X modules, I2C (VIN, GND, SCL, SDA). One per board (same I2C address): G2 at the wind key, G3 at the dancers. Not yet wired.
- Ears (G6): hears the waltz digitally (tempo + how many boards sing) until a microphone is wired (the USB speaker has one; not checked on a Galileo).
