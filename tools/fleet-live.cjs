// Fleet status relay for the row page: finds every Galileo by MAC (local LAN + behind fleet1), reads its status,
// streams any VL53L0X it finds, and writes web/mystery/fleet/status.json once a second.
//   node tools/fleet-live.cjs
// Heart (G2) data comes from the g2 relay (web/mystery/live/g2.json, tools/sensor-live.cjs).
// Light (G3): when a VL53L0X shows up on its bus, this starts a sensor-live.cjs for it (-> live/g3.json).
'use strict';
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web', 'mystery');
const OUT = path.join(WEB, 'fleet', 'status.json');
const KEY = path.join(process.env.HOME, '.ssh', 'galileo_ed25519');
const SSHO = ['-o', 'ConnectTimeout=5', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR',
  '-o', 'ControlMaster=auto', '-o', 'ControlPath=/tmp/fleetlive-%r@%h', '-o', 'ControlPersist=120'];
fs.mkdirSync(path.dirname(OUT), { recursive: true });

// the row (physical order). senses from .kiro/steering/serenade.md, updated Dec 2: G3 = light (candle), pulse dropped.
const ROW = [
  { g: 'G1', name: 'board1', mac: '98:4f:ee:00:4c:63', sense: 'lights', color: '#ffd27a', does: 'glows with the music (150-LED strip)' },
  { g: 'G2', name: 'board2', mac: '98:4f:ee:00:4b:fc', sense: 'heart', color: '#ff4d6d', does: 'feels the box being wound', stream: 'g2' },
  { g: 'G3', name: 'board3', mac: '98:4f:ee:00:4c:40', sense: 'light', color: '#ffb347', does: 'sees the candle burning', stream: 'g3' },
  { g: 'G4', name: 'board4', mac: '98:4f:ee:00:44:d0', sense: 'voice', color: '#3dff8a', does: 'sings' },
  { g: 'G5', name: 'board5', mac: '98:4f:ee:00:44:c0', sense: 'eyes', color: '#2ec4ff', does: 'sees someone in the room' },
  { g: 'G6', name: 'board6', mac: '98:4f:ee:00:3c:26', sense: 'ears', color: '#f8bbd0', does: 'hears the waltz' },
  { g: 'G7', name: 'board7', mac: '98:4f:ee:00:29:8d', sense: 'memory', color: '#c45bff', does: 'remembers past plays' },
];
const st = Object.fromEntries(ROW.map(b => [b.g, { ip: null, via: null, online: false, lastSeen: 0, info: {}, hist: [] }]));
const run = (cmd, args, ms = 8000) => new Promise(ok => execFile(cmd, args, { timeout: ms, maxBuffer: 1 << 20 }, (e, out) => ok(e ? '' : String(out))));
const onBoard = (b, cmd, ms) => { const s = st[b.g]; return s.via === 'fleet1'
  ? run('ssh', [...SSHO, 'fleet1', `ssh -o ConnectTimeout=5 -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -i ~/.ssh/galileo_ed25519 root@${s.ip} '${cmd}'`], ms)
  : run('ssh', [...SSHO, '-i', KEY, 'root@' + s.ip, cmd], ms); };

// ---- discovery by MAC, every 30 s ----
async function discover() {
  const local = await run('bash', ['-c', 'for i in $(seq 2 254); do ping -c1 -W1 192.168.2.$i >/dev/null 2>&1 & done; wait; ip neigh'], 20000);
  const remote = await run('ssh', [...SSHO, 'fleet1', 'for i in $(seq 2 254); do ping -c1 -W1 192.168.1.$i >/dev/null 2>&1 & done; wait; ip neigh'], 25000);
  for (const [txt, via] of [[local, 'local'], [remote, 'fleet1']])
    for (const l of txt.split('\n')) {
      const m = /^(\S+) dev \S+ lladdr (\S+) (\S+)/.exec(l); if (!m || /FAILED|INCOMPLETE/.test(m[3])) continue;
      const b = ROW.find(x => x.mac === m[2].toLowerCase()); if (b) Object.assign(st[b.g], { ip: m[1], via });
    }
}

// ---- status, every 3 s per board ----
const PROBE = 'echo H $(hostname); echo U $(cut -d" " -f1 /proc/uptime); echo L $(cut -d" " -f1 /proc/loadavg); echo T $(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null); ' +
  'echo P $(ps w | grep -c "[b]oardd.js"); echo S $(ps w | grep -c "[s]ensor-live-board")';
