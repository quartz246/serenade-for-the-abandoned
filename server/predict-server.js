// DAEMON prediction-loop server: one shared room, code stands in for every Galileo.
// env: PORT (8190) | GHOST=claude|test | WATCH=facing-approach|facing-host | LEVEL (1)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './predict.js';
import { SeatAgents, LlmGhost, TestGhost } from './predict-agents.js';
import { COLORS } from './graph.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web/predict/');
const LOG = join(ROOT, 'data/predictions.jsonl');
mkdirSync(join(ROOT, 'data'), { recursive: true });
const PORT = +process.env.PORT || 8190;
const BUILD = (await readFile(join(WEB, 'index.html'), 'utf8')).match(/data-build="([^"]+)"/)?.[1] || 'unstamped';

const room = new Room({ watch: process.env.WATCH || 'facing-approach', level: +process.env.LEVEL || 1 });
new SeatAgents(room);
const ghost = process.env.GHOST === 'test' ? new TestGhost(room) : new LlmGhost(room);
const clients = new Map(); // ws -> { seat }
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const all = (m) => { for (const ws of clients.keys()) send(ws, m); };
const humans = () => [...clients.values()].filter((c) => c.seat).length;

room.on('state', all);
room.on('tick', (t) => all({ type: 'tick', ...t }));
room.on('event', (e) => all({ type: 'event', ...e }));
room.on('roundEnd', (e) => all({ type: 'roundEnd', ...e }));
room.on('flicker', (f) => { for (const [ws, c] of clients) if (c.seat && room.sees(c.seat).includes(f.board)) send(ws, { type: 'flicker', ...f }); });
room.on('call', (c) => all({ type: 'call', seat: c.seat }));
room.on('loud', ({ at, loud }) => { for (const [ws, c] of clients) if (c.seat) send(ws, { type: 'loud', at, mine: loud[c.seat].level, rank: loud[c.seat].rank }); });
room.on('located', (r) => appendFileSync(LOG, JSON.stringify({ ...r, build: BUILD }) + '\n'));
room.on('result', (r) => {
  appendFileSync(LOG, JSON.stringify({ ...r, build: BUILD }) + '\n');
  for (const [ws, c] of clients) send(ws, c.seat === r.seat ? { type: 'result', ...r } : { type: 'result', seat: r.seat, kind: r.kind, result: r.result });
  room.emitState(Date.now());
});

let idleSince = null;
setInterval(() => {
  const now = Date.now();
  if (humans() && room.phase === 'idle') room.startRound(now);
  if (!humans() && room.phase !== 'idle') { idleSince ??= now; if (now - idleSince > 60000) { room.phase = 'idle'; ghost.kill(); room.clearQueue(); room.calls.clear(); } }
  else idleSince = null;
  room.step(now);
}, 50);

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/stats.json') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(room.stats)); }
  const p = normalize(join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try { const body = await readFile(p); res.writeHead(200, { 'content-type': (types[extname(p)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store, max-age=0' }); res.end(body); }
  catch { res.writeHead(404); res.end('not found'); }
});
const wss = new WebSocketServer({ server, path: '/ws' });
const boards = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, name: `G${id}`, color: COLORS[id] }));
wss.on('connection', (ws) => {
  clients.set(ws, { seat: null });
  send(ws, { type: 'hello', boards });
  room.emitState(Date.now());
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const c = clients.get(ws); const now = Date.now();
    if (m.type === 'join' && !c.seat) {
      c.seat = room.join(m.name);
      if (!c.seat) return send(ws, { type: 'error', code: 'full', text: 'Every camera has a human on it. Watch and try again soon.' });
      send(ws, { type: 'seat', seat: c.seat, sees: room.sees(c.seat) });
      room.emitState(now);
    } else if (m.type === 'call' && c.seat) room.call(c.seat, +m.board, now);
    else if (m.type === 'locate' && c.seat) { const r = room.locate(c.seat, +m.board, now); if (r) { send(ws, { type: 'located', board: r.board, result: r.result, cooldownMs: 5000 }); room.emitState(now); } }
  });
  ws.on('close', () => { const c = clients.get(ws); clients.delete(ws); if (c?.seat) room.leave(c.seat); room.emitState(Date.now()); });
});
server.listen(PORT, '127.0.0.1', () => console.log(`DAEMON predict build=${BUILD} on 127.0.0.1:${PORT} ghost=${process.env.GHOST || 'claude'} watch=${room.watchName}`));
