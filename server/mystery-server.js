// DAEMON mystery server: one game per player (max MAX_GAMES at once). env: PORT (8190), MYSTERY_AI=test for no LLM.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Mystery, MINDS, SEES, HOURS, RULES } from './mystery.js';
import { killerPlan, killerLie, speak, lastWordsLine, PERSONAS } from './mystery-ai.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web/mystery/');
const LOG = join(ROOT, 'data/mystery_games.jsonl');
mkdirSync(join(ROOT, 'data'), { recursive: true });
const PORT = +process.env.PORT || 8190;
const MAX_GAMES = +process.env.MAX_GAMES || 4;
let live = 0;

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = normalize(join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try { const body = await readFile(p); res.writeHead(200, { 'content-type': (types[extname(p)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store, max-age=0' }); res.end(body); }
  catch { res.writeHead(404); res.end('not found'); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let g = null, counted = false, busy = false;
  const release = () => { if (counted) { live--; counted = false; } };
  send({ type: 'hello', minds: MINDS, sees: SEES, hours: HOURS, rules: RULES, personas: PERSONAS });

  const state = () => send({ type: 'state', ...g.publicState() });
  async function night() {
    send({ type: 'night', night: g.night + 1 });                 // the client plays the night animation meanwhile
    const plan = await killerPlan(g);
    const news = g.runNight(plan);
    const words = news.lastWords ? await lastWordsLine(news.victim, news.lastWords) : null;
    send({ type: 'morning', ...news, lastWordsLine: words });
    state();
    if (g.phase === 'over') end();
  }
  function end() {
    const rev = g.reveal();
    send({ type: 'end', result: g.result, ...rev });
    appendFileSync(LOG, JSON.stringify({ at: Date.now(), result: g.result, nights: g.night, killer: rev.killer, questions: g.notes.length, lies: rev.lies, plans: rev.nights.map((n) => n.plan) }) + '\n');
    release();
  }

  ws.on('message', async (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (busy) return send({ type: 'busy' });
    busy = true;
    try {
      if (m.type === 'start') {
        if (!counted) { if (live >= MAX_GAMES) return send({ type: 'error', code: 'full', text: 'All the investigators\' desks are taken. Try again in a minute.' }); live++; counted = true; }
        g = new Mystery();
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
        send({ type: 'answer', ...note, line });
        state();
      } else if (m.type === 'accuse') {
        const r = g.accuse(+m.mind);
        if (r.error) return send({ type: 'error', text: r.error });
        send({ type: 'accused', mind: +m.mind, ...r });
        state();
        if (g.phase === 'over') end();
      } else if (m.type === 'sleep') {
        g.endMorning();
        await night();
      }
    } finally { busy = false; }
  });
  ws.on('close', release);
});
server.listen(PORT, '127.0.0.1', () => console.log(`DAEMON mystery on 127.0.0.1:${PORT} ai=${process.env.MYSTERY_AI || 'claude'}`));
