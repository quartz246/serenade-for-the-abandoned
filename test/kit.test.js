// Resurrection Kit: the board program's renderer, the strip frame, the fleet API on simulated boards, the MCP server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { Fleet, validLights } from '../kit/host/fleet.js';
import { color, segments } from '../kit/examples/vitals.js';

const require = createRequire(import.meta.url);
const { render, apply } = require('../kit/board/boardd.js');
const { frame } = require('../kit/board/sk9822.js');

test('SK9822 frame: 4 zero bytes, then [0xE0|brightness, B, G, R] per LED, then a zero end frame', () => {
  const b = frame([[1, 2, 3], [300, -4, 7]], 4);
  assert.deepEqual([...b.subarray(0, 12)], [0, 0, 0, 0, 0xE4, 3, 2, 1, 0xE4, 7, 0, 255]);
  assert.ok(b.subarray(12).every((x) => x === 0));
  assert.equal(frame([], 40)[0], 0);
  assert.equal(frame([[0, 0, 0]], 40)[4], 0xFF, 'brightness is capped at 31');
});

test('boardd renders segments: on/off, its rhythm pattern, fade-in when it turns on, and the 10 s watchdog fade', () => {
  const L = apply(null, { segments: [{ on: true, color: '#ff0000', pattern: [1, 0] }, { on: false, color: '#00ff00' }], size: 2, step: 1 }, 1000);
  const at = (t) => render(L, t, 6, () => 0.9);
  assert.ok(at(1000)[0][0] > 150 && at(1000)[2][1] === 0, 'segment 1 lit red, segment 2 dark');
  assert.ok(at(2000)[0][0] < at(1000)[0][0] * 0.5, 'off-beat of its pattern is dimmer');
  assert.deepEqual(at(1000)[4], [0, 0, 0], 'past the segments: dark');
  assert.deepEqual(at(1000 + 12500)[0], [0, 0, 0], 'no news for 10 s + 2 s fade: dark');
  const L2 = apply(L, { segments: [{ on: true, color: '#ff0000' }, { on: true, color: '#00ff00' }], size: 2 }, 5000);
  assert.ok(render(L2, 5100, 4)[2][1] < render(L2, 6600, 4)[2][1], 'a segment that just turned on fades in');
  assert.equal(apply(null, { hold: 0 }, 0).hold, 10, 'hold 0 cannot mean forever');
  assert.equal(apply(null, { hold: 99999 }, 0).hold, 3600);
});

test('boardd renders fill, raw pixels and off', () => {
  assert.deepEqual(render(apply(null, { fill: '#204060', level: 0.5 }, 0), 0, 2), [[16, 32, 48], [16, 32, 48]]);
  assert.deepEqual(render(apply(null, { pixels: ['#ff0000', [0, 0, 9]] }, 0), 0, 3), [[255, 0, 0], [0, 0, 9], [0, 0, 0]]);
  assert.deepEqual(render(apply(null, { off: true }, 0), 0, 1), [[0, 0, 0]]);
  assert.deepEqual(render(null, 0, 1), [[0, 0, 0]]);
});

test('lights requests are checked before they leave the host', () => {
  assert.throws(() => validLights({ fill: 'red' }), /#rrggbb/);
  assert.throws(() => validLights({ pixels: ['#12345'] }), /pixel/);
  assert.throws(() => validLights({ segments: [{ color: 'blue' }] }), /segment color/);
  assert.throws(() => validLights({}), /one of/);
  assert.deepEqual(validLights({ off: true, fill: '#000000' }), { off: true });
});

test('simulated fleet: the real board program answers over HTTP, and its strip shows what was asked', async () => {
  const f = await Fleet.sim({ basePort: 8700 });
  try {
    assert.equal(f.list().length, 7);
    const st = await f.status(1);
    assert.equal(st.kit, 'resurrect/1'); assert.ok(st.strip); assert.equal(st.sim, true);
    assert.equal((await f.status(2)).strip, null, 'only board 1 has a strip');
    assert.ok((await f.lights(1, { fill: '#00ff00', level: 1 })).ok);
    await new Promise((r) => setTimeout(r, 120));
    const px = (await f.pixels(1)).pixels;
    assert.equal(px.length, 150); assert.deepEqual(px[0], [0, 255, 0]); assert.deepEqual(px[149], [0, 255, 0]);
    assert.deepEqual(await f.sense(2), { mm: null });
  } finally { f.close(); }
});

test('app #2 (vital signs): a silent board is a dark segment; cool is blue, hot is red', () => {
  const s = segments({ 1: { tempC: 35, load: 0 }, 2: null, 3: { tempC: 85, load: 1 } });
  assert.deepEqual(s.map((x) => x.on), [true, false, true]);
  assert.equal(color(35), '#0000ff'); assert.equal(color(85), '#ff0000');
});

// drive the MCP server over stdio like an agent would
function mcp(calls, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['kit/host/mcp.js'], { env: { ...process.env, KIT_SIM: '1', KIT_SIM_PORT: '8800', ...env } });
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.on('error', reject);
    p.on('close', () => resolve(Object.fromEntries(out.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m.result]))));
    const msgs = [{ id: 0, method: 'initialize', params: {} }, { id: 1, method: 'tools/list' }, ...calls.map(([name, args], i) => ({ id: i + 2, method: 'tools/call', params: { name, arguments: args } }))];
    p.stdin.end(msgs.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
  });
}