async function probe(b) {
  const s = st[b.g]; if (!s.ip) return;
  // 1) the kit's board program answers HTTP in well under a second: use it when it is running
  const j = s.via === 'fleet1' ? await run('ssh', [...SSHO, 'fleet1', `curl -s -m 3 http://${s.ip}:8300/status`], 8000) : await run('curl', ['-s', '-m', '3', `http://${s.ip}:8300/status`], 5000);
  let d = null; try { d = JSON.parse(j); } catch (e) {}
  if (d && d.name) {
    s.online = true; s.lastSeen = Date.now();
    s.info = { ...s.info, host: d.name, kitUptime: d.uptime, load: +(+d.load).toFixed(2), tempC: d.tempC, boardd: true, strip: d.strip, lights: d.lights, kitSensor: d.sensor };
    if (b.stream && !streams[b.g] && Date.now() - (s.busAt || 0) > 30000) { s.busAt = Date.now(); scan(b); }
    return;
  }
  // 2) no kit program: SSH (a Galileo login takes 3-17 s, so allow 30 s)
  const txt = await onBoard(b, PROBE + (b.stream && !streams[b.g] ? '; echo I $(i2cdetect -y -r 0 2>/dev/null | sed -n 4p | grep -c " 29 ")' : ''), 30000);
  const kv = Object.fromEntries(txt.split('\n').filter(Boolean).map(l => [l[0], l.slice(2).trim()]));
  if (!kv.H) { if (Date.now() - s.lastSeen > 45000) s.online = false; return; }
  s.online = true; s.lastSeen = Date.now();
  s.info = { hw: s.info.hw, host: kv.H, uptime: +kv.U, load: +kv.L, tempC: kv.T ? Math.round(+kv.T / 100) / 10 : null, boardd: false, sensorProc: +kv.S > 0, sensorOnBus: kv.I == null ? s.info.sensorOnBus : +kv.I > 0 };
  if (b.stream && s.info.sensorOnBus && !streams[b.g]) startStream(b);
}
// hardware scan, once a minute per online board: what is actually plugged in
const HW = 'echo "I $(i2cdetect -y -r 0 2>/dev/null | tail -n +2 | cut -c5- | tr -s \" \" \"\n\" | grep -v -e -- -e UU -e ^$ | tr \"\n\" \" \")"; ' +
  'for f in /sys/bus/usb/devices/*/product; do d=$(dirname $f); case $(basename $d) in usb*) ;; *) echo "U $(cat $f)";; esac; done 2>/dev/null; ' +
  'echo "A $(grep -c "^ *[0-9] \[" /proc/asound/cards 2>/dev/null)"; echo "V $(ls /dev/video* 2>/dev/null | tr "\n" " ")"';
