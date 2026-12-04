#!/usr/bin/env node
// Music-box tunes for the concert engine: five tunes as note lists, played by our own music-box synth. No samples and
// no recordings: every sound is made here, in code.
//   node tools/box-tunes.mjs [id ...]            writes data/box-tunes/<id>/loop.wav and stream.wav, and data/box-tunes/tunes.json
//   node tools/box-tunes.mjs --check [id ...]    feeds each stream to the concert engine in the instruments worker (one rehearsal
//                                                each, about a minute of GPU) in the tune's own mode (its "noLoop") and writes
//                                                data/box-tunes/<id>/engine-report.json; with --other, in the other mode, to
//                                                engine-report-other.json
// The tine is the one of tools/waltz-choir.mjs (four decaying partials), here at 32 kHz, with a fixed pitch (a real comb does
// not go flat when the spring runs down), no tempo wobble, and a longer ring that fades out instead of being cut.
//   loop.wav     exactly one loop (bars x bar length); the ring of its last notes is folded back onto its start, so it loops clean
//   stream.wav   what the engine hears: the tune at a steady tempo, then the spring runs down (the tempo falls in a straight
//                line from 1.0 to 0.75 of itself, rendered note by note, never time-stretched) to the tune's last chord, then
//                silence. Its length is a whole number of 2.5 s pieces (the engine is fed 2.5 s at a time), plus 0.1 s to spare:
//                the worker's resampler loses a few samples at the end, and a last piece that is short is never fed. The
//                silence is 9.5 to 12 s after the last note: the ring of the last chord still gives the ears a few late
//                notes (up to 3 s after it), and under phrase lock the engine calls the stop 4 s after the last note it heard.
// The tunes: our own A-minor waltz (the score of tools/waltz-choir.mjs), and four compositions in the public domain, entered
// by hand: Brahms's Wiegenlied Op. 49 No. 4 (1868), the first 16 bars of waltz 1 of Johann Strauss II's The Blue Danube
// (1866), Greensleeves (traditional, 16th century) and Franz Gruber's Silent Night (1818).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = ROOT + 'data/box-tunes/';
const RATE = 32000, RING = 3.5, PIECE = 2.5, QUIET = 9.5, SPARE = 0.1;
const WORKER = process.env.VIOLIN_WORKER || 'http://127.0.0.1:8198';

