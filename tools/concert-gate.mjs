#!/usr/bin/env node
// concert-gate: the one door between a public page and the instruments worker (tools/violin-worker.py, 127.0.0.1:8198).
// A page asks for ONE concert: a music-box tune from our own list, an instrument per board, a feel. The gate checks every
// field against fixed lists, runs the concert engine's rehearsal on the GPU (one at a time), keeps the 4 s pieces the
// engine streams, and hands them out. Every finished concert is kept (the newest 60) and can be played again.
// It binds 127.0.0.1 only; nothing in this file opens it to the world.
//   node tools/concert-gate.mjs                                   the server (GATE_PORT, default 8312)
//   node tools/concert-gate.mjs capture <outDir> [tuneId ...]     one run per tune, saved as static files:
//        index.json, <tune>.json (the run), <tune>/<n>.flac (its 4 s pieces), <tune>.mp3 (the whole concert)
// env: GATE_PORT, GATE_DATA (default data/concert-gate/), VIOLIN_WORKER, TUNE_LAB, FFMPEG (else imageio-ffmpeg's binary,
// else `ffmpeg`), GPU_LOCK (a second lock file shared with other tools; the gate's own lock <data>/gpu.lock is always taken).
// Routes (all under /api/concert/): hello, feel, start, status, list, piece/<id>/<n>.flac|wav, audio/<id>.mp3.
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
export const DEFAULT_WORDS = 'Old abandoned machines waking up for one last song… then fading softly into eternity.';
// what the concert-feel Kiro agent wrote for that sentence
export const DEFAULT_FEEL = { form: ['soft', 'melody', 'counter', 'tutti', 'grand', 'breath', 'soft'], mute: [], intensity: 0.8, style: 'legato',
  harmony: 'dark', reverb: 0.62, drone: true, variety: 0.5, motion: 'flowing', seed: 999327635, genre: 'cinematic' };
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
async function jfetch(url, { method = 'GET', body, timeout = 5000 } = {}) {
  const r = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? undefined : { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeout) });
  return JSON.parse(await r.text());
}

