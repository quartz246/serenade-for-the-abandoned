// DAEMON mystery server: one game per player (max MAX_GAMES at once). env: PORT (8190), MYSTERY_AI=test for no LLM.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Mystery, MINDS, SEES, HOURS, RULES, UNLOCK } from './mystery.js';
import { killerPlan, killerLie, speak, lastWordsLine, itFinal, PERSONAS } from './mystery-ai.js';
import { register, audioFor, ttsOn } from './tts.js';
import { attachHeart } from './heart-server.js';
import { attachKit } from './kit-server.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web/mystery/');
const LOG = join(ROOT, 'data/mystery_games.jsonl');
const EVLOG = join(ROOT, 'data/mystery_events.jsonl');   // every event of every game, with the hidden truth, for debugging
mkdirSync(join(ROOT, 'data'), { recursive: true });
const PORT = +process.env.PORT || 8190;
const MAX_GAMES = +process.env.MAX_GAMES || 4;

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (await serenade.http(req, res, url)) return;
  if (await kit.http(req, res, url)) return;
  if (url.pathname === '/status') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(status())); }
  const tm = /^\/tts\/([0-9a-f]{24})$/.exec(url.pathname);
  if (tm) {
    try { const buf = await audioFor(tm[1]); if (!buf) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': buf.slice(0, 4).toString() === 'RIFF' ? 'audio/wav' : 'audio/mpeg', 'cache-control': 'public, max-age=86400' }); return res.end(buf); }
    catch { res.writeHead(500); return res.end(); }
  }
  const p = normalize(join(WEB, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(p), ct = types[extname(p)] || 'application/octet-stream';
    const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (rg && (ct.startsWith('video/') || ct.startsWith('audio/'))) {   // phones (Safari) only play video/long audio served in ranges; without them long mp3s stop early
      const a = rg[1] ? +rg[1] : Math.max(0, body.length - +rg[2]), b = rg[1] && rg[2] ? Math.min(+rg[2], body.length - 1) : body.length - 1;
      if (a > b || a >= body.length) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }); return res.end(); }
      res.writeHead(206, { 'content-type': ct, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${body.length}`, 'content-length': b - a + 1, 'cache-control': 'no-store, max-age=0' });
      return res.end(body.subarray(a, b + 1));
    }
    res.writeHead(200, { 'content-type': ct.startsWith('video/') || ct.startsWith('audio/') ? ct : ct + '; charset=utf-8', 'accept-ranges': 'bytes', 'content-length': body.length, 'cache-control': 'no-store, max-age=0' }); res.end(body);
  }
  catch { if (!extname(url.pathname) && !url.pathname.endsWith('/')) { res.writeHead(301, { location: url.pathname + '/' }); return res.end(); } res.writeHead(404); res.end('not found'); }
});

// ---- sessions: a game outlives its connection (reconnects, reloads, even a server restart) ----
const SAVE = join(ROOT, 'data/live_games');
mkdirSync(SAVE, { recursive: true });
const SESS = new Map();          // gid -> { gid, g, lastMorning, answers, send, connected, seen, chain }
const GRACE_MS = 30 * 60 * 1000;
const active = () => [...SESS.values()].filter((x) => x.g.phase !== 'over' && (x.connected || Date.now() - x.seen < GRACE_MS));
function persist(x) {
  try {
    if (x.g.phase === 'over') { rmSync(join(SAVE, x.gid + '.json'), { force: true }); return; }
    const { rng, ...data } = x.g;
    writeFileSync(join(SAVE, x.gid + '.json'), JSON.stringify({ g: { ...data, alive: [...x.g.alive] }, lastMorning: x.lastMorning, answers: x.answers, seen: x.seen }));
  } catch {}
}
function load(gid) {
  if (SESS.has(gid)) return SESS.get(gid);
  if (!/^[a-z0-9]{6,12}$/.test(gid)) return null;
  try {
    const d = JSON.parse(readFileSync(join(SAVE, gid + '.json'), 'utf8'));
    const g = Object.assign(new Mystery({ killer: d.g.killer }), d.g, { alive: new Set(d.g.alive) });
    if (g.phase === 'over') return null;
    const x = { gid, g, lastMorning: d.lastMorning, answers: d.answers || [], connected: false, seen: Date.now(), chain: Promise.resolve(), send: () => {} };
    SESS.set(gid, x); return x;
  } catch { return null; }
}
setInterval(() => { for (const [k, x] of SESS) if (!x.connected && Date.now() - x.seen > GRACE_MS) SESS.delete(k); }, 60000);
export const status = () => ({ active: active().length, connected: [...SESS.values()].filter((x) => x.connected && x.g.phase !== 'over').length });

const wss = new WebSocketServer({ noServer: true });
// two websocket endpoints on one port: the mystery game (/ws) and the Serenade music box (/heart/ws)
const serenade = attachHeart();
const kit = attachKit({ say: (text) => serenade.say && serenade.say(text, 'kit', 'kit') });
server.on('upgrade', (req, socket, head) => {
  const p = req.url.split('?')[0];
  if (p === '/ws') return wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  if (p === '/heart/ws') return serenade.handleUpgrade(req, socket, head);
  socket.destroy();
});
wss.on('connection', (ws) => {
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let x = null;                                   // this connection's session
  const ev = (kind, data) => { try { appendFileSync(EVLOG, JSON.stringify({ at: new Date().toISOString(), gid: x && x.gid, kind, ...data }) + '\n'); } catch {} };
  const attach = (sess) => { if (x && x !== sess) x.connected = false; x = sess; x.connected = true; x.seen = Date.now(); x.send = send; x.ev = ev; };
  send({ type: 'hello', minds: MINDS, sees: SEES, hours: HOURS, rules: RULES, unlock: UNLOCK, personas: PERSONAS, voices: ttsOn() });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (x) x.seen = Date.now();
    if (m.type === 'ping') return send({ type: 'pong' });
    if (m.type === 'clientlog') return ev('client', { text: String(m.text || '').slice(0, 400) });
    if (m.type === 'resume') {
      const sess = load(String(m.gid || ''));
      if (!sess) return send({ type: 'resume-failed' });
      attach(sess); ev('resume', {});
      return send({ type: 'resumed', gid: sess.gid, morning: sess.lastMorning, answers: sess.answers, ...sess.g.publicState() });
    }
    const sess = m.type === 'start' ? null : x;
    const chainOf = sess || { chain: Promise.resolve() };
    const run = () => handle(m).catch((e) => { ev('server-error', { text: String(e && e.stack || e).slice(0, 400) }); (x ? x.send : send)({ type: 'error', text: 'Something broke in the wire. Try again.' }); }).finally(() => { if (x) persist(x); });
    if (sess) sess.chain = sess.chain.then(run); else chainOf.chain.then(run);
  });
  ws.on('close', () => { if (x && x.send === send) { x.connected = false; x.seen = Date.now(); } });

  async function handle(m) {
    if (m.type === 'start') {
      if (active().filter((s) => s !== x).length >= MAX_GAMES) return send({ type: 'error', code: 'full', text: 'All the investigators\' desks are taken. Try again in a minute.' });
      if (x) { x.connected = false; }
      const gid = Math.random().toString(36).slice(2, 10);
      const sess = { gid, g: new Mystery(), lastMorning: null, answers: [], chain: Promise.resolve() };
      SESS.set(gid, sess); attach(sess);
      ev('start', { killer: sess.g.killer });
      send({ type: 'started', gid });
      return night(sess);
    }
    const s = x; if (!s) return;
    const g = s.g; if (g.phase === 'over') return;
    const out = (msg) => s.send(msg);
    const state = () => out({ type: 'state', ...g.publicState() });
    if (m.type === 'ask') {
      const witness = +m.witness, n = +m.night || g.night;
      const hour = +m.hour || g.nights[n - 1]?.plan.hour;
      const lie = witness === g.killer ? await killerLie(g, hour, n) : undefined;
      const note = g.ask(witness, hour, lie, n);
      if (note.error) return out({ type: 'error', text: note.error });
      const line = await speak(g, witness, note);
      s.ev('ask', { witness, night: n, hour, isKiller: witness === g.killer, truth: g.trueSight(witness, hour, n), told: note.saw, me: note.me, blinded: note.blinded, line });
      const ans = { type: 'answer', ...note, line, voice: register(witness, line) };
      s.answers.push(ans); out(ans); state();
    } else if (m.type === 'watch') {
      const r = g.setWatch(+m.mind);
      s.ev('watch', { mind: +m.mind, ...r });
      if (r.error) return out({ type: 'error', text: r.error });
      state();
    } else if (m.type === 'accuse') {
      const r = g.accuse(+m.mind);
      s.ev('accuse', { mind: +m.mind, killer: g.killer, ...r });
      if (r.error) return out({ type: 'error', text: r.error });
      out({ type: 'accused', mind: +m.mind, ...r }); state();
      if (g.phase === 'over') await end(s);
    } else if (m.type === 'sleep') {
      if (g.phase !== 'morning') return state();
      g.endMorning();
      await night(s);
    }
  }
  async function night(s) {
    const g = s.g;
    s.send({ type: 'night', night: g.night + 1 });
    const plan = await killerPlan(g);
    const news = g.runNight(plan);
    const t = g.tonight();
    s.ev('night', { night: news.night, killer: g.killer, plan: t.plan, naps: t.naps, bulbs: t.bulbs, door: t.door, lastWords: news.lastWords, alive: news.alive });
    const words = news.lastWords ? await lastWordsLine(news.victim, news.lastWords) : null;
    const say = `Night ${news.night}. ${MINDS[news.victim].name} was erased at ${news.hour} in the morning.`;
    const taunt = t.plan.taunt || null;
    s.lastMorning = { type: 'morning', ...news, lastWordsLine: words, narratorVoice: register('narrator', say), lastWordsVoice: register(news.victim, words, { dying: true }), taunt, itVoice: register('it', taunt) };
    s.send(s.lastMorning);
    s.send({ type: 'state', ...g.publicState() });
    if (g.phase === 'over') await end(s);
  }
  async function end(s) {
    const g = s.g, rev = g.reveal();
    const itWords = await itFinal(g, g.result);
    s.send({ type: 'end', result: g.result, ...rev, itWords, itVoice: register('it', itWords) });
    appendFileSync(LOG, JSON.stringify({ at: Date.now(), result: g.result, nights: g.night, killer: rev.killer, questions: g.notes.length, lies: rev.lies, plans: rev.nights.map((n) => n.plan), itWords }) + '\n');
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`DAEMON mystery on 127.0.0.1:${PORT} ai=${process.env.MYSTERY_AI || 'claude'}`));
