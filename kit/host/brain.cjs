// brain.cjs — the model pipe for the agents that live on the boards (kit/board/agentd.js). Node 18+.
// A board POSTs its conversation; this answers with the model's next reply. It runs no commands and keeps no task state:
// the agent loop, its memory of the task and every command live on the board. No key or login ever goes to the board.
//
// Provider (switch on the "Board minds" page, /minds/ on the hub):
//   kiro   — Kiro (app.kiro.dev account) through kiro-cli, headless, with a no-tools agent (.kiro/agents/board-brain.json)
//   claude — the claude CLI on this machine
// No silent fallback: when the chosen provider fails, the board is told so and stops.
//
// Two listeners:
//   BIND:PORT (LAN, boards only)   POST /think {board, messages:[{role, content}]} -> {text, provider, model}
//   127.0.0.1:CTL_PORT (this PC)   GET / (the page)  GET /api (provider, kiro login, recent steps)  POST /api {provider, model?}
// env: BIND (127.0.0.1), PORT (8302), CTL_PORT (8303), CLAUDE_BIN, KIRO_BIN, KIT_BOARDS, BRAIN_STATE (data/brain.json)
const http = require('http');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const CLAUDE = process.env.CLAUDE_BIN || 'claude', KIRO = process.env.KIRO_BIN || 'kiro-cli';
const BIND = process.env.BIND || '127.0.0.1', PORT = +process.env.PORT || 8302, CTL_PORT = +process.env.CTL_PORT || 8303;
const STATE = process.env.BRAIN_STATE || path.join(ROOT, 'data/brain.json');
const boards = JSON.parse(fs.readFileSync(process.env.KIT_BOARDS || path.join(ROOT, 'boards/boards.json'), 'utf8'));
const ALLOW = new Set(['127.0.0.1', ...Object.values(boards).map((b) => b.ip).filter(Boolean)]);
const PROVIDERS = ['kiro', 'claude'];

const state = () => { try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (PROVIDERS.includes(s.provider)) return s; } catch {} return { provider: 'kiro', model: '', dream: false }; };
const recent = [];                                        // last steps, newest first, for the page
const note = (e) => { recent.unshift({ at: new Date().toISOString(), ...e }); recent.length = Math.min(recent.length, 40); };

function run(bin, args, input, ms) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const end = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => { p.kill('SIGKILL'); end({ code: -1, out, err: err + ` (killed after ${ms / 1000} s)` }); }, ms);
    p.on('error', (e) => end({ code: -1, out, err: e.code === 'ENOENT' ? `${bin} is not installed` : e.message }));
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => end({ code, out, err }));
    if (input != null) p.stdin.end(input); else p.stdin.end();
  });
}
const clean = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '').trim();

// at most MAX_KIRO model calls at once (each kiro-cli is a big process; 5 boards thinking together once ran this out of memory)
const MAX_KIRO = +process.env.MAX_KIRO || 3;
let running = 0; const waiting = [];
const slot = () => new Promise((ok) => { if (running < MAX_KIRO) { running++; ok(); } else waiting.push(ok); });
const free = () => { const next = waiting.shift(); if (next) next(); else running--; };
async function think(messages) { await slot(); try { return await thinkNow(messages); } finally { free(); } }
// one model call: the board's system message + its transcript so far -> the next reply
async function thinkNow(messages) {
  const { provider, model } = state();
  const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const talk = messages.filter((m) => m.role !== 'system').map((m) => (m.role === 'assistant' ? 'YOU:\n' : 'BOARD SHELL / TASK:\n') + m.content).join('\n\n')
    + '\n\nWrite your next reply now (one short sentence, then exactly one ```bash block).';
  let r;
  if (provider === 'kiro') {
    // headless Kiro: the board-brain agent has no tools, so Kiro only answers; the board runs the command
    const args = ['chat', '--no-interactive', '--agent', 'board-brain'];
    if (model) args.push('--model', model);
    r = await run(KIRO, args, sys + '\n\n---\n\n' + talk, 120000);
  } else {
    const args = ['-p', '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', sys];
    if (model) args.push('--model', model);
    r = await run(CLAUDE, args, talk, 90000);
  }
  const text = clean(r.out).replace(/^>\s?/, '');
  if (r.code !== 0 || !text || /^API Error/.test(text)) throw Object.assign(new Error(`${provider} failed (exit ${r.code}): ${clean(text || r.err).slice(0, 300)}`), { provider });
  return { text, provider, model: model || 'default' };
}

async function kiroLogin() {
  const r = await run(KIRO, ['whoami'], null, 8000);
  return { installed: !/not installed/.test(r.err), loggedIn: r.code === 0 && !/not logged in/i.test(r.out + r.err), whoami: clean(r.out || r.err).replace(/[^\s@]+@[^\s@]+/g, '(your account)').slice(0, 200) };
}

const send = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
const body = (req, max) => new Promise((ok, no) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > max) { no(new Error('too big')); req.destroy(); } }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(e); } }); });

// boards' side
http.createServer(async (req, res) => {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!ALLOW.has(ip)) return send(res, 403, { error: 'not a board' });
  if (req.method !== 'POST' || req.url !== '/think') return send(res, 404, { error: 'POST /think' });
  let b; try { b = await body(req, 400000); } catch { return send(res, 400, { error: 'json' }); }
  if (!Array.isArray(b.messages) || !b.messages.length) return send(res, 400, { error: 'messages' });
  const t0 = Date.now(), board = String(b.board || ip).slice(0, 20);
  const last = b.messages.filter((m) => m.role === 'user').slice(-1)[0];
  try {
    const r = await think(b.messages);
    note({ board, provider: r.provider, model: r.model, ms: Date.now() - t0, step: b.messages.length, reply: r.text.slice(0, 400), saw: last ? last.content.slice(0, 200) : '' });
    send(res, 200, r);
  } catch (e) {
    note({ board, provider: e.provider || state().provider, ms: Date.now() - t0, error: e.message });
    send(res, 502, { error: e.message, provider: e.provider });
  }
}).listen(PORT, BIND, () => console.log(`brain pipe on ${BIND}:${PORT} for boards ${[...ALLOW].join(' ')}`));

