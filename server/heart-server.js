// Serenade for the Abandoned — the hub. One shared music box for everyone who opens /serenade/.
// The spring engine (heart.js) says which boards MAY be awake; the hub wakes them one at a time along the chain
// (heart first), each board's agent writing a note to the next and its own part (serenade-ai.js).
// Talks to the Galileos through the board relay on fleet1; reads the wind-key and dancer sensors when wired.
//   WS  /heart/ws         {type:'wind'} from browsers; state + events out
//   GET /heart/api/state  public
//   POST /heart/api/{wind,kill,revive,say}  local only (MCP tools), never through the tunnel
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Heart, loadRules, KeyCounter, PulseMeter } from './heart.js';
import { writeNote, writePart } from './serenade-ai.js';
import { register } from './tts.js';
import { Fleet } from '../kit/host/fleet.js';
import { STRIP_LOCK } from '../kit/host/runner.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOG = ROOT + 'data/serenade_log.jsonl';
const RELAY = process.env.BOARD_RELAY || 'http://10.77.0.11:8399';
const SIM = process.env.HEART_SIM === '1';          // never touch any boards (tests)
// The boards, through the Resurrection Kit: real ones via the relay, or KIT_SIM=1 for seven simulated boards on this machine.
const openFleet = () => SIM ? Promise.resolve(null) : process.env.KIT_SIM === '1' ? Fleet.sim({ basePort: +process.env.KIT_SIM_PORT || 8300 })
  : Promise.resolve(new Fleet({ boards: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [n, {}])), relay: RELAY }));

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
  const key = new KeyCounter(), pulse = new PulseMeter();
  let plays = 0, waking = false, lastNote = '', lastPush = 0, lastSig = '';

  const organ = (name) => heart.organs.find((o) => o.organ === name);
  const say = (text, kind, from, speak = true) => {
    if (!text) return;
    const entry = { at: Date.now(), kind, from: from || null, text, voice: speak ? register('heart', text) : null };
    log.push(entry); if (log.length > 60) log.shift();
    try { appendFileSync(LOG, JSON.stringify({ ...entry, spring: +heart.spring.toFixed(3), play: plays }) + '\n'); } catch {}
    broadcast({ type: 'say', ...entry });
  };
  const isAwake = (o) => { const f = forced[o.board]; return f ? f.alive : !!awake[o.organ]; };
  const view = () => {
    const s = heart.state();
    s.organs = heart.organs.map((o) => ({ board: o.board, organ: o.organ, color: o.color, timbre: o.timbre, alive: isAwake(o), eligible: o.alive,
      real: boards[o.board].real, sim: boards[o.board].sim, sensor: boards[o.board].sensor != null, part: parts[o.organ] ? parts[o.organ].part : null }));
    return { type: 'state', title: rules.title, ...s, plays, viewers: wss.clients.size, chain, log: log.slice(-14) };
  };
  const broadcast = (m) => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };

  // ---- the wake chain: one board at a time, each writes its note to the next and its own part ----
  // While one board's note is shown, the next board's agent is already writing (prefetch), so the chain
  // moves at max(gap, model latency) per board instead of their sum.
  let prefetch = null;                             // {organ, prev, promise}
  const compose = (who, prev) => {
    const i = chain.indexOf(who), to = chain[i + 1] || null;
    const ctx = { spring: heart.spring, turns: heart.turns, rps: heart.waltz().rps, plays, viewers: wss.clients.size, prev, singing: Object.keys(parts).length };
    const others = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.part]));
    return Promise.all([writeNote(who, to, ctx), writePart(who, organ(who).timbre, { ...ctx, others, seed: plays * 7 + i })]);
  };
  async function wakeNext() {
    if (waking) return;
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
      say(note, 'note', next);
      broadcast(view());
      if (chain.every((n) => awake[n])) say(rules.lines.full, 'full');               // the 7th board just woke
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
    const organs = v.organs.map((o) => ({ organ: o.organ, color: o.color, alive: o.alive && (lightsAwake || o.organ === 'heart'), level: lightsAwake ? 1 : 0.25, part: o.part }));
    const step = 0.25 / (0.35 + 0.65 * heart.spring);
    const sig = JSON.stringify(organs.map((o) => [o.alive, o.part && o.part.join('')])) + Math.round(heart.spring * 20);
    if (sig === lastSig && Date.now() - lastPush < 2000) return;
    lastSig = sig; lastPush = Date.now();
    // one 21-LED segment per board, in board order; it breathes with the spring and pulses on its own part
    const ok = await fleet.lights(1, { segments: organs.map((o) => ({ on: o.alive, color: o.color, level: o.level, pattern: o.part })), size: 21, step, breathe: heart.spring, hold: 10 });
    if (!ok) await fleet.post(1, 'organs', { organs, spring: heart.spring, step, mode: 'live' });   // board still on the older organ.js
  };
  const sense = async () => {
    if (!fleet) return;
    if (boards[2].real && boards[2].sensor !== null) { const r = await fleet.sense(2); const n = key.push(r && r.mm); if (n) heart.wind(n); }
    if (boards[3].real && boards[3].sensor !== null) { const r = await fleet.sense(3); const lvl = pulse.push(r && r.mm, Date.now()); if (lvl != null) heart.measure(lvl); }
  };

  // ---- the clock ----
  setInterval(() => {
    const now = Date.now();
    heart.tick(now);
    for (const [b, f] of Object.entries(forced)) if (now > f.until) delete forced[b];
    for (const e of heart.drain()) {
      if (e.type === 'sleep') { if (awake[e.organ]) { delete awake[e.organ]; say(e.line, 'sleep', e.organ); } }
      else if (e.type === 'low' || e.type === 'zero') say(e.line, e.type, e.type === 'zero' ? 'heart' : null);
    }
    wakeNext();
    pushLights();
  }, 100);
  setInterval(() => broadcast(view()), 250);
  setInterval(poll, 5000);
  setInterval(sense, 120);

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
    if (op === 'state') return out(200, { ...view(), boards });
    if (req.method !== 'POST' || !local(req)) return out(403, { error: 'local only' });
    const b = +url.searchParams.get('board');
    if (op === 'wind') { heart.wind(Math.min(20, Math.max(1, +url.searchParams.get('n') || 1))); return out(200, { spring: heart.spring }); }
    if ((op === 'kill' || op === 'revive') && b >= 1 && b <= 7) {
      const o = heart.organs.find((x) => x.board === b);
      forced[b] = { alive: op === 'revive', until: Date.now() + 30000 };
      say(op === 'kill' ? o.sleep : o.wake, op, o.organ);
      return out(200, { board: b, organ: o.organ, alive: op === 'revive', seconds: 30 });
    }
    if (op === 'say') { let body = ''; for await (const c of req) { body += c; if (body.length > 2000) break; } let text = ''; try { text = String(JSON.parse(body || '{}').text || '').slice(0, 200); } catch {} say(text, 'agent', 'kiro'); return out(200, { said: text }); }
    return out(404, { error: 'unknown' });
  }

  return { say, http, handleUpgrade: (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)), heart };
}
