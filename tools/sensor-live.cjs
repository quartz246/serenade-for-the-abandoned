// Live distance-sensor relay: board VL53L0X -> JSON file the static web server serves -> live page polls it.
//   node tools/sensor-live.cjs [boardIp] [outFile]
// Runs the kit driver (kit/board/vl53l0x.js, copied to /tmp on the board) over SSH and keeps the last 40 s.
// The board-side node exits when this relay's SSH closes (stdin EOF), so no orphan keeps the sensor busy.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const BOARD = process.argv[2] || '192.168.2.24';
const OUT = process.argv[3] || path.join(__dirname, '..', 'web', 'mystery', 'live', 'g2.json');
const KEY = path.join(process.env.HOME, '.ssh', 'galileo_ed25519');
const SSH = ['-o', 'ConnectTimeout=6', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'ServerAliveInterval=5', '-i', KEY];
const DIR = '/home/root/senses';   // survives reboots (/tmp does not); the files are re-copied on every (re)connect
const REMOTE = `cd ${DIR} && exec node sensor-live-board.js`;
const FILES = [path.join(__dirname, '..', 'kit', 'board', 'vl53l0x.js'), path.join(__dirname, 'sensor-live-board.js')];
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const KEEP_MS = 40000;
let buf = [], status = 'starting', started = Date.now(), restarts = 0, lastErr = '';
function write() {
  const now = Date.now();
  buf = buf.filter(r => now - r[0] <= KEEP_MS);
  const recent = buf.filter(r => now - r[0] <= 2000);
  const t0 = buf.length ? buf[0][0] : now;
  const doc = { board: BOARD, sensor: 'VL53L0X', status, now, restarts, lastErr, rate: +(recent.length / 2).toFixed(1), latest: buf.length ? buf[buf.length - 1] : null, t0,
    at: buf.map(r => r[0] - t0), mm: buf.map(r => r[1]), med: buf.map(r => r[5]), sig: buf.map(r => r[2]), amb: buf.map(r => r[3]), spads: buf.map(r => r[4]) };
  const tmp = OUT + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc));
  fs.renameSync(tmp, OUT);
}
setInterval(write, 150);

function run() {
  status = 'connecting';
  const cp = spawn('ssh', [...SSH, 'root@' + BOARD, `mkdir -p ${DIR}`], { stdio: 'ignore' });
  cp.on('exit', () => {
    const sc = spawn('scp', [...SSH, ...FILES, `root@${BOARD}:${DIR}/`], { stdio: 'ignore' });
    sc.on('exit', start);
  });
}
function start() {
  const p = spawn('ssh', [...SSH, 'root@' + BOARD, REMOTE], { stdio: ['pipe', 'pipe', 'pipe'] });
  let rest = '';
  p.stdout.on('data', d => {
    rest += d; const lines = rest.split('\n'); rest = lines.pop();
    for (const l of lines) {
      const m = /^(\d+) ([\d.]+) ([\d.]+) ([\d.]+) (\d+)$/.exec(l.trim());
      if (m) { // stamp on arrival: the board clock is not set. mm 0 = nothing in range.
        const mm = +m[1] || 9999;
        const last5 = buf.slice(-4).map(r => r[1]).concat(mm).sort((a, b) => a - b);
        buf.push([Date.now(), mm, +m[2], +m[3], +m[4], last5[Math.floor(last5.length / 2)]]); status = 'live';
      }
      else if (l.trim()) lastErr = l.trim().slice(0, 200);
    }
  });
  p.stderr.on('data', d => { const s = String(d).trim(); if (s && !/post-quantum|store now|may need/.test(s)) lastErr = s.slice(0, 200); });
  p.on('exit', code => { status = 'reconnecting'; restarts++; setTimeout(run, 2000); });
}
run();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { status = 'stopped'; write(); process.exit(0); });
