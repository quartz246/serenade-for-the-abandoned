// tools/concert-gate.mjs against a fake instruments worker, a fake tune lab, a fake GPU lock and a fake encoder:
// no GPU, no Kiro, nothing outside this machine. One test opens a socket on 127.0.0.1 (Range and the body limit live in
// the http layer); one runs the real ffmpeg when it is installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGate, parseWav, wavBytes, halve, toSixteen, wavHead, cleanFeel, ffmpegAudio, findFfmpeg, DEFAULT_FEEL, DEFAULT_WORDS, ROLES, INSTRUMENTS } from '../tools/concert-gate.mjs';

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));
const ORIGIN = 'https://serenade-for-the-abandoned.pages.dev';
// what the engine's session log holds for one rehearsal (the kinds the gate keeps, and two it drops)
const EVENTS = [
  { seq: 1, time: 1.5, st: 0, kind: 'feel', feel: { form: ['soft', 'melody', 'counter'], mute: [], intensity: 0.8, style: 'legato', harmony: 'dark', reverb: 0.62, drone: true, variety: 0.5, motion: 'flowing', seed: 5, genre: 'cinematic' } },
  { seq: 2, time: 2, st: 2.5, kind: 'feed', chunk_t: 0, chunk_s: 2.5, rms: 0.01, heard: 14, new_notes: 12, notes_10s: 12, detect_ms: 55 },
  { seq: 3, time: 2, st: 2.5, kind: 'key', key: 'A minor', notes: 19 },
  { seq: 4, time: 3, st: 5, kind: 'beat', bpm: 127.5, fit: 0.86, period: 0.47 },
  { seq: 5, time: 3, st: 5, kind: 'state', old: 'listening', new: 'drone' },
  { seq: 6, time: 3, st: 5, kind: 'log', at: 5, msg: 'beat and key found: the drone starts' },
  { seq: 7, time: 3, st: 5, kind: 'plan', block: 1, section: 'drone', roles: ['strings'], start: 10.56, dur: 3.47 },
  { seq: 8, time: 3, st: 5, kind: 'render', block: 1, ms: 422 },
  { seq: 9, time: 3, st: 7.5, kind: 'loop_search', heard_s: 7.5 },
  { seq: 10, time: 4, st: 10, kind: 'clock', speed: 1, fit: 0.5 },
  { seq: 11, time: 5, st: 12, kind: 'stop', why: 'the box stopped', at: 12 },
];
const KEPT = EVENTS.filter((e) => !['render', 'loop_search'].includes(e.kind));

function fakeWorker(dirs, clock, o = {}) {
  const st = { sets: [], calls: [], rehearsals: [], live: { state: 'listening', events: [] }, down: false, hold: false, fail: false, pieces: 3, frames: 64, perPoll: 1, pollEvents: EVENTS.length, session: true, n: 0, streams: new Map(), ...o };
  // 32000 Hz stereo: left = the frame's place in the whole concert, right = minus that
  const pieceWav = (n, frames) => { if (st.corrupt) return Buffer.from('this is not a wav file: only words, long enough to be read as one'); const data = Buffer.alloc(frames * 4); for (let i = 0; i < frames; i++) { const v = n * st.frames + i; data.writeInt16LE(v, i * 4); data.writeInt16LE(-v, i * 4 + 2); } return wavBytes({ channels: 2, rate: 32000, data }); };
  const boards = Object.fromEntries(ROLES.map((r) => [String(r.board), { board: r.board, role: r.role, roles: [r.role], instrument: r.role === 'strings' ? 'haunt' : r.default, colour: '#ffd27a', state: 'silent', level: 0, section: 'tutti', last_render_ms: 806 }]));
  // ---- a fake LIVE engine, for real-time sessions (the shapes of the worker's /engine/start, feed, set, blocks, debug) ----
  // The box "plays" while the fed samples are not zero. Beat and key come at 5 s and the loop at 10 s; from 5 s on every
  // feed plans blocks of 2.5 s (with half a second of tail) until 5 s ahead. After 4 s of silence the box "stopped": the
  // blocks are cut a quarter of a second after the last sound, and a last chord of 2 s starts there. A block's samples
  // are 100 x its number (+7 when the strings are on "haunt"), left plus and right minus, so a test can read the mix.
  const round2 = (x) => Math.round(x * 100) / 100;
  const ev = (e, kind, data) => { e.events.push({ seq: ++e.seq, time: clock.t / 1000, st: round2(e.t), kind, ...data }); };
  const playingNow = (e) => e.state === 'drone' || e.state === 'locked';
  const blockOf = (e, start, dur, section) => {
    const id = ++e.bid, v = 100 * id + (e.picks.strings === 'haunt' ? 7 : 0), frames = Math.round((dur + 0.5) * 16000), data = Buffer.alloc(frames * 4);
    for (let i = 0; i < frames; i++) { data.writeInt16LE(v, i * 4); data.writeInt16LE(-v, i * 4 + 2); }
    const file = path.join(dirs.labDir, `engine-${id % 40}.wav`), b = { id, kind: 'music', start, dur, section, roles: ['strings'], planned_at: e.t, render_ms: 400, notes: { strings: [] }, th: [0, 1], j: 0,
      env: { 3: Array(Math.round((dur + 0.5) * 10)).fill(0.5) }, fps: 10, tracks: [{ board: 3, role: 'strings', instrument: 'violin', color: '#ff9f1c' }], seconds: dur + 0.5 };
    e.blocks.push(b);
    ev(e, 'plan', { block: id, section, roles: ['strings'], start: round2(start), dur: round2(dur), lead: round2(start - e.t), n_lines: 3, free: false });
    const ready = () => { fs.writeFileSync(file, wavBytes({ channels: 2, rate: 16000, data })); b.path = file; ev(e, 'render', { block: id, ms: 400, n_lines: 3 }); };
    if (st.slow && st.slow.includes(id)) b.finish = ready; else ready();
    return b;
  };
  const stopBox = (e, T, why) => {
    e.state = 'ended'; ev(e, 'state', { old: 'locked', new: 'ended' }); ev(e, 'log', { at: round2(T), msg: why }); ev(e, 'stop', { why, at: round2(T) });
    for (const b of e.blocks) if (b.kind === 'music' && b.start + b.dur > T) b.cut = T;
    e.blocks.push({ id: ++e.bid, kind: 'cancel', at: T });
    const id = ++e.bid, v = 100 * id + (e.picks.strings === 'haunt' ? 7 : 0), frames = Math.round(2.5 * 16000), data = Buffer.alloc(frames * 4);
    for (let i = 0; i < frames; i++) { data.writeInt16LE(v, i * 4); data.writeInt16LE(-v, i * 4 + 2); }
    const file = path.join(dirs.labDir, `engine-${id % 40}.wav`); fs.writeFileSync(file, wavBytes({ channels: 2, rate: 16000, data }));
    e.blocks.push({ id, kind: 'music', start: T, dur: 2, path: file, section: 'ending', env: { 3: Array(25).fill(0.8) }, fps: 10, tracks: [{ board: 3, role: 'strings', instrument: 'violin', color: '#ff9f1c' }] });
    ev(e, 'plan', { block: id, section: 'ending', roles: ['strings'], start: round2(T), dur: 2, lead: 0, n_lines: 0, free: false });
  };
  const newEngine = (feel) => { const n = ++st.engines, e = { n, session: path.join(dirs.sessionsDir, `engine-2026010${n}-000000.jsonl`), feel: { form: ['soft', 'melody', 'counter'], genre: 'cinematic', ...feel }, seq: 0, events: [], blocks: [],
    bid: 0, t: 0, state: 'listening', lastSound: null, planEnd: null, picks: {}, dropped: 0, feeds: [] }; ev(e, 'feel', { feel: e.feel }); return e; };
  st.engines = 0; st.eng = null;
  st.ownerStart = () => { st.eng = newEngine({ seed: 424242 }); ev(st.eng, 'feed', { chunk_t: 0, chunk_s: 2.5, heard: 3, new_notes: 3, notes_10s: 3 }); return st.eng; };   // the owner presses start on his own page
  const liveBoards = (e) => Object.fromEntries(ROLES.map((r) => [String(r.board), { board: r.board, role: r.role, roles: [r.role], instrument: e.picks[r.role] || r.default, colour: '#ff9f1c', state: 'silent', level: 0 }]));
  const handle = async (p, { method = 'GET', body, raw } = {}) => {
    st.calls.push(method + ' ' + p);
    if (st.down) throw new Error('down');
    const u = new URL(p, 'http://w'), id = u.searchParams.get('id');
    if (u.pathname === '/engine/start') { st.eng = newEngine((body && body.feel) || {}); return { state: 'listening', now: 0, feel: st.eng.feel }; }
    if (st.eng && !id) {
      const e = st.eng;
      if (u.pathname === '/engine/debug') { const after = +u.searchParams.get('after') || 0; return { engine: { state: e.state, now: e.t, session: e.session, feel: e.feel, dropped: e.dropped, queued_blocks: e.blocks.filter((b) => b.kind === 'music' && !b.dropped && !b.path).length },
        events: e.events.filter((x) => x.seq > after), seq: e.seq, boards: liveBoards(e) }; }
      if (u.pathname === '/engine/set') {
        st.sets.push(body.instruments); e.sets = (e.sets || 0) + 1;
        for (const [r, i] of Object.entries(body.instruments || {})) { if (i) e.picks[r] = i; else delete e.picks[r]; }
        ev(e, 'steer', { set: body });
        if (body.end && playingNow(e)) stopBox(e, e.t + 0.3, 'asked to end');
        return { state: e.state };
      }
      if (u.pathname === '/engine/feed') {
        const w = parseWav(raw), fb = w.channels * 2, frames = w.data.length / fb, t0 = +u.searchParams.get('t'), seconds = frames / w.rate;
        e.feeds.push({ t: t0, seconds: round2(seconds), wall: clock.t, rate: w.rate });
        for (let i = frames - 1; i >= 0; i--) if (w.data.readInt16LE(i * fb) !== 0) { e.lastSound = t0 + (i + 1) / w.rate; break; }
        e.t = t0 + seconds;
        ev(e, 'feed', { chunk_t: t0, chunk_s: round2(seconds), rms: 0.1, heard: 9, new_notes: 4, notes_10s: 8, detect_ms: 50 });
        if (e.state === 'listening' && e.t >= 5 && e.lastSound !== null) { ev(e, 'key', { key: 'A minor', notes: 12 }); ev(e, 'beat', { bpm: 120, fit: 0.9, period: 0.5 }); e.state = 'drone'; ev(e, 'state', { old: 'listening', new: 'drone' }); ev(e, 'log', { at: round2(e.t), msg: 'beat and key found: the drone starts' }); }
        if (e.state === 'drone' && e.t >= 10) { e.state = 'locked'; ev(e, 'state', { old: 'drone', new: 'locked' }); ev(e, 'log', { at: round2(e.t), msg: 'loop found: 5.00 s, 120 bpm, 3/4, A minor' }); }
        if (playingNow(e)) {
          const planAhead = () => { while (e.planEnd - e.t < 5) { blockOf(e, e.planEnd, 2.5, e.state === 'locked' ? 'tutti' : 'drone'); e.planEnd += 2.5; } };
          if (e.planEnd === null) e.planEnd = e.t + 3.5;
          planAhead();
          if (st.dropAtFeed === e.feeds.length) {      // the clock moved: the last planned block (not due for 2.5 s) is dropped and planned again
            const b = e.blocks.filter((x) => x.kind === 'music' && !x.dropped && x.start > e.t + 2.5).pop();
            if (b) { b.dropped = true; e.dropped++; e.blocks.push({ id: ++e.bid, kind: 'cancel', drop: b.id }); ev(e, 'drop', { blocks: [b.id], first_start: round2(b.start), why: 'the clock moved more than 40 ms' }); e.planEnd = b.start; planAhead(); }
          }
          if (e.lastSound !== null && e.t - e.lastSound >= 4) stopBox(e, e.lastSound + 0.25, 'the box stopped');
        }
        return { state: e.state, now: e.t };
      }
      if (u.pathname === '/engine/blocks') {
        const after = +u.searchParams.get('after') || 0, out = [];
        for (const b of e.blocks) {
          if (b.id <= after) continue;
          if (b.dropped && b.kind === 'music') continue;
          if (b.kind === 'music' && !b.path) break;
          out.push(Object.fromEntries(Object.entries(b).filter(([k]) => !['notes', 'th', 'marks', 'j', 'finish'].includes(k))));
        }
        return out;
      }
    }
    if (u.pathname === '/engine/debug' && !id) return { engine: { state: st.live.state }, events: st.live.events, seq: st.live.events.length, boards: {} };
    if (u.pathname === '/engine/set') { st.sets.push(body.instruments); st.live.events.push({ seq: st.live.events.length + 1, time: clock.t / 1000, kind: 'steer', set: body }); return { state: 'listening' }; }
    if (u.pathname === '/engine/rehearse') {
      const wid = (++st.n).toString(16).padStart(10, 'a'), session = path.join(dirs.sessionsDir, `engine-20260101-0000${String(st.n).padStart(2, '0')}-rehearse.jsonl`);
      st.streams.set(wid, { body, made: 0, session }); st.rehearsals.push(body);
      if (st.session) fs.writeFileSync(session, EVENTS.map((e) => JSON.stringify(e)).join('\n') + '\n');
      return { id: wid };
    }
    const s = st.streams.get(id);
    if (u.pathname === '/engine/rehearse-status') {
      if (!s) return { error: 'unknown rehearsal' };
      if (!st.hold) for (let k = 0; k < st.perPoll && s.made < st.pieces; k++) { fs.writeFileSync(path.join(dirs.labDir, `rehearse-${id}-${s.made}.wav`), pieceWav(s.made, s.made === st.pieces - 1 ? st.frames - 10 : st.frames)); s.made++; }
      const done = s.made >= st.pieces && !st.hold, names = Array.from({ length: s.made }, (_, n) => `rehearse-${id}-${n}.wav`);
      if (done && !s.wrote) { s.wrote = true; fs.writeFileSync(s.body.out, pieceWav(0, 8)); }
      const lamps = names.map((_, n) => ({ env: { 3: [0.123456, 0.5, n], x: [1] }, fps: 10, tracks: [{ board: 3, color: '#ff9f1c' }] }));
      const end = !done ? {} : st.fail ? { error: 'Boom: /secret/path/x.py' } : { full: 'full.wav', report: { seconds: 12, phrase_lock_at: 27.5, first_board_at: 10.5, first_block_by_role: { strings: 10.3 }, stopped_at: null, late_blocks: 0, dropped_blocks: 1, longest_gap_s: 0, in_step: { violin_notes: 4 }, ms: 99, trace: ['inner detail'], status: {} } };
      return { pieces: names, lamps, piece_seconds: 4, done, ...end };
    }
    if (u.pathname === '/engine/debug') {
      if (!s) return { engine: null, events: [], seq: 0, boards: {} };
      const after = +u.searchParams.get('after') || 0, upTo = Math.min(st.pollEvents, s.made >= st.pieces ? EVENTS.length : 2 + 3 * s.made);
      return { engine: { state: 'locked', session: s.session }, events: EVENTS.filter((e) => e.seq > after && e.seq <= upTo), seq: upTo, boards };
    }
    return { error: 'unknown op' };
  };
  return { st, handle };
}
// "flac" = four letters and the wav itself, so a test can read back exactly what was encoded
const fakeAudio = () => ({
  async flac(wav, flac) { fs.writeFileSync(flac, Buffer.concat([Buffer.from('fLaC'), fs.readFileSync(wav)])); return true; },
  async wavOf(flac) { return fs.readFileSync(flac).subarray(4); },
  async mp3(wav, mp3) { fs.writeFileSync(mp3, Buffer.from('0123456789'.repeat(50))); return true; },
});
function world(o = {}) {
  const root = o.root || fs.mkdtempSync(path.join(os.tmpdir(), 'concert-gate-'));
  const dirs = { root, dataDir: path.join(root, 'data/concert-gate'), labDir: path.join(root, 'data/ears/lab'), sessionsDir: path.join(root, 'data/ears/sessions') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(root, 'web/mystery/play'), { recursive: true });
  fs.writeFileSync(path.join(root, 'web/mystery/play/waltz-steady.mp3'), 'the built-in tune');
  const picksFile = path.join(root, 'data/ears/instrument-picks.json'), tunesFile = path.join(root, 'data/box-tunes/tunes.json');
  if (!o.root) fs.writeFileSync(picksFile, JSON.stringify({ violin: 'trumpet', strings: 'trumpet', bass: 'kazoo', drums: 'trumpet' }));
  const clock = { t: 1_800_000_000_000 };
  const w = fakeWorker(dirs, clock, o.worker);
  const labCalls = [], labState = { answer: () => ({ feel: { genre: 'jazz', intensity: 5, junk: 1 }, by: 'kiro', ms: 1 }) };
  const lab = async (p, { body } = {}) => { labCalls.push([p, body]); return labState.answer(body); };
  const lockState = { takenElsewhere: false, held: 0, max: 0 };
  const lock = async ({ wait = true } = {}) => { if (lockState.takenElsewhere && !wait) return null; lockState.held++; lockState.max = Math.max(lockState.max, lockState.held); let open = true; return () => { if (open) { open = false; lockState.held--; } }; };
  const logs = [];
  const gate = createGate({ ...dirs, tunesFile, picksFile, worker: w.handle, lab, lock, audio: o.audio === undefined ? fakeAudio() : o.audio, pollMs: 1, now: () => clock.t, log: (s) => logs.push(s), ...(o.cfg || {}) });
  const call = (method, url, { body, headers = {}, ip = '10.0.0.1' } = {}) => { const u = new URL(url, 'http://x'); return gate.route({ method, path: u.pathname, query: u.searchParams, headers, ip, body: body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) }); };
  const finished = async (id, ms = 4000) => { const t0 = Date.now(); for (;;) { const r = await call('GET', '/api/concert/status?id=' + id); if (r.json.done) return r.json; if (Date.now() - t0 > ms) throw new Error('the concert did not finish'); await tick(); } };
  // one concert, start to finish; the visitor then saves it (opt.save === false: left unsaved), and the status is read again
  const concert = async (body = {}, opt = {}) => {
    const r = await call('POST', '/api/concert/start', { body: { tune: 'waltz', ...body }, ...opt }); assert.equal(r.status, 200, JSON.stringify(r.json));
    const s = await finished(r.json.id);
    if (opt.save === false || s.error) return s;
    const k = await call('POST', '/api/concert/save', { body: { id: s.id }, ...opt }); assert.equal(k.status, 200, JSON.stringify(k.json));
    return finished(r.json.id);
  };
  return { root, dirs, clock, w, labCalls, labState, lockState, gate, call, finished, concert, logs, picksFile, tunesFile };
}

