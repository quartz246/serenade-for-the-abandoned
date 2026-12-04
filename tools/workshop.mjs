// The workshop: board 7's helper on the PC. Spec: .kiro/specs/board7-helper/ (R1-R6).
// A person tells board 7 a job in words; board 7's agent POSTs it to /job/build; a Kiro agent (job-builder) writes and tests the
// program in the job's own folder (data/workshop/<board>/<UTC>-<slug>/), the workshop starts it as a transient user unit under a
// memory cap, stops the board's previous job and speaks the plan.
//
// Two listeners:
//   127.0.0.1:PORT  everything: the jobs' helpers (/frame /frames /say /lamp /look) and the job API
//   BIND:PORT       (boards' interface; skipped when BIND is 127.0.0.1) only the job API, only for the boards' addresses
// Job API:   POST /job/draft {board, need} -> {task:{what,how,steps}}   (Kiro writes the task for the owner to read; nothing starts)
//            POST /job/build {board, need, task?} -> {id, plan, spoken}   (task = the approved draft, handed to the builder)
//              GET /job/status?board=7   POST /job/stop {board}
//            GET /job/log?id=   GET /jobs
// Helpers:   GET /frame (latest JPEG)   GET /frames?since=<ms epoch> -> {frames:[{t, jpg:<base64>}]}   POST /say {text}
//            POST /lamp {color, pattern, level, seconds}   POST /look {question} -> {answer}
// env: PORT (8310), BIND (192.168.2.21), CAMERA (http://192.168.2.34:8304), HUB (http://127.0.0.1:8190), KIRO_BIN, JOB_PY,
//      SYSTEMD_RUN, SYSTEMCTL, WORKSHOP_DATA (data/workshop), KIT_BOARDS, STRIP_URL (http://192.168.2.25:8300), LAMP_MAP,
//      LAMP_LOCK, LAMP_RANGE ("start,count": board 7's lamp when lamp-map.json has no G7), BUILD_MS (600000)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const E = process.env;
const PORT = +E.PORT || 8310, BIND = E.BIND || '192.168.2.21';
const CAMERA = (E.CAMERA || 'http://192.168.2.34:8304').replace(/\/$/, '');
const HUB = (E.HUB || 'http://127.0.0.1:8190').replace(/\/$/, '');
const KIRO = E.KIRO_BIN || path.join(os.homedir(), '.local/bin/kiro-cli');
const JOB_PY = E.JOB_PY || path.join(os.homedir(), 'venvs/musicgen/bin/python');
const SYSTEMD_RUN = E.SYSTEMD_RUN || 'systemd-run', SYSTEMCTL = E.SYSTEMCTL || 'systemctl';
const DATA = E.WORKSHOP_DATA || path.join(ROOT, 'data/workshop');
const STRIP_URL = (E.STRIP_URL || 'http://192.168.2.25:8300').replace(/\/$/, '');
const LAMP_MAP = E.LAMP_MAP || path.join(ROOT, 'data/lamp-map.json');
const LAMP_LOCK = E.LAMP_LOCK || path.join(ROOT, 'data/kit-strip.lock');
const BUILD_MS = +E.BUILD_MS || 600000;
const KIRO_ORGAN = 'memory';                        // board 7's organ: the hub speaks it through the phone
const HELPERS = `http://127.0.0.1:${PORT}`;
const KEEP_MS = 10000;

