// The scene: a person talks to board 1, and the boards work it out together with their senses.
//   person (phone mic -> ears worker -> words) -> board 1 (LIGHTS, the host) answers and asks the others
//   heart (distance at the key), light (light level + distance), ears (phone mic: loudness, notes, tune), memory (tunes it
//   heard before), eyes (the phone's camera, seen by a Kiro agent) answer from THEIR OWN reading only; board 1 puts it together.
//   While it watches, a change in any sense makes that board speak up. When the ears hear a music box, they learn its
//   tune (key, tempo, notes); every board then writes a part against that tune and the phone plays them along.
// Everything a board says goes out through say() (own voice per board) and every agent call shows as think/thought.
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askAgent, writePart, look } from './serenade-ai.js';
import { MOOD_ASK, parseMood } from './moods.js';
import { parseLight, applyLight } from './light-ask.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EARS = ROOT + 'data/ears/phone/';
const EYES = ROOT + 'data/eyes/';
const TUNES = ROOT + 'data/tunes.json';
const WORKER = process.env.EARS_WORKER || 'http://127.0.0.1:8194';
const HOST_MODEL = process.env.SCENE_MODEL || 'claude-sonnet-5-5';
const SENSE_MODEL = process.env.SCENE_SENSE_MODEL || 'claude-haiku-5-5';
// talking straight to one board: "board two, ..." or "heart, ..." goes to the agent living on that board (agentd :8301)
let BOARD_IPS = {}; try { BOARD_IPS = Object.fromEntries(Object.entries(JSON.parse(readFileSync(ROOT + 'boards/boards.json', 'utf8'))).map(([n, b]) => [+n, b.ip])); } catch {}
const NUM = { one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5 };
export function addressed(text, organs) {
  const t = String(text).toLowerCase();
  const m = t.match(/\b(?:board|bored|bord)\s*(one|two|to|too|three|four|for|five|[1-5])\b/);
  if (m) { const o = organs.find((x) => x.board === NUM[m[1]]); if (o) return o.organ === 'lights' ? null : o; }   // board 1 is the host: its words go to the host
  const n = t.match(/^\W*(?:hey|hi|hello|ok|okay)?\W*(lights|light|heart|voice|eyes|ears|memory)\b\W/);
  return n && n[1] !== 'lights' ? organs.find((x) => x.organ === n[1]) || null : null;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
export const noteName = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

// notes [{at (ms), midi, amp}] -> {tonic, mode, keyName, bpm, beatMs, anchorAt, degrees, names} or null
export function learnTune(notes) {
  const ns = notes.filter((n) => n.midi >= 55 && n.midi <= 100);
  if (ns.length < 10) return null;
  const maxA = Math.max(...ns.map((n) => n.amp));
  const strong = ns.filter((n) => n.amp >= 0.08 * maxA);
  const pc = new Array(12).fill(0);
  for (const n of strong) pc[n.midi % 12] += Math.sqrt(n.amp);
  const corr = (prof, k) => { const x = pc, y = prof.map((_, i) => prof[(i - k + 12) % 12]); const mx = x.reduce((a, b) => a + b) / 12, my = y.reduce((a, b) => a + b) / 12;
    let s = 0, sx = 0, sy = 0; for (let i = 0; i < 12; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return s / Math.sqrt(sx * sy + 1e-12); };
  let best = { r: -2 };
  for (let k = 0; k < 12; k++) for (const [mode, prof] of [['major', MAJOR], ['minor', MINOR]]) { const r = corr(prof, k); if (r > best.r) best = { r, tonic: k, mode }; }
  // tempo: the beat period that best explains the gaps between onsets (0.3 .. 1.0 s)
  const at = strong.map((n) => n.at).sort((a, b) => a - b);
  const diffs = []; for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length && at[j] - at[i] < 4000; j++) diffs.push(at[j] - at[i]);
  let bp = { s: -1, p: 600 };
  for (let p = 300; p <= 1000; p += 5) {
    let s = 0; for (const d of diffs) { const k = Math.round(d / (p / 2)); if (k < 1) continue; const e = (d - k * p / 2) / (p * 0.06); s += Math.exp(-e * e) / Math.sqrt(k); }
    if (s > bp.s) bp = { s, p };
  }
  const scale = SCALES[best.mode];
  const deg = (m) => { const r = ((m - best.tonic) % 12 + 12) % 12; let k = scale.indexOf(r); if (k < 0) k = scale.findIndex((x) => x > r) - 1; return (k < 0 ? 0 : k) + 1; };
  const tail = strong.slice(-24);
  return { tonic: best.tonic, mode: best.mode, keyName: `${NAMES[best.tonic]} ${best.mode}`, tonicName: NAMES[best.tonic], fit: +best.r.toFixed(2),
    bpm: Math.round(60000 / bp.p), beatMs: bp.p, anchorAt: strong.reduce((a, b) => (b.amp > a.amp ? b : a)).at,
    degrees: tail.map((n) => deg(n.midi)), names: tail.map((n) => noteName(n.midi)), heard: strong.length };
}
// how alike two tunes are (0..1): same key and similar intervals between notes
export function sameTune(a, b) {
  if (!a || !b) return 0;
  const iv = (t) => t.degrees.slice(1).map((d, i) => d - t.degrees[i]);
  const x = iv(a), y = iv(b); let best = 0;
  for (let s = -6; s <= 6; s++) { let m = 0, n = 0; for (let i = 0; i < x.length; i++) { const j = i + s; if (j < 0 || j >= y.length) continue; n++; if (x[i] === y[j]) m++; } if (n >= 6) best = Math.max(best, m / n); }
  return +(0.3 * (a.tonic === b.tonic && a.mode === b.mode ? 1 : 0) + 0.7 * best).toFixed(2);
}
const HALLUCINATION = /^(\W*|thank you\W*|thanks for watching\W*|you\W*|bye\W*|okay\W*|\[.*\]|\(.*\))$/i;
const overlap = (a, b) => { const w = (s) => new Set(String(s).toLowerCase().match(/[a-z']+/g) || []); const x = w(a), y = w(b); if (!x.size) return 0; let n = 0; for (const t of x) if (y.has(t)) n++; return n / x.size; };
const parseJSON = (s) => { if (!s) return null; try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; } };

export class Scene {
  // say(text, kind, organ), broadcast(msg), senses() -> {heart, light, ears}, organs: [{board, organ, timbre}], onPlay(parts, tune)
  constructor({ say, broadcast, senses, organs, onPlay = () => {}, onWake = () => {}, hum = () => {}, now = Date.now }) {
    Object.assign(this, { say, broadcast, senses, organs, onPlay, onWake, hum, now });
    this.seen = new Set(); this.queue = []; this.busyHear = false;
    this.talk = [];                    // the conversation: {who, text}
    this.utter = null;                 // words being collected across clips
    this.notes = [];                   // music notes heard, absolute ms
    this.musicClips = [];              // end times of clips that sounded like a music box
    this.tune = null; this.playing = false; this.playParts = {};
    this.watch = null;                 // {since, base:{heart, light, ears}, until, fired:Set}
    this.speakingUntil = 0; this.recentSaid = [];
    this.busy = false; this.events = [];
    this.lastActive = 0;
    this.woken = new Set(['lights']);  // everyone sleeps except board 1; board 1 wakes the others when it needs them
    try { this.memory = JSON.parse(readFileSync(TUNES, 'utf8')); } catch { this.memory = []; }
    try { for (const f of readdirSync(EARS)) this.seen.add(f); } catch {}   // only clips from now on
  }
  get talking() { return this.now() - (this.talkAt || 0) < 180000; }   // a person spoke in the last 3 min
  holds(organ) { return this.woken.has(organ) && (this.talking || this.playing); }
  get active() { return this.now() - this.lastActive < 180000 || this.playing; }
  state() { return { active: this.active, watching: !!this.watch, tune: this.tune, playing: this.playing, talk: this.talk.slice(-12), parts: this.playParts, heard: this.lastHeard || null, look: this.lastLook || null }; }

  // a board speaks: its voice, the journal, and the self-echo guard (the phone's mic hears the speaker too)
  speak(organ, text, kind = 'talk') {
    if (!text) return;
    this.say(text, kind, organ);
    this.talk.push({ who: organ, text }); if (this.talk.length > 40) this.talk.shift();
    const dur = 1200 + String(text).split(/\s+/).length * 420;
    this.speakingUntil = Math.max(this.speakingUntil, this.now()) + dur + 2500;
    this.recentSaid.push(text); if (this.recentSaid.length > 8) this.recentSaid.shift();
    this.lastActive = this.now();
  }
  think(organ, phase, context, job) {
    const o = this.organs.find((x) => x.organ === organ), t0 = this.now();
    this.broadcast({ type: 'think', organ, board: o && o.board, phase, at: t0, context });
    return job.then((r) => { this.broadcast({ type: 'thought', organ, board: o && o.board, phase, ms: this.now() - t0, text: typeof r === 'string' ? r : JSON.stringify(r) }); return r; });
  }

  // ---------- hearing: new phone clips -> worker -> words / notes ----------
  async poll() {
    let files = []; try { files = readdirSync(EARS).filter((f) => f.endsWith('.wav')).sort(); } catch { return; }
    for (const f of files) if (!this.seen.has(f)) { this.seen.add(f); this.queue.push(f); }
    if (this.busyHear || !this.queue.length) return;
    this.busyHear = true;
    try { while (this.queue.length) await this.hear(this.queue.shift()); } finally { this.busyHear = false; }
  }
  async hear(f) {
    const path = EARS + f;
    let end, size; try { const st = statSync(path); end = st.mtimeMs; size = st.size; } catch { return; }
    const clipMs = Math.max(1000, Math.round((size - 44) / 32)), start = end - clipMs;   // 16 kHz mono 16-bit
    const echo = start < this.speakingUntil || f.includes('-talking');   // a board was talking during this clip (the phone marks it)
    let r = null;
    try { r = await (await fetch(WORKER + '/hear', { method: 'POST', body: JSON.stringify({ path, speech: !echo }), signal: AbortSignal.timeout(20000) })).json(); } catch { return; }
    if (!r || r.error) return;
    this.lastHeard = { at: end, rms: r.rms, notes: r.music.notes.length, tonal: r.music.tonal, words: r.speech && r.speech.text };
    this.broadcast({ type: 'heard', ...this.lastHeard });
    // speech
    const sp = r.speech, text = sp && sp.text && sp.noSpeech < 0.6 && !HALLUCINATION.test(sp.text.trim()) && !this.recentSaid.some((s) => overlap(sp.text, s) > 0.5) ? sp.text.trim() : '';
    if (text) { this.utter = this.utter ? { text: this.utter.text + ' ' + text, at: end } : { text, at: end }; }
    else if (this.utter) { const u = this.utter.text; this.utter = null; this.onWords(u); }
    // music: a clip full of short tonal notes and no words
    const ns = r.music.notes;
    if (start >= this.speakingUntil && !text && ns.length >= Math.max(3, Math.round(clipMs / 1000)) && r.music.tonal >= 8) {   // not while a board is talking: its voice is not the box
      for (const n of ns) this.notes.push({ at: start + n.t * 1000, midi: n.midi, amp: n.amp });
      this.musicClips.push(end);
      if (!this.tune && this.musicClips.length === 1) { this.lastActive = this.now(); this.hush(); }
    }
    const now = this.now();
    this.notes = this.notes.filter((n) => now - n.at < 45000);
    this.musicClips = this.musicClips.filter((t) => now - t < 20000);
    if (this.musicClips.length >= 3 && !this.tune) this.event({ kind: 'music' });
    if (this.playing && start >= this.speakingUntil && !this.musicClips.some((t) => now - t < 12000)) this.event({ kind: 'music-stopped' });   // a clip under a board's own voice says nothing about the box
  }
  flushWords() { if (this.utter && this.now() - this.utter.at > 3000) { const u = this.utter.text; this.utter = null; this.onWords(u); } }

  // ---------- senses while watching ----------
  readings() {
    const s = this.senses() || {}, h = s.heart, l = s.light, e = s.ears;
    return { heartMm: h && h.mm != null ? h.mm : null, heartEcho: h && h.echo, winding: h ? !!h.winding : null, light: l && l.level != null ? +l.level.toFixed(3) : null, lightMm: l && l.mm != null ? l.mm : null,
      candle: l ? l.candle : null, flicker: l && l.flicker, loud: e ? e.loudness : null, music: this.musicClips.length > 0, tune: this.tune ? `${this.tune.keyName}, ${this.tune.bpm} bpm` : null };
  }
  checkSenses() {
    if (!this.watch) return;
    const now = this.now(), r = this.readings(), b = this.watch.base, f = this.watch.fired;
    if (now > this.watch.until) { this.watch = null; return; }
    if (r.heartMm != null && b.heartMm != null && Math.abs(r.heartMm - b.heartMm) > 40 && !f.has('heart')) { f.add('heart'); this.event({ kind: 'sense', organ: 'heart', change: `distance at the key went from ${Math.round(b.heartMm / 10)} cm to ${Math.round(r.heartMm / 10)} cm` }); }
    if (r.lightMm != null && b.lightMm != null && Math.abs(r.lightMm - b.lightMm) > 40 && !f.has('light')) { f.add('light'); this.event({ kind: 'sense', organ: 'light', change: `something is ${Math.round(r.lightMm / 10)} cm in front of my eye (was ${Math.round(b.lightMm / 10)} cm)` }); }
    if (r.light != null && b.light != null && Math.abs(r.light - b.light) > Math.max(0.05, 0.3 * b.light) && !f.has('lightlevel')) { f.add('lightlevel'); this.event({ kind: 'sense', organ: 'light', change: `the light went from ${Math.round(b.light * 100)}% to ${Math.round(r.light * 100)}%` }); }
    if (r.music && !b.music && !f.has('ears')) { f.add('ears'); this.event({ kind: 'sense', organ: 'ears', change: 'I started hearing little bright notes, like a music box' }); }
  }

  // ---------- the conversation ----------
  event(e) { if (this.events.some((x) => x.kind === e.kind && x.organ === e.organ)) return; this.events.push(e); this.lastActive = this.now(); this.run(); }
  onWords(text) { this.talkAt = this.now(); this.broadcast({ type: 'heard-words', text, at: this.now() }); this.talk.push({ who: 'person', text }); this.event({ kind: 'words', text }); }
  async run() {
    if (this.busy) return;
    if (this.now() < (this.hushUntil || 0) && !this.events.some((e) => e.kind === 'music')) { setTimeout(() => this.run(), 1000); return; }   // listening to the box
    this.busy = true;
    try { while (this.events.length) { const e = this.events.shift(); try { await this.handle(e); } catch (x) { console.log('scene:', x.message); } } } finally { this.busy = false; }
  }
  capabilities() {
    const on = (o) => this.organs.some((x) => x.organ === o);
    return [on('heart') && 'heart (board 2): a distance sensor pointed at the music box key',
      on('light') && 'light (board 3): a light sensor and a distance sensor on its own shelf',
      on('ears') && 'ears (board 6): the room microphone; it can tell words from music, hear notes, and learn a tune',
      on('memory') && 'memory (board 7): remembers tunes heard before',
      on('eyes') && 'eyes (board 5): the camera; it looks at what was placed and says what it sees'].filter(Boolean).join('\n');
  }
  async host(situation) {
    const system = `You are board 1, the LIGHTS: the host of seven old Intel Galileo computers on a shelf, brought back to life. A person is talking to you. You cannot see; you only know what the other boards tell you from their sensors:\n${this.capabilities()}\nSpeak plainly and warmly, like a curious child-scientist. Talk to the person like a good friend: warm, casual and playful. Never call them "sir". When he says he will place, put or show something, your say MUST start with "Sure." and set watch=true. The other boards are asleep until you ask them: asking a board wakes it. Never pretend to know what no sensor told you. Do not repeat what was already said; ask only what would change your mind; ask nothing if nothing new would help. Output ONLY JSON: {"say": "what you say out loud, under 22 words, plain", "ask": [{"organ": "heart|light|ears|memory|eyes", "question": "short question"}], "watch": true|false, "guess": "your best guess of what the thing is, or null", "sure": 0..1, "play": true|false}. Set watch=true when the person is about to place or show something (then the boards watch for changes, and the eyes will look by themselves a few seconds later). Set play=true only when you are sure it is a music box that is playing and the ears know its tune: then all boards hum along with it.`;
    const prompt = `The conversation so far:\n${this.talk.slice(-14).map((t) => `${t.who}: ${t.text}`).join('\n') || '(nothing yet)'}\n\nNow: ${situation}\nThe ears' tune: ${this.tune ? `${this.tune.keyName}, about ${this.tune.bpm} beats a minute, notes ${this.tune.names.slice(0, 12).join(' ')}` : 'not learned yet'}.`;
    const raw = await this.think('lights', 'talk', { situation }, askAgent(system, prompt, { model: HOST_MODEL }));
    return parseJSON(raw) || { say: 'Hmm. Give me a moment, my wires are slow.', ask: [] };
  }
  ownReading(organ) {
    const r = this.readings(), base = this.watch && this.watch.base;
    const own = {
      heart: () => `distance to whatever is in front of you: ${r.heartMm != null ? Math.round(r.heartMm / 10) + ' cm' : 'no reading'}${base && base.heartMm != null ? ` (before the person moved: ${Math.round(base.heartMm / 10)} cm)` : ''}; the key is ${r.winding ? 'turning' : 'still'}`,
      light: () => `light level ${r.light != null ? Math.round(r.light * 100) + '%' : 'no reading'}${base && base.light != null ? ` (before: ${Math.round(base.light * 100)}%)` : ''}; something ${r.lightMm != null ? Math.round(r.lightMm / 10) + ' cm' : '?'} in front of you${base && base.lightMm != null ? ` (before: ${Math.round(base.lightMm / 10)} cm)` : ''}; candle: ${r.candle == null ? 'not taught yet' : r.candle ? 'yes' : 'no'}`,
      ears: () => `the room is ${r.loud == null ? 'unknown' : r.loud > 0.02 ? 'loud' : r.loud > 0.004 ? 'softly sounding' : 'quiet'}; ${this.lastHeard ? `last 5 s: ${this.lastHeard.notes >= 5 && this.lastHeard.tonal >= 8 ? `${this.lastHeard.notes} bright clear notes` : this.lastHeard.notes ? 'a few scattered sounds' : 'no notes'}${this.lastHeard.words ? `, words "${this.lastHeard.words}"` : ''}` : 'nothing heard yet'}; ${this.tune ? `you learned a tune: ${this.tune.keyName}, ${this.tune.bpm} beats a minute, notes ${this.tune.names.slice(0, 12).join(' ')}` : this.musicClips.length ? `you are hearing music-box notes (${this.musicClips.length} clips) and still learning the tune` : 'no music right now'}`,
      memory: () => { const m = this.tune && this.memory.map((t) => ({ t, s: sameTune(this.tune, t) })).sort((a, b) => b.s - a.s)[0];
        return this.memory.length ? `you remember ${this.memory.length} tune(s) heard before${m ? `; the closest to now matches ${Math.round(m.s * 100)}% (${m.t.keyName}, heard ${new Date(m.t.at).toLocaleString()})` : ''}` : 'you remember no tunes yet: this would be the first'; },

    }[organ];
    return own || null;
  }
  // the eyes: ask the phone for a photo, wait for it (up to 10 s), and let Kiro's eyes agent look at it
  async see(question) {
    if (this.lastLook && this.now() - this.lastLook.at < 30000) return this.lastLook.text;     // looked a moment ago: same answer, no second photo
    if (this.watch && this.now() - this.watch.since < 6000) await new Promise((r) => setTimeout(r, this.watch.since + 6000 - this.now()));   // let the hand move away
    const waking = !this.woken.has('eyes');
    if (waking) { this.woken.add('eyes'); this.lastActive = this.now(); this.onWake('eyes'); }
    const t0 = this.now(); this.broadcast({ type: 'look', at: t0 });
    let photo = null;
    for (let i = 0; i < 40 && !photo; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try { const f = readdirSync(EYES).filter((x) => x.endsWith('.jpg')).sort().pop(); if (f && statSync(EYES + f).mtimeMs > t0) photo = EYES + f; } catch {}
    }
    if (!photo) return 'I opened my eyes, but the camera did not send me a picture.';
    this.lastPhoto = photo;
    const raw = await this.think('eyes', 'look', { photo, question }, look(photo, question || 'What has the person placed in front of you?', { waking }));
    const text = raw ? raw.replace(/["“”*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220) : 'I looked, but my thoughts got tangled.';
    if (raw) this.lastLook = { at: this.now(), text };
    return text;
  }
  async sense(organ, question, change) {
    if (organ === 'eyes') return this.see(question);
    const own = this.ownReading(organ);
    if (!own) return null;
    const waking = !this.woken.has(organ);
    if (waking) { this.woken.add(organ); this.lastActive = this.now(); this.onWake(organ); }
    const system = `You are the ${organ.toUpperCase()} board, an old Intel Galileo computer, one of seven on a shelf.${waking ? ' You were asleep and board 1 just woke you: start with a short sleepy waking word.' : ''} You only know your OWN sensor reading. Answer board 1 in ONE short spoken sentence (under 18 words), plain words a child understands, in character. Give a distance or a percent only when it matters. No quotes, no technical words.`;
    const prompt = `Your reading right now: ${own()}.${change ? ` What just changed: ${change}.` : ''} Board 1 asks: ${question || 'what do you notice?'}`;
    const raw = await this.think(organ, 'sense', { reading: own(), question }, askAgent(system, prompt, { model: SENSE_MODEL, timeoutMs: 15000 }));
    return raw ? raw.replace(/["“”*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) : null;
  }
  async round(situation, depth = 0) {
    const h = await this.host(situation);
    this.speak('lights', h.say);
    if (h.watch && !this.watch) {
      this.watch = { since: this.now(), until: this.now() + 180000, base: this.readings(), fired: new Set() }; this.broadcast({ type: 'watch', on: true, base: this.watch.base });
      if (this.organs.some((o) => o.organ === 'eyes')) setTimeout(() => { if (this.watch && !this.watch.fired.has('eyes')) { this.watch.fired.add('eyes'); this.event({ kind: 'sense', organ: 'eyes', change: 'the person has put something in front of the camera' }); } }, 8000);
    }
    if (h.play && this.tune && !this.playing) return this.playAlong();
    const asks = (Array.isArray(h.ask) ? h.ask : []).filter((a) => a && this.organs.some((o) => o.organ === a.organ) && a.organ !== 'lights').slice(0, 3);
    if (!asks.length || depth >= 2) return;
    const answers = await Promise.all(asks.map(async (a) => ({ organ: a.organ, text: await this.sense(a.organ, a.question) })));
    for (const a of answers) if (a.text) this.speak(a.organ, a.text);
    await this.round(`The boards answered: ${answers.map((a) => `${a.organ}: ${a.text || '(no answer)'}`).join(' | ')}. Put it together for the person.`, depth + 1);
  }
  // the person spoke to one board by name: its own agent (on its own chip) looks at its senses and body, then answers out loud
  async direct(o, text) {
    const ip = BOARD_IPS[o.board], organ = o.organ;
    if (!this.woken.has(organ)) { this.woken.add(organ); this.onWake(organ); }
    this.lastActive = this.now();
    const feel = this.ownReading(organ);
    const task = `A person in the room just spoke to you out loud, by name: "${text}".`
      + (feel ? ` Your senses right now (from your sensor rig): ${feel()}.` : '')
      + ` You may look at yourself with your shell (your temperature, your body program, your files) if it helps you answer.`
      + ` Then answer the person as you would speak out loud: one or two short plain sentences, in character as this old ${organ} board, warm, no numbers or technical words unless he asked for them. Be friendly and casual, like talking to a good friend; never call them sir. ${MOOD_ASK}`;
    const t0 = this.now();
    this.broadcast({ type: 'think', organ, board: o.board, phase: 'agent', at: t0, context: { heard: text } });
    let answer = null, why = '';
    try {
      const r = await fetch(`http://${ip}:8301/task`, { method: 'POST', body: JSON.stringify({ task, steps: 8 }), signal: AbortSignal.timeout(5000) });
      if (!r.ok) why = (await r.json()).error || 'busy';
      else for (let i = 0; i < 100; i++) {
        await new Promise((ok) => setTimeout(ok, 1500));
        const s = await (await fetch(`http://${ip}:8301/task`, { signal: AbortSignal.timeout(4000) })).json();
        if (s.state === 'done') { answer = s.answer; break; }
        if (s.state === 'error' || s.state === 'stopped') { why = s.answer; break; }
      }
    } catch (x) { why = x.message; }
    this.broadcast({ type: 'thought', organ, board: o.board, phase: 'agent', ms: this.now() - t0, text: answer || why });
    if (answer) { const p = parseMood(answer); this.speak(organ, (p.mood ? `[${p.mood}] ` : '') + p.text.replace(/["“”*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300)); }
    else { console.log('scene: direct', organ, why); this.speak(organ, 'Oops, my thoughts got tangled. Ask me again?'); }
  }
  hush() {   // the box is playing: everyone stops talking so the ears can learn the tune
    if (this.tune || this.now() < (this.hushUntil || 0)) return false;
    this.speak('lights', 'Shh. Everyone, quiet. Let us listen.');
    this.hushUntil = this.speakingUntil + 22000; this.events = this.events.filter((e) => e.kind === 'music'); return true;
  }
  async handle(e) {
    if (this.now() < (this.hushUntil || 0) && e.kind !== 'music') return;
    if (e.kind === 'words') { const lr = parseLight(e.text); if (lr) { const said = await applyLight(lr); this.speak('lights', said); return; }
      const o = addressed(e.text, this.organs);
      if (!o) this.speak('lights', ['Hey!', 'Mm, one sec.', "I'm here!"][Math.floor(Math.random() * 3)]);   // at once, while Kiro thinks
      if (o && BOARD_IPS[o.board]) return this.direct(o, e.text); return this.round(`The person just said: "${e.text}"`); }
    if (e.kind === 'sense') {
      const t = await this.sense(e.organ, 'something changed, tell board 1', e.change);
      if (t) this.speak(e.organ, t);
      if (e.organ === 'ears' || (e.organ === 'heart' && this.readings().winding)) { if (this.hush()) return; }
      return this.round(`${e.organ} noticed a change (${e.change}) and said: "${t}". What do you make of it?`);
    }
    if (e.kind === 'music') {
      const tune = learnTune(this.notes);
      if (!tune) return;
      this.tune = tune; this.broadcast({ type: 'tune', tune });
      const before = this.memory.map((t) => ({ t, s: sameTune(tune, t) })).sort((a, b) => b.s - a.s)[0];
      this.memory.push({ ...tune, at: this.now() }); try { writeFileSync(TUNES, JSON.stringify(this.memory.slice(-20), null, 1)); } catch {}
      const t = await this.sense('ears', 'what are you hearing?');
      if (t) this.speak('ears', t);
      if (before && before.s >= 0.6) { const m = await this.sense('memory', 'have we heard this tune before?'); if (m) this.speak('memory', m); }
      return this.playAlong();                                   // the ears know the tune: trust them and play
    }
    if (e.kind === 'music-stopped') {
      this.playing = false; this.playParts = {}; this.onPlay(null, null);
      this.tune = null; this.notes = []; this.musicClips = [];   // the next play is learned again (and memory can recognise it)
      for (const o of this.organs) this.hum(o.organ, 'hum', 0);
      this.speak('ears', 'The music box has stopped. Wind it again and we will play with it.');
    }
  }
  async playAlong() {               // everyone hums along with the box (the phone plays the boards' hum while any board hums)
    this.playing = true; this.playParts = {};
    const players = this.organs.filter((o) => o.organ !== 'eyes');
    this.speak('lights', `It is a music box in ${this.tune.keyName}. Everyone, hum along with it!`);
    for (const o of players) { this.woken.add(o.organ); this.hum(o.organ, 'hum', 60); }
    this.humAt = this.now(); this.onWake(null);
  }

  tick() {
    this.poll(); this.flushWords(); this.checkSenses();
    if (this.playing && this.now() - (this.humAt || 0) > 30000) { this.humAt = this.now(); for (const o of this.organs) if (o.organ !== 'eyes') this.hum(o.organ, 'hum', 60); }
    if (!this.active && this.woken.size > 1) { this.woken = new Set(['lights']); this.watch = null; this.onWake(null); }   // quiet for 3 min: back to sleep
  }
}
