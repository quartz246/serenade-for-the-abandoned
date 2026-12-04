// tools/workshop.mjs against a fake camera stream, a fake kiro-cli, a fake hub, a fake strip and fake systemd tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workshop-'));
const sh = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, '#!/bin/bash\n' + text); fs.chmodSync(f, 0o755); return f; };
const listen = (srv, host = '127.0.0.1') => new Promise((ok) => srv.listen(0, host, () => ok(srv.address().port)));
const freePort = async () => { const s = http.createServer(); const p = await listen(s); await new Promise((ok) => s.close(ok)); return p; };
const readBody = (req) => new Promise((ok) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => ok(s)); });
const JPEG = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('frame' + n), Buffer.from([0xff, 0xd9])]);

let ws, wsOut = '', camera, hub, strip, organs, port, base, said = [], strips = [], hubDown = false, organsSeen = [], organsDown = false;
// the fake concert engine (task 11): records every request; engineDown drops connections; newEngine() empties its overrides
let concert, wsEnv, engineSeen = [], engineDown = false, engineOverrides = {};
const engineStatus = () => ({ state: 'idle', overrides: { ...engineOverrides }, feel: { mute: [] } });
const newEngine = () => { engineOverrides = {}; };
const calls = path.join(tmp, 'calls.log'), stopped = path.join(tmp, 'stopped');
fs.writeFileSync(calls, ''); fs.mkdirSync(stopped);

test.before(async () => {
  // fake camera: multipart stream of two alternating JPEGs, about 20 per second
  let n = 0;
  camera = http.createServer((req, res) => {
    if (req.url !== '/stream') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=FRAME' });
    const t = setInterval(() => { const j = JPEG(n++ % 2); res.write(`--FRAME\r\ncontent-type: image/jpeg\r\ncontent-length: ${j.length}\r\n\r\n`); res.write(j); res.write('\r\n'); }, 50);
    res.on('close', () => clearInterval(t));
  });
  const camPort = await listen(camera);
  hub = http.createServer(async (req, res) => {
    const b = await readBody(req);
    if (req.method === 'POST' && req.url === '/heart/api/say' && !hubDown) { said.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"said":"ok"}'); }
    if (req.method === 'GET' && req.url === '/heart/api/state' && !hubDown) {
      // board 2 real, board 3 sim, boards 1 and 4-6 neither, board 7 missing
      const organs = [1, 2, 3, 4, 5, 6].map((n) => ({ board: n, organ: 'x', real: n === 2, sim: n === 3 }));
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'state', organs }));
    }
    res.writeHead(404); res.end();
  });
  const hubPort = await listen(hub);
  strip = http.createServer(async (req, res) => { strips.push({ url: req.url, body: JSON.parse((await readBody(req)) || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  const stripPort = await listen(strip);
  // fake organsd: records every request; answers 203 with JSON naming the tool and board; organsDown drops the connection
  organs = http.createServer(async (req, res) => {
    if (organsDown) return req.socket.destroy();
    const b = await readBody(req); organsSeen.push({ method: req.method, url: req.url, body: b });
    const u = new URL(req.url, 'http://x');
    res.writeHead(203, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ tool: u.pathname.slice(1), board: +u.searchParams.get('board'), n: organsSeen.length }));
  });
  const organsPort = await listen(organs);
  concert = http.createServer(async (req, res) => {
    if (engineDown) return req.socket.destroy();
    const b = await readBody(req); engineSeen.push({ method: req.method, url: req.url, body: b });
    if (req.method === 'POST' && req.url === '/engine/set') {
      const o = JSON.parse(b || '{}');
      if ('mute' in o) { if (o.mute === null) delete engineOverrides.mute; else engineOverrides.mute = o.mute; }
    } else if (!(req.method === 'GET' && req.url === '/engine/status')) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(engineStatus()));
  });
  const concertPort = await listen(concert);

  // fake kiro-cli: job-builder writes job.py, test.py, plan.txt in its cwd; eyes answers.
  // Like the real one (kiro-cli 3.8.1), it finds an agent only in <cwd>/.kiro/agents/<agent>.json, else exit 4.
  // calls.args holds each call's full argument list, \x1f-separated, one call per line.
  const kiro = sh('kiro-cli', `
printf '%s\\n' "$(printf '%s\\x1f' "$@")" >> ${calls}.args
agent=""; while [ $# -gt 0 ]; do [ "$1" = "--agent" ] && agent="$2"; shift; done
if [ ! -f "$PWD/.kiro/agents/$agent.json" ]; then echo "Error: agent \\"$agent\\" not found, stopping (exit 4)" >&2; exit 4; fi
input="$(cat)"
echo "$agent|$PWD" >> ${calls}.kiro
echo "$agent|$WORKSHOP|$BOARD" >> ${calls}.env
echo "$input" > "${tmp}/last-prompt-$agent.txt"
if [ "$agent" = "job-builder" ]; then
  if echo "$input" | grep -q "FAILME"; then echo "cannot do it" ; exit 0; fi
  if echo "$input" | grep -q "SLOWBUILD"; then echo "thinking about SLOWBUILD"; sleep 1.5; fi
  echo "print('job')" > job.py; echo "print('test')" > test.py
  echo "I will warn you if you close the box with fewer than two of these." > plan.txt
  echo "done"
elif [ "$agent" = "job-planner" ]; then
  if echo "$input" | grep -q "FAILPLAN"; then echo "sorry, no json"; exit 0; fi
  echo 'Here you go: {"what":"Keep two in each box.","how":"The camera counts; the lamp and voice warn.","steps":["Watch the box","Count the things","Warn if fewer than two"]}'
elif [ "$agent" = "eyes" ]; then
  echo "[tool] fs_read"; echo "I see a box with two toys."
fi
`);
  const sysrun = sh('systemd-run', `printf '%s\\n' "$(printf '%s\\x1f' "$@")" >> ${calls}.run\n[ -n "$FAIL_RUN" ] && exit 1\nexit 0`);
  const sysctl = sh('systemctl', `echo "$@" >> ${calls}.ctl
if [ "$2" = "stop" ]; then touch ${stopped}/$3; exit 0; fi
if [ "$2" = "is-active" ]; then [ -e ${stopped}/$3 ] && echo inactive || echo active; fi
exit 0`);
  const lampMap = path.join(tmp, 'lamp-map.json');
  fs.writeFileSync(lampMap, JSON.stringify({ lamps: { G1: { start: 1, count: 10 }, G7: { start: 20, count: 10 } } }));
  const boards = path.join(tmp, 'boards.json'); fs.writeFileSync(boards, JSON.stringify({ 7: { ip: '127.0.0.9' } }));

  port = await freePort(); base = `http://127.0.0.1:${port}`;
  wsEnv = { ...process.env, PORT: String(port), BIND: '127.0.0.2', CAMERA: `http://127.0.0.1:${camPort}`, HUB: `http://127.0.0.1:${hubPort}`,
      KIRO_BIN: kiro, SYSTEMD_RUN: sysrun, SYSTEMCTL: sysctl, JOB_PY: '/fake/venv/bin/python', WORKSHOP_DATA: path.join(tmp, 'data'),
      STRIP_URL: `http://127.0.0.1:${stripPort}`, LAMP_MAP: lampMap, LAMP_LOCK: path.join(tmp, 'strip.lock'), KIT_BOARDS: boards,
      ORGANS_URL: `http://127.0.0.1:${organsPort}`, CONCERT_URL: `http://127.0.0.1:${concertPort}`, CONCERT_POLL_MS: '200' };
  ws = spawn(process.execPath, [path.join(ROOT, 'tools/workshop.mjs')], { env: wsEnv });
  ws.stdout.on('data', (d) => (wsOut += d)); ws.stderr.on('data', (d) => (wsOut += d));
  for (let i = 0; i < 100; i++) { try { const r = await fetch(base + '/frame'); if (r.status === 200) return; } catch {} await new Promise((ok) => setTimeout(ok, 100)); }
  throw new Error('workshop did not come up: ' + wsOut);
});
test.after(() => { ws && ws.kill(); camera.close(); hub.close(); strip.close(); organs.close(); concert.close(); camera.closeAllConnections(); organs.closeAllConnections(); concert.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); });