test('wav helpers: parse, write, keep every second frame', () => {
  const data = Buffer.alloc(5 * 4); for (let i = 0; i < 5; i++) { data.writeInt16LE(100 + i, i * 4); data.writeInt16LE(-i, i * 4 + 2); }
  const w = parseWav(wavBytes({ channels: 2, rate: 32000, data }));
  assert.deepEqual([w.channels, w.rate, w.bits, w.data.length], [2, 32000, 16, 20]);
  const h = halve(w);
  assert.equal(h.rate, 16000); assert.equal(h.data.length, 3 * 4);                       // frames 0, 2, 4 of 5
  assert.deepEqual([0, 1, 2].map((i) => h.data.readInt16LE(i * 4)), [100, 102, 104]);
  assert.deepEqual([0, 1, 2].map((i) => h.data.readInt16LE(i * 4 + 2)), [0, -2, -4]);
  assert.equal(toSixteen(wavBytes({ channels: 2, rate: 16000, data })).data.length, 20);   // already 16 kHz: kept
  assert.throws(() => toSixteen(wavBytes({ channels: 2, rate: 44100, data })), /44100/);
  assert.throws(() => parseWav(Buffer.from('not a wav file at all, only words, forty-four bytes long')), /not a wav/);
  const float = wavBytes({ channels: 2, rate: 32000, data }); float.writeUInt16LE(3, 20);
  assert.throws(() => parseWav(float), /16-bit PCM/);
  // a wav with another chunk before fmt, and an odd-sized one
  const extra = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVELIST'), Buffer.from([3, 0, 0, 0, 1, 2, 3, 0]), wavBytes({ channels: 1, rate: 16000, data: data.subarray(0, 6) }).subarray(12)]);
  assert.deepEqual([parseWav(extra).channels, parseWav(extra).data.length], [1, 6]);
});

test('a feel keeps only the known keys, inside their ranges', () => {
  assert.deepEqual(cleanFeel({ form: ['soft', 'nope', 'tutti', 'grand'], mute: ['bass', 'bass', 'kazoo'], intensity: 9, reverb: -1, variety: 0.3, style: 'waltz', harmony: 'purple', motion: 'lively', genre: 'jazz', drone: false, seed: 12, extra: { a: 1 }, __proto__: null }),
    { form: ['soft', 'tutti', 'grand'], mute: ['bass'], intensity: 1.3, reverb: 0.15, variety: 0.3, style: 'waltz', motion: 'lively', genre: 'jazz', drone: false, seed: 12 });
  assert.deepEqual(cleanFeel({ form: ['soft', 'tutti'], intensity: '1', seed: -4, drone: 'yes' }), {});          // a form needs 3 sections
  for (const bad of [null, 7, 'x', [1, 2]]) assert.deepEqual(cleanFeel(bad), {});
  assert.deepEqual(cleanFeel(DEFAULT_FEEL), DEFAULT_FEEL);
});

test('hello: the tunes, the instruments, the boards, the owner\'s picks, the default feel', async () => {
  const w = world();
  const r = await w.call('GET', '/api/concert/hello');
  assert.equal(r.status, 200);
  const j = r.json;
  assert.deepEqual([j.ok, j.live, j.busy], [true, true, 0]);
  assert.deepEqual(j.tunes, [{ id: 'waltz', name: 'Our waltz', by: 'written for this project', year: 2026, key: 'A minor', bpm: 128, seconds: 47.5, stopAt: 47.5, speed: [[0, 1], [47.5, 1]], license: 'ours' }]);
  assert.deepEqual(j.instruments.map((i) => i.id), ['violin', 'flute', 'flute2', 'trumpet', 'sax', 'synth', 'musicbox', 'hum', 'oo', 'haunt', 'ghostbrass']);
  assert.ok(j.instruments.every((i) => typeof i.name === 'string' && i.name));
  assert.deepEqual(j.roles, [{ role: 'trumpet', board: 1, organ: 'lights', default: 'trumpet' }, { role: 'bass', board: 2, organ: 'heart', default: 'sax' }, { role: 'strings', board: 3, organ: 'light', default: 'violin' },
    { role: 'violin', board: 4, organ: 'voice', default: 'violin' }, { role: 'flute', board: 5, organ: 'eyes', default: 'flute' }, { role: 'inner', board: 6, organ: 'ears', default: 'flute2' }]);
  assert.deepEqual(j.ownerPicks, { strings: 'trumpet', violin: 'trumpet' });           // an unknown instrument and an unknown role are left out
  assert.deepEqual(j.defaults, { words: DEFAULT_WORDS, feel: DEFAULT_FEEL });
  assert.deepEqual(j.limits, { feelChars: 200 });
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.ok(!JSON.stringify(j).includes(w.root), 'no path of this machine in the answer');
});

