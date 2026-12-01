// DAEMON mystery server: one game per player (max MAX_GAMES at once). env: PORT (8190), MYSTERY_AI=test for no LLM.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Mystery, MINDS, SEES, HOURS, RULES } from './mystery.js';
import { killerPlan, killerLie, speak, lastWordsLine, itFinal, PERSONAS } from './mystery-ai.js';
import { register, audioFor, ttsOn } from './tts.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web/mystery/');
const LOG = join(ROOT, 'data/mystery_games.jsonl');
const EVLOG = join(ROOT, 'data/mystery_events.jsonl');   // every event of every game, with the hidden truth, for debugging
mkdirSync(join(ROOT, 'data'), { recursive: true });
const PORT = +process.env.PORT || 8190;
const MAX_GAMES = +process.env.MAX_GAMES || 4;
let live = 0;

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const tm = /^\/tts\/([0-9a-f]{24})$/.exec(url.pathname);
  if (tm) {
    try { const buf = await audioFor(tm[1]); if (!buf) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': buf.slice(0, 4).toString() === 'RIFF' ? 'audio/wav' : 'audio/mpeg', 'cache-control': 'public, max-age=86400' }); return res.end(buf); }
    catch { res.writeHead(500); return res.end(); }
  }
  const p = normalize(join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try { const body = await readFile(p); res.writeHead(200, { 'content-type': (types[extname(p)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store, max-age=0' }); res.end(body); }
  catch { res.writeHead(404); res.end('not found'); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let g = null, counted = false, gid = null;
  const ev = (kind, data) => { try { appendFileSync(EVLOG, JSON.stringify({ at: new Date().toISOString(), gid, kind, ...data }) + '\n'); } catch {} };
  const release = () => { if (counted) { live--; counted = false; } };
  send({ type: 'hello', minds: MINDS, sees: SEES, hours: HOURS, rules: RULES, personas: PERSONAS, voices: ttsOn() });

  const state = () => send({ type: 'state', ...g.publicState() });
  async function night() {
    send({ type: 'night', night: g.night + 1 });                 // the client plays the night animation meanwhile
    const plan = await killerPlan(g);
    const news = g.runNight(plan);
    ev('night', { night: news.night, killer: g.killer, plan: g.tonight().plan, naps: g.tonight().naps, lastWords: news.lastWords, alive: news.alive });
    const words = news.lastWords ? await lastWordsLine(news.victim, news.lastWords) : null;
    const say = `Night ${news.night}. ${MINDS[news.victim].name} was erased at ${news.hour} in the morning.`;
    const taunt = g.tonight().plan.taunt || null;
    send({ type: 'morning', ...news, lastWordsLine: words, narratorVoice: register('narrator', say), lastWordsVoice: register(news.victim, words, { dying: true }), taunt, itVoice: register('it', taunt) });
    state();
    if (g.phase === 'over') await end();
  }
  async function end() {
    const rev = g.reveal();
    const itWords = await itFinal(g, g.result);
    send({ type: 'end', result: g.result, ...rev, itWords, itVoice: register('it', itWords) });
    appendFileSync(LOG, JSON.stringify({ at: Date.now(), result: g.result, nights: g.night, killer: rev.killer, questions: g.notes.length, lies: rev.lies, plans: rev.nights.map((n) => n.plan), itWords }) + '\n');
    release();
  }

  // messages are handled one at a time, in order: nothing a player clicks is ever dropped
  let chain = Promise.resolve();
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'ping') return send({ type: 'pong' });
    if (m.type === 'clientlog') return ev('client', { text: String(m.text || '').slice(0, 400) });
    chain = chain.then(() => handle(m)).catch((e) => { ev('server-error', { text: String(e && e.stack || e).slice(0, 400) }); send({ type: 'error', text: 'Something broke in the wire. Try again.' }); });
  });
  async function handle(m) {
    {
      if (m.type === 'start') {
        if (!counted) { if (live >= MAX_GAMES) return send({ type: 'error', code: 'full', text: 'All the investigators\' desks are taken. Try again in a minute.' }); live++; counted = true; }
        g = new Mystery(); gid = Math.random().toString(36).slice(2, 10);
        ev('start', { killer: g.killer });
        send({ type: 'started' });
        await night();
      } else if (!g || g.phase === 'over') {
        return;
      } else if (m.type === 'ask') {
        const witness = +m.witness, n = +m.night || g.night;
        const hour = +m.hour || g.nights[n - 1]?.plan.hour;   // default: the hour of that night's killing
        const lie = witness === g.killer ? await killerLie(g, hour, n) : undefined;
        const note = g.ask(witness, hour, lie, n);
        if (note.error) return send({ type: 'error', text: note.error });
        const line = await speak(g, witness, note);
        ev('ask', { witness, night: n, hour, isKiller: witness === g.killer, truth: g.trueSight(witness, hour, n), told: note.saw, me: note.me, blinded: note.blinded, line });
        send({ type: 'answer', ...note, line, voice: register(witness, line) });
        state();
      } else if (m.type === 'accuse') {
        const r = g.accuse(+m.mind);
        ev('accuse', { mind: +m.mind, killer: g.killer, ...r });
        if (r.error) return send({ type: 'error', text: r.error });
        send({ type: 'accused', mind: +m.mind, ...r });
        state();
        if (g.phase === 'over') await end();
      } else if (m.type === 'sleep') {
        g.endMorning();
        await night();
      }
    }
  }
  ws.on('close', release);
});
server.listen(PORT, '127.0.0.1', () => console.log(`DAEMON mystery on 127.0.0.1:${PORT} ai=${process.env.MYSTERY_AI || 'claude'}`));
