'use strict';
// Galileo organs: pure logic, no I/O except reading the organ map once at load.
// The board -> organ map is parsed from the ```json block in .kiro/steering/serenade.md. It is never written down here.
const fs = require('node:fs');
const path = require('node:path');

const STEERING = path.join(__dirname, '..', '..', '.kiro', 'steering', 'serenade.md');
const NA = 'not available';
const COMMON = ['me', 'lamp', 'say', 'note', 'hum'];
const OWN = { lights: 'lamps', heart: 'feel', light: 'see', voice: 'sing', eyes: 'look', ears: 'listen', memory: 'recall' };
const MAX_TEXT = 200;

// markdown text -> { board(number): {board, organ, color, dieAt, ...} }
function parseOrgans(md) {
  const m = /```json\s*([\s\S]*?)```/.exec(String(md));
  if (!m) throw new Error('no json block in serenade.md');
  const rules = JSON.parse(m[1]);
  if (!rules || !Array.isArray(rules.organs)) throw new Error('serenade.md json has no organs');
  const out = {};
  for (const o of rules.organs) out[o.board] = o;
  return out;
}
function loadOrgans(file) { return parseOrgans(fs.readFileSync(file || STEERING, 'utf8')); }

const ORGANS = loadOrgans();
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const organOf = (board) => { const b = Number(board); return Number.isInteger(b) && has(ORGANS, b) ? ORGANS[b] : null; };
const ALL_TOOLS = COMMON.concat(Object.values(OWN));

function toolsFor(board) {
  const o = organOf(board);
  return o && has(OWN, o.organ) ? COMMON.concat([OWN[o.organ]]) : [];
}
function allowed(board, tool) { return typeof tool === 'string' && toolsFor(board).includes(tool); }
// which organ owns a tool (null for common or unknown tools)
function ownerOf(tool) {
  for (const o of Object.values(ORGANS)) if (OWN[o.organ] === tool) return o.organ;
  return null;
}
function refusal(tool) {
  const owner = ownerOf(tool);
  return owner ? `that is ${owner}'s organ, ask it with note` : `unknown tool "${clip(tool, 30)}"`;
}

const normIp = (ip) => String(ip == null ? '' : ip).trim().replace(/^::ffff:/i, '');
function boardForIp(ip, boards) {
  const x = normIp(ip);
  if (!x || !boards || typeof boards !== 'object') return null;
  for (const [n, b] of Object.entries(boards)) {
    const k = Number(n);
    if (b && typeof b.ip === 'string' && b.ip === x && organOf(k)) return k;
  }
  return null;
}
// who is calling? -> {board} | {status, error}. locals = this computer's own addresses; they must say ?board=N.
function identify(ip, boards, locals, queryBoard) {
  const x = normIp(ip);
  if (x && (locals || []).map(normIp).includes(x)) {
    const q = Number(queryBoard);
    if (queryBoard !== undefined && queryBoard !== null && queryBoard !== '' && organOf(q)) return { board: q };
    return { status: 400, error: 'from this computer, say which board: ?board=1..7' };
  }
  const b = boardForIp(x, boards);
  return b ? { board: b } : { status: 403, error: 'not a known board' };
}

function checkMood(word, words) {
  const list = Array.isArray(words) ? words : [];
  const w = String(word == null ? '' : word).trim().toLowerCase();
  if (w && list.includes(w)) return { ok: true, mood: w };
  return { ok: false, error: `unknown mood "${clip(word, 30)}"; moods: ${list.join(', ')}`, moods: list };
}
function clip(text, max) {
  const n = max === undefined ? MAX_TEXT : max;
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, n);
}
function clampSeconds(v, def, max) {
  const d = def === undefined ? 20 : def, m = max === undefined ? 60 : max;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, m) : d;
}

// seconds of audio in a RIFF/WAVE buffer, or null
function wavSeconds(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let p = 12, byteRate = 0;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4); let size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ' && p + 20 <= buf.length) byteRate = buf.readUInt32LE(p + 16);
    if (id === 'data') {
      if (!byteRate) return null;
      if (p + 8 + size > buf.length) size = buf.length - p - 8;
      return Math.round((size / byteRate) * 10) / 10;
    }
    p += 8 + size + (size % 2);
  }
  return null;
}