class GateError extends Error {}
const withSep = (d) => (d.endsWith(path.sep) ? d : d + path.sep);
const clampInt = (v, lo, hi, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const cleanText = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
const publicTune = (t) => ({ id: t.id, name: t.name, by: t.by, year: t.year, key: t.key, bpm: t.bpm, seconds: t.seconds, stopAt: t.stopAt, speed: t.speed, license: t.license });

export function createGate(options = {}) {
  const cfg = { root: ROOT, dataDir: process.env.GATE_DATA || ROOT + 'data/concert-gate/', labDir: ROOT + 'data/ears/lab/', sessionsDir: ROOT + 'data/ears/sessions/',
    tunesFile: ROOT + 'data/box-tunes/tunes.json', picksFile: ROOT + 'data/ears/instrument-picks.json',
    workerUrl: process.env.VIOLIN_WORKER || 'http://127.0.0.1:8198', labUrl: process.env.TUNE_LAB || 'http://127.0.0.1:8197',
    pollMs: 300, renderTimeoutMs: 240000, graceMs: 120000, lockWaitMs: 180000, keep: 60, ...options };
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
      noLoop: t.noLoop === true };   // noLoop: the engine runs this tune under phrase lock (it would lock a false short loop); never published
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
  async function liveNow(fresh) {
    const t = now();
    if (!fresh && liveCache && t - liveCache.at < 5000 && t >= liveCache.at) return liveCache.live;
    let live = false;
    try {
      const d = await worker('/engine/debug', { timeout: 2000 });
      if (d && typeof d === 'object' && !d.error) {
        const evs = Array.isArray(d.events) ? d.events : []; let last = null;
        for (let i = evs.length - 1; i >= 0; i--) if (evs[i] && evs[i].kind !== 'steer') { last = evs[i]; break; }
        live = !(last && typeof last.time === 'number' && t / 1000 - last.time < 30);
      }
    } catch { live = false; }
    liveCache = { at: t, live };
    return live;
  }

  // ---- limits ----
  const hits = { startClient: new Map(), startAll: [], feelClient: new Map() };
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
    if (hit) return J(200, { feel: hit.feel, by: 'cache', ms: 0 });
    if (feelBusy) return J(429, { error: 'one feel at a time', limited: true });
    const mine = bucket(hits.feelClient, client);
    if (within(mine, 3600e3, t0) >= 4) return J(429, { error: 'feel limit for this visitor', limited: true });
    if (within(feelCache.calls, 86400e3, t0) >= 40) return J(429, { error: 'feel limit', limited: true });
    feelBusy = true; mine.push(t0); feelCache.calls.push(t0); saveFeel();
    try {
      let a = null; try { a = await lab('/api/feel', { method: 'POST', body: { text }, timeout: 60000 }); } catch { a = null; }
      if (!a || typeof a !== 'object' || a.error) return J(502, { error: 'no answer' });
      if (a.by !== 'kiro') return J(200, { feel: {}, by: 'default', ms: now() - t0 });
      const f = cleanFeel(a.feel);
      feelCache.entries[key] = { feel: f }; saveFeel();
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
      seq: j.seq || 0, done: true, started: true, report: j.report, boards: j.boards, render: j.render, instruments: j.instruments, feelUsed: j.feel, audio: !!j.audio, kept: true };
    if (runs.size > 150) for (const [k, r] of runs) { if (r.done && r !== current) { runs.delete(k); if (runs.size <= 100) break; } }
    runs.set(id, run);
    return run;
  }
  function publicStatus(run, have = 0, after = 0) {
    const from = Math.min(have, run.pieces.length);
    const s = { id: run.id, tune: run.tune.id, seconds: run.seconds, pieceSeconds: 4, pieces: run.pieces.slice(from).map((pc, i) => `piece/${run.id}/${from + i}.${pc.ext}`), from,
      total: run.pieces.length, lamps: run.lamps.slice(from), events: run.events.filter((e) => e.seq > after), seq: run.seq, done: !!run.done, started: !!run.started, ahead: aheadOf(run) };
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
  function newRun({ tune, picks, feel: f, client, capture: cap = false }) {
    const id = crypto.randomBytes(6).toString('hex');
    const run = { id, tune, picks: six(picks), feel: { variety: 0.5, ...f, seed: f.seed !== undefined ? f.seed : crypto.randomInt(1e9) }, client, capture: cap, seconds: Math.round((tune.seconds + 8) * 100) / 100,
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
    if (!run.error) { try { run.audio = !!(audio && audio.mp3 && fs.existsSync(full) && await audio.mp3(full, path.join(run.dir, 'full.mp3'))); } catch { run.audio = false; } }
    if (!run.error && !run.capture) keep(run);
    try { fs.unlinkSync(full); } catch {}
    if (current === run) current = null;      // the GPU is free before anyone can read `done`
    run.done = true;
    log(`finish id=${run.id} tune=${run.tune.id} ${run.error ? 'error=' + JSON.stringify(run.error) : 'ok'} pieces=${run.pieces.length} audio=${(run.frames / 16000).toFixed(1)}s render=${now() - r0}ms${run.n ? ' n=' + run.n : ''}`);
    if (!run.capture) sweep();
  }
  // a finished concert is kept: a number, the whole concert as one mp3, its status on disk
  function keep(run) {
    try {
      run.n = ++counter; writeJson(cfg.dataDir + 'counter.json', { n: counter });
      const j = { id: run.id, n: run.n, tune: run.tune.id, tuneName: run.tune.name, by: run.tune.by, seconds: run.seconds, pieces: run.pieces.map((p) => p.ext), lamps: run.lamps, events: run.events, seq: run.seq,
        report: run.report, boards: run.boards, render: run.render, instruments: run.instruments, feel: run.feelUsed, audio: run.audio };
      writeJson(path.join(run.dir, 'run.json'), j);
      run.kept = true; saved.unshift(listEntry(j));
    } catch (e) { log('keep failed id=' + run.id); }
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
        if (r ? t - r.at > 15 * 60e3 : age > 15 * 60e3) { fs.rmSync(dir, { recursive: true, force: true }); runs.delete(d); }
      }
      for (const [k, r] of runs) if (r.done && !r.kept && t - r.at > 15 * 60e3) runs.delete(k);
    } catch {}
  }
  function go(run, held) { current = run; render(run, held).catch(() => {}).finally(() => { if (current === run) current = null; pump(); }); }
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
    const run = newRun({ tune, picks, feel: cleanFeel(b.feel), client });
    mine.push(t); hits.startAll.push(t);
    log(`start id=${run.id} tune=${tune.id} visitor=${who(client)} picks=${Object.keys(picks).length} feel=${Object.keys(cleanFeel(b.feel)).length} words=${typeof b.words === 'string' ? b.words.length : 0} nowait=${b.nowait === true}`);
    if (held || !(current || taking || queue.length)) go(run, held);
    else queue.push(run);
    return J(200, { id: run.id, seconds: run.seconds, pieceSeconds: 4, ahead: aheadOf(run) });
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
      defaults: { words: DEFAULT_WORDS, feel: DEFAULT_FEEL }, limits: { feelChars: 200 } };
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
    const posts = r === 'feel' || r === 'start', px = /^piece\/([a-f0-9]{10,16})\/(\d{1,4})\.(flac|wav)$/.exec(r), ax = /^audio\/([a-f0-9]{10,16})\.mp3$/.exec(r);
    if (!posts && !px && !ax && !['hello', 'status', 'list'].includes(r)) return J(404, { error: 'not found' });
    if (m === 'OPTIONS') return { status: 204, headers: {} };
    if (posts ? m !== 'POST' : !get) return J(405, { error: 'method not allowed' }, { allow: posts ? 'POST, OPTIONS' : 'GET, HEAD, OPTIONS' });
    if (posts) {
      if (tooLarge || (body && body.length > 4096)) return J(413, { error: 'body too large' });
      let b = null; try { b = JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : String(body || '')); } catch { b = null; }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return J(400, { error: 'send one JSON object' });
      return r === 'feel' ? feel(b, client) : start(b, client);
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
  async function restorePicks() { try { if (await liveNow(true)) await worker('/engine/set', { method: 'POST', body: { instruments: six(ownerPicks()) }, timeout: 5000 }); } catch {} }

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