const clean = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '').trim();
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- what board 7 has, and the helpers (written into every job folder, and into the builder's prompt) ----------
const BODY = `Board 7's body (what you have, and what you do not):
- Eyes: a Logitech C525 camera on board 7 (/dev/video0), streamed to this PC, several frames a second, 640x480 JPEG. ${CAMERA}/stream, ${CAMERA}/frame.jpg and the helpers below.
- A lamp: a range of 10 LEDs on board 1's strip, any colour, any blink pattern. Use it to show a mood: a question, noticing, happy, anger, danger.
- A voice: speech through the phone, which plays to a Bluetooth speaker.
- Kiro, to think and to look at a picture (the /look helper).
- This PC's GPU, to run programs (the Galileo itself is far too weak for vision).
- You cannot move, touch, smell, hear on your own, or reach the internet except to download open models.`;
const HELPER_DOC = `Helpers (HTTP on this PC; WORKSHOP env var is ${HELPERS}, CAMERA env var is ${CAMERA}):
- GET  ${HELPERS}/frame                      -> latest camera JPEG (503 if the camera is silent). Header x-frame-age-ms says how old it is.
- GET  ${HELPERS}/frames?since=<ms epoch>    -> {"frames":[{"t":<ms epoch>,"jpg":"<base64>"}]}, the last 10 s at most.
- POST ${HELPERS}/say   {"text":"..."}       -> speaks through the phone (max 300 chars). Answer {"spoken":true|false}.
- POST ${HELPERS}/lamp  {"color":"#rrggbb","pattern":"steady|blink|fast|alarm|pulse" or [1,0,1,...],"level":0..1,"seconds":0.2..60}
                                              -> shows the lamp for that long, then the room's lamps come back. A new call replaces the old one.
- POST ${HELPERS}/look  {"question":"..."}   -> {"answer":"..."}: Kiro looks at the latest frame and answers in a sentence. Slow (several seconds): use it to double-check, never as the trigger.`;

// ---------- camera ingest: the latest frame and the last 10 s, from board 7's multipart /stream ----------
const frames = [];                                  // {t, buf}
let camera = { connected: false, frames: 0, lastError: null };
function ingest() {
  const again = (why) => { camera.connected = false; camera.lastError = why; setTimeout(ingest, 2000).unref(); };
  const req = http.get(CAMERA + '/stream', (res) => {
    if (res.statusCode !== 200) { res.resume(); return again('HTTP ' + res.statusCode); }
    camera.connected = true; camera.lastError = null;
    let buf = Buffer.alloc(0);
    res.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const a = buf.indexOf(Buffer.from([0xff, 0xd8]));
        if (a < 0) { buf = Buffer.alloc(0); break; }
        const b = buf.indexOf(Buffer.from([0xff, 0xd9]), a + 2);
        if (b < 0) { buf = buf.subarray(a); break; }
        const now = Date.now();
        frames.push({ t: now, buf: Buffer.from(buf.subarray(a, b + 2)) }); camera.frames++;
        while (frames.length && now - frames[0].t > KEEP_MS) frames.shift();
        buf = buf.subarray(b + 2);
      }
      if (buf.length > 4e6) buf = Buffer.alloc(0);
    });
    res.on('end', () => again('stream ended')); res.on('error', (e) => again(e.message));
  });
  req.on('error', (e) => again(e.message));
}

// ---------- small helpers ----------
const send = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
const body = (req, max = 8000) => new Promise((ok, no) => {
  let s = ''; req.on('data', (d) => { s += d; if (s.length > max) { no(new Error('too big')); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(e); } }); req.on('error', no);
});
function run(bin, args, { input, cwd = ROOT, ms = 60000, env } = {}) {
  return new Promise((resolve) => {
    let p; try { p = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: env || process.env }); } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    let out = '', err = '', done = false;
    const end = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} end({ code: -1, out, err: err + ` (killed after ${ms / 1000} s)` }); }, ms);
    p.on('error', (e) => end({ code: -1, out, err: e.code === 'ENOENT' ? `${bin} is not installed` : e.message }));
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => end({ code, out, err }));
    p.stdin.on('error', () => {}); p.stdin.end(input == null ? '' : input);
  });
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'job';
const utc = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

