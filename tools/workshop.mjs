// The workshop: the boards' helper on the PC. Specs: .kiro/specs/board7-helper/ (R1-R6), .kiro/specs/board-wizard/ (R1-R10).
// A person tells a board a job in words; it is POSTed to /job/build; a Kiro agent (job-builder) writes and tests the
// program in the job's own folder (data/workshop/<board>/<UTC>-<slug>/), the workshop starts it as a transient user unit under a
// memory cap, stops the board's previous job and speaks the plan.
//
// Two listeners:
//   127.0.0.1:PORT  everything: the jobs' helpers (/b/<N>/frame ... and the bare /frame ... = board 7) and the job API
//   BIND:PORT       (boards' interface; skipped when BIND is 127.0.0.1) only the job API, only for the boards' addresses;
//                   every helper path answers 403 there, bare (/frame /frames /say /lamp /look /organ) or under /b/
// Job API:   POST /job/draft {board, need} -> {task:{what,how,steps}}   (Kiro writes the task for the owner to read; nothing starts)
//            POST /job/build {board, need, task?} -> {id, plan, spoken}   (task = the approved draft, handed to the builder)
//              GET /job/status?board=7 -> {board, building, job, build, concert}
//              (build: the board's newest build {id, need, createdAt, state, error}, state "building" while Kiro works, or null;
//               concert: the board's concert part, e.g. "bass", while it is in the band, else null)
//            POST /job/stop {board} -> {stopped, id, left}   (stops the board's job and takes it out of the band; left: it was
//              in the band; stopped: it stopped a job or left the band)
//            POST /job/concert {boards:[N, ...]} -> as GET /job/concert   (1..6 entries, each an integer 1..6, duplicates dropped;
//              board 7 -> 400 {"error":"board 7 has no part in the concert"}; else 400 {"error":"board: 1..7"}; a board that is
//              building -> 409. Each board's running job is stopped ("replaced by the concert job") and the board joins the band.)
//            GET /job/concert -> {boards, parts, mute, engine:{answering, state, applied}}   (boards: the band, sorted, saved in
//              WORKSHOP_DATA/concert.json; parts: CONCERT_PARTS; mute: the roles of boards 1..6 not in the band, [] when the band
//              is empty; engine: the last poll, applied = the engine's mute override equals mute)
//            The mute poller: every CONCERT_POLL_MS while the band is not empty, GET CONCERT_URL/engine/status and, when its
//              overrides.mute differs from mute, POST CONCERT_URL/engine/set {"mute":[...]} (an engine start empties the
//              overrides). When the band becomes empty: {"mute":null} once, then it stops. The engine not answering is normal.
//            A new built job on a board in the band takes the board out of the band when the job starts.
//            GET /job/log?id=&kind=job|build   (job: the job's log; build: build.log, written live as kiro-cli works,
//              terminal codes stripped; the last 20 KB as text/plain; other kind -> 400, unknown id -> 404)   GET /jobs
//            GET /boards -> {boards:[G1..G7 × {board, label, organ, color, truth, lamp, building, job, concert}]}: truth from the
//              hub's GET /heart/api/state organs[] ("real" | "sim" | "not answering"; "not known" when the hub does not
//              answer; cached 2 s); lamp: has a lamp range; job: current or last {id, state, plan}; concert: its part or null.
//              No systemctl.
//            On load (before the listeners start), a job left "building" by a restart is "failed"; a job saved "running" stays
//              running and is its board's current job (the newest per board) while its unit is active, else it is "ended".
//            board (draft, build, status, stop): missing -> 7, else an integer 1..7, else 400 {"error":"board: 1..7"}.
//            The planner's and builder's prompts, body.md and helpers.md are board N's (bodyFor, helpersFor); the builder
//            and the job run with WORKSHOP=http://127.0.0.1:PORT/b/<N> and BOARD=N.
// Helpers, for board N under /b/<N>/ (N an integer 1..7, else 400 {"error":"board: 1..7"}); the bare path is board 7:
//            GET /b/<N>/frame (latest JPEG)   GET /b/<N>/frames?since=<ms epoch> -> {frames:[{t, jpg:<base64>}]}
//              (board 7's camera, the same for every board)
//            POST /b/<N>/say {text}            (the hub speaks it in board N's organ, ORGANS[N].organ)
//            POST /b/<N>/lamp {color, pattern, level, seconds}   (board N's range G<N> in the lamp map; none -> 409)
//            POST /b/<N>/look {question} -> {answer}   (Kiro's eyes on board 7's latest frame; the question names board N)
//            GET  /b/<N>/organ  -> GET  ORGANS_URL/<own tool>?board=N   (board N's own organ: feel, see, recall ...;
//                                  cached per board for ORGAN_CACHE_MS)
//            POST /b/<N>/organ {...} (a JSON object, at most 2 KB) -> POST ORGANS_URL/<own tool>?board=N, never cached
//              (how the voice sings; up to 2 min). organsd's status, content type and body pass through unchanged;
//              organsd not answering -> 502 {"error":"the organs service is not answering"}
// env: PORT (8310), BIND (192.168.2.21), CAMERA (http://192.168.2.34:8304), HUB (http://127.0.0.1:8190), KIRO_BIN, JOB_PY,
//      SYSTEMD_RUN, SYSTEMCTL, WORKSHOP_DATA (data/workshop), KIT_BOARDS, STRIP_URL (http://192.168.2.25:8300), LAMP_MAP,
//      LAMP_LOCK, LAMP_RANGE ("start,count": board 7's lamp when lamp-map.json has no G7), BUILD_MS (600000),
//      ORGANS_URL (http://127.0.0.1:8195, kit/host/organsd.cjs), ORGAN_CACHE_MS (250),
//      CONCERT_URL (http://127.0.0.1:8198, the violin worker's engine API, tools/violin-worker.py), CONCERT_POLL_MS (1000)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ORGANS, OWN } = require('../kit/host/organs.cjs'); // board -> {organ, ...} from serenade.md; OWN: organ -> its own tool (task 4)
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
const ORGANS_URL = (E.ORGANS_URL || 'http://127.0.0.1:8195').replace(/\/$/, '');
const ORGAN_CACHE_MS = E.ORGAN_CACHE_MS != null && E.ORGAN_CACHE_MS !== '' && Number.isFinite(+E.ORGAN_CACHE_MS) ? Math.max(0, +E.ORGAN_CACHE_MS) : 250;
const CONCERT_URL = (E.CONCERT_URL || 'http://127.0.0.1:8198').replace(/\/$/, '');
const CONCERT_POLL_MS = Math.max(50, +E.CONCERT_POLL_MS || 1000);
const HELPERS = `http://127.0.0.1:${PORT}`;
const KEEP_MS = 10000;

