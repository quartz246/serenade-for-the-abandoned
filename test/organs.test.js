// Galileo organs: property tests for who may call what, unit tests for moods/clip/views, and one service round trip
// against a fake hub. Run: node --test test/organs.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';

process.env.BOARD = '2';                       // organs-mcp reads BOARD when it loads
const require = createRequire(import.meta.url);
const O = require('../kit/host/organs.cjs');
const D = require('../kit/host/organsd.cjs');
const M = require('../kit/host/organs-mcp.cjs');
const { MOOD_WORDS } = await import('../server/moods.js');

const md = fs.readFileSync(new URL('../.kiro/steering/serenade.md', import.meta.url), 'utf8');
const rules = JSON.parse(/```json\s*([\s\S]*?)```/.exec(md)[1]);   // an independent read of the organ map
const boards = JSON.parse(fs.readFileSync(new URL('./fixtures/boards.json', import.meta.url), 'utf8'));
const OWN = { lights: 'lamps', heart: 'feel', light: 'see', voice: 'sing', eyes: 'look', ears: 'listen', memory: 'recall' };
const COMMON = ['me', 'lamp', 'say', 'note', 'hum'];
const ALL = [...COMMON, ...Object.values(OWN)];

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];

test('organ map comes from serenade.md and covers boards 1..7', () => {
  assert.deepEqual(Object.keys(O.ORGANS).map(Number).sort(), [1, 2, 3, 4, 5, 6, 7]);
  for (const o of rules.organs) assert.equal(O.ORGANS[o.board].organ, o.organ);
});

test('property: allowed(board, tool) <=> tool in common + own tool (2000 seeded cases)', () => {
  const r = rng(20261202);
  const junk = ['', 'rm', 'exec', 'shell', '__proto__', 'constructor', 'toString', 'LAMP', 'feel ', 'sing;ls'];
  for (let i = 0; i < 2000; i++) {
    const board = pick(r, [0, 1, 2, 3, 4, 5, 6, 7, 8, -1, 2.5, '3', 'x', null, undefined, NaN]);
    const tool = pick(r, [...ALL, ...junk, 7, null, undefined, {}]);
    const org = rules.organs.find((o) => o.board === Number(board) && board !== null && board !== '' && typeof board !== 'boolean');
    const expected = !!org && typeof tool === 'string' && (COMMON.includes(tool) || tool === OWN[org.organ]);
    assert.equal(O.allowed(board, tool), expected, `board=${String(board)} tool=${String(tool)}`);
  }
  // every real board has exactly common + one own tool, and each organ tool belongs to exactly one board
  for (const o of rules.organs) assert.deepEqual(O.toolsFor(o.board), [...COMMON, OWN[o.organ]]);
  for (const t of Object.values(OWN)) assert.equal(rules.organs.filter((o) => O.allowed(o.board, t)).length, 1);
});

test('property: boardForIp / identify: only fixture-board IPs and local addresses get in (2000 seeded cases)', () => {
  const r = rng(77);
  const known = Object.entries(boards).map(([n, b]) => [Number(n), b.ip]);
  const locals = ['127.0.0.1', '::1', '192.168.2.21'];
  const strangers = () => `${pick(r, [10, 172, 192, 8, 203])}.${Math.floor(r() * 256)}.${Math.floor(r() * 256)}.${Math.floor(r() * 256)}`;
  for (let i = 0; i < 2000; i++) {
    const kind = Math.floor(r() * 4);
    if (kind === 0) {                       // a board's own IP (sometimes in IPv4-mapped form)
      const [n, ip] = pick(r, known);
      const seen = r() < 0.3 ? '::ffff:' + ip : ip;
      assert.equal(O.boardForIp(seen, boards), n);
      assert.deepEqual(O.identify(seen, boards, locals, undefined), { board: n });
      // a board cannot pose as another with ?board=
      assert.deepEqual(O.identify(seen, boards, locals, String(1 + Math.floor(r() * 7))), { board: n });
    } else if (kind === 1) {                // anyone else: always 403
      let ip = strangers(); if (known.some(([, k]) => k === ip) || locals.includes(ip)) continue;
      assert.equal(O.boardForIp(ip, boards), null);
      assert.equal(O.identify(ip, boards, locals, String(1 + Math.floor(r() * 7))).status, 403);
    } else if (kind === 2) {                // this computer: needs a valid ?board=
      const ip = pick(r, locals);
      const q = pick(r, [undefined, '', '0', '8', 'x', '2.5', '-1']);
      assert.equal(O.identify(ip, boards, locals, q).status, 400);
      const ok = 1 + Math.floor(r() * 7);
      assert.deepEqual(O.identify(ip, boards, locals, String(ok)), { board: ok });
    } else {                                // junk addresses
      const ip = pick(r, [undefined, null, '', ' ', 'abc', '0.0.0.0', '192.168.2.2', '192.168.2.250', '::ffff:', '192.168.2.25.1']);
      assert.equal(O.identify(ip, boards, locals, '2').status, 403);
    }
  }
});