test('live: false when the worker is silent or the owner\'s own concert is on; the gate\'s own instrument sets do not count', async () => {
  const w = world();
  const live = async () => { w.clock.t += 6000; return (await w.call('GET', '/api/concert/hello')).json.live; };   // past the 5 s cache
  assert.equal(await live(), true);
  w.w.st.down = true;
  assert.equal(await live(), false);
  w.w.st.down = false;
  w.w.st.live.events.push({ seq: 1, time: w.clock.t / 1000, kind: 'feed', heard: 3 });                // the owner's phone is feeding the live engine
  assert.equal(await live(), false);
  w.w.st.live.events.push({ seq: 2, time: (w.clock.t + 6000) / 1000 - 10, kind: 'steer', set: {} });  // a newer steer does not hide the feed
  assert.equal(await live(), false);
  w.clock.t += 31000;                                                                                // 30 s after the last feed
  assert.equal(await live(), true);
  w.w.st.live.state = 'ended';                                                                       // a concert that ended stays "ended": that is not a concert
  assert.equal(await live(), true);
  // the check is cached 5 s
  const before = w.w.st.calls.length; await w.call('GET', '/api/concert/hello'); await w.call('GET', '/api/concert/hello');
  assert.equal(w.w.st.calls.length, before);
  // start says 503 {live:false} while the owner's concert is on
  w.w.st.live.events.push({ seq: 3, time: (w.clock.t + 6000) / 1000, kind: 'feed', heard: 9 }); w.clock.t += 6000;
  const r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz' } });
  assert.equal(r.status, 503); assert.deepEqual(r.json, { live: false });
  assert.equal(w.w.st.rehearsals.length, 0);
});

test('tunes.json: listed when it is there, re-read when it changes, never a path in the answer', async () => {
  const w = world();
  fs.mkdirSync(path.dirname(w.tunesFile), { recursive: true });
  fs.mkdirSync(path.join(w.root, 'data/box-tunes/lullaby'), { recursive: true });
  fs.writeFileSync(path.join(w.root, 'data/box-tunes/lullaby/stream.wav'), 'x');
  const lullaby = { id: 'lullaby', name: 'Lullaby', by: 'Johannes Brahms', year: 1868, key: 'F major', meter: 3, bpm: 84, bars: 16, loopSeconds: 34.3, seconds: 130, bodySeconds: 95, stopAt: 122.5, speed: [[0, 1], [95, 1], [122.5, 0.75]], license: 'public domain', loop: 'data/box-tunes/lullaby/loop.wav', stream: 'data/box-tunes/lullaby/stream.wav', noLoop: true };
  fs.writeFileSync(w.tunesFile, JSON.stringify([lullaby, { ...lullaby, id: 'gone', stream: 'data/box-tunes/nothing.wav' }, { ...lullaby, id: 'outside', stream: '../../etc/hostname' }, { ...lullaby, id: 'Bad Id' }, { ...lullaby, id: 'short', seconds: 2 }, lullaby, 'junk']));
  let j = (await w.call('GET', '/api/concert/hello')).json;
  assert.deepEqual(j.tunes, [{ id: 'lullaby', name: 'Lullaby', by: 'Johannes Brahms', year: 1868, key: 'F major', bpm: 84, seconds: 130, stopAt: 122.5, speed: [[0, 1], [95, 1], [122.5, 0.75]], license: 'public domain' }]);
  // the concert is asked from the worker with the stream's full path and the tune's seconds
  const s = await w.concert({ tune: 'lullaby' });
  assert.equal(s.seconds, 138);
  assert.equal(w.w.st.rehearsals[0].box, path.join(w.root, 'data/box-tunes/lullaby/stream.wav'));
  assert.equal(w.w.st.rehearsals[0].seconds, 129.75);
  assert.equal(w.w.st.rehearsals[0].no_loop, true);                                   // noLoop: passed to the engine, never published
  assert.ok(!JSON.stringify(j).includes('noLoop') && !JSON.stringify(s).includes('noLoop'));
  fs.writeFileSync(w.tunesFile, JSON.stringify([{ ...lullaby, noLoop: false }, { ...lullaby, id: 'other', noLoop: 'yes' }])); fs.utimesSync(w.tunesFile, new Date(), new Date(Date.now() + 2000));
  await w.concert({ tune: 'lullaby' }, { ip: '10.0.0.8' }); await w.concert({ tune: 'other' }, { ip: '10.0.0.9' });
  assert.deepEqual(w.w.st.rehearsals.slice(1).map((b) => 'no_loop' in b), [false, false]);
  // a broken file falls back to the built-in tune; a later good file is read again
  fs.writeFileSync(w.tunesFile, '{ not json'); fs.utimesSync(w.tunesFile, new Date(), new Date(Date.now() + 5000));
  j = (await w.call('GET', '/api/concert/hello')).json;
  assert.deepEqual(j.tunes.map((t) => t.id), ['waltz']);
  fs.writeFileSync(w.tunesFile, JSON.stringify([lullaby])); fs.utimesSync(w.tunesFile, new Date(), new Date(Date.now() + 10000));
  assert.deepEqual((await w.call('GET', '/api/concert/hello')).json.tunes.map((t) => t.id), ['lullaby']);
  assert.equal((await w.call('POST', '/api/concert/start', { body: { tune: 'waltz' }, ip: '10.0.0.2' })).status, 400);
});

test('routes: only these, the right method, CORS for the page only, a 4 KB body', async () => {
  const w = world();
  for (const p of ['/', '/api/concert', '/api/concert/', '/api/concert/nope', '/api/other/hello', '/api/concert/piece/../../etc/passwd', '/api/concert/piece/abc/0.flac', '/api/concert/piece/aaaaaaaaaaaa/0.mp3', '/api/concert/audio/aaaaaaaaaaaa.wav', '/api/concert/hello/x'])
    assert.equal((await w.call('GET', p)).status, 404, p);
  for (const [m, p] of [['POST', '/api/concert/hello'], ['GET', '/api/concert/start'], ['GET', '/api/concert/feel'], ['PUT', '/api/concert/start'], ['DELETE', '/api/concert/status'], ['POST', '/api/concert/list'], ['POST', '/api/concert/piece/aaaaaaaaaaaa/0.flac'], ['POST', '/api/concert/audio/aaaaaaaaaaaa.mp3']]) {
    const r = await w.call(m, p, { body: {} }); assert.equal(r.status, 405, m + ' ' + p); assert.ok(r.headers.allow.includes('OPTIONS'));
  }
  for (const origin of [ORIGIN, 'https://abc123.serenade-for-the-abandoned.pages.dev', 'http://127.0.0.1:8190', 'http://localhost:5173', 'http://localhost']) {
    const r = await w.call('OPTIONS', '/api/concert/start', { headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(r.status, 204); assert.equal(r.headers['access-control-allow-origin'], origin); assert.match(r.headers['access-control-allow-methods'], /POST/); assert.match(r.headers['access-control-allow-headers'], /content-type/);
    assert.equal((await w.call('GET', '/api/concert/hello', { headers: { origin } })).headers['access-control-allow-origin'], origin);
  }
  for (const origin of ['https://evil.example', 'https://serenade-for-the-abandoned.pages.dev.evil.example', 'http://serenade-for-the-abandoned.pages.dev', 'https://x.y.serenade-for-the-abandoned.pages.dev', 'null', 'http://127.0.0.1.evil.example'])
    assert.equal((await w.call('GET', '/api/concert/hello', { headers: { origin } })).headers['access-control-allow-origin'], undefined, origin);
  assert.equal((await w.call('POST', '/api/concert/start', { body: JSON.stringify({ tune: 'waltz', pad: 'x'.repeat(4100) }) })).status, 413);
  for (const body of ['', 'not json', '[1]', '"x"', 'null']) assert.equal((await w.call('POST', '/api/concert/start', { body })).status, 400, body);
  assert.equal(w.w.st.rehearsals.length, 0);
});

test('feel: the words go to the Kiro agent once; the answer is cleaned, cached and counted', async () => {
  const w = world();
  // the default sentence is already known: no call
  let r = await w.call('POST', '/api/concert/feel', { body: { text: '  ' + DEFAULT_WORDS.toUpperCase() + '\n' } });
  assert.deepEqual([r.status, r.json.by, w.labCalls.length], [200, 'cache', 0]); assert.deepEqual(r.json.feel, DEFAULT_FEEL);
  r = await w.call('POST', '/api/concert/feel', { body: { text: ' Smoky  club,\tlate ' } });
  assert.equal(r.status, 200); assert.equal(r.json.by, 'kiro'); assert.deepEqual(r.json.feel, { intensity: 1.3, genre: 'jazz' });      // clamped, the unknown key gone
  assert.deepEqual(w.labCalls, [['/api/feel', { text: 'Smoky club, late' }]]);
  r = await w.call('POST', '/api/concert/feel', { body: { text: 'smoky club, LATE' }, ip: '10.9.9.9' });
  assert.deepEqual([r.json.by, w.labCalls.length], ['cache', 1]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dirs.dataDir, 'feel-cache.json'), 'utf8')).entries['smoky club, late'], { feel: { intensity: 1.3, genre: 'jazz' } });
  for (const text of ['', '   ', 7, null, 'x'.repeat(201)]) assert.equal((await w.call('POST', '/api/concert/feel', { body: { text } })).status, 400);
  assert.equal(w.labCalls.length, 1);
  // Kiro gave nothing: passed on, not cached
  w.labState.answer = () => ({ feel: {}, by: 'default', why: 'no JSON', ms: 3 });
  r = await w.call('POST', '/api/concert/feel', { body: { text: 'hmm' } });
  assert.deepEqual([r.status, r.json.by], [200, 'default']); assert.deepEqual(r.json.feel, {});
  r = await w.call('POST', '/api/concert/feel', { body: { text: 'hmm' } });
  assert.equal(w.labCalls.length, 3);
  // the lab is silent
  w.labState.answer = () => { throw new Error('down'); };
  assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'again' } })).status, 502);
  // 4 new feels an hour for one visitor (the cached ones are free)
  w.labState.answer = () => ({ feel: { genre: 'pop' }, by: 'kiro' });
  r = await w.call('POST', '/api/concert/feel', { body: { text: 'a fifth new one' } });
  assert.equal(r.status, 429); assert.equal(r.json.limited, true);
  assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'smoky club, late' } })).json.by, 'cache');
  assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'someone else' }, ip: '10.0.0.7' })).status, 200);
  w.clock.t += 3600e3 + 1;
  assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'a fifth new one' } })).status, 200);
});