// terminal codes out: CSI (colours, cursor), OSC (titles, links), charset picks; and the carriage returns
const unterm = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b[()][A-Za-z0-9]/g, '').replace(/\r/g, '');
const clean = (s) => unterm(s).trim();
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- what board N has, and its helpers (written into every job folder, and into the planner's and builder's prompts) ----------
// What each organ's own tool gives at $WORKSHOP/organ (the organ table in .kiro/specs/board-wizard/design.md).
const ORGAN_LINE = {
  lights: 'GET /organ -> lamps: every lamp\'s colour, level and pattern on the strip',
  heart: 'GET /organ -> feel: winding, score, threshold, mm, fresh (a VL53L0X at the wind key)',
  light: 'GET /organ -> see: level, base, ratio, flicker, candle yes/no/unknown',
  voice: 'POST /organ {"text":"..."} -> sing: sung out of board 4\'s own jack, answers the seconds played; 409 while busy',
  eyes: 'GET /organ -> look: what the phone camera last saw, in words, and its age',
  ears: 'GET /organ -> listen: loudness, heard, tune, talk; empty while the phone is not listening',
  memory: 'GET /organ -> recall: tunes heard before, last plays',
};
const helperBase = (n) => `${HELPERS}/b/${n}`;
function lampLine(n) {
  const r = lampRange(n);
  return r ? `A lamp: LEDs ${r.start} to ${r.start + r.count - 1} (${r.count} LEDs) on board 1's strip, any colour, any blink pattern. Use it to show a mood: a question, noticing, happy, anger, danger.`
    : 'A lamp: no lamp range yet: /lamp answers 409.';
}
function bodyFor(n) {
  const organ = ORGANS[n].organ;
  const cam = n === 7 ? 'your own camera' : "board 7's camera, lent to you";
  return `Board ${n}'s body (G${n}, the ${organ}; what you have, and what you do not):
- Your organ, the ${organ}, at ${helperBase(n)}/organ: ${ORGAN_LINE[organ]}. It answers "not available" when it has no data; it never makes data up.
- Eyes: ${cam}, a Logitech C525 on board 7 (/dev/video0), streamed to this PC, several frames a second, 640x480 JPEG. ${CAMERA}/stream, ${CAMERA}/frame.jpg and the helpers below.
- ${lampLine(n)}
- A voice: speech in your organ's voice (the ${organ}) through the phone, which plays to a Bluetooth speaker (/say).
- Kiro, to think and to look at a picture (the /look helper).
- This PC's GPU, to run programs (the Galileo itself is far too weak for vision).
- You cannot move, touch, smell, hear on your own, or reach the internet except to download open models.${organ === 'ears'
    ? ' You hear only through your organ, the phone\'s microphone (GET /organ, listen).' : ''}`;
}
function helpersFor(n) {
  const B = helperBase(n), organ = ORGANS[n].organ;
  const organDoc = organ === 'voice'
    ? `- POST ${B}/organ  {"text":"..."}     -> your organ, the voice: sings it out of board 4's own jack; answers the seconds played; 409 while busy.`
    : `- GET  ${B}/organ                      -> your organ, the ${organ} (${OWN[organ]}): ${ORGAN_LINE[organ].replace(/^GET \/organ -> [a-z]+: /, '')}. "not available" when it has no data.`;
  return `Helpers for board ${n} (HTTP on this PC; WORKSHOP env var is ${B}, BOARD env var is ${n}, CAMERA env var is ${CAMERA}):
- GET  ${B}/frame                      -> latest camera JPEG (503 if the camera is silent). Header x-frame-age-ms says how old it is.
- GET  ${B}/frames?since=<ms epoch>    -> {"frames":[{"t":<ms epoch>,"jpg":"<base64>"}]}, the last 10 s at most.
- POST ${B}/say   {"text":"..."}       -> speaks through the phone (max 300 chars), in your organ's voice (the ${organ}). Answer {"spoken":true|false}.
- POST ${B}/lamp  {"color":"#rrggbb","pattern":"steady|blink|fast|alarm|pulse" or [1,0,1,...],"level":0..1,"seconds":0.2..60}
                                              -> shows the lamp for that long, then the room's lamps come back. A new call replaces the old one.${lampRange(n) ? '' : ' Board ' + n + ' has no lamp range yet: it answers 409.'}
- POST ${B}/look  {"question":"..."}   -> {"answer":"..."}: Kiro looks at the latest frame and answers in a sentence. Slow (several seconds): use it to double-check, never as the trigger.
${organDoc}
Reach your organ only through ${B}/organ, never the organs service or the hub directly.`;
}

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
// onData(chunk, 'out'|'err'): called with every stdout and stderr chunk as it arrives (the live build.log)
function run(bin, args, { input, cwd = ROOT, ms = 60000, env, onData } = {}) {
  return new Promise((resolve) => {
    let p; try { p = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: env || process.env }); } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    let out = '', err = '', done = false;
    const end = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} end({ code: -1, out, err: err + ` (killed after ${ms / 1000} s)` }); }, ms);
    p.on('error', (e) => end({ code: -1, out, err: e.code === 'ENOENT' ? `${bin} is not installed` : e.message }));
    const tap = (d, k) => { if (onData) try { onData(d, k); } catch {} };
    p.stdout.on('data', (d) => { out += d; tap(d, 'out'); }); p.stderr.on('data', (d) => { err += d; tap(d, 'err'); });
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
// R10: a job saved "running" keeps running across a restart while its unit is active (the newest per board is the board's
// current job, so it stays stoppable); one whose unit is gone is "ended". A job left "building" is "failed".
async function loadJobs() {
  const running = [];
  try {
    for (const b of fs.readdirSync(DATA)) {
      if (!/^\d+$/.test(b)) continue;
      for (const d of fs.readdirSync(path.join(DATA, b))) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(DATA, b, d, 'job.json'), 'utf8')); jobs.set(j.id, j);
          if (j.state === 'running') running.push(j);
          else if (j.state === 'building') { j.state = 'failed'; j.error = 'the workshop restarted during the build'; saveJob(j); }
        } catch {}
      }
    }
  } catch {}
  const active = await Promise.all(running.map((j) => (j.unit ? unitActive(j) : false)));
  running.forEach((j, i) => { if (!active[i]) { j.state = 'ended'; j.endedAt = new Date().toISOString(); saveJob(j); } });
  for (const j of running.filter((_, i) => active[i]).sort(byNewest)) {
    if (!current.has(String(j.board))) current.set(String(j.board), j.id);
  }
}
const unitActive = async (j) => (await run(SYSTEMCTL, ['--user', 'is-active', j.unit], { ms: 8000 })).out.trim() === 'active';
async function stopJob(j, why) {
  if (!j || j.state !== 'running') return false;
  await run(SYSTEMCTL, ['--user', 'stop', j.unit], { ms: 15000 });
  j.state = 'stopped'; j.stoppedAt = new Date().toISOString(); j.stopReason = why; saveJob(j);
  if (current.get(j.board) === j.id) current.delete(j.board);
  log('stopped', j.id, why); return true;
}
async function say(text, board = 7) {
  const organ = ORGANS[board].organ;                // board N's organ: the hub speaks it through the phone
  try {
    const r = await fetch(HUB + '/heart/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: String(text).slice(0, 300), organ, kind: 'say' }), signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch { return false; }
}

// ---------- the concert job (R9): the band, its mute, and the poller that keeps the engine's mute override on it ----------
// board -> its roles in tools/concert_engine.py ROLES (with ROLES['perc']) and its part in plain words; board 7 has none.
const CONCERT_PARTS = {
  1: { roles: ['trumpet', 'perc'], part: 'trumpet' }, 2: { roles: ['bass'], part: 'bass' }, 3: { roles: ['strings'], part: 'strings' },
  4: { roles: ['violin'], part: 'the tune' }, 5: { roles: ['flute'], part: 'flute' }, 6: { roles: ['inner'], part: 'flute 2' },
};
const CONCERT_FILE = path.join(DATA, 'concert.json');
const band = new Set();                             // the boards with the concert job
let engine = { answering: false, state: null, applied: false };   // the last poll
let concertTimer = null, concertBusy = false, concertAgain = false, concertRelease = false;
const partOf = (n) => (band.has(+n) ? CONCERT_PARTS[+n].part : null);
const bandList = () => [...band].sort((a, b) => a - b);
// who sits out: the roles of boards 1..6 not in the band, sorted; nothing while the band is empty (the concert is left alone)
const wantedMute = () => (band.size ? [1, 2, 3, 4, 5, 6].filter((n) => !band.has(n)).flatMap((n) => CONCERT_PARTS[n].roles).sort() : []);
// the engine's mute override as a sorted list ([] when it has none), or null when it is something else
const muteOf = (m) => (m == null ? [] : Array.isArray(m) ? m.map(String).sort() : null);
const sameMute = (m, want) => { const a = muteOf(m); return !!a && a.length === want.length && a.every((x, i) => x === want[i]); };
function loadBand() {
  try { for (const n of JSON.parse(fs.readFileSync(CONCERT_FILE, 'utf8')).boards || []) if (CONCERT_PARTS[n] && Number.isInteger(n)) band.add(n); } catch {}
}
function saveBand() {
  try { const t = CONCERT_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify({ boards: bandList() }) + '\n'); fs.renameSync(t, CONCERT_FILE); }
  catch (e) { log('concert: could not save the band', e.message); }
}
function setBand(add, remove) {
  const was = band.size;
  for (const n of add || []) band.add(n);
  for (const n of remove || []) band.delete(n);
  saveBand();
  if (band.size) concertRelease = false; else if (was) concertRelease = true;   // the last one out gives the engine its mute back
  concertKick();
}
// the engine's answer (its status), or null when it does not answer (normal: the worker may be down or busy)
async function engineCall(method, p, o) {
  try {
    const r = await fetch(CONCERT_URL + p, method === 'POST'
      ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o), signal: AbortSignal.timeout(1500) }
      : { signal: AbortSignal.timeout(1500) });
    if (!r.ok) { r.body?.cancel().catch(() => {}); return null; }
    const s = await r.json(); return s && typeof s === 'object' ? s : null;
  } catch { return null; }
}
const noteEngine = (s) => {
  engine = s ? { answering: true, state: s.state ?? null, applied: sameMute(s.overrides && s.overrides.mute, wantedMute()) } : { answering: false, state: null, applied: false };
};
async function concertPoll() {
  if (!band.size) {
    if (!concertRelease) return;
    concertRelease = false;
    noteEngine(await engineCall('POST', '/engine/set', { mute: null }));
    log('concert: the band is empty; the engine\'s mute is its own again', engine.answering ? '' : '(the engine did not answer)');
    return;
  }
  const s = await engineCall('GET', '/engine/status'); noteEngine(s);
  if (!s) return;
  const want = wantedMute();
  if (!sameMute(s.overrides && s.overrides.mute, want)) noteEngine(await engineCall('POST', '/engine/set', { mute: want }));
}
// poll now, or right after the poll in flight (never two at once); then every CONCERT_POLL_MS while the band is not empty
function concertKick() {
  if (concertBusy) { concertAgain = true; return; }
  clearTimeout(concertTimer); concertTimer = null; concertBusy = true;
  concertPoll().catch((e) => log('concert: poll', e.message)).finally(() => {
    concertBusy = false;
    if (concertAgain) { concertAgain = false; return concertKick(); }
    if (band.size) { concertTimer = setTimeout(concertKick, CONCERT_POLL_MS); concertTimer.unref(); }
  });
}
const concertView = () => ({ boards: bandList(), parts: CONCERT_PARTS, mute: wantedMute(), engine });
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
function plannerPrompt(need, n) {
  const who = `board ${n} (G${n}, the ${ORGANS[n].organ})`;
  return `The owner of ${who} said, in plain words:\n${need}\n\nTurn it into a task for ${who}. Answer with ONLY one JSON object, no other text: {"what":"what the owner wants, one sentence","how":"how board ${n} does it with its body below (its organ, the camera, its lamp, its voice), two sentences at most","steps":["3 to 6 short steps, in order"]}. Say plainly in "how" if board ${n} cannot do part of it.\n\n${bodyFor(n)}\n\n${helpersFor(n)}`;
}
async function draft(need, n = 7) {
  const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'job-planner'], { input: plannerPrompt(need, n), ms: 90000 });
  const task = r.code === 0 ? parseTask(clean(r.out)) : null;
  return task ? { code: 200, o: { task } } : { code: 502, o: { error: r.code !== 0 ? `kiro-cli failed (exit ${r.code}): ${clean(r.err || r.out).slice(0, 200)}` : 'Kiro did not answer with a task; try again' } };
}

