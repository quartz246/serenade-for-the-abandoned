// Serenade for the Abandoned — the hub. One shared music box for everyone who opens /serenade/.
// The spring engine (heart.js) says which boards MAY be awake; the hub wakes them one at a time along the chain
// (heart first), each board's agent writing a note to the next and its own part (serenade-ai.js).
// Talks to the Galileos directly (Resurrection Kit fleet). The senses come from web/mystery/live/senses.json (written
// every 200 ms by the sensor side: heart = is the box being wound, light = the candle) and the phone's mic clips (ears).
// The strip's lamps come from data/lamp-map.json (the /strip/ mapper), read live.
//   WS  /heart/ws         {type:'wind'} from browsers; state + events out
//   GET /heart/api/state  public
//   POST /heart/api/{wind,kill,revive,say}  local only (MCP tools), never through the tunnel
import { appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Heart, loadRules } from './heart.js';
import { writeNote, writePart, senseLine } from './serenade-ai.js';
import { Scene } from './scene.js';
import { design, parseMood, MOOD_WORDS, THINKING } from './moods.js';
import { register } from './tts.js';
import { Fleet } from '../kit/host/fleet.js';
import { STRIP_LOCK } from '../kit/host/runner.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOG = ROOT + 'data/serenade_log.jsonl';
const SENSES = process.env.HEART_SENSES || ROOT + 'web/mystery/live/senses.json';
const LAMPS = process.env.HEART_LAMPS || ROOT + 'data/lamp-map.json';
const EARS = ROOT + 'data/ears/phone/';
// what the boards sense right now: {heart:{winding,score,fresh}, light:{candle,level,flicker,fresh}, ears:{loudness,ageS}}
export function readSenses(now = Date.now(), file = SENSES, ears = EARS) {
  let s = {}; try { s = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  const stale = !(s.now > 0) || now - s.now > 3000;
  const heart = s.heart && !stale && s.heart.fresh !== false ? s.heart : null;
  const light = s.light && !stale && s.light.fresh !== false ? s.light : null;
  let ear = null;
  try {
    const f = readdirSync(ears).filter((x) => x.endsWith('.wav')).sort().at(-1);
    if (f) { const b = readFileSync(ears + f); let sum = 0, n = 0; for (let i = 44; i + 1 < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; sum += v * v; n++; }
      ear = { loudness: n ? +Math.sqrt(sum / n).toFixed(4) : 0, ageS: Math.round((now - statSync(ears + f).mtimeMs) / 1000) }; if (ear.ageS > 30) ear = null; }
  } catch {}
  return { heart, light, ears: ear };
}
// the lamp map: {lamps:{G1:{start,count}|[start,count], ...}} -> {1:{start,count}, ...} (board numbers)
export function readLamps(file = LAMPS) {
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')), out = {};
    for (const [k, v] of Object.entries(m.lamps || {})) {
      const b = +String(k).replace(/\D/g, ''), start = Array.isArray(v) ? +v[0] : +(v && v.start), count = Array.isArray(v) ? +v[1] - +v[0] + 1 : +(v && v.count);
      if (b >= 1 && b <= 7 && start >= 1 && count >= 1) out[b] = { start: Math.floor(start), count: Math.min(150, Math.floor(count)) };
    }
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}
const SIM = process.env.HEART_SIM === '1';          // never touch any boards (tests)
// The boards, through the Resurrection Kit: real ones via the relay, or KIT_SIM=1 for seven simulated boards on this machine.
const openFleet = () => SIM ? Promise.resolve(null) : process.env.KIT_SIM === '1' ? Fleet.sim({ basePort: +process.env.KIT_SIM_PORT || 8300 })
  : Promise.resolve(Fleet.real());

const REST_MS = 10 * 60 * 1000;                   // rest before the heart asks "Is anyone there?" on the next wind
export function attachHeart() {
  const rules = loadRules();
  const heart = new Heart({ rules, now: Date.now(), spring: 0 });
  heart.drain();
  const chain = [...rules.organs].sort((a, b) => a.dieAt - b.dieAt).map((o) => o.organ);   // heart, voice, pulse, ...
  const wss = new WebSocketServer({ noServer: true });
  const boards = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((b) => [b, { real: false, sim: false, seen: 0, sensor: null, strip: false }]));
  let fleet = null; openFleet().then((f) => { fleet = f; poll(); });
  const awake = {};                                // organ -> true once its turn in the chain came
  const parts = {};                                // organ -> {part:[24], by}
  const forced = {};                               // board -> {alive, until}
  const log = [];                                  // the boards' own journal, newest last
  let senses = { heart: null, light: null, ears: null };
  let plays = 0, waking = false, lastNote = '', lastPush = 0, lastSig = '', lastWindAt = 0;   // lastWindAt 0: a hub that just started has been resting
  let fullSaid = false;                             // "full" once per wind (R23): re-armed only when the spring ran down to "low" or zero

  const organ = (name) => heart.organs.find((o) => o.organ === name);
  const say = (text, kind, from, speak = true) => {
    if (!text) return;
    if (from && organ(from)) { const m = mind(from), p = parseMood(text); text = p.text; if (p.mood) { m.mood = p.mood; m.moodUntil = Date.now() + 30000; } m.speakingUntil = Date.now() + 1200 + text.split(/\s+/).length * 420; }
    const entry = { at: Date.now(), kind, from: from || null, text, voice: speak ? register(from && organ(from) ? 'organ:' + from : 'heart', text) : null };
    log.push(entry); if (log.length > 60) log.shift();
    try { appendFileSync(LOG, JSON.stringify({ ...entry, spring: +heart.spring.toFixed(3), play: plays }) + '\n'); } catch {}
    broadcast({ type: 'say', ...entry });
  };
  // each board's mind, for its lamp: is its agent thinking (polled from agentd :8301), is it speaking, what mood did it end in
  const minds = {};                                // organ -> {thinking, speakingUntil, mood, moodUntil, lastTask}
  const mind = (o) => (minds[o] = minds[o] || {});
  let agentIps = {}; try { agentIps = Object.fromEntries(Object.entries(JSON.parse(readFileSync(ROOT + 'boards/boards.json', 'utf8'))).map(([n, b]) => [+n, b.ip])); } catch {}
  const pollMinds = async () => {
    if (SIM) return;
    await Promise.all(Object.entries(agentIps).map(async ([n, ip]) => {
      const o = heart.organs.find((x) => x.board === +n); if (!o) return;
      let t = null; try { t = await (await fetch(`http://${ip}:8301/task`, { signal: AbortSignal.timeout(1200) })).json(); } catch { return; }
      const m = mind(o.organ);
      m.thinking = t.state === 'thinking' || t.state === 'running';
      if (t.id && t.id !== m.lastTask && t.state === 'done') {
        if (m.lastTask !== undefined) { const p = parseMood(t.answer); if (p.mood) { m.mood = p.mood; m.moodUntil = Date.now() + 30000; } }
        m.lastTask = t.id;
      } else if (m.lastTask === undefined) m.lastTask = t.id || null;
    }));
  };
  // the choir: boards humming together (video 3's voices), sung live by the phone page. Any board's tools can start it
  // (POST /heart/api/hum); the chords come from the learned tune when there is one, else video 3's waltz.
  const hum = {};                                  // organ -> {kind: 'hum'|'ah', until}
  const WALTZ = { bars: ['Am', 'Am', 'E', 'Am', 'Am', 'Dm', 'E', 'Am', 'C', 'C', 'G', 'C', 'F', 'Dm', 'E', 'Am'], beatsPerBar: 3 };
  const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let choirAnchor = Date.now();
  const choirPlan = () => {
    const now = Date.now(), t = (scene && scene.tune) || (play && play.tune) || null;
    for (const [o, h] of Object.entries(hum)) if (h.until < now) delete hum[o];
    let chords = WALTZ, beatMs = 467, anchorAt = choirAnchor, by = 'waltz';
    if (t) {
      beatMs = t.beatMs; anchorAt = t.anchorAt;
      if (t.choir) { chords = t.choir; by = t.choir.by || 'tune'; }
      else { const r = (d) => NOTE[(t.tonic + d) % 12];                            // no chords learned yet: I I IV I V V I I in its key
        chords = t.mode === 'minor' ? { bars: [r(0) + 'm', r(0) + 'm', r(5) + 'm', r(0) + 'm', r(7), r(7), r(0) + 'm', r(0) + 'm'], beatsPerBar: 3 }
          : { bars: [r(0), r(0), r(5), r(0), r(7), r(7), r(0), r(0)], beatsPerBar: 3 }; by = 'key'; }
    }
    return { hum: { ...hum }, chords, beatMs, anchorAt, by };
  };
  let play = null;                                 // the scene's play-along: {parts:{organ:[24]}, tune}
  const isAwake = (o) => { if (play && play.parts[o.organ]) return true; const f = forced[o.board]; if (f) return f.alive; return !!awake[o.organ] || !!(scene && scene.holds(o.organ)); };
  const quiet = () => !!scene && (scene.talking || Date.now() < (scene.hushUntil || 0));   // a conversation or the ears listening: boards write, but do not speak
  const partOf = (o) => play && play.parts[o.organ] ? play.parts[o.organ] : parts[o.organ] ? parts[o.organ].part : null;
  const view = () => {
    const s = heart.state();
    s.organs = heart.organs.map((o) => ({ board: o.board, organ: o.organ, color: o.color, timbre: o.timbre, alive: isAwake(o), eligible: o.alive,
      real: boards[o.board].real, sim: boards[o.board].sim, sensor: boards[o.board].sensor != null, part: partOf(o) }));
    if (play) s.spring = Math.max(s.spring, 0.85);   // the real box is playing: the boards play at full voice
    const sc = scene ? scene.state() : null;
    return { type: 'state', title: rules.title, ...s, plays, viewers: wss.clients.size, chain, log: log.slice(-14), senses, serverNow: Date.now(),
      tune: play ? play.tune : null, choir: choirPlan(), scene: sc && { active: sc.active, watching: sc.watching, playing: sc.playing, tune: sc.tune, talk: sc.talk, heard: sc.heard, look: sc.look } };
  };
  const broadcast = (m) => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };

  // ---- the wake chain: one board at a time, each writes its note to the next and its own part ----
  // While one board's note is shown, the next board's agent is already writing (prefetch), so the chain
  // moves at max(gap, model latency) per board instead of their sum.
  let prefetch = null;                             // {organ, prev, promise}
  const compose = (who, prev) => {
    const i = chain.indexOf(who), to = chain[i + 1] || null;
    const ctx = { spring: heart.spring, turns: heart.turns, rps: heart.waltz().rps, plays, viewers: wss.clients.size, prev, singing: Object.keys(parts).length, senses };
    const others = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.part]));
    // the control room shows each board thinking: what it senses when its agent starts, what it wrote when it ends
    const think = (phase, job) => { const t0 = Date.now(); mind(who).composing = (mind(who).composing || 0) + 1; job.finally(() => { mind(who).composing--; }).catch(() => {}); broadcast({ type: 'think', organ: who, board: organ(who).board, phase, at: t0, context: { sense: senseLine(who, ctx), prev: prev || null, spring: +heart.spring.toFixed(3) } });
      return job.then((r) => { broadcast({ type: 'thought', organ: who, board: organ(who).board, phase, ms: Date.now() - t0, ...(phase === 'note' ? { text: r } : { part: r.part, by: r.by }) }); return r; }); };
    return Promise.all([think('note', writeNote(who, to, ctx)), think('part', writePart(who, organ(who).timbre, { ...ctx, others, seed: plays * 7 + i }))]);
  };
  async function wakeNext() {
    if (waking || (scene && scene.talking)) return;                     // scene mode: board 1 wakes the others, not the spring   // a conversation with the person comes first
    const next = chain.find((n) => organ(n).alive && !awake[n]);
    if (!next) return;
    const i = chain.indexOf(next);
    if (chain.slice(0, i).some((n) => organ(n).alive && !awake[n])) return;      // an earlier board must go first
    waking = true;
    try {
      if (next === 'heart') { plays++; lastNote = ''; prefetch = null; for (const k of Object.keys(parts)) delete parts[k]; }
      awake[next] = true;
      broadcast(view());
      const job = prefetch && prefetch.organ === next && prefetch.prev === lastNote ? prefetch.promise : compose(next, lastNote);
      prefetch = null;
      const t0 = Date.now();
      const [note, part] = await job;
      if (!awake[next]) return;                                                  // fell asleep while it was writing
      parts[next] = part;
      lastNote = note;
      say(note, 'note', next, !quiet());
      broadcast(view());
      if (chain.every((n) => awake[n]) && !fullSaid) { fullSaid = true; say(rules.lines.full, 'full'); }   // the 7th board woke; a re-wake after a dip does not repeat it
      const after = chain[i + 1];
      if (after) prefetch = { organ: after, prev: note, promise: compose(after, note) };
      const gap = (rules.wakeGapSeconds || 3) * 1000 + Math.min(4000, note.length * 35);   // time to read/hear the note
      await new Promise((r) => setTimeout(r, Math.max(0, gap - (Date.now() - t0) * 0)));
    } finally { waking = false; }
  }

  // ---- the boards (Resurrection Kit fleet: boardd on each board) ----
  const poll = async () => {
    if (!fleet) return;
    await Promise.all([1, 2, 3, 4, 5, 6, 7].map(async (b) => {
      const st = await fleet.status(b);
      boards[b].real = !!st && !st.sim; boards[b].sim = !!st && !!st.sim;
      if (st) { boards[b].seen = Date.now(); boards[b].sensor = st.sensor && st.sensor.mm != null ? st.sensor.mm : null; boards[b].strip = !!st.strip; }
    }));
  };
  const pushLights = async () => {
    if (!fleet || !boards[1].strip) return;
    try { if (Date.now() - +readFileSync(STRIP_LOCK, 'utf8') < 6000) return; } catch {}   // a kit recipe holds the strip right now
    const v = view(), lightsAwake = v.organs.find((o) => o.organ === 'lights').alive;
    // while the LIGHTS board sleeps the strip stays dark, except the heart's segment, which keeps a faint beat
    const now = Date.now();
    const organs = v.organs.map((o) => { const d = design(o.color, minds[o.organ], now) || (minds[o.organ] && minds[o.organ].composing > 0 ? { color: o.color, ...THINKING } : null);
      return d ? { organ: o.organ, color: d.color, alive: true, level: d.level, part: d.pattern, flicker: !!d.flicker, mind: true }
        : { organ: o.organ, color: o.color, alive: o.alive, level: lightsAwake ? 1 : 0.25, part: o.part }; });
    const step = 0.25 / (0.35 + 0.65 * heart.spring);
    const lamps = readLamps();
    const sig = JSON.stringify(organs.map((o) => [o.alive, o.part && o.part.join(''), o.color, o.level, o.flicker])) + Math.round(heart.spring * 20) + JSON.stringify(lamps);
    if (sig === lastSig && Date.now() - lastPush < 2000) return;
    lastSig = sig; lastPush = Date.now();
    // each board's lamp (its LEDs from the lamp map; without a map, one 21-LED segment per board in order) breathes with the
    // spring and pulses on its own part
    const segs = lamps ? v.organs.map((o, i) => [o, organs[i]]).filter(([o]) => lamps[o.board]).map(([o, x]) => ({ on: x.alive, color: x.color, level: x.level, pattern: x.part, flicker: x.flicker, ...lamps[o.board] }))
      : organs.map((o) => ({ on: o.alive, color: o.color, level: o.level, pattern: o.part, flicker: o.flicker }));
    const ok = await fleet.lights(1, { segments: segs, size: 21, step, breathe: heart.spring, hold: 10 });
    if (!ok) await fleet.post(1, 'organs', { organs, spring: heart.spring, step, mode: 'live' });   // board still on the older organ.js
  };
  // the box being wound (heart sense) turns the spring: one half-turn every 400 ms while the winding lasts
  const sense = () => { if (!SIM) senses = readSenses(); };
  const windFromSenses = () => { if (senses.heart && senses.heart.winding) heart.wind(1); };

  // ---- the scene: the person talks to board 1, the boards work it out with their senses, then play along ----
  const scene = SIM ? null : new Scene({ say, broadcast: (m) => broadcast(m), senses: () => senses, organs: heart.organs,
    onPlay: (p, tune) => { play = p ? { parts: p, tune } : null; broadcast(view()); }, onWake: () => broadcast(view()),
    hum: (o, kind, secs) => { if (secs > 0) hum[o] = { kind, until: Date.now() + secs * 1000 }; else delete hum[o]; broadcast({ type: 'hum', organ: o, kind, until: hum[o] ? hum[o].until : 0 }); } });
  if (scene) setInterval(() => scene.tick(), 1000);

  // ---- the clock ----
  setInterval(() => {
    const now = Date.now();
    const pending = waking || chain.some((n) => organ(n).alive && !awake[n]);
    if (pending && !(scene && scene.talking) && heart.spring > 0) heart.t = now; else heart.tick(now);
    for (const [b, f] of Object.entries(forced)) if (now > f.until) delete forced[b];
    for (const e of heart.drain()) {
      if (e.type === 'wind') {                        // the first wind after 10 minutes of rest: the heart asks if anyone is there
        if (now - lastWindAt > REST_MS) say(rules.lines.anyone || 'Is anyone there?', 'anyone', 'heart', !quiet());
        lastWindAt = now;
      }
      else if (e.type === 'sleep') { if (awake[e.organ]) { delete awake[e.organ]; say(e.line, 'sleep', e.organ, !quiet()); } }
      else if (e.type === 'low' || e.type === 'zero') { fullSaid = false; say(e.line, e.type, e.type === 'zero' ? 'heart' : null, !quiet()); }
    }
    wakeNext();
    pushLights();
  }, 100);
  setInterval(() => broadcast(view()), 250);
  setInterval(poll, 5000);
  setInterval(sense, 200);
  setInterval(windFromSenses, 400);
  setInterval(pollMinds, 1500);

  // ---- browsers ----
  wss.on('connection', (ws) => {
    let bucket = 4, last = Date.now();
    ws.send(JSON.stringify(view()));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.type !== 'wind') return;
      const now = Date.now(); bucket = Math.min(4, bucket + (now - last) / 250); last = now;   // max ~4 half-turns/s per viewer
      if (bucket < 1) return; bucket -= 1;
      heart.wind(1);
    });
  });

  // ---- local API for the MCP server (Kiro's hands on the machine) ----
  const local = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['cf-connecting-ip'] && !req.headers['cf-ray'] && !req.headers['x-forwarded-for'];
  async function http(req, res, url) {
    if (!url.pathname.startsWith('/heart/api/')) return false;
    const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
    const op = url.pathname.slice('/heart/api/'.length);
    if (op === 'state') return out(200, { ...view(), boards, senses, lamps: readLamps(), minds });
    if (req.method !== 'POST' || !local(req)) return out(403, { error: 'local only' });
    const b = +url.searchParams.get('board');
    if (op === 'wind') { heart.wind(Math.min(20, Math.max(1, +url.searchParams.get('n') || 1))); return out(200, { spring: heart.spring }); }
    if ((op === 'kill' || op === 'revive') && b >= 1 && b <= 7) {
      const o = heart.organs.find((x) => x.board === b);
      forced[b] = { alive: op === 'revive', until: Date.now() + 30000 };
      say(op === 'kill' ? o.sleep : o.wake, op, o.organ);
      return out(200, { board: b, organ: o.organ, alive: op === 'revive', seconds: 30 });
    }
    if (op === 'hear' && scene) { let body = ''; for await (const c of req) { body += c; if (body.length > 2000) break; } let text = ''; try { text = String(JSON.parse(body || '{}').text || '').slice(0, 300); } catch {} if (text) scene.onWords(text); return out(200, { heard: text }); }
    if (op === 'scene' && scene) return out(200, scene.state());
    // a board's own tools (kaggle-2e's organsd) speak, write notes and set moods through these two, local only
    const json = async () => { let body = ''; for await (const c of req) { body += c; if (body.length > 4000) break; } try { return JSON.parse(body || '{}'); } catch { return {}; } };
    if (op === 'say') {
      const d = await json(), text = String(d.text || '').slice(0, 300), who = d.organ && organ(d.organ) ? d.organ : null;
      if (!text) return out(400, { error: 'text' });
      if (!who) { say(text, 'agent', 'kiro'); return out(200, { said: text }); }
      if (d.kind === 'note') {
        const to = d.to && organ(String(d.to)) ? String(d.to) : null;
        say(text, 'note', who, false); broadcast({ type: 'note', from: who, to, text, at: Date.now() });
        return out(200, { note: text, from: who, to });
      }
      if (scene) scene.speak(who, text); else say(text, 'say', who);
      return out(200, { said: text, organ: who });
    }
    if (op === 'hum') {
      const d = await json(), who = d.organ && organ(d.organ) ? d.organ : null;
      if (!who) return out(400, { error: 'organ' });
      const secs = Math.min(60, Math.max(0, +d.seconds || 20)), kind = d.kind === 'ah' ? 'ah' : 'hum';
      if (!Object.keys(hum).length && !((scene && scene.tune) || (play && play.tune))) choirAnchor = Date.now();   // a fresh waltz starts on its first bar
      if (secs === 0) delete hum[who]; else hum[who] = { kind, until: Date.now() + secs * 1000 };
      broadcast({ type: 'hum', organ: who, kind, until: hum[who] ? hum[who].until : 0 }); broadcast(view());
      return out(200, { organ: who, kind, until: hum[who] ? hum[who].until : 0, chords: choirPlan().by });
    }
    if (op === 'mood') {
      const d = await json(), who = d.organ && organ(d.organ) ? d.organ : null;
      if (!who || !MOOD_WORDS.includes(d.mood)) return out(400, { error: `organ and mood (${MOOD_WORDS.join('|')})` });
      const m = mind(who); m.mood = d.mood; m.moodUntil = Date.now() + Math.min(60, Math.max(1, +d.seconds || 20)) * 1000;
      return out(200, { organ: who, mood: d.mood, until: m.moodUntil });
    }
    return out(404, { error: 'unknown' });
  }

  return { say, http, handleUpgrade: (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)), heart };
}
