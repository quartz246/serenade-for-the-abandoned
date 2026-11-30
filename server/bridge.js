// Board bridge: turns game events into real light and real reboots.
//  - SimBridge: no hardware (logs only).
//  - GalileoBridge: one persistent shell per board. Today (factory image, no SD card) that shell is
//    BusyBox telnetd opened over the USB upload channel (see boards/arm.sh), reached through a jump host.
//    The LED strip is an SK9822 piece (21 LEDs) on the Quark's hardware SPI: /dev/spidev1.0.
import { spawn } from 'node:child_process';

export const LEDS = 21;

// SK9822 frame: 4 zero bytes, then per LED [0xE0 | brightness(0..31), B, G, R], then end bytes.
export function sk9822Frame(hex, brightness, leds = LEDS) {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const br = Math.max(0, Math.min(31, Math.round(brightness * 31)));
  const bytes = [0, 0, 0, 0];
  for (let i = 0; i < leds; i++) bytes.push(0xe0 | br, b, g, r);
  for (let i = 0; i < Math.ceil(leds / 16) + 4; i++) bytes.push(0xff);
  return bytes;
}

// BusyBox printf understands octal escapes; build a one-line shell write of the frame.
export function frameToShell(bytes, dev = '/dev/spidev1.0') {
  return `printf '${bytes.map((x) => '\\' + x.toString(8).padStart(3, '0')).join('')}' > ${dev}`;
}

export class SimBridge {
  constructor() { this.log = []; }
  flicker(board, color, level) { this.log.push(['flicker', board, color, level]); }
  reboot(board) { this.log.push(['reboot', board]); }
}

export class GalileoBridge {
  // boards: { "1": { ip: "192.168.1.70", jump: "fleet1" }, ... }; boards not listed fall back to sim.
  constructor(boards, { maxBrightness = 0.25 } = {}) {
    this.boards = boards; this.max = maxBrightness; this.sh = new Map(); this.sim = new SimBridge();
  }

  shell(board) {
    const cfg = this.boards[board];
    if (!cfg) return null;
    let s = this.sh.get(board);
    if (s && !s.killed && s.exitCode === null) return s;
    const cmd = cfg.jump ? ['ssh', ['-o', 'BatchMode=yes', cfg.jump, 'nc', cfg.ip, '23']] : ['nc', [cfg.ip, '23']];
    s = spawn(cmd[0], cmd[1], { stdio: ['pipe', 'ignore', 'ignore'] });
    s.on('error', () => {});
    s.stdin.on('error', () => {});
    this.sh.set(board, s);
    return s;
  }

  send(board, line) {
    const s = this.shell(board);
    if (!s) return false;
    s.stdin.write(line + '\n');
    return true;
  }

  flicker(board, color, level) {
    const on = frameToShell(sk9822Frame(color, level * this.max));
    const off = frameToShell(sk9822Frame('#000000', 0));
    if (!this.send(board, `${on}; usleep 120000; ${off}`)) this.sim.flicker(board, color, level);
  }

  reboot(board) {
    if (!this.send(board, 'reboot')) return this.sim.reboot(board);
    const s = this.sh.get(board); this.sh.delete(board);
    setTimeout(() => s?.kill(), 2000);
  }
}
