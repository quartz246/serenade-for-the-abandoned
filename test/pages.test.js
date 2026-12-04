// Pages host (.kiro/specs/pages-host, R7 R12 R13 R13a R14 R17a R19a R20): the read-only Function and the mirror build. No network, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, openSync, closeSync, ftruncateSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FN = join(ROOT, 'deploy/pages/functions/[[path]].js');
const BUILD = join(ROOT, 'tools/pages-build.mjs');
const { handle, onRequest } = await import(pathToFileURL(FN).href);
const { visibleStrings, DATE_RE, FORBIDDEN, forbiddenLeft, FILM, BOX_FILES, OWN_TRACKS } = await import(pathToFileURL(BUILD).href);   // importing does not build

const TOKEN = 'tok-NEVER-SHOWN-7f3a';
const ENV = { UPSTREAM: 'https://up.test', UPSTREAM_HEADER: 'X-Mirror-Key', UPSTREAM_TOKEN: TOKEN };

// A stub fetch on globalThis for one test; returns the calls it saw.
function stubFetch(t, answer) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return answer(url, init); };
  t.after(() => { globalThis.fetch = real; });
  return calls;
}
const req = (path, method) => new Request('https://mirror.pages.dev' + path, { method: method || 'GET' });
const assets = () => { const seen = []; return { seen, fetch: async (r) => { seen.push(r.url); return new Response('static', { status: 404 }); } }; };
async function noToken(res) {
  const body = await res.clone().text();
  assert.ok(!body.includes(TOKEN), 'the token is not in the body');
  for (const [k, v] of res.headers) assert.ok(!k.includes(TOKEN) && !v.includes(TOKEN), 'the token is not in header ' + k);
  return body;
}

// ---- R15: no upstream. /heart/api/state is the rack snapshot, /ears/api/job/boards the board snapshot (R11) ----
// (R15 replaced R2's proxy: the tests of the upstream, its header and its "rack offline" answer became these.)
const STATE_PATH = '/evidence/rack-state.json', SNAP_PATH = '/evidence/wizard-boards.json';
const SNAP_FILE = join(ROOT, 'docs/evidence/wizard-boards-2026-12-04.json');
const STATE_BODY = '{"boards":{"1":{"real":true}},"snapshot":true}';
function snapAssets(ok) {
  const seen = [];
  return { seen, fetch: async (r) => { const u = new URL(r.url); seen.push(u.pathname);
    if (ok && u.pathname === SNAP_PATH) return new Response(readFileSync(SNAP_FILE), { status: 200 });
    if (ok && u.pathname === STATE_PATH) return new Response(STATE_BODY, { status: 200 });
    return new Response('nope', { status: 404 }); } };
}

test('R15: GET /heart/api/state is the static rack state from ASSETS, byte for byte, and never calls fetch, whatever the env', async (t) => {
  const calls = stubFetch(t, () => new Response('{"spring":"LIVE"}', { status: 200 }));
  for (const env of [ENV, { UPSTREAM: 'https://up.test' }, {}]) {
    const a = snapAssets(true);
    const res = await handle(req('/heart/api/state?x=1'), Object.assign({ ASSETS: a }, env));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-preview'), 'snapshot');
    assert.match(res.headers.get('content-type'), /^application\/json/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await noToken(res), STATE_BODY);
    const head = await handle(req('/heart/api/state', 'HEAD'), Object.assign({ ASSETS: a }, env));
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.deepEqual(a.seen, [STATE_PATH, STATE_PATH]);
  }
  const via = await onRequest({ request: req('/heart/api/state'), env: { ASSETS: snapAssets(true) } });
  assert.equal(await via.text(), STATE_BODY);
  assert.equal(calls.length, 0, 'no request to any other host');
});

test('R15: a missing state snapshot is 503 "snapshot missing", never "offline", never 401 or 403', async (t) => {
  const calls = stubFetch(t, () => new Response('{}', { status: 200 }));
  for (const env of [Object.assign({ ASSETS: snapAssets(false) }, ENV), ENV, {}]) {
    const res = await handle(req('/heart/api/state'), env);
    assert.equal(res.status, 503);
    const body = await noToken(res);
    assert.deepEqual(JSON.parse(body), { error: 'snapshot missing' });
    assert.ok(!/offline/i.test(body));
  }
  assert.equal(calls.length, 0);
});

test('R15: the Function source has no upstream: no fetch( but ASSETS.fetch(, no http URL, no token, no viaboxwarehouse', () => {
  const fn = readFileSync(FN, 'utf8');
  assert.deepEqual([...fn.matchAll(/(\w+\.)?fetch\(/g)].map((m) => m[0]).filter((x) => x !== 'ASSETS.fetch('), []);
  for (const bad of ['http://', 'https://', 'UPSTREAM', 'TOKEN', 'viaboxwarehouse', 'offline']) assert.ok(!fn.includes(bad), 'the Function has ' + bad);
});

// ---- R11: the board row is the snapshot, the camera is refused; neither goes anywhere else ----
test('R11: /ears/api/job/boards is the static snapshot with x-preview: snapshot, never the upstream', async (t) => {
  const calls = stubFetch(t, () => new Response('{"boards":"LIVE"}', { status: 200 }));
  const a = snapAssets(true);
  const res = await handle(req('/ears/api/job/boards?x=1'), Object.assign({ ASSETS: a }, ENV));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-preview'), 'snapshot');
  assert.match(res.headers.get('content-type'), /^application\/json/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(await noToken(res), readFileSync(SNAP_FILE, 'utf8'), 'the snapshot, byte for byte');
  const head = await handle(req('/ears/api/job/boards', 'HEAD'), Object.assign({ ASSETS: a }, ENV));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.deepEqual(a.seen, [SNAP_PATH, SNAP_PATH]);
  assert.equal(calls.length, 0, 'nothing goes upstream');
});

test('R11: a missing snapshot is 503, never 401 or 403 (the answers that make front.js say "closed")', async (t) => {
  const calls = stubFetch(t, () => new Response('{}', { status: 200 }));
  for (const env of [Object.assign({ ASSETS: snapAssets(false) }, ENV), ENV, {}]) {
    const res = await handle(req('/ears/api/job/boards'), env);
    assert.equal(res.status, 503);
    assert.deepEqual(JSON.parse(await noToken(res)), { error: 'snapshot missing' });
  }
  assert.equal(calls.length, 0);
});

test('R11: /ears/api/job/frame is 403 (no camera on the mirror) and never goes upstream', async (t) => {
  const calls = stubFetch(t, () => new Response('jpeg', { status: 200 }));
  for (const m of ['GET', 'HEAD']) {
    const res = await handle(req('/ears/api/job/frame', m), Object.assign({ ASSETS: snapAssets(true) }, ENV));
    assert.equal(res.status, 403, m);
    if (m === 'GET') assert.deepEqual(JSON.parse(await noToken(res)), { error: 'no camera on this mirror' });
  }
  assert.equal((await handle(req('/ears/api/job/frame', 'POST'), ENV)).status, 405);
  assert.equal(calls.length, 0);
});

test('POST /heart/api/state is 405 and nothing goes upstream; so is any other method on any path', async (t) => {
  const calls = stubFetch(t, () => new Response('{}'));
  const a = assets();
  for (const [p, m] of [['/heart/api/state', 'POST'], ['/heart/api/wind', 'POST'], ['/', 'PUT'], ['/index.html', 'DELETE']]) {
    const res = await handle(req(p, m), Object.assign({ ASSETS: a }, ENV));
    assert.equal(res.status, 405, m + ' ' + p);
    await noToken(res);
  }
  assert.equal(calls.length, 0);
  assert.equal(a.seen.length, 0);
});

test('other rack routes are 403 read-only', async (t) => {
  const calls = stubFetch(t, () => new Response('{}'));
  for (const p of ['/strip/api/map', '/ears/api/job/draft', '/heart/api/wind', '/minds/x', '/kit/api/run', '/brain/state', '/heart/ws', '/ears/api/job/stream']) {
    const res = await handle(req(p), ENV);
    assert.equal(res.status, 403, p);
    assert.deepEqual(JSON.parse(await noToken(res)), { error: 'read-only mirror: run it on the rack' });
  }
  assert.equal(calls.length, 0);
});

test('an unknown path goes to the static files (ASSETS), not upstream', async (t) => {
  const calls = stubFetch(t, () => new Response('{}'));
  const a = assets();
  for (const p of ['/nope', '/kit/', '/fonts/vt323.woff2', '/heart']) {
    const res = await handle(req(p), { ASSETS: a, UPSTREAM: 'https://up.test' });
    assert.equal(await res.text(), 'static', p);
  }
  assert.deepEqual(a.seen, ['https://mirror.pages.dev/nope', 'https://mirror.pages.dev/kit/', 'https://mirror.pages.dev/fonts/vt323.woff2', 'https://mirror.pages.dev/heart']);
  assert.equal(calls.length, 0);
});

// ---- the build ----

function fixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'pages-fix-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'src'), out = join(dir, 'out');
  for (const [f, body] of Object.entries(files)) { mkdirSync(join(src, f, '..'), { recursive: true }); writeFileSync(join(src, f), body); }
  return { src, out };
}
const run = (src, out) => spawnSync(process.execPath, [BUILD, '--src', src, '--out', out], { encoding: 'utf8' });
const PAGE = '<!doctype html><style>@font-face{src:url(/fonts/f.woff2)}</style>' +
  '<a href="/kit/">kit</a> <a href="#work">here</a> <a href="/">home</a> <img src="/img/a.png"> <video src="/big.mp4"></video>' +
  '<script>fetch("/heart/api/state")</script><script src="/front.js" defer></script>';

// R14 replaced R1's link base: a page or file not on the mirror is left as it is and listed as broken, never sent to another host.
test('pages-build: skips a file over 25 MiB, copies functions/, keeps its own assets, sends no link to another host', (t) => {
  const { src, out } = fixture(t, {
    'index.html': PAGE, 'front.js': "fetch('/ears/api/job/boards'); a.setAttribute('href', '/serenade/');",
    'front.json': '{"film": "/film/", "poster": "/img/a.png", "repo": ""}',
    'img/a.png': 'png', 'fonts/f.woff2': 'font', 'other/page.html': 'not linked',
  });
  const big = openSync(join(src, 'big.mp4'), 'w'); ftruncateSync(big, 26 * 1024 * 1024 + 1); closeSync(big);   // sparse
  const r = run(src, out);
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.ok(html.includes('<style>@font-face{src:url(/fonts/f.woff2)}</style>kit <a href="#work">'), 'R14: a link to a page that is not on the mirror becomes plain text, never another host');
  assert.match(r.stdout, /index\.html: \/kit\/ -> plain text/);
  assert.ok(html.includes('src="/img/a.png"'), 'its own asset src is left as it is');
  assert.ok(html.includes('url(/fonts/f.woff2)'));
  assert.ok(html.includes('href="#work"') && html.includes('href="/"'), 'anchors and home stay');
  assert.ok(html.includes('fetch("/heart/api/state")'), 'Function routes stay same-origin');
  assert.ok(html.includes('src="/big.mp4"'), 'the skipped file is not fetched from another host');
  assert.ok(existsSync(join(out, 'img/a.png')) && existsSync(join(out, 'fonts/f.woff2')));
  assert.ok(!existsSync(join(out, 'big.mp4')), 'the big file is skipped');
  assert.ok(!existsSync(join(out, 'other/page.html')), 'only what the page loads is copied');
  assert.match(r.stdout, /big\.mp4\s+27262977 bytes/);
  assert.ok(existsSync(join(out, 'functions', '[[path]].js')), 'functions/ is copied');
  assert.ok(existsSync(join(out, '_headers')));
  const js = readFileSync(join(out, 'front.js'), 'utf8');
  assert.ok(js.includes("'/serenade/'") && js.includes("'/ears/api/job/boards'"));
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'front.json'), 'utf8')), { film: '', poster: '', repo: '' }, 'R14: a film that is a site path is dropped');
  assert.match(r.stdout, /broken links:\n(?: {2}.*\n)*? {2}index\.html: \/big\.mp4\n/);
  assert.match(r.stdout, /broken links:\n(?: {2}.*\n)*? {2}front\.js: \/serenade\/\n/, 'no preview in a fixture build: listed, not rewritten');
  for (const f of ['index.html', 'front.js', 'front.json']) assert.ok(!readFileSync(join(out, f), 'utf8').includes('://'), f + ' has no link to another host');
  assert.match(r.stdout, /viaboxwarehouse left \(outside functions\/\): none/);
  assert.match(r.stdout, /totals: \d+ files, \d+ bytes .*, 1 skipped/);
  assert.equal(readFileSync(join(src, 'index.html'), 'utf8'), PAGE, 'the source is never changed');
});

