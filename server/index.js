// DAEMON game server: static web UI + WebSocket + game loop + ghost + board bridge.
// env: PORT (8787) | GHOST=kiro|test (kiro) | BOARDS=path/to/boards.json (none = all simulated)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';
import { Game } from './game.js';
import { sees, COLORS, N } from './graph.js';
import { KiroGhost, TestGhost } from './ghost.js';
import { GalileoBridge, SimBridge } from './bridge.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web');
const PORT = +process.env.PORT || 8787;
const boardsCfg = process.env.BOARDS && existsSync(process.env.BOARDS) ? JSON.parse(readFileSync(process.env.BOARDS, 'utf8')) : null;
const bridge = boardsCfg ? new GalileoBridge(boardsCfg) : new SimBridge();
const boards = Array.from({ length: N }, (_, i) => ({ id: i + 1, name: `G${i + 1}`, color: COLORS[i + 1] }));

const clients = new Map(); // ws -> { seat, token }
const held = new Map();    // token -> { seat, timer }: a dropped player keeps their camera for 30 s
let game;

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(msg) { for (const ws of clients.keys()) send(ws, msg); }

function newGame(level = 1) {
  const old = game;
  game = new Game({ level });
  if (old) for (const s of old.seats) if (s.kind !== 'empty') { const g = game.seats[s.seat - 1]; g.kind = s.kind; g.name = s.name; }
  game.on('state', broadcast);
  game.on('tick', (t) => broadcast({ type: 'tick', ...t }));
  game.on('event', (e) => broadcast({ type: 'event', ...e }));
  game.on('end', (e) => broadcast({ type: 'end', ...e }));
  game.on('reboot', ({ board }) => bridge.reboot(board));
  game.on('flicker', (f) => {
    bridge.flicker(f.board, f.color, f.level);
    // Rule 5: you only get light from the 2 boards your own camera sees, and only while your camera is up.
    for (const [ws, c] of clients) {
      if (!c.seat || game.dark.has(c.seat)) continue;
      if (sees(c.seat).includes(f.board)) send(ws, { type: 'flicker', ...f });
    }
  });
  const ghost = process.env.GHOST === 'test' ? new TestGhost() : new KiroGhost({ cwd: ROOT });
  ghost.attach(game);
  return game;
}
newGame();
setInterval(() => game.step(Date.now()), 50);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = normalize(join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(p);
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
    res.writeHead(200, { 'content-type': (types[extname(p)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  clients.set(ws, { seat: null });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const c = clients.get(ws); const now = Date.now();
    if (m.type === 'join' && !c.seat) {
      const h = m.token && held.get(m.token);
      if (h) { clearTimeout(h.timer); held.delete(m.token); c.seat = h.seat; c.token = m.token; }
      else { c.seat = game.join(String(m.name || 'guest').slice(0, 24)); c.token = randomUUID(); }
      if (!c.seat) return send(ws, { type: 'error', code: 'full', text: 'All 7 cameras are taken.' });
      send(ws, { type: 'hello', seat: c.seat, token: c.token, sees: sees(c.seat), host: game.host, level: game.level, minSpell: game.rules.minSpell, boards });
      game.emitState(now);
    } else if (!c.seat) {
      return;
    } else if (m.type === 'start' && ['lobby', 'won', 'lost'].includes(game.phase)) {
      if (game.phase !== 'lobby') newGame(+m.level || game.level);
      game.level = Math.min(15, Math.max(1, +m.level || 1));
      game.start(now);
    } else if (m.type === 'note') game.note(c.seat, m.text, now);
    else if (m.type === 'meeting') game.callMeeting(c.seat, now);
    else if (m.type === 'vote') game.vote(c.seat, +m.board || 0, now);
  });
  ws.on('close', () => {
    const c = clients.get(ws); clients.delete(ws);
    if (!c?.seat) return;
    const seat = c.seat;
    held.set(c.token, { seat, timer: setTimeout(() => { held.delete(c.token); game.leave(seat); game.emitState(Date.now()); }, 30000) });
  });
});

server.listen(PORT, () => console.log(`DAEMON on :${PORT} ghost=${process.env.GHOST || 'kiro'} boards=${boardsCfg ? Object.keys(boardsCfg).join(',') : 'sim'}`));
