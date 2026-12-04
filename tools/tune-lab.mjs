// tune lab: one button that runs the ML tune detection (basic-pitch, tools/notes-worker.py) on a recording and shows what it heard.
// On the waltz the true notes are known (kiro3's tools/waltz-choir.mjs score + its steady-tempo clock), so the page scores the ML:
// a note counts as right when the pitch matches and it starts within 50 ms of a true note (the usual transcription rule).
//   node tools/tune-lab.mjs          (127.0.0.1:8197; the hub proxies /ears/ here: server/kit-server.js)
import http from 'node:http';
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PY = process.env.HUM_PY || process.env.HOME + '/venvs/musicgen/bin/python';
const NOTES_URL = process.env.NOTES_WORKER || 'http://127.0.0.1:8196';
const WORK = ROOT + 'data/ears/lab/';
const VIOLIN_URL = process.env.VIOLIN_WORKER || 'http://127.0.0.1:8198';   // tools/violin-worker.py: DDSP solo violin on the GPU
const PICKS_FILE = ROOT + 'data/ears/instrument-picks.json';   // the owner's instrument per board, kept across restarts
let INST_PICKS = {}; try { INST_PICKS = JSON.parse(fs.readFileSync(PICKS_FILE, 'utf8')); } catch (e) {}
const pushPicks = () => fetch(VIOLIN_URL + '/engine/set', { method: 'POST', body: JSON.stringify({ instruments: INST_PICKS }) }).catch(() => {});   // the worker forgets them when it restarts
setTimeout(pushPicks, 3000);
let PHONE_CLOCK = {};   // {ct, w, at}: the listening phone's AudioContext time ct was wall time w (ms) — set by each live feed
const LAST = {};
// ---------- rehearsal: a recording fed through the exact live process (8 s windows), so the concert can be tested without the box ----------
function melodyOf(notesIn) {
  const notes = (notesIn || []).filter((n) => n.amp >= 0.3 && n.midi >= 55), onsets = [...new Set(notes.map((n) => Math.round(n.t * 40) / 40))].sort((a, b) => a - b), melody = [];
  for (const o of onsets) { const at = notes.filter((n) => Math.abs(n.t - o) <= 0.0125).sort((a, b) => b.midi - a.midi); if (at.length) melody.push(at[0]); }
  return { notes, melody };
}
async function rehearse(key, seconds = 64) {
  const src = SOURCES[key]; if (!src) throw new Error('unknown source');
  const t0 = Date.now(), f16 = WORK + key + '-16k.raw';
  execFileSync(PY, ['-I', '-c', `
import av, numpy as np, sys
c = av.open(sys.argv[1]); r = av.AudioResampler(format='s16', layout='mono', rate=16000); o = []
for f in c.decode(audio=0):
    for g in r.resample(f): o.append(g.to_ndarray().reshape(-1))
x = np.concatenate(o); n = int(float(sys.argv[3]) * 16000); x = np.tile(x, n // len(x) + 1)[:n]; open(sys.argv[2], 'wb').write(x.astype('<i2').tobytes())
`, src.path, f16, String(seconds)]);
  const all = new Int16Array(fs.readFileSync(f16).buffer.slice(0)), W = Math.floor(all.length / (8 * 16000)), windows = [];
  for (let k = 0; k < W; k++) {
    const f = WORK + 'rehearse-window.wav'; fs.writeFileSync(f, wavOf(all.subarray(k * 8 * 16000, (k + 1) * 8 * 16000), 16000));
    const heard = await (await fetch(NOTES_URL + '/notes', { method: 'POST', body: JSON.stringify({ path: f }) })).json();
    windows.push(melodyOf(heard.notes));
  }
  const t1 = Date.now();
  const r = await (await fetch(VIOLIN_URL + '/rehearse', { method: 'POST', body: JSON.stringify({ windows, L: 8, box: src.path, out: WORK + key + '-rehearse.wav' }), signal: AbortSignal.timeout(180000) })).json();
  return { ...r, url: 'api/audio/' + key + '-rehearse.wav', ms: { listen: t1 - t0, play: Date.now() - t1 } };
}
// ---------- live: the phone's mic sends 4 s clips; every 8 s of music the boards play that phrase back, one more board each time ----------
const LIVE = { pcm: [], segs: [], id: 0, win: 0, count: 0, quiet: 0, busy: false, since: 0 };
const ALL_TRACKS = [{ board: 3, color: '#ff9f1c' }, { board: 4, color: '#3dff8a' }, { board: 2, color: '#ff4d6d' }, { board: 5, color: '#2ec4ff' }, { board: 1, color: '#ffd27a' }, { board: 6, color: '#f8bbd0' }];
function wavOf(i16, sr) { const b = Buffer.alloc(44 + i16.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + i16.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(i16.length * 2, 40); for (let i = 0; i < i16.length; i++) b.writeInt16LE(i16[i], 44 + i * 2); return b; }
async function liveClip(buf) {
  const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset + 44, buf.byteOffset + buf.length - ((buf.length - 44) % 2)));
  for (const v of pcm) LIVE.pcm.push(v); LIVE.since += pcm.length;
  if (LIVE.since < 8 * 16000 || LIVE.busy) return { buffered: LIVE.since / 16000 };
  LIVE.busy = true; const win = Int16Array.from(LIVE.pcm.slice(-8 * 16000)); LIVE.pcm = LIVE.pcm.slice(-8 * 16000); LIVE.since = 0;
  try {
    const f = WORK + 'live-window.wav'; fs.writeFileSync(f, wavOf(win, 16000));
    const heard = await (await fetch(NOTES_URL + '/notes', { method: 'POST', body: JSON.stringify({ path: f }) })).json();
    const { notes, melody } = melodyOf(heard.notes); const wi = ++LIVE.win;
    if (melody.length < 4) { if (++LIVE.quiet >= 3) LIVE.count = 0; LIVE.segs.push({ id: ++LIVE.id, win: wi, fill: true, reset: LIVE.count === 0 }); LIVE.segs = LIVE.segs.slice(-10); return { music: false, notes: melody.length }; }
    LIVE.quiet = 0; LIVE.count = Math.min(5, LIVE.count + 1);
    const id = ++LIVE.id, out = WORK + 'live-' + (id % 20) + '.wav';
    const v = await (await fetch(VIOLIN_URL + '/phrase', { method: 'POST', body: JSON.stringify({ notes, melody, seconds: 8, count: LIVE.count, out }) })).json();
    if (v.error) return v;
    const seg = { id, win: wi, ...v, allTracks: ALL_TRACKS, url: 'api/audio/live-' + (id % 20) + '.wav', at: Date.now() };
    LIVE.segs.push(seg); LIVE.segs = LIVE.segs.slice(-10); return { music: true, id, count: LIVE.count };
  } finally { LIVE.busy = false; }
}
// ---------- the light show on the real boards: each board's lamp (the LED strip on board 1) follows its instrument ----------
const SHOW = {}; let showTimer = null;
const LAMPS = (() => { try { return JSON.parse(fs.readFileSync(ROOT + 'data/lamp-map.json', 'utf8')).lamps; } catch { return null; } })();
const STRIP_LOCK = ROOT + 'data/kit-strip.lock';
const SHOW_LOG = [];     // the last 100 strip POSTs from show(): {time, levels: {board: level}, ok, ms, error} (served at /api/show/log)
function show(key, at, stop, obj) {
  clearInterval(showTimer); showTimer = null;
  const c = obj || SHOW[key];
  if (stop || !c || !LAMPS) return;
  const t0 = Date.now() - (at || 0) * 1000;
  showTimer = setInterval(async () => {
    const t = (Date.now() - t0) / 1000; if (t > c.seconds + 1) { clearInterval(showTimer); showTimer = null; return; }
    fs.writeFileSync(STRIP_LOCK, String(Date.now()));   // the hub leaves the strip to us meanwhile
    const f = Math.min(Math.floor(t * c.fps), (c.env[c.tracks[0] && c.tracks[0].board] || [0]).length - 1);
    const segments = (c.allTracks || c.tracks).filter((k) => LAMPS['G' + k.board]).map((k) => ({ on: true, color: k.color, level: Math.max(0.03, Math.min(1, (c.env[k.board] || [])[f] || 0)), on: !!c.env[k.board], ...LAMPS['G' + k.board] }));
    const at = Date.now(), entry = { time: at, t: +t.toFixed(2), levels: Object.fromEntries(segments.map((g, i) => [(c.allTracks || c.tracks).filter((k) => LAMPS['G' + k.board])[i].board, +g.level.toFixed(2)])) };
    try { const r = await fetch('http://192.168.2.25:8300/lights', { method: 'POST', body: JSON.stringify({ segments, size: 10, step: 0.25, breathe: 0, hold: 3 }), signal: AbortSignal.timeout(400) }); entry.ok = r.ok; if (!r.ok) entry.error = 'HTTP ' + r.status; }
    catch (e) { entry.ok = false; entry.error = String((e && e.name === 'TimeoutError') ? 'timeout (400 ms)' : (e && e.message) || e); }
    entry.ms = Date.now() - at; SHOW_LOG.push(entry); if (SHOW_LOG.length > 100) SHOW_LOG.shift();
  }, 200);
}   // the last detection per source: the violin plays exactly these notes
fs.mkdirSync(WORK, { recursive: true });
const SOURCES = {
  waltz: { name: 'The waltz (video 3 music box, synthesized)', path: ROOT + 'web/mystery/play/waltz-steady.mp3', url: '/play/waltz-steady.mp3', truth: true },
  box: { name: 'Your music box (audio.m4a)', path: ROOT + 'web/mystery/play/box.wav', url: '/play/box.wav', truth: false },
};