test('feel: one call at a time, 40 new ones in 24 hours, and a restart keeps the count', async () => {
  const w = world();
  let let_go; w.labState.answer = () => new Promise((r) => { let_go = () => r({ feel: { genre: 'ambient' }, by: 'kiro' }); });
  const first = w.call('POST', '/api/concert/feel', { body: { text: 'slow one' } });
  await tick();
  const second = await w.call('POST', '/api/concert/feel', { body: { text: 'another' }, ip: '10.0.0.2' });
  assert.equal(second.status, 429); assert.equal(second.json.limited, true);
  let_go(); assert.equal((await first).status, 200);
  w.labState.answer = () => ({ feel: { genre: 'pop' }, by: 'kiro' });
  for (let i = 1; i < 40; i++) assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'feel number ' + i }, ip: '10.1.0.' + i })).status, 200, 'feel ' + i);
  assert.equal((await w.call('POST', '/api/concert/feel', { body: { text: 'one too many' }, ip: '10.2.0.1' })).status, 429);
  // a new gate on the same folder still knows the 40
  const again = world({ root: w.root }); again.clock.t = w.clock.t + 1000;
  assert.equal((await again.call('POST', '/api/concert/feel', { body: { text: 'after a restart' }, ip: '10.2.0.2' })).status, 429);
  assert.equal((await again.call('POST', '/api/concert/feel', { body: { text: 'feel number 7' }, ip: '10.2.0.2' })).json.by, 'cache');
  again.clock.t += 86400e3;
  assert.equal((await again.call('POST', '/api/concert/feel', { body: { text: 'after a restart' }, ip: '10.2.0.2' })).status, 200);
});

test('start: every field is checked before anything reaches the worker', async () => {
  const w = world();
  const bad = [{ tune: 'nope' }, { tune: 7 }, {}, { tune: 'waltz', feel: [1] }, { tune: 'waltz', feel: 'loud' }, { tune: 'waltz', feel: null }, { tune: 'waltz', feel: { note: 'x'.repeat(2100) } },
    { tune: 'waltz', instruments: ['trumpet'] }, { tune: 'waltz', instruments: 'trumpet' }, { tune: 'waltz', words: 'x'.repeat(201) }, { tune: 'waltz', words: 5 }];
  for (const body of bad) assert.equal((await w.call('POST', '/api/concert/start', { body })).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal(w.w.st.calls.filter((c) => !c.startsWith('GET /engine/debug')).length, 0);
  assert.equal(w.gate.state().runs.size, 0);
});

test('one concert, start to finish: instruments set and put back, pieces halved and encoded, events and lamps cleaned; kept when the visitor saves it', async () => {
  const w = world();
  const r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz', instruments: { strings: 'haunt', flute: 'kazoo', drums: 'trumpet', bass: 'sax' }, feel: { genre: 'jazz', intensity: 99, junk: true }, words: 'a secret sentence from the visitor', nowait: true }, headers: { 'CF-Connecting-IP': '203.0.113.9', origin: ORIGIN } });
  assert.equal(r.status, 200); assert.equal(r.headers['access-control-allow-origin'], ORIGIN);
  const { id } = r.json;
  assert.match(id, /^[a-f0-9]{12}$/); assert.deepEqual([r.json.seconds, r.json.pieceSeconds, r.json.ahead], [55.5, 4, 0]);
  // while it is made: pieces arrive, the status pages through them
  let mid = null; for (let i = 0; i < 500 && !mid; i++) { const s = (await w.call('GET', `/api/concert/status?id=${id}`)).json; if (s.total >= 1 && !s.done) mid = s; else if (s.done) break; else await tick(1); }
  if (mid) { assert.equal(mid.done, false); assert.equal(mid.pieces[0], `piece/${id}/0.flac`); assert.equal(mid.report, undefined); assert.equal(mid.lamps.length, mid.pieces.length); }
  const s = await w.finished(id);
  // the worker: the visitor's instruments for all six roles first, the owner's own picks back at the end
  assert.deepEqual(w.w.st.sets, [{ trumpet: null, bass: 'sax', strings: 'haunt', violin: null, flute: null, inner: null }, { trumpet: null, bass: null, strings: 'trumpet', violin: 'trumpet', flute: null, inner: null }]);
  const b = w.w.st.rehearsals[0];
  assert.equal(b.box, path.join(w.root, 'web/mystery/play/waltz-steady.mp3')); assert.equal(b.out, path.join(w.dirs.dataDir, id, 'full.wav'));
  assert.deepEqual([b.seconds, b.rundown, b.stream, 'no_loop' in b], [47.25, false, true, false]);
  assert.deepEqual(Object.keys(b.feel).sort(), ['genre', 'intensity', 'seed', 'variety']); assert.deepEqual([b.feel.genre, b.feel.intensity, b.feel.variety], ['jazz', 1.3, 0.5]); assert.ok(Number.isSafeInteger(b.feel.seed));
  assert.equal(w.lockState.held, 0); assert.equal(w.lockState.max, 1);
  // the answer
  assert.deepEqual([s.id, s.tune, s.seconds, s.pieceSeconds, s.from, s.total, s.done, s.ahead, s.error], [id, 'waltz', 55.5, 4, 0, 3, true, 0, undefined]);
  assert.deepEqual(s.pieces, [0, 1, 2].map((n) => `piece/${id}/${n}.flac`));
  assert.deepEqual(s.lamps[2], { env: { 3: [0.12, 0.5, 2] }, fps: 10, tracks: [{ board: 3, color: '#ff9f1c' }] });
  assert.deepEqual(s.events.map((e) => e.seq), KEPT.map((e) => e.seq)); assert.equal(s.seq, 11);
  assert.ok(s.events.every((e) => !('time' in e)));
  assert.deepEqual(s.events.find((e) => e.kind === 'feed'), { seq: 2, st: 2.5, kind: 'feed', heard: 14, new_notes: 12, notes_10s: 12 });
  assert.deepEqual(s.events.find((e) => e.kind === 'key'), { seq: 3, st: 2.5, kind: 'key', key: 'A minor', notes: 19 });
  assert.equal(s.events.find((e) => e.kind === 'log').msg, 'beat and key found: the drone starts');
  assert.deepEqual(s.report, { seconds: 12, phrase_lock_at: 27.5, first_board_at: 10.5, first_block_by_role: { strings: 10.3 }, stopped_at: null, late_blocks: 0, dropped_blocks: 1, longest_gap_s: 0, in_step: { violin_notes: 4 }, ms: 99 });
  assert.deepEqual(s.boards[2], { board: 3, role: 'strings', instrument: 'haunt', colour: '#ffd27a' }); assert.equal(s.boards.length, 6);
  assert.deepEqual(s.instruments, { trumpet: 'trumpet', bass: 'sax', strings: 'haunt', violin: 'violin', flute: 'flute', inner: 'flute2' });
  assert.equal(s.feel.genre, 'cinematic');                                         // the feel the engine says it used
  assert.deepEqual(s.render, { ms: 0, seconds: Math.round((32 + 32 + 27) / 16000 * 100) / 100 });
  // not kept yet: no number, not in the list (the visitor has not pressed Save)
  assert.deepEqual([s.n, s.audio], [undefined, undefined]);
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
  assert.equal(fs.existsSync(path.join(w.dirs.dataDir, 'counter.json')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.dirs.dataDir, id, 'run.json'), 'utf8')).n, undefined);
  // Save: a number and a place in the list; saving again changes nothing; a wrong id is unknown
  for (const bad of [{}, { id: 'bbbbbbbbbbbb' }, { id: '../x' }, { id: 7 }]) assert.equal((await w.call('POST', '/api/concert/save', { body: bad })).status, 404, JSON.stringify(bad));
  assert.equal((await w.call('GET', '/api/concert/save')).status, 405);
  const kept = await w.call('POST', '/api/concert/save', { body: { id }, headers: { 'CF-Connecting-IP': '203.0.113.9', origin: ORIGIN } });
  assert.deepEqual([kept.status, kept.json, kept.headers['access-control-allow-origin']], [200, { id, n: 1, saved: true }, ORIGIN]);
  assert.deepEqual((await w.call('POST', '/api/concert/save', { body: { id } })).json, { id, n: 1, saved: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dirs.dataDir, 'counter.json'), 'utf8')), { n: 1 });
  const after = (await w.call('GET', `/api/concert/status?id=${id}`)).json;
  assert.deepEqual([after.n, after.audio], [1, `audio/${id}.mp3`]);
  // paging
  const page = (await w.call('GET', `/api/concert/status?id=${id}&have=2&after=6`)).json;
  assert.deepEqual([page.from, page.total, page.pieces, page.lamps.length], [2, 3, [`piece/${id}/2.flac`], 1]); assert.deepEqual(page.events.map((e) => e.seq), [7, 10, 11]);
  assert.deepEqual((await w.call('GET', `/api/concert/status?id=${id}&have=99&after=99`)).json.pieces, []);
  // on disk: flac only, every second frame of the worker's piece, the whole concert as mp3, no full.wav
  const dir = path.join(w.dirs.dataDir, id);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['0.flac', '1.flac', '2.flac', 'full.mp3', 'run.json']);
  for (const n of [0, 1, 2]) {
    const pw = parseWav(fs.readFileSync(path.join(dir, n + '.flac')).subarray(4)), frames = n === 2 ? 27 : 32;
    assert.deepEqual([pw.rate, pw.channels, pw.data.length], [16000, 2, frames * 4]);
    for (let i = 0; i < frames; i++) { assert.equal(pw.data.readInt16LE(i * 4), n * 64 + 2 * i); assert.equal(pw.data.readInt16LE(i * 4 + 2), 0 - (n * 64 + 2 * i)); }
  }
  // pieces: the flac as a file; a wav made when asked; nothing else
  let p = await w.call('GET', `/api/concert/piece/${id}/1.flac`, { headers: { origin: ORIGIN } });
  assert.deepEqual([p.status, p.file, p.headers['content-type'], p.headers['cache-control'], p.headers['access-control-allow-origin']], [200, path.join(dir, '1.flac'), 'audio/flac', 'public, max-age=31536000, immutable', ORIGIN]);
  p = await w.call('GET', `/api/concert/piece/${id}/1.wav`);
  assert.deepEqual([p.status, p.headers['content-type'], parseWav(p.body).rate, parseWav(p.body).data.length], [200, 'audio/wav', 16000, 128]);
  assert.equal(fs.existsSync(path.join(dir, '1.wav')), false);
  for (const u of [`piece/${id}/3.flac`, `piece/${id}/3.wav`, 'piece/bbbbbbbbbbbb/0.flac', 'audio/bbbbbbbbbbbb.mp3', 'status?id=bbbbbbbbbbbb', 'status?id=../x', 'status']) assert.equal((await w.call('GET', '/api/concert/' + u)).status, 404, u);
  const a = await w.call('GET', `/api/concert/audio/${id}.mp3`);
  assert.deepEqual([a.status, a.file, a.range, a.headers['content-type'], a.headers['cache-control'], a.headers['accept-ranges']], [200, path.join(dir, 'full.mp3'), true, 'audio/mpeg', 'public, max-age=31536000, immutable', 'bytes']);
  // the list: no words, no time
  const list = (await w.call('GET', '/api/concert/list')).json;
  assert.deepEqual(list, { concerts: [{ id, n: 1, tune: 'waltz', tuneName: 'Our waltz', by: 'written for this project', seconds: s.render.seconds, instruments: s.instruments,
    feel: { genre: 'cinematic', harmony: 'dark', motion: 'flowing', style: 'legato', intensity: 0.8, reverb: 0.62, form: ['soft', 'melody', 'counter'] }, audio: `audio/${id}.mp3`, status: `status?id=${id}` }] });
  // the visitor's sentence and address are nowhere: not in an answer, not on disk, not in the log
  const everything = JSON.stringify([s, list, w.logs]) + fs.readFileSync(path.join(dir, 'run.json'), 'utf8');
  for (const secret of ['secret sentence', '203.0.113.9', w.root]) assert.ok(!everything.includes(secret), secret);
  assert.equal(w.logs.length, 3); assert.match(w.logs[0], /^start id=[a-f0-9]{12} tune=waltz visitor=[a-f0-9]{8} .*words=34/); assert.match(w.logs[1], /^finish id=[a-f0-9]{12} tune=waltz ok pieces=3 /);
  assert.match(w.logs[2], /^save id=[a-f0-9]{12} n=1 visitor=[a-f0-9]{8}$/);
});