test('mood: known words pass, anything else is refused with the list', () => {
  assert.deepEqual(O.checkMood(' Happy ', MOOD_WORDS), { ok: true, mood: 'happy' });
  for (const bad of ['furious', '', null, undefined, 'happy;ls', '__proto__']) {
    const c = O.checkMood(bad, MOOD_WORDS);
    assert.equal(c.ok, false);
    for (const w of MOOD_WORDS) assert.ok(c.error.includes(w));
  }
});

test('clip: at most 200 characters, whitespace tidied, null safe', () => {
  assert.equal(O.clip('x'.repeat(500)).length, 200);
  assert.equal(O.clip('  a \n b  '), 'a b');
  assert.equal(O.clip(null), '');
  assert.equal(O.clip('abcdef', 3), 'abc');
  assert.equal(O.clampSeconds(500), 60);
  assert.equal(O.clampSeconds('x'), 20);
  assert.equal(O.clampSeconds(0), 20);
  assert.equal(O.clampSeconds(5.4), 5);
});

test('view: missing senses are "not available", never invented', () => {
  const NA = 'not available';
  assert.equal(O.view('feel', null, 2).feel, NA);
  assert.equal(O.view('feel', { senses: { heart: null } }, 2).feel, NA);
  assert.equal(O.view('see', {}, 3).see, NA);
  const l = O.view('listen', { senses: { ears: null }, scene: {} }, 6);
  assert.equal(l.loudness, NA); assert.equal(l.heard, NA); assert.equal(l.tune, NA);
  assert.equal(O.view('lamps', {}, 1).lamps, NA);
  assert.equal(O.view('recall', null, 7).plays, NA);
  assert.equal(O.view('look', null, 5).look, NA);
  const me = O.view('me', null, 4);
  assert.equal(me.organ, 'voice'); assert.equal(me.awake, NA); assert.equal(me.spring, NA);
  // stale sense: values are withheld
  const stale = O.view('feel', { senses: { heart: { fresh: false, winding: true, score: 1, thr: 0.5, mm: 3 } } }, 2);
  assert.equal(stale.winding, NA); assert.equal(stale.mm, NA);
  // a partly filled sense
  const f = O.view('feel', { senses: { heart: { fresh: true, winding: true, score: 0.9, thr: 0.5 } } }, 2);
  assert.equal(f.winding, true); assert.equal(f.score, 0.9); assert.equal(f.threshold, 0.5); assert.equal(f.mm, NA);
  const s = O.view('see', { senses: { light: { fresh: true, level: 12, base: 10, ratio: 1.2, flicker: 0.3, candle: null } } }, 3);
  assert.equal(s.candle, 'unknown'); assert.equal(s.level, 12);
  assert.equal(O.view('feel', null, 2) && O.view('nope', {}, 2), null);
});

test('wavSeconds reads the length of a wav', () => {
  const rate = 22050, n = rate * 2, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8, 'latin1'); b.write('fmt ', 12, 'latin1');
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36, 'latin1'); b.writeUInt32LE(n * 2, 40);
  assert.equal(O.wavSeconds(b), 2);
  assert.equal(O.wavSeconds(Buffer.from('nope')), null);
  assert.equal(O.wavSeconds(null), null);
});

test('g1..g7 agents match serenade.md and expose only their own organs', () => {
  for (const o of rules.organs) {
    const a = JSON.parse(fs.readFileSync(new URL(`../.kiro/agents/g${o.board}.json`, import.meta.url), 'utf8'));
    assert.equal(a.name, `g${o.board}`);
    // Kiro CLI upgrades agent files in place (adds `permissions` + `kiroUpgrade`, may reorder tools): check what matters
    for (const k of ['allowedTools', 'description', 'mcpServers', 'name', 'prompt', 'resources', 'tools']) assert.ok(k in a, k);
    assert.deepEqual(Object.keys(a).filter((k) => !['allowedTools', 'description', 'mcpServers', 'name', 'prompt', 'resources', 'tools', 'permissions', 'kiroUpgrade'].includes(k)), []);
    if (a.permissions) { const mcp = a.permissions.rules.filter((r) => r.capability === 'mcp').flatMap((r) => r.match);
      assert.deepEqual(mcp.sort(), O.toolsFor(o.board).map((t) => 'organs/' + t).sort()); }
    assert.deepEqual(a.mcpServers, { organs: { command: 'node', args: ['kit/host/organs-mcp.cjs'], env: { BOARD: String(o.board), ORGANS_URL: 'http://127.0.0.1:8195' } } });
    const own = O.toolsFor(o.board).map((t) => '@organs/' + t).sort();
    assert.deepEqual(a.tools.slice().sort(), own);
    assert.deepEqual(a.allowedTools.slice().sort(), own);
    assert.ok(a.prompt.includes(`board ${o.board}`) && a.prompt.includes(o.organ) && a.prompt.includes('serenade.md') && a.prompt.includes('measured') && a.prompt.includes('not available'));
  }
});