const N = (s) => { const m = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, r = /^([A-G])(#|b)?(\d)$/.exec(s);
  if (!r) throw new Error('bad note ' + s); return 12 * (+r[3] + 1) + m[r[1]] + (r[2] === '#' ? 1 : r[2] === 'b' ? -1 : 0); };

// A bar is 'NOTE/beats NOTE/beats ...' (beats default 1, 'r' is a rest, 'A5+F#5' is two tines at once, the tune's note first)
// and must hold exactly three beats.
// How each tune is set for the comb follows from how the engine listens (tools/concert_engine.py). Its ears keep every note
// from G3 up and drop what is lower, and its loop finder takes any pattern of notes that repeats for the box's loop: an
// oom-pah-pah above G3 on one chord for a few bars is locked as a 3 s "loop", and the boards then play that for the whole tune.
//   every tune     the chord's root under G3 on beat 1: a listener hears it, the engine does not
//   plain          two more low chord tones on beats 2 and 3, and nothing above G3 but the tune (our waltz: it has a note on
//                  most beats, so the engine finds the beat and the bar from the tune alone)
//   second voice   as plain, and on each first beat one chord tone a third or more under the tune's note (the Danube): it
//                  repeats only where the tune repeats
//   pulse          one chord tone on each beat above G3, under the tune (the lullaby, Greensleeves, Silent Night: their dotted
//                  rhythms make the engine count a beat of one and a half without it), in an order that keeps changing
// noLoop is the engine's own rehearsal option: it never searches for the loop and stays on its phrase lock (the first 25 s of
// music as a stand-in loop). It is set where the tune repeats its own phrases, which the loop finder takes for the loop
// (Greensleeves: 8 bars of 16; Silent Night: 10 bars of 24, and then the boards are out of step).
const CHORD = {   // low: [beat 1, beat 2, beat 3], all under G3; pcs: the chord's tones for the voices above G3
  Am: { low: ['A2', 'C3', 'E3'], pcs: ['A', 'C', 'E'] }, E: { low: ['E2', 'G#2', 'B2'], pcs: ['E', 'G#', 'B'] }, Dm: { low: ['D3', 'F3', 'A2'], pcs: ['D', 'F', 'A'] },
  C: { low: ['C3', 'E3', 'G2'], pcs: ['C', 'E', 'G'] }, G: { low: ['G2', 'B2', 'D3'], pcs: ['G', 'B', 'D'] }, F: { low: ['F2', 'A2', 'C3'], pcs: ['F', 'A', 'C'] },
  Em: { low: ['E2', 'G2', 'B2'], pcs: ['E', 'G', 'B'] }, Bb: { low: ['Bb2', 'D3', 'F3'], pcs: ['Bb', 'D', 'F'] }, Eb: { low: ['Eb2', 'G2', 'Bb2'], pcs: ['Eb', 'G', 'Bb'] },
  D: { low: ['D3', 'F#3', 'A2'], pcs: ['D', 'F#', 'A'] }, A7: { low: ['A2', 'C#3', 'E3'], pcs: ['A', 'C#', 'E', 'G'] },
};
const TUNES = [
  { id: 'waltz', name: 'Our waltz', by: 'written for this project', year: 2026, key: 'A minor', license: 'ours', beat: 0.42 / 0.9, second: false, noLoop: false,
    mel: ['E5/2 A4', 'C5 B4 A4', 'G#4/2 E4', 'A4/3',
          'E5/2 F5', 'E5 D5 C5', 'B4/2 G#4', 'A4/3',
          'C5/2 D5', 'E5 G5 E5', 'D5/2 B4', 'C5/3',
          'A5/2 G5', 'F5 E5 D5', 'E5 D5 B4', 'A4/3'],
    har: ['Am', 'Am', 'E', 'Am', 'Am', 'Dm', 'E', 'Am', 'C', 'C', 'G', 'C', 'F', 'Dm', 'E', 'Am'],
    body: 4 * 48, end: 4 * 48 + 45 },                       // four loops, then once more while the spring runs down
  { id: 'lullaby', name: "Brahms's Lullaby", by: 'Johannes Brahms, Wiegenlied Op. 49 No. 4', year: 1868, key: 'Bb major', license: 'public domain', beat: 60 / 112, pulse: true, noLoop: false,
    mel: ['F5/1.5 D5/.5 D5', 'F5/2 D5/.5 F5/.5', 'Bb5 A5/1.5 G5/.5', 'G5 F5 C5/.5 D5/.5',
          'Eb5 C5 C5/.5 D5/.5', 'Eb5/2 C5/.5 Eb5/.5', 'A5/.5 G5/.5 F5 A5', 'Bb5/2 Bb4/.5 Bb4/.5',
          'Bb5/2 G5/.5 Eb5/.5', 'F5/2 D5/.5 Bb4/.5', 'Eb5 F5 G5', 'F5/2 Bb4/.5 Bb4/.5',
          'Bb5/2 G5/.5 Eb5/.5', 'F5/2 D5/.5 Bb4/.5', 'Eb5 D5 C5', 'Bb4/2 D5/.5 D5/.5'],   // the last two eighths are the upbeat
    har: ['Bb', 'Bb', 'Bb', 'F', 'F', 'F', 'F', 'Bb', 'Eb', 'Bb', 'F', 'Bb', 'Eb', 'Bb', 'F', 'Bb'],
    body: 4 * 48, end: 4 * 48 + 45 },
  { id: 'danube', name: 'The Blue Danube', by: 'Johann Strauss II', year: 1866, key: 'D major', license: 'public domain', beat: 60 / 132, noLoop: false,
    mel: ['D4 F#4 A4', 'A4/2 A5+F#5', 'A5+F#5 r F#5+D5', 'F#5+D5 r D4',
          'D4 F#4 A4', 'A4/2 A5+F#5', 'A5+E5 r G5+E5', 'G5+E5 r C#4',
          'C#4 E4 B4', 'B4/2 B5+G5', 'B5+G5 r G5+E5', 'G5+E5 r C#4',
          'C#4 E4 B4', 'B4/2 B5+G5', 'B5+F#5 r F#5+D5', 'F#5+D5 r D4'],   // each bar's last quarter is the upbeat of the next figure
    har: ['D', 'D', 'D', 'D', 'D', 'D', 'A7', 'A7', 'A7', 'A7', 'A7', 'A7', 'A7', 'A7', 'D', 'D'],
    body: 4 * 48, end: 4 * 48 + 48 + 9 },                   // four loops, once more, and the first figure again to its F sharp
  { id: 'greensleeves', name: 'Greensleeves', by: 'traditional', year: 1580, key: 'A minor', license: 'public domain', beat: 60 / 132, pulse: true, noLoop: true,
    // the verse line and the refrain line, each with its closing ending (the tune's four lines are these two, each said twice)
    mel: ['C5/2 D5', 'E5/1.5 F#5/.5 E5', 'D5/2 B4', 'G4/1.5 A4/.5 B4', 'C5/1.5 B4/.5 A4', 'G#4/1.5 F#4/.5 G#4', 'A4/3', 'A4/3',
          'G5/3', 'G5/1.5 F#5/.5 E5', 'D5/2 B4', 'G4/1.5 A4/.5 B4', 'C5/1.5 B4/.5 A4', 'G#4/1.5 F#4/.5 G#4', 'A4/3', 'A4/2 A4'],
    har: ['Am', 'C', 'G', 'Em', 'Am', 'E', 'Am', 'Am', 'C', 'C', 'G', 'Em', 'Am', 'E', 'Am', 'Am'],
    body: 4 * 48, end: 5 * 48 + 18 },                       // four loops; the spring runs down through one more and the verse line, to its last A
  { id: 'silentnight', name: 'Silent Night', by: 'Franz Xaver Gruber', year: 1818, key: 'G major', license: 'public domain', beat: 60 / 144, pulse: true, noLoop: true,
    mel: ['D5/1.5 E5/.5 D5', 'B4/3', 'D5/1.5 E5/.5 D5', 'B4/3', 'A5/2 A5', 'F#5/3', 'G5/2 G5', 'D5/3',
          'E5/2 E5', 'G5/1.5 F#5/.5 E5', 'D5/1.5 E5/.5 D5', 'B4/3', 'E5/2 E5', 'G5/1.5 F#5/.5 E5', 'D5/1.5 E5/.5 D5', 'B4/3',
          'A5/2 A5', 'C6/1.5 A5/.5 F#5', 'G5/3', 'B5/3', 'G5 D5 B4', 'D5/1.5 C5/.5 A4', 'G4/3', 'r/3'],
    har: ['G', 'G', 'G', 'G', 'D', 'D', 'G', 'G', 'C', 'C', 'G', 'G', 'C', 'C', 'G', 'G', 'D', 'D', 'G', 'G', 'G', 'D', 'G', 'G'],
    body: 3 * 72, end: 3 * 72 + 66 },
];

// ---------- the score: one loop as {b: beat, m: midi, v: velocity}, and the chord of each bar ----------
const PC = (name) => N(name + '4') % 12;
const ORDERS = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [2, 1, 0], [1, 0, 2]];   // the first three never agree with each other in any place, nor do the last three
function score(T) {
  const mel = [], firsts = [], seen = {};
  if (T.har.length !== T.mel.length) throw new Error(`${T.id}: ${T.mel.length} bars of tune, ${T.har.length} chords`);
  T.mel.forEach((bar, i) => {
    let b = 0; firsts[i] = null;                             // firsts: the notes that start on each bar's first beat
    for (const tok of bar.trim().split(/\s+/)) {
      const [names, d] = tok.split('/'), beats = d === undefined ? 1 : +d;
      if (!(beats > 0)) throw new Error(`${T.id} bar ${i + 1}: bad length in "${tok}"`);
      if (names !== 'r') { const ms = names.split('+').map(N); ms.forEach((m, k) => mel.push({ b: i * 3 + b, m, v: k ? 0.4 : 0.55 })); if (b === 0) firsts[i] = ms; }
      b += beats;
    }
    if (Math.abs(b - 3) > 1e-9) throw new Error(`${T.id} bar ${i + 1} holds ${b} beats, not 3: "${bar}"`);
  });
  const notes = mel.slice();
  T.har.forEach((_, i) => {
    const first = firsts[i];
    const c = CHORD[T.har[i]]; if (!c) throw new Error(`${T.id}: no chord ${T.har[i]}`);
    const [l1, l2, l3] = c.low.map(N); if (Math.max(l1, l2, l3) >= 55) throw new Error(`${T.har[i]}: a low tone is not under G3`);
    const pcs = c.pcs.slice(0, 3).map(PC), top = first && first.length === 1 ? first[0] : null;
    const under = (pc, max) => { for (let m = Math.min(71, max); m >= 55; m--) if (m % 12 === pc) return m; return null; };   // that tone, from G3 up, at or under `max`
    notes.push({ b: i * 3, m: l1, v: 0.26 });
    if (T.pulse) {
      // the three chord tones, one on each beat, always under the tune's note of that beat. Their order is chosen bar by bar to
      // agree as little as it can with earlier bars on the same chord, least of all with one that has the same tune: two
      // bars that look alike would look like a loop to the engine
      let pick = 0, cost = Infinity;
      for (let o = 0; o < 6; o++) {
        let c = 0;
        for (let j = 0; j < i; j++) if (T.har[j] === T.har[i] && i - j >= 2) c += ORDERS[o].filter((x, q) => x === ORDERS[seen[j]][q]).length * (T.mel[j] === T.mel[i] ? 6 : 1) / (i - j);
        if (c < cost - 1e-9) { cost = c; pick = o; }
      }
      seen[i] = pick; const order = ORDERS[pick].map((j) => pcs[j]);
      const at = (beat) => { const ms = mel.filter((n) => n.b === i * 3 + beat).map((n) => n.m); return ms.length ? Math.min(...ms) : null; };
      if (top !== null) { const m = under(order[0], top - 3); if (m !== null) notes.push({ b: i * 3, m, v: 0.3 }); }
      for (const beat of [1, 2]) { const t = at(beat), m = under(order[beat], t === null ? 67 : Math.min(67, t - 3)); if (m !== null) notes.push({ b: i * 3 + beat, m, v: beat === 1 ? 0.2 : 0.18 }); }
    } else {
      notes.push({ b: i * 3 + 1, m: l2, v: 0.12 }, { b: i * 3 + 2, m: l3, v: 0.11 });
      // the second voice: the highest chord tone from G3 to B4 that is at least a minor third under the tune's note on beat 1
      if (top !== null && T.second !== false) {
        for (let m = Math.min(71, top - 3); m >= 55; m--) if (pcs.includes(m % 12) && m % 12 !== top % 12) { notes.push({ b: i * 3, m, v: 0.3 }); break; }
      }
    }
  });
  return notes.sort((x, y) => x.b - y.b || y.m - x.m);
}

