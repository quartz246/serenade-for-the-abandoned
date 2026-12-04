#!/usr/bin/env node
// concert-gate: the one door between a public page and the instruments worker (tools/violin-worker.py, 127.0.0.1:8198).
// A page asks for ONE concert: a music-box tune from our own list, an instrument per board, a feel. The gate checks every
// field against fixed lists, runs the concert engine's rehearsal on the GPU (one at a time), keeps the 4 s pieces the
// engine streams, and hands them out. A finished concert can be heard again for an hour; it is kept (a number, a place in
// the list, the newest 60) when its visitor saves it.
// A page may also ask for a real-time session (start with "realtime": true): the concert then runs on the worker's LIVE
// engine while the gate plays the box to it in real time, so `set` can change a board's instrument in the middle.
// It binds 127.0.0.1 only; nothing in this file opens it to the world.
//   node tools/concert-gate.mjs                                   the server (GATE_PORT, default 8312)
//   node tools/concert-gate.mjs capture <outDir> [tuneId ...]     one run per tune, saved as static files:
//        index.json, <tune>.json (the run), <tune>/<n>.flac (its 4 s pieces), <tune>.mp3 (the whole concert)
// env: GATE_PORT, GATE_DATA (default data/concert-gate/), VIOLIN_WORKER, TUNE_LAB, FFMPEG (else imageio-ffmpeg's binary,
// else `ffmpeg`), GPU_LOCK (a second lock file shared with other tools; the gate's own lock <data>/gpu.lock is always taken),
// GATE_REALTIME=0 (no real-time sessions: every concert is a rehearsal run).
// Routes (all under /api/concert/): hello, feel, start, status, set, save, list, piece/<id>/<n>.flac|wav, audio/<id>.mp3.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// the engine's instruments (tools/concert_engine.py INSTRUMENTS) and its roles (ROLES: role -> board)
export const INSTRUMENTS = [['violin', 'Violin'], ['flute', 'Flute'], ['flute2', 'Second flute'], ['trumpet', 'Trumpet'], ['sax', 'Tenor sax'],
  ['synth', 'Synth lead'], ['musicbox', 'Music box'], ['hum', 'Humming voice'], ['oo', 'Voice (oo)'], ['haunt', 'Haunted choir'],
  ['ghostbrass', 'Ghost trumpet']].map(([id, name]) => ({ id, name }));
export const ROLES = [
  { role: 'trumpet', board: 1, organ: 'lights', default: 'trumpet' }, { role: 'bass', board: 2, organ: 'heart', default: 'sax' },
  { role: 'strings', board: 3, organ: 'light', default: 'violin' }, { role: 'violin', board: 4, organ: 'voice', default: 'violin' },
  { role: 'flute', board: 5, organ: 'eyes', default: 'flute' }, { role: 'inner', board: 6, organ: 'ears', default: 'flute2' }];
export const DEFAULT_WORDS = 'A calm, haunting hymn for forgotten machines: distant voices in a vast empty hall, slow and still, one great swell in the middle, then it fades into silence.';
// what the concert-feel Kiro agent wrote for that sentence (form, intensity, style, harmony, reverb, motion), with a fixed
// seed and variety so the recorded runs can be made again
export const DEFAULT_FEEL = { form: ['soft', 'melody', 'counter', 'grand', 'breath', 'soft'], intensity: 0.6, style: 'legato',
  harmony: 'dark', reverb: 0.78, variety: 0.5, motion: 'still', seed: 777333 };
const BUILTIN_TUNE = { id: 'waltz', name: 'Our waltz', by: 'written for this project', year: 2026, key: 'A minor', bpm: 128, seconds: 47.5,
  stopAt: 47.5, speed: [[0, 1], [47.5, 1]], license: 'ours', stream: 'web/mystery/play/waltz-steady.mp3' };
const ORIGINS = [/^https:\/\/serenade-for-the-abandoned\.pages\.dev$/, /^https:\/\/[a-z0-9-]+\.serenade-for-the-abandoned\.pages\.dev$/,
  /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/];
const EVENT_KINDS = new Set(['feel', 'key', 'beat', 'state', 'log', 'plan', 'stop', 'clock', 'drop', 'feed']);
const ID_RE = /^[a-f0-9]{10,16}$/;
const INST_IDS = INSTRUMENTS.map((i) => i.id), ROLE_NAMES = ROLES.map((r) => r.role);
const SECTIONS = ['soft', 'melody', 'counter', 'tutti', 'breath', 'grand'];
const FEEL_ENUMS = { style: ['auto', 'waltz', 'legato'], harmony: ['auto', 'bright', 'dark'], motion: ['still', 'flowing', 'lively'],
  genre: ['classical', 'jazz', 'pop', 'ambient', 'cinematic'] };
const FEEL_RANGES = { intensity: [0.4, 1.3], reverb: [0.15, 0.8], variety: [0, 1] };
const IMMUTABLE = 'public, max-age=31536000, immutable';

// a feel: only the known keys, inside their ranges (the same rules as tools/tune-lab.mjs cleanFeel, plus the seed)
export function cleanFeel(f) {
  const o = {};
  if (!f || typeof f !== 'object' || Array.isArray(f)) return o;
  if (Array.isArray(f.form)) { const form = f.form.filter((s) => SECTIONS.includes(s)).slice(0, 8); if (form.length >= 3) o.form = form; }
  if (Array.isArray(f.mute)) o.mute = [...new Set(f.mute.filter((r) => ROLE_NAMES.includes(r)))];
  for (const [k, [lo, hi]] of Object.entries(FEEL_RANGES)) if (typeof f[k] === 'number' && Number.isFinite(f[k])) o[k] = Math.min(hi, Math.max(lo, f[k]));
  for (const [k, list] of Object.entries(FEEL_ENUMS)) if (list.includes(f[k])) o[k] = f[k];
  if (typeof f.drone === 'boolean') o.drone = f.drone;
  if (Number.isSafeInteger(f.seed) && f.seed >= 0) o.seed = f.seed % (2 ** 31);
  return o;
}

// ---- WAV: parse, write, and keep every second frame (32000 Hz -> 16000 Hz; the engine's sound stops at 8 kHz already) ----
export function parseWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a wav file');
  let p = 12, fmt = null, data = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4), size = buf.readUInt32LE(p + 4), body = p + 8;
    if (id === 'fmt ' && body + 16 <= buf.length) fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    else if (id === 'data') { data = buf.subarray(body, Math.min(buf.length, body + size)); break; }
    p = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('wav file without fmt or data');
  if (fmt.format !== 1 || fmt.bits !== 16 || fmt.channels < 1 || fmt.channels > 2) throw new Error('wav file is not 16-bit PCM');
  const fb = fmt.channels * 2;
  return { channels: fmt.channels, rate: fmt.rate, bits: 16, data: data.subarray(0, data.length - (data.length % fb)) };
}
export function wavBytes({ channels, rate, data }) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8, 'latin1'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
export function halve(wav) {
  const fb = wav.channels * 2, n = wav.data.length / fb, m = Math.ceil(n / 2), out = Buffer.allocUnsafe(m * fb);
  for (let i = 0; i < m; i++) wav.data.copy(out, i * fb, 2 * i * fb, 2 * i * fb + fb);
  return { channels: wav.channels, rate: wav.rate / 2, bits: 16, data: out };
}
// one piece from the worker -> 16000 Hz
export function toSixteen(buf) {
  const w = parseWav(buf);
  if (w.rate === 32000) return halve(w);
  if (w.rate === 16000) return w;
  throw new Error('a piece at ' + w.rate + ' Hz');
}