// this PC's side: the switch, and the live view of every board's mind (body, loop, words) for the Board Minds page
const PAGE = path.join(ROOT, 'web/mystery/minds/index.html');
const HUB = process.env.HUB || 'http://127.0.0.1:8190';
const getJSON = async (u, ms = 2500) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; } };
let login = { at: 0, v: null };
const kiroLoginCached = async () => { if (!login.v || Date.now() - login.at > 60000) login = { at: Date.now(), v: await kiroLogin() }; return login.v; };
const DREAM = 'Nobody needs you right now. Take a quiet look at yourself: your temperature, how long you have been awake, what your body program is doing, '
  + 'anything in your own files or logs that catches your eye. Then say, in two sentences as yourself, what you are thinking about and what you are dreaming of. '
  + 'Keep it true to what you actually found. Begin your final answer with your mood in square brackets, one of: '
  + '[happy] [proud] [calm] [curious] [sad] [lonely] [worried] [scared] [sleepy] [dreamy] [excited].';
const rigs = () => Object.entries(boards).filter(([n, b]) => b.ip && +n <= 7).map(([n, b]) => ({ n: +n, name: b.name || 'board' + n, ip: b.ip }));

async function boardsView() {
  const heart = await getJSON(HUB + '/heart/api/state');
  const talk = (heart && heart.scene && heart.scene.talk) || [];
  const list = await Promise.all(rigs().map(async (b) => {
    const [agent, task, body] = await Promise.all([getJSON(`http://${b.ip}:8301/status`), getJSON(`http://${b.ip}:8301/task`), getJSON(`http://${b.ip}:8300/status`)]);
    const o = heart && heart.organs.find((x) => x.board === b.n);
    return { ...b, organ: o && o.organ, color: o && o.color, alive: o ? o.alive : null, agent, task, body,
      sense: o && heart.senses ? heart.senses[o.organ] || null : null, said: o ? talk.filter((t) => t.who === o.organ).slice(-3) : [] };
  }));
  return { boards: list, talk: talk.slice(-10), sceneActive: !!(heart && heart.scene && heart.scene.active) };
}
async function giveTask(n, task, steps) {
  const b = rigs().find((x) => x.n === n); if (!b) throw new Error('no board ' + n);
  const r = await fetch(`http://${b.ip}:8301/task`, { method: 'POST', body: JSON.stringify({ task, steps }), signal: AbortSignal.timeout(5000) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || 'board said no'); return j;
}
// "let them dream": every 3 minutes, the next idle board (in turn) looks at itself and dreams. Off unless switched on.
let dreamTurn = 0, lastDream = 0;
setInterval(async () => {
  if (!state().dream || Date.now() - lastDream < 180000) return;
  const all = rigs();
  for (let i = 0; i < all.length; i++) {
    const b = all[(dreamTurn + i) % all.length], st = await getJSON(`http://${b.ip}:8301/status`);
    if (st && !st.busy) { dreamTurn = (dreamTurn + i + 1) % all.length; lastDream = Date.now(); try { await giveTask(b.n, DREAM, 6); console.log('dream ->', b.name); } catch (e) { console.log('dream', b.name, e.message); } return; }
  }
}, 20000);

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/minds/, '') || '/';
  if (req.method === 'GET' && (p === '/' || p === '/index.html')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(fs.readFileSync(PAGE)); }
  if (p === '/api' && req.method === 'GET') return send(res, 200, { ...state(), providers: PROVIDERS, kiro: await kiroLoginCached(), recent });
  if (p === '/api/boards' && req.method === 'GET') return send(res, 200, { ...state(), kiro: await kiroLoginCached(), recent: recent.slice(0, 12), ...(await boardsView()) });
  if (p === '/api/task' && req.method === 'POST') {
    let b; try { b = await body(req, 3000); } catch { return send(res, 400, { error: 'json' }); }
    const task = b.dream ? DREAM : String(b.task || '').trim();
    if (!task || task.length > 1000) return send(res, 400, { error: 'task: 1..1000 chars' });
    try { return send(res, 200, await giveTask(+b.board, task, b.dream ? 6 : undefined)); } catch (e) { return send(res, 409, { error: e.message }); }
  }
  if (p === '/api' && req.method === 'POST') {
    let b; try { b = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const cur = state();
    const provider = b.provider === undefined ? cur.provider : b.provider;
    if (!PROVIDERS.includes(provider)) return send(res, 400, { error: 'provider: kiro or claude' });
    const model = b.model === undefined ? (cur.model || '') : (typeof b.model === 'string' && /^[a-zA-Z0-9._:-]{0,60}$/.test(b.model) ? b.model : '');
    const dream = b.dream === undefined ? !!cur.dream : !!b.dream;
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify({ provider, model, dream }));
    console.log('provider ->', provider, model || '(default model)', dream ? 'dreaming on' : '');
    return send(res, 200, state());
  }
  send(res, 404, { error: 'not found' });
}).listen(CTL_PORT, '127.0.0.1', () => console.log(`switch on 127.0.0.1:${CTL_PORT}, provider ${state().provider}`));