// ---------- the tine: the four partials of tools/waltz-choir.mjs, fixed pitch, faded out at the end of its ring ----------
const PARTS = [[1, 1, 1.7], [2.0, 0.22, 0.6], [5.4, 0.1, 0.16], [8.9, 0.04, 0.07]];
function tine(buf, t0, midi, vel) {
  const f = 440 * 2 ** ((midi - 69) / 12), o = Math.round(t0 * RATE), n = Math.min(Math.round(RING * RATE), buf.length - o), att = 0.003 * RATE, fade = 0.15 * RATE;
  for (const [r, a, d] of PARTS) {
    if (f * r >= 0.45 * RATE) continue;
    const w = 2 * Math.PI * f * r / RATE, k = 2 * Math.cos(w), dec = Math.exp(-1 / (d * RATE));
    let y1 = -Math.sin(w), y2 = -Math.sin(2 * w), amp = a * vel * 0.42;   // y[i] = sin(w i) = 2 cos(w) y[i-1] - y[i-2]
    for (let i = 0; i < n; i++) {
      const y = k * y1 - y2; y2 = y1; y1 = y;
      let g = amp; if (i < att) g *= i / att; if (n - i < fade) g *= (n - i) / fade;
      buf[o + i] += y * g; amp *= dec;
    }
  }
}

