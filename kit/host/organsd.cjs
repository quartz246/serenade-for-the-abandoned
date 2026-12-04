'use strict';
// organsd: the organ service. Boards call it (through `organ`, Node 4 CLI) and Kiro calls it (through organs-mcp).
// Identity = source IP -> board (boards/boards.json). From this computer, ?board=N says which board.
// Only fixed, checked handlers. It never runs a command a board typed, and never drives the strip itself:
// writes go to the hub's local API.
//
//   GET /tools           -> {board, organ, tools}
//   GET|POST /<tool>     -> the tool's answer (POST body JSON, or query string)
// env: ORGANS_PORT 8195, ORGANS_BIND 0.0.0.0, ORGANS_HUB http://127.0.0.1:8190, ORGANS_BOARDS boards/boards.json
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const O = require('./organs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
// Piper voice for board 4, mirroring PIPER_VOICE['organ:voice'] in server/tts.js: [speaker, length_scale]
const SING_VOICE = [118, 1.1];

function localAddresses() {
  const a = ['127.0.0.1', '::1'];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) a.push(i.address);
  return a;
}
function readBoards(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } }

async function loadMoodWords() {
  const m = await import(path.join(ROOT, 'server', 'moods.js'));   // ESM, single source of the mood words
  return m.MOOD_WORDS;
}

