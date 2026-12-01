// DAEMON single-player prototype server. No hardware: 7 simulated boards. Ghost = Claude CLI (stand-in for Kiro).
// env: PORT (8190) | GHOST=claude|test | MAX_GAMES (3)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Solo } from './solo.js';
import { ClaudeGhost } from './solo-ghost.js';
import { TestSoloGhost } from './solo-ghost.js';
import { COLORS, N } from './graph.js';

const WEB = fileURLToPath(new URL('../web/solo/', import.meta.url));
const PORT = +process.env.PORT || 8190;
const MAX_GAMES = +process.env.MAX_GAMES || 3;
const MAX_NIGHT_MS = 15 * 60 * 1000; // server safety cap on one night (not a game rule)
const boards = Array.from({ length: N }, (_, i) => ({ id: i + 1, name: `G${i + 1}`, color: COLORS[i + 1] }));
let live = 0;

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = normalize(join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': (types[extname(p)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store, max-age=0' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
  let game = null, timer = null, counted = false, ghost = null;
  const stop = () => {
    if (timer) clearInterval(timer); timer = null;
    ghost?.kill(); ghost = null;
    if (counted) { live--; counted = false; }
  };
  send({ type: 'hello', boards, maxGames: MAX_GAMES });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const now = Date.now();
    if (m.type === 'start') {
      stop();
      if (live >= MAX_GAMES) return send({ type: 'error', code: 'busy', text: `All ${MAX_GAMES} nights are taken. Try again in a minute.` });
      live++; counted = true;
      game = new Solo({ level: Math.max(1, Math.min(15, +m.level || 1)) });
      game.on('state', send);
      game.on('tick', (t) => send({ type: 'tick', ...t }));
      game.on('flicker', (f) => send({ type: 'flicker', ...f }));
      game.on('event', (e) => send({ type: 'event', ...e }));
      game.on('end', (e) => { send({ type: 'end', ...e }); stop(); });
      ghost = process.env.GHOST === 'test' ? new TestSoloGhost(game) : new ClaudeGhost(game);
      game.start(now);
      timer = setInterval(() => {
        const t = Date.now();
        game.step(t);
        if (game.phase === 'night' && t - game.startedAt > MAX_NIGHT_MS) game.end('dawn', t);
      }, 50);
    } else if (game && m.type === 'switch') game.switchTo(+m.board, now);
    else if (game && m.type === 'shoot') game.shoot(+m.board, now);
  });
  ws.on('close', stop);
});

server.listen(PORT, '127.0.0.1', () => console.log(`DAEMON solo on 127.0.0.1:${PORT} ghost=${process.env.GHOST || 'claude'} max=${MAX_GAMES}`));