// ---------- one tune -> its loop, its stream and its facts ----------
function build(T) {
  const notes = score(T), bars = T.mel.length, LOOP = bars * 3, beat = T.beat;
  // the loop: two passes at a steady tempo, the second one kept (it carries the ring of the first)
  const nLoop = Math.round(LOOP * beat * RATE), two = new Float32Array(2 * nLoop + Math.ceil(RING * RATE));
  for (let k = 0; k < 2; k++) for (const nt of notes) tine(two, (k * LOOP + nt.b) * beat, nt.m, nt.v);
  const loop = two.subarray(nLoop, 2 * nLoop);
  // the stream: steady to `body` beats, then the rate falls in a straight line (in time) from 1.0 to 0.75 at the last onset
  const body = T.body, end = T.end, bodyS = body * beat, D = (end - body) * beat / 0.875;
  const at = (g) => (g <= body ? g * beat : bodyS + 4 * D * (1 - Math.sqrt(1 - (g - body) * beat / (2 * D))));
  const last = at(end), total = Math.ceil((last + QUIET) / PIECE - 1e-9) * PIECE, s = new Float32Array(Math.round((total + SPARE) * RATE));
  let count = 0;
  for (let k = 0; k * LOOP <= end; k++) for (const nt of notes) { const g = k * LOOP + nt.b; if (g <= end + 1e-9) { tine(s, at(g), nt.m, nt.v); count++; } }
  if (end % 3) throw new Error(T.id + ': the last onset is not on a first beat');
  const fin = CHORD[T.har[(end / 3) % bars]], fp = fin.pcs.slice(0, 3).map(PC);           // the last chord, whole
  for (const m of fin.low.slice(1).map(N)) tine(s, last, m, 0.12);
  for (let m = 55; m <= 66; m++) if (fp.includes(m % 12)) tine(s, last, m, 0.18);
  let pk = 1e-9; for (let i = 0; i < s.length; i++) pk = Math.max(pk, Math.abs(s[i]));
  const gain = 0.8 / pk, r3 = (x) => Math.round(x * 1000) / 1000;
  const dir = OUT + T.id + '/'; fs.mkdirSync(dir, { recursive: true });
  wav(dir + 'loop.wav', loop, gain); wav(dir + 'stream.wav', s, gain);
  return { id: T.id, name: T.name, by: T.by, year: T.year, key: T.key, meter: 3, bpm: Math.round(6000 / beat) / 100, bars, loopSeconds: r3(LOOP * beat),
    seconds: r3(total), bodySeconds: r3(bodyS), stopAt: r3(last + 0.6), speed: [[0, 1], [r3(bodyS), 1], [r3(last), 0.75]], license: T.license,
    loop: 'data/box-tunes/' + T.id + '/loop.wav', stream: 'data/box-tunes/' + T.id + '/stream.wav', noLoop: !!T.noLoop, _notes: count, _rundown: r3(D) };
}
function wav(file, x, gain) {
  const n = x.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * gain * 32767))), 44 + i * 2);
  fs.writeFileSync(file, b);
}