// ---------- jobs ----------
const jobs = new Map();                             // id -> meta (also written to <dir>/job.json)
const current = new Map();                          // board -> id
const building = new Set();
const saveJob = (j) => { try { fs.writeFileSync(path.join(j.dir, 'job.json'), JSON.stringify(j, null, 1)); } catch {} };
function loadJobs() {
  try {
    for (const b of fs.readdirSync(DATA)) {
      if (!/^\d+$/.test(b)) continue;
      for (const d of fs.readdirSync(path.join(DATA, b))) {
        try { const j = JSON.parse(fs.readFileSync(path.join(DATA, b, d, 'job.json'), 'utf8')); jobs.set(j.id, j); if (j.state === 'running') j.state = 'unknown (workshop restarted)'; } catch {}
      }
    }
  } catch {}
}
const unitActive = async (j) => (await run(SYSTEMCTL, ['--user', 'is-active', j.unit], { ms: 8000 })).out.trim() === 'active';
async function stopJob(j, why) {
  if (!j || j.state !== 'running') return false;
  await run(SYSTEMCTL, ['--user', 'stop', j.unit], { ms: 15000 });
  j.state = 'stopped'; j.stoppedAt = new Date().toISOString(); j.stopReason = why; saveJob(j);
  if (current.get(j.board) === j.id) current.delete(j.board);
  log('stopped', j.id, why); return true;
}
async function say(text) {
  try {
    const r = await fetch(HUB + '/heart/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: String(text).slice(0, 300), organ: KIRO_ORGAN, kind: 'say' }), signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch { return false; }
}

// ---------- the task: the owner's words as what / how / steps, shown on the wizard page before anything is built ----------
const str = (x, n) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '');
function cleanTask(t) {
  if (!t || typeof t !== 'object') return null;
  const what = str(t.what, 400), how = str(t.how, 600);
  const steps = Array.isArray(t.steps) ? t.steps.map((x) => str(x, 200)).filter(Boolean).slice(0, 8) : [];
  return what && how && steps.length ? { what, how, steps } : null;
}
function parseTask(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return cleanTask(JSON.parse(text.slice(a, b + 1))); } catch { return null; }
}
function plannerPrompt(need) {
  return `The owner of board 7 said, in plain words:\n${need}\n\nTurn it into a task. Answer with ONLY one JSON object, no other text: {"what":"what the owner wants, one sentence","how":"how board 7 does it with its camera, lamp and voice, two sentences at most","steps":["3 to 6 short steps, in order"]}. Say plainly in "how" if board 7 cannot do part of it.\n\n${BODY}`;
}
async function draft(need) {
  const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'job-planner'], { input: plannerPrompt(need), ms: 90000 });
  const task = r.code === 0 ? parseTask(clean(r.out)) : null;
  return task ? { code: 200, o: { task } } : { code: 502, o: { error: r.code !== 0 ? `kiro-cli failed (exit ${r.code}): ${clean(r.err || r.out).slice(0, 200)}` : 'Kiro did not answer with a task; try again' } };
}

