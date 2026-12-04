'use strict';
// organs-mcp: the organs as MCP tools for Kiro. stdio, newline-delimited JSON-RPC 2.0, protocol 2024-11-05, no dependencies.
// BOARD=n exposes only that board's tools (common + its own organ). Every call is forwarded to organsd as board n.
// env: BOARD (1..7, required), ORGANS_URL (default http://127.0.0.1:8195)
const readline = require('node:readline');
const O = require('./organs.cjs');

// The mood words come from server/moods.js (ESM); never copied here. Node >= 22.12 can require() it; older Node loads it by import().
let MOOD_WORDS = [];
let moodsReady = Promise.resolve();
try { MOOD_WORDS = require('../../server/moods.js').MOOD_WORDS; } catch { moodsReady = import('../../server/moods.js').then((m) => { MOOD_WORDS = m.MOOD_WORDS; }); }

const BOARD = Number(process.env.BOARD);
const URL_BASE = (process.env.ORGANS_URL || 'http://127.0.0.1:8195').replace(/\/$/, '');
const str = (d) => ({ type: 'string', description: d });
const SPECS = {
  me: ['Who am I: my board number, organ, color, whether I am awake, and the spring level.', {}],
  lamp: ['Shade my own lamp on the strip with a mood word from the hub (server/moods.js). Any other word is refused with the list of valid ones.', { mood: str('a mood word'), seconds: { type: 'number', description: 'how long, 1..60 (default 20)' } }, ['mood']],
  say: ['Say one line out loud in my own voice (at most 200 characters).', { text: str('what to say') }, ['text']],
  note: ['Write a note to another board, by organ name. It shows in the chain on the control room (at most 200 characters).', { organ: str('lights, heart, light, voice, eyes, ears or memory'), text: str('the note') }, ['organ', 'text']],
  hum: ['Join the boards\' choir: sing my own chord tone of the waltz on the phone speaker and the control room, up to 60 s. Several boards humming sing together.', { kind: { type: 'string', description: 'hum or ah (default hum)' }, seconds: { type: 'number', description: 'how long, 1..60 (default 20)' } }],
  lamps: ['Every lamp on the strip: color, level, pattern. Lights board only.', {}],
  feel: ['Is the wind key being turned: winding, score, threshold, distance in mm. Heart board only.', {}],
  see: ['Light level, base, ratio, flicker, and whether a candle is lit (yes/no/unknown). Light board only.', {}],
  sing: ['Sing one line out of my own serial jack; returns the seconds played. Voice board only.', { text: str('what to sing') }, ['text']],
  look: ['What the eyes see. Today there is no camera wired. Eyes board only.', {}],
  listen: ['Loudness, the last words heard, and the learned tune (key, bpm). Ears board only.', {}],
  recall: ['Tunes heard before and the last plays. Memory board only.', {}],
};
const describe = (n) => (n === 'lamp' ? `Shade my own lamp on the strip with a mood word. Allowed words: ${MOOD_WORDS.join(', ')}. Any other word is refused.` : SPECS[n][0]);
const properties = (n) => (n === 'lamp' ? { ...SPECS.lamp[1], mood: { type: 'string', description: 'a mood word', enum: MOOD_WORDS } } : SPECS[n][1]);
const toolList = () => O.toolsFor(BOARD).map((n) => ({ name: n, description: describe(n), inputSchema: { type: 'object', properties: properties(n), required: SPECS[n][2] || [] } }));

async function call(name, args) {
  const text = (t, isError) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }], isError: !!isError });
  if (!O.allowed(BOARD, name)) return text({ error: O.refusal(name) }, true);
  try {
    const r = await fetch(`${URL_BASE}/${encodeURIComponent(name)}?board=${BOARD}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args && typeof args === 'object' ? args : {}), signal: AbortSignal.timeout(150000),
    });
    return text(await r.text(), !r.ok);
  } catch (e) { return text({ error: 'organ service not reachable' }, true); }
}

async function handle(msg) {
  const { id, method, params } = msg || {};
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  await moodsReady;
  if (id === undefined || id === null) return null;   // notifications get no reply
  switch (method) {
    case 'initialize': return ok({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'organs', version: '1.0.0' } });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: toolList() });
    case 'tools/call': return ok(await call(params && params.name, params && params.arguments));
    default: return fail(-32601, 'method not found');
  }
}

module.exports = { handle, toolList, call };
if (require.main === module) {
  if (!O.organOf(BOARD)) { console.error('organs-mcp: set BOARD to 1..7'); process.exit(1); }
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return; }
    const r = await handle(msg);
    if (r) process.stdout.write(JSON.stringify(r) + '\n');
  });
}