test('events come whole from the engine\'s session log even when the polls saw only some', async () => {
  const w = world({ worker: { pollEvents: 4 } });
  const s = await w.concert();
  assert.deepEqual(s.events.map((e) => e.seq), KEPT.map((e) => e.seq));
  const w2 = world({ worker: { pollEvents: 4, session: false } });                 // no session file: what the polls gave
  assert.deepEqual((await w2.concert()).events.map((e) => e.seq), [1, 2, 3, 4]);
});

test('a kept concert is still there after a restart: list, status, pieces, and the numbers go on', async () => {
  const w = world();
  const first = await w.concert({ instruments: { trumpet: 'ghostbrass' } });
  const again = world({ root: w.root });
  const list = (await again.call('GET', '/api/concert/list')).json.concerts;
  assert.deepEqual(list.map((c) => [c.id, c.n]), [[first.id, 1]]);
  const s = (await again.call('GET', '/api/concert/status?id=' + first.id)).json;
  for (const k of ['id', 'tune', 'seconds', 'pieces', 'lamps', 'events', 'seq', 'done', 'report', 'boards', 'render', 'instruments', 'feel', 'n', 'audio', 'total']) assert.deepEqual(s[k], first[k], k);
  assert.deepEqual((await again.call('GET', `/api/concert/status?id=${first.id}&have=1&after=10`)).json.events.map((e) => e.seq), [11]);
  assert.equal((await again.call('GET', `/api/concert/piece/${first.id}/0.flac`)).status, 200);
  assert.equal(again.w.st.calls.length, 0);                                         // all from the gate's own folder
  const second = await again.concert();
  assert.equal(second.n, 2);
  assert.deepEqual((await again.call('GET', '/api/concert/list')).json.concerts.map((c) => c.n), [2, 1]);
  assert.deepEqual((await again.call('GET', '/api/concert/list?limit=1')).json.concerts.map((c) => c.n), [2]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dirs.dataDir, 'counter.json'), 'utf8')), { n: 2 });
});

test('an unsaved concert: not listed, heard again for an hour, still there after a restart, then swept; 12 saves an hour for one visitor', async () => {
  const w = world();
  const a = await w.concert({}, { save: false });
  assert.equal(a.n, undefined); assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
  // a restart: its status and pieces are still there, and it can still be saved
  const again = world({ root: w.root });
  const s = (await again.call('GET', '/api/concert/status?id=' + a.id)).json;
  assert.deepEqual([s.done, s.n, s.pieces.length], [true, undefined, a.pieces.length]);
  assert.equal((await again.call('GET', `/api/concert/piece/${a.id}/0.flac`)).status, 200);
  // after an hour the next finished concert sweeps it away
  again.clock.t += 61 * 60e3;
  fs.utimesSync(path.join(again.dirs.dataDir, a.id), new Date(Date.now() - 62 * 60e3), new Date(Date.now() - 62 * 60e3));
  const fresh = world({ root: w.root }); fresh.clock.t = again.clock.t;
  const b = await fresh.concert({}, { save: false, ip: '10.0.2.1' });
  assert.equal(fs.existsSync(path.join(fresh.dirs.dataDir, a.id)), false, 'the old unsaved concert is gone');
  assert.equal((await fresh.call('GET', '/api/concert/status?id=' + a.id)).status, 404);
  assert.equal((await fresh.call('POST', '/api/concert/save', { body: { id: a.id } })).status, 404);
  assert.equal(fs.existsSync(path.join(fresh.dirs.dataDir, b.id, 'run.json')), true, 'the new one stays');
  // the save limit
  const lim = world();
  const ids = []; for (let i = 0; i < 13; i++) { ids.push((await lim.concert({}, { save: false, ip: '10.0.3.' + i })).id); lim.clock.t += 1000; }
  const codes = []; for (const id of ids) codes.push((await lim.call('POST', '/api/concert/save', { body: { id }, ip: '10.0.9.9' })).status);
  assert.deepEqual(codes, [...Array(12).fill(200), 429]);
  assert.equal((await lim.call('POST', '/api/concert/save', { body: { id: ids[12] }, ip: '10.0.9.8' })).status, 200, 'another visitor can save it');
});

test('only the newest concerts are kept', async () => {
  const w = world({ cfg: { keep: 2 } });
  const ids = []; for (let i = 0; i < 4; i++) ids.push((await w.concert({}, { ip: '10.0.1.' + i })).id);
  assert.deepEqual((await w.call('GET', '/api/concert/list?limit=60')).json.concerts.map((c) => c.n), [4, 3]);
  assert.deepEqual(ids.map((id) => fs.existsSync(path.join(w.dirs.dataDir, id))), [false, false, true, true]);
  assert.equal((await w.call('GET', '/api/concert/status?id=' + ids[0])).status, 404);
  assert.equal((await w.call('GET', `/api/concert/audio/${ids[0]}.mp3`)).status, 404);
});

test('one render at a time, two may wait, nowait never waits', async () => {
  const w = world();
  w.w.st.hold = true;                                                               // the worker takes its time
  const start = (ip, extra = {}) => w.call('POST', '/api/concert/start', { body: { tune: 'waltz', ...extra }, ip });
  const a = await start('10.0.0.1'), b = await start('10.0.0.2'), c = await start('10.0.0.3');
  assert.deepEqual([a.json.ahead, b.json.ahead, c.json.ahead], [0, 1, 2]);
  assert.equal((await w.call('GET', '/api/concert/hello')).json.busy, 3);
  let r = await start('10.0.0.4');                                                 // a third in line: no
  assert.equal(r.status, 429); assert.equal(r.json.limited, true);
  r = await start('10.0.0.5', { nowait: true });                                   // nowait while one is on the GPU: exactly this answer
  assert.equal(r.status, 429); assert.deepEqual(r.json, { busy: true, limited: true });
  r = await start('10.0.0.2');                                                     // one concert at a time for each visitor
  assert.equal(r.status, 429); assert.equal(r.json.limited, true);
  await tick(10);
  assert.equal(w.w.st.rehearsals.length, 1);                                       // b and c have not reached the worker
  assert.deepEqual([(await w.call('GET', '/api/concert/status?id=' + b.json.id)).json.ahead, (await w.call('GET', '/api/concert/status?id=' + c.json.id)).json.ahead], [1, 2]);
  assert.equal((await w.call('GET', '/api/concert/status?id=' + c.json.id)).json.started, false);
  w.w.st.hold = false;
  const done = [await w.finished(a.json.id), await w.finished(b.json.id), await w.finished(c.json.id)];
  assert.deepEqual(done.map((s) => [s.done, s.error, s.n]), [[true, undefined, undefined], [true, undefined, undefined], [true, undefined, undefined]]); assert.equal(w.lockState.max, 1);
  const numbers = []; for (const x of [a, b, c]) numbers.push((await w.call('POST', '/api/concert/save', { body: { id: x.json.id } })).json.n);
  assert.deepEqual(numbers, [1, 2, 3]);
  assert.equal((await w.call('GET', '/api/concert/hello')).json.busy, 0);
  // each render set the instruments and put the owner's back
  assert.equal(w.w.st.sets.length, 6);
});

test('nowait: when another tool holds the GPU lock the answer is busy at once', async () => {
  const w = world();
  w.lockState.takenElsewhere = true;
  const r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz', nowait: true } });
  assert.equal(r.status, 429); assert.deepEqual(r.json, { busy: true, limited: true });
  assert.equal(w.w.st.rehearsals.length, 0); assert.equal(w.gate.state().runs.size, 0);
  w.lockState.takenElsewhere = false;
  assert.equal((await w.concert({ nowait: true })).n, 1);
});

test('limits: 6 concerts in 10 minutes for one visitor, 60 an hour for everyone', async () => {
  const w = world({ worker: { pieces: 1 } });
  for (let i = 0; i < 6; i++) await w.concert({}, { ip: '10.0.0.1' });
  let r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz' }, ip: '10.0.0.1' });
  assert.equal(r.status, 429); assert.equal(r.json.limited, true);
  await w.concert({}, { headers: { 'cf-connecting-ip': '198.51.100.1' }, ip: '10.0.0.1' });      // another visitor behind the same tunnel
  w.clock.t += 600e3;
  await w.concert({}, { ip: '10.0.0.1' });
  for (let i = 0; i < 52; i++) await w.concert({}, { ip: '10.3.0.' + i });         // 6 + 1 + 1 + 52 = 60 in this hour
  r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz' }, ip: '10.4.0.1' });
  assert.equal(r.status, 429); assert.equal(r.json.limited, true);
  w.clock.t += 3600e3;
  await w.concert({}, { ip: '10.4.0.1' });
  assert.equal(w.w.st.rehearsals.length, 61);
});

test('a failed render: a fixed sentence for the visitor, the owner\'s picks back, nothing kept', async () => {
  const w = world({ worker: { fail: true } });
  const r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz', instruments: { bass: 'hum' } } });
  const s = await w.finished(r.json.id);
  assert.deepEqual([s.done, s.error, s.report, s.n], [true, 'the engine failed', undefined, undefined]);
  assert.ok(!JSON.stringify(s).includes('secret'));
  assert.deepEqual(w.w.st.sets[1], { trumpet: null, bass: null, strings: 'trumpet', violin: 'trumpet', flute: null, inner: null });
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
  assert.equal(fs.existsSync(path.join(w.dirs.dataDir, 'counter.json')), false);
  assert.equal(w.lockState.held, 0);
  // a worker that goes away in the middle
  const w2 = world();
  w2.w.st.hold = true;
  const r2 = await w2.call('POST', '/api/concert/start', { body: { tune: 'waltz' } });
  await tick(5); w2.w.st.down = true;
  const s2 = await w2.finished(r2.json.id);
  assert.equal(s2.error, 'the engine stopped answering'); assert.equal(w2.lockState.held, 0);
  // a piece that is not a wav: the visitor reads no detail of this machine, the log has the reason
  const w3 = world({ worker: { corrupt: true } });
  const r3 = await w3.call('POST', '/api/concert/start', { body: { tune: 'waltz' } });
  const s3 = await w3.finished(r3.json.id);
  assert.deepEqual([s3.done, s3.error, s3.total], [true, 'the concert failed', 0]);
  assert.ok(!JSON.stringify(s3).includes(w3.root)); assert.ok(w3.logs.some((l) => /failed: not a wav file/.test(l)));
  assert.equal(w3.lockState.held, 0); assert.equal(w3.w.st.sets.length, 2);
});

test('a render that takes too long: the visitor gets "timeout", the GPU stays taken until the worker is through', async () => {
  const w = world({ cfg: { renderTimeoutMs: 1000, graceMs: 5000 } });
  w.w.st.hold = true;
  const r = await w.call('POST', '/api/concert/start', { body: { tune: 'waltz' } });
  await tick(10); w.clock.t += 1500;
  const s = await w.finished(r.json.id);
  assert.deepEqual([s.done, s.error], [true, 'timeout']);
  assert.equal((await w.call('GET', '/api/concert/hello')).json.busy, 1);          // still the worker's
  assert.deepEqual((await w.call('POST', '/api/concert/start', { body: { tune: 'waltz', nowait: true }, ip: '10.0.0.2' })).json, { busy: true, limited: true });
  w.w.st.hold = false;
  for (let i = 0; i < 2000 && (await w.call('GET', '/api/concert/hello')).json.busy; i++) await tick(1);
  assert.equal((await w.call('GET', '/api/concert/hello')).json.busy, 0); assert.equal(w.lockState.held, 0);
  assert.equal(w.w.st.sets.length, 2);                                             // the owner's picks are back
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
});