function readBody(req) {
  return new Promise((resolve) => {
    let s = '', over = false;
    req.setEncoding('utf8');
    req.on('data', (d) => { s += d; if (s.length > 4000) { over = true; req.destroy(); } });
    req.on('end', () => { if (over) return resolve(null); if (!s.trim()) return resolve({}); try { const j = JSON.parse(s); resolve(j && typeof j === 'object' && !Array.isArray(j) ? j : null); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

async function create(opts) {
  const o = opts || {};
  let boardsFile = o.boardsFile || process.env.ORGANS_BOARDS;
  if (!boardsFile) {
    boardsFile = path.join(ROOT, 'boards', 'boards.json');
    if (!o.boards && !fs.existsSync(boardsFile)) {   // a fresh clone has only the example (documentation addresses)
      boardsFile = path.join(ROOT, 'boards', 'boards.example.json');
      console.log('organsd: boards/boards.json not found, using boards/boards.example.json');
    }
  }
  const hub = (o.hub || process.env.ORGANS_HUB || 'http://127.0.0.1:8190').replace(/\/$/, '');
  const locals = o.locals || localAddresses();
  const boards = o.boards || readBoards(boardsFile);
  let moodWords = o.moodWords || null;
  const piperPy = o.piperPy || path.join(ROOT, 'tts', '.venv', 'bin', 'python');
  const piperModel = o.piperModel || path.join(ROOT, 'tts', 'en_US-libritts_r-medium.onnx');
  const sayScript = o.sayScript || path.join(ROOT, 'tools', 'board-say.sh');
  let singing = false;

  const hubState = async () => {
    try { const r = await fetch(hub + '/heart/api/state', { signal: AbortSignal.timeout(3000) }); return r.ok ? await r.json() : null; } catch { return null; }
  };
  const hubPost = async (p, body, missing) => {
    try {
      const r = await fetch(hub + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      if ([404, 405, 501].includes(r.status)) return { status: 503, body: { error: missing || 'hub has no mood/say yet' } };
      if (!r.ok) return { status: 502, body: { error: 'hub answered ' + r.status } };
      return null;
    } catch { return { status: 502, body: { error: 'hub not reachable' } }; }
  };

  const sing = (text) => new Promise((resolve) => {
    if (!fs.existsSync(piperPy) || !fs.existsSync(piperModel)) return resolve({ status: 503, body: { error: 'no voice installed here (Piper missing)' } });
    const ip = boards['4'] && boards['4'].ip;
    if (!ip || !/^[0-9.]+$/.test(ip)) return resolve({ status: 503, body: { error: 'board 4 has no ip in boards.json' } });
    if (singing) return resolve({ status: 409, body: { error: 'already singing, try again in a moment' } });
    singing = true;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'organ-sing-'));
    const wav = path.join(dir, 'sing.wav');
    const done = (r) => { singing = false; fs.rm(dir, { recursive: true, force: true }, () => {}); resolve(r); };
    const p = spawn(piperPy, ['-m', 'piper', '-m', piperModel, '--speaker', String(SING_VOICE[0]), '--length-scale', String(SING_VOICE[1]), '-f', wav], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('error', () => done({ status: 503, body: { error: 'Piper could not start' } }));
    p.on('close', () => {
      let buf = null; try { buf = fs.readFileSync(wav); } catch {}
      const seconds = O.wavSeconds(buf);
      if (seconds == null) return done({ status: 503, body: { error: 'Piper made no sound' } });
      execFile('bash', [sayScript, ip, wav, 'speech'], { timeout: 120000 }, (err) => {
        if (err) return done({ status: 502, body: { error: 'could not play on board 4' } });
        done({ status: 200, body: { organ: 'voice', sang: text, seconds } });
      });
    });
    p.stdin.on('error', () => {});
    p.stdin.end(text);
  });

  // fixed handlers: (board, args) -> {status, body}
  const handlers = {
    async lamp(board, a) {
      if (!moodWords) moodWords = await loadMoodWords();
      const c = O.checkMood(a.mood, moodWords);
      if (!c.ok) return { status: 400, body: { error: c.error, moods: c.moods } };
      const seconds = O.clampSeconds(a.seconds, 20, 60);
      const bad = await hubPost('/heart/api/mood', { organ: O.organOf(board).organ, mood: c.mood, seconds });
      return bad || { status: 200, body: { lamp: 'ok', organ: O.organOf(board).organ, mood: c.mood, seconds } };
    },
    async say(board, a) {
      const text = O.clip(a.text, O.MAX_TEXT);
      if (!text) return { status: 400, body: { error: 'say needs some text' } };
      const bad = await hubPost('/heart/api/say', { text, organ: O.organOf(board).organ, kind: 'say' });
      return bad || { status: 200, body: { said: text } };
    },
    async note(board, a) {
      const to = String(a.organ == null ? '' : a.organ).trim().toLowerCase();
      const names = Object.values(O.ORGANS).map((x) => x.organ);
      if (!names.includes(to)) return { status: 400, body: { error: `unknown organ "${O.clip(a.organ, 30)}"; organs: ${names.join(', ')}` } };
      const me = O.organOf(board).organ;
      if (to === me) return { status: 400, body: { error: 'a note goes to another board' } };
      const text = O.clip(a.text, O.MAX_TEXT);
      if (!text) return { status: 400, body: { error: 'note needs some text' } };
      const bad = await hubPost('/heart/api/say', { text, organ: me, kind: 'note', to });
      return bad || { status: 200, body: { noted: to, text } };
    },
    async hum(board, a) {
      const kind = a.kind === undefined || a.kind === '' ? 'hum' : String(a.kind).trim().toLowerCase();
      if (kind !== 'hum' && kind !== 'ah') return { status: 400, body: { error: 'kind is hum or ah' } };
      const seconds = O.clampSeconds(a.seconds, 20, 60);
      const bad = await hubPost('/heart/api/hum', { organ: O.organOf(board).organ, seconds, kind }, 'the hub has no choir yet');
      return bad || { status: 200, body: { hum: 'ok', organ: O.organOf(board).organ, kind, seconds } };
    },
    async sing(board, a) {
      const text = O.clip(a.text, O.MAX_TEXT);
      if (!text) return { status: 400, body: { error: 'sing needs some text' } };
      return sing(text);
    },
  };

  const server = http.createServer(async (req, res) => {
    const send = (status, body) => { const b = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }); res.end(b); };
    try {
      const u = new URL(req.url, 'http://organs');
      const who = O.identify(req.socket.remoteAddress, boards, locals, u.searchParams.get('board'));
      if (who.error) return send(who.status, { error: who.error });
      const board = who.board;
      let name; try { name = decodeURIComponent(u.pathname.replace(/^\/+|\/+$/g, '')); } catch { return send(400, { error: 'bad path' }); }
      if (name === 'tools') return send(200, { board, organ: O.organOf(board).organ, tools: O.toolsFor(board) });
      if (!O.ALL_TOOLS.includes(name)) return send(404, { error: 'unknown tool', tools: O.toolsFor(board) });
      if (!O.allowed(board, name)) return send(403, { error: O.refusal(name) });
      if (req.method !== 'GET' && req.method !== 'POST') return send(405, { error: 'GET or POST' });
      let args = Object.fromEntries(u.searchParams);
      if (req.method === 'POST') { const b = await readBody(req); if (b === null) return send(400, { error: 'body must be a small JSON object' }); args = Object.assign(args, b); }
      if (handlers[name]) { const r = await handlers[name](board, args); return send(r.status, r.body); }
      return send(200, O.view(name, await hubState(), board));
    } catch (e) {
      if (!res.headersSent) send(500, { error: 'organ service error' });
    }
  });
  const port = o.port !== undefined ? o.port : +process.env.ORGANS_PORT || 8195;
  const bind = o.bind || process.env.ORGANS_BIND || '0.0.0.0';
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, bind, resolve); });
  return { server, port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { create, localAddresses, SING_VOICE };
if (require.main === module) create().then((s) => console.log('organsd on :' + s.port), (e) => { console.error('organsd:', e.message); process.exit(1); });