test('MCP (BOARD=2) lists only common + feel and refuses another organ\'s tool', async () => {
  assert.deepEqual(M.toolList().map((t) => t.name), ['me', 'lamp', 'say', 'note', 'hum', 'feel']);
  const init = await M.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.protocolVersion, '2024-11-05');
  assert.equal(await M.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const r = await M.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'see', arguments: {} } });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /that is light's organ, ask it with note/);
});

// ---- the service, against a fake hub ----
async function withService(hubOpts, fn) {
  const posts = [];
  const hub = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/heart/api/state') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ spring: 0.5, organs: [{ board: 2, organ: 'heart', alive: true }], senses: { heart: { fresh: true, winding: true, score: 0.9, thr: 0.5, mm: 40 }, light: null, ears: null }, scene: { talk: [] } }));
    }
    let s = ''; req.on('data', (d) => { s += d; });
    req.on('end', () => {
      if (hubOpts.no404 !== false && hubOpts.missing) { res.writeHead(404); return res.end(); }
      posts.push({ url: req.url, body: JSON.parse(s || '{}') }); res.writeHead(200); res.end('{}');
    });
  });
  await new Promise((r) => hub.listen(0, '127.0.0.1', r));
  const svc = await D.create({ port: 0, bind: '127.0.0.1', hub: `http://127.0.0.1:${hub.address().port}`, boards, locals: ['127.0.0.1', '::1'] });
  const call = async (path, board, body) => {
    const r = await fetch(`http://127.0.0.1:${svc.port}${path}${path.includes('?') ? '&' : '?'}board=${board}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try { await fn({ call, posts, svc }); } finally { await svc.close(); await new Promise((r) => hub.close(r)); }
}

test('service: own tool works, other organ is 403, reads come from the hub', () => withService({}, async ({ call }) => {
  const f = await call('/feel', 2);
  assert.equal(f.status, 200); assert.equal(f.json.winding, true); assert.equal(f.json.mm, 40);
  const s = await call('/see', 2);
  assert.equal(s.status, 403); assert.match(s.json.error, /that is light's organ, ask it with note/);
  assert.equal((await call('/feel', 3)).status, 403);
  assert.equal((await call('/rm', 2)).status, 404);
  assert.equal((await call('/me', 9)).status, 400);
  assert.equal((await call('/see', 3)).json.see, 'not available');
  assert.deepEqual((await call('/tools', 2)).json.tools, ['me', 'lamp', 'say', 'note', 'hum', 'feel']);
}));

test('service: lamp refuses unknown moods; say is cut at 200; note goes to another organ', () => withService({}, async ({ call, posts }) => {
  const bad = await call('/lamp', 2, { mood: 'furious' });
  assert.equal(bad.status, 400); assert.deepEqual(bad.json.moods, MOOD_WORDS); assert.equal(posts.length, 0);
  const ok = await call('/lamp', 2, { mood: 'calm', seconds: 999 });
  assert.equal(ok.status, 200); assert.deepEqual(posts[0], { url: '/heart/api/mood', body: { organ: 'heart', mood: 'calm', seconds: 60 } });
  const say = await call('/say', 2, { text: 'y'.repeat(500) });
  assert.equal(say.status, 200); assert.equal(posts[1].url, '/heart/api/say'); assert.equal(posts[1].body.text.length, 200);
  assert.deepEqual({ ...posts[1].body, text: 0 }, { text: 0, organ: 'heart', kind: 'say' });
  assert.equal((await call('/note', 2, { organ: 'heart', text: 'hi' })).status, 400);
  assert.equal((await call('/note', 2, { organ: 'toaster', text: 'hi' })).status, 400);
  const n = await call('/note', 2, { organ: 'light', text: 'I feel the key turn.' });
  assert.equal(n.status, 200); assert.deepEqual(posts[2].body, { text: 'I feel the key turn.', organ: 'heart', kind: 'note', to: 'light' });
}));

test('view: real hub shapes (echo is a number, light thr null, ears null)', () => {
  const st = { senses: { heart: { fresh: true, winding: false, aimed: true, echo: 1.95, score: 3.18, thr: 8.65, since: 1796268560856, mm: 107 }, light: { fresh: true, candle: null, level: 0.183, base: 0.16, ratio: 1.15, flicker: 0.104, thr: null, mm: 229 }, ears: null }, plays: 4 };
  const f = O.view('feel', st, 2);
  assert.equal(f.echo, 1.95); assert.equal(f.aimed, true); assert.equal(f.winding, false); assert.equal(f.threshold, 8.65);
  const s = O.view('see', st, 3);
  assert.equal(s.candle, 'unknown'); assert.equal(s.threshold, 'not available'); assert.equal(s.level, 0.183);
  assert.equal(O.view('listen', st, 6).loudness, 'not available');
  assert.equal(O.view('recall', st, 7).plays, 4);
  assert.equal(O.view('feel', { senses: { heart: { fresh: true, echo: true } } }, 2).echo, 'not available');
});

test('service: hum posts to the hub (clamped, default hum/20), refuses bad kind, 503 without a choir', async () => {
  await withService({}, async ({ call, posts }) => {
    for (const b of [1, 2, 3, 4, 5, 6, 7]) assert.equal((await call('/hum', b, {})).status, 200);
    assert.deepEqual(posts[1], { url: '/heart/api/hum', body: { organ: 'heart', seconds: 20, kind: 'hum' } });
    await call('/hum', 2, { seconds: 999, kind: 'ah' });
    assert.deepEqual(posts[7].body, { organ: 'heart', seconds: 60, kind: 'ah' });
    assert.equal((await call('/hum', 2, { kind: 'scream' })).status, 400);
    assert.equal(posts.length, 8);
  });
  await withService({ missing: true }, async ({ call }) => {
    const r = await call('/hum', 2, {});
    assert.equal(r.status, 503); assert.equal(r.json.error, 'the hub has no choir yet');
  });
});

test('service: a hub without the mood/say endpoints answers 503', () => withService({ missing: true }, async ({ call }) => {
  const r = await call('/say', 2, { text: 'hello' });
  assert.equal(r.status, 503); assert.match(r.json.error, /hub has no mood\/say yet/);
}));

test('view listen: real hub shapes and null', () => {
  const NA = 'not available';
  const st = { senses: { ears: { loudness: 0.21, ageS: 2 } }, scene: {
    heard: { at: 1796268560000, rms: 0.2, notes: [57, 60], tonal: true, words: 'hello' },
    tune: { keyName: 'A', mode: 'minor', bpm: 96, extra: 1 },
    talk: [{ who: 'g1', text: 'a' }, { who: 'g2', text: 'b' }, { who: 'g3', text: 'c' }, { who: 'g4', text: 'd' }] } };
  const l = O.view('listen', st, 6);
  assert.equal(l.loudness, 0.21); assert.equal(l.ageS, 2);
  assert.deepEqual(l.heard, { at: 1796268560000, rms: 0.2, notes: [57, 60], tonal: true, words: 'hello' });
  assert.deepEqual(l.tune, { key: 'A minor', bpm: 96 });
  assert.deepEqual(l.talk, [{ who: 'g2', text: 'b' }, { who: 'g3', text: 'c' }, { who: 'g4', text: 'd' }]);
  const n = O.view('listen', { senses: { ears: null }, scene: { heard: null, tune: null, talk: [] } }, 6);
  assert.equal(n.loudness, NA); assert.equal(n.ageS, NA); assert.equal(n.heard, NA); assert.equal(n.tune, NA); assert.equal(n.talk, NA);
  assert.equal(O.view('listen', null, 6).talk, NA);
});

test('view look: real hub shape and null, never invented', () => {
  const NA = 'not available';
  const k = O.view('look', { scene: { look: { at: Date.now() - 7000, text: 'a candle on a table' } } }, 5);
  assert.equal(k.saw, 'a candle on a table');
  assert.ok(k.ageS >= 7 && k.ageS <= 9, 'ageS ' + k.ageS);
  for (const st of [null, {}, { scene: {} }, { scene: { look: null } }, { scene: { look: { at: 1 } } }]) {
    const v = O.view('look', st, 5);
    assert.equal(v.look, NA); assert.equal(v.saw, undefined);
  }
});