// the first bytes of a file: 16-bit PCM wav at 16, 32 or 48 kHz? (what a real-time session can feed and mix exactly)
export function wavHead(file) {
  try {
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4096); let n = 0;
    try { n = fs.readSync(fd, b, 0, 4096, 0); } finally { fs.closeSync(fd); }
    if (n < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
    for (let p = 12; p + 24 <= n;) {
      const id = b.toString('latin1', p, p + 4), size = b.readUInt32LE(p + 4);
      if (id === 'fmt ') {
        const f = { format: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
        return f.format === 1 && f.bits === 16 && (f.channels === 1 || f.channels === 2) && [16000, 32000, 48000].includes(f.rate) ? { rate: f.rate, channels: f.channels } : null;
      }
      p += 8 + size + (size & 1);
    }
  } catch {}
  return null;
}

// ---- child processes: ffmpeg and flock (killed by PID only) ----
function child(bin, args, { timeoutMs = 30000, collect = false } = {}) {
  return new Promise((resolve) => {
    let p; try { p = spawn(bin, args, { stdio: ['ignore', collect ? 'pipe' : 'ignore', 'ignore'] }); } catch { return resolve({ code: -1, out: null }); }
    const chunks = []; let over = false;
    const t = setTimeout(() => { try { process.kill(p.pid, 'SIGKILL'); } catch {} }, timeoutMs);
    const end = (code) => { if (over) return; over = true; clearTimeout(t); resolve({ code, out: collect ? Buffer.concat(chunks) : null }); };
    p.on('error', () => end(-1)); p.on('close', (code) => end(code));
    if (collect) p.stdout.on('data', (d) => chunks.push(d));
  });
}
export function findFfmpeg() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  try {
    const lib = path.join(os.homedir(), '.local/lib');
    for (const py of fs.readdirSync(lib).filter((d) => /^python3/.test(d)).sort().reverse()) {
      const dir = path.join(lib, py, 'site-packages/imageio_ffmpeg/binaries');
      let f = []; try { f = fs.readdirSync(dir).filter((x) => /^ffmpeg/.test(x)).sort().reverse(); } catch {}
      if (f.length) return path.join(dir, f[0]);
    }
  } catch {}
  return 'ffmpeg';
}
// flac(wav, flac): lossless, no resampling. wavOf(flac): the 16 kHz stereo wav again. mp3(wav, mp3): the whole concert.
export function ffmpegAudio(bin = findFfmpeg()) {
  const ok = (f) => { try { return fs.statSync(f).size > 0; } catch { return false; } };
  return {
    bin,
    async flac(wav, flac) { const r = await child(bin, ['-loglevel', 'error', '-y', '-i', wav, '-c:a', 'flac', '-compression_level', '8', flac]); return r.code === 0 && ok(flac); },
    async wavOf(flac) {
      const r = await child(bin, ['-loglevel', 'error', '-i', flac, '-f', 's16le', '-ac', '2', '-ar', '16000', '-c:a', 'pcm_s16le', '-'], { collect: true });
      return r.code === 0 && r.out && r.out.length ? wavBytes({ channels: 2, rate: 16000, data: r.out }) : null;
    },
    async mp3(wav, mp3) { const r = await child(bin, ['-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-q:a', '4', mp3], { timeoutMs: 120000 }); return r.code === 0 && ok(mp3); },
  };
}
// an exclusive flock on every file in `files`, held by a child that ends when we end; null when it could not be taken
export function flockLock(files) {
  const one = (file, wait, timeoutMs) => new Promise((resolve) => {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch {}
    let p; try { p = spawn('flock', [...(wait ? ['-w', String(Math.max(1, Math.round(timeoutMs / 1000)))] : ['-n']), '-x', file, 'sh', '-c', 'echo ok; cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return resolve(null); }
    let got = false;
    const release = () => { try { p.stdin.end(); } catch {} setTimeout(() => { if (p.exitCode === null && p.signalCode === null) { try { process.kill(p.pid, 'SIGKILL'); } catch {} } }, 1500).unref(); };
    p.stdin.on('error', () => {});
    p.stdout.on('data', () => { if (!got) { got = true; resolve(release); } });
    p.on('error', () => { if (!got) resolve(null); }); p.on('close', () => { if (!got) resolve(null); });
  });
  return async ({ wait = true, timeoutMs = 180000 } = {}) => {
    const held = [];
    for (const f of files) { const r = await one(f, wait, timeoutMs); if (!r) { held.forEach((x) => x()); return null; } held.push(r); }
    return () => held.reverse().forEach((x) => x());
  };
}
async function jfetch(url, { method = 'GET', body, raw, timeout = 5000 } = {}) {   // raw: bytes sent as they are (a piece of the box's sound)
  const r = await fetch(url, { method, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
    headers: raw !== undefined ? { 'content-type': 'audio/wav' } : body === undefined ? undefined : { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeout) });
  return JSON.parse(await r.text());
}

class GateError extends Error {}
const TOOK = 'the room took the stage';        // the owner started his own concert in the middle of a visitor's session
const withSep = (d) => (d.endsWith(path.sep) ? d : d + path.sep);
const clampInt = (v, lo, hi, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const cleanText = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
const publicTune = (t) => ({ id: t.id, name: t.name, by: t.by, year: t.year, key: t.key, bpm: t.bpm, seconds: t.seconds, stopAt: t.stopAt, speed: t.speed, license: t.license });

export function createGate(options = {}) {
  const cfg = { root: ROOT, dataDir: process.env.GATE_DATA || ROOT + 'data/concert-gate/', labDir: ROOT + 'data/ears/lab/', sessionsDir: ROOT + 'data/ears/sessions/',
    tunesFile: ROOT + 'data/box-tunes/tunes.json', picksFile: ROOT + 'data/ears/instrument-picks.json',
    workerUrl: process.env.VIOLIN_WORKER || 'http://127.0.0.1:8198', labUrl: process.env.TUNE_LAB || 'http://127.0.0.1:8197',
    pollMs: 300, renderTimeoutMs: 240000, graceMs: 120000, lockWaitMs: 180000, keep: 60, realtime: process.env.GATE_REALTIME !== '0', ...options };
  // a real-time session: the box is fed 2.5 s at a time (as the owner's live page feeds its microphone), one chunk ahead
  // of real time; the pieces are 2 s long; a piece goes out once the engine has heard up to 2 s before its end
  // (cap: every session starts a new live engine, and the worker keeps each engine's two idle threads until it is restarted)
  const RT = { chunk: 2.5, piece: 2, ahead: 2.0, afterLast: 0.5, silence: 10, sets: 30, setGapMs: 300, cap: 300, ...(cfg.rt || {}) };
  let sessionsStarted = 0;
  for (const k of ['root', 'dataDir', 'labDir', 'sessionsDir']) cfg[k] = withSep(path.resolve(cfg[k]));
  const now = cfg.now || (() => Date.now());
  const sleep = cfg.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = cfg.log || ((s) => console.log(s));
  const worker = cfg.worker || ((p, o) => jfetch(cfg.workerUrl + p, o));
  const lab = cfg.lab || ((p, o) => jfetch(cfg.labUrl + p, o));
  const lock = cfg.lock || flockLock([process.env.GPU_LOCK, cfg.dataDir + 'gpu.lock'].filter(Boolean));
  const audio = cfg.audio === undefined ? ffmpegAudio(cfg.ffmpeg) : cfg.audio;   // null: no encoder, pieces stay wav
  const salt = crypto.randomBytes(8).toString('hex');
  const who = (client) => crypto.createHash('sha256').update(salt + client).digest('hex').slice(0, 8);   // never the address itself
  fs.mkdirSync(cfg.dataDir, { recursive: true });

  // ---- tunes, picks ----
  let tunesCache = { mtime: -2, list: [] };
  function cleanTune(t) {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(t.id) || typeof t.stream !== 'string') return null;
    const file = path.resolve(cfg.root, t.stream);
    if (!file.startsWith(cfg.root)) return null;
    try { if (!fs.statSync(file).isFile()) return null; } catch { return null; }
    const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d), str = (v, n, d) => (typeof v === 'string' ? v.slice(0, n) : d);
    const seconds = num(t.seconds, 0); if (!(seconds > 5 && seconds <= 600)) return null;
    const speed = (Array.isArray(t.speed) ? t.speed : []).filter((x) => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === 'number' && Number.isFinite(v))).slice(0, 64);
    return { id: t.id, name: str(t.name, 80, t.id), by: str(t.by, 120, ''), year: num(t.year, undefined), key: str(t.key, 24, ''), bpm: num(t.bpm, undefined), seconds,
      stopAt: num(t.stopAt, seconds), speed: speed.length ? speed : [[0, 1], [seconds, 1]], license: str(t.license, 40, ''), streamPath: file,
      noLoop: t.noLoop === true,     // noLoop: the engine runs this tune under phrase lock (it would lock a false short loop); never published
      wav: wavHead(file) };          // a wav stream can be fed by a real-time session (the live engine has no phrase-lock switch: a noLoop tune stays a rehearsal run)
  }
  function tunes() {
    let st = null; try { st = fs.statSync(cfg.tunesFile); } catch {}
    const mtime = st ? st.mtimeMs : -1;
    if (mtime !== tunesCache.mtime) {
      let list = [];
      if (st) { try { const raw = JSON.parse(fs.readFileSync(cfg.tunesFile, 'utf8')), seen = new Set(); for (const t of (Array.isArray(raw) ? raw : []).map(cleanTune)) if (t && !seen.has(t.id)) { seen.add(t.id); list.push(t); } } catch { list = []; } }
      if (!list.length) { const b = cleanTune(BUILTIN_TUNE); if (b) list = [b]; }
      tunesCache = { mtime, list };
    }
    return tunesCache.list;
  }
  function ownerPicks() {
    const o = {};
    try { const j = JSON.parse(fs.readFileSync(cfg.picksFile, 'utf8')); for (const r of ROLE_NAMES) if (INST_IDS.includes(j[r])) o[r] = j[r]; } catch {}
    return o;
  }
  const six = (picks) => Object.fromEntries(ROLE_NAMES.map((r) => [r, (picks && picks[r]) || null]));

  // ---- is the worker there, and is the owner's own concert quiet? ----
  // The owner's concert is on while the live engine gets events (a feed every chunk). The gate's own instrument sets are
  // `steer` events on that engine, so those are not counted.
  let liveCache = null;
  let myEngine = null;               // {session, seed}: the live engine this gate started last, for a real-time session
  const isMine = (eng) => !!(myEngine && eng && typeof eng === 'object' && eng.session === myEngine.session && eng.feel && eng.feel.seed === myEngine.seed);
  async function liveNow(fresh) {
    const t = now();
    if (!fresh && liveCache && t - liveCache.at < 5000 && t >= liveCache.at) return liveCache.live;
    let live = false;
    try {
      const d = await worker('/engine/debug', { timeout: 2000 });
      if (d && typeof d === 'object' && !d.error && isMine(d.engine)) live = true;   // the engine of our own last session, however fresh its events
      else if (d && typeof d === 'object' && !d.error) {
        const evs = Array.isArray(d.events) ? d.events : []; let last = null;
        for (let i = evs.length - 1; i >= 0; i--) if (evs[i] && evs[i].kind !== 'steer') { last = evs[i]; break; }
        live = !(last && typeof last.time === 'number' && t / 1000 - last.time < 30);
      }
    } catch { live = false; }
    liveCache = { at: t, live };
    return live;
  }

  // ---- limits ----
  const hits = { startClient: new Map(), startAll: [], feelClient: new Map(), saveClient: new Map() };
  const within = (arr, ms, t) => { while (arr.length && t - arr[0] >= ms) arr.shift(); return arr.length; };
  const bucket = (map, k) => { if (map.size > 5000) for (const [kk, v] of map) if (!v.length) map.delete(kk); let a = map.get(k); if (!a) map.set(k, a = []); return a; };

  // ---- the feel: the visitor's words -> the concert-feel Kiro agent (through the tune lab) -> settings ----
  const feelFile = cfg.dataDir + 'feel-cache.json', feelKey = (t) => t.toLowerCase();
  let feelCache = { entries: {}, calls: [] }, feelBusy = false;
  try { const j = JSON.parse(fs.readFileSync(feelFile, 'utf8')); if (j && typeof j.entries === 'object') feelCache = { entries: j.entries, calls: Array.isArray(j.calls) ? j.calls.filter((x) => typeof x === 'number') : [] }; } catch {}
  feelCache.entries[feelKey(cleanText(DEFAULT_WORDS))] = { feel: DEFAULT_FEEL };
  const saveFeel = () => { try { const k = Object.keys(feelCache.entries); for (const x of k.slice(0, Math.max(0, k.length - 500))) delete feelCache.entries[x]; writeJson(feelFile, feelCache); } catch {} };
  async function feel(b, client) {
    const text = cleanText(b.text);
    if (!text) return J(400, { error: 'no text' });
    if (text.length > 200) return J(400, { error: 'at most 200 characters' });
    const t0 = now(), key = feelKey(text), hit = feelCache.entries[key];
    if (hit) { log(`feel by=cache chars=${text.length} visitor=${who(client)}`); return J(200, { feel: hit.feel, by: 'cache', ms: 0 }); }
    if (feelBusy) return J(429, { error: 'one feel at a time', limited: true });
    const mine = bucket(hits.feelClient, client);
    if (within(mine, 3600e3, t0) >= 4) return J(429, { error: 'feel limit for this visitor', limited: true });
    if (within(feelCache.calls, 86400e3, t0) >= 40) return J(429, { error: 'feel limit', limited: true });
    feelBusy = true; mine.push(t0); feelCache.calls.push(t0); saveFeel();
    try {
      let a = null; try { a = await lab('/api/feel', { method: 'POST', body: { text }, timeout: 60000 }); } catch { a = null; }
      if (!a || typeof a !== 'object' || a.error) { log(`feel no answer chars=${text.length} visitor=${who(client)} ms=${now() - t0}`); return J(502, { error: 'no answer' }); }
      if (a.by !== 'kiro') { log(`feel by=default chars=${text.length} visitor=${who(client)} ms=${now() - t0}`); return J(200, { feel: {}, by: 'default', ms: now() - t0 }); }
      const f = cleanFeel(a.feel);
      feelCache.entries[key] = { feel: f }; saveFeel();
      log(`feel by=kiro chars=${text.length} visitor=${who(client)} ms=${now() - t0}`);
      return J(200, { feel: f, by: 'kiro', ms: now() - t0 });
    } finally { feelBusy = false; }
  }

  // ---- concerts ----
  const runs = new Map();            // id -> run (being made, or kept)
  const queue = [];                  // runs waiting for the GPU
  let current = null, taking = 0;    // the run on the GPU; starts that are taking the lock
  let saved = [];                    // the kept concerts, newest first: what `list` answers
  let counter = 0;
  const busyCount = () => (current ? 1 : 0) + taking + queue.length;
  const aheadOf = (run) => { const i = queue.indexOf(run); return i < 0 ? 0 : i + (current ? 1 : 0) + taking; };
  const writeJson = (file, o) => { const tmp = file + '.tmp' + process.pid; fs.writeFileSync(tmp, JSON.stringify(o)); fs.renameSync(tmp, file); };
  const listEntry = (j) => ({ id: j.id, n: j.n, tune: j.tune, tuneName: j.tuneName, by: j.by, seconds: (j.render && j.render.seconds) || j.seconds, instruments: j.instruments || {},
    feel: Object.fromEntries(['genre', 'harmony', 'motion', 'style', 'intensity', 'reverb', 'form'].filter((k) => j.feel && j.feel[k] !== undefined).map((k) => [k, j.feel[k]])),
    audio: j.audio ? `audio/${j.id}.mp3` : null, status: `status?id=${j.id}` });
  // what is on disk from earlier: the kept concerts and the counter
  (function loadKept() {
    try { counter = Number(JSON.parse(fs.readFileSync(cfg.dataDir + 'counter.json', 'utf8')).n) || 0; } catch { counter = 0; }
    let dirs = []; try { dirs = fs.readdirSync(cfg.dataDir).filter((d) => ID_RE.test(d)); } catch {}
    for (const d of dirs) { try { const j = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, d, 'run.json'), 'utf8')); if (j && j.id === d && Number.isInteger(j.n)) { saved.push(listEntry(j)); counter = Math.max(counter, j.n); } } catch {} }
    saved.sort((a, b) => b.n - a.n);
  })();
  function fromDisk(id) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, id, 'run.json'), 'utf8')); } catch { return null; }
    if (!j || j.id !== id || !Array.isArray(j.pieces)) return null;
    const run = { id, n: j.n, tune: { id: j.tune, name: j.tuneName, by: j.by }, seconds: j.seconds, dir: path.join(cfg.dataDir, id), pieces: j.pieces.map((ext) => ({ ext })), lamps: j.lamps || [], events: j.events || [],
      seq: j.seq || 0, done: true, started: true, report: j.report, boards: j.boards, render: j.render, instruments: j.instruments, feelUsed: j.feel, audio: !!j.audio, kept: Number.isInteger(j.n), onDisk: true, at: now(), doneAt: now(),
      pieceSeconds: j.pieceSeconds === RT.piece || j.pieceSeconds === 2 ? j.pieceSeconds : 4, realtime: j.realtime === true };
    if (runs.size > 150) for (const [k, r] of runs) { if (r.done && r !== current) { runs.delete(k); if (runs.size <= 100) break; } }
    runs.set(id, run);
    return run;
  }
  function publicStatus(run, have = 0, after = 0) {
    const from = Math.min(have, run.pieces.length);
    const s = { id: run.id, tune: run.tune.id, seconds: run.seconds, pieceSeconds: run.pieceSeconds || 4, pieces: run.pieces.slice(from).map((pc, i) => `piece/${run.id}/${from + i}.${pc.ext}`), from,
      total: run.pieces.length, lamps: run.lamps.slice(from), events: run.events.filter((e) => e.seq > after), seq: run.seq, done: !!run.done, started: !!run.started, ahead: aheadOf(run) };
    if (run.realtime) s.realtime = true;
    if (run.error) s.error = run.error;
    if (run.done && !run.error) {
      Object.assign(s, { report: run.report, boards: run.boards, render: run.render, instruments: run.instruments, feel: run.feelUsed });
      if (run.n) Object.assign(s, { n: run.n, audio: run.audio ? `audio/${run.id}.mp3` : null });
    }
    return s;
  }
  function addEvent(run, e) {
    if (!e || typeof e !== 'object' || !EVENT_KINDS.has(e.kind) || !Number.isInteger(e.seq) || e.seq <= run.seq) return;
    let o;
    if (e.kind === 'feed') o = { seq: e.seq, st: e.st, kind: 'feed', heard: e.heard, new_notes: e.new_notes, notes_10s: e.notes_10s };
    else { o = { ...e }; delete o.time; }
    run.events.push(o); run.seq = e.seq;
  }
  const lampOf = (info) => {
    const env = {}, src = (info && info.env) || {};
    for (const [b, a] of Object.entries(src)) if (/^\d{1,2}$/.test(b) && Array.isArray(a)) env[b] = a.slice(0, 400).map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : 0));
    const tracks = (Array.isArray(info && info.tracks) ? info.tracks : []).filter((k) => k && Number.isInteger(k.board)).map((k) => ({ board: k.board, color: typeof k.color === 'string' ? k.color.slice(0, 9) : null }));
    return { env, fps: (info && Number(info.fps)) || 10, tracks };
  };
  // the worker's new pieces: 32 kHz -> 16 kHz (every second frame) -> flac
  async function takePieces(run, names, infos) {
    for (let n = run.pieces.length; n < names.length; n++) {
      const name = path.basename(String(names[n]));
      if (!/^rehearse-[a-f0-9]{6,16}-\d{1,4}\.wav$/.test(name)) throw new Error('a piece with an odd name');
      const w = toSixteen(fs.readFileSync(cfg.labDir + name)), wav = path.join(run.dir, n + '.wav'), flac = path.join(run.dir, n + '.flac');
      fs.writeFileSync(wav, wavBytes(w));
      let ext = 'wav';
      if (audio && await audio.flac(wav, flac)) { ext = 'flac'; try { fs.unlinkSync(wav); } catch {} }
      run.frames += w.data.length / (w.channels * 2);
      run.lamps.push(lampOf(infos && infos[n])); run.pieces.push({ ext });
    }
  }
  // every event of the run from the engine's own session log (the polls can miss none, but this makes sure)
  function completeEvents(run) {
    try {
      const f = path.resolve(String(run.session || ''));
      if (!f.startsWith(cfg.sessionsDir) || !/^engine-[0-9-]+-rehearse\.jsonl$/.test(path.basename(f))) return;
      const evs = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      if (!evs.length || evs.some((e, i) => e.seq !== i + 1) || evs.length < run.seq) return;   // not one clean run: keep what the polls gave
      run.events = []; run.seq = 0; for (const e of evs) addEvent(run, e);
    } catch {}
  }
  function newRun({ tune, picks, feel: f, client, capture: cap = false, realtime = false }) {
    const id = crypto.randomBytes(6).toString('hex');
    const run = { id, tune, picks: six(picks), feel: { variety: 0.5, ...f, seed: f.seed !== undefined ? f.seed : crypto.randomInt(1e9) }, client, capture: cap, seconds: Math.round((tune.seconds + 8) * 100) / 100,
      realtime: !!realtime, pieceSeconds: realtime ? RT.piece : 4,
      dir: path.join(cfg.dataDir, id), pieces: [], lamps: [], events: [], seq: 0, frames: 0, done: false, started: false, error: null, at: now() };
    runs.set(id, run);
    return run;
  }
  async function render(run, held) {
    let release = held || null, r0 = now(), picksSet = false;
    const full = path.join(run.dir, 'full.wav');
    try {
      if (!release) release = await lock({ wait: true, timeoutMs: cfg.lockWaitMs });
      if (!release) throw new GateError('busy');
      if (!(await liveNow(true))) throw new GateError('not live');
      fs.mkdirSync(run.dir, { recursive: true });
      run.started = true;
      picksSet = true;                           // from here on the owner's picks are put back, whatever happens
      const set = await worker('/engine/set', { method: 'POST', body: { instruments: run.picks }, timeout: 5000 });
      if (!set || set.error) throw new GateError('the engine did not take the instruments');
      r0 = now();
      const w = await worker('/engine/rehearse', { method: 'POST', body: { box: run.tune.streamPath, out: full, seconds: Math.round((run.tune.seconds - 0.25) * 1000) / 1000, rundown: false, feel: run.feel, stream: true, ...(run.tune.noLoop ? { no_loop: true } : {}) }, timeout: 15000 });
      if (!w || typeof w.id !== 'string' || !/^[a-f0-9]{6,16}$/.test(w.id)) throw new GateError('the engine did not start');
      let wseq = 0, fails = 0, boards = null;
      for (;;) {
        await sleep(cfg.pollMs);
        const dt = now() - r0;
        if (dt > cfg.renderTimeoutMs && !run.error) { run.error = 'timeout'; run.done = true; }   // the visitor stops waiting; the GPU is ours until the worker is through
        if (dt > cfg.renderTimeoutMs + cfg.graceMs) break;
        let s, d;
        try { s = await worker('/engine/rehearse-status?id=' + w.id, { timeout: 5000 }); d = await worker('/engine/debug?id=' + w.id + '&after=' + wseq, { timeout: 5000 }); fails = 0; }
        catch { if (++fails >= 20) { run.error = run.error || 'the engine stopped answering'; break; } continue; }
        if (!s || !Array.isArray(s.pieces)) { run.error = run.error || 'the engine lost the concert'; break; }
        if (d && Array.isArray(d.events)) for (const e of d.events) { if (Number.isInteger(e.seq) && e.seq > wseq) wseq = e.seq; if (!run.error) addEvent(run, e); }
        if (d && d.boards && typeof d.boards === 'object') boards = d.boards;
        if (d && d.engine && typeof d.engine.session === 'string') run.session = d.engine.session;
        if (!run.error) await takePieces(run, s.pieces, s.lamps);
        if (s.done) { if (s.error) run.error = run.error || 'the engine failed'; else if (!run.error) run.reportRaw = s.report || {}; break; }
      }
      if (!run.error) {
        completeEvents(run);
        const rep = run.reportRaw || {};
        run.report = Object.fromEntries(['seconds', 'phrase_lock_at', 'first_board_at', 'first_block_by_role', 'stopped_at', 'late_blocks', 'dropped_blocks', 'longest_gap_s', 'in_step', 'ms'].filter((k) => rep[k] !== undefined).map((k) => [k, rep[k]]));
        run.boards = Object.values(boards || {}).filter((b) => b && Number.isInteger(b.board)).map((b) => ({ board: b.board, role: b.role, instrument: b.instrument, colour: b.colour })).sort((a, b) => a.board - b.board);
        run.instruments = Object.fromEntries(ROLES.map((r) => { const b = run.boards.find((x) => x.role === r.role); return [r.role, (b && b.instrument) || run.picks[r.role] || r.default]; }));
        const fe = run.events.find((e) => e.kind === 'feel'); run.feelUsed = (fe && fe.feel) || run.feel;
        run.render = { ms: now() - r0, seconds: Math.round(run.frames / 16000 * 100) / 100 };
        if (!run.pieces.length) run.error = 'no sound was made';
      }
    } catch (e) { if (!(e instanceof GateError)) log(`render id=${run.id} failed: ${String((e && e.message) || e).slice(0, 200)}`); run.error = run.error || (e instanceof GateError ? e.message : 'the concert failed'); }
    finally {
      if (picksSet) { try { await worker('/engine/set', { method: 'POST', body: { instruments: six(ownerPicks()) }, timeout: 5000 }); } catch {} }   // the owner's own picks, back
      if (release) release();
    }
    await wrapUp(run, r0, full);
  }
  // the end of every run: the whole concert as one mp3, its status on disk, the GPU free, one log line
  async function wrapUp(run, r0, full) {
    if (!run.error) { try { run.audio = !!(audio && audio.mp3 && fs.existsSync(full) && await audio.mp3(full, path.join(run.dir, 'full.mp3'))); } catch { run.audio = false; } }
    if (!run.error && !run.capture) persist(run);
    try { fs.unlinkSync(full); } catch {}
    if (current === run) current = null;      // the GPU is free before anyone can read `done`
    run.done = true; run.doneAt = now();
    log(`finish id=${run.id} tune=${run.tune.id} ${run.error ? 'error=' + JSON.stringify(run.error) : 'ok'} pieces=${run.pieces.length} audio=${(run.frames / 16000).toFixed(1)}s render=${now() - r0}ms${run.n ? ' n=' + run.n : ''}${run.realtime ? ' live' : ''}`);
    if (!run.capture) sweep();
  }
  // A finished concert stays on disk for an hour, so its visitor can hear it again or save it. It is kept (a number, a
  // place in the list) only when the visitor presses Save (owner, Dec 4: "after the serenade plays, save button").
  const runJson = (run) => ({ id: run.id, ...(run.n ? { n: run.n } : {}), tune: run.tune.id, tuneName: run.tune.name, by: run.tune.by, seconds: run.seconds, pieces: run.pieces.map((p) => p.ext), lamps: run.lamps,
    events: run.events, seq: run.seq, report: run.report, boards: run.boards, render: run.render, instruments: run.instruments, feel: run.feelUsed, audio: run.audio,
    ...(run.realtime ? { realtime: true, pieceSeconds: run.pieceSeconds } : {}) });
  function persist(run) { try { writeJson(path.join(run.dir, 'run.json'), runJson(run)); run.onDisk = true; } catch (e) { log('persist failed id=' + run.id); } }
  function keep(run) {
    try {
      run.n = ++counter; writeJson(cfg.dataDir + 'counter.json', { n: counter });
      const j = runJson(run); writeJson(path.join(run.dir, 'run.json'), j);
      run.kept = true; saved.unshift(listEntry(j)); return true;
    } catch (e) { log('keep failed id=' + run.id); return false; }
  }
  function save(b, client) {
    const id = typeof b.id === 'string' ? b.id : '';
    const run = ID_RE.test(id) ? (runs.get(id) || fromDisk(id)) : null;
    if (!run || !run.done || run.error || run.capture) return J(404, { error: 'unknown concert' });
    if (run.n) return J(200, { id, n: run.n, saved: true });
    const t = now(), mine = bucket(hits.saveClient, client);
    if (within(mine, 3600e3, t) >= 12) return J(429, { error: 'save limit for this visitor', limited: true });
    if (!keep(run)) return J(500, { error: 'not saved' });
    mine.push(t); log(`save id=${id} n=${run.n} visitor=${who(client)}`); sweep();
    return J(200, { id, n: run.n, saved: true });
  }
  // the newest cfg.keep concerts stay; older ones and the leftovers of failed runs go
  function sweep() {
    try {
      for (const old of saved.slice(cfg.keep)) { fs.rmSync(path.join(cfg.dataDir, old.id), { recursive: true, force: true }); runs.delete(old.id); }
      saved = saved.slice(0, cfg.keep);
      const keepIds = new Set(saved.map((s) => s.id)), t = now();
      for (const d of fs.readdirSync(cfg.dataDir)) {
        if (!ID_RE.test(d) || keepIds.has(d)) continue;
        const r = runs.get(d); if (r && !r.done) continue;
        const dir = path.join(cfg.dataDir, d); let age = Infinity; try { age = Date.now() - fs.statSync(dir).mtimeMs; } catch {}
        const whole = r ? (r.done && !r.error && r.onDisk) : fs.existsSync(path.join(dir, 'run.json')), life = (whole ? 60 : 15) * 60e3;
        if (r ? t - (r.doneAt || r.at) > life : age > life) { fs.rmSync(dir, { recursive: true, force: true }); runs.delete(d); }
      }
      for (const [k, r] of runs) if (r.done && !r.kept && !r.onDisk && t - r.at > 15 * 60e3) runs.delete(k);
    } catch {}
  }
  // ---- real-time sessions (owner, Dec 4: "changing the instrument mid play should update the music played live") ----
  // A rehearsal run is made 3 to 5 times faster than it plays, so nothing can change what is already made. A session runs
  // the visitor's concert on the worker's LIVE engine instead, the way the owner's own concert runs: the gate plays the
  // box to it (the tune's stream, 2.5 s at a time, one chunk ahead of real time), the engine plans a few seconds ahead
  // and reads the instrument picks at each block, and `set` changes them in the middle.
  // The page's player stays as it is: the gate mixes the box and the engine's blocks into pieces itself.
  //   When a piece goes out: when the box has been sent to the engine up to 2 s before the piece's end (the engine plans
  //   a block at least about 2.4 s ahead of what it has heard, and never drops one nearer than 2.5 s), and every planned
  //   block that sounds in the piece has been rendered and read.
  //   The end: the chunk that carries the box's last note ends half a second after it, and the rest of the stream (its
  //   ring and silence) is fed at once, not in real time: the gate plays the box and knows nothing more is coming, so the
  //   engine hears the silence early, finds "the box stopped" by itself, and the cut and the last chord land exactly,
  //   before any piece past the last note has gone out (no such piece goes out until the stop is known). The stop is taken
  //   from the engine's event (its second, to a hundredth), not from its cancel block, which waits behind blocks still
  //   being made.
  //   A stop in the middle of the tune (the engine was wrong, or was asked to end) cannot be taken back from pieces that
  //   went out: there the cut and the last chord come at the end of what went out, as they do in the room.
  function loadBox(tune) {
    let w; try { w = parseWav(fs.readFileSync(tune.streamPath)); } catch { throw new GateError('this tune cannot be played live'); }
    const step = w.rate / 16000; if (![1, 2, 3].includes(step)) throw new GateError('this tune cannot be played live');
    const fb = w.channels * 2, frames = w.data.length / fb, n = Math.floor(frames / step), bx = new Float32Array(n); let pk = 1e-9;
    for (let i = 0; i < n; i++) {                  // every `step`-th frame, the channels averaged: the box at 16 kHz
      const o = i * step * fb; let v = w.data.readInt16LE(o); if (w.channels === 2) v = (v + w.data.readInt16LE(o + 2)) / 2;
      v /= 32768; bx[i] = v; const a = v < 0 ? -v : v; if (a > pk) pk = a;
    }
    const g = 0.55 / pk; for (let i = 0; i < n; i++) bx[i] *= g;          // the rehearsal's level for the box
    return { wav: w, fb, frames, seconds: frames / w.rate, bx };
  }
  // what is fed, and when (ms after the first feed): chunks of RT.chunk s, each due when its end is one chunk away;
  // the chunk with the last note ends RT.afterLast s after it; what follows (`post`) is due at once
  function feedPlan(tune, boxSeconds) {
    const end = Math.min(boxSeconds, tune.seconds), last = Math.min(end, Math.max(0, tune.stopAt - 0.6)), e = Math.min(end, last + RT.afterLast);
    const cuts = []; for (let t = RT.chunk; t < e - 1e-6; t += RT.chunk) cuts.push(Math.round(t * 1000) / 1000);
    if (cuts.length && e - cuts[cuts.length - 1] < 1.0) cuts.pop();       // no sliver before the last note's chunk ends
    cuts.push(e);
    const plan = [], head = cuts[0]; let a = 0;
    for (const b of cuts) { plan.push({ a, b, due: Math.max(0, Math.round((b - head) * 1000)), post: false }); a = b; }
    const due = plan[plan.length - 1].due;
    while (end - a > 0.2) { const b = end - (a + RT.chunk) < 0.2 ? end : a + RT.chunk; plan.push({ a, b, due, post: true }); a = b; }
    return { plan, hold: last + 0.05, end: a };
  }
  async function session(run, held) {
    let release = held || null, r0 = now(), picksSet = false, took = false, mine = null;
    const full = path.join(run.dir, 'full.wav'), pieceS = run.pieceSeconds, PF = Math.round(pieceS * 16000), FADE = 8000;
    const S = { plans: new Map(), blocks: new Map(), stops: [], cancelWall: 0, peak: 0, sets: 0, lastSet: -1e12, wanted: [], fedEnd: 0, sentEnd: 0, mixedEnd: 0, pcm: [], phraseAt: null };
    try {
      if (!release) release = await lock({ wait: true, timeoutMs: cfg.lockWaitMs });
      if (!release) throw new GateError('busy');
      if (!(await liveNow(true))) throw new GateError('not live');
      const box = loadBox(run.tune), { plan, hold, end: fedTo } = feedPlan(run.tune, box.seconds), total = Math.round(run.seconds * 16000);
      fs.mkdirSync(run.dir, { recursive: true });
      run.started = true;
      // a fresh live engine, and the mark that it is ours: its session log and the seed we gave it
      const st0 = await worker('/engine/start', { method: 'POST', body: { feel: run.feel }, timeout: 15000 });
      if (!st0 || st0.error) throw new GateError('the engine did not start');
      const d0 = await worker('/engine/debug?after=0', { timeout: 5000 }), e0 = d0 && d0.engine;
      if (!e0 || typeof e0.session !== 'string' || !e0.feel) throw new GateError('the engine did not start');
      if (e0.feel.seed !== run.feel.seed) { took = true; throw new GateError(TOOK); }     // somebody else's engine already
      mine = myEngine = { session: e0.session, seed: e0.feel.seed };
      picksSet = true;                           // from here on the owner's picks are put back, unless the room takes the stage
      const set0 = await worker('/engine/set', { method: 'POST', body: { instruments: run.picks }, timeout: 5000 });
      if (!set0 || set0.error) throw new GateError('the engine did not take the instruments');
      run.live = S; r0 = now();
      const t0 = now(), emitted = () => S.mixedEnd;      // how far the mix has gone (a piece counts from the moment it is mixed)
      let fi = 0, silence = 0, feeding = true, lastFeed = t0, wseq = 0, lastBlock = 0, fails = 0, bfails = 0, boards = null, eng = e0, resolved = false, feedBusy = null, blocksBusy = null, bg = null;
      const effOf = (t) => { for (let i = S.stops.length - 1; i >= 0; i--) if (Math.abs(S.stops[i].t - t) < 0.006) return S.stops[i].eff; return t; };   // the event's second is rounded to a hundredth
      const atOf = (b) => (b.section === 'ending' ? effOf(b.start) : b.start);
      // the engine says the box stopped at T: nothing that went out can be taken back, so the cut is at T or at the end of what went out
      const stopAt = (T) => {
        if (!Number.isFinite(T)) return;
        if (!S.stops.some((x) => Math.abs(x.t - T) < 0.006)) { S.stops.push({ t: T, eff: Math.max(T, emitted()) }); S.cancelWall = now(); }   // told once by the event, once by the cancel block
        for (const b of S.blocks.values()) if (!b.dropped && b.cut === undefined && b.section !== 'ending' && b.start + b.dur > T) b.cut = T;
      };
      const seen = (e) => {
        const p = Number.isInteger(e.block) ? S.plans.get(e.block) : null;
        if (e.kind === 'plan' && Number.isInteger(e.block)) S.plans.set(e.block, { start: Number(e.start) || 0, dur: Number(e.dur) || 0, section: e.section, roles: Array.isArray(e.roles) ? e.roles.filter((r) => typeof r === 'string') : [], wall: now(), ...(p && p.got ? { got: true } : {}) });
        else if (e.kind === 'render' && p) { p.rendered = true; p.renderEnd = typeof e.time === 'number' ? e.time * 1000 : now(); p.renderMs = Number(e.ms) || 0; }
        else if (e.kind === 'render_error' && p) p.failed = true;
        else if (e.kind === 'drop' && Array.isArray(e.blocks)) for (const id of e.blocks) { const q = S.plans.get(id); if (q) q.dropped = true; const b = S.blocks.get(id); if (b) { b.dropped = true; b.pcm = null; } }
        else if (e.kind === 'stop') stopAt(Number(e.at));          // the cut is known from the event; the blocks that are being made need not be waited for
        else if (e.kind === 'log' && S.phraseAt === null && typeof e.msg === 'string' && /^phrase lock\b/.test(e.msg) && Number.isFinite(Number(e.at))) S.phraseAt = Number(e.at);
        if (e.kind === 'steer') {                  // the engine's own note of a `set`: published only for a visitor's change
          const w = e.set && e.set.instruments && typeof e.set.instruments === 'object' ? S.wanted.shift() : null;
          if (w && Number.isInteger(e.seq) && e.seq > run.seq) { run.events.push({ seq: e.seq, st: e.st, kind: 'steer', instruments: w.instruments }); run.seq = e.seq; w.st = e.st; }
          return;
        }
        addEvent(run, e);
      };
      const pollEngine = async () => {
        const d = await worker('/engine/debug?after=' + wseq, { timeout: 5000 }), e = d && d.engine;
        if (!d || d.error) throw new Error('no debug view');
        if (!e) throw new GateError('the engine is gone');                 // the worker has no live engine any more
        if (e.session !== mine.session || !e.feel || e.feel.seed !== mine.seed || (Number.isInteger(d.seq) && d.seq < wseq)) { took = true; throw new GateError(TOOK); }   // another engine: the owner pressed start
        for (const ev of Array.isArray(d.events) ? d.events : []) if (ev && Number.isInteger(ev.seq) && ev.seq > wseq) { wseq = ev.seq; seen(ev); }
        if (d.boards && typeof d.boards === 'object') boards = d.boards;
        eng = e;
      };
      const pollBlocks = async () => {
        const bs = await worker('/engine/blocks?after=' + lastBlock, { timeout: 5000 });
        if (!Array.isArray(bs)) return;
        for (const b of bs) {
          if (!b || !Number.isInteger(b.id) || b.id <= lastBlock) continue;
          if (b.kind === 'cancel') { lastBlock = b.id; if (b.drop !== undefined) { const x = S.blocks.get(b.drop); if (x) { x.dropped = true; x.pcm = null; } const q = S.plans.get(b.drop); if (q) q.dropped = true; } else stopAt(Number(b.at)); continue; }
          if (b.kind !== 'music' || typeof b.path !== 'string') { lastBlock = b.id; continue; }
          const name = path.basename(b.path);
          if (!/^engine-\d{1,2}\.wav$/.test(name) || path.resolve(b.path) !== path.resolve(cfg.labDir, name)) throw new Error('a block with an odd name');
          const w = parseWav(fs.readFileSync(cfg.labDir + name));           // read at once: the worker has 40 file names and goes round them
          if (w.rate !== 16000) throw new Error('a block at ' + w.rate + ' Hz');
          const frames = w.data.length / (w.channels * 2), pcm = new Int16Array(frames * 2);
          for (let i = 0; i < frames; i++) { const l = w.data.readInt16LE(i * w.channels * 2); pcm[2 * i] = l; pcm[2 * i + 1] = w.channels === 2 ? w.data.readInt16LE(i * 4 + 2) : l; }
          const q = S.plans.get(b.id), start = Number(b.start), dur = Number(b.dur);
          if (!Number.isFinite(start) || !Number.isFinite(dur)) { lastBlock = b.id; continue; }
          const blk = { id: b.id, start, dur, section: typeof b.section === 'string' ? b.section : '', pcm, env: b.env && typeof b.env === 'object' ? b.env : null, fps: Number(b.fps) || 10, tracks: Array.isArray(b.tracks) ? b.tracks : [],
            plannedAt: Number(b.planned_at), renderMs: Number(b.render_ms) };
          if (typeof b.cut === 'number') blk.cut = b.cut;                   // the box had stopped before this block was read
          S.blocks.set(b.id, blk); lastBlock = b.id;
          if (q) q.got = true; else S.plans.set(b.id, { start, dur, section: blk.section, roles: [], wall: now(), got: true });
        }
      };
      // every planned block that sounds before T1 is here (dropped, failed and cut-away ones do not count)
      const ready = (T1) => {
        const stop = S.stops.length ? S.stops[S.stops.length - 1] : null;
        for (const p of S.plans.values()) {
          if (p.got || p.dropped || p.failed || p.start >= T1 - 1e-6) continue;
          if (stop && p.section !== 'ending' && p.wall <= S.cancelWall && p.start >= stop.eff - 0.011) continue;   // planned before the stop, to start after the cut
          if (now() - p.wall > 25000) { p.failed = true; continue; }       // it never came: do not wait for ever
          return false;
        }
        return true;
      };
      const lampsOf = (n) => {                   // as rehearse()'s piece_lamps: per board the loudest block at each tenth of a second
        const fps = 10, nfr = Math.round(pieceS * fps), tA = n * pieceS, env = {}, tracks = new Map();
        for (const b of S.blocks.values()) {
          if (b.dropped || !b.env) continue;
          let longest = 0; for (const e of Object.values(b.env)) if (Array.isArray(e) && e.length > longest) longest = e.length;
          const at = atOf(b); let end = at + longest / b.fps; if (b.cut !== undefined) end = Math.min(end, effOf(b.cut) + 0.5);
          if (at >= tA + pieceS || end <= tA) continue;
          for (const k of b.tracks) if (k && Number.isInteger(k.board)) tracks.set(k.board, k.color);
          for (const [bd, e] of Object.entries(b.env)) {
            if (!Array.isArray(e)) continue;
            const row = env[bd] || (env[bd] = new Array(nfr).fill(0));
            for (let j = 0; j < nfr; j++) { const t = tA + j / fps; if (t < at || t >= end) continue; const i = Math.floor((t - at) * b.fps + 1e-9); if (i < e.length && Number(e[i]) > row[j]) row[j] = Number(e[i]); }
          }
        }
        return { env, fps, tracks: [...tracks].map(([board, color]) => ({ board, color })) };
      };
      const emitPiece = async (n) => {
        const f0 = n * PF, len = Math.min(total, f0 + PF) - f0, L = new Float32Array(len), R = new Float32Array(len);
        for (let i = 0; i < len; i++) { const v = f0 + i < box.bx.length ? box.bx[f0 + i] : 0; L[i] = v; R[i] = v; }
        for (const b of S.blocks.values()) {
          if (b.dropped || !b.pcm) continue;
          const at = atOf(b), s0 = Math.round(at * 16000); let nfr = b.pcm.length >> 1, cutF = Infinity;
          if (b.cut !== undefined) { cutF = Math.round((effOf(b.cut) - at) * 16000); if (cutF <= 0) continue; nfr = Math.min(nfr, cutF + FADE); }   // cut where the box stopped, half a second of fade
          const lo = Math.max(s0, f0), hi = Math.min(s0 + nfr, f0 + len);
          for (let f = lo; f < hi; f++) { const k = f - s0, g = k < cutF ? 1 : 1 - (k - cutF) / FADE; L[f - f0] += b.pcm[2 * k] / 32768 * g; R[f - f0] += b.pcm[2 * k + 1] / 32768 * g; }
        }
        let pk = 0; for (let i = 0; i < len; i++) { const a = Math.abs(L[i]), c = Math.abs(R[i]); if (a > pk) pk = a; if (c > pk) pk = c; }
        S.peak = Math.max(S.peak, pk); const div = Math.max(1, S.peak / 0.95), data = Buffer.allocUnsafe(len * 4);     // the rehearsal's running peak rule
        for (let i = 0; i < len; i++) { data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] / div)) * 32767), i * 4); data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] / div)) * 32767), i * 4 + 2); }
        const lamps = lampOf(lampsOf(n)), wav = path.join(run.dir, n + '.wav'), flac = path.join(run.dir, n + '.flac');
        S.mixedEnd = (f0 + len) / 16000;           // from here on a stop cannot change this piece
        fs.writeFileSync(wav, wavBytes({ channels: 2, rate: 16000, data }));
        let ext = 'wav'; if (audio && await audio.flac(wav, flac)) { ext = 'flac'; try { fs.unlinkSync(wav); } catch {} }
        run.frames += len; S.pcm.push(data); run.lamps.push(lamps); run.pieces.push({ ext });
        const T1 = (f0 + len) / 16000; for (const b of S.blocks.values()) if (b.pcm && atOf(b) + (b.pcm.length >> 1) / 16000 < T1 - 0.05) b.pcm = null;   // all its sound is out
      };
      const emitReady = async () => {
        const horizon = resolved ? Infinity : Math.min(S.sentEnd + RT.ahead, hold);
        while (run.pieces.length * PF < total) {
          const T1 = Math.min(run.seconds, (run.pieces.length + 1) * pieceS);
          if (T1 > horizon + 1e-6 || !ready(T1)) break;
          await emitPiece(run.pieces.length);
        }
      };
      const playing = (st) => st === 'drone' || st === 'free' || st === 'phrase' || st === 'locked';
      // the next piece of the box when it is due; after the stream, silence until the engine has heard the box stop
      const nextChunk = () => {
        if (fi < plan.length) {
          const c = plan[fi];
          if (c.post && !playing(eng.state)) { fi = plan.length; silence = RT.silence; return null; }     // the engine has stopped already: nothing more to hear
          return now() - t0 < c.due ? null : c;
        }
        if (silence >= RT.silence || !playing(eng.state)) return null;
        return { a: fedTo + silence, b: fedTo + silence + RT.chunk, quiet: true, post: true };
      };
      const sendFeed = async (c) => {
        const raw = c.quiet ? wavBytes({ channels: 1, rate: 16000, data: Buffer.alloc(Math.round(RT.chunk * 16000) * 2) })
          : wavBytes({ channels: box.wav.channels, rate: box.wav.rate, data: box.wav.data.subarray(Math.round(c.a * box.wav.rate) * box.fb, Math.min(box.frames, Math.round(c.b * box.wav.rate)) * box.fb) });
        if (c.quiet) silence += RT.chunk; else fi++;
        S.sentEnd = c.b; lastFeed = now();
        let r; try { r = await worker('/engine/feed?t=' + c.a.toFixed(3), { method: 'POST', raw, timeout: 20000 }); } catch { r = null; }
        if (!r || r.error) throw new GateError('the engine did not take the sound');
        S.fedEnd = c.b; if (typeof r.state === 'string') eng = { ...eng, state: r.state };
      };
      // One round: is the engine still ours (and its events), send the chunk that is due, ask for new blocks, send out the
      // pieces that are final. The feed and the blocks poll are not waited for (the engine can hold both for seconds while
      // it locks the tune and renders its last chord), except after the last note, where nothing else is due.
      for (;;) {
        if (bg) throw bg;
        if (now() - r0 > (run.tune.seconds + 90) * 1000) throw new GateError('timeout');
        try { await pollEngine(); fails = 0; }
        catch (e) { if (e instanceof GateError) throw e; if (++fails >= 20) throw new GateError('the engine stopped answering'); await sleep(cfg.pollMs); continue; }
        let burst = false;
        if (feeding && !feedBusy) {
          const c = nextChunk();                   // the engine was ours a moment ago: the sound goes in now
          if (c) { feedBusy = sendFeed(c).catch((e) => { bg = e instanceof GateError ? e : new GateError('the engine did not take the sound'); }).finally(() => { feedBusy = null; }); burst = !!c.post; }
          else if (fi >= plan.length && (silence >= RT.silence || !playing(eng.state))) feeding = false;
        }
        if (!blocksBusy) blocksBusy = pollBlocks().then(() => { bfails = 0; }, (e) => { if (e instanceof GateError) bg = e; else if (++bfails >= 20) bg = new GateError('the engine stopped answering'); }).finally(() => { blocksBusy = null; });
        if (burst && feedBusy) { await feedBusy; continue; }                    // after the last note: one chunk after the other, at once
        await emitReady();
        if (resolved && run.pieces.length * PF >= total) break;
        if (!feeding && !feedBusy && !resolved) {
          const idle = now() - lastFeed;           // the box is over: is everything that will sound known?
          if (S.stops.length) resolved = true;                                                  // the stop and its cut are known; the last chord is waited for like any block
          else if (eng.state !== 'ended' && !(eng.queued_blocks > 0) && (!playing(eng.state) || idle > 5000)) resolved = true;   // no stop came; what is planned plays out
          if (idle > 15000) resolved = true;
          if (resolved) continue;                  // send out the rest at once
        }
        await sleep(cfg.pollMs);
      }
      if (blocksBusy) await blocksBusy;
      // the finished concert, in the shape of a rehearsal run
      const used = [...S.blocks.values()].filter((b) => !b.dropped), music = used.filter((b) => b.section !== 'ending'), r1 = (x) => Math.round(x * 10) / 10;
      const byRole = {}; for (const b of music) for (const r of (S.plans.get(b.id) || {}).roles || []) if (byRole[r] === undefined || b.start < byRole[r]) byRole[r] = b.start;   // the roles are in the block's plan
      run.report = { seconds: run.tune.seconds, ...(S.phraseAt !== null ? { phrase_lock_at: r1(S.phraseAt) } : {}), first_board_at: music.length ? r1(Math.min(...music.map((b) => b.start))) : null,
        first_block_by_role: Object.fromEntries(Object.keys(byRole).sort().map((r) => [r, r1(byRole[r])])), stopped_at: S.stops.length ? Math.round(S.stops[S.stops.length - 1].t * 100) / 100 : null,
        late_blocks: music.filter((b) => Number.isFinite(b.plannedAt) && Number.isFinite(b.renderMs) && b.plannedAt + b.renderMs / 1000 > b.start - 1.0).length,
        dropped_blocks: Number.isInteger(eng.dropped) ? eng.dropped : [...S.plans.values()].filter((p) => p.dropped).length, ms: now() - r0 };
      run.boards = Object.values(boards || {}).filter((b) => b && Number.isInteger(b.board)).map((b) => ({ board: b.board, role: b.role, instrument: b.instrument, colour: b.colour })).sort((a, b) => a.board - b.board);
      run.instruments = Object.fromEntries(ROLES.map((r) => { const b = run.boards.find((x) => x.role === r.role); return [r.role, (b && b.instrument) || run.picks[r.role] || r.default]; }));
      const fe = run.events.find((e) => e.kind === 'feel'); run.feelUsed = (fe && fe.feel) || run.feel;
      run.render = { ms: now() - r0, seconds: Math.round(run.frames / 16000 * 100) / 100 };
      if (!run.pieces.length) run.error = 'no sound was made';
      else fs.writeFileSync(full, wavBytes({ channels: 2, rate: 16000, data: Buffer.concat(S.pcm) }));
    } catch (e) { if (!(e instanceof GateError)) log(`session id=${run.id} failed: ${String((e && e.message) || e).slice(0, 200)}`); run.error = run.error || (e instanceof GateError ? e.message : 'the concert failed'); }
    finally {
      run.live = null; S.pcm = []; for (const b of S.blocks.values()) b.pcm = null;
      if (picksSet && !took) { try { await worker('/engine/set', { method: 'POST', body: { instruments: six(ownerPicks()) }, timeout: 5000 }); } catch {} }   // the owner's own picks, back (never on his own concert)
      if (release) release();
    }
    await wrapUp(run, r0, full);
  }
  // a visitor changes instruments in the middle of a session: the engine reads the picks at its next block
  async function steer(b, client) {
    const id = typeof b.id === 'string' ? b.id : '', run = ID_RE.test(id) ? runs.get(id) : null, S = run && run.live;
    if (!run || !run.realtime || !S || run.done || run.error) return J(404, { error: 'no live concert with this id' });
    const picks = {}; if (b.instruments && typeof b.instruments === 'object' && !Array.isArray(b.instruments)) for (const r of ROLE_NAMES) if (INST_IDS.includes(b.instruments[r])) picks[r] = b.instruments[r];
    if (!Object.keys(picks).length) return J(400, { error: 'no known instrument' });
    const t = now();
    if (S.sets >= RT.sets) return J(429, { error: 'no more changes in this concert', limited: true });
    if (t - S.lastSet < RT.setGapMs) return J(429, { error: 'too fast', limited: true });
    S.sets++; S.lastSet = t;
    const want = { instruments: picks }; S.wanted.push(want);                // before the call: the engine's note of it may be read first
    let ok = false;
    try {
      const d = await worker('/engine/debug?after=1000000000', { timeout: 3000 });
      if (run.live === S && isMine(d && d.engine)) { const r = await worker('/engine/set', { method: 'POST', body: { instruments: picks }, timeout: 5000 }); ok = !!(r && !r.error); }
    } catch { ok = false; }
    if (!ok) { const i = S.wanted.indexOf(want); if (i >= 0) S.wanted.splice(i, 1); return run.live === S ? J(502, { error: 'no answer' }) : J(404, { error: 'no live concert with this id' }); }
    Object.assign(run.picks, picks);
    // From where it is heard. The engine makes one block at a time, in order: the first planned block that is not made yet
    // may be half made (it takes the change for the roles it has not reached: `maybeFrom`); the one after it surely has it.
    const waiting = [...S.plans.values()].filter((p) => !p.dropped && !p.failed && p.section !== 'ending' && !p.got && !p.rendered).map((p) => p.start).sort((x, y) => x - y);
    let planEnd = S.sentEnd + 3.5; for (const p of S.plans.values()) if (!p.dropped && !p.failed && p.section !== 'ending') planEnd = Math.max(planEnd, p.start + p.dur);
    const r1 = (x) => Math.round(x * 10) / 10;
    log(`set id=${id} roles=${Object.keys(picks).join(',')} n=${S.sets} visitor=${who(client)}`);
    return J(200, { ok: true, heardFrom: r1(waiting.length > 1 ? waiting[1] : planEnd), ...(waiting.length ? { maybeFrom: r1(waiting[0]) } : {}) });
  }
  function go(run, held) { current = run; (run.realtime ? session(run, held) : render(run, held)).catch(() => {}).finally(() => { if (current === run) current = null; pump(); }); }
  function pump() {
    if (current || taking) return;
    const next = queue.shift();
    if (next) go(next);
  }
  async function start(b, client) {
    const tune = tunes().find((t) => t.id === b.tune);
    if (typeof b.tune !== 'string' || !tune) return J(400, { error: 'unknown tune' });
    if (b.feel !== undefined && (b.feel === null || typeof b.feel !== 'object' || Array.isArray(b.feel))) return J(400, { error: 'feel must be an object' });
    if (b.feel && JSON.stringify(b.feel).length > 2048) return J(400, { error: 'feel is too large' });
    if (b.instruments !== undefined && (b.instruments === null || typeof b.instruments !== 'object' || Array.isArray(b.instruments))) return J(400, { error: 'instruments must be an object' });
    if (b.words !== undefined && (typeof b.words !== 'string' || cleanText(b.words).length > 200)) return J(400, { error: 'words: at most 200 characters' });
    const picks = {}; for (const r of ROLE_NAMES) if (b.instruments && INST_IDS.includes(b.instruments[r])) picks[r] = b.instruments[r];
    if (!(await liveNow(false))) return J(503, { live: false });
    const t = now(), all = [current, ...queue].filter(Boolean);
    if (all.some((r) => r.client === client)) return J(429, { error: 'one concert at a time for each visitor', limited: true });
    const mine = bucket(hits.startClient, client);
    if (within(mine, 600e3, t) >= 6) return J(429, { error: 'concert limit for this visitor', limited: true });
    if (within(hits.startAll, 3600e3, t) >= 60) return J(429, { error: 'concert limit', limited: true });
    const busy = !!(current || taking || queue.length);
    if (b.nowait === true && busy) return J(429, { busy: true, limited: true });
    if (busy && queue.length >= 2) return J(429, { error: 'too many concerts waiting', busy: true, limited: true });
    let held = null;
    if (b.nowait === true) {                       // the GPU now, or not at all
      taking++; try { held = await lock({ wait: false }); } finally { taking--; }
      if (!held) { pump(); return J(429, { busy: true, limited: true }); }
      if (current) { held(); return J(429, { busy: true, limited: true }); }
    }
    const realtime = !!(cfg.realtime && b.realtime === true && tune.wav && !tune.noLoop && sessionsStarted < RT.cap);   // else a rehearsal run, as before
    if (realtime) sessionsStarted++;
    const run = newRun({ tune, picks, feel: cleanFeel(b.feel), client, realtime });
    mine.push(t); hits.startAll.push(t);
    log(`start id=${run.id} tune=${tune.id} visitor=${who(client)} picks=${Object.keys(picks).length} feel=${Object.keys(cleanFeel(b.feel)).length} words=${typeof b.words === 'string' ? b.words.length : 0} nowait=${b.nowait === true}${realtime ? ' live' : ''}`);
    if (held || !(current || taking || queue.length)) go(run, held);
    else queue.push(run);
    return J(200, { id: run.id, seconds: run.seconds, pieceSeconds: run.pieceSeconds, ahead: aheadOf(run), realtime });
  }
  function status(sp) {
    const id = sp.get('id') || '';
    const run = ID_RE.test(id) ? (runs.get(id) || fromDisk(id)) : null;
    if (!run) return J(404, { error: 'unknown concert' });
    return J(200, publicStatus(run, clampInt(sp.get('have'), 0, 100000, 0), clampInt(sp.get('after'), 0, 1e9, 0)));
  }
  let decoding = 0;
  async function piece(id, n, ext) {
    const dir = path.join(cfg.dataDir, id), flac = path.join(dir, n + '.flac'), wav = path.join(dir, n + '.wav');
    if (ext === 'flac') return fs.existsSync(flac) ? { status: 200, file: flac, headers: { 'content-type': 'audio/flac', 'cache-control': IMMUTABLE } } : J(404, { error: 'no such piece' });
    if (fs.existsSync(wav)) return { status: 200, file: wav, headers: { 'content-type': 'audio/wav', 'cache-control': IMMUTABLE } };
    if (!fs.existsSync(flac) || !audio || !audio.wavOf) return J(404, { error: 'no such piece' });
    if (decoding >= 4) return J(503, { error: 'busy' });
    decoding++; let buf = null; try { buf = await audio.wavOf(flac); } catch { buf = null; } finally { decoding--; }
    return buf ? { status: 200, body: buf, headers: { 'content-type': 'audio/wav', 'cache-control': IMMUTABLE } } : J(500, { error: 'no wav' });
  }
  function wholeConcert(id) {
    const f = path.join(cfg.dataDir, id, 'full.mp3');
    return fs.existsSync(f) ? { status: 200, file: f, range: true, headers: { 'content-type': 'audio/mpeg', 'cache-control': IMMUTABLE, 'accept-ranges': 'bytes' } } : J(404, { error: 'no such concert' });
  }
  async function hello() {
    return { ok: true, live: await liveNow(false), busy: busyCount(), tunes: tunes().map(publicTune), instruments: INSTRUMENTS, roles: ROLES, ownerPicks: ownerPicks(),
      defaults: { words: DEFAULT_WORDS, feel: DEFAULT_FEEL }, limits: { feelChars: 200 },
      realtime: cfg.realtime && sessionsStarted < RT.cap ? tunes().filter((t) => t.wav && !t.noLoop).map((t) => t.id) : [] };   // the tunes a real-time session can play (instruments change while it plays)
  }

  // ---- the router: a plain function, so the tests need no socket ----
  function J(status, json, headers) { return { status, json, headers: headers || {} }; }
  function cors(origin) {
    if (typeof origin !== 'string' || !ORIGINS.some((re) => re.test(origin))) return {};
    return { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' };
  }
  async function route(q) {
    const headers = {}; for (const [k, v] of Object.entries(q.headers || {})) headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
    let out; try { out = await inner({ ...q, headers }); } catch (e) { out = J(500, { error: 'server error' }); }
    out.headers = { ...cors(headers.origin), ...(out.headers || {}) };
    return out;
  }
  async function inner({ method, path: p, query, headers, ip, body, tooLarge }) {
    const m = String(method || 'GET').toUpperCase(), get = m === 'GET' || m === 'HEAD';
    const sp = query instanceof URLSearchParams ? query : new URLSearchParams(query || '');
    if (typeof p !== 'string' || !p.startsWith('/api/concert/')) return J(404, { error: 'not found' });
    const r = p.slice('/api/concert/'.length), client = String(headers['cf-connecting-ip'] || ip || 'unknown').slice(0, 64);
    const posts = r === 'feel' || r === 'start' || r === 'save' || r === 'set', px = /^piece\/([a-f0-9]{10,16})\/(\d{1,4})\.(flac|wav)$/.exec(r), ax = /^audio\/([a-f0-9]{10,16})\.mp3$/.exec(r);
    if (!posts && !px && !ax && !['hello', 'status', 'list'].includes(r)) return J(404, { error: 'not found' });
    if (m === 'OPTIONS') return { status: 204, headers: {} };
    if (posts ? m !== 'POST' : !get) return J(405, { error: 'method not allowed' }, { allow: posts ? 'POST, OPTIONS' : 'GET, HEAD, OPTIONS' });
    if (posts) {
      if (tooLarge || (body && body.length > 4096)) return J(413, { error: 'body too large' });
      let b = null; try { b = JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : String(body || '')); } catch { b = null; }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return J(400, { error: 'send one JSON object' });
      return r === 'feel' ? feel(b, client) : r === 'save' ? save(b, client) : r === 'set' ? steer(b, client) : start(b, client);
    }
    if (r === 'hello') return J(200, await hello());
    if (r === 'list') return J(200, { concerts: saved.slice(0, clampInt(sp.get('limit'), 1, cfg.keep, 40)) });
    if (r === 'status') return status(sp);
    if (px) return piece(px[1], +px[2], px[3]);
    return wholeConcert(ax[1]);
  }

  // ---- http ----
  function send(req, res, out) {
    const head = req.method === 'HEAD', h = { ...(out.headers || {}) };
    if (out.file) {
      let size; try { size = fs.statSync(out.file).size; } catch { res.writeHead(404, { ...h, 'content-type': 'application/json' }); return res.end('{"error":"not found"}'); }
      let a = 0, z = size - 1, code = out.status;
      const rg = out.range && /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (rg && (rg[1] || rg[2])) {
        if (rg[1]) { a = +rg[1]; if (rg[2]) z = Math.min(z, +rg[2]); } else { a = Math.max(0, size - +rg[2]); }
        if (a > z || a >= size) { res.writeHead(416, { ...h, 'content-range': `bytes */${size}` }); return res.end(); }
        code = 206; h['content-range'] = `bytes ${a}-${z}/${size}`;
      }
      res.writeHead(code, { ...h, 'content-length': z - a + 1 });
      if (head) return res.end();
      return fs.createReadStream(out.file, { start: a, end: z }).on('error', () => res.destroy()).pipe(res);
    }
    if (out.body) { res.writeHead(out.status, { ...h, 'content-length': out.body.length }); return res.end(head ? undefined : out.body); }
    if (out.json === undefined) { res.writeHead(out.status, h); return res.end(); }
    const text = JSON.stringify(out.json);
    res.writeHead(out.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h, 'content-length': Buffer.byteLength(text) });
    res.end(head ? undefined : text);
  }
  function readBody(req, limit) {
    return new Promise((resolve) => {
      if (+req.headers['content-length'] > limit) { req.resume(); return resolve(null); }
      const ch = []; let n = 0, over = false;
      req.on('data', (c) => { n += c.length; if (n > limit) over = true; else ch.push(c); });
      req.on('end', () => resolve(over ? null : Buffer.concat(ch))); req.on('error', () => resolve(null));
    });
  }
  function listen(port = +process.env.GATE_PORT || 8312) {
    const server = http.createServer(async (req, res) => {
      let out;
      try {
        const u = new URL(req.url, 'http://x'), body = req.method === 'POST' ? await readBody(req, 4096) : null;
        out = await route({ method: req.method, path: u.pathname, query: u.searchParams, headers: req.headers, ip: req.socket.remoteAddress, body, tooLarge: req.method === 'POST' && body === null });
      } catch { out = J(500, { error: 'server error' }); }
      try { send(req, res, out); } catch { try { res.destroy(); } catch {} }
    });
    server.requestTimeout = 20000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000; server.maxConnections = 256;
    return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });   // this machine only
  }
  // the owner's picks back in the worker (after a gate that was stopped in the middle of a concert)
  async function restorePicks() { try { if (await liveNow(true)) await worker('/engine/set', { method: 'POST', body: { instruments: six(ownerPicks()) }, timeout: 5000 }); } catch {} }   // liveNow is true for our own session's engine

  // ---- capture: one run per tune, as static files a page can play with no server ----
  async function capture(outDir, ids) {
    const all = tunes(), want = ids && ids.length ? ids : all.map((t) => t.id), done = [], failed = [];
    fs.mkdirSync(outDir, { recursive: true });
    for (const id of want) {
      const tune = all.find((t) => t.id === id);
      if (!tune) { failed.push([id, 'unknown tune']); continue; }
      const run = newRun({ tune, picks: ownerPicks(), feel: cleanFeel(DEFAULT_FEEL), client: 'capture', capture: true });
      await render(run);
      const bad = run.error || (run.pieces.some((p) => p.ext !== 'flac') ? 'no flac encoder' : null);
      if (!bad) {
        const dst = path.join(outDir, id); fs.mkdirSync(dst, { recursive: true });
        for (const f of fs.readdirSync(dst)) if (/^\d+\.flac$/.test(f)) fs.unlinkSync(path.join(dst, f));        // the earlier capture of this tune
        run.pieces.forEach((p, n) => fs.copyFileSync(path.join(run.dir, n + '.flac'), path.join(dst, n + '.flac')));
        const st = publicStatus(run, 0, 0); delete st.ahead; delete st.started;
        fs.writeFileSync(path.join(outDir, id + '.json'), JSON.stringify({ ...st, id, tuneName: tune.name, by: tune.by, pieces: run.pieces.map((p, n) => `${id}/${n}.flac`), words: DEFAULT_WORDS }));
        try { fs.unlinkSync(path.join(outDir, id + '.mp3')); } catch {}
        if (run.audio) fs.copyFileSync(path.join(run.dir, 'full.mp3'), path.join(outDir, id + '.mp3'));          // the whole concert, for a plain audio player
        done.push(id);
      } else failed.push([id, bad]);
      fs.rmSync(run.dir, { recursive: true, force: true }); runs.delete(run.id);
    }
    const index = { tunes: all.filter((t) => fs.existsSync(path.join(outDir, t.id + '.json'))).map((t) => ({ ...publicTune(t), run: t.id + '.json', ...(fs.existsSync(path.join(outDir, t.id + '.mp3')) ? { audio: t.id + '.mp3' } : {}) })), instruments: INSTRUMENTS, roles: ROLES,
      ownerPicks: ownerPicks(), defaults: { words: DEFAULT_WORDS, feel: DEFAULT_FEEL } };
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
    return { done, failed };
  }
  return { route, listen, capture, restorePicks, cfg, state: () => ({ current, queue: queue.slice(), saved: saved.slice(), counter, runs }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gate = createGate();
  if (process.argv[2] === 'capture') {
    const out = process.argv[3];
    if (!out) { console.error('usage: node tools/concert-gate.mjs capture <outDir> [tuneId ...]'); process.exit(2); }
    const r = await gate.capture(path.resolve(out), process.argv.slice(4));
    for (const id of r.done) console.log('captured ' + id);
    for (const [id, why] of r.failed) console.log('FAILED ' + id + ': ' + why);
    process.exit(r.failed.length ? 1 : 0);
  }
  await gate.restorePicks();
  const server = await gate.listen();
  console.log('concert gate on 127.0.0.1:' + server.address().port + (gate.cfg.audio === null ? '' : ' (ffmpeg: ' + path.basename(findFfmpeg()) + ')'));
  setInterval(() => { const st = gate.state(); console.log(`alive: ${st.saved.length} concerts kept, ${st.current ? 1 : 0} on the GPU, ${st.queue.length} waiting`); }, 10 * 60e3).unref();   // a line every 10 minutes for the job board
  const stop = async () => { server.close(); if (gate.state().current) await Promise.race([gate.restorePicks(), new Promise((r) => setTimeout(r, 1500))]); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