test('without an encoder the pieces stay wav and the concert has no mp3', async () => {
  const w = world({ audio: null });
  const s = await w.concert();
  assert.deepEqual(s.pieces.map((p) => p.split('.').pop()), ['wav', 'wav', 'wav']); assert.equal(s.audio, null);
  const p = await w.call('GET', `/api/concert/piece/${s.id}/0.wav`);
  assert.equal(p.status, 200); assert.equal(parseWav(fs.readFileSync(p.file)).rate, 16000);
  assert.equal((await w.call('GET', `/api/concert/piece/${s.id}/0.flac`)).status, 404);
  assert.equal((await w.call('GET', '/api/concert/list')).json.concerts[0].audio, null);
});

test('capture: one run per tune as static files; not a kept concert', async () => {
  const w = world();
  const out = path.join(w.root, 'static/runs');
  fs.mkdirSync(path.join(out, 'waltz'), { recursive: true }); fs.writeFileSync(path.join(out, 'waltz/9.flac'), 'an older capture'); fs.writeFileSync(path.join(out, 'waltz/notes.txt'), 'kept');
  const r = await w.gate.capture(out, []);
  assert.deepEqual(r, { done: ['waltz'], failed: [] });
  assert.deepEqual(fs.readdirSync(path.join(out, 'waltz')).sort(), ['0.flac', '1.flac', '2.flac', 'notes.txt']);
  assert.deepEqual(fs.readdirSync(out).sort(), ['index.json', 'waltz', 'waltz.json', 'waltz.mp3']); assert.equal(fs.statSync(path.join(out, 'waltz.mp3')).size, 500);
  const j = JSON.parse(fs.readFileSync(path.join(out, 'waltz.json'), 'utf8'));
  assert.deepEqual([j.id, j.tune, j.tuneName, j.from, j.total, j.done, j.words, j.seconds, j.pieceSeconds], ['waltz', 'waltz', 'Our waltz', 0, 3, true, DEFAULT_WORDS, 55.5, 4]);
  assert.deepEqual(j.pieces, ['waltz/0.flac', 'waltz/1.flac', 'waltz/2.flac']); assert.equal(j.lamps.length, 3); assert.equal(j.events.length, KEPT.length);
  assert.deepEqual(Object.keys(j.render), ['ms', 'seconds']); assert.equal(j.boards.length, 6); assert.equal(j.n, undefined); assert.equal(j.audio, undefined); assert.equal(j.ahead, undefined);
  assert.deepEqual(j.instruments, { trumpet: 'trumpet', bass: 'sax', strings: 'haunt', violin: 'violin', flute: 'flute', inner: 'flute2' });
  // the worker was asked with the owner's picks and the default feel (its seed kept)
  assert.deepEqual(w.w.st.sets[0], { trumpet: null, bass: null, strings: 'trumpet', violin: 'trumpet', flute: null, inner: null });
  assert.deepEqual(w.w.st.rehearsals[0].feel, DEFAULT_FEEL);
  const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
  assert.deepEqual(index.tunes.map((t) => [t.id, t.run, t.audio]), [['waltz', 'waltz.json', 'waltz.mp3']]);
  assert.deepEqual([index.instruments.length, index.roles.length, index.ownerPicks, index.defaults], [INSTRUMENTS.length, 6, { strings: 'trumpet', violin: 'trumpet' }, { words: DEFAULT_WORDS, feel: DEFAULT_FEEL }]);
  assert.ok(!(JSON.stringify(j) + JSON.stringify(index)).includes(w.root));
  // nothing kept, nothing left in the gate's folder
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
  assert.deepEqual(fs.readdirSync(w.dirs.dataDir).filter((d) => /^[a-f0-9]{12}$/.test(d)), []);
  assert.deepEqual(await w.gate.capture(out, ['nope']), { done: [], failed: [['nope', 'unknown tune']] });
});