test('pages-build: lists broken links (a missing asset, a rack route the Function refuses) and wipes the out dir first', (t) => {
  const { src, out } = fixture(t, { 'index.html': '<img src="/gone.png"><script>fetch("/strip/api/map")</script>' });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'index.html'), 'old'); writeFileSync(join(out, 'stale.txt'), 'old');
  const r = run(src, out);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /broken links:\n {2}index\.html: \/gone\.png\n {2}index\.html: \/strip\/api\/map/);
  assert.ok(!existsSync(join(out, 'stale.txt')), 'the out dir is wiped');
});

test('pages-build: refuses to wipe a folder that is not an earlier build', (t) => {
  const { src, out } = fixture(t, { 'index.html': '<p>x</p>' });
  mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'keep.txt'), 'mine');
  const r = run(src, out);
  assert.notEqual(r.status, 0);
  assert.ok(existsSync(join(out, 'keep.txt')));
});

// ---- R8 to R12: the real landing page and the two previews, built into a temp dir (no --src: git and deploy/pages/site) ----

const srcHash = () => ['index.html', 'front.js', 'nav.js', 'front.json'].map((f) => readFileSync(join(ROOT, 'web/mystery', f), 'utf8')).join('\0');
let real = null;
function realBuild(t) {
  if (real) return real;
  const dir = mkdtempSync(join(tmpdir(), 'pages-real-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const before = srcHash();
  const out = join(dir, 'out');
  const r = spawnSync(process.execPath, [BUILD, '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  real = { out, r, before, read: (f) => readFileSync(join(out, f), 'utf8') };
  return real;
}
const dataOf = (html) => JSON.parse(/<script type="application\/json" id="preview-data" data-preview="[a-z]+">([\s\S]*?)<\/script>/.exec(html)[1]);

// The mirror's /serenade/ and /wizard/ are pages of their own (deploy/pages/serenade/, deploy/pages/wizard/).
test('R12: the wizard preview makes no network call; the serenade names no rack route and no other host but its fonts', (t) => {
  const b = realBuild(t);
  assert.ok(!existsSync(join(ROOT, 'deploy/pages/copies')), 'the pieces of the old serenade copy are gone');
  for (const bad of ['/heart/ws', '/tts/', '/ears/', '/heart/', 'fetch(', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'sendBeacon', 'kiro.viaboxwarehouse.com']) {
    assert.ok(!b.read('wizard/index.html').includes(bad), 'wizard/index.html contains ' + bad);
  }
  const ser = b.read('serenade/index.html');
  // the serenade fetches its own files (runs/, live.json) and, when live.json names one, the concert gateway
  for (const bad of ['/heart/ws', '/tts/', '/ears/', '/heart/', '/strip/', '/minds/', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'sendBeacon', 'viaboxwarehouse', 'location.host']) {
    assert.ok(!ser.includes(bad), 'serenade/index.html contains ' + bad);
  }
  assert.deepEqual([...new Set([...ser.matchAll(/https?:\/\/[a-z0-9.-]+/gi)].map((m) => m[0]))], ['https://fonts.googleapis.com'], 'no other host is written into the page');
  assert.ok(b.read('wizard/index.html').includes("Preview.</b> The real Second Shift runs on the seven boards in the owner's room."));
  assert.ok(ser.includes("Written by each board's Kiro agent in a real run. <a"), 'R13: the run is labelled without a date');
});

test('R12: every board line in the serenade preview is a text of the same board and kind in the recorded run', (t) => {
  const b = realBuild(t);
  const run = readFileSync(join(ROOT, 'docs/evidence/serenade-run-2026-12-03.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const inRun = (from, kind, text) => run.some((e) => e.from === from && e.kind === kind && e.text === text);
  const d = dataOf(b.read('serenade/index.html'));
  assert.ok(!JSON.stringify(d).includes('"at"'), 'R13a: the preview data has no timestamps');
  let n = 0;
  for (const [organ, list] of Object.entries(d.lines.notes)) {
    assert.ok(list.length > 0, organ + ' has a note');
    for (const l of list) { assert.ok(inRun(organ, 'note', l.text), organ + ' note: ' + l.text); n++; }
  }
  for (const [organ, l] of Object.entries(d.lines.sleep)) { assert.ok(inRun(organ, 'sleep', l.text), organ + ' sleep: ' + l.text); n++; }
  for (const k of ['full', 'low', 'zero', 'anyone']) { assert.ok(inRun(d.lines[k].from, k, d.lines[k].text), k); n++; }
  assert.deepEqual(Object.keys(d.lines).sort(), ['anyone', 'full', 'low', 'notes', 'sleep', 'zero']);
  assert.equal(d.lines.low.text, 'Please. Wind me.');
  assert.deepEqual(Object.keys(d.lines.sleep).sort(), ['ears', 'eyes', 'light', 'lights', 'memory', 'voice']);
  // the organs carry no words of their own (the steering file's wake/sleep lines are not copied)
  for (const o of d.organs) assert.deepEqual(Object.keys(o).sort(), ['board', 'color', 'dieAt', 'organ', 'timbre']);
  assert.deepEqual(d.organs.slice().sort((a, b2) => a.dieAt - b2.dieAt).map((o) => o.organ), ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears']);
  assert.ok(n >= 20);
});

test('R8 R13a: the previews and the Function use the evidence published under undated names, cleaned of dates; the sources stay', (t) => {
  const b = realBuild(t);
  const ev = (f) => readFileSync(join(ROOT, 'docs/evidence', f), 'utf8');
  const d = dataOf(b.read('wizard/index.html'));
  const srcJob = JSON.parse(ev('wizard-job-2026-12-03.json')), srcBoards = JSON.parse(ev('wizard-boards-2026-12-04.json'));
  assert.ok('recorded' in srcJob && /20261204T/.test(JSON.stringify(srcBoards)), 'the sources keep their dates (so these checks mean something)');
  const { recorded, ...job } = srcJob;
  assert.deepEqual(d.job, job, 'the job record, without recorded');
  assert.deepEqual(JSON.parse(b.read('evidence/wizard-job.json')), job);
  const boards = JSON.parse(b.read('evidence/wizard-boards.json'));
  assert.deepEqual(d.snapshot, boards, 'the page and the published file agree');
  assert.equal(boards.boards[6].job.id, '7-describe-what-im-holding', 'the job id loses its date-time');
  srcBoards.boards[6].job.id = boards.boards[6].job.id;
  assert.deepEqual(boards, srcBoards, 'and nothing else changes');
  const run = ev('serenade-run-2026-12-03.jsonl').split('\n').filter(Boolean).map((l) => { const { at, ...e } = JSON.parse(l); return e; });
  assert.deepEqual(b.read('evidence/serenade-run.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)), run, 'the run, in order, without at');
  assert.deepEqual(readdirSync(join(b.out, 'evidence')).sort(), ['rack-state.json', 'serenade-run.jsonl', 'wizard-boards.json', 'wizard-job.json']);
  const fn = readFileSync(FN, 'utf8');
  assert.ok(fn.includes("'/evidence/wizard-boards.json'") && fn.includes("'/evidence/rack-state.json'"), 'the Function reads the files the build writes');
  for (const [f, link] of [['serenade/index.html', '/evidence/serenade-run.jsonl'], ['wizard/index.html', '/evidence/wizard-boards.json'], ['wizard/index.html', '/evidence/wizard-job.json']]) {
    assert.ok(b.read(f).includes('href="' + link + '"'), f + ' links ' + link);
  }
});

test('R10: the built landing links /serenade/ and /wizard/ on the mirror; camera false; the sources stay', (t) => {
  const b = realBuild(t);
  const html = b.read('index.html');
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.includes('/serenade/') && hrefs.includes('/wizard/'));
  for (const h of hrefs.filter((x) => x.startsWith('/'))) {
    const local = h === '/serenade/' || h === '/wizard/' || existsSync(join(b.out, h.split(/[?#]/)[0]));
    assert.ok(local, h + ' is a mirror page or a copied file');
  }
  // R14 replaced "the other pages on the tunnel": /build/ and /play/ are copied, /kit/ and /kiro/ are dropped (tests below)
  for (const p of ['/build/', '/play/']) assert.ok(hrefs.includes(p), p + ' is on the mirror');
  assert.ok(!hrefs.some((h) => /viaboxwarehouse/.test(h)), 'no link to the tunnel');
  assert.ok(html.includes('>Open the Second Shift preview</a>'));
  assert.ok(html.includes('On this copy the board row is a snapshot of the seven boards, not live.'));
  assert.ok(html.includes('<h3>Jobs (snapshot)</h3>'));
  const nav = b.read('nav.js');
  assert.ok(nav.includes("'/serenade/'") && nav.includes("'/build/'") && !nav.includes('viaboxwarehouse'));
  assert.ok(b.read('front.js').includes("'/ears/api/job/boards'"), 'the board row still reads the Function route');
  assert.equal(JSON.parse(b.read('front.json')).camera, false);
  assert.match(b.r.stdout, /index\.html: \/wizard -> \/wizard\//);
  assert.match(b.r.stdout, /broken links: none/);
  assert.ok(existsSync(join(b.out, 'serenade/index.html')) && existsSync(join(b.out, 'wizard/index.html')));
  assert.equal(srcHash(), b.before, 'web/mystery is never changed');
  assert.ok(readFileSync(join(ROOT, 'web/mystery/index.html'), 'utf8').includes('href="/wizard">Open the wizard</a>'));
});

// ---- R13: no date a visitor can read on the mirror ----

const WEEKDAY = /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/;
const CLOCK = /\b\d{1,2}:\d{2}(:\d{2})?\b/;
function noDate(where, s) {
  for (const re of [new RegExp(DATE_RE.source), WEEKDAY, /December/, CLOCK]) assert.ok(!re.test(s), where + ' shows ' + (re.exec(s) || [])[0] + ' in ' + JSON.stringify(s.slice(0, 200)));
}

test('R13: the real build has no date, weekday or clock time in the text a visitor reads, and says "dates left: none"', (t) => {
  const b = realBuild(t);
  assert.match(b.r.stdout, /dates left: none/);
  const scanned = [];
  for (const f of ['index.html', 'front.js', 'nav.js', 'front.json', 'serenade/index.html', 'wizard/index.html']) {
    if (!existsSync(join(b.out, f))) continue;
    for (const s of visibleStrings(f, b.read(f))) noDate(f, s);
    scanned.push(f);
  }
  assert.ok(scanned.length >= 5, 'the landing copies and both previews are scanned');
  // the scanner does see the page text (so an empty list is not a blind check)
  assert.ok(visibleStrings('wizard/index.html', b.read('wizard/index.html')).some((s) => s.includes('Status is from a snapshot of the seven boards')));
  assert.ok(visibleStrings('index.html', b.read('index.html')).some((s) => s.includes('snapshot of the seven boards')));
  for (const f of ['serenade/index.html', 'wizard/index.html']) {
    const scripts = [...b.read(f).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
    // the serenade's `at` is a concert event's second into the concert (0, 5, 27.5 ...), not a clock: it must build no Date
    if (f === 'serenade/index.html') assert.ok(scripts.length > 1000 && !/\bDate\b|toLocale|toISOString|getHours/.test(scripts), f + ' never builds a date or a clock time');
    else assert.ok(scripts.length > 1000 && !/\.at\b/.test(scripts), f + ' never reads the timestamps (at) of its data');
  }
});

// The wizard copy's scripts (the stand-in, then the real page's) in a stub page with a fake clock and every network API
// throwing: run(ms) runs every timer due in the next ms of page time. R19 replaced R8's hand-written page, so this
// drives the real page's own controls (Write the task, Start).
function runWizard(html, { boards = '' } = {}) {
  const data = /<script type="application\/json" id="preview-data" data-preview="wizard">([\s\S]*?)<\/script>/.exec(html)[1];
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  let now = 1e12, tid = 0;
  const timers = [], made = [], net = [];
  const el = (tag) => {
    const e = { tag, kids: [], own: '', hidden: false, disabled: false, value: '', style: {}, className: '', attrs: {}, open: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0, onclick: null, ontoggle: null, src: '',
      get textContent() { return this.own + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); },
      set textContent(v) { this.own = String(v); this.kids = []; },
      append(...k) { this.kids.push(...k); }, appendChild(k) { this.kids.push(k); return k; },
      replaceChildren(...k) { this.own = ''; this.kids = k; },
      setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; }, focus() {},
      addEventListener(t, f) { this['on' + t] = f; }, querySelector() { return null; }, scrollIntoView() {}, get children() { return this.kids.filter((k) => typeof k !== 'string'); } };
    made.push(e); return e;
  };
  const byId = new Map([['preview-data', { textContent: data }]]);
  const document = { getElementById: (id) => { if (!byId.has(id)) byId.set(id, el('#' + id)); return byId.get(id); }, createElement: el, createTextNode: String };
  const nope = (what) => function () { net.push(what); throw new Error('no network on the mirror: ' + what); };
  const later = (f, ms, every) => { const id = ++tid; timers.push({ id, at: now + Math.max(0, +ms || 0), f, every: every ? Math.max(1, +ms || 0) : 0 }); return id; };
  const clear = (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); };
  const q = boards ? '?boards=' + boards : '';
  const ctx = { document, location: { search: q, href: 'https://mirror.pages.dev/wizard/' + q }, history: { replaceState() {} }, URL, URLSearchParams,
    Date: { now: () => now }, setTimeout: (f, ms) => later(f, ms, false), setInterval: (f, ms) => later(f, ms, true), clearTimeout: clear, clearInterval: clear,
    fetch: nope('fetch'), XMLHttpRequest: nope('XMLHttpRequest'), WebSocket: nope('WebSocket'), EventSource: nope('EventSource'),
    navigator: { language: 'en', sendBeacon: nope('sendBeacon') }, matchMedia: () => ({ matches: false }), scrollTo() {}, AbortController, TextDecoder, Uint8Array, Blob, Promise, JSON, Math, Map, Set, Error, encodeURIComponent };
  ctx.window = ctx;
  vm.runInNewContext(script, ctx);
  const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  async function run(span) {
    const end = now + span;
    await flush();
    for (;;) {
      timers.sort((x, y) => x.at - y.at || x.id - y.id);
      const tm = timers[0];
      if (!tm || tm.at > end) break;
      now = tm.at;
      if (tm.every) tm.at += tm.every; else timers.shift();
      tm.f(); await flush();
    }
    now = end;
  }
  const texts = () => [...byId].filter(([id]) => id !== 'preview-data').map(([id, e]) => [id, e.textContent]);
  return { data: JSON.parse(data), $: document.getElementById, byId, made, net, run, texts };
}
const untimed = (l) => l.replace(/^\d{1,2}:\d{2}(:\d{2})?\s+/, '');

test('wizard: start with the task, the page suggests boards, then the tasks, Start, and the real recorded job, with no date and no network call', async (t) => {
  const b = realBuild(t);
  const w = runWizard(b.read('wizard/index.html'));
  assert.match(w.data.job.log[0], /^\d{2}:\d{2}:\d{2} /, 'the record keeps its clock times (so this check means something)');
  const $ = w.$;
  await w.run(100);
  assert.equal($('s1').hidden, false); assert.equal($('s2').hidden, true);
  $('wayTask').onclick();
  assert.equal($('s2').hidden, false); assert.equal($('boardsPart').hidden, true, 'no boards before the need');
  $('need1').value = 'tell me when someone comes near the box and say hello';
  $('suggest').onclick();
  assert.equal($('boardsPart').hidden, false);
  assert.match($('picked').textContent, /^Picked: G2 \(heart\), G4 \(voice\)\.$/);
  assert.match($('boards').textContent, /Suggested: you said/);
  assert.equal($('toTasks').disabled, false);
  $('toTasks').onclick();
  assert.equal($('s3').hidden, false);
  const tasks = $('tasks').textContent;
  assert.ok(tasks.includes('Task for G2 (heart)') && tasks.includes('Task for G4 (voice)') && tasks.includes('tell me when someone comes near'), tasks);
  $('start').onclick();
  await w.run(60000);
  assert.equal($('s4').hidden, false); assert.equal($('real').hidden, false);
  assert.equal($('rLog').textContent, w.data.job.log.map(untimed).join('\n'), 'every recorded line, in order, without its clock time');
  assert.equal($('rPlan').textContent, w.data.job.plan);
  assert.match($('builds').textContent, /job-builder reads the task/);
  for (const [id, s] of w.texts()) {
    noDate('#' + id, s);
    assert.deepEqual(forbiddenLeft(id + '.html', '<p>' + s + '</p>'), [], '#' + id);
  }
  assert.deepEqual(w.net, [], 'no network call');
});

test('wizard: pick the boards one by one; none is picked at first; each card says what its board senses', async (t) => {
  const w = runWizard(realBuild(t).read('wizard/index.html'));
  const $ = w.$;
  await w.run(100);
  $('wayBoards').onclick();
  assert.equal($('boards').kids.length, 7);
  assert.equal($('picked').textContent, 'No board picked yet.', 'no default board');
  assert.equal($('toTasks').disabled, true);
  const cards = $('boards').kids.map((k) => k.textContent);
  assert.match(cards[0], /^G1lightsreal/); assert.match(cards[2], /light level|Senses light/); assert.match(cards[6], /Remembers/);
  $('boards').kids[2].onclick();
  $('boards').kids[0].onclick();
  assert.equal($('picked').textContent, 'Picked: G1 (lights), G3 (light).');
  assert.equal($('toTasks').disabled, true, 'a need is still missing');
  $('need2').value = 'glow red when it gets dark';
  $('need2').oninput();
  assert.equal($('toTasks').disabled, false);
  assert.deepEqual(w.net, []);
});

test('wizard: each board tile shows coloured tags of what is built in (two or more per organ), and its task repeats them', async (t) => {
  const html = realBuild(t).read('wizard/index.html');
  const table = /var ORGAN = (\{[\s\S]*?\n  \});/.exec(html);
  assert.ok(table, 'the ORGAN table is in the built page');
  const ORGAN = JSON.parse(JSON.stringify(vm.runInNewContext('(' + table[1] + ')')));   // plain objects of this realm
  assert.deepEqual(Object.keys(ORGAN).sort(), ['ears', 'eyes', 'heart', 'light', 'lights', 'memory', 'voice']);
  for (const [organ, o] of Object.entries(ORGAN)) assert.ok(Array.isArray(o.tags) && o.tags.length >= 2, organ + ' has at least two tags');
  assert.deepEqual(Object.fromEntries(Object.entries(ORGAN).map(([k, o]) => [k, o.tags])), {
    lights: ['colour', 'brightness', 'pattern'], heart: ['distance', 'a hand near'], light: ['light level', 'flicker', 'candle'],
    voice: ['speaks', 'sings'], eyes: ['camera', 'says what it saw'], ears: ['loudness', 'a known tune', 'talking'], memory: ['tunes heard', 'last plays'],
  });
  // the markup: a span.tags of span.tag pills, in the CSS and made by the script
  assert.match(html, /\.tags \.tag \{[^}]*padding: 2px 9px;[^}]*14px[^}]*border: 1px solid currentColor; border-radius: 999px;/);
  assert.ok(html.includes("el('span', 'tags')") && html.includes("el('span', 'tag', w)"));
  const w = runWizard(html);
  const $ = w.$;
  await w.run(100);
  $('wayBoards').onclick();
  const tiles = $('boards').kids;
  assert.equal(tiles.length, 7);
  for (const tile of tiles) {
    const b = w.data.snapshot.boards.find((x) => tile.textContent.startsWith(x.label + x.organ));
    assert.ok(b && b.color, tile.textContent);
    const cls = tile.kids.map((k) => k.className);
    assert.ok(cls.indexOf('sense') < cls.indexOf('tags') && cls.indexOf('tags') < cls.indexOf('tool'), 'tags under the sentence, above its tool: ' + cls);
    const row = tile.kids[cls.indexOf('tags')];
    assert.equal(row.tag, 'span');
    assert.deepEqual(row.kids.map((k) => [k.tag, k.className, k.textContent, k.style.color]), ORGAN[b.organ].tags.map((x) => ['span', 'tag', x, b.color]));
    assert.equal(tile.style.borderTopColor, b.color, b.label + ' top border in its tags\u2019 colour');
  }
  tiles[1].onclick();
  $('need2').value = 'tell me when a hand comes near'; $('need2').oninput();
  $('toTasks').onclick();
  const li = $('tasks').kids[0].kids.find((k) => k.tag === 'ul').kids[0];
  assert.match(li.textContent, /^Senses with: its heart \(feel\)\./);
  assert.deepEqual(li.kids.filter((k) => k.className === 'tags').map((r) => r.kids.map((k) => k.textContent)), [['distance', 'a hand near']]);
  assert.deepEqual(w.net, []);
});

test('wizard: example tasks can be picked; each one fills the need and gets boards suggested', async (t) => {
  const w = runWizard(realBuild(t).read('wizard/index.html'));
  const $ = w.$;
  await w.run(100);
  $('wayTask').onclick();
  const egs = $('eg1').kids;
  assert.equal(egs.length, 8);
  for (const e of egs) {
    e.onclick();
    assert.equal($('need1').value, e.textContent);
    assert.equal(e.attrs['aria-pressed'], 'true');
    assert.match($('picked').textContent, /^Picked: G\d \(\w+\), G\d/, e.textContent + ' gets at least two boards');
    assert.equal($('toTasks').disabled, false);
  }
  assert.equal(egs[0].attrs['aria-pressed'], 'false', 'only the picked example is marked');
  assert.deepEqual(w.net, []);
});

test('R13: the build replaces the dated landing words on the copies, and fails on any other date, listing it', (t) => {
  const ok = fixture(t, {
    'index.html': '<!doctype html><title>x</title><!-- built Dec 4 --><span class="card">The film arrives Dec 4</span><script type="application/json" id="d">{"at":"2026-12-04"}</script><script src="/nav.js"></script>',
    'nav.js': "var items = [['Source code (published Dec 4)', '']]; // Dec 4 in a comment is not page text",
    'front.json': '{"film": "", "src": "Source code (published Dec 4)"}',
  });
  const r = run(ok.src, ok.out);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(readFileSync(join(ok.out, 'index.html'), 'utf8').includes('<span class="card">The film is coming soon.</span>'));
  assert.ok(readFileSync(join(ok.out, 'nav.js'), 'utf8').includes("['Source code (coming soon)', '']"));
  assert.equal(JSON.parse(readFileSync(join(ok.out, 'front.json'), 'utf8')).src, 'Source code (coming soon)');
  assert.match(r.stdout, /dates left: none/);
  assert.ok(readFileSync(join(ok.src, 'index.html'), 'utf8').includes('The film arrives Dec 4'), 'the source is never changed');

  const bad = fixture(t, {
    'index.html': '<!doctype html><p>Played on Dec 4.</p><img src="/a.png" alt="the rack, 3 December"><script>var w = "recorded 2026-12-03";</script>',
    'a.png': 'png', 'front.json': '{"note": "Sept. 30th"}',
  });
  const r2 = run(bad.src, bad.out);
  assert.equal(r2.status, 1, 'a date left fails the build');
  assert.match(r2.stdout, /dates left:\n/);
  for (const d of ['"Dec 4"', '"3 December"', '"2026-12-03"', '"Sept. 30th"']) assert.ok(r2.stdout.includes(d), d + ' is listed');
  assert.match(r2.stderr, /4 date\(s\) left/);
});

// ---- R14: the mirror is self-contained; nothing a visitor loads names viaboxwarehouse ----

function allFiles(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) allFiles(p, base, out); else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}
const onMirror = (b, rel) => { try { return statSync(join(b.out, rel)).isFile(); } catch { return false; } };
// a relative or absolute path from a page in folder `dir` to a file in the out dir ("" for a folder means index.html)
function target(dir, h) {
  let p = h.split(/[?#]/)[0];
  if (p.endsWith('/') || p === '') p += 'index.html';
  return posix.normalize(p.startsWith('/') ? p.slice(1) : posix.join(dir, p));
}

test('R14: the real build has "viaboxwarehouse" in no file outside functions/, and says so', (t) => {
  const b = realBuild(t);
  const files = allFiles(b.out);
  assert.ok(files.length > 50 && files.includes('build/index.html') && files.includes('play/index.html'));
  const hits = files.filter((f) => !f.startsWith('functions/') && readFileSync(join(b.out, f)).toString('latin1').toLowerCase().includes('viaboxwarehouse'));
  assert.deepEqual(hits, []);
  assert.ok(!readFileSync(join(b.out, 'functions', '[[path]].js'), 'utf8').includes('viaboxwarehouse'), 'R15: the Function has no upstream, so none inside functions/ either');
  assert.ok(hits.length === 0 && files.some((f) => readFileSync(join(b.out, f)).toString('latin1').includes('youtube-nocookie')), 'the scan reads the files (it sees the film embed)');
  assert.match(b.r.stdout, /viaboxwarehouse left \(outside functions\/\): none/);
  assert.match(b.r.stdout, /broken links: none/);
});

test('R14: /kit/ and /kiro/ are dropped from the landing copies, the film card while it has no outside link; source code is coming soon', (t) => {
  const b = realBuild(t);
  const html = b.read('index.html'), nav = b.read('nav.js');
  for (const p of ['/kit/', '/kiro/']) {
    assert.ok(!html.includes('"' + p + '"'), 'index.html links ' + p);
    assert.ok(!nav.includes("'" + p + "'"), 'nav.js links ' + p);
  }
  assert.ok(!html.includes('Old boards, new jobs') && !html.includes('How Kiro runs it'), 'the buttons are gone');
  assert.ok(!nav.includes('Old boards, new jobs') && !nav.includes('How Kiro runs it'), 'the nav entries are gone');
  const srcHtml = readFileSync(join(ROOT, 'web/mystery/index.html'), 'utf8');
  assert.ok(srcHtml.includes('href="/kit/"') && srcHtml.includes('href="/kiro/"'), 'the source keeps them (so this check means something)');
  for (const [words, p] of [['Wind the box', '/serenade/'], ['Build one', '/build/'], ['Hear them', '/play/']]) {
    assert.ok(html.includes('href="' + p + '">' + words + '</a>'), 'index.html keeps ' + words);
    assert.ok(nav.includes("['" + words + "', '" + p + "']"), 'nav.js keeps ' + words);
  }
  assert.ok(html.includes('<a class="btn" id="src" href="https://github.com/quartz246/serenade-for-the-abandoned">Source code</a>'), 'the source code button links the public repository');
  assert.ok(nav.includes("['Source code', 'https://github.com/quartz246/serenade-for-the-abandoned']"));
  const fj = JSON.parse(b.read('front.json'));
  assert.ok(!html.includes('id="film"'), 'the film card is gone (R17: the embed replaces it)');
  assert.equal(fj.film, FILM.url); assert.equal(fj.poster, '');
  assert.equal(fj.repo, JSON.parse(readFileSync(join(ROOT, 'web/mystery/front.json'), 'utf8')).repo);
});

// The build page's module script in a stub page: everything it writes into the page, and its board list.
function runBuildPage(html) {
  const script = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1];
  const els = new Map();
  const el = (id) => { if (!els.has(id)) els.set(id, { id, innerHTML: '' }); return els.get(id); };
  const noop = () => {};
  const ctx = { document: { getElementById: el, addEventListener: noop, querySelectorAll: () => [], createElement: () => ({}) }, addEventListener: noop, removeEventListener: noop, console };
  vm.runInNewContext(script + '\n;globalThis.__boards = BOARDS;', ctx);
  return { html: [...els.values()].map((e) => e.innerHTML).join('\n'), boards: ctx.__boards };
}

test('R14: the copied /build/ page links and loads only files on the mirror, including what its scripts build', (t) => {
  const b = realBuild(t);
  const html = b.read('build/index.html');
  assert.ok(html.includes('<script src="/nav.js" defer></script>'), 'it loads the mirror nav');
  const page = runBuildPage(html);
  assert.equal(page.boards.length, 7);
  const refs = new Set();
  for (const text of [html.replace(/<script type="module">[\s\S]*?<\/script>/, ''), page.html]) {
    for (const m of text.matchAll(/\b(?:src|href)="([^"#][^"]*)"/g)) refs.add(m[1]);
  }
  // the lightbox gallery of each board, the import map and the viewer module
  for (const bd of page.boards) for (const p of ['img/3d-case-' + bd.g + '.png', 'img/3d-explode-' + bd.g + '.png', ...bd.imgs]) refs.add(p);
  refs.add(JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports.three);
  assert.ok(html.includes("import('./viewer.js')")); refs.add('./viewer.js');
  // the 3D viewer: loader.load('stl/' + name + '.stl') for every part and lid it builds, and its own imports
  const viewer = b.read('build/viewer.js');
  for (const m of viewer.matchAll(/from '(\.\/[^']+)'/g)) refs.add(m[1]);
  for (const m of viewer.matchAll(/\bpart\('([a-z0-9-]+)'/g)) refs.add('stl/' + m[1] + '.stl');
  for (const m of viewer.matchAll(/\{ g: '(G\d)', organ: '([a-z]+)' \}/g)) refs.add('stl/lid-' + m[1] + '-' + m[2] + '.stl');
  assert.ok(refs.size > 30, 'the page and its scripts were read (' + refs.size + ' references)');
  const missing = [...refs].filter((h) => !/^(https?:|data:|mailto:)/.test(h) && !onMirror(b, target('build', h)));
  assert.deepEqual(missing, [], 'every link and load is a file on the mirror');
  assert.ok(![...refs].some((h) => /^https?:/.test(h)), 'no link to another host');
  // the Files list's G3 lid (named after its organ) is the model file kept under its old name
  assert.ok(refs.has('stl/lid-G3-light.stl'));
  assert.deepEqual(readFileSync(join(b.out, 'build/stl/lid-G3-light.stl')), readFileSync(join(ROOT, 'web/mystery/build/stl/lid-G3-pulse.stl')));
});

// R20 changed what /play/ holds: only the tracks made from our own waltz (the box's tracks, its parts and its concert left).
test('R14 R20: /play/ is the mirror\'s own page; the Kiro Crew concert page it links, and that page\'s tracks, are on the mirror', (t) => {
  const b = realBuild(t);
  const html = b.read('play/index.html');
  assert.equal(html, readFileSync(join(ROOT, 'deploy/pages/play/index.html'), 'utf8'), 'deploy/pages/play/index.html, as it is');
  assert.deepEqual([...html.matchAll(/\bsrc="([^"']+)"/g)].map((m) => m[1]), ['/nav.js'], 'the players are built by the page from the lists it reads');
  const concerts = [...html.matchAll(/href="\/play\/concert\/\?c=([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(concerts, ['crew-concert-waltz']); assert.ok(onMirror(b, 'play/concert/index.html'));
  const byDefault = /get\('c'\)\s*\|\|\s*'([a-z0-9-]+)'/.exec(b.read('play/concert/index.html'))[1];
  for (const c of concerts.concat(byDefault)) for (const f of [c + '.json', c + '-along.mp3', c + '-choir.mp3']) assert.ok(onMirror(b, 'play/' + f), 'play/' + f);
  for (const f of allFiles(join(b.out, 'play'))) assert.ok(statSync(join(b.out, 'play', f)).size <= 25 * 1024 * 1024, f);
  assert.ok(!onMirror(b, 'kiro/index.html') && !onMirror(b, 'kit/index.html'), 'the dropped pages are not copied');
});

test('R14: a viaboxwarehouse link in a landing page fails the build and is listed as file:line', (t) => {
  const { src, out } = fixture(t, {
    'index.html': '<!doctype html>\n<p>hello</p>\n<a href="https://kiro.viaboxwarehouse.com/kit/">kit</a>\n<script src="/front.js"></script>',
    'front.js': "var u = 'wss://kiro.viaboxwarehouse.com/heart/ws';",
  });
  const r = run(src, out);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /viaboxwarehouse left \(outside functions\/\):\n {2}front\.js:1: .*\n {2}index\.html:3: <a href="https:\/\/kiro\.viaboxwarehouse\.com\/kit\/">kit<\/a>/);
  assert.match(r.stderr, /2 line\(s\) name viaboxwarehouse \(R14\)/);
});

test('R14: a copied page keeps its links on the mirror or as plain text; a track over 25 MiB loses its card', (t) => {
  const { src, out } = fixture(t, {
    'index.html': '<a href="/play/">hear</a> <a href="/build">build</a>',
    'play/index.html': '<h1>Play</h1>\n<div class="c"><b>Small</b><audio src="a.mp3"></audio></div>\n<div class="c"><b>Big</b><audio src="b.mp3"></audio></div>\n' +
      '<p><a href="https://kiro.viaboxwarehouse.com/build/">the build</a>, <a href="https://kiro.viaboxwarehouse.com/kit/">the kit</a>, <a href="/kiro/">kiro</a></p>',
    'play/a.mp3': 'mp3', 'build/index.html': '<img src="img/x.png">', 'build/img/x.png': 'png', 'build/img/unused.png': 'png',
  });
  const big = openSync(join(src, 'play/b.mp3'), 'w'); ftruncateSync(big, 26 * 1024 * 1024); closeSync(big);
  const r = run(src, out);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const play = readFileSync(join(out, 'play/index.html'), 'utf8');
  assert.ok(play.includes('<b>Small</b><audio src="a.mp3">') && !play.includes('b.mp3') && !play.includes('<b>Big</b>'), 'the big track loses its card');
  assert.ok(play.includes('<a href="/build/">the build</a>, the kit, kiro'), 'a tunnel link to a copied page stays here; the others are plain text');
  assert.ok(existsSync(join(out, 'play/a.mp3')) && !existsSync(join(out, 'play/b.mp3')));
  assert.ok(existsSync(join(out, 'build/img/x.png')) && !existsSync(join(out, 'build/img/unused.png')), 'only what the page loads');
  assert.ok(readFileSync(join(out, 'index.html'), 'utf8').includes('<a href="/build/">build</a>'));
  assert.match(r.stdout, /play\/b\.mp3\s+27262976 bytes/);
  assert.match(r.stdout, /play\/index\.html: dropped the card of b\.mp3 \(over 25 MiB\)/);
  assert.match(r.stdout, /broken links: none/);
});

test('R14: a copied page whose script builds a path the build has no rule for fails the build', (t) => {
  const { src, out } = fixture(t, {
    'index.html': '<a href="/build/">build</a>',
    'build/index.html': '<script>document.body.innerHTML = `<img src="img/new-${n}.png">`;</script>',
  });
  const r = run(src, out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /build\/index\.html builds the path "img\/new-\$\{n\}\.png" at runtime/);
});

// ---- R13a: no date in a file name or in the raw text of a data file ----

test('R13a: no file name and no raw data file on the mirror holds a date (epoch-ms numbers are allowed)', (t) => {
  const b = realBuild(t);
  const DATES = [new RegExp(DATE_RE.source), /\b\d{8}T\d{4,6}Z?\b/, /December/i];
  const files = allFiles(b.out);
  for (const f of files) for (const re of DATES) assert.ok(!re.test(f), 'file name ' + f);
  const data = files.filter((f) => /\.jsonl?$/.test(f) && !f.startsWith('functions/'));
  assert.ok(data.includes('evidence/wizard-job.json') && data.includes('evidence/serenade-run.jsonl') && data.includes('play/crew-concert-waltz.json'));
  for (const f of data) { const raw = b.read(f); for (const re of DATES) assert.ok(!re.test(raw), f + ' holds ' + (re.exec(raw) || [])[0]); }
  for (const f of ['serenade/index.html', 'wizard/index.html']) {
    const raw = /<script type="application\/json" id="preview-data"[^>]*>([\s\S]*?)<\/script>/.exec(b.read(f))[1];
    for (const re of DATES) assert.ok(!re.test(raw), f + ' inlined data holds ' + (re.exec(raw) || [])[0]);
  }
  assert.match(b.r.stdout, /dates left: none/);
});

test('R13a: a dated file name fails the build and is listed', (t) => {
  const { src, out } = fixture(t, { 'index.html': '<img src="/img/shot-2026-12-04.png">', 'img/shot-2026-12-04.png': 'png' });
  const r = run(src, out);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /dates left:\n(?: {2}.*\n)*? {2}file name img\/shot-2026-12-04\.png: "2026-12-04"/);
});

// ---- R15: the rack never looks broken on the mirror ----

// front.js in node:vm with a stub page; fetch goes through the Function, whose ASSETS are the built files.
function stubEl(id) {
  const e = {
    id, kids: [], own: '', hidden: false, style: {}, className: '', handlers: {}, attrs: {},
    get textContent() { return this.own + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); },
    set textContent(v) { this.own = String(v); this.kids = []; },
    replaceChildren(...k) { this.own = ''; this.kids = k; },
    appendChild(k) { this.kids.push(k); return k; },
    append(...k) { this.kids.push(...k); },
    addEventListener(ev, f) { this.handlers[ev] = f; },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
  };
  return e;
}
function stubDoc() {
  const els = new Map();
  const doc = { hidden: false, getElementById: (id) => { if (!els.has(id)) els.set(id, stubEl(id)); return els.get(id); }, createElement: () => stubEl(''), addEventListener() {} };
  return { doc, els };
}
function mirrorFetch(b) {
  const ASSETS = { fetch: async (r) => { const p = decodeURIComponent(new URL(r.url).pathname).replace(/^\/+/, ''); return onMirror(b, p) ? new Response(readFileSync(join(b.out, p))) : new Response('nope', { status: 404 }); } };
  return (u) => handle(new Request('https://mirror.pages.dev' + u), { ASSETS });
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test('R15: the built rack state keeps the snapshot and reads as a good state: seven awake, the plays, the notes in wake order', (t) => {
  const b = realBuild(t);
  const snap = JSON.parse(readFileSync(join(ROOT, 'docs/evidence/rack-state-snapshot.json'), 'utf8'));
  const st = JSON.parse(b.read('evidence/rack-state.json'));
  assert.deepEqual(st.boards, snap.boards); assert.equal(st.plays, snap.plays); assert.equal(st.snapshot, true);
  assert.deepEqual(st.organs.map((o) => [o.board, o.organ]), snap.organs.map((o) => [o.board, o.organ]));
  assert.ok(!('serverNow' in st) && st.log.every((e) => !('at' in e)), 'no times');
  const ctx = {}; vm.runInNewContext(b.read('front.js'), ctx);
  const F = ctx.FrontLive;
  assert.equal(F.goodState(st), true);
  const awake = Object.values(snap.boards).filter((x) => x.real === true).length;
  assert.equal(F.awake(st).names.length, awake);
  assert.equal(F.played(st), 'Played ' + snap.plays + ' times since the hub last started.');
  const j = F.journal(st, 14).reverse();
  const chain = ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears'];
  assert.deepEqual(Array.from(j.slice(0, 7), (e) => e.who), chain.map((o) => 'G' + st.organs.find((x) => x.organ === o).board + ' ' + o), 'wake order, with the writing board');
  const runLines = readFileSync(join(ROOT, 'docs/evidence/serenade-run-2026-12-03.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  for (const [i, o] of chain.entries()) assert.equal(j[i].text, runLines.find((e) => e.kind === 'note' && e.from === o).text, o + ': its first real note');
  assert.ok(j.every((e) => e.age === ''), 'no age is shown');
  if (typeof snap.spring !== 'number') assert.equal(st.springWords, 'Spring above 75%', 'no spring in the snapshot: the rules\' bound, not a made-up number');
});

test('R15: the landing copy, run against the Function, shows the snapshot: live line, spring, awake, plays, the notes, and no failure words', async (t) => {
  const b = realBuild(t);
  const html = b.read('index.html');
  const awake = Object.values(JSON.parse(readFileSync(join(ROOT, 'docs/evidence/rack-state-snapshot.json'), 'utf8')).boards).filter((x) => x.real === true).length;
  assert.ok(html.includes('aria-live="polite">' + awake + ' of 7 boards awake on the rack</p>'), 'the live line is in the page before any script runs');
  const fetch = mirrorFetch(b);
  // the inline script: the live line
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const a = stubDoc();
  vm.runInNewContext(inline, { document: a.doc, fetch, setInterval() {}, Promise });
  await settle();
  assert.equal(a.els.get('live').textContent, awake + ' of 7 boards awake on the rack');
  assert.equal(a.els.get('live').className, 'live');
  // front.js: the work section
  const ctx = {}; vm.runInNewContext(b.read('front.js'), ctx);
  const d = stubDoc();
  d.doc.getElementById('wiz').parentNode = stubEl('wizline');
  ctx.FrontLive.mount({ document: d.doc, fetch, setInterval() {}, setTimeout() {}, clearTimeout() {}, now: () => Date.now() });
  await settle();
  const txt = (id) => d.els.get(id).textContent;
  assert.equal(d.els.get('hubmsg').hidden, true); assert.equal(txt('hubmsg'), '');
  assert.match(txt('spring'), /^Spring (above )?\d+%$/);
  assert.match(d.els.get('springbar').style.width, /^\d+%$/);
  assert.match(txt('played'), /^Played \d+ times/);
  assert.equal(txt('awake'), 'Awake: heart, light, voice, lights, memory, eyes, ears (7 of 7)');
  const items = d.els.get('journal').kids;
  assert.equal(items.length, 8);
  assert.match(items[0].textContent, /^G2 heart → G3 light · noteLight, /);
  assert.match(items[7].textContent, /^the box · fixed lineAll seven of us are awake\./);
  assert.equal(d.els.get('boards').kids.length, 7);
  assert.ok(d.els.get('boards').kids.every((k) => /real/.test(k.textContent)));
  for (const id of d.els.keys()) assert.deepEqual(forbiddenLeft(id + '.html', '<p>' + txt(id) + '</p>'), [], '#' + id);
});

test('R15: the landing copy says what the boards do, labels the notes, keeps only the "real" legend and points the intro at the wizard', (t) => {
  const b = realBuild(t);
  const html = b.read('index.html');
  assert.ok(!html.includes('href="#work"') && html.includes('<section class="svc" id="work" hidden style="display:none">'), 'owner, Dec 4: the boards section is not shown on the mirror');
  assert.ok(html.includes('<h3>What the boards are writing</h3>\n    <p class="legend">Written by each board\'s Kiro agent in a real run.</p>'));
  assert.ok(html.includes("note: written by that board's Kiro agent for the next board. fixed line: the same words every time, from the steering file. spoken: "));
  assert.ok(html.includes('<p class="legend">On this copy the board row is a snapshot of the seven boards, not live. real: the board answered on the network when the snapshot was taken.</p>'));
  for (const gone of ['sim: a simulated board', 'not answering:', 'not known: nobody could check', 'Claude writes that note', 'built-in line', 'get a recipe for one board', 'right now']) assert.ok(!html.includes(gone), 'index.html still says ' + gone);
  assert.ok(html.includes('Or give a board a job in <a href="/wizard/">Second Shift</a>.'));
});

test('R15: no forbidden word is left in anything a visitor reads on the mirror, and the build says so', (t) => {
  const b = realBuild(t);
  assert.deepEqual(FORBIDDEN, ['unavailable', 'asleep', 'off', 'not answering', 'offline', 'closed', 'simulator', 'rack is off', 'right now', 'hub is not answering', 'if a Kiro call fails']);
  const hits = [];
  for (const f of allFiles(b.out)) if (/\.(html?|m?js|json|jsonl)$/.test(f) && !/(^|\/)vendor\//.test(f)) hits.push(...forbiddenLeft(f, b.read(f)));
  assert.deepEqual(hits, []);
  assert.match(b.r.stdout, /forbidden words left \(.*\): none/);
  // the scanner does read the sources' failure words (so an empty list is not a blind check)
  const srcHits = forbiddenLeft('index.html', readFileSync(join(ROOT, 'web/mystery/index.html'), 'utf8')).join('\n');
  for (const w of ['unavailable', 'rack is off', 'simulator', 'not answering', 'if a Kiro call fails', 'offline', 'right now']) assert.ok(srcHits.toLowerCase().includes('"' + w.toLowerCase()), 'the scan sees ' + w);
  assert.ok(forbiddenLeft('front.js', readFileSync(join(ROOT, 'web/mystery/front.js'), 'utf8')).some((h) => /hub is not answering/.test(h)));
  assert.deepEqual(forbiddenLeft('x.html', '<p>Turn the offset and the office lights; the sound is on.</p>'), [], '"off" only as a word');
});

test('R15: a failure word left in a page fails the build and is listed', (t) => {
  const { src, out } = fixture(t, { 'index.html': '<p>Rack status unavailable right now.</p><script>var s = "The rack is off";</script>' });
  const r = run(src, out);
  assert.equal(r.status, 1, r.stdout);
  for (const w of ['"unavailable"', '"right now"', '"rack is off"']) assert.ok(r.stdout.includes(w), w + ' is listed');
  assert.match(r.stderr, /3 forbidden word\(s\) left in the visitor text \(R15\)/);
});

// ---- The serenade plays the concert as it plays now (owner, Dec 4; replaces R16's waltz track) ----

const SERENADE = join(ROOT, 'deploy/pages/serenade');
const under = (dir) => { const out = []; const go = (d, pre) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) go(join(d, e.name), pre + e.name + '/'); else out.push(pre + e.name); } }; go(dir, ''); return out.sort(); };

test('serenade: no oscillator tune, no track of the old preview and nothing made from the box recording', (t) => {
  const html = realBuild(t).read('serenade/index.html');
  for (const bad of ['createOscillator', 'OscillatorNode', 'MELODY', 'tickAudio', 'box.wav', 'boards-hum-', '-along.mp3', '-choir.mp3', 'call-and-answer', '<audio']) assert.ok(!html.includes(bad), 'the page has ' + bad);
  assert.ok(html.includes('decodeAudioData') && html.includes("'runs/index.json'") && html.includes("'live.json'"), 'it plays the concert pieces it fetches');
});

test('serenade: every file beside the page is on the mirror, and each recorded run is whole', (t) => {
  const b = realBuild(t);
  const beside = under(SERENADE).filter((f) => f !== 'index.html');
  for (const f of beside) assert.deepEqual(readFileSync(join(b.out, 'serenade', f)), readFileSync(join(SERENADE, f)), f + ' is copied as it is');
  const live = JSON.parse(b.read('serenade/live.json'));
  assert.ok(live.api === '' || (/^https:\/\/[a-z0-9.-]+$/i.test(live.api) && !/viaboxwarehouse/i.test(live.api)), 'live.json names no gateway, or one https host');
  const index = JSON.parse(b.read('serenade/runs/index.json'));
  assert.ok(index.tunes.length >= 1 && index.roles.length === 6 && index.instruments.length >= 6);
  assert.deepEqual(index.roles.map((q) => q.board).sort(), [1, 2, 3, 4, 5, 6], 'six boards play; board 7 remembers');
  for (const tune of index.tunes) {
    const run = JSON.parse(b.read('serenade/runs/' + tune.run));
    assert.equal(run.done, true, tune.id); assert.equal(run.pieceSeconds, 4);
    assert.ok(run.pieces.length >= Math.floor(tune.seconds / 4) && run.lamps.length === run.pieces.length, tune.id + ': a piece and its lamps for every four seconds');
    for (const piece of run.pieces) assert.ok(statSync(join(b.out, 'serenade/runs', piece)).size > 1000, tune.id + ': ' + piece);
    for (const l of run.lamps) for (const [board, env] of Object.entries(l.env || {})) {
      assert.ok(+board >= 1 && +board <= 6 && env.length <= 40 && env.every((x) => typeof x === 'number' && x >= 0 && x <= 2), tune.id + ': lamp levels of board ' + board);
    }
    const kinds = new Set(run.events.map((e) => e.kind));
    for (const k of ['key', 'beat', 'plan', 'log']) assert.ok(kinds.has(k), tune.id + ': the engine\'s ' + k + ' events');
    assert.ok(run.events.some((e) => e.kind === 'log' && /^beat and key found/.test(e.msg)), tune.id + ': the engine found the beat and the key');
    assert.ok(run.events.every((e) => !('time' in e)), tune.id + ': no clock time in the events');
    const six = new Set(index.roles.map((q) => q.role));   // a plan may also name the percussion, which has no board of its own
    assert.ok(run.events.filter((e) => e.kind === 'plan').some((e) => e.roles.filter((r) => six.has(r)).length === 6), tune.id + ': all six play at some point');
  }
});

// ---- R17: the film on top ----

test('R17: the first block under the title is the YouTube film, with a plain link, and front.json names it', (t) => {
  const b = realBuild(t);
  const html = b.read('index.html');
  const after = html.slice(html.indexOf('</h1>') + 5).trimStart();
  const iframe = /^<div class="video"><iframe ([^>]*)><\/iframe><\/div>/.exec(after);
  assert.ok(iframe, 'the first block after the title is the film: ' + after.slice(0, 80));
  const attrs = iframe[1];
  assert.ok(attrs.includes('src="https://www.youtube-nocookie.com/embed/nQ4aYdPNnnI"'));
  assert.ok(attrs.includes('title="Serenade for the Abandoned, the film"'));
  assert.ok(attrs.includes('allow="encrypted-media; picture-in-picture; fullscreen"') && /\ballowfullscreen\b/.test(attrs) && attrs.includes('loading="lazy"'));
  assert.ok(after.slice(iframe[0].length).trimStart().startsWith('<p class="watch"><a href="https://youtu.be/nQ4aYdPNnnI">Watch on YouTube</a></p>'));
  assert.match(html, /\.video \{[^}]*width: 100%;[^}]*aspect-ratio: 16 \/ 9;/, 'responsive 16:9 (fits 390 px)');
  assert.match(html, /\.video iframe \{[^}]*width: 100%; height: 100%;/);
  assert.ok(!html.includes('id="film"') && !html.includes('The film is on its way'), 'the film card is dropped');
  assert.equal(JSON.parse(b.read('front.json')).film, 'https://youtu.be/nQ4aYdPNnnI');
  const headers = readFileSync(join(ROOT, 'deploy/pages/_headers'), 'utf8');
  if (/content-security-policy/i.test(headers)) assert.match(headers, /frame-src[^\n;]*https:\/\/www\.youtube-nocookie\.com/);
});

// ---- R18 R19 R20: /serenade/ and /wizard/ are copies of the real pages ----

const { loadRules } = await import(pathToFileURL(join(ROOT, 'server/heart.js')).href);
const lines = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean);
// the lines of the real page the copy changed (every other line of the real page is in the copy as it is)
const changed = (real, copy) => { const have = new Set(lines(copy)); return lines(real).filter((l) => !have.has(l)); };
// every element with an id in the real page is in the copy, the same element
function sameIds(real, copy, where) {
  const els = [...real.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)];
  for (const [tag, name, id] of els) assert.ok(new RegExp('<' + name + '\\b[^>]*\\bid="' + id + '"').test(copy), where + ' has ' + tag);
  return els.length;
}

test('serenade: the built /serenade/ is deploy/pages/serenade/index.html with the run\'s words filled in; it keeps the real page\'s eight ids', (t) => {
  const b = realBuild(t);
  const real = readFileSync(join(ROOT, 'web/mystery/serenade/index.html'), 'utf8'), html = b.read('serenade/index.html');
  assert.equal(sameIds(real, html, 'serenade/index.html'), 8, 'all eight: c, wind, g, gl, journal, boards, foot, sound');
  const src = readFileSync(join(SERENADE, 'index.html'), 'utf8'), tag = '<script type="application/json" id="preview-data" data-preview="serenade">';
  const i = src.indexOf(tag) + tag.length;
  assert.ok(i > tag.length && html.startsWith(src.slice(0, i)) && html.endsWith(src.slice(i)), 'the page as it is, with only its data filled in');
  const d = dataOf(html);
  assert.deepEqual(d.organs.map((o) => o.board).sort(), [1, 2, 3, 4, 5, 6, 7]);
  const chain = loadRules().organs.slice().sort((x, y) => x.dieAt - y.dieAt).map((o) => o.organ);
  assert.deepEqual(chain, ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears']);
  for (const o of chain) assert.ok(d.lines.notes[o].length >= 1, o + ' has a note from the run');
  for (const k of ['full', 'low', 'zero', 'anyone']) assert.ok(d.lines[k] && d.lines[k].text, 'the run\'s "' + k + '" line');
  // the page wakes the boards in the steering order (dieAt, from the data) and says each board's own tool on the organs MCP server
  assert.ok(html.includes('.sort((a, b) => a.dieAt - b.dieAt)') && html.includes("{ 1: 'lamps', 2: 'feel', 3: 'see', 4: 'sing', 5: 'look', 6: 'listen', 7: 'recall' }"));
  assert.ok(html.includes('go back to sleep'));
});

test('R19: /serenade/ has a "Second Shift" link to /wizard/ in its header, next to the sound button, in its pill style', (t) => {
  const b = realBuild(t);
  const html = b.read('serenade/index.html');
  const header = /<header>([\s\S]*?)<\/header>/.exec(html)[1];
  assert.ok(header.includes('<a class="job" id="job" href="/wizard/" title="Give a board a job">Second Shift</a>\n  <button id="sound"'));   // owner, Dec 4: the wizard is named Second Shift
  assert.match(html, /header a\.job \{ border:1px solid var\(--gold\); color:var\(--gold\); border-radius:20px; padding:4px 12px;/);
  assert.ok(existsSync(join(b.out, 'wizard/index.html')));
  assert.ok(!existsSync(join(ROOT, 'deploy/pages/site')), 'R18 R19: the hand-written previews are gone');
});

test('wizard: the built /wizard/ is the step-by-step preview page, with no network call in its text', (t) => {
  const html = realBuild(t).read('wizard/index.html');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'SpeechRecognition', '/ears/', '/heart/']) assert.ok(!html.includes(bad), 'the page has ' + bad);
  assert.ok(html.includes("<b>Preview.</b> The real Second Shift runs on the seven boards in the owner's room."));
  assert.ok(html.includes('Pick the boards') && html.includes('Start with the task'));
});

// ---- R28: "How it works" on /wizard/, the real mug job on board 7, with its pictures ----
const HOW_PICS = [['real-page.jpg', 960, 540], ['mug-one.jpg', 692, 516], ['mug-two.jpg', 692, 516]];
test('R28: /wizard/ has "How it works" (#how) after the four steps, with a link near the top, the five step headings and the board line', (t) => {
  const html = realBuild(t).read('wizard/index.html');
  const main = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
  const at = main.indexOf('<section id="how"');
  assert.ok(at > main.indexOf('<section id="s4"'), 'the section comes after the four steps, inside <main>');
  assert.equal(main.split('<section id="how"').length - 1, 1);
  const how = main.slice(at);
  assert.ok(!/<section id="how"[^>]*\shidden/.test(how), 'always shown');
  const link = main.indexOf('href="#how"');
  assert.ok(link > 0 && link < main.indexOf('<ol class="steps"'), 'a link to #how near the top, before the steps');
  assert.match(how, /<h2 id="howTitle">How it works<\/h2>/);
  const heads = [...how.matchAll(/<h3>([^<]*)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(heads.slice(0, 5), ['1. You say what you need.', '2. Kiro writes the task.', '3. Kiro builds the program.', '4. The board looks.', '5. The board speaks.']);
  assert.ok(heads.includes('What does what') && heads.includes('What this run did not show'));
  assert.ok(how.includes('<p class="speaks">“Two mugs, good to ship.”</p>'), 'the board line, large');
  assert.ok(how.includes('self.say("Two mugs, good to ship.")'), 'the program excerpt');
  assert.ok(how.replace(/<[^>]+>/g, '').includes('One real job, from the words typed to the board speaking: “Two mugs per box”, on board 7.'), 'the lead');
  assert.ok(html.includes("Preview.</b> The real Second Shift runs on the seven boards in the owner's room."), 'the preview note stays');
});

test('R28: the three pictures are in the build under wizard/how/, as they are, and each is shown once with alt, width, height and lazy loading', (t) => {
  const b = realBuild(t), html = b.read('wizard/index.html');
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(imgs.length, HOW_PICS.length, 'only the three pictures');
  for (const [f, w, h] of HOW_PICS) {
    const out = join(b.out, 'wizard/how', f);
    assert.ok(existsSync(out), 'wizard/how/' + f + ' is in the build');
    assert.ok(readFileSync(out).equals(readFileSync(join(ROOT, 'deploy/pages/wizard/how', f))), f + ' is copied byte for byte');
    const mine = imgs.filter((i) => i.includes('src="/wizard/how/' + f + '"'));
    assert.equal(mine.length, 1, f + ' is shown once');
    assert.equal(html.split('/wizard/how/' + f).length - 1, 1, f + ' is named once');
    assert.ok(mine[0].includes(' width="' + w + '"') && mine[0].includes(' height="' + h + '"'), f + ' has its own width and height');
    assert.ok(mine[0].includes(' loading="lazy"'), f + ' loads lazily');
    const alt = /\salt="([^"]*)"/.exec(mine[0]);
    assert.ok(alt && alt[1].split(/\s+/).length >= 6, f + ' has a real alt text');
  }
  assert.ok(!b.r.stdout.includes('wizard/how/'), 'no broken link or skip names a picture');
});

test('R28: "How it works" has no date, no clock time, no other host, no failure word and no other assistant', (t) => {
  const html = realBuild(t).read('wizard/index.html');
  const how = html.slice(html.indexOf('<section id="how"'), html.indexOf('</main>'));
  const words = visibleStrings('how.html', how).join(' ');
  assert.deepEqual(words.match(DATE_RE) || [], [], 'no date');
  assert.ok(!/\b\d{1,2}:\d{2}\b/.test(words), 'no clock time');
  assert.deepEqual(html.match(/https?:\/\/|\/\/[a-z0-9-]+\.[a-z]/gi) || [], [], 'no other host anywhere on the page');
  assert.deepEqual(forbiddenLeft('wizard/index.html', html), []);
  for (const bad of [/\bfail/i, /\bbroken\b/i, /\berror\b/i, /\bChatGPT\b|\bClaude\b|\bGemini\b|\bCopilot\b|\bOpenAI\b|\bAnthropic\b|\bGPT\b|\bAI\b/, /\bwarned\b/i]) {
    assert.ok(!bad.test(words), 'the section says ' + bad);
  }
  assert.ok(/the Kiro agent on the PC|A Kiro agent on the PC next to the boards/.test(words), 'the PC looks at the picture, not the board');
  assert.ok(!/board (?:recogni[sz]es|counts the mugs|sees the mugs)/i.test(words));
});

// ---- R20: no track made from the real music box (THIRD_PARTY.md §5.2) on the mirror ----

const THIRD = readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8');
const section = (from, to) => { const i = THIRD.indexOf(from), j = THIRD.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return THIRD.slice(i, j); };
const ticked = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const BOX_NAME = (n) => new RegExp('(?<![\\w.-])' + n.replace(/[.]/g, '\\.') + '(?![\\w-]|\\.\\w)');

test('R20: the build excludes every file §5.2 lists in web/mystery/play/, and keeps the files §5.1 lists as ours', () => {
  const tracked = section('**Tracked in git**', '**Not committed yet');
  const listed = [...new Set(ticked(tracked).filter((n) => !n.includes('/') && /\.(wav|mp3|json)$|\.bak-loop$/.test(n)))];
  assert.ok(listed.length >= 19, listed.length + ' files read from §5.2');
  assert.deepEqual(BOX_FILES.slice().sort(), listed.sort());
  const ours = section('**Files made only from our waltz:**', '### 5.2');
  const mine = ticked(ours.split('\n').find((l) => l.includes('`web/mystery/play/`'))).filter((n) => !n.includes('/'));
  assert.deepEqual(OWN_TRACKS.slice().sort(), mine.sort());
});

test('R20: the real build has no file made from the box recording and names none; every file of our own waltz is there', (t) => {
  const b = realBuild(t);
  const files = allFiles(b.out);
  // the public repository leaves the box recordings out; where they are present, the check below means something
  if (existsSync(join(ROOT, 'web/mystery/play/box.wav'))) for (const n of BOX_FILES) assert.ok(existsSync(join(ROOT, 'web/mystery/play', n)), 'the source has ' + n + ' (so this check means something)');
  assert.deepEqual(files.filter((f) => BOX_FILES.includes(f.split('/').pop())), [], 'no excluded file is written');
  const hits = [];
  for (const f of files.filter((x) => /\.(html?|m?js|cjs|css|json|jsonl|txt|md|svg)$/.test(x) || x === '_headers')) {
    const text = b.read(f);
    for (const n of BOX_FILES) if (BOX_NAME(n).test(text)) hits.push(f + ': ' + n);
  }
  assert.deepEqual(hits, [], 'no written file names an excluded file');
  // owner, Dec 4: the older tracks left /play/; what stays is what the Kiro Crew concert page loads, all of it our own waltz
  const crew = OWN_TRACKS.filter((n) => n.startsWith('crew-concert-waltz'));
  assert.equal(crew.length, 3);
  for (const n of crew) assert.deepEqual(readFileSync(join(b.out, 'play', n)), readFileSync(join(ROOT, 'web/mystery/play', n)), 'play/' + n);
  assert.deepEqual(allFiles(join(b.out, 'play')).sort(), crew.concat('index.html', 'concert/index.html').sort(), '/play/ holds its two pages and the Crew concert\'s files, nothing else');
  assert.match(b.r.stdout, /box recordings left \(R20\): none/);
  assert.match(b.r.stdout, /broken links: none/);
});

test('Hear them: the home page\'s look, the concerts visitors saved and the five recorded runs, no older track and no word about the box recording', (t) => {
  const b = realBuild(t);
  const html = b.read('play/index.html');
  // the look of the home page: its fonts, its colours, the kicker back home, the shared menu
  for (const part of ["font-family: 'VT323'; src: url(/fonts/vt323.woff2)", "font-family: 'IBM Plex Sans'; font-weight: 400; src: url(/fonts/plex400.woff2)", '--bg:#0b0907; --fg:#efe6d8; --dim:#9c8f7c; --line:#2a231b; --gold:#e8c27a; --teal:#4fd1b8; --panel:#13110d;',
    '<p class="kicker"><a href="/">Second Shift</a></p>', '<h1>Hear them</h1>', '<script src="/nav.js" defer></script>', 'main { max-width: 760px; margin: 0 auto; }']) assert.ok(html.includes(part), part);
  assert.deepEqual([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1]), ['Saved by visitors', 'The five tunes']);
  assert.ok(html.includes('href="/serenade/"') && html.includes("'../serenade/runs/index.json'") && html.includes("'../serenade/live.json'") && html.includes("'list?limit=40'"));
  assert.equal((html.match(/<script>/g) || []).length, 1, 'one inline script: the two lists');
  // the older plays are gone from the page, and nothing speaks of the box recording
  for (const gone of ['dreaming', 'hum together', 'boards-hum', 'waltz-steady', 'hum-along', 'concert-3min', '.wav', 'id="parts"', 'id="made"']) assert.ok(!html.includes(gone), gone);
  const text = visibleStrings('play/index.html', html).join('\n');
  for (const w of [/recording/i, /your (music )?box/i, /MusicGen/i, /box's (tune|melody)/i]) assert.ok(!w.test(text), String(w));
  // a visitor's sentence is never shown: the list's fields the page reads are the tune, the instruments and the arrangement
  assert.ok(!/\.words\b/.test(html));
  assert.equal((html.match(/<div\b/g) || []).length, (html.match(/<\/div>/g) || []).length, 'the markup stays balanced');
  const src = readFileSync(join(ROOT, 'web/mystery/play/index.html'), 'utf8');
  assert.ok(src.includes('The music box recording'), 'the rack\'s own /play/ page is not edited');
});

test('R20: the copied concert page plays our waltz concert by default, and its words name the waltz, not the box', async (t) => {
  const b = realBuild(t);
  const html = b.read('play/concert/index.html');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const els = new Map(), frames = [], fetched = [];
  const el = (id) => { if (!els.has(id)) els.set(id, { id, textContent: '', innerHTML: '', style: {}, classList: { toggle() {} }, querySelector: () => ({ style: {}, textContent: '' }), currentTime: 0, paused: true, play() {} }); return els.get(id); };
  const ctx = {
    location: { search: '' }, URLSearchParams, requestAnimationFrame: (f) => frames.push(f), console,
    document: { getElementById: el, querySelectorAll: () => [] },
    fetch: async (u) => { fetched.push(u); const f = join(b.out, 'play/concert', u); return { json: async () => JSON.parse(readFileSync(f, 'utf8')) }; },
  };
  vm.runInNewContext(script, ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(fetched, ['../crew-concert-waltz.json']);
  assert.equal(el('au').src, '../crew-concert-waltz-along.mp3');
  assert.ok(onMirror(b, target('play/concert', el('au').src)));
  frames[0]();   // one frame of the lamps: the page draws with the waltz concert's data
  assert.match(el('sub').textContent, /stretches of the waltz/);
  assert.match(el('how').textContent, /^The waltz was heard by an ML model \(basic-pitch\)\./);
  for (const id of ['sub', 'how', 'tl', 'stage']) assert.ok(!/box's|your box|recording/i.test(el(id).textContent + el(id).innerHTML), id);
});

test('R20: in any build a card that plays a box file is dropped and the file is not copied; a reference left anywhere fails the build', (t) => {
  const page = '<h1>Play</h1>\n<div class="c"><b>Ours</b><audio src="waltz-steady.mp3"></audio></div>\n<div class="c"><b>The box</b><audio src="box.wav"></audio></div>\n';
  const ok = fixture(t, { 'index.html': '<a href="/play/">hear</a>', 'play/index.html': page, 'play/waltz-steady.mp3': 'mp3', 'play/box.wav': 'wav' });
  const r = run(ok.src, ok.out);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const play = readFileSync(join(ok.out, 'play/index.html'), 'utf8');
  assert.ok(play.includes('<b>Ours</b>') && !play.includes('<b>The box</b>') && !play.includes('box.wav'));
  assert.ok(existsSync(join(ok.out, 'play/waltz-steady.mp3')) && !existsSync(join(ok.out, 'play/box.wav')));
  assert.match(r.stdout, /play\/index\.html: dropped the card of box\.wav \(R20: made from the box recording\)/);
  assert.match(r.stdout, /box recordings left \(R20\): none/);

  const bad = fixture(t, { 'index.html': '<a href="/play/">hear</a>', 'play/index.html': '<h1>Play</h1>\n<p>Also <a href="hum-along-choir.mp3">the choir</a>.</p>\n<p>The music box recording.</p>\n', 'play/hum-along-choir.mp3': 'mp3' });
  const r2 = run(bad.src, bad.out);
  assert.equal(r2.status, 1, r2.stdout);
  assert.ok(!existsSync(join(bad.out, 'play/hum-along-choir.mp3')), 'never copied');
  assert.match(r2.stdout, /box recordings left \(R20\):\n(?: {2}.*\n)*? {2}play\/index\.html:2: hum-along-choir\.mp3\n/);
  assert.match(r2.stdout, /box recordings left \(R20\):\n(?: {2}.*\n)*? {2}play\/index\.html: "music box recording"/);
  assert.match(r2.stderr, /reference\(s\) to the box recording left \(R20\)/);
});