// ---------- the waltz's true notes: copied from tools/waltz-choir.mjs (kiro3), so the score is the one that made the audio ----------
const N = (s) => { const m = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }; const r = /^([A-G])(#|b)?(\d)$/.exec(s); return 12 * (+r[3] + 1) + m[r[1]] + (r[2] === '#' ? 1 : r[2] === 'b' ? -1 : 0); };
const MEL = [['E5',2],['A4',1], ['C5',1],['B4',1],['A4',1], ['G#4',2],['E4',1], ['A4',3],
             ['E5',2],['F5',1], ['E5',1],['D5',1],['C5',1], ['B4',2],['G#4',1], ['A4',3],
             ['C5',2],['D5',1], ['E5',1],['G5',1],['E5',1], ['D5',2],['B4',1], ['C5',3],
             ['A5',2],['G5',1], ['F5',1],['E5',1],['D5',1], ['E5',1],['D5',1],['B4',1], ['A4',3]];
const HAR = ['Am','Am','E','Am','Am','Dm','E','Am','C','C','G','C','F','Dm','E','Am'];
const CH = { Am: ['A2', 'C4', 'E4'], E: ['E2', 'B3', 'G#4'], Dm: ['D3', 'F4', 'A4'], C: ['C3', 'E4', 'G4'], G: ['G2', 'B3', 'D4'], F: ['F2', 'A3', 'C4'] };
const SCORE = []; { let b = 0; for (const [n, d] of MEL) { SCORE.push({ b, m: N(n), mel: true }); b += d; }
  HAR.forEach((h, i) => { const [bass, a, c] = CH[h]; SCORE.push({ b: i * 3, m: N(bass) + 12 }, { b: i * 3 + 1, m: N(a) }, { b: i * 3 + 1, m: N(c) }, { b: i * 3 + 2, m: N(a) }, { b: i * 3 + 2, m: N(c) }); }); }
// waltz-steady.wav = music(segs [{t0 0, t1 T, rate 0.9}]), T = 2 * 48 * 0.42 / 0.9 + 3; the box's clock wobbles a little (same formula)
function waltzTruth() {
  const LOOP = 48, BEAT = 0.42, T = 2 * 48 * 0.42 / 0.9 + 3, dt = 1 / 1000, out = [];
  const rate = (t) => 0.9 * (1 + 0.014 * Math.sin(2 * Math.PI * 0.31 * t) + 0.007 * Math.sin(2 * Math.PI * 1.7 * t));
  let m = 0;
  for (let t = 0; t < T; t += dt) { const m2 = m + rate(t) * dt / BEAT;
    for (const nt of SCORE) { const k0 = Math.floor((m - nt.b) / LOOP), k1 = Math.floor((m2 - nt.b) / LOOP);
      if (k1 > k0 || (m === 0 && nt.b === 0 && t === 0)) out.push({ t: +t.toFixed(3), midi: nt.m, mel: !!nt.mel }); }
    m = m2; }
  return out.sort((a, b) => a.t - b.t || b.midi - a.midi);
}

// a detected note is right when the pitch matches a true note starting within 50 ms (each true note matched once)
function score(det, truth, tol = 0.05) {
  const used = new Set(), right = [];
  for (const [i, d] of det.entries()) { let best = -1, bd = tol + 1e-9;
    truth.forEach((t, j) => { if (!used.has(j) && t.midi === d.midi && Math.abs(t.t - d.t) <= bd) { bd = Math.abs(t.t - d.t); best = j; } });
    if (best >= 0) { used.add(best); right.push(i); } }
  return { right: right.length, detected: det.length, truth: truth.length, precision: det.length ? right.length / det.length : 0, recall: truth.length ? right.length / truth.length : 0, rightIdx: right, foundTruth: [...used] };
}

async function detect(key) {
  const src = SOURCES[key]; if (!src) throw new Error('unknown source');
  const t0 = Date.now(), wav = WORK + key + '.wav';
  execFileSync(PY, ['-I', '-c', `
import av, numpy as np, soundfile as sf, sys
c = av.open(sys.argv[1]); r = av.AudioResampler(format='fltp', layout='mono', rate=22050); o = []
for f in c.decode(audio=0):
    for g in r.resample(f): o.append(g.to_ndarray())
for g in r.resample(None): o.append(g.to_ndarray())
sf.write(sys.argv[2], np.concatenate(o, axis=1)[0], 22050, subtype='PCM_16')
`, src.path, wav]);
  const t1 = Date.now();
  const heard = await (await fetch(NOTES_URL + '/notes', { method: 'POST', body: JSON.stringify({ path: wav }) })).json();
  if (heard.error) throw new Error('notes-worker: ' + heard.error);
  const t2 = Date.now(), seconds = (fs.statSync(wav).size - 44) / 2 / 22050;
  const notes = heard.notes;
  // the melody: at each moment the highest loud note (how the waltz is written: the tune sits above the accompaniment)
  const onsets = [...new Set(notes.map((n) => Math.round(n.t * 40) / 40))].sort((a, b) => a - b), melody = [];
  for (const o of onsets) { const at = notes.filter((n) => Math.abs(n.t - o) <= 0.0125 && n.amp >= 0.3).sort((a, b) => b.midi - a.midi); if (at.length) melody.push(at[0]); }
  const res = { source: key, name: src.name, url: src.url, seconds: +seconds.toFixed(2), ms: { decode: t1 - t0, ml: t2 - t1 }, notes, melody };
  if (src.truth) {
    const truth = waltzTruth(), tm = truth.filter((n) => n.mel);
    const all = score(notes, truth), mel = score(melody, tm), pcs = score(melody.map((n) => ({ ...n, midi: n.midi % 12 })), tm.map((n) => ({ ...n, midi: n.midi % 12 })));
    res.truth = truth;
    res.score = { all, melody: mel, melodyAnyOctave: { right: pcs.right, precision: pcs.precision, recall: pcs.recall } };
  }
  LAST[key] = res;
  return res;
}

// ---------- feel: the owner's words -> the concert's settings, written by the no-tools Kiro agent .kiro/agents/concert-feel.json ----------
const KIRO = process.env.KIRO_BIN || (process.env.HOME + '/.local/bin/kiro-cli');
const SECTION_NAMES = ['soft', 'melody', 'counter', 'tutti', 'breath', 'grand'], ROLE_NAMES = ['strings', 'violin', 'bass', 'flute', 'trumpet', 'inner'];
function cleanFeel(f) {     // keep only the known keys, inside their ranges
  const o = {}; if (!f || typeof f !== 'object') return o;
  const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  if (Array.isArray(f.form)) { const form = f.form.filter((s) => SECTION_NAMES.includes(s)).slice(0, 8); if (form.length >= 3) o.form = form; }
  if (Array.isArray(f.mute)) o.mute = [...new Set(f.mute.filter((r) => ROLE_NAMES.includes(r)))];
  const i = num(f.intensity, 0.4, 1.3); if (i !== undefined) o.intensity = i;
  if (['auto', 'waltz', 'legato'].includes(f.style)) o.style = f.style;
  if (['auto', 'bright', 'dark'].includes(f.harmony)) o.harmony = f.harmony;
  const rv = num(f.reverb, 0.15, 0.8); if (rv !== undefined) o.reverb = rv;
  if (typeof f.drone === 'boolean') o.drone = f.drone;
  const v = num(f.variety, 0, 1); if (v !== undefined) o.variety = v;
  if (['still', 'flowing', 'lively'].includes(f.motion)) o.motion = f.motion;
  if (['classical', 'jazz', 'pop', 'ambient', 'cinematic'].includes(f.genre)) o.genre = f.genre;
  return o;
}
function firstJson(s) {     // the first balanced {...} that parses
  for (let a = s.indexOf('{'); a >= 0; a = s.indexOf('{', a + 1)) { let d = 0, str = false, esc = false;
    for (let k = a; k < s.length; k++) { const ch = s[k];
      if (str) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') str = false; continue; }
      if (ch === '"') str = true; else if (ch === '{') d++; else if (ch === '}' && --d === 0) { try { return JSON.parse(s.slice(a, k + 1)); } catch { break; } } } }
  return null;
}
function kiroFeel(text) {
  return new Promise((resolve) => {
    let p, out = '', done = false; const end = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    try { p = spawn(KIRO, ['chat', '--no-interactive', '--agent', 'concert-feel'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'] }); } catch (e) { return resolve({ why: 'cannot start kiro-cli' }); }
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} end({ why: 'kiro timed out (45 s)' }); }, 45000);
    p.on('error', () => end({ why: 'cannot start kiro-cli' }));
    p.stdout.on('data', (d) => (out += d));
    p.on('close', (code) => { const j = firstJson(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')), feel = j && cleanFeel(j);
      end(code === 0 && feel && Object.keys(feel).length ? { feel } : { why: code !== 0 ? 'kiro exited with ' + code : 'no usable settings in the answer' }); });
    p.stdin.on('error', () => {}); p.stdin.end(text);
  });
}

const PAGE = fs.readFileSync(ROOT + 'web/ears/index.html', 'utf8');
// Job wizard for any board (web/ears/wizard.html, read from disk on each request at /ears/wizard and /ears/board7, each with or
// without .html, so the hub's /wizard/ redirect to /ears/board7.html keeps working): a passthrough to the workshop (tools/workshop.mjs), these routes only.
// The board comes from the POST body (draft, build, stop) or ?board= (status): missing (absent, null or empty) -> 7; anything
// that is not an integer 1..7 -> 400 {"error":"board: 1..7"} without calling the workshop. /api/job/boards is the workshop's
// /boards; /api/job/log passes kind=job (the default) or build, any other kind -> 400. The helpers (say, lamp, look, organ,
// frames) are never passed through. The build runs for minutes, longer than the hub's proxy waits, so /api/job/build
// answers at once and the page polls /api/job/status. The concert job (R9): POST /api/job/concert {boards} is the workshop's
// POST /job/concert with boards as integers, its status and JSON passed back (the workshop refuses board 7 itself); boards
// must be an array of 1 to 7 values, each an integer 1..7 (a number or its digit), else 400 without calling the workshop.
// GET /api/job/concert is the workshop's GET /job/concert.
const WIZARD_PATHS = new Set(['/wizard', '/wizard.html', '/board7', '/board7.html']);
const WORKSHOP = (process.env.WORKSHOP_URL || 'http://127.0.0.1:8310').replace(/\/$/, '');
const BAD_BOARD = { error: 'board: 1..7' };
const BAD_BOARDS = { error: 'boards: 1 to 7 boards, each 1..7' };
function jobBoards(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > 7) return null;
  const out = v.map((x) => (x === undefined || x === null || x === '' ? null : jobBoard(x)));
  return out.every(Boolean) ? out : null;
}
function jobBoard(v) {
  if (v === undefined || v === null || v === '') return 7;
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^[1-7]$/.test(s) ? +s : null;
}
const JOB_GET = { '/api/job/frame': () => '/frame', '/api/job/boards': () => '/boards', '/api/job/concert': () => '/job/concert',
  '/api/job/status': (q) => { const n = jobBoard(q.get('board')); return n ? '/job/status?board=' + n : null; } };
// GET /api/job/stream: board 7's camera live, as multipart/x-mixed-replace with a Content-Length per JPEG. One shared
// poller asks the workshop for its latest frame every 30 ms while someone watches and sends each new frame once.
// A viewer whose connection is still busy skips frames instead of queueing them.
const CAM = { viewers: new Set(), last: null, on: false, MAX: 20 };
async function camTick() {
  if (!CAM.viewers.size) { CAM.on = false; CAM.last = null; return; }
  try {
    const r = await fetch(WORKSHOP + '/frame', { signal: AbortSignal.timeout(2000) });
    const b = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    if (b && b.length && !(CAM.last && CAM.last.equals(b))) {
      CAM.last = b; const head = Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${b.length}\r\n\r\n`), tail = Buffer.from('\r\n');
      for (const v of CAM.viewers) if (!v.busy) { v.res.write(head); v.res.write(b); v.busy = !v.res.write(tail); }
    }
  } catch {}
  setTimeout(camTick, 30);
}
function camStream(req, res, json) {
  if (CAM.viewers.size >= CAM.MAX) return json(503, { error: 'too many people watching the camera' });
  res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=frame', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const v = { res, busy: false }; CAM.viewers.add(v); res.on('drain', () => { v.busy = false; });
  const bye = () => CAM.viewers.delete(v); req.on('close', bye); res.on('close', bye); res.on('error', bye);
  if (CAM.last) { res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${CAM.last.length}\r\n\r\n`); res.write(CAM.last); v.busy = !res.write('\r\n'); }
  if (!CAM.on) { CAM.on = true; camTick(); }
}
async function jobPass(req, res, p, q, json) {
  if (req.method === 'GET' && p === '/api/job/stream') return camStream(req, res, json);
  const read = async () => { const ch = []; let n = 0; for await (const c of req) { n += c.length; if (n > 8000) throw new Error('too big'); ch.push(c); } try { return JSON.parse(Buffer.concat(ch).toString() || '{}'); } catch { return null; } };
  const call = (path, o, ms) => fetch(WORKSHOP + path, { ...o, signal: AbortSignal.timeout(ms) });
  try {
    if (req.method === 'GET' && JOB_GET[p]) {
      const to = JOB_GET[p](q); if (!to) return json(400, BAD_BOARD);
      const r = await call(to, {}, 8000);
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' }); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (req.method === 'GET' && p === '/api/job/log') {
      const kind = q.get('kind') || 'job'; if (kind !== 'job' && kind !== 'build') return json(400, { error: 'kind: job or build' });
      const id = q.get('id') || '', r = await call('/job/log?id=' + encodeURIComponent(id) + '&kind=' + kind, {}, 8000);
      res.writeHead(r.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (req.method !== 'POST') return json(404, { error: 'not found' });
    if (p !== '/api/job/draft' && p !== '/api/job/stop' && p !== '/api/job/build' && p !== '/api/job/concert') return json(404, { error: 'not found' });
    const d = await read(); if (!d || typeof d !== 'object') return json(400, { error: 'json' });
    if (p === '/api/job/concert') {
      const boards = jobBoards(d.boards); if (!boards) return json(400, BAD_BOARDS);
      const r = await call('/job/concert', { method: 'POST', body: JSON.stringify({ boards }) }, 30000); return json(r.status, await r.json());
    }
    const board = jobBoard(d.board); if (!board) return json(400, BAD_BOARD);
    if (p === '/api/job/draft') { const r = await call('/job/draft', { method: 'POST', body: JSON.stringify({ board, need: d.need }) }, 120000); return json(r.status, await r.json()); }
    if (p === '/api/job/stop') { const r = await call('/job/stop', { method: 'POST', body: JSON.stringify({ board }) }, 20000); return json(r.status, await r.json()); }
    if (p === '/api/job/build') {
      call('/job/build', { method: 'POST', body: JSON.stringify({ board, need: d.need, task: d.task }) }, 700000).then((r) => r.text()).catch(() => {});
      return json(202, { started: true });
    }
    return json(404, { error: 'not found' });
  } catch (e) { return json(502, { error: 'the workshop is not answering: ' + String(e.message || e) }); }
}
http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/ears/, '') || '/';
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  try {
    if (p === '/play' || p === '/play.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(fs.readFileSync(ROOT + 'web/ears/play.html', 'utf8')); }   // the concert speaker: plays the boards on another device while the phone only listens
    if (p === '/' || p === '/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(process.env.LAB_DEV ? fs.readFileSync(ROOT + 'web/ears/index.html', 'utf8') : PAGE); }
    if (WIZARD_PATHS.has(p)) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(fs.readFileSync(ROOT + 'web/ears/wizard.html', 'utf8')); }
    if (p.startsWith('/api/job/')) return jobPass(req, res, p, new URL(req.url, 'http://x').searchParams, json);
    if (p === '/api/violin' && req.method === 'POST') { let b = ''; for await (const c of req) b += c;
      const key = JSON.parse(b || '{}').source, d = LAST[key] || await detect(key);
      let r; try { r = await fetch(VIOLIN_URL + '/violin', { method: 'POST', body: JSON.stringify({ melody: d.melody, seconds: d.seconds, out: WORK + key + '-violin.wav' }), signal: AbortSignal.timeout(60000) }); }
      catch { return json(503, { error: 'the violin model is still being installed on the GPU (DDSP solo violin); try again in a few minutes' }); }
      const v = await r.json(); if (v.error) return json(500, v); return json(200, { ...v, url: 'api/audio/' + key + '-violin.wav', detected: d }); }
    if (p === '/api/concert' && req.method === 'POST') { let b = ''; for await (const c of req) b += c;
      const key = JSON.parse(b || '{}').source, d = LAST[key] || await detect(key), src = SOURCES[key];
      let r; try { r = await fetch(VIOLIN_URL + '/concert', { method: 'POST', body: JSON.stringify({ melody: d.melody, seconds: d.seconds, original: src.path, out: WORK + key + '-concert.wav' }), signal: AbortSignal.timeout(120000) }); }
      catch { return json(503, { error: 'the instruments are not running' }); }
      const v = await r.json(); if (v.error) return json(500, v); SHOW[key] = v; return json(200, { ...v, url: 'api/audio/' + key + '-concert.wav', detected: d }); }
    if (p === '/api/feel' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; const text = String(JSON.parse(b || '{}').text || '').trim().slice(0, 500); if (!text) return json(400, { error: 'no text' });
      const t0 = Date.now(), out = await kiroFeel(text);
      if (out.feel) return json(200, { feel: out.feel, by: 'kiro', ms: Date.now() - t0 });
      return json(200, { feel: {}, by: 'default', why: out.why, ms: Date.now() - t0 }); }
    if (p === '/api/rehearse' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; const q = JSON.parse(b || '{}'), src = SOURCES[q.source]; if (!src) return json(400, { error: 'unknown source' });
      const seed = Number.isSafeInteger(q.seed) && q.seed >= 0 ? q.seed : Math.floor(Math.random() * 1e9), feel = { variety: 0.5, ...cleanFeel(q.feel), seed };
      const stream = q.stream === true;
      const r = await (await fetch(VIOLIN_URL + '/engine/rehearse', { method: 'POST', body: JSON.stringify({ box: src.path, out: WORK + q.source + '-rehearse.wav', seconds: q.seconds || 80, rundown: q.rundown !== false, feel, stream }), signal: AbortSignal.timeout(170000) })).json();
      if (stream) return json(r.error ? 500 : 200, { ...r, feel, seed });
      return json(r.error ? 500 : 200, { ...r, feel, seed, url: 'api/audio/' + q.source + '-rehearse.wav' }); }
    if (p === '/api/picks') return json(200, INST_PICKS);   // the instrument picked per role (= per board), as last set from any page
    if (p === '/api/clock') return json(200, { ...PHONE_CLOCK, now: Date.now() });   // the listening phone's audio clock <-> wall clock, for a player on another device (play.html)
    if (p.startsWith('/api/engine/')) {        // the concert engine (tools/concert_engine.py in the instruments worker): feed, blocks, status, set
      const ch = []; for await (const c of req) ch.push(c); const q = new URL(req.url, 'http://x').search;
      if (p === '/api/engine/feed') { const sp = new URL(req.url, 'http://x').searchParams; if (sp.get('ct') && sp.get('w')) PHONE_CLOCK = { ct: +sp.get('ct'), w: +sp.get('w'), at: Date.now() }; }
      if (p === '/api/engine/start') { PHONE_CLOCK = {}; setTimeout(pushPicks, 200); }
      if (p === '/api/engine/set') { try { const o = JSON.parse(Buffer.concat(ch).toString() || '{}'); for (const [r, i] of Object.entries(o.instruments || {})) { if (i) INST_PICKS[r] = i; else delete INST_PICKS[r]; } if (o.instruments) fs.writeFileSync(PICKS_FILE, JSON.stringify(INST_PICKS, null, 1)); } catch (e) {} }
      const r = await fetch(VIOLIN_URL + '/engine/' + p.slice('/api/engine/'.length) + q, req.method === 'POST' ? { method: 'POST', body: Buffer.concat(ch) } : {});
      let v = await r.json();
      if (v && Array.isArray(v.pieces)) v = { ...v, pieces: v.pieces.map((f) => 'api/audio/' + f), lamps: v.lamps, url: v.full ? 'api/audio/' + v.full : undefined, full: undefined };   // rehearse-status
      if (Array.isArray(v)) v = v.map((b) => b.path ? { ...b, url: 'api/audio/' + b.path.split('/').pop(), path: undefined } : b);
      return json(r.status, v); }
    if (p === '/api/live/clip' && req.method === 'POST') { const ch = []; for await (const c of req) ch.push(c); return json(200, await liveClip(Buffer.concat(ch))); }
    if (p === '/api/live/next') { const after = +new URL(req.url, 'http://x').searchParams.get('after') || 0; return json(200, LIVE.segs.filter((s) => s.id > after)); }
    if (p === '/api/live/reset' && req.method === 'POST') { Object.assign(LIVE, { pcm: [], segs: [], count: 0, quiet: 0, since: 0, win: 0 }); return json(200, { ok: true }); }
    if (p === '/api/live/playing' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; const q = JSON.parse(b || '{}'); show(null, 0, false, q.block ? { ...q.block, allTracks: ALL_TRACKS, seconds: q.block.seconds || q.block.dur } : LIVE.segs.find((s) => s.id === q.id)); return json(200, { ok: true }); }
    if (p === '/api/show/log') return json(200, SHOW_LOG.slice(-100));
    if (p === '/api/show' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; const q = JSON.parse(b || '{}'); show(q.source, q.at, q.stop); return json(200, { ok: true }); }
    if (p.startsWith('/api/audio/')) { const f = WORK + p.slice(11).replace(/[^a-z0-9.-]/gi, ''); if (!fs.existsSync(f)) return json(404, { error: 'no audio yet' });
      res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store' }); return fs.createReadStream(f).pipe(res); }
    if (p === '/api/sources') return json(200, Object.entries(SOURCES).map(([k, s]) => ({ key: k, name: s.name, url: s.url, truth: s.truth })));
    if (p === '/api/detect' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; return json(200, await detect(JSON.parse(b || '{}').source)); }
    json(404, { error: 'not found' });
  } catch (e) { json(500, { error: String(e.message || e) }); }
}).listen(+process.env.LAB_PORT || 8197, '127.0.0.1', function () { console.log('tune lab on 127.0.0.1:' + this.address().port); });
