---
inclusion: always
---
# Resurrecting old boards safely

You have the resurrect-kit MCP tools. Each board is someone's only copy of an object nobody makes any more.
Go slowly, and check every change on the board before you rely on it.

## Order of work
Each step needs the one before it to have succeeded.

1. `boards_discover`: find each board and its state.
   - `factory`: firmware 732. Its Linux is in flash, and it ignores the SD card.
   - `telnet`: the USB trick already opened a shell.
   - `ssh`: it boots Linux from SD.
   - `boardd`: the kit's board program answers.
2. `factory` → `board_flash` (mac, name).
   - Call it once without confirm, show the human the plan, then call it with `confirm:true`.
   - Follow it with `job_log`. It takes about 10 min.
   - The board must stay powered after "reboot -f sent". Unplugging before the reset is safe, because the flash is written only after reset.
3. `ssh` → `board_lock_ssh` (ip, confirm). Use only key logins afterwards.
4. → `board_install` (ip, strip?, sensor?, confirm), then `board_status` to see it answer.
5. Lights:
   - Call `board_lights`, then `board_see` to check what the strip really shows.
   - Never report "lit" from the call alone.
   - Tell the human that `board_see` shows what the program draws. Whether the LEDs light up still needs eyes or a camera.

## Hard rules (each one cost real time)
- OpenSSH on iot-devkit is 6.6. Use `PermitRootLogin without-password`. `prohibit-password` makes sshd reject every login, which locked a board out on Dec 1.
  - Always run `sshd -t -f <new>` on the board before swapping a config in. `lock-ssh.sh` does this.
- Never write to `/dev/ttyACM*` when the board may be unplugged.
  - The write creates a regular file with that name, and the real device can't appear until it is deleted.
- A plain `reboot` can hang in shutdown on firmware 732. Use `reboot -f` through the USB loader.
- Factory firmware 732 can't be updated from its own Linux with the 1.0.4 updater. Use the 1.1.0 capsule (md5 `edb4432b2d8693d53fabf5950544a597`).
- Strip power:
  - Feed the strip from its own 5 V supply, with ground shared with the board.
  - Keep global brightness at 4/31 or below on a 150-LED strip unless the supply is rated for more.
- Don't leave a strip lit unsupervised. `boardd` fades out `hold` seconds after the last command. Don't work around that.
- Say which boards are real and which are simulated in every report.
  - `boards_list` shows `mode`.
  - `board_status` shows `sim`.