test('MCP server: every tool works on the simulated fleet; changes to a board need confirm, bad input is refused', async () => {
  const r = await mcp([
    ['board_lights', { board: 1, segments: [{ on: true, color: '#ff8800' }], size: 10 }],
    ['board_flash', { mac: '4c63', name: 'board7' }],
    ['board_flash', { mac: 'nope', name: 'board7' }],
    ['board_lock_ssh', { ip: '192.168.1.70', confirm: true }],
    ['board_lights', { board: 9, fill: '#ffffff' }],
    ['board_lights', { board: 1, fill: 'white' }],
    ['boards_discover', {}],
    ['board_see', { board: 1 }],
  ]);
  assert.equal(r[0].serverInfo.name, 'resurrect-kit');
  assert.deepEqual(r[1].tools.map((t) => t.name).sort(), ['board_agent', 'board_agent_log', 'board_flash', 'board_install', 'board_lights', 'board_lock_ssh', 'board_see', 'board_sense', 'board_status', 'boards_discover', 'boards_list', 'concert_status', 'concert_steer', 'job_log', 'lamp_say', 'phone_listen', 'recipe_make', 'recipe_run', 'recipe_stop', 'recipe_try']);
  const body = (i) => JSON.parse(r[i].content[0].text);
  assert.equal(body(2).ok, true);
  assert.equal(body(3).dryRun, true, 'flash without confirm only plans');
  assert.ok(r[4].isError);
  assert.equal(body(5).dryRun, true, 'a simulated fleet never runs board changes, even with confirm');
  assert.ok(r[6].isError && /no board 9/.test(r[6].content[0].text));
  assert.ok(r[7].isError && /#rrggbb/.test(r[7].content[0].text));
  assert.equal(r[8].content[0].text.split('\n').length, 7);
  assert.ok(!r[9].isError);
});

test('lamp voice + ears: the stream hears what the lamp says; mic clips need the pairing code and must be WAV', async () => {
  process.env.KIT_SIM = '1';
  const { attachKit } = await import('../server/kit-server.js');
  const { readFileSync, rmSync } = await import('node:fs');
  const http = await import('node:http');
  const kit = attachKit();
  const srv = http.createServer(async (req, res) => { if (!(await kit.http(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const ctl = new AbortController(); let got = '';
    const stream = fetch(base + '/kit/api/voice', { signal: ctl.signal }).then(async (r) => { for await (const c of r.body) { got += Buffer.from(c).toString(); if (got.includes('event: say')) break; } }).catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await (await fetch(base + '/kit/api/say', { method: 'POST', body: '{"text":"Someone came in."}' })).json()).said, 'Someone came in.');
    assert.equal((await fetch(base + '/kit/api/say', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4' }, body: '{"text":"x"}' })).status, 403, 'the public cannot make it speak');
    await stream; ctl.abort();
    assert.match(got, /Someone came in\./);
    const code = readFileSync(new URL('../data/kit-ear.code', import.meta.url), 'utf8').trim();
    const wav = Buffer.alloc(44 + 3200); wav.write('RIFF', 0, 'latin1'); wav.write('WAVE', 8, 'latin1'); for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(i % 4 ? 8000 : -8000, i);
    assert.equal((await fetch(base + '/kit/api/ears?code=000000', { method: 'POST', body: wav })).status, 403);
    assert.equal((await fetch(base + '/kit/api/ears?code=' + code, { method: 'POST', body: 'not a wav at all, definitely not a wav file here.....................................................' })).status, 400);
    const ok = await (await fetch(base + '/kit/api/ears?code=' + code, { method: 'POST', body: wav })).json();
    assert.ok(ok.saved && ok.loudness > 0.2, JSON.stringify(ok));
    const latest = await (await fetch(base + '/kit/api/ears/latest?n=1')).json();
    assert.equal(latest.clips[0].file.endsWith(ok.saved), true);
    rmSync(latest.clips[0].file);
  } finally { srv.close(); delete process.env.KIT_SIM; }
});

test('boardd lamp-map segments: each lights only its own LEDs (1-based start/count), the rest stay dark', () => {
  const L = apply(null, { segments: [{ on: true, color: '#ff0000', start: 3, count: 2 }, { on: true, color: '#0000ff', start: 8, count: 1 }, { on: false, color: '#00ff00', start: 1, count: 2 }] }, 0);
  const px = render(L, 0, 10, () => 0.9);
  assert.deepEqual(px.map((p) => (p[0] ? 'r' : p[2] ? 'b' : '.')).join(''), '..rr...b..');
});
