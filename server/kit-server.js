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
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeRecipe, examples, prove } from '../kit/host/maker.js';
import { Runner } from '../kit/host/runner.js';
import { Fleet } from '../kit/host/fleet.js';
import { register } from './tts.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SAVED = ROOT + 'data/recipes/';
const LOG = ROOT + 'data/kit_make.jsonl';
const ENGINE = readFileSync(ROOT + 'kit/host/recipe.js', 'utf8');
const RELAY = process.env.BOARD_RELAY || 'http://10.77.0.11:8399';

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
  const fleet = sim ? null : new Fleet({ boards: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [n, {}])), relay: RELAY });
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
  const local = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['cf-connecting-ip'] && !req.headers['cf-ray'] && !req.headers['x-forwarded-for'];
  const body = async (req, max = 20000) => { let s = ''; for await (const c of req) { s += c; if (s.length > max) throw new Error('too big'); } return s ? JSON.parse(s) : {}; };

  async function http(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/kit/')) return false;
    const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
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
  return { http, runner, speak, listeners: () => ears.size };
}
