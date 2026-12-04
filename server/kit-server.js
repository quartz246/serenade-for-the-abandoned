// The Resurrection Kit on the web: /kit/ lets anyone type a need in plain words and get a recipe for old boards,
// written by an agent and proven in the simulator. Running a recipe on the REAL boards is local only (the owner's
// machine, through MCP or the CLI), never from the public page.
//   GET  /kit/recipe.js           the recipe engine (the page runs recipes live in the browser)
//   GET  /kit/api/examples        built-in recipes with their scenarios
//   POST /kit/api/make {need}     agent writes + proves a recipe (rate-limited)
//   GET  /kit/api/running         recipes running on the real boards
//   POST /kit/api/run {recipe}    local only: start a proven recipe on the real boards (saved in data/recipes/)
//   POST /kit/api/stop?name=x     local only
//   GET  /kit/api/voice           event stream of what the lamp says (a phone on /kit/voice/ plays it to a Bluetooth speaker)
//   POST /kit/api/say {text}      local only: make the lamp say something (tests, MCP)
//   POST /kit/api/ears?code=…     the phone's mic: one short 16-bit mono WAV per call -> data/ears/phone/ (pairing code from
//                                 data/kit-ear.code, shown only on this machine; wrong codes are throttled)
//   GET  /kit/api/ears/check?code=…   does this code pair?   GET /kit/api/ears/latest?n=5  local only: newest clips + loudness
//   /strip/…                      the strip mapper (tools/strip-mapper.cjs on STRIP_MAPPER, default 127.0.0.1:8193): the page is
//                                 open, every API call needs header x-kit-code = the same pairing code (it lights board1)
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, appendFileSync, existsSync, statSync } from 'node:fs';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { makeRecipe, examples, prove } from '../kit/host/maker.js';
import { Runner } from '../kit/host/runner.js';
import { Fleet } from '../kit/host/fleet.js';
import { register } from './tts.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SAVED = ROOT + 'data/recipes/';
const LOG = ROOT + 'data/kit_make.jsonl';
const EARS = ROOT + 'data/ears/phone/';
const EYES = ROOT + 'data/eyes/';
const CODE_FILE = ROOT + 'data/kit-ear.code';
const STRIP = new URL(process.env.STRIP_MAPPER || 'http://127.0.0.1:8193');
const MINDS = new URL(process.env.BRAIN_CTL || 'http://127.0.0.1:8303');
const LAB = new URL(process.env.TUNE_LAB || 'http://127.0.0.1:8197');   // tools/tune-lab.mjs: the ML tune detection button   // the board minds' provider switch (kit/host/brain.cjs)
const ENGINE = readFileSync(ROOT + 'kit/host/recipe.js', 'utf8');