test('over http on 127.0.0.1: JSON, the body limit, a Range of the whole-concert file', async () => {
  const w = world();
  const s = await w.concert();
  const server = await w.gate.listen(0);
  try {
    assert.equal(server.address().address, '127.0.0.1');
    const base = `http://127.0.0.1:${server.address().port}/api/concert/`;
    let r = await fetch(base + 'hello', { headers: { origin: ORIGIN } });
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('access-control-allow-origin')], [200, 'application/json; charset=utf-8', 'no-store', ORIGIN]);
    assert.equal((await r.json()).ok, true);
    r = await fetch(base + 'start', { method: 'POST', body: JSON.stringify({ tune: 'waltz', pad: 'x'.repeat(5000) }) });
    assert.equal(r.status, 413);
    r = await fetch(base + 'start', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
    assert.equal(r.status, 204);
    r = await fetch(base + `audio/${s.id}.mp3`);
    assert.deepEqual([r.status, r.headers.get('content-length'), r.headers.get('accept-ranges'), (await r.text()).length], [200, '500', 'bytes', 500]);
    r = await fetch(base + `audio/${s.id}.mp3`, { headers: { range: 'bytes=10-19' } });
    assert.deepEqual([r.status, r.headers.get('content-range'), await r.text()], [206, 'bytes 10-19/500', '0123456789']);
    r = await fetch(base + `audio/${s.id}.mp3`, { headers: { range: 'bytes=495-' } });
    assert.deepEqual([r.status, r.headers.get('content-range'), await r.text()], [206, 'bytes 495-499/500', '56789']);
    r = await fetch(base + `audio/${s.id}.mp3`, { headers: { range: 'bytes=-3' } });
    assert.deepEqual([r.status, await r.text()], [206, '789']);
    r = await fetch(base + `audio/${s.id}.mp3`, { headers: { range: 'bytes=900-' } });
    assert.deepEqual([r.status, r.headers.get('content-range')], [416, 'bytes */500']);
    r = await fetch(base + `piece/${s.id}/0.flac`);
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'audio/flac', 'public, max-age=31536000, immutable']);
    assert.equal(Buffer.from(await r.arrayBuffer()).toString('latin1', 0, 4), 'fLaC');
    r = await fetch(base + `piece/${s.id}/0.wav`, { method: 'HEAD' });
    assert.deepEqual([r.status, r.headers.get('content-length')], [200, String(44 + 32 * 4)]);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/`)).status, 404);
  } finally { server.close(); }
});

test('the real ffmpeg: a flac gives back the same samples, the whole concert becomes an mp3', { skip: !fs.existsSync(findFfmpeg()) && 'no ffmpeg on this machine' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'concert-gate-ff-')), a = ffmpegAudio();
  const data = Buffer.alloc(16000 * 4); for (let i = 0; i < 16000; i++) { data.writeInt16LE(Math.round(9000 * Math.sin(i / 7)), i * 4); data.writeInt16LE(Math.round(5000 * Math.sin(i / 11)), i * 4 + 2); }
  const wav = path.join(dir, 'a.wav'), flac = path.join(dir, 'a.flac'), mp3 = path.join(dir, 'a.mp3');
  fs.writeFileSync(wav, wavBytes({ channels: 2, rate: 16000, data }));
  assert.equal(await a.flac(wav, flac), true);
  assert.equal(fs.readFileSync(flac).toString('latin1', 0, 4), 'fLaC'); assert.ok(fs.statSync(flac).size < fs.statSync(wav).size);
  const back = parseWav(await a.wavOf(flac));
  assert.deepEqual([back.rate, back.channels], [16000, 2]); assert.ok(back.data.equals(data), 'sample for sample');
  assert.equal(await a.mp3(wav, mp3), true); assert.ok(fs.statSync(mp3).size > 1000);
  assert.equal(await a.flac(path.join(dir, 'missing.wav'), path.join(dir, 'b.flac')), false);
});

// ---- real-time sessions: a visitor's concert on the worker's live engine (owner, Dec 4: "changing the instrument mid
// play should update the music played live") ----
const LIVE_TUNE = { id: 'live', name: 'Live tune', by: 'a test', year: 2026, key: 'A minor', meter: 3, bpm: 120, bars: 8, loopSeconds: 5, seconds: 20, bodySeconds: 8, stopAt: 12.6,
  speed: [[0, 1], [8, 1], [12, 0.75]], license: 'ours', stream: 'data/box-tunes/live/stream.wav' };
// A world whose clock moves with the gate's own sleeps, and tunes that are wav files: `sound` seconds of a steady
// level, then silence. 'live' can be a session; 'phrase' needs the phrase lock and 'mp3' is not a wav, so they cannot.
function liveWorld(o = {}) {
  const box = {};
  const w = world({ ...o, cfg: { pollMs: 100, sleep: async (ms) => { box.w.clock.t += ms; await tick(0); }, ...(o.cfg || {}) } });
  box.w = w;
  const stream = (name, seconds, sound) => {
    const dir = path.join(w.root, 'data/box-tunes', name); fs.mkdirSync(dir, { recursive: true });
    const data = Buffer.alloc(Math.round(seconds * 32000) * 2); for (let i = 0; i < Math.round(sound * 32000); i++) data.writeInt16LE(8000, i * 2);
    fs.writeFileSync(path.join(dir, 'stream.wav'), wavBytes({ channels: 1, rate: 32000, data }));
    return `data/box-tunes/${name}/stream.wav`;
  };
  fs.writeFileSync(w.tunesFile, JSON.stringify([{ ...LIVE_TUNE, stream: stream('live', 20, 12) }, { ...LIVE_TUNE, id: 'phrase', noLoop: true }, { ...LIVE_TUNE, id: 'mp3', stream: 'web/mystery/play/waltz-steady.mp3' },
    { ...LIVE_TUNE, id: 'early', stopAt: 10.9, stream: stream('early', 20, 10.3) }, { ...LIVE_TUNE, id: 'tight', seconds: 12.5, stream: stream('tight', 12.5, 12) }]));
  const startLive = (body = {}, opt = {}) => w.call('POST', '/api/concert/start', { body: { tune: 'live', realtime: true, nowait: true, ...body }, ...opt });
  const until = async (f, what, n = 50000) => { for (let i = 0; i < n; i++) { if (await f()) return; await tick(0); } throw new Error('never came: ' + what); };
  const status = async (id) => (await w.call('GET', '/api/concert/status?id=' + id)).json;
  // the two samples (left, right) of the concert at second t, read back from its piece ("flac" = four letters and the wav)
  const sample = (id, t, pieceS = 2) => { const n = Math.floor(t / pieceS + 1e-9), pw = parseWav(fs.readFileSync(path.join(w.dirs.dataDir, id, n + '.flac')).subarray(4)), i = Math.round((t - n * pieceS) * 16000); return [pw.data.readInt16LE(i * 4), pw.data.readInt16LE(i * 4 + 2)]; };
  return { ...w, startLive, until, status, sample };
}
const feedsOf = (e) => e.feeds.map((f) => [f.t, f.seconds, f.wall - e.feeds[0].wall]);
// the feeds: each [stream second, length, due ms after the first]; a feed is sent within one poll (100 ms here) of its due time
const assertFeeds = (e, want) => {
  const got = feedsOf(e);
  assert.deepEqual(got.map(([t, n]) => [t, n]), want.map(([t, n]) => [t, n]));
  for (let i = 0; i < want.length; i++) assert.ok(got[i][2] >= want[i][2] && got[i][2] <= want[i][2] + 100, `feed ${i} at ${got[i][2]} ms, due at ${want[i][2]}`);
};

test('wavHead: only a 16-bit PCM wav at 16, 32 or 48 kHz can be the box of a real-time session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'concert-gate-head-')), f = (name, buf) => { const p = path.join(dir, name); fs.writeFileSync(p, buf); return p; };
  assert.deepEqual(wavHead(f('a.wav', wavBytes({ channels: 1, rate: 32000, data: Buffer.alloc(64) }))), { rate: 32000, channels: 1 });
  assert.deepEqual(wavHead(f('b.wav', wavBytes({ channels: 2, rate: 16000, data: Buffer.alloc(64) }))), { rate: 16000, channels: 2 });
  assert.equal(wavHead(f('c.wav', wavBytes({ channels: 1, rate: 44100, data: Buffer.alloc(64) }))), null);
  assert.equal(wavHead(f('d.mp3', Buffer.from('the built-in tune, not a wav at all, only words that are long enough'))), null);
  assert.equal(wavHead(path.join(dir, 'nothing.wav')), null);
});

test('a real-time session, start to finish: the box is fed in real time one chunk ahead, the pieces are the box and the engine\'s blocks, the stop lands exactly, and it ends as a concert like any other', async () => {
  const w = liveWorld();
  assert.deepEqual((await w.call('GET', '/api/concert/hello')).json.realtime, ['live', 'early', 'tight'], 'not the phrase-lock tune, not the mp3');
  const r = await w.startLive({ instruments: { bass: 'sax', flute: 'kazoo' }, feel: { genre: 'jazz', seed: 77 }, words: 'a secret sentence' }, { headers: { 'CF-Connecting-IP': '203.0.113.9', origin: ORIGIN } });
  assert.equal(r.status, 200); assert.deepEqual([r.json.realtime, r.json.pieceSeconds, r.json.seconds, r.json.ahead], [true, 2, 28, 0]);
  const id = r.json.id;
  // the page can start at once: two pieces are out when only the first chunk has been fed
  await w.until(async () => (await w.status(id)).total >= 2, 'the first two pieces');
  assert.equal(w.w.st.eng.feeds.length, 1);
  let mid = await w.status(id);
  assert.deepEqual([mid.realtime, mid.pieceSeconds, mid.done, mid.pieces[0], mid.lamps.length], [true, 2, false, `piece/${id}/0.flac`, mid.pieces.length]);
  // one session at a time: it holds the engine and the GPU lock for the whole concert
  assert.equal((await w.call('GET', '/api/concert/hello')).json.busy, 1);
  const other = await w.startLive({}, { ip: '10.0.0.2' });
  assert.equal(other.status, 429); assert.deepEqual(other.json, { busy: true, limited: true });
  assert.equal(w.lockState.held, 1);
  const s = await w.finished(id, 30000);
  const e = w.w.st.eng;
  // the worker: a fresh live engine with our feel, the visitor's instruments, the owner's picks back at the end
  assert.equal(w.w.st.engines, 1); assert.deepEqual([e.feel.genre, e.feel.seed, e.feel.variety], ['jazz', 77, 0.5]);
  assert.deepEqual(w.w.st.sets, [{ trumpet: null, bass: 'sax', strings: null, violin: null, flute: null, inner: null }, { trumpet: null, bass: null, strings: 'trumpet', violin: 'trumpet', flute: null, inner: null }]);
  assert.equal(w.w.st.rehearsals.length, 0);
  // the feed: 2.5 s chunks at the stream's own rate, the first at once, then each when its end is 2.5 s away; the chunk
  // with the last note (12.0 s) ends half a second after it, and what follows is fed at once until the engine has stopped
  assertFeeds(e, [[0, 2.5, 0], [2.5, 2.5, 2500], [5, 2.5, 5000], [7.5, 2.5, 7500], [10, 2.5, 10000], [12.5, 2.5, 10000], [15, 2.5, 10000]]);
  assert.ok(e.feeds.every((f) => f.rate === 32000));
  assert.equal(w.lockState.held, 0); assert.equal(w.lockState.max, 1);
  // the answer: 14 pieces of 2 s, the kind of run, no error
  assert.deepEqual([s.id, s.tune, s.seconds, s.pieceSeconds, s.realtime, s.from, s.total, s.done, s.error], [id, 'live', 28, 2, true, 0, 14, true, undefined]);
  assert.deepEqual(s.pieces, Array.from({ length: 14 }, (_, n) => `piece/${id}/${n}.flac`));
  // the sound: the box at the rehearsal's level (0.55), each block at its start with its tail; block 2 is cut where the
  // box stopped (12.25 s) with half a second of fade, the last chord (block 8) starts there; blocks 3 to 6 never sound
  assert.deepEqual(w.sample(id, 1.0), [18022, 18022]);                       // the box alone
  assert.deepEqual(w.sample(id, 9.0), [18122, 17922]);                       // + block 1 (8.5 to 11.5 s)
  assert.deepEqual(w.sample(id, 11.25), [18322, 17722]);                     // + block 1's tail + block 2
  assert.deepEqual(w.sample(id, 12.1), [200, -200]);                         // the box is silent, block 2 plays on
  assert.deepEqual(w.sample(id, 12.5), [900, -900]);                         // block 2 half faded + the last chord
  assert.deepEqual(w.sample(id, 14.0), [800, -800]);                         // the last chord alone (block 3 would have been here)
  assert.deepEqual(w.sample(id, 15.0), [0, 0]);
  assert.deepEqual(w.sample(id, 27.9), [0, 0]);
  // the lamps: ten a second, from the blocks' own levels
  assert.equal(s.lamps.length, 14);
  assert.deepEqual(s.lamps[0], { env: {}, fps: 10, tracks: [] });
  assert.deepEqual(s.lamps[4], { env: { 3: [0, 0, 0, 0, 0, ...Array(15).fill(0.5)] }, fps: 10, tracks: [{ board: 3, color: '#ff9f1c' }] });
  assert.deepEqual(s.lamps[6].env[3], [0.5, 0.5, 0.5, ...Array(17).fill(0.8)]);                                       // block 2 until its cut, then the last chord
  assert.deepEqual(s.lamps[7].env[3], [...Array(8).fill(0.8), ...Array(12).fill(0)]);
  // the events: the engine's own, the kinds a rehearsal run keeps, no clock time; our own instrument sets are not in it
  assert.deepEqual([...new Set(s.events.map((x) => x.kind))].sort(), ['beat', 'feed', 'feel', 'key', 'log', 'plan', 'state', 'stop']);
  assert.ok(s.events.every((x) => !('time' in x))); assert.ok(s.events.every((x, i) => i === 0 || x.seq > s.events[i - 1].seq));
  assert.deepEqual(s.events.filter((x) => x.kind === 'log').map((x) => x.msg), ['beat and key found: the drone starts', 'loop found: 5.00 s, 120 bpm, 3/4, A minor', 'the box stopped']);
  assert.deepEqual(s.events.filter((x) => x.kind === 'plan').map((x) => [x.block, x.section, x.start]), [[1, 'drone', 8.5], [2, 'drone', 11], [3, 'tutti', 13.5], [4, 'tutti', 16], [5, 'tutti', 18.5], [6, 'tutti', 21], [8, 'ending', 12.25]]);
  assert.deepEqual(s.events.find((x) => x.kind === 'stop'), { seq: s.events.find((x) => x.kind === 'stop').seq, st: 17.5, kind: 'stop', why: 'the box stopped', at: 12.25 });
  // the report: only what a session can measure
  assert.deepEqual({ ...s.report, ms: 0 }, { seconds: 20, first_board_at: 8.5, first_block_by_role: { strings: 8.5 }, stopped_at: 12.25, late_blocks: 0, dropped_blocks: 0, ms: 0 });
  assert.ok(s.report.ms >= 10000 && s.report.ms < 14000, 'the session took the concert\'s own time: ' + s.report.ms);
  assert.equal(s.boards.length, 6); assert.deepEqual(s.instruments, { trumpet: 'trumpet', bass: 'sax', strings: 'violin', violin: 'violin', flute: 'flute', inner: 'flute2' });
  assert.equal(s.feel.genre, 'jazz'); assert.deepEqual([s.render.seconds, s.render.ms === s.report.ms || s.render.ms >= 10000], [28, true]);
  // on disk, kept and listed like any concert; a restart still knows its piece length
  const dir = path.join(w.dirs.dataDir, id);
  assert.deepEqual(fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), [...Array.from({ length: 14 }, (_, n) => n + '.flac'), 'full.mp3', 'run.json']);
  assert.deepEqual([s.n, s.audio], [undefined, undefined]);
  assert.deepEqual((await w.call('POST', '/api/concert/save', { body: { id } })).json, { id, n: 1, saved: true });
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts.map((c) => [c.id, c.n, c.tune, c.seconds, c.audio]), [[id, 1, 'live', 28, `audio/${id}.mp3`]]);
  const again = world({ root: w.root }), back = (await again.call('GET', '/api/concert/status?id=' + id)).json;
  assert.deepEqual([back.pieceSeconds, back.realtime, back.total, back.n, back.done], [2, true, 14, 1, true]);
  // the visitor's sentence and address are nowhere
  const everything = JSON.stringify([s, w.logs]) + fs.readFileSync(path.join(dir, 'run.json'), 'utf8');
  for (const secret of ['secret sentence', '203.0.113.9', w.root]) assert.ok(!everything.includes(secret), secret);
  assert.match(w.logs[0], /^start id=[a-f0-9]{12} tune=live .* nowait=true live$/); assert.match(w.logs[1], /^finish id=[a-f0-9]{12} tune=live ok pieces=14 audio=28\.0s render=\d+ms live$/);
  // our own engine's fresh events are not the owner's concert: the next visitor is let in at once (here a rehearsal run)
  assert.equal((await w.call('GET', '/api/concert/hello')).json.live, true);
  const next = await w.call('POST', '/api/concert/start', { body: { tune: 'phrase', nowait: true }, ip: '10.0.0.7' });
  assert.equal(next.status, 200); assert.equal(next.json.realtime, false);
  assert.equal((await w.finished(next.json.id)).error, undefined);
});

test('set: an instrument is changed in the middle of a session: the engine gets it at once, the run notes it, the blocks made after it carry it', async () => {
  const w = liveWorld();
  const id = (await w.startLive()).json.id;
  // when the engine has heard 7.5 s and the gate has seen its second block
  await w.until(async () => (await w.status(id)).events.some((x) => x.kind === 'plan' && x.block === 2), 'block 2');
  assert.equal(w.w.st.eng.feeds.length, 3);
  for (const [body, code] of [[{ id, instruments: { flute: 'kazoo', drums: 'violin' } }, 400], [{ id, instruments: ['haunt'] }, 400], [{ id }, 400], [{ id: 'bbbbbbbbbbbb', instruments: { strings: 'haunt' } }, 404], [{ instruments: { strings: 'haunt' } }, 404]]) {
    assert.equal((await w.call('POST', '/api/concert/set', { body })).status, code, JSON.stringify(body));
  }
  assert.equal((await w.call('GET', '/api/concert/set')).status, 405);
  const before = w.w.st.sets.length;
  const k = await w.call('POST', '/api/concert/set', { body: { id, instruments: { strings: 'haunt', flute: 'kazoo', drums: 'violin' } }, headers: { origin: ORIGIN } });
  assert.deepEqual([k.status, k.json, k.headers['access-control-allow-origin']], [200, { ok: true, heardFrom: 13.5 }, ORIGIN]);   // block 3 is the first one not made yet
  assert.deepEqual(w.w.st.sets.slice(before), [{ strings: 'haunt' }], 'only the known role and instrument reach the engine');
  assert.equal(w.w.st.eng.picks.strings, 'haunt');
  const s = await w.finished(id, 30000);
  assert.equal(s.error, undefined);
  // the run's note of it, at the second the engine had heard
  const steer = s.events.filter((x) => x.kind === 'steer');
  assert.deepEqual(steer.map(({ seq, ...x }) => x), [{ st: 7.5, kind: 'steer', instruments: { strings: 'haunt' } }]);
  // the sound: block 2 was made before the change, the last chord (block 8) after it
  assert.deepEqual(w.sample(id, 12.1), [200, -200]);
  assert.deepEqual(w.sample(id, 14.0), [807, -807]);
  // the finished run says the instruments it ended with; the owner's picks are back
  assert.equal(s.instruments.strings, 'haunt'); assert.equal(s.boards.find((b) => b.role === 'strings').instrument, 'haunt');
  assert.deepEqual(w.w.st.sets[w.w.st.sets.length - 1], { trumpet: null, bass: null, strings: 'trumpet', violin: 'trumpet', flute: null, inner: null });
  assert.ok(w.logs.some((l) => /^set id=[a-f0-9]{12} roles=strings n=1 visitor=[a-f0-9]{8}$/.test(l)));
  // a finished session takes no more changes; neither does a rehearsal run
  assert.equal((await w.call('POST', '/api/concert/set', { body: { id, instruments: { strings: 'oo' } } })).status, 404);
  w.w.st.hold = true;
  const reh = (await w.call('POST', '/api/concert/start', { body: { tune: 'phrase', realtime: true }, ip: '10.0.0.3' })).json;
  assert.equal(reh.realtime, false); await tick(20);
  assert.equal((await w.call('POST', '/api/concert/set', { body: { id: reh.id, instruments: { strings: 'oo' } } })).status, 404);
  w.w.st.hold = false; await w.finished(reh.id);
});

test('set: at most so many changes in one concert, and not faster than the gap', async () => {
  const few = liveWorld({ cfg: { rt: { sets: 3, setGapMs: 0 } } });
  let id = (await few.startLive()).json.id;
  await few.until(async () => (await few.status(id)).total >= 2, 'the session');
  const codes = []; for (const inst of ['haunt', 'oo', 'hum', 'synth']) codes.push((await few.call('POST', '/api/concert/set', { body: { id, instruments: { strings: inst } } })).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
  assert.equal((await few.finished(id, 30000)).events.filter((x) => x.kind === 'steer').length, 3);
  const slow = liveWorld({ cfg: { rt: { setGapMs: 1e9 } } });
  id = (await slow.startLive()).json.id;
  await slow.until(async () => (await slow.status(id)).total >= 2, 'the session');
  assert.equal((await slow.call('POST', '/api/concert/set', { body: { id, instruments: { strings: 'haunt' } } })).status, 200);
  const fast = await slow.call('POST', '/api/concert/set', { body: { id, instruments: { strings: 'oo' } } });
  assert.equal(fast.status, 429); assert.equal(fast.json.limited, true);
  await slow.finished(id, 30000);
  assert.equal(slow.w.st.eng.picks.strings, 'trumpet', 'the owner\'s own pick for the strings is back');
});

test('the owner comes first: when his own concert starts in the middle of a session, the session ends at once and nothing of it touches his engine', async () => {
  const w = liveWorld();
  const id = (await w.startLive()).json.id;
  await w.until(() => w.w.st.eng && w.w.st.eng.feeds.length === 2, 'the second feed');
  const ours = w.w.st.eng, sets = w.w.st.sets.length;
  const his = w.w.st.ownerStart();                                         // the live engine is another one now
  const s = await w.finished(id, 30000);
  assert.deepEqual([s.done, s.error, s.report, s.n], [true, 'the room took the stage', undefined, undefined]);
  assert.equal(his.feeds.length, 0, 'no sound of ours went into his engine'); assert.equal(ours.feeds.length, 2);
  assert.equal(w.w.st.sets.length, sets, 'his engine and his picks were not touched');
  assert.equal(his.sets, undefined);
  // what was made stays to be heard out; it is not a kept concert
  assert.ok(s.total >= 2); for (let n = 0; n < s.total; n++) assert.equal((await w.call('GET', `/api/concert/piece/${id}/${n}.flac`)).status, 200);
  assert.equal((await w.call('POST', '/api/concert/save', { body: { id } })).status, 404);
  assert.deepEqual((await w.call('GET', '/api/concert/list')).json.concerts, []);
  assert.equal(w.lockState.held, 0);
  assert.ok(w.logs.some((l) => /^finish id=[a-f0-9]{12} tune=live error="the room took the stage" /.test(l)));
  // while his concert is on no visitor is let in; 30 s after his last event they are again
  w.clock.t += 6000;
  assert.equal((await w.call('GET', '/api/concert/hello')).json.live, false);
  assert.equal((await w.startLive({}, { ip: '10.0.0.4' })).status, 503);
  w.clock.t += 31000;
  assert.equal((await w.call('GET', '/api/concert/hello')).json.live, true);
});

test('no session when the gate has them turned off, when the page did not ask, or when the tune cannot: then it is the rehearsal run', async () => {
  const off = liveWorld({ cfg: { realtime: false } });
  assert.deepEqual((await off.call('GET', '/api/concert/hello')).json.realtime, []);
  let r = await off.startLive();
  assert.deepEqual([r.status, r.json.realtime, r.json.pieceSeconds], [200, false, 4]);
  let s = await off.finished(r.json.id);
  assert.deepEqual([s.error, s.pieceSeconds, s.realtime, off.w.st.rehearsals.length, off.w.st.engines], [undefined, 4, undefined, 1, 0]);
  process.env.GATE_REALTIME = '0';
  let env; try { env = liveWorld(); } finally { delete process.env.GATE_REALTIME; }
  assert.equal((await env.startLive()).json.realtime, false);
  const w = liveWorld();
  r = await w.call('POST', '/api/concert/start', { body: { tune: 'live', nowait: true } });                  // the page did not ask
  assert.equal(r.json.realtime, false); await w.finished(r.json.id);
  r = await w.startLive({ tune: 'phrase' }, { ip: '10.0.0.5' });                                               // the live engine has no phrase-lock switch
  assert.equal(r.json.realtime, false); await w.finished(r.json.id);
  assert.equal(w.w.st.rehearsals[1].no_loop, true);
  r = await w.startLive({ tune: 'mp3' }, { ip: '10.0.0.6' });                                                  // not a wav: it cannot be fed and mixed exactly
  assert.equal(r.json.realtime, false); await w.finished(r.json.id);
  assert.equal(w.w.st.engines, 0); assert.equal(w.w.st.rehearsals.length, 3);
  // a cap on sessions (each one leaves a live engine's idle threads in the worker): after it, rehearsal runs
  const cap = liveWorld({ cfg: { rt: { cap: 1 } } });
  r = await cap.startLive(); assert.equal(r.json.realtime, true); await cap.finished(r.json.id, 30000);
  assert.deepEqual((await cap.call('GET', '/api/concert/hello')).json.realtime, []);
  r = await cap.startLive({}, { ip: '10.0.0.9' }); assert.deepEqual([r.status, r.json.realtime, r.json.pieceSeconds], [200, false, 4]);
  await cap.finished(r.json.id);
});

test('a session waits for a block that is still being made, and leaves out a block the engine dropped', async () => {
  const w = liveWorld({ worker: { slow: [1], dropAtFeed: 3 } });
  const id = (await w.startLive()).json.id;
  await w.until(() => w.w.st.eng && w.w.st.eng.state === 'ended', 'the whole box fed, the engine stopped');
  // block 1 (8.5 s) is not made yet: nothing from 8 s on has gone out, though the engine has heard it all
  await tick(30);
  assert.equal((await w.status(id)).total, 4);
  w.w.st.eng.blocks.find((b) => b.id === 1).finish();
  const s = await w.finished(id, 30000);
  assert.equal(s.error, undefined); assert.equal(s.total, 14);
  assert.deepEqual(w.sample(id, 9.0), [18122, 17922]);                       // block 1 is in its place
  assert.deepEqual(w.sample(id, 12.1), [400, -400]);                         // block 2 was dropped; block 4 took its place
  assert.deepEqual(w.sample(id, 14.0), [1000, -1000]);                       // the last chord (block 10), from the stop the engine found by itself
  assert.deepEqual(s.events.filter((x) => x.kind === 'drop').map((x) => x.blocks), [[2]]);
  assert.equal(s.report.dropped_blocks, 1);
});

test('a stop in the middle of the tune cannot be taken back from pieces that went out: the cut and the last chord come at the end of what went out', async () => {
  const w = liveWorld();
  const id = (await w.startLive()).json.id;
  await w.until(async () => w.w.st.eng && w.w.st.eng.feeds.length === 4 && (await w.status(id)).total === 6, 'six pieces, 10 s heard');
  await w.w.handle('/engine/set', { method: 'POST', body: { end: true } });   // the engine is asked to end at 10.3 s; 12 s have gone out
  const s = await w.finished(id, 30000);
  assert.equal(s.error, undefined); assert.equal(s.report.stopped_at, 10.3);
  assert.deepEqual(w.sample(id, 11.9), [18222, 17822]);                      // went out before the stop: the box and block 2, as they were
  assert.deepEqual(w.sample(id, 12.25), [600, -600]);                        // block 2 half faded from 12 s + the last chord (block 5) from 12 s
  assert.deepEqual(w.sample(id, 13.0), [500, -500]);
  assert.deepEqual(w.sample(id, 14.6), [0, 0]);
  assert.deepEqual(feedsOf(w.w.st.eng).map((f) => f[0]), [0, 2.5, 5, 7.5, 10], 'the box plays on to its last note; what follows it is not fed to an engine that has stopped');
});

test('the feed plan: no sliver before the last note\'s chunk; when the stream ends with the box, silence is fed until the engine has heard it stop', async () => {
  const w = liveWorld();
  let id = (await w.startLive({ tune: 'early' })).json.id, s = await w.finished(id, 30000);
  assert.equal(s.error, undefined);
  assertFeeds(w.w.st.eng, [[0, 2.5, 0], [2.5, 2.5, 2500], [5, 2.5, 5000], [7.5, 3.3, 8300], [10.8, 2.5, 8300], [13.3, 2.5, 8300]]);   // the last note is at 10.3 s
  assert.equal(s.report.stopped_at, 10.55);
  id = (await w.startLive({ tune: 'tight' }, { ip: '10.0.0.8' })).json.id; s = await w.finished(id, 30000);
  assert.equal(s.error, undefined);
  assertFeeds(w.w.st.eng, [[0, 2.5, 0], [2.5, 2.5, 2500], [5, 2.5, 5000], [7.5, 2.5, 7500], [10, 2.5, 10000], [12.5, 2.5, 10000], [15, 2.5, 10000]]);
  assert.deepEqual(w.w.st.eng.feeds.slice(5).map((f) => f.rate), [16000, 16000], 'the two last feeds are silence');
  assert.deepEqual([s.seconds, s.total, s.report.stopped_at], [20.5, 11, 12.25]);
  assert.deepEqual(w.sample(id, 14.0), [800, -800]);
});