const post = (u, o, b = base) => fetch(b + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

test('camera ingest: /frame is a JPEG, /frames holds the last frames', async () => {
  const r = await fetch(base + '/frame');
  const b = Buffer.from(await r.arrayBuffer());
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual([b[0], b[1], b[b.length - 2], b[b.length - 1]], [0xff, 0xd8, 0xff, 0xd9]);
  assert.ok(+r.headers.get('x-frame-age-ms') < 1000);
  await new Promise((ok) => setTimeout(ok, 400));
  const f = await (await fetch(base + '/frames?since=0')).json();
  assert.ok(f.frames.length >= 4, 'frames ' + f.frames.length);
  assert.ok(Buffer.from(f.frames[0].jpg, 'base64').toString('latin1').includes('frame'));
  const later = await (await fetch(base + '/frames?since=' + f.frames.at(-1).t)).json();
  assert.ok(later.frames.length < f.frames.length);
});

test('build: the job folder, the kiro job-builder run, the unit command line, the plan spoken', async () => {
  const r = await post('/job/build', { board: 7, need: 'when I pack a box it needs two of these; warn me if I close it with fewer' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.match(o.plan, /fewer than two/);
  assert.equal(o.spoken, true);
  assert.deepEqual(said, [{ text: o.plan, organ: 'memory', kind: 'say' }]);

  const [k] = lines(calls + '.kiro');
  const [agent, cwd] = k.split('|');
  assert.equal(agent, 'job-builder');
  assert.ok(cwd.startsWith(path.join(tmp, 'data', '7') + path.sep), cwd);
  for (const f of ['need.txt', 'body.md', 'helpers.md', 'job.py', 'test.py', 'plan.txt', 'build.log', 'job.json']) assert.ok(fs.existsSync(path.join(cwd, f)), f);
  assert.match(fs.readFileSync(path.join(cwd, 'need.txt'), 'utf8'), /fewer/);
  const prompt = fs.readFileSync(path.join(tmp, 'last-prompt-job-builder.txt'), 'utf8');
  assert.match(prompt, /\/say/); assert.match(prompt, /\/lamp/); assert.match(prompt, /\/look/);

  const args = lines(calls + '.run')[0].split('\x1f').filter(Boolean);
  const has = (...seq) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
  assert.ok(args.includes('--user'));
  assert.ok(has('-p', 'MemoryMax=6G'), args.join(' '));
  assert.ok(has('-p', `WorkingDirectory=${cwd}`));
  assert.ok(has('-E', 'CUDA_VISIBLE_DEVICES=1'));
  assert.ok(args.includes(`StandardOutput=append:${path.join(cwd, 'job.log')}`));
  assert.deepEqual(args.slice(-2), ['/fake/venv/bin/python', 'job.py']);
  assert.ok(args.some((a) => a.startsWith('CAMERA=http://127.0.0.1:')));

  const st = await (await fetch(base + '/job/status?board=7')).json();
  assert.equal(st.job.id, o.id); assert.equal(st.job.state, 'running'); assert.equal(st.job.plan, o.plan);
  assert.ok((await (await fetch(base + '/jobs')).json()).jobs.some((j) => j.id === o.id));
  assert.equal(await (await fetch(base + '/job/log?id=' + encodeURIComponent(o.id))).text(), '');
  assert.equal((await fetch(base + '/job/log?id=../../etc/passwd')).status, 404);
});

test('a new instruction replaces the job: the old unit is stopped, the old program is handed over', async () => {
  const before = (await (await fetch(base + '/job/status?board=7')).json()).job;
  const r = await post('/job/build', { board: 7, need: 'also warn me if the box is empty' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.notEqual(o.id, before.id);
  const ctl = lines(calls + '.ctl').filter((l) => /stop/.test(l));
  assert.equal(ctl.length, 1); assert.match(ctl[0], /--user stop workshop-job-7-/);
  assert.match(fs.readFileSync(path.join(tmp, 'last-prompt-job-builder.txt'), 'utf8'), /previous_job\.py/);
  assert.ok(fs.existsSync(path.join(tmp, 'data/7', before.id.replace(/^7-/, ''), 'job.py')));
  assert.equal((await (await fetch(base + '/jobs')).json()).jobs.find((j) => j.id === before.id).state, 'stopped');
});

test('stop: the unit is stopped and the status says so', async () => {
  const r = await (await post('/job/stop', { board: 7 })).json();
  assert.equal(r.stopped, true);
  assert.equal(lines(calls + '.ctl').filter((l) => /--user stop/.test(l)).length, 2);
  const st = await (await fetch(base + '/job/status?board=7')).json();
  assert.equal(st.job.state, 'stopped');
  assert.equal((await (await post('/job/stop', { board: 7 })).json()).stopped, false);
});

test('a builder that writes nothing is an error, and no unit is started', async () => {
  const runs = lines(calls + '.run').length;
  const r = await post('/job/build', { board: 7, need: 'FAILME please' });
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /did not write/);
  assert.equal(lines(calls + '.run').length, runs);
  assert.equal((await post('/job/build', { board: 9, need: 'x' })).status, 400);
  assert.equal((await post('/job/build', { board: 7, need: '' })).status, 400);
});

test('helpers: say, lamp (G7 range, strip lock), look', async () => {
  said.length = 0;
  assert.deepEqual(await (await post('/say', { text: 'two, I count two' })).json(), { spoken: true });
  assert.deepEqual(said, [{ text: 'two, I count two', organ: 'memory', kind: 'say' }]);
  hubDown = true; assert.deepEqual(await (await post('/say', { text: 'x' })).json(), { spoken: false }); hubDown = false;

  const l = await post('/lamp', { color: '#ff0000', pattern: 'alarm', level: 0.8, seconds: 2 });
  assert.equal(l.status, 200);
  const s = strips.at(-1);
  assert.equal(s.url, '/lights');
  assert.deepEqual([s.body.segments[0].start, s.body.segments[0].count, s.body.segments[0].color, s.body.segments[0].on], [20, 10, '#ff0000', true]);
  assert.equal(s.body.segments.length, 1);
  assert.ok(Date.now() - +fs.readFileSync(path.join(tmp, 'strip.lock'), 'utf8') < 3000, 'strip lock held');
  assert.equal((await post('/lamp', { pattern: 'nope' })).status, 400);

  const lk = await post('/look', { question: 'how many toys?' });
  assert.equal(lk.status, 200);
  assert.equal((await lk.json()).answer, 'I see a box with two toys.');
  assert.equal((await post('/look', {})).status, 400);
});

test('containment: only 127.0.0.1 and BIND listen; the BIND side has no helpers', async () => {
  const tcp = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((f) => { try { return fs.readFileSync(f, 'utf8').split('\n').slice(1); } catch { return []; } })
    .map((l) => l.trim().split(/\s+/)).filter((c) => c[3] === '0A' && parseInt(c[1].split(':')[1], 16) === port).map((c) => c[1].split(':')[0]);
  assert.deepEqual(tcp.sort(), ['0100007F', '0200007F'], 'listening addresses ' + tcp);
  await assert.rejects(fetch(`http://127.0.0.3:${port}/jobs`));
  const b = `http://127.0.0.2:${port}`;
  assert.equal((await fetch(b + '/jobs')).status, 200);
  for (const u of ['/frame', '/frames']) assert.equal((await fetch(b + u)).status, 403, u);
  for (const u of ['/say', '/lamp', '/look']) assert.equal((await post(u, { text: 'x', question: 'x' }, b)).status, 403, u);
});

test('draft: Kiro writes the task for the owner to read, and nothing is built or started', async () => {
  const runs = lines(calls + '.run').length, kiros = lines(calls + '.kiro').length;
  const r = await post('/job/draft', { board: 7, need: '2 of a thing per box, warn me if I close it with only 1' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.deepEqual(Object.keys(o.task).sort(), ['how', 'steps', 'what']);
  assert.ok(o.task.steps.length >= 3);
  assert.equal(lines(calls + '.kiro').length, kiros + 1);
  assert.match(lines(calls + '.kiro').at(-1), /^job-planner\|/);
  assert.equal(lines(calls + '.run').length, runs, 'no unit started');
  assert.match(fs.readFileSync(path.join(tmp, 'last-prompt-job-planner.txt'), 'utf8'), /only 1/);
  assert.equal((await post('/job/draft', { need: '' })).status, 400);
  assert.equal((await post('/job/draft', { need: 'FAILPLAN' })).status, 502);
});

test('build with an approved task: the task is saved and handed to the builder; junk tasks are ignored', async () => {
  const task = { what: 'Count two toys', how: 'Watch the box, warn with the lamp and voice.', steps: ['look', 'count', 'warn'] };
  const o = await (await post('/job/build', { board: 7, need: 'count two toys', task })).json();
  assert.ok(o.id, JSON.stringify(o));
  const dir = path.join(tmp, 'data/7', o.id.replace(/^7-/, ''));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8')), task);
  const prompt = fs.readFileSync(path.join(tmp, 'last-prompt-job-builder.txt'), 'utf8');
  assert.match(prompt, /APPROVED/); assert.match(prompt, /2\. count/);
  const o2 = await (await post('/job/build', { board: 7, need: 'again', task: { what: 'x' } })).json();
  assert.ok(o2.id);
  assert.ok(!fs.existsSync(path.join(tmp, 'data/7', o2.id.replace(/^7-/, ''), 'task.json')));
  await post('/job/stop', { board: 7 });
});

test('tune-lab wizard passthrough: page, status, frame, draft, stop, fire-and-forget build; nothing else reaches the workshop', async () => {
  const seen = [];
  const fake = http.createServer(async (req, res) => {
    const b = await readBody(req); seen.push(req.method + ' ' + req.url + (b ? ' ' + b : ''));
    if (req.url === '/frame') { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(JPEG(1)); }
    res.writeHead(200, { 'content-type': req.url.startsWith('/job/log') ? 'text/plain' : 'application/json' });
    res.end(req.url.startsWith('/job/log') ? 'line one\n' : '{"ok":true}');
  });
  const fp = await listen(fake), lp = await freePort();
  const lab = spawn(process.execPath, [path.join(ROOT, 'tools/tune-lab.mjs')], { env: { ...process.env, LAB_PORT: String(lp), WORKSHOP_URL: `http://127.0.0.1:${fp}`, VIOLIN_WORKER: 'http://127.0.0.1:9', NOTES_WORKER: 'http://127.0.0.1:9' } });
  try {
    const lb = `http://127.0.0.1:${lp}/ears`;
    for (let i = 0; i < 100; i++) { try { await fetch(lb + '/board7'); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } }
    const page = await fetch(lb + '/board7'); assert.equal(page.status, 200); assert.match(await page.text(), /Start/);
    assert.equal((await fetch(lb + '/api/job/status')).status, 200);
    const fr = await fetch(lb + '/api/job/frame'); assert.equal(fr.headers.get('content-type'), 'image/jpeg');
    assert.equal(await (await fetch(lb + '/api/job/log?id=a%2Fb')).text(), 'line one\n');
    assert.equal((await post('/api/job/draft', { need: 'x', board: 3 }, lb)).status, 200);
    assert.equal((await post('/api/job/stop', { board: 3 }, lb)).status, 200);
    const b = await post('/api/job/build', { need: 'x', board: 3, task: { what: 'w' } }, lb);
    assert.equal(b.status, 202); assert.deepEqual(await b.json(), { started: true });
    assert.equal((await fetch(lb + '/api/job/status?board=3')).status, 200);
    assert.equal((await post('/api/job/draft', { need: 'y' }, lb)).status, 200);
    // board-wizard task 7 (R1, R3): the board passes through; a missing board is 7; a bad one never reaches the workshop
    const n = seen.length;
    const bd = await post('/api/job/draft', { need: 'z', board: 9 }, lb);
    assert.equal(bd.status, 400); assert.deepEqual(await bd.json(), { error: 'board: 1..7' });
    const bs = await fetch(lb + '/api/job/status?board=9');
    assert.equal(bs.status, 400); assert.deepEqual(await bs.json(), { error: 'board: 1..7' });
    assert.equal(seen.length, n, 'board 9 reached the workshop: ' + seen.slice(n).join('|'));
    assert.equal((await fetch(lb + '/api/job/boards')).status, 200);
    assert.equal(await (await fetch(lb + '/api/job/log?id=a%2Fb&kind=build')).text(), 'line one\n');
    const m = seen.length;
    assert.equal((await fetch(lb + '/api/job/log?id=a%2Fb&kind=nope')).status, 400);
    assert.equal(seen.length, m, 'kind=nope reached the workshop');
    assert.equal((await post('/api/job/say', { text: 'x' }, lb)).status, 404);
    assert.equal((await fetch(lb + '/api/job/lamp')).status, 404);
    assert.equal((await fetch(lb + '/api/job/organ')).status, 404);
    assert.equal((await post('/api/job/organ', { text: 'x' }, lb)).status, 404);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(seen.includes('GET /job/status?board=7'), seen.join('|'));
    assert.ok(seen.includes('GET /job/status?board=3'), seen.join('|'));
    assert.ok(seen.some((l) => l === 'POST /job/draft {"board":3,"need":"x"}'), seen.join('|'));
    assert.ok(seen.some((l) => l === 'POST /job/draft {"board":7,"need":"y"}'), seen.join('|'));
    assert.ok(seen.some((l) => l === 'POST /job/stop {"board":3}'), seen.join('|'));
    assert.ok(seen.some((l) => l.startsWith('POST /job/build {"board":3,"need":"x"')), seen.join('|'));
    assert.ok(seen.includes('GET /boards'), seen.join('|'));
    assert.ok(seen.includes('GET /job/log?id=a%2Fb&kind=build'), seen.join('|'));
    assert.ok(seen.includes('GET /job/log?id=a%2Fb&kind=job'), seen.join('|'));
    assert.ok(!seen.some((l) => /\/say|\/lamp|\/look|\/organ|\/frames/.test(l)), 'helpers never reached: ' + seen.join('|'));
  } finally { lab.kill(); fake.close(); fake.closeAllConnections(); }
});

// ---------- board-wizard task 2: helpers for each board under /b/<N>/ ----------
test('per-board say: /b/2/say speaks as the heart, the bare /say still as memory', async () => {
  said.length = 0;
  assert.deepEqual(await (await post('/b/2/say', { text: 'the key is turning' })).json(), { spoken: true });
  assert.deepEqual(await (await post('/say', { text: 'I remember' })).json(), { spoken: true });
  assert.deepEqual(said, [{ text: 'the key is turning', organ: 'heart', kind: 'say' }, { text: 'I remember', organ: 'memory', kind: 'say' }]);
});

test('per-board lamp: /b/1/lamp lights G1 (LED 1); /b/3/lamp has no range and names board 3', async () => {
  const n = strips.length;
  const l = await post('/b/1/lamp', { color: '#00ff00', pattern: 'steady', seconds: 1 });
  assert.equal(l.status, 200, JSON.stringify(await l.clone().json()));
  const s = strips.slice(n).at(-1);
  assert.ok(s, 'a strip POST was sent');
  assert.equal(s.url, '/lights');
  assert.ok(s.body.segments.some((g) => g.start === 1 && g.count === 10 && g.color === '#00ff00' && g.on === true), JSON.stringify(s.body.segments));
  const r = await post('/b/3/lamp', { color: '#00ff00', seconds: 1 });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /board 3\b/);
  assert.equal(strips.length, n + 1, 'no strip POST for a board without a range');
});

test('per-board camera and bad board numbers: /b/2/frame is a JPEG; /b/9/say and /b/x/frame are 400', async () => {
  const r = await fetch(base + '/b/2/frame');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const b = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([b[0], b[1], b[b.length - 2], b[b.length - 1]], [0xff, 0xd8, 0xff, 0xd9]);
  said.length = 0;
  const s = await post('/b/9/say', { text: 'x' });
  assert.equal(s.status, 400); assert.deepEqual(await s.json(), { error: 'board: 1..7' });
  assert.deepEqual(said, [], 'nothing spoken for board 9');
  const x = await fetch(base + '/b/x/frame');
  assert.equal(x.status, 400); assert.deepEqual(await x.json(), { error: 'board: 1..7' });
});

test('containment per board: on BIND, /b/2/say, /b/2/frame and /organ are 403', async () => {
  const b = `http://127.0.0.2:${port}`;
  said.length = 0;
  for (const [u, r] of [['/b/2/say', post('/b/2/say', { text: 'x' }, b)], ['/b/2/frame', fetch(b + '/b/2/frame')], ['/organ', fetch(b + '/organ')]]) {
    const res = await r;
    assert.equal(res.status, 403, u);
    assert.match((await res.json()).error, /helpers are for jobs on this PC only/, u);
  }
  assert.equal((await fetch(b + '/b/x/frame')).status, 403, 'BIND refuses before it reads the board number');
  assert.deepEqual(said, []);
});

// ---------- board-wizard task 3: lamps of several boards at once ----------
test('lamps together: /b/1 and /b/7 share one strip POST; when G1 expires only G7 is sent; the lock stays fresh', async () => {
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const lockAge = () => Date.now() - +fs.readFileSync(path.join(tmp, 'strip.lock'), 'utf8');
  await sleep(2500);                                // the earlier tests' lamps (2 s and 1 s) have expired
  const n = strips.length;
  assert.equal((await post('/b/1/lamp', { color: '#00ff00', pattern: 'pulse', seconds: 1 })).status, 200);
  const l7 = await post('/b/7/lamp', { color: '#ff0000', pattern: 'alarm', seconds: 3 });
  assert.equal(l7.status, 200); assert.deepEqual(await l7.json(), { ok: true, seconds: 3 });
  const t7 = Date.now();
  assert.equal(strips.length, n + 2, 'one strip POST per lamp call');
  assert.deepEqual(strips[n].body.segments.map((g) => g.start), [1], 'an earlier lamp has not come back');
  const both = strips.at(-1).body;
  assert.deepEqual(both.segments.map((g) => [g.start, g.count, g.color]), [[1, 10, '#00ff00'], [20, 10, '#ff0000']]);
  assert.deepEqual([both.size, both.step, both.breathe, both.hold], [10, 0.1, 0.2, 4], 'step and breathe of the newest call; hold 3 s + 1');
  assert.ok(lockAge() < 1000, 'lock fresh while both show');
  await sleep(700); assert.ok(lockAge() < 1000, 'lock fresh while both show');
  const m = strips.length;
  await sleep(Math.max(0, t7 + 1500 - Date.now()));
  const after = strips.slice(m);
  assert.ok(after.length >= 1, 'a strip POST when G1 expired');
  const one = after.at(-1).body;
  assert.deepEqual(one.segments.map((g) => [g.start, g.color]), [[20, '#ff0000']]);
  assert.deepEqual([one.step, one.breathe], [0.1, 0.2]);
  assert.ok(one.hold >= 2 && one.hold <= 3, 'hold ' + one.hold);
  assert.ok(lockAge() < 1000, 'lock fresh while G7 shows');
  await sleep(Math.max(0, t7 + 2600 - Date.now())); assert.ok(lockAge() < 1000, 'lock fresh while G7 shows');
  const k = strips.length;
  await sleep(Math.max(0, t7 + 4000 - Date.now()));
  assert.equal(strips.length, k, 'nothing is POSTed when the last lamp expires');
  assert.ok(lockAge() >= 500, 'the lock is no longer refreshed');
});

// ---------- board-wizard task 4: the board's own organ at /b/<N>/organ ----------
test('organ: /b/2/organ is GET /feel?board=2, its status and JSON pass through; a second GET within 250 ms is cached', async () => {
  const n = organsSeen.length;
  const r = await fetch(base + '/b/2/organ');
  assert.equal(r.status, 203);
  assert.equal(r.headers.get('content-type'), 'application/json; charset=utf-8');
  const o = await r.json();
  assert.deepEqual(organsSeen.slice(n), [{ method: 'GET', url: '/feel?board=2', body: '' }]);
  assert.deepEqual(o, { tool: 'feel', board: 2, n: n + 1 });
  const again = await fetch(base + '/b/2/organ');
  assert.equal(again.status, 203);
  assert.deepEqual(await again.json(), o, 'the same answer, from the cache');
  assert.equal(organsSeen.length, n + 1, 'the second GET did not reach organsd');
});

test('organ: POST /b/4/organ {"text":"hi"} is POST /sing?board=4 with that body, never cached; bad bodies are 400', async () => {
  const n = organsSeen.length;
  const r = await post('/b/4/organ', { text: 'hi' });
  assert.equal(r.status, 203);
  assert.deepEqual(await r.json(), { tool: 'sing', board: 4, n: n + 1 });
  assert.equal(organsSeen.length, n + 1);
  const seen = organsSeen.at(-1);
  assert.deepEqual([seen.method, seen.url, JSON.parse(seen.body)], ['POST', '/sing?board=4', { text: 'hi' }]);
  assert.equal((await post('/b/4/organ', { text: 'hi' })).status, 203);
  assert.equal(organsSeen.length, n + 2, 'a POST is never cached');
  assert.equal((await post('/b/4/organ', { text: 'x'.repeat(2100) })).status, 400, 'more than 2 KB');
  assert.equal((await post('/b/4/organ', ['hi'])).status, 400, 'not an object');
  assert.equal((await fetch(base + '/b/4/organ', { method: 'POST', body: '{nope' })).status, 400, 'not JSON');
  assert.equal(organsSeen.length, n + 2, 'bad bodies never reach organsd');
});

test('organ: the bare /organ is board 7 (GET /recall?board=7)', async () => {
  const n = organsSeen.length;
  const r = await fetch(base + '/organ');
  assert.equal(r.status, 203);
  assert.deepEqual(await r.json(), { tool: 'recall', board: 7, n: n + 1 });
  assert.deepEqual(organsSeen.slice(n).map((s) => s.method + ' ' + s.url), ['GET /recall?board=7']);
});

test('organ: organsd down -> 502, and the 502 is not cached', async () => {
  await new Promise((ok) => setTimeout(ok, 300));   // past the cache
  organsDown = true;
  let r;
  try { r = await fetch(base + '/b/6/organ'); } finally { organsDown = false; }
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), { error: 'the organs service is not answering' });
  const n = organsSeen.length;
  const back = await fetch(base + '/b/6/organ');
  assert.equal(back.status, 203);
  assert.deepEqual(organsSeen.slice(n).map((s) => s.method + ' ' + s.url), ['GET /listen?board=6']);
});

test('organ containment: on BIND, /organ and /b/2/organ are 403 and never reach organsd', async () => {
  const b = `http://127.0.0.2:${port}`, n = organsSeen.length;
  for (const u of ['/organ', '/b/2/organ']) {
    const res = await fetch(b + u);
    assert.equal(res.status, 403, u);
    assert.match((await res.json()).error, /helpers are for jobs on this PC only/, u);
  }
  assert.equal(organsSeen.length, n);
});

// ---------- board-wizard task 5: a body for each board ----------
test('a board 2 draft: the planner prompt names board 2, the heart and /organ', async () => {
  const r = await post('/job/draft', { board: 2, need: 'tell me when someone winds the key' });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const prompt = fs.readFileSync(path.join(tmp, 'last-prompt-job-planner.txt'), 'utf8');
  assert.match(prompt, /board 2\b/); assert.match(prompt, /heart/); assert.match(prompt, /\/organ/);
  assert.match(prompt, /winds the key/);
  assert.doesNotMatch(prompt, /board 7's body/i);
});

test('a board 2 build: its folder, body.md and helpers.md are board 2\'s, the unit and the builder get /b/2 and BOARD=2, the plan is spoken as heart', async () => {
  said.length = 0;
  const runs = lines(calls + '.run').length, envs = lines(calls + '.env').length;
  const r = await post('/job/build', { board: 2, need: 'blink when the key turns' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.match(o.id, /^2-/);
  const [agent, cwd] = lines(calls + '.kiro').at(-1).split('|');
  assert.equal(agent, 'job-builder');
  assert.ok(cwd.startsWith(path.join(tmp, 'data', '2') + path.sep), cwd);
  const bodyMd = fs.readFileSync(path.join(cwd, 'body.md'), 'utf8'), helpersMd = fs.readFileSync(path.join(cwd, 'helpers.md'), 'utf8');
  for (const [name, t] of [['body.md', bodyMd], ['helpers.md', helpersMd]]) { assert.match(t, /heart/, name); assert.match(t, /\/b\/2\//, name); }
  assert.match(bodyMd, /board 7's camera, lent to you/);
  assert.match(bodyMd, /no lamp range yet: \/lamp answers 409/);
  assert.match(fs.readFileSync(path.join(tmp, 'last-prompt-job-builder.txt'), 'utf8'), /board 2\b/);

  const args = lines(calls + '.run').slice(runs)[0].split('\x1f').filter(Boolean);
  const has = (...seq) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
  assert.ok(has('-E', `WORKSHOP=http://127.0.0.1:${port}/b/2`), args.join(' '));
  assert.ok(has('-E', 'BOARD=2'), args.join(' '));
  const env = lines(calls + '.env').slice(envs);
  assert.equal(env.length, 1, env.join('\n'));
  const [eAgent, eWorkshop, eBoard] = env[0].split('|');
  assert.equal(eAgent, 'job-builder');
  assert.match(eWorkshop, /\/b\/2$/);
  assert.equal(eBoard, '2');
  assert.deepEqual(said, [{ text: o.plan, organ: 'heart', kind: 'say' }]);

  const st = await (await fetch(base + '/job/status?board=2')).json();
  assert.equal(st.job.id, o.id); assert.equal(st.job.state, 'running');
  assert.equal((await (await post('/job/stop', { board: 2 })).json()).stopped, true);
});

test('a board 7 build: body.md describes the camera as its own', async () => {
  const o = await (await post('/job/build', { board: 7, need: 'count the toys' })).json();
  assert.ok(o.id, JSON.stringify(o));
  const bodyMd = fs.readFileSync(path.join(tmp, 'data/7', o.id.replace(/^7-/, ''), 'body.md'), 'utf8');
  assert.match(bodyMd, /your own camera/);
  assert.doesNotMatch(bodyMd, /lent to you/);
  await post('/job/stop', { board: 7 });
});

test('the board rule: a draft for board 9 and a build for board 0 or "x" are 400; nothing is called', async () => {
  const kiros = lines(calls + '.kiro').length;
  for (const [u, o] of [['/job/draft', { board: 9, need: 'x' }], ['/job/build', { board: 0, need: 'x' }], ['/job/build', { board: 'x', need: 'x' }],
    ['/job/stop', { board: 0 }]]) {
    const r = await post(u, o);
    assert.equal(r.status, 400, u + ' ' + JSON.stringify(o));
    assert.deepEqual(await r.json(), { error: 'board: 1..7' });
  }
  const s = await fetch(base + '/job/status?board=9');
  assert.equal(s.status, 400); assert.deepEqual(await s.json(), { error: 'board: 1..7' });
  assert.equal(lines(calls + '.kiro').length, kiros, 'no kiro-cli call');
});

// ---------- board-wizard task 6: the board row's data and live build output ----------
test('/boards: G1..G7 with organ and colour; the hub says board 2 real, board 3 sim, the others not answering; lamps G1 and G7', async () => {
  const r = await fetch(base + '/boards');
  assert.equal(r.status, 200);
  const { boards } = await r.json();
  assert.deepEqual(boards.map((b) => [b.board, b.label]), [1, 2, 3, 4, 5, 6, 7].map((n) => [n, 'G' + n]));
  assert.deepEqual(boards.map((b) => b.organ), ['lights', 'heart', 'light', 'voice', 'eyes', 'ears', 'memory']);
  for (const b of boards) assert.match(b.color, /^#[0-9a-f]{6}$/i, b.label);
  assert.equal(boards[1].color, '#ff4d6d');
  assert.deepEqual(boards.map((b) => b.truth), ['not answering', 'real', 'sim', 'not answering', 'not answering', 'not answering', 'not answering']);
  assert.deepEqual(boards.map((b) => b.lamp), [true, false, false, false, false, false, true]);
  assert.ok(boards.every((b) => b.building === false));
  assert.equal(boards[0].job, null, 'no job ever on G1');
  assert.deepEqual(Object.keys(boards[1].job).sort(), ['id', 'plan', 'state']);
  assert.match(boards[1].job.id, /^2-/);
});

test('/boards: the hub not answering (past the 2 s cache) -> every truth is "not known"', async () => {
  hubDown = true;
  try {
    await new Promise((ok) => setTimeout(ok, 2100));
    const { boards } = await (await fetch(base + '/boards')).json();
    assert.deepEqual(boards.map((b) => b.truth), Array(7).fill('not known'));
    assert.deepEqual(boards.map((b) => b.organ), ['lights', 'heart', 'light', 'voice', 'eyes', 'ears', 'memory'], 'organs still from serenade.md');
  } finally { hubDown = false; }
});

test('a slow build on board 5: mid-build the status shows the build in state building and kind=build already holds its output', async () => {
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const pending = post('/job/build', { board: 5, need: 'SLOWBUILD tell me when someone is in the room' });
  let st, logText = '';
  for (let i = 0; i < 40; i++) {
    st = await (await fetch(base + '/job/status?board=5')).json();
    if (st.build) logText = await (await fetch(base + '/job/log?id=' + encodeURIComponent(st.build.id) + '&kind=build')).text();
    if (/thinking about SLOWBUILD/.test(logText)) break;
    await sleep(25);
  }
  assert.equal(st.building, true, JSON.stringify(st));
  assert.ok(st.build, JSON.stringify(st));
  assert.match(st.build.id, /^5-/);
  assert.equal(st.build.state, 'building');
  assert.match(st.build.need, /SLOWBUILD/);
  assert.ok(st.build.createdAt);
  assert.match(logText, /thinking about SLOWBUILD/, 'the build log holds the printed line mid-build');
  const row = (await (await fetch(base + '/boards')).json()).boards;
  assert.equal(row[4].building, true);
  assert.equal(row[4].job.id, st.build.id);
  assert.equal(row[4].job.state, 'building');

  const r = await pending;
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.equal(o.id, st.build.id);
  const after = await (await fetch(base + '/job/status?board=5')).json();
  assert.equal(after.building, false);
  assert.equal(after.build.id, o.id); assert.equal(after.build.state, 'running');
  assert.match(await (await fetch(base + '/job/log?id=' + encodeURIComponent(o.id) + '&kind=build')).text(), /thinking about SLOWBUILD[\s\S]*done/);
  assert.equal(await (await fetch(base + '/job/log?id=' + encodeURIComponent(o.id) + '&kind=job')).text(), '');
  assert.equal((await fetch(base + '/job/log?id=' + encodeURIComponent(o.id) + '&kind=nope')).status, 400);
  assert.equal((await fetch(base + '/job/log?id=nope&kind=build')).status, 404);
  assert.equal((await (await post('/job/stop', { board: 5 })).json()).stopped, true);
});

// ---------- board-wizard task 8: the wizard page with the board row ----------
test('tune-lab serves web/ears/wizard.html at /ears/wizard(.html) and /ears/board7(.html); the page has the board row and sends the board', async () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'web/ears/board7.html')), 'web/ears/board7.html is removed');
  const src = fs.readFileSync(path.join(ROOT, 'web/ears/wizard.html'), 'utf8');
  const fake = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  const fp = await listen(fake), lp = await freePort();
  const lab = spawn(process.execPath, [path.join(ROOT, 'tools/tune-lab.mjs')], { env: { ...process.env, LAB_PORT: String(lp), WORKSHOP_URL: `http://127.0.0.1:${fp}`, VIOLIN_WORKER: 'http://127.0.0.1:9', NOTES_WORKER: 'http://127.0.0.1:9' } });
  try {
    const lb = `http://127.0.0.1:${lp}/ears`;
    for (let i = 0; i < 100; i++) { try { await fetch(lb + '/wizard'); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } }
    for (const p of ['/wizard', '/wizard.html', '/board7', '/board7.html']) {
      const r = await fetch(lb + p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /^text\/html/, p);
      assert.equal(await r.text(), src, p + ' serves web/ears/wizard.html');
    }
  } finally { lab.kill(); fake.close(); fake.closeAllConnections(); }
  assert.match(src, /<title>Give a board a job<\/title>/);
  assert.match(src, /<h1>Give a board a job<\/h1>/);
  // the board row: one straight row (flex, no wrap, scrolls sideways), seven tiles G1..G7 filled from api/job/boards
  assert.match(src, /id="boards"/);
  assert.match(src, /#boards\{[^}]*display:flex[^}]*flex-wrap:nowrap[^}]*overflow-x:auto/);
  assert.match(src, /\[1, 2, 3, 4, 5, 6, 7\]/);
  assert.match(src, /fetch\('api\/job\/boards'/);
  assert.match(src, /'not known'/);
  assert.match(src, /'no lamp'/);
  assert.match(src, /history\.replaceState/);
  // the build log, the job log, and the board in draft, build, stop and status
  assert.match(src, /kind=build/);
  assert.match(src, /api\('draft', \{ board: [^}]*need/);
  assert.match(src, /api\('build', \{ board: [^}]*task/);
  assert.match(src, /api\('stop', \{ board \}\)/);
  assert.match(src, /api\('status\?board=' \+/);
  assert.match(src, /Board 7's camera, shared by every board/);
  assert.match(src, /fetch\('api\/job\/stream'/);
  assert.match(src, /fetch\('api\/job\/frame'/);
  assert.match(src, /id="mic"/);
});

// ---------- board-wizard task 10: the builder finds its agent and may run its test ----------
test('the builder runs with a copy of job-builder.json in its folder and --trust-tools=shell; the planner and the eyes do not', async () => {
  const n = lines(calls + '.args').length;
  assert.equal((await post('/job/draft', { board: 3, need: 'watch the flame' })).status, 200);
  assert.equal((await post('/b/3/look', { question: 'is the candle lit?' })).status, 200);
  const r = await post('/job/build', { board: 3, need: 'tell me when the candle goes out' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  const dir = path.join(tmp, 'data/3', o.id.replace(/^3-/, ''));
  const copy = path.join(dir, '.kiro/agents/job-builder.json');
  assert.ok(fs.existsSync(copy), 'the job folder holds .kiro/agents/job-builder.json');
  assert.ok(fs.readFileSync(copy).equals(fs.readFileSync(path.join(ROOT, '.kiro/agents/job-builder.json'))), 'byte-identical to the repo\'s file');

  const calls10 = lines(calls + '.args').slice(n).map((l) => l.split('\x1f').filter(Boolean));
  const of = (a) => calls10.filter((c) => c[c.indexOf('--agent') + 1] === a);
  assert.deepEqual(calls10.map((c) => c[c.indexOf('--agent') + 1]), ['job-planner', 'eyes', 'job-builder'], calls10.join('\n'));
  assert.deepEqual(of('job-builder')[0], ['chat', '--no-interactive', '--agent', 'job-builder', '--trust-tools=shell']);
  for (const a of ['job-planner', 'eyes']) assert.ok(!of(a)[0].some((x) => x.startsWith('--trust-tools')), a + ': ' + of(a)[0].join(' '));
  assert.equal((await (await post('/job/stop', { board: 3 })).json()).stopped, true);
});

// ---------- board-wizard task 11: the concert job and restarts ----------
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function waitFor(what, fn, ms = 1000) {               // fn's first truthy answer within ms, else a failure naming what
  const t0 = Date.now(); let last;
  for (;;) { last = await fn(); if (last) return last; if (Date.now() - t0 > ms) assert.fail(what + ' (not within ' + ms + ' ms)'); await sleep(20); }
}
const getJson = async (u, b = base) => (await fetch(b + u)).json();
const sets = (from = 0) => engineSeen.slice(from).filter((s) => s.method === 'POST' && s.url === '/engine/set').map((s) => JSON.parse(s.body));
const setWith = (from, mute) => sets(from).filter((o) => JSON.stringify(o) === JSON.stringify({ mute })).length;

test('concert: G2 and G4 join; the others are muted and the engine gets that mute', async () => {
  const n = engineSeen.length;
  const r = await post('/job/concert', { boards: [4, 2, 2] });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  assert.deepEqual(o.boards, [2, 4]);
  assert.deepEqual(o.mute, ['flute', 'inner', 'perc', 'strings', 'trumpet']);
  await waitFor('the fake engine got the mute', () => setWith(n, ['flute', 'inner', 'perc', 'strings', 'trumpet']) === 1);
  const g = await waitFor('GET /job/concert shows the mute applied', async () => { const x = await getJson('/job/concert'); return x.engine.applied && x; });
  assert.deepEqual(g.engine, { answering: true, state: 'idle', applied: true });
  assert.deepEqual(g.boards, [2, 4]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'data/concert.json'), 'utf8')), { boards: [2, 4] });
});

test('concert: a new engine (overrides emptied) gets the mute again, and no set is sent while it matches', async () => {
  const want = ['flute', 'inner', 'perc', 'strings', 'trumpet'];
  const n = engineSeen.length;
  newEngine();
  await waitFor('the new engine got the mute again', () => setWith(n, want) === 1);
  const m = engineSeen.length;
  await sleep(700);
  assert.ok(engineSeen.slice(m).some((s) => s.method === 'GET' && s.url === '/engine/status'), 'the poller still reads the status');
  assert.deepEqual(sets(m), [], 'no set while the engine already has the mute');
  assert.equal(sets(n).length, 1);
});

test('concert: board 7, [], [9] and "x" are 400; the band is unchanged', async () => {
  const r7 = await post('/job/concert', { boards: [7] });
  assert.equal(r7.status, 400); assert.deepEqual(await r7.json(), { error: 'board 7 has no part in the concert' });
  const r27 = await post('/job/concert', { boards: [3, 7] });
  assert.equal(r27.status, 400); assert.match((await r27.json()).error, /board 7 has no part in the concert/);
  for (const boards of [[], [9], 'x', [0], ['y'], null]) {
    const r = await post('/job/concert', { boards });
    assert.equal(r.status, 400, JSON.stringify(boards)); assert.deepEqual(await r.json(), { error: 'board: 1..7' });
  }
  assert.deepEqual((await getJson('/job/concert')).boards, [2, 4]);
});

test('concert: a board that is building is 409, and no board joins', async () => {
  const pending = post('/job/build', { board: 6, need: 'SLOWBUILD listen for a second waltz' });
  await waitFor('board 6 is building', async () => (await getJson('/job/status?board=6')).building, 2000);
  const r = await post('/job/concert', { boards: [3, 6] });
  assert.equal(r.status, 409); assert.match((await r.json()).error, /board 6\b/);
  assert.deepEqual((await getJson('/job/concert')).boards, [2, 4], 'board 3 did not join either');
  const b = await pending;
  assert.equal(b.status, 200, JSON.stringify(await b.clone().json()));
  assert.equal((await (await post('/job/stop', { board: 6 })).json()).stopped, true);
});

test('concert: a board with a running built job joins; its unit is stopped', async () => {
  const o = await (await post('/job/build', { board: 5, need: 'tell me who is in the room' })).json();
  assert.ok(o.id, JSON.stringify(o));
  const unit = (await getJson('/jobs')).jobs.find((j) => j.id === o.id) && JSON.parse(fs.readFileSync(path.join(tmp, 'data/5', o.id.replace(/^5-/, ''), 'job.json'), 'utf8')).unit;
  const stops = lines(calls + '.ctl').filter((l) => l === `--user stop ${unit}`).length;
  const n = engineSeen.length;
  const r = await post('/job/concert', { boards: [5] });
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.deepEqual(c.boards, [2, 4, 5]);
  assert.deepEqual(c.mute, ['inner', 'perc', 'strings', 'trumpet']);
  assert.equal(lines(calls + '.ctl').filter((l) => l === `--user stop ${unit}`).length, stops + 1, 'the fake systemctl stopped ' + unit);
  const st = await getJson('/job/status?board=5');
  assert.equal(st.job.id, o.id); assert.equal(st.job.state, 'stopped');
  assert.equal(st.concert, 'flute');
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'data/5', o.id.replace(/^5-/, ''), 'job.json'), 'utf8')).stopReason, 'replaced by the concert job');
  await waitFor('the engine got the new mute', () => setWith(n, ['inner', 'perc', 'strings', 'trumpet']) === 1);
});

test('concert: /boards and /job/status say each board\'s part', async () => {
  const { boards } = await getJson('/boards');
  assert.deepEqual(boards.map((b) => b.concert), [null, 'bass', null, 'the tune', 'flute', null, null]);
  assert.deepEqual(Object.keys(boards[1].job).sort(), ['id', 'plan', 'state'], 'concert is beside job, not in it');
  const st = await getJson('/job/status?board=2');
  assert.equal(st.concert, 'bass');
  assert.equal((await getJson('/job/status?board=1')).concert, null);
});

test('concert: stop takes the board out of the band; bass is muted again', async () => {
  const n = engineSeen.length;
  const r = await post('/job/stop', { board: 2 });
  const o = await r.json();
  assert.equal(r.status, 200);
  assert.equal(o.stopped, true); assert.equal(o.left, true); assert.ok('id' in o);
  const c = await getJson('/job/concert');
  assert.deepEqual(c.boards, [4, 5]);
  assert.deepEqual(c.mute, ['bass', 'inner', 'perc', 'strings', 'trumpet']);
  await waitFor('the engine got the mute with bass', () => setWith(n, ['bass', 'inner', 'perc', 'strings', 'trumpet']) === 1);
  assert.equal((await getJson('/job/status?board=2')).concert, null);
  const again = await (await post('/job/stop', { board: 2 })).json();
  assert.equal(again.left, false); assert.equal(again.stopped, false);
});

test('concert: the last one out sends {"mute": null} once, then the poller stops', async () => {
  const n = engineSeen.length;
  assert.equal((await (await post('/job/stop', { board: 4 })).json()).left, true);
  assert.equal((await (await post('/job/stop', { board: 5 })).json()).left, true);
  await waitFor('the engine got {"mute": null}', () => setWith(n, null) === 1);
  const m = engineSeen.length;
  await sleep(700);
  assert.equal(setWith(n, null), 1, 'once');
  assert.deepEqual(engineSeen.slice(m), [], 'nothing reaches the engine while the band is empty');
  const c = await getJson('/job/concert');
  assert.deepEqual([c.boards, c.mute], [[], []]);
  assert.equal('mute' in engineOverrides, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'data/concert.json'), 'utf8')), { boards: [] });
});

test('concert: the engine down is not an error; once it is back the mute is applied', async () => {
  const want = ['bass', 'flute', 'inner', 'perc', 'trumpet', 'violin'];
  engineDown = true;
  try {
    const r = await post('/job/concert', { boards: [3] });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).boards, [3]);
    await waitFor('GET /job/concert says the engine is not answering', async () => (await getJson('/job/concert')).engine.answering === false);
    await sleep(500);
    assert.equal((await getJson('/job/concert')).engine.answering, false, 'still polling, still not answering');
  } finally { engineDown = false; }
  const n = engineSeen.length;
  await waitFor('the engine got the mute once it was back', () => setWith(n, want) === 1);
  await waitFor('applied', async () => (await getJson('/job/concert')).engine.applied);
  assert.equal((await (await post('/job/stop', { board: 3 })).json()).left, true);
  await waitFor('the engine got {"mute": null}', () => setWith(n, null) === 1);
});

test('concert: a newly built job on a board in the band takes it out of the band', async () => {
  assert.deepEqual((await (await post('/job/concert', { boards: [1] })).json()).boards, [1]);
  const n = engineSeen.length;
  const r = await post('/job/build', { board: 1, need: 'glow when someone winds the key' });
  const o = await r.json();
  assert.equal(r.status, 200, JSON.stringify(o));
  const c = await getJson('/job/concert');
  assert.deepEqual([c.boards, c.mute], [[], []]);
  const st = await getJson('/job/status?board=1');
  assert.equal(st.job.id, o.id); assert.equal(st.job.state, 'running'); assert.equal(st.concert, null);
  await waitFor('the engine got {"mute": null}', () => setWith(n, null) === 1);
  assert.equal((await (await post('/job/stop', { board: 1 })).json()).stopped, true);
});

test('concert: CONCERT_PARTS agrees with ROLES in tools/concert_engine.py', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools/concert_engine.py'), 'utf8');
  const dict = /^ROLES = \{([\s\S]*?)\}\s*$/m.exec(src);
  assert.ok(dict, 'the ROLES dict literal');
  const roles = {};
  for (const m of dict[1].matchAll(/'(\w+)':\s*\('[^']*',\s*(\d+)/g)) roles[m[1]] = +m[2];
  const perc = /^ROLES\['perc'\]\s*=\s*\('[^']*',\s*(\d+)/m.exec(src);
  assert.ok(perc, "ROLES['perc']"); roles.perc = +perc[1];
  assert.equal(Object.keys(roles).length, 7, JSON.stringify(roles));
  const { parts } = await getJson('/job/concert');
  for (const [role, board] of Object.entries(roles)) assert.ok(parts[board] && parts[board].roles.includes(role), `${role} is board ${board}'s: ${JSON.stringify(parts)}`);
  const listed = Object.entries(parts).flatMap(([b, p]) => p.roles.map((r) => [r, +b]));
  assert.deepEqual(listed.map(([r]) => r).sort(), Object.keys(roles).sort(), 'parts holds no other role');
  for (const [r, b] of listed) assert.equal(roles[r], b, r);
  assert.ok(!parts[7], 'board 7 has no part');
  assert.deepEqual(Object.keys(parts).map(Number), [1, 2, 3, 4, 5, 6]);
  for (const p of Object.values(parts)) assert.equal(typeof p.part, 'string');
});

test('restart: a second workshop on the same data keeps a running job running and stoppable, and keeps the band', async () => {
  const o = await (await post('/job/build', { board: 7, need: 'keep counting the toys' })).json();
  assert.ok(o.id, JSON.stringify(o));
  const unit = JSON.parse(fs.readFileSync(path.join(tmp, 'data/7', o.id.replace(/^7-/, ''), 'job.json'), 'utf8')).unit;
  assert.deepEqual((await (await post('/job/concert', { boards: [3] })).json()).boards, [3]);
  const p2 = await freePort(), b2 = `http://127.0.0.1:${p2}`;
  let out2 = '';
  const ws2 = spawn(process.execPath, [path.join(ROOT, 'tools/workshop.mjs')], { env: { ...wsEnv, PORT: String(p2), BIND: '127.0.0.1' } });
  ws2.stdout.on('data', (d) => (out2 += d)); ws2.stderr.on('data', (d) => (out2 += d));
  try {
    await waitFor('the second workshop came up: ' + out2, async () => { try { return (await fetch(b2 + '/jobs')).status === 200; } catch { return false; } }, 10000);
    const st = await getJson('/job/status?board=7', b2);
    assert.equal(st.job.id, o.id); assert.equal(st.job.state, 'running');
    const row = (await getJson('/boards', b2)).boards;
    assert.equal(row[6].job.id, o.id); assert.equal(row[6].job.state, 'running');
    assert.deepEqual((await getJson('/job/concert', b2)).boards, [3]);
    assert.equal(row[2].concert, 'strings');
    const stops = lines(calls + '.ctl').filter((l) => l === `--user stop ${unit}`).length;
    const s = await (await post('/job/stop', { board: 7 }, b2)).json();
    assert.equal(s.stopped, true); assert.equal(s.id, o.id); assert.equal(s.left, false);
    assert.equal(lines(calls + '.ctl').filter((l) => l === `--user stop ${unit}`).length, stops + 1, 'the fake systemctl stopped ' + unit);
    assert.equal((await getJson('/job/status?board=7', b2)).job.state, 'stopped');
  } finally {
    const gone = new Promise((ok) => ws2.once('exit', ok)); ws2.kill(); await gone;
  }
  assert.equal((await (await post('/job/stop', { board: 3 })).json()).left, true);
  assert.deepEqual((await getJson('/job/concert')).boards, []);
  assert.equal((await getJson('/job/status?board=7')).job.state, 'ended', 'the first workshop sees the unit gone');
});

// ---------- board-wizard task 12: tune-lab passes the concert job through ----------
test('tune-lab concert passthrough: POST and GET /api/job/concert reach the workshop; bad boards are 400 and never reach it', async () => {
  const seen = [];
  const fake = http.createServer(async (req, res) => {
    const b = await readBody(req); seen.push(req.method + ' ' + req.url + (b ? ' ' + b : ''));
    if (req.method === 'POST' && req.url === '/job/concert') { res.writeHead(409, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'fake says no', got: JSON.parse(b) })); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"boards":[2,4],"fake":true}');
  });
  const fp = await listen(fake), lp = await freePort();
  const lab = spawn(process.execPath, [path.join(ROOT, 'tools/tune-lab.mjs')], { env: { ...process.env, LAB_PORT: String(lp), WORKSHOP_URL: `http://127.0.0.1:${fp}`, VIOLIN_WORKER: 'http://127.0.0.1:9', NOTES_WORKER: 'http://127.0.0.1:9' } });
  try {
    const lb = `http://127.0.0.1:${lp}/ears`;
    for (let i = 0; i < 100; i++) { try { await fetch(lb + '/wizard'); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } }
    const a = await post('/api/job/concert', { boards: [2, 4] }, lb);
    assert.equal(a.status, 409); assert.deepEqual(await a.json(), { error: 'fake says no', got: { boards: [2, 4] } });
    assert.equal(seen.at(-1), 'POST /job/concert {"boards":[2,4]}');
    const s = await post('/api/job/concert', { boards: ['5'] }, lb);
    assert.equal(s.status, 409); assert.deepEqual((await s.json()).got, { boards: [5] });
    assert.equal(seen.at(-1), 'POST /job/concert {"boards":[5]}');
    const g = await fetch(lb + '/api/job/concert');
    assert.equal(g.status, 200); assert.deepEqual(await g.json(), { boards: [2, 4], fake: true });
    assert.equal(seen.at(-1), 'GET /job/concert');
    const n = seen.length;
    for (const body of [{ boards: [] }, { boards: [9] }, { boards: 'x' }, { boards: [1, 2, 3, 4, 5, 6, 7, 1] }, {}]) {
      const r = await post('/api/job/concert', body, lb);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.deepEqual(await r.json(), { error: 'boards: 1 to 7 boards, each 1..7' }, JSON.stringify(body));
    }
    assert.equal(seen.length, n, 'a bad concert body reached the workshop: ' + seen.slice(n).join('|'));
  } finally { lab.kill(); fake.close(); fake.closeAllConnections(); }
});

// ---------- board-wizard task 13: the page picks several boards and gives them the concert ----------
test('the wizard page picks several boards (?boards=), writes one task per board, and gives them the concert', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web/ears/wizard.html'), 'utf8');
  // ?boards=2,4,5 is read (sorted, unique), ?board=N is one board, the default is 7; the picks are written back to the URL
  const m = /const picksIn = (.*);\n/.exec(src);
  assert.ok(m, 'the page has picksIn');
  const picksIn = new Function('URLSearchParams', 'return ' + m[1])(URLSearchParams);
  assert.deepEqual(picksIn('?boards=5,2,4,2'), [2, 4, 5]);
  assert.deepEqual(picksIn('?boards=9,x,3'), [3]);
  assert.deepEqual(picksIn('?board=3'), [3]);
  assert.deepEqual(picksIn('?boards=6&board=3'), [6]);
  assert.deepEqual(picksIn(''), [7]);
  assert.deepEqual(picksIn('?board=9&boards=0'), [7]);
  assert.match(src, /'boards=' \+ picked\.join\(','\)/);
  assert.match(src, /history\.replaceState/);
  // the tiles toggle, and the last picked board stays picked
  assert.match(src, /el\.onclick = \(\) => toggle\(n\)/);
  assert.match(src, /if \(picked\.length === 1\) return;/);
  // one draft per picked board, all at once; a late answer for changed picks is dropped; Start builds each board
  assert.match(src, /list\.map\(async \(n\) => \{[^]*?api\('draft', \{ board: n, need/);
  assert.match(src, /if \(seq !== draftSeq\) return;/);
  assert.match(src, /list\.map\(async \(n\) => \{[^]*?api\('build', \{ board: n, need, task/);
  // the concert job: POST the picked boards except G7, GET the band every few seconds
  assert.match(src, /Give them the concert/);
  assert.match(src, /picked\.filter\(\(n\) => n !== 7\)/);
  assert.match(src, /api\('concert', \{ boards \}\)/);
  assert.match(src, /fetch\('api\/job\/concert'/);
  assert.match(src, /setInterval\(pollConcert, \d+\)/);
  assert.match(src, /G7 has no part in the concert/);
  assert.match(src, /G7 sits out/);
  assert.match(src, /'In the concert: '/);
  assert.match(src, /No board has the concert job: the live concert plays with all six boards, as before/);
  assert.match(src, /<a href="\.\/">[^<]*<\/a>: Start the live concert there on the phone and wind the box/);
  assert.match(src, /The instruments are played by this PC's GPU; each board's lamp on board 1's strip follows its part\./);
  assert.match(src, /'concert: ' \+ b\.concert/);
  // one card per picked board with its Stop and its two logs in <details>, the first card's open
  assert.match(src, /el\('details'\)/);
  assert.match(src, /'Kiro at work '/);
  assert.match(src, /'What the job wrote'/);
  assert.match(src, /if \(i === 0\) \{ c\.bd\.open = true; c\.jd\.open = true; \}/);
  assert.match(src, /\(j && j\.state === 'running'\) \|\| s\.concert/);
});