export function attachKit({ say = () => {} } = {}) {
  mkdirSync(SAVED, { recursive: true });
  const sim = process.env.KIT_SIM === '1' || process.env.HEART_SIM === '1';
  // the lamp's voice: every line goes to the phones listening on /kit/api/voice (and to the old say, e.g. the Serenade journal)
  const ears = new Set(), said = [];
  const speak = (text, from = 'kit') => {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300); if (!text) return null;
    const e = { at: Date.now(), text, from, voice: register('lamp', text) };
    said.push(e); if (said.length > 20) said.shift();
    const msg = `event: say\ndata: ${JSON.stringify(e)}\n\n`;
    for (const r of ears) { try { r.write(msg); } catch {} }
    try { say(text); } catch {}
    return e;
  };
  setInterval(() => { for (const r of ears) { try { r.write(': still here\n\n'); } catch {} } }, 20000).unref();
  const fleet = sim ? null : Fleet.real();
  const runner = fleet ? new Runner(fleet, { say: (t, r) => speak(t, r && r.name), log: (m) => console.log('kit:', m) }) : null;
  if (runner) {
    for (const f of readdirSync(SAVED).filter((x) => x.endsWith('.json'))) { try { runner.add(JSON.parse(readFileSync(SAVED + f, 'utf8'))); } catch (e) { console.log('kit: skipped', f, e.message); } }
    runner.start();
  }

  // rate limits: an agent call costs real time and money, the page is public
  const perClient = new Map();                     // client -> [times]
  let hourly = [], busy = 0;
  const client = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '?');
  const allow = (who) => {
    const now = Date.now(), hour = 3600000;
    hourly = hourly.filter((t) => now - t < hour);
    const mine = (perClient.get(who) || []).filter((t) => now - t < hour);
    if (mine.length >= 8) return 'You have made 8 recipes this hour. Try again later, or try the examples.';
    if (hourly.length >= 80 || busy >= 3) return 'The agent is busy right now. Try an example, or try again in a minute.';
    mine.push(now); perClient.set(who, mine); hourly.push(now);
    return null;
  };
  // the phone's ears: a pairing code only the owner can read (this machine), so a public page cannot feed the lamp sound
  mkdirSync(EARS, { recursive: true }); mkdirSync(EYES, { recursive: true });
  if (!existsSync(CODE_FILE)) writeFileSync(CODE_FILE, String(randomInt(100000, 1000000)) + '\n', { mode: 0o600 });
  const CODE = Buffer.from(readFileSync(CODE_FILE, 'utf8').trim());
  const wrong = new Map();                         // client -> [times of wrong codes]
  let lastClip = 0;
  const paired = (req, url, given = url.searchParams.get('code')) => {
    const who = client(req), now = Date.now();
    const w = (wrong.get(who) || []).filter((t) => now - t < 3600000);
    if (w.length >= 10) return 'too many wrong codes, try again in an hour';
    if (!given) return 'pairing code needed';      // asking without a code is not a wrong guess
    const c = Buffer.from(String(given));
    if (c.length === CODE.length && timingSafeEqual(c, CODE)) return null;
    w.push(now); wrong.set(who, w); return 'wrong code';
  };
  const loudness = (buf) => { let sum = 0, n = 0; for (let i = 44; i + 1 < buf.length; i += 2) { const v = buf.readInt16LE(i) / 32768; sum += v * v; n++; } return n ? +Math.sqrt(sum / n).toFixed(4) : 0; };
  const local = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['cf-connecting-ip'] && !req.headers['cf-ray'] && !req.headers['x-forwarded-for'];
  const body = async (req, max = 20000) => { let s = ''; for await (const c of req) { s += c; if (s.length > max) throw new Error('too big'); } return s ? JSON.parse(s) : {}; };

  async function http(req, res, url) {
    const p = url.pathname;
    const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
    if (p === '/strip') { res.writeHead(301, { location: '/strip/' }); res.end(); return true; }   // the page uses relative paths
    if (p.startsWith('/strip/')) return strip(req, res, url, out);
    if (p === '/minds') { res.writeHead(301, { location: '/minds/' }); res.end(); return true; }
    if (p.startsWith('/minds/')) return strip(req, res, url, out, MINDS, 'the board minds pipe (kit/host/brain.cjs)');   // owner: the public domain is IP-locked to him at Cloudflare
    if (p === '/ears') { res.writeHead(301, { location: '/ears/' }); res.end(); return true; }
    if (p === '/wizard' || p === '/wizard/') { res.writeHead(301, { location: '/ears/board7.html' }); res.end(); return true; }   // board 7 job wizard
    if (p.startsWith('/ears/')) return strip(req, res, url, out, LAB, 'the tune lab (tools/tune-lab.mjs)', 3000000, 180000);   // live mic clips
    if (!p.startsWith('/kit/')) return false;
    if (p === '/kit/recipe.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }); res.end(ENGINE); return true; }
    if (p === '/kit/api/examples') return out(200, examples());
    if (p === '/kit/api/running') return out(200, { real: !!runner, recipes: runner ? runner.items.map((x) => ({ name: x.recipe.name, summary: x.recipe.summary, on: x.on })) : [] });
    if (p === '/kit/api/voice') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ listeners: ears.size + 1, last: said.at(-1) || null })}\n\n`);
      ears.add(res); req.on('close', () => ears.delete(res));
      return true;
    }
    if (p === '/kit/api/say' && req.method === 'POST') {
      if (!local(req)) return out(403, { error: 'only the owner\'s machine can make the lamp speak' });
      let d; try { d = await body(req, 2000); } catch { return out(400, { error: 'bad json' }); }
      const e = speak(d.text, 'owner'); if (!e) return out(400, { error: 'say what?' });
      return out(200, { said: e.text, listeners: ears.size, voice: !!e.voice });
    }
    if (p === '/kit/api/ears/check') { const why = paired(req, url); return out(why ? 403 : 200, why ? { error: why } : { ok: true }); }
    if (p === '/kit/api/ears' && req.method === 'POST') {
      const why = paired(req, url); if (why) return out(403, { error: why });
      if (Date.now() - lastClip < 400) return out(429, { error: 'too fast' });
      const parts = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 400000) return out(413, { error: 'clip too big (max ~12 s)' }); parts.push(c); }
      const buf = Buffer.concat(parts);
      if (buf.length < 100 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return out(400, { error: 'send a WAV' });
      lastClip = Date.now();
      const name = new Date(lastClip).toISOString().replace(/[:.]/g, '-') + (url.searchParams.get('talking') === '1' ? '-talking' : '') + '.wav';
      writeFileSync(EARS + name, buf);
      const all = readdirSync(EARS).filter((f) => f.endsWith('.wav')).sort();
      for (const f of all.slice(0, Math.max(0, all.length - 720))) rmSync(EARS + f, { force: true });   // keep the newest hour or so
      return out(200, { saved: name, loudness: loudness(buf) });
    }
    if (p === '/kit/api/eyes' && req.method === 'POST') {          // the phone's camera: one JPEG when the hub asks the eyes to look
      const why = paired(req, url); if (why) return out(403, { error: why });
      const parts = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 3000000) return out(413, { error: 'photo too big (max 3 MB)' }); parts.push(c); }
      const buf = Buffer.concat(parts);
      if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) return out(400, { error: 'send a JPEG' });
      const name = new Date().toISOString().replace(/[:.]/g, '-') + '.jpg';
      writeFileSync(EYES + name, buf);
      const all = readdirSync(EYES).filter((f) => f.endsWith('.jpg')).sort();
      for (const f of all.slice(0, Math.max(0, all.length - 50))) rmSync(EYES + f, { force: true });
      return out(200, { saved: name, bytes: buf.length });
    }
    if (p === '/kit/api/ears/latest') {
      if (!local(req)) return out(403, { error: 'local only' });
      const n = Math.min(50, Math.max(1, +url.searchParams.get('n') || 5));
      const files = readdirSync(EARS).filter((f) => f.endsWith('.wav')).sort().slice(-n).reverse();
      return out(200, { dir: EARS, clips: files.map((f) => { const b = readFileSync(EARS + f); return { file: EARS + f, ageS: Math.round((Date.now() - statSync(EARS + f).mtimeMs) / 1000), seconds: +((b.length - 44) / 32000).toFixed(1), loudness: loudness(b), talking: f.includes('-talking') }; }) });
    }
    if (p === '/kit/api/make' && req.method === 'POST') {
      let need; try { need = String((await body(req, 2000)).need || ''); } catch { return out(400, { error: 'bad request' }); }
      const why = allow(client(req));
      if (why) return out(429, { error: why });
      busy++;
      const t0 = Date.now();
      try {
        const r = await makeRecipe(need);
        try { appendFileSync(LOG, JSON.stringify({ at: t0, ms: Date.now() - t0, need: r.need, proven: r.proven, cannot: !!r.cannot, tries: r.tries, offline: !!r.offline, name: r.recipe && r.recipe.name }) + '\n'); } catch {}
        return out(200, { ...r, ms: Date.now() - t0 });
      } finally { busy--; }
    }
    if ((p === '/kit/api/run' || p === '/kit/api/stop') && req.method === 'POST') {
      if (!local(req)) return out(403, { error: 'Running a recipe on the real boards is done from the owner\'s machine (MCP / CLI), not from the public page.' });
      if (!runner) return out(409, { error: 'simulated fleet: nothing real to run on' });
      if (p === '/kit/api/stop') { const name = url.searchParams.get('name') || ''; runner.remove(name); rmSync(SAVED + name.replace(/[^a-z0-9-]/g, '') + '.json', { force: true }); return out(200, { stopped: name }); }
      let d; try { d = await body(req); } catch { return out(400, { error: 'bad json' }); }
      const check = prove({ recipe: d.recipe, scenarios: d.scenarios });
      if (check.problems.length) return out(400, { error: 'not proven in the simulator', problems: check.problems });
      try { runner.add(d.recipe); } catch (e) { return out(400, { error: e.message }); }
      writeFileSync(SAVED + d.recipe.name + '.json', JSON.stringify({ recipe: d.recipe, scenarios: d.scenarios }, null, 1));
      return out(200, { running: d.recipe.name, scenarios: check.results.length });
    }
    return false;                                  // /kit/ pages are static files
  }
  // the strip mapper lives in its own process; open to anyone (owner's call, Dec 2: it only sets the LED strip's colours)
  function strip(req, res, url, out, to = STRIP, what = 'the strip mapper', max = 100000, wait = 8000) {
    return new Promise((done) => {
      const up = request({ host: to.hostname, port: to.port, method: req.method, path: url.pathname + url.search, timeout: wait,
        headers: { 'content-type': req.headers['content-type'] || 'application/octet-stream', ...(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}) } }, (r) => {
        res.writeHead(r.statusCode, { 'content-type': r.headers['content-type'] || 'application/octet-stream', 'cache-control': 'no-store' });
        r.pipe(res); r.on('end', () => done(true)); r.on('error', () => done(true));
      });
      up.on('timeout', () => up.destroy(new Error('timeout')));
      up.on('error', () => { if (!res.headersSent) out(502, { error: what + ' is not running' }); else res.end(); done(true); });
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size > max) { up.destroy(); req.destroy(); } });
      req.pipe(up);
    });
  }
  return { http, runner, speak, listeners: () => ears.size };
}
