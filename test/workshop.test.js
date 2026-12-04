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

let ws, wsOut = '', camera, hub, strip, port, base, said = [], strips = [], hubDown = false;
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
    res.writeHead(404); res.end();
  });
  const hubPort = await listen(hub);
  strip = http.createServer(async (req, res) => { strips.push({ url: req.url, body: JSON.parse((await readBody(req)) || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  const stripPort = await listen(strip);

  // fake kiro-cli: job-builder writes job.py, test.py, plan.txt in its cwd; eyes answers
  const kiro = sh('kiro-cli', `
agent=""; while [ $# -gt 0 ]; do [ "$1" = "--agent" ] && agent="$2"; shift; done
input="$(cat)"
echo "$agent|$PWD" >> ${calls}.kiro
echo "$input" > "${tmp}/last-prompt-$agent.txt"
if [ "$agent" = "job-builder" ]; then
  if echo "$input" | grep -q "FAILME"; then echo "cannot do it" ; exit 0; fi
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
  ws = spawn(process.execPath, [path.join(ROOT, 'tools/workshop.mjs')], {
    env: { ...process.env, PORT: String(port), BIND: '127.0.0.2', CAMERA: `http://127.0.0.1:${camPort}`, HUB: `http://127.0.0.1:${hubPort}`,
      KIRO_BIN: kiro, SYSTEMD_RUN: sysrun, SYSTEMCTL: sysctl, JOB_PY: '/fake/venv/bin/python', WORKSHOP_DATA: path.join(tmp, 'data'),
      STRIP_URL: `http://127.0.0.1:${stripPort}`, LAMP_MAP: lampMap, LAMP_LOCK: path.join(tmp, 'strip.lock'), KIT_BOARDS: boards },
  });
  ws.stdout.on('data', (d) => (wsOut += d)); ws.stderr.on('data', (d) => (wsOut += d));
  for (let i = 0; i < 100; i++) { try { const r = await fetch(base + '/frame'); if (r.status === 200) return; } catch {} await new Promise((ok) => setTimeout(ok, 100)); }
  throw new Error('workshop did not come up: ' + wsOut);
});
test.after(() => { ws && ws.kill(); camera.close(); hub.close(); strip.close(); camera.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); });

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
  const lab = spawn(process.execPath, [path.join(ROOT, 'tools/tune-lab.mjs')], { env: { ...process.env, LAB_PORT: String(lp), WORKSHOP_URL: `http://127.0.0.1:${fp}` } });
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
    assert.equal((await post('/api/job/say', { text: 'x' }, lb)).status, 404);
    assert.equal((await fetch(lb + '/api/job/lamp')).status, 404);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(seen.includes('GET /job/status?board=7'));
    assert.ok(seen.some((l) => l === 'POST /job/draft {"board":7,"need":"x"}'), seen.join('|'));
    assert.ok(seen.some((l) => l === 'POST /job/stop {"board":7}'));
    assert.ok(seen.some((l) => l.startsWith('POST /job/build {"board":7,"need":"x"')));
    assert.ok(!seen.some((l) => /\/say|\/lamp|\/look/.test(l)), 'helpers never reached');
  } finally { lab.kill(); fake.close(); fake.closeAllConnections(); }
});