async function hwscan(b) {
  const s = st[b.g]; if (!s.online || (s.hwAt && Date.now() - s.hwAt < 60000)) return; s.hwAt = Date.now();
  const cmd = b.g === 'G2' ? HW.replace(/^echo "I [^;]*; /, '') : HW; // G2's bus is busy streaming the heart: don't scan it
  const txt = await onBoard(b, cmd, 30000); if (!txt) { s.hwAt = Date.now() - 45000; return; }
  const lines = txt.split('\n');
  const i2c = (lines.find(l => l.startsWith('I ')) || 'I ').slice(2).trim().split(/\s+/).filter(Boolean).map(a => '0x' + a);
  s.info.hw = { at: Date.now(), i2c: b.g === 'G2' ? ['0x29 (streaming)'] : i2c, usb: lines.filter(l => l.startsWith('U ')).map(l => l.slice(2).trim()).filter(Boolean),
    sound: +((lines.find(l => l.startsWith('A ')) || 'A 0').slice(2)) || 0, video: (lines.find(l => l.startsWith('V ')) || 'V ').slice(2).trim().split(/\s+/).filter(Boolean) };
  if (b.stream && i2c.includes('0x29') && !streams[b.g]) startStream(b);
}
async function scan(b) { // bus check on a board that runs the kit program
  const txt = await onBoard(b, 'i2cdetect -y -r 0 2>/dev/null | sed -n 4p | grep -c " 29 "', 30000);
  st[b.g].info.sensorOnBus = +txt.trim() > 0;
  if (st[b.g].info.sensorOnBus && !streams[b.g]) startStream(b);
}

// ---- sensor streams (G3 started here; G2 has its own service) ----
const streams = { G2: 'service' }; // G2 streams from its own systemd unit (g2-sensor-live)
async function startStream(b) {
  const s = st[b.g]; if (s.via !== 'local') return; // streams run from this box; boards behind fleet1 not wired for it yet
  streams[b.g] = 'starting';
  const O = [...SSHO, '-i', KEY];
  await run('scp', [...O, path.join(ROOT, 'kit/board/vl53l0x.js'), path.join(ROOT, 'tools/sensor-live-board.js'), `root@${s.ip}:/tmp/`], 20000);
  const p = spawn('node', [path.join(__dirname, 'sensor-live.cjs'), s.ip, path.join(WEB, 'live', b.stream + '.json')], { stdio: 'ignore' });
  streams[b.g] = p; p.on('exit', () => { streams[b.g] = null; });
}

// ---- senses from the stream files ----
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(WEB, 'live', f + '.json'), 'utf8')); } catch (e) { return null; } };
function windows(d, sec, f) { // 1-s buckets over the last `sec` seconds -> f(bucketIndexes)
  const end = d.now - d.t0, out = [];
  for (let k = 0; k < sec; k++) { const idx = []; for (let i = d.at.length - 1; i >= 0; i--) { const a = end - d.at[i]; if (a < k * 1000) continue; if (a >= (k + 1) * 1000) break; idx.push(i); } out.push(f(idx)); }
  return out;
}
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
function heart(d) { // same score as the live page: drift of 1-s mean distance (mm) + 6 x spread of 1-s mean echo
  if (!d || d.mm.length < 100) return null;
  const bm = windows(d, 10, ix => mean(ix.filter(i => d.mm[i] < 8000).map(i => d.mm[i])));
  const bs = windows(d, 10, ix => mean(ix.filter(i => d.mm[i] < 8000).map(i => d.sig[i])));
  const drift = Math.max(...bm) - Math.min(...bm), echo = Math.max(...bs) - Math.min(...bs), last = d.med[d.med.length - 1];
  return { score: +(drift + 6 * echo).toFixed(2), drift: +drift.toFixed(1), echo: +echo.toFixed(2), mm: last, sig: d.sig[d.sig.length - 1], fresh: d.now - d.latest[0] < 2000 };
}
function light(d) { // infrared background light: level, and flicker = std/mean of the last 2 s (a flame flickers)
  if (!d || d.amb.length < 30) return null;
  const n = d.amb.length, last2 = d.amb.slice(-50), lvl = mean(last2), sd = Math.sqrt(mean(last2.map(v => (v - lvl) ** 2)));
  const base = Math.min(...windows(d, 30, ix => mean(ix.map(i => d.amb[i]))).filter(v => v > 0));
  return { level: +lvl.toFixed(3), base: +(isFinite(base) ? base : lvl).toFixed(3), flicker: lvl > 0 ? +(sd / lvl).toFixed(3) : 0, mm: d.med[n - 1], fresh: d.now - d.latest[0] < 2000 };
}

function write() {
  const now = Date.now(), boards = ROW.map(b => {
    const s = st[b.g], o = { ...b, ip: s.ip, via: s.via, online: s.online, lastSeen: s.lastSeen, ...s.info };
    if (b.sense === 'heart') o.heart = heart(read('g2'));
    if (b.sense === 'light') o.light = streams[b.g] ? light(read('g3')) : null;
    o.level = o.heart ? o.heart.score : o.light ? o.light.level : o.online ? (o.tempC || 0) : null;
    s.hist.push([now, o.level]); s.hist = s.hist.filter(h => now - h[0] < 60000); o.hist = s.hist.map(h => h[1]);
    return o;
  });
  const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ now, boards })); fs.renameSync(tmp, OUT);
}

(async () => {
  await discover();
  setInterval(discover, 30000);
  setInterval(write, 1000);
  const loop = async b => { for (;;) { await probe(b).catch(() => {}); hwscan(b).catch(() => {}); await new Promise(r => setTimeout(r, 3000)); } };
  ROW.forEach(loop);
})();
process.on('SIGTERM', () => { for (const k in streams) if (streams[k] && streams[k].kill) streams[k].kill(); process.exit(0); });