// ---------- --check: each stream through the real engine (tools/concert_engine.py rehearse, in the instruments worker) ----------
const FEEL = { form: ['soft', 'melody', 'counter', 'tutti', 'grand', 'breath', 'soft'], mute: [], intensity: 0.8, style: 'legato', harmony: 'dark', reverb: 0.62,
  drone: true, variety: 0.5, motion: 'flowing', seed: 999327635, genre: 'cinematic' };
async function check(t, other) {
  const noLoop = other ? !t.noLoop : !!t.noLoop, out = (process.env.CHECK_OUT || OUT + t.id + '/') + 'engine-check.wav', t0 = Date.now();
  const r = await (await fetch(WORKER + '/engine/rehearse', { method: 'POST', signal: AbortSignal.timeout(300000),
    body: JSON.stringify({ box: ROOT + t.stream, out, seconds: t.seconds - 0.25, rundown: false, feel: FEEL, ...(noLoop ? { no_loop: true } : {}) }) })).json();
  if (r.error) throw new Error(t.id + ': ' + r.error);
  fs.writeFileSync(OUT + t.id + (other ? '/engine-report-other.json' : '/engine-report.json'), JSON.stringify(r));
  const st = r.status || {}, roles = r.first_block_by_role || {}, six = ['strings', 'bass', 'violin', 'flute', 'inner', 'trumpet'].map((k) => roles[k]);
  const secs = []; for (const b of r.blocks || []) if (!secs.length || secs[secs.length - 1][0] !== b.section) secs.push([b.section, b.start]);
  const played = secs.filter(([n]) => n !== 'drone' && n !== 'ending'), lens = played.slice(0, -2).map(([, a], i) => played[i + 1][1] - a);   // not the last one: the stop cuts it
  return { id: t.id, mode: noLoop ? 'no_loop' : 'loop', wall_s: Math.round((Date.now() - t0) / 100) / 10, key: st.key, bpm: st.beat && st.beat.bpm, meter: st.meter,
    loop: st.loop && st.loop.seconds, loop_at: st.loop && st.loop.found_at, phrase_lock_at: r.phrase_lock_at, first_board_at: r.first_board_at,
    all_six_at: six.every((v) => v != null) ? Math.max(...six) : null, sections: secs.map(([n, a]) => n + '@' + Math.round(a)).join(' '), shortest_section_s: lens.length ? Math.round(Math.min(...lens)) : null,
    stopAt: t.stopAt, stopped_at: r.stopped_at, longest_gap_s: r.longest_gap_s, late: r.late_blocks, dropped: r.dropped_blocks, blocks: (r.blocks || []).length, in_step: r.in_step,
    log: (st.log || []).map((l) => (Array.isArray(l) ? `${l[0]}: ${l[1]}` : typeof l === 'string' ? l : `${l.at}: ${l.msg}`)) };
}