// ---- views: hub state -> a tool's answer. Plain JSON. Anything missing is "not available", never guessed. ----
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NA);
const bool = (v) => (typeof v === 'boolean' ? v : NA);
const sense = (state, k) => (state && state.senses && typeof state.senses === 'object' && state.senses[k] && typeof state.senses[k] === 'object' ? state.senses[k] : null);
const words = (talk) => (Array.isArray(talk) ? talk.map((t) => clip(t && typeof t === 'object' ? t.text : t, 200)).filter(Boolean).slice(-3) : []);
const tuneOf = (state) => {
  const t = state && state.scene && state.scene.tune;
  if (t && typeof t === 'object' && t.keyName != null) return { key: (String(t.keyName) + (t.mode != null ? ' ' + String(t.mode) : '')).trim(), bpm: num(t.bpm) };
  if (t && typeof t === 'object') return { key: t.key == null ? NA : String(t.key), bpm: num(t.bpm) };
  if (typeof t === 'string' && t) return { name: t };
  return NA;
};

function view(tool, state, board) {
  const st = state && typeof state === 'object' ? state : null;
  switch (tool) {
    case 'me': {
      const o = organOf(board); if (!o) return null;
      const rec = st && Array.isArray(st.organs) ? st.organs.find((x) => x && Number(x.board) === o.board) : null;
      return { board: o.board, organ: o.organ, color: o.color, awake: rec ? bool(rec.alive) : NA, spring: st ? num(st.spring) : NA, tools: toolsFor(o.board) };
    }
    case 'feel': {
      const h = sense(st, 'heart');
      if (!h) return { organ: 'heart', feel: NA };
      if (h.fresh !== true) return { organ: 'heart', fresh: false, winding: NA, score: NA, threshold: NA, mm: NA, note: 'the sense is stale' };
      return { organ: 'heart', fresh: true, winding: bool(h.winding), score: num(h.score), threshold: num(h.thr), mm: num(h.mm), aimed: bool(h.aimed), echo: num(h.echo) };
    }
    case 'see': {
      const l = sense(st, 'light');
      if (!l) return { organ: 'light', see: NA };
      if (l.fresh !== true) return { organ: 'light', fresh: false, level: NA, base: NA, ratio: NA, flicker: NA, threshold: NA, candle: 'unknown', note: 'the sense is stale' };
      return { organ: 'light', fresh: true, level: num(l.level), base: num(l.base), ratio: num(l.ratio), flicker: num(l.flicker), threshold: num(l.thr), candle: l.candle === true ? 'yes' : l.candle === false ? 'no' : 'unknown' };
    }
    case 'look': {
      const l = st && st.scene && st.scene.look;
      if (!l || typeof l !== 'object' || typeof l.text !== 'string' || !l.text.trim()) return { organ: 'eyes', look: NA };
      const at = num(l.at);
      return { organ: 'eyes', saw: clip(l.text, 200), ageS: at === NA ? NA : Math.max(0, Math.round((Date.now() - at) / 1000)) };
    }
    case 'listen': {
      const e = sense(st, 'ears'), sc = st && st.scene && typeof st.scene === 'object' ? st.scene : {};
      const h = sc.heard && typeof sc.heard === 'object' ? sc.heard : null;
      const talk = Array.isArray(sc.talk) ? sc.talk.filter((t) => t && typeof t === 'object' && t.text).slice(-3).map((t) => ({ who: t.who == null ? NA : String(t.who), text: clip(t.text, 200) })) : [];
      return { organ: 'ears', loudness: e ? num(e.loudness) : NA, ageS: e ? num(e.ageS) : NA, heard: h ? { at: num(h.at), rms: num(h.rms), notes: h.notes == null ? NA : h.notes, tonal: bool(h.tonal), words: h.words == null ? NA : h.words } : NA, tune: tuneOf(st), talk: talk.length ? talk : NA };
    }
    case 'recall': {
      const tunes = st && Array.isArray(st.tunes) ? st.tunes.slice(-5) : NA;
      return { organ: 'memory', tune: tuneOf(st), tunes, plays: st ? num(st.plays) : NA };
    }
    case 'lamps': return st && st.lamps != null ? { organ: 'lights', lamps: st.lamps } : { organ: 'lights', lamps: NA };
    default: return null;
  }
}

module.exports = { NA, COMMON, OWN, ORGANS, ALL_TOOLS, MAX_TEXT, STEERING, parseOrgans, loadOrgans, organOf, toolsFor, allowed, ownerOf, refusal, boardForIp, identify, checkMood, clip, clampSeconds, wavSeconds, view };