function builderPrompt(need, dir, prev, task, n) {
  return `You are building a job for board ${n} (G${n}, the ${ORGANS[n].organ}) in this folder (${dir}). Read body.md and helpers.md here first: they are board ${n}'s, and your WORKSHOP env var is ${helperBase(n)}.

THE OWNER SAID:
${need}

${task ? `THE TASK THE OWNER READ AND APPROVED (build exactly this):\nWhat: ${task.what}\nHow: ${task.how}\nSteps:\n${task.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n` : ''}${prev ? `A job is already running for this board. Its program is in previous_job.py and its words were: "${prev.need}". If the new words change it, adapt it; if they replace it, start fresh.\n\n` : ''}Write job.py (the long-running program) and test.py (runs your detection logic against the live frames from the /frames helper and prints what it saw), run test.py, fix what fails, then write plan.txt: ONE short sentence, in first person, of what you will do ("I will warn you if you close the box with fewer than two of these."). Do not start job.py yourself: the workshop starts it. End by saying "done".

${bodyFor(n)}

${helpersFor(n)}`;
}

async function build(boardN, need, task) {
  const board = String(boardN), t0 = Date.now();
  const id0 = `${utc()}-${slug(need)}`, dir = path.join(DATA, board, id0), id = `${board}-${id0}`;
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  const prevId = current.get(board), prev = prevId ? jobs.get(prevId) : null;
  fs.writeFileSync(path.join(dir, 'need.txt'), need + '\n');
  if (task) fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify(task, null, 1) + '\n');
  fs.writeFileSync(path.join(dir, 'body.md'), bodyFor(+board) + '\n');
  fs.writeFileSync(path.join(dir, 'helpers.md'), helpersFor(+board) + '\n');
  if (prev) try { fs.copyFileSync(path.join(prev.dir, 'job.py'), path.join(dir, 'previous_job.py')); } catch {}
  const j = { id, board: +board, need, dir, plan: null, state: 'building', unit: `workshop-job-${board}-${id0.replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 120), createdAt: new Date().toISOString() };
  jobs.set(id, j); saveJob(j);
  const wsBase = helperBase(+board);                // the job's own helpers; the bare base is board 7 (R7)
  const buildLog = path.join(dir, 'build.log');     // live: kiro-cli's output as it arrives (R6); rewritten clean at the end
  try { fs.writeFileSync(buildLog, ''); } catch {}
  const fail = (m) => { j.state = 'failed'; j.error = m; saveJob(j); return { error: m, id }; };
  // Kiro CLI finds local agents only in <cwd>/.kiro/agents, and the builder runs in the job folder.
  try {
    fs.mkdirSync(path.join(dir, '.kiro/agents'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, '.kiro/agents/job-builder.json'), path.join(dir, '.kiro/agents/job-builder.json'));
  } catch (e) { return fail(`the builder agent could not be copied into the job folder: ${e.message}`); }
  // --trust-tools=shell: in non-interactive mode Kiro CLI denies every shell command (so test.py) unless it is trusted.
  const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'job-builder', '--trust-tools=shell'], { input: builderPrompt(need, dir, prev, task, +board), cwd: dir, ms: BUILD_MS,
    env: { ...process.env, WORKSHOP: wsBase, CAMERA, BOARD: board }, onData: (d) => { try { fs.appendFileSync(buildLog, d); } catch {} } });
  fs.writeFileSync(buildLog, clean(r.out) + (r.err ? '\n--- stderr ---\n' + clean(r.err) : '') + '\n');
  if (r.code !== 0) return fail(`kiro-cli failed (exit ${r.code}): ${clean(r.err || r.out).slice(0, 300)}`);
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (!has('job.py') || !has('plan.txt')) return fail('the job builder did not write job.py and plan.txt');
  j.plan = fs.readFileSync(path.join(dir, 'plan.txt'), 'utf8').split('\n').map((s) => s.trim()).find(Boolean)?.slice(0, 300);
  if (!j.plan) return fail('plan.txt is empty');
  if (prev) await stopJob(prev, 'replaced by ' + id);
  if (band.has(+board)) { setBand([], [+board]); log('concert:', 'board', board, 'left the band for', id); }   // a new built job replaces the concert job
  const args = ['--user', `--unit=${j.unit}`, '--collect', '-p', 'MemoryMax=6G', '-p', `WorkingDirectory=${dir}`,
    '-p', `StandardOutput=append:${path.join(dir, 'job.log')}`, '-p', `StandardError=append:${path.join(dir, 'job.log')}`,
    '-E', 'CUDA_VISIBLE_DEVICES=1', '-E', `WORKSHOP=${wsBase}`, '-E', `BOARD=${board}`, '-E', `CAMERA=${CAMERA}`, '-E', `HF_HOME=${path.join(dir, 'cache')}`, '-E', 'PYTHONUNBUFFERED=1',
    JOB_PY, 'job.py'];
  j.cmd = [SYSTEMD_RUN, ...args];
  const s = await run(SYSTEMD_RUN, args, { cwd: dir, ms: 15000 });
  if (s.code !== 0) return fail(`could not start the job: ${clean(s.err || s.out).slice(0, 300)}`);
  j.state = 'running'; j.startedAt = new Date().toISOString(); j.buildMs = Date.now() - t0; current.set(board, id); saveJob(j);
  const spoken = await say(j.plan, j.board);
  log('job', id, 'running;', j.plan);
  return { id, plan: j.plan, spoken };
}

// ---------- helpers: lamp and look ----------
const PATTERNS = { steady: { p: null }, blink: { p: [1, 1, 0, 0], step: 0.25 }, fast: { p: [1, 0], step: 0.15 }, alarm: { p: [1, 0, 1, 0, 0, 0], step: 0.1 }, pulse: { p: null, breathe: 1 } };
let lampTimer = null;
function lampRange(board) {
  try { const l = JSON.parse(fs.readFileSync(LAMP_MAP, 'utf8')).lamps; if (l && l['G' + board]) return l['G' + board]; } catch {}
  if (board !== 7) return null;                     // LAMP_RANGE is board 7's fallback only
  const m = /^(\d+),(\d+)$/.exec(E.LAMP_RANGE || ''); return m ? { start: +m[1], count: +m[2] } : null;
}
async function lamp(d, board = 7) {
  const range = lampRange(board);
  if (!range) return { code: 409, o: { error: `board ${board} has no lamp range (no G${board} in data/lamp-map.json${board === 7 ? ', no LAMP_RANGE' : ''})` } };
  const color = /^#[0-9a-fA-F]{6}$/.test(d.color) ? d.color : '#ffd27a';
  const named = typeof d.pattern === 'string' ? PATTERNS[d.pattern] : null;
  if (typeof d.pattern === 'string' && !named) return { code: 400, o: { error: 'pattern: ' + Object.keys(PATTERNS).join('|') + ' or an array of 0/1' } };
  const pattern = Array.isArray(d.pattern) ? d.pattern.slice(0, 64).map((x) => (x ? 1 : 0)) : named ? named.p : null;
  const level = Math.max(0.03, Math.min(1, d.level == null ? 1 : +d.level || 0));
  const seconds = Math.max(0.2, Math.min(60, +d.seconds || 3));
  const step = (named && named.step) || +d.step || 0.25, breathe = named && named.breathe != null ? named.breathe : 0.2;
  lamps.delete(board);                              // re-insert: the Map's last entry is the newest call
  lamps.set(board, { segment: { on: true, color, level, pattern, ...range }, until: Date.now() + seconds * 1000, step, breathe });
  lampLock();
  if (!lampTimer) { lampTimer = setInterval(lampTick, 300); lampTimer.unref(); }
  const r = await stripPost();
  return r.ok ? { code: 200, o: { ok: true, seconds } } : { code: 502, o: { error: r.error } };
}
// R4: every live job lamp goes in ONE strip POST (a POST replaces the whole strip). step and breathe are the newest
// call's, since boardd applies them to the whole strip; hold covers the longest remaining lamp, plus 1 s.
const lamps = new Map();                            // board -> {segment, until, step, breathe}
let stripQueue = Promise.resolve();
const lampLock = () => { try { fs.writeFileSync(LAMP_LOCK, String(Date.now())); } catch {} };
function stripPost() {                              // serialised, so an older body never lands after a newer one
  const send1 = async () => {
    const live = [...lamps.values()]; if (!live.length) return { ok: true };
    const newest = live.at(-1), left = Math.max(...live.map((l) => l.until)) - Date.now();
    const b = { segments: live.map((l) => l.segment), size: 10, step: newest.step, breathe: newest.breathe, hold: Math.ceil(Math.max(0, left) / 1000) + 1 };
    try { const r = await fetch(STRIP_URL + '/lights', { method: 'POST', body: JSON.stringify(b), signal: AbortSignal.timeout(1500) }); return r.ok ? { ok: true } : { ok: false, error: 'strip answered ' + r.status }; }
    catch (e) { return { ok: false, error: e.message }; }
  };
  const p = stripQueue.then(send1); stripQueue = p; return p;
}
function lampTick() {
  const now = Date.now(); let gone = false;
  for (const [b, l] of lamps) if (now > l.until) { lamps.delete(b); gone = true; }
  if (!lamps.size) { clearInterval(lampTimer); lampTimer = null; return; }   // the hub takes the strip back within 6 s
  lampLock();
  if (gone) stripPost().then((r) => { if (!r.ok) log('lamp: strip', r.error); });
}
async function look(question, board = 7) {
  const f = frames.at(-1); if (!f) return { code: 503, o: { error: 'no camera frame yet' } };
  fs.mkdirSync(path.join(DATA, '_look'), { recursive: true });
  const photo = path.join(DATA, '_look', `${Date.now()}.jpg`); fs.writeFileSync(photo, f.buf);
  try {
    const who = `board ${board} (G${board}, the ${ORGANS[board].organ})`;
    const r = await run(KIRO, ['chat', '--no-interactive', '--agent', 'eyes'], { input: `Here is the photo: ${photo} . A job on ${who} asks: ${String(question).slice(0, 500)}`, ms: 60000 });
    const answer = clean(r.out).replace(/^>\s?/, '').split('\n').filter((l) => !/^\[tool\]/.test(l.trim())).join(' ').replace(/\s+/g, ' ').trim();
    if (r.code !== 0 || !answer) return { code: 502, o: { error: 'kiro failed: ' + clean(r.err || r.out).slice(0, 200) } };
    return { code: 200, o: { answer, frameAgeMs: Date.now() - f.t } };
  } finally { fs.unlink(photo, () => {}); }
}

// ---------- helper: the board's own organ, through organsd (R5) ----------
// Body for POST /organ: a JSON object of at most 2 KB, else null (a bigger body is drained, not kept).
const organBody = (req, max = 2048) => new Promise((ok) => {
  const parts = []; let n = 0;
  req.on('data', (d) => { n += d.length; if (n <= max) parts.push(d); });
  req.on('end', () => {
    if (n > max) return ok(null);
    const s = Buffer.concat(parts).toString('utf8');
    if (!s.trim()) return ok({});
    try { const j = JSON.parse(s); ok(j && typeof j === 'object' && !Array.isArray(j) ? j : null); } catch { ok(null); }
  });
  req.on('error', () => ok(null));
});
const organCache = new Map();                       // board -> {t, status, type, buf}: GET answers only, never a 502
// board N's own tool on organsd -> {status, type, buf}, or null when organsd does not answer
async function organ(board, method, data) {
  const tool = OWN[ORGANS[board].organ];
  if (method === 'GET') { const c = organCache.get(board); if (c && Date.now() - c.t < ORGAN_CACHE_MS) return c; }
  try {
    const r = await fetch(`${ORGANS_URL}/${tool}?board=${board}`, method === 'POST'
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(150000) }   // sing: up to 2 min
      : { signal: AbortSignal.timeout(10000) });
    const a = { t: Date.now(), status: r.status, type: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) };
    if (method === 'GET' && a.status !== 502) organCache.set(board, a);
    return a;
  } catch { return null; }
}

// ---------- the two listeners ----------
let ALLOW = new Set(['127.0.0.1']);
try { ALLOW = new Set(['127.0.0.1', ...Object.values(JSON.parse(fs.readFileSync(E.KIT_BOARDS || path.join(ROOT, 'boards/boards.json'), 'utf8'))).map((b) => b.ip).filter(Boolean)]); } catch {}

// One board rule for the job API: missing (undefined or null) -> 7; else an integer 1..7 (a number, or its digit as a
// string, as in ?board=), else null (the caller answers 400 {"error":"board: 1..7"}).
function boardOf(v) {
  if (v === undefined || v === null) return 7;
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^[1-7]$/.test(s) ? +s : null;
}
const BAD_BOARD = { error: 'board: 1..7' };
// The row's truth (R1), from the hub's own record: GET HUB/heart/api/state organs[] -> board -> "real" | "sim" |
// "not answering"; the hub not answering (error, 3 s timeout, not 200) -> every board "not known". Cached 2 s.
const HUB_CACHE_MS = 2000;
let hubState = { t: 0, p: null };
function hubTruth() {
  if (hubState.p && Date.now() - hubState.t < HUB_CACHE_MS) return hubState.p;
  const p = (async () => {
    try {
      const r = await fetch(HUB + '/heart/api/state', { signal: AbortSignal.timeout(3000) });
      if (r.status !== 200) { r.body?.cancel().catch(() => {}); return null; }
      const s = await r.json(), m = new Map();
      for (const o of Array.isArray(s && s.organs) ? s.organs : []) if (o && /^[1-7]$/.test(String(o.board))) m.set(+o.board, o.real === true ? 'real' : o.sim === true ? 'sim' : 'not answering');
      return m;
    } catch { return null; }
  })();
  hubState = { t: Date.now(), p }; return p;
}
const byNewest = (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);
const newestOf = (n) => [...jobs.values()].filter((x) => String(x.board) === String(n)).sort(byNewest)[0] || null;
const jobOf = (n) => jobs.get(current.get(String(n))) || newestOf(n);   // the board's current job, else its last
async function boardsRow() {
  const truth = await hubTruth();
  return [1, 2, 3, 4, 5, 6, 7].map((n) => {
    const j = jobOf(n);
    return { board: n, label: 'G' + n, organ: ORGANS[n].organ, color: ORGANS[n].color,
      truth: truth ? truth.get(n) || 'not answering' : 'not known', lamp: !!lampRange(n), building: building.has(n),
      job: j ? { id: j.id, state: j.state, plan: j.plan } : null, concert: partOf(n) };
  });
}
async function jobApi(req, res, u) {
  const p = u.pathname;
  if (p === '/job/build' && req.method === 'POST') {
    let d; try { d = await body(req, 6000); } catch { return send(res, 400, { error: 'json' }); }
    const board = boardOf(d.board), need = String(d.need || '').trim();
    if (board === null) return send(res, 400, BAD_BOARD);
    if (!need || need.length > 2000) return send(res, 400, { error: 'need: 1..2000 chars' });
    if (building.has(board)) return send(res, 409, { error: 'board ' + board + ' is still building a job' });
    building.add(board);
    try { const r = await build(board, need, cleanTask(d.task)); return send(res, r.error ? 502 : 200, r); }
    catch (e) { return send(res, 500, { error: e.message }); } finally { building.delete(board); }
  }
  if (p === '/job/draft' && req.method === 'POST') {
    let d; try { d = await body(req, 6000); } catch { return send(res, 400, { error: 'json' }); }
    const board = boardOf(d.board), need = String(d.need || '').trim();
    if (board === null) return send(res, 400, BAD_BOARD);
    if (!need || need.length > 2000) return send(res, 400, { error: 'need: 1..2000 chars' });
    const r = await draft(need, board); return send(res, r.code, r.o);
  }
  if (p === '/job/status' && req.method === 'GET') {
    const n = boardOf(u.searchParams.get('board'));
    if (n === null) return send(res, 400, BAD_BOARD);
    const board = String(n), j = jobs.get(current.get(board));
    if (j && j.state === 'running' && !(await unitActive(j))) { j.state = 'ended'; j.endedAt = new Date().toISOString(); current.delete(board); saveJob(j); }
    const last = j || newestOf(board), nb = newestOf(board);
    return send(res, 200, { board: +board, building: building.has(+board), job: last ? { id: last.id, state: last.state, need: last.need, plan: last.plan, startedAt: last.startedAt, error: last.error } : null,
      build: nb ? { id: nb.id, need: nb.need, createdAt: nb.createdAt, state: nb.state, error: nb.error } : null, concert: partOf(board) });
  }
  if (p === '/boards' && req.method === 'GET') return send(res, 200, { boards: await boardsRow() });   // jobs in memory only: no systemctl
  if (p === '/job/stop' && req.method === 'POST') {
    let d; try { d = await body(req, 1000); } catch { return send(res, 400, { error: 'json' }); }
    const n = boardOf(d.board);
    if (n === null) return send(res, 400, BAD_BOARD);
    const board = String(n), j = jobs.get(current.get(board));
    const stopped = await stopJob(j, 'asked to stop');
    const left = band.has(n);
    if (left) setBand([], [n]);
    return send(res, 200, { stopped: stopped || left, id: stopped ? j.id : null, left });
  }
  if (p === '/job/concert' && req.method === 'GET') return send(res, 200, concertView());
  if (p === '/job/concert' && req.method === 'POST') {
    let d; try { d = await body(req, 1000); } catch { return send(res, 400, { error: 'json' }); }
    const list = d && Array.isArray(d.boards) ? d.boards : null;
    if (!list || !list.length || list.length > 12) return send(res, 400, BAD_BOARD);
    const ns = list.map((v) => (v === undefined || v === null ? null : boardOf(v)));
    if (ns.some((x) => x === null)) return send(res, 400, BAD_BOARD);
    if (ns.includes(7)) return send(res, 400, { error: 'board 7 has no part in the concert' });
    const want = [...new Set(ns)].sort((a, b) => a - b);
    const busy = want.find((x) => building.has(x));
    if (busy) return send(res, 409, { error: 'board ' + busy + ' is still building a job' });
    for (const x of want) await stopJob(jobs.get(current.get(String(x))), 'replaced by the concert job');
    setBand(want, []);
    log('concert: the band is', bandList().map((x) => `G${x} (${CONCERT_PARTS[x].part})`).join(', '));
    return send(res, 200, concertView());
  }
  if (p === '/job/log' && req.method === 'GET') {
    const kind = u.searchParams.get('kind') || 'job';
    if (kind !== 'job' && kind !== 'build') return send(res, 400, { error: 'kind: job|build' });
    const j = jobs.get(u.searchParams.get('id') || '');
    if (!j) return send(res, 404, { error: 'no such job' });
    let text = ''; try { text = fs.readFileSync(path.join(j.dir, kind + '.log'), 'utf8'); } catch {}
    if (kind === 'build') text = unterm(text);
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end(text.slice(-20000));
  }
  if (p === '/jobs' && req.method === 'GET')
    return send(res, 200, { jobs: [...jobs.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((j) => ({ id: j.id, board: j.board, state: j.state, need: j.need, plan: j.plan, createdAt: j.createdAt, dir: path.relative(ROOT, j.dir) })) });
  return false;
}
// /b/<N>/<helper> -> board N; the bare /<helper> -> board 7 (R7). {board, p, bare} or {error} when N is not an integer 1..7.
const HELPER_PATHS = ['/frame', '/frames', '/say', '/lamp', '/look', '/organ'];
const isHelperPath = (p) => HELPER_PATHS.includes(p) || p === '/b' || p.startsWith('/b/');
function helperTarget(pathname) {
  const m = /^\/b\/([^/]*)(\/.*)?$/.exec(pathname);
  if (!m) return { board: 7, p: pathname, bare: true };
  if (!/^[1-7]$/.test(m[1])) return { error: 'board: 1..7' };
  return { board: +m[1], p: m[2] || '/', bare: false };
}
async function helperApi(req, res, u) {
  const t = helperTarget(u.pathname);
  if (t.error) return send(res, 400, { error: t.error });
  const { board, p } = t;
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
    return send(res, 200, { spoken: await say(text, board) });
  }
  if (p === '/lamp' && req.method === 'POST') {
    let d; try { d = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const r = await lamp(d, board); return send(res, r.code, r.o);
  }
  if (p === '/look' && req.method === 'POST') {
    let d; try { d = await body(req, 2000); } catch { return send(res, 400, { error: 'json' }); }
    const q = String(d.question || '').trim(); if (!q) return send(res, 400, { error: 'question' });
    const r = await look(q, board); return send(res, r.code, r.o);
  }
  if (p === '/organ' && (req.method === 'GET' || req.method === 'POST')) {
    let d;
    if (req.method === 'POST') { d = await organBody(req); if (d === null) return send(res, 400, { error: 'body: a JSON object of at most 2 KB' }); }
    const a = await organ(board, req.method, d);
    if (!a) return send(res, 502, { error: 'the organs service is not answering' });
    const h = { 'cache-control': 'no-store' }; if (a.type) h['content-type'] = a.type;
    res.writeHead(a.status, h); return res.end(a.buf);
  }
  if (t.bare && p === '/status' && req.method === 'GET') return send(res, 200, { camera: { ...camera, buffered: frames.length }, jobs: [...current.values()] });
  return false;
}
const handler = (local) => async (req, res) => {
  try {
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!local && !ALLOW.has(ip)) return send(res, 403, { error: 'not a board' });
    const u = new URL(req.url, 'http://x');
    // the boards' interface serves no helpers, in either form; checked before the board number
    if (!local && isHelperPath(u.pathname)) return send(res, 403, { error: 'helpers are for jobs on this PC only' });
    let r = await jobApi(req, res, u);
    if (r === false && local) r = await helperApi(req, res, u);
    if (r === false) send(res, 404, { error: 'not found' });
  } catch (e) { if (!res.headersSent) send(res, 500, { error: e.message }); else res.end(); }
};

fs.mkdirSync(DATA, { recursive: true });
await loadJobs();                                   // async (systemctl is-active), and done before the listeners start (R10)
loadBand();
if (band.size) concertKick();
ingest();
http.createServer(handler(true)).listen(PORT, '127.0.0.1', () => log(`workshop helpers on 127.0.0.1:${PORT}, camera ${CAMERA}`));
if (BIND !== '127.0.0.1') http.createServer(handler(false)).listen(PORT, BIND, () => log(`workshop job API on ${BIND}:${PORT} for ${[...ALLOW].join(' ')}`));