const args = process.argv.slice(2), doCheck = args.includes('--check'), ids = args.filter((a) => !a.startsWith('--'));
const bad = ids.filter((i) => !TUNES.some((t) => t.id === i)); if (bad.length) { console.error('unknown tune: ' + bad.join(', ')); process.exit(2); }
if (doCheck) {
  const all = JSON.parse(fs.readFileSync(OUT + 'tunes.json', 'utf8'));
  for (const t of all.filter((x) => !ids.length || ids.includes(x.id))) console.log(JSON.stringify(await check(t, args.includes('--other'))));
} else {
  fs.mkdirSync(OUT, { recursive: true });
  const made = TUNES.map((T) => {                             // every tune's facts are written, the audio only for the ones asked
    if (ids.length && !ids.includes(T.id) && fs.existsSync(OUT + T.id + '/stream.wav')) { const old = (fs.existsSync(OUT + 'tunes.json') ? JSON.parse(fs.readFileSync(OUT + 'tunes.json', 'utf8')) : []).find((x) => x.id === T.id); if (old) return old; }
    const t0 = Date.now(), m = build(T);
    console.log(`${m.id}: ${m.bars} bars at ${m.bpm} bpm, loop ${m.loopSeconds} s, stream ${m.seconds} s (steady to ${m.bodySeconds} s, run-down ${m._rundown} s, last note at ${m.speed[2][0]} s, ${m._notes} notes) in ${Date.now() - t0} ms`);
    delete m._notes; delete m._rundown; return m;
  });
  fs.writeFileSync(OUT + 'tunes.json', JSON.stringify(made, null, 1) + '\n');
  console.log('wrote ' + OUT + 'tunes.json');
}