function builderPrompt(need, dir, prev, task) {
  return `You are building a job for board 7 in this folder (${dir}). Read body.md and helpers.md here first.

THE OWNER SAID:
${need}

${task ? `THE TASK THE OWNER READ AND APPROVED (build exactly this):\nWhat: ${task.what}\nHow: ${task.how}\nSteps:\n${task.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n` : ''}${prev ? `A job is already running for this board. Its program is in previous_job.py and its words were: "${prev.need}". If the new words change it, adapt it; if they replace it, start fresh.\n\n` : ''}Write job.py (the long-running program) and test.py (runs your detection logic against the live frames from the /frames helper and prints what it saw), run test.py, fix what fails, then write plan.txt: ONE short sentence, in first person, of what you will do ("I will warn you if you close the box with fewer than two of these."). Do not start job.py yourself: the workshop starts it. End by saying "done".

${BODY}

${HELPER_DOC}`;
}

async function build(boardN, need, task) {
  const board = String(boardN), t0 = Date.now();
  const id0 = `${utc()}-${slug(need)}`, dir = path.join(DATA, board, id0), id = `${board}-${id0}`;
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  const prevId = current.get(board), prev = prevId ? jobs.get(prevId) : null;
  fs.writeFileSync(path.join(dir, 'need.txt'), need + '\n');
  if (task) fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify(task, null, 1) + '\n');
  fs.writeFileSync(path.join(dir, 'body.md'), BODY + '\n');
  fs.writeFileSync(path.join(dir, 'helpers.md'), HELPER_DOC + '\n');
  if (prev) try { fs.copyFileSync(path.join(prev.dir, 'job.py'), path.join(dir, 'previous_job.py')); } catch {}
  const j = { id, board: +board, need, dir, plan: null, state: 'building', unit: `workshop-job-${board}-${id0.replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 120), createdAt: new Date().toISOString() };
  jobs.set(id, j); saveJob(j);
  const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'job-builder'], { input: builderPrompt(need, dir, prev, task), cwd: dir, ms: BUILD_MS });
  fs.writeFileSync(path.join(dir, 'build.log'), clean(r.out) + (r.err ? '\n--- stderr ---\n' + clean(r.err) : '') + '\n');
  const fail = (m) => { j.state = 'failed'; j.error = m; saveJob(j); return { error: m, id }; };
  if (r.code !== 0) return fail(`kiro-cli failed (exit ${r.code}): ${clean(r.err || r.out).slice(0, 300)}`);
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (!has('job.py') || !has('plan.txt')) return fail('the job builder did not write job.py and plan.txt');
  j.plan = fs.readFileSync(path.join(dir, 'plan.txt'), 'utf8').split('\n').map((s) => s.trim()).find(Boolean)?.slice(0, 300);
  if (!j.plan) return fail('plan.txt is empty');
  if (prev) await stopJob(prev, 'replaced by ' + id);
  const args = ['--user', `--unit=${j.unit}`, '--collect', '-p', 'MemoryMax=6G', '-p', `WorkingDirectory=${dir}`,
    '-p', `StandardOutput=append:${path.join(dir, 'job.log')}`, '-p', `StandardError=append:${path.join(dir, 'job.log')}`,
    '-E', 'CUDA_VISIBLE_DEVICES=1', '-E', `WORKSHOP=${HELPERS}`, '-E', `CAMERA=${CAMERA}`, '-E', `HF_HOME=${path.join(dir, 'cache')}`, '-E', 'PYTHONUNBUFFERED=1',
    JOB_PY, 'job.py'];
  j.cmd = [SYSTEMD_RUN, ...args];
  const s = await run(SYSTEMD_RUN, args, { cwd: dir, ms: 15000 });
  if (s.code !== 0) return fail(`could not start the job: ${clean(s.err || s.out).slice(0, 300)}`);
  j.state = 'running'; j.startedAt = new Date().toISOString(); j.buildMs = Date.now() - t0; current.set(board, id); saveJob(j);
  const spoken = await say(j.plan);
  log('job', id, 'running;', j.plan);
  return { id, plan: j.plan, spoken };
}

// ---------- helpers: lamp and look ----------
const PATTERNS = { steady: { p: null }, blink: { p: [1, 1, 0, 0], step: 0.25 }, fast: { p: [1, 0], step: 0.15 }, alarm: { p: [1, 0, 1, 0, 0, 0], step: 0.1 }, pulse: { p: null, breathe: 1 } };
let lampTimer = null;
function lampRange() {
  try { const l = JSON.parse(fs.readFileSync(LAMP_MAP, 'utf8')).lamps; if (l && l.G7) return l.G7; } catch {}
  const m = /^(\d+),(\d+)$/.exec(E.LAMP_RANGE || ''); return m ? { start: +m[1], count: +m[2] } : null;
}
async function lamp(d) {
  const range = lampRange(); if (!range) return { code: 409, o: { error: 'board 7 has no lamp range (no G7 in data/lamp-map.json, no LAMP_RANGE)' } };
  const color = /^#[0-9a-fA-F]{6}$/.test(d.color) ? d.color : '#ffd27a';
  const named = typeof d.pattern === 'string' ? PATTERNS[d.pattern] : null;
  if (typeof d.pattern === 'string' && !named) return { code: 400, o: { error: 'pattern: ' + Object.keys(PATTERNS).join('|') + ' or an array of 0/1' } };
  const pattern = Array.isArray(d.pattern) ? d.pattern.slice(0, 64).map((x) => (x ? 1 : 0)) : named ? named.p : null;
  const level = Math.max(0.03, Math.min(1, d.level == null ? 1 : +d.level || 0));
  const seconds = Math.max(0.2, Math.min(60, +d.seconds || 3));
  const post = () => fetch(STRIP_URL + '/lights', { method: 'POST', body: JSON.stringify({ segments: [{ on: true, color, level, pattern, ...range }], size: 10, step: (named && named.step) || +d.step || 0.25, breathe: named && named.breathe != null ? named.breathe : 0.2, hold: Math.ceil(seconds) + 1 }), signal: AbortSignal.timeout(1500) });
  const lock = () => { try { fs.writeFileSync(LAMP_LOCK, String(Date.now())); } catch {} };
  clearInterval(lampTimer); lock();
  let ok = false, error;
  try { const r = await post(); ok = r.ok; if (!ok) error = 'strip answered ' + r.status; } catch (e) { error = e.message; }
  const until = Date.now() + seconds * 1000;
  lampTimer = setInterval(() => { if (Date.now() > until) { clearInterval(lampTimer); lampTimer = null; } else lock(); }, 300); lampTimer.unref();
  return ok ? { code: 200, o: { ok: true, seconds } } : { code: 502, o: { error } };
}
async function look(question) {
  const f = frames.at(-1); if (!f) return { code: 503, o: { error: 'no camera frame yet' } };
  fs.mkdirSync(path.join(DATA, '_look'), { recursive: true });
  const photo = path.join(DATA, '_look', `${Date.now()}.jpg`); fs.writeFileSync(photo, f.buf);
  try {
    const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'eyes'], { input: `Here is the photo: ${photo} . A job on board 7 asks: ${String(question).slice(0, 500)}`, ms: 60000 });
    const answer = clean(r.out).replace(/^>\s?/, '').split('\n').filter((l) => !/^\[tool\]/.test(l.trim())).join(' ').replace(/\s+/g, ' ').trim();
    if (r.code !== 0 || !answer) return { code: 502, o: { error: 'kiro failed: ' + clean(r.err || r.out).slice(0, 200) } };
    return { code: 200, o: { answer, frameAgeMs: Date.now() - f.t } };
  } finally { fs.unlink(photo, () => {}); }
}

// ---------- the two listeners ----------
let ALLOW = new Set(['127.0.0.1']);
try { ALLOW = new Set(['127.0.0.1', ...Object.values(JSON.parse(fs.readFileSync(E.KIT_BOARDS || path.join(ROOT, 'boards/boards.json'), 'utf8'))).map((b) => b.ip).filter(Boolean)]); } catch {}

async function jobApi(req, res, u) {
  const p = u.pathname;
  if (p === '/job/build' && req.method === 'POST') {
    let d; try { d = await body(req, 6000); } catch { return send(res, 400, { error: 'json' }); }
    const board = Math.floor(+d.board || 7), need = String(d.need || '').trim();
    if (board < 1 || board > 7) return send(res, 400, { error: 'board: 1..7' });
    if (!need || need.length > 2000) return send(res, 400, { error: 'need: 1..2000 chars' });
    if (building.has(board)) return send(res, 409, { error: 'board ' + board + ' is still building a job' });
    building.add(board);
    try { const r = await build(board, need, cleanTask(d.task)); return send(res, r.error ? 502 : 200, r); }
    catch (e) { return send(res, 500, { error: e.message }); } finally { building.delete(board); }
  }
  if (p === '/job/draft' && req.method === 'POST') {
    let d; try { d = await body(req, 6000); } catch { return send(res, 400, { error: 'json' }); }
    const need = String(d.need || '').trim();
    if (!need || need.length > 2000) return send(res, 400, { error: 'need: 1..2000 chars' });
    const r = await draft(need); return send(res, r.code, r.o);
  }
  if (p === '/job/status' && req.method === 'GET') {
    const board = String(Math.floor(+u.searchParams.get('board') || 7));
    const j = jobs.get(current.get(board));
    if (j && j.state === 'running' && !(await unitActive(j))) { j.state = 'ended'; j.endedAt = new Date().toISOString(); current.delete(board); saveJob(j); }
    const last = j || [...jobs.values()].filter((x) => String(x.board) === board).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    return send(res, 200, { board: +board, building: building.has(+board), job: last ? { id: last.id, state: last.state, need: last.need, plan: last.plan, startedAt: last.startedAt, error: last.error } : null });
  }
  if (p === '/job/stop' && req.method === 'POST') {
    let d; try { d = await body(req, 1000); } catch { return send(res, 400, { error: 'json' }); }
    const board = String(Math.floor(+d.board || 7)), j = jobs.get(current.get(board));
    const stopped = await stopJob(j, 'asked to stop');
    return send(res, 200, { stopped, id: stopped ? j.id : null });
  }
  if (p === '/job/log' && req.method === 'GET') {
    const j = jobs.get(u.searchParams.get('id') || '');
    if (!j) return send(res, 404, { error: 'no such job' });
    let text = ''; try { text = fs.readFileSync(path.join(j.dir, 'job.log'), 'utf8'); } catch {}
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end(text.slice(-20000));
  }
  if (p === '/jobs' && req.method === 'GET')
    return send(res, 200, { jobs: [...jobs.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((j) => ({ id: j.id, board: j.board, state: j.state, need: j.need, plan: j.plan, createdAt: j.createdAt, dir: path.relative(ROOT, j.dir) })) });
  return false;
}
async function helperApi(req, res, u) {
  const p = u.pathname;
  if (p === '/frame' && req.method === 'GET') {
    const f = frames.at(-1); if (!f) return send(res, 503, { error: 'no camera frame yet', camera });
    res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-frame-age-ms': String(Date.now() - f.t) }); return res.end(f.buf);
  }
  if (p === '/frames' && req.method === 'GET') {
    const since = +u.searchParams.get('since') || 0;
    return send(res, 200, { frames: frames.filter((f) => f.t > since).slice(-60).map((f) => ({ t: f.t, jpg: f.buf.toString('base64') })) });
  }
  if (p === '/say' && req.method === 'POST') {
    let d; try { d = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const text = String(d.text || '').trim(); if (!text) return send(res, 400, { error: 'text' });
    return send(res, 200, { spoken: await say(text) });
  }
  if (p === '/lamp' && req.method === 'POST') {
    let d; try { d = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const r = await lamp(d); return send(res, r.code, r.o);
  }
  if (p === '/look' && req.method === 'POST') {
    let d; try { d = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const q = String(d.question || '').trim(); if (!q) return send(res, 400, { error: 'question' });
    const r = await look(q); return send(res, r.code, r.o);
  }
  if (p === '/status' && req.method === 'GET') return send(res, 200, { camera: { ...camera, buffered: frames.length }, jobs: [...current.values()] });
  return false;
}
const handler = (local) => async (req, res) => {
  try {
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!local && !ALLOW.has(ip)) return send(res, 403, { error: 'not a board' });
    const u = new URL(req.url, 'http://x');
    let r = await jobApi(req, res, u);
    if (r === false && local) r = await helperApi(req, res, u);
    else if (r === false && ['/frame', '/frames', '/say', '/lamp', '/look'].includes(u.pathname)) return send(res, 403, { error: 'helpers are for jobs on this PC only' });
    if (r === false) send(res, 404, { error: 'not found' });
  } catch (e) { if (!res.headersSent) send(res, 500, { error: e.message }); else res.end(); }
};

fs.mkdirSync(DATA, { recursive: true });
loadJobs();
ingest();
http.createServer(handler(true)).listen(PORT, '127.0.0.1', () => log(`workshop helpers on 127.0.0.1:${PORT}, camera ${CAMERA}`));
if (BIND !== '127.0.0.1') http.createServer(handler(false)).listen(PORT, BIND, () => log(`workshop job API on ${BIND}:${PORT} for ${[...ALLOW].join(' ')}`));
