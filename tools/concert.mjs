// concert: the music box's tune is heard by ML, Kiro Crew gives each board agent a job, each board writes its own hum part and
// its own light show, and this stitches them into one concert where more and more hums come together.
//   node tools/concert.mjs tune <recording (m4a/wav/mp3)> <dir>    ML: tune.json (melody, stretches, the chords that fit each, tuning)
//   (tools/crew-concert.sh runs Kiro Crew on tune.json -> parts.json: chords chosen by the boss, a job + part + lights per board)
//   node tools/concert.mjs stitch <dir> [seconds, default 180]      parts.json -> choir.wav, along.wav, lights.json, concert.json
// tune:   basic-pitch notes; the melody (overtones heard as notes dropped); the loop cut into stretches of 1.2-2.6 s at the box's
//         own notes; per stretch the chords that hold what the box plays and put no tone a half-step from a box note
// stitch: video 3's "boards hum together", on this box: each board holds one tone of every chord (its job), close and steady;
//         the box alone, the boards join one by one in the conductor's order, all hum, then humming and "ah" take turns, ending
//         on "ah". A tone a half-step from a note the box is ringing slides to a clear tone of the chord. check: clash % (0 = clean)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { choir, wav, triad, RATE } from './choir-synth.mjs';

const PY = process.env.HUM_PY || process.env.HOME + '/venvs/musicgen/bin/python';
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const T0 = Date.now(), lap = (what) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const semi = (a, b) => { const d = ((a - b) % 12 + 12) % 12; return d === 1 || d === 11; };
// the six jobs: video 3's waltz voicing (each board holds one tone of every chord, close together, steady)
export const JOBS = {
  bass: 'the deep root under everything', floor: 'the low root, warm and close', fifth: 'the open fifth in the middle',
  lead: 'the root up high, the clearest hum', third: 'the third up high: the colour of each chord, happy or sad', descant: 'the high fifth floating on top',
};
export const VOICE = { bass: [0, 45], floor: [0, 57], fifth: [2, 64], lead: [0, 69], third: [1, 72], descant: [2, 76] };   // [chord tone 0/1/2, midi centre]
export const COLORS = { 1: '#ffd27a', 2: '#ff4d6d', 3: '#ff9f1c', 4: '#3dff8a', 5: '#2ec4ff', 6: '#f8bbd0' };   // steering colours
export const ORGANS = { 1: 'lights', 2: 'heart', 3: 'light', 4: 'voice', 5: 'eyes', 6: 'ears' };


async function tune(src, out) {
  fs.mkdirSync(out, { recursive: true });
  // decode, and the box's tuning: the strongest spectral peak per frame, how far (cents) from the A440 grid
  const cents = +execFileSync(PY, ['-I', '-c', `
import av, numpy as np, soundfile as sf, sys
def load(p, sr, layout):
    c = av.open(p); r = av.AudioResampler(format='fltp', layout=layout, rate=sr); o = []
    for f in c.decode(audio=0):
        for g in r.resample(f): o.append(g.to_ndarray())
    for g in r.resample(None): o.append(g.to_ndarray())
    return np.concatenate(o, axis=1)
y = load(sys.argv[1], 16000, 'mono')[0]
sf.write(sys.argv[2], y, 16000, subtype='PCM_16')
sf.write(sys.argv[3], load(sys.argv[1], ${RATE}, 'stereo').T, ${RATE}, subtype='PCM_16')
n = 8192; w = np.hanning(n); f = np.fft.rfftfreq(n, 1 / 16000); lo, hi = np.searchsorted(f, 250), np.searchsorted(f, 3000); cs = []
frames = [np.abs(np.fft.rfft(y[i:i + n] * w)) for i in range(0, len(y) - n, 2048)]
top = max(fr[lo:hi].max() for fr in frames)
for fr in frames:
    i = lo + int(np.argmax(fr[lo:hi]))
    if fr[i] < 0.05 * top: continue
    a, b, c = np.log(fr[i - 1:i + 2] + 1e-9); d = 0.5 * (a - c) / (a - 2 * b + c); m = 69 + 12 * np.log2((i + d) * 16000 / n / 440); cs.append((m - round(m)) * 100)
print(round(float(np.median(cs)), 1) if cs else 0)
`, src, out + '/in16k.wav', out + '/in24k.wav']).toString().trim();
  lap(`decoded; the box is tuned ${cents >= 0 ? '+' : ''}${cents} cents from A440`);
  const heard = await (await fetch('http://127.0.0.1:8196/notes', { method: 'POST', body: JSON.stringify({ path: fs.realpathSync(out + '/in16k.wav') }) })).json();
  if (heard.error) throw new Error('notes-worker: ' + heard.error);
  const dur = fs.statSync(out + '/in16k.wav').size / 32000;
  const notes = heard.notes.filter((n) => n.midi >= 55 && n.midi <= 100 && n.amp >= 0.33);
  const onsets = [...new Set(notes.map((n) => Math.round(n.t * 50) / 50))].sort((a, b) => a - b);
  const mel = [];
  for (const t of onsets) { const at = notes.filter((n) => Math.abs(n.t - t) < 0.03).sort((a, b) => b.midi - a.midi); if (!at.length) continue;
    let top = at[0]; if (at.length > 1 && top.midi - at[1].midi >= 12 && (top.midi - at[1].midi) % 12 === 0) top = at[1];
    mel.push({ t: +top.t.toFixed(3), midi: top.midi }); }
  lap(`heard ${notes.length} notes in ${dur.toFixed(1)} s; melody ${mel.map((m) => nm(m.midi)).join(' ')}`);
  const ring = ringer(notes, dur);
  const cuts = [0]; for (const t of onsets) if (t - cuts[cuts.length - 1] >= 1.2 && dur - t >= 1.0) cuts.push(t);
  for (let i = 1; i <= cuts.length; i++) { const b = cuts[i] ?? dur; if (b - cuts[i - 1] > 2.6) { cuts.splice(i, 0, +(cuts[i - 1] + (b - cuts[i - 1]) / 2).toFixed(2)); i--; } }
  const ALL = []; for (let r = 0; r < 12; r++) ALL.push(NAMES[r], NAMES[r] + 'm');
  const fitOf = (chord, a, b) => { const tri = triad(chord); let held = 0, clash = 0, tot = 0;
    for (let u = a; u < b; u += 0.05) for (const { pc, w } of ring(u)) { tot += w; if (tri.includes(pc)) held += w; else if (tri.some((x) => semi(x, pc))) clash += w; }
    return { held: tot ? held / tot : 0, clash: tot ? clash / tot : 0 }; };
  const stretches = cuts.map((a, i) => { const b = cuts[i + 1] ?? dur;
    const fits = ALL.map((c) => ({ c, ...fitOf(c, a, b) })).map((f) => ({ ...f, score: f.held - 2 * f.clash })).sort((x, y) => y.score - x.score);
    const ok = fits.filter((f) => f.clash <= 0.08).slice(0, 4);
    return { from: +a.toFixed(2), to: +b.toFixed(2), box: [...new Set(mel.filter((m) => m.t >= a && m.t < b).map((m) => nm(m.midi)))],
      fits: (ok.length ? ok : fits.slice(0, 2)).map((f) => ({ chord: f.c, held: +f.held.toFixed(2), clash: +f.clash.toFixed(2) })) }; });
  lap(`${stretches.length} stretches: ${stretches.map((s) => `${s.from}s [${s.fits.map((f) => f.chord).join('/')}]`).join(' ')}`);
  fs.writeFileSync(out + '/tune.json', JSON.stringify({ src, seconds: +dur.toFixed(3), tuningCents: cents, notes: notes.map((n) => ({ t: n.t, midi: n.midi, amp: n.amp })), melody: mel, stretches }, null, 1));
  lap(`tune.json written`);
}

function ringer(notes, dur) {     // box notes ringing at loop time u: [{pc, w}] (a box note rings ~1.5 s, fading)
  return (u) => { const r = []; for (const n of notes) { let dt = u - n.t; if (dt < 0) dt += dur; if (dt < 1.5) r.push({ pc: n.midi % 12, w: n.amp * Math.exp(-dt / 0.6) }); } return r; };
}

// a board's part as written by its agent -> the checked part (anything malformed is replaced and counted)
const PATTERNS = ['steady', 'pulse', 'breathe', 'flicker', 'sparkle'];
export function cleanPart(p, board) {
  let fixed = 0; const fx = (ok, v, d) => (ok ? v : (fixed++, d));
  const hex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
  const lamp = (l, lv) => ({ color: fx(hex(l && l.color), l && l.color, COLORS[board]), level: fx(l && l.level >= 0 && l.level <= 1, l && +l.level, lv), pattern: fx(PATTERNS.includes(l && l.pattern), l && l.pattern, 'breathe') });
  const li = (p && p.lights) || {};
  return { vowel: fx(['hum', 'oo'].includes(p && p.vowel), p && p.vowel, 'hum'), lights: { major: lamp(li.major, 0.7), minor: lamp(li.minor, 0.5) },
    ah: { ...lamp({ level: 1, ...(p && p.ah) }, 1) }, line: String((p && p.line) || '').slice(0, 140), fixed };
}

async function stitch(dir, TOTAL) {
  const T = JSON.parse(fs.readFileSync(dir + '/tune.json', 'utf8')), P = JSON.parse(fs.readFileSync(dir + '/parts.json', 'utf8'));
  const dur = T.seconds, mel = T.melody, S = T.stretches, ns = S.length, cents = T.tuningCents, ring = ringer(T.notes, dur);
  const loopT = (t) => ((t % dur) + dur) % dur;
  const sAt = (u) => { let k = 0; for (let i = 0; i < ns; i++) if (u >= S[i].from) k = i; return k; };
  let chordFixed = 0;
  const chords = S.map((s, i) => { const c = P.chords && P.chords[i]; if (s.fits.some((f) => f.chord === c)) return c; chordFixed++; return s.fits[0].chord; });
  const chordAt = (t) => chords[sAt(loopT(t))];
  // the boards in the conductor's order; any board missing gets the job left over and a plain part (counted)
  const seen = new Set(), used = new Set(), boards = [];
  for (const b of P.boards || []) if (ORGANS[b.board] && JOBS[b.job] && !seen.has(b.board) && !used.has(b.job)) { seen.add(b.board); used.add(b.job); boards.push({ ...b, part: cleanPart(b.part, b.board) }); }
  const missing = Object.keys(ORGANS).map(Number).filter((b) => !seen.has(b)), left = Object.keys(JOBS).filter((j) => !used.has(j));
  missing.forEach((b, i) => boards.push({ board: b, job: left[i], part: cleanPart(null, b), missing: true }));
  lap(`chords (${chordFixed} replaced): ${chords.join(' ')}; boards in order: ${boards.map((b) => `${b.board}:${b.job}${b.missing ? '(missing)' : ''}${b.part.fixed ? `(${b.part.fixed} fixed)` : ''}`).join(' ')}`);

  // the shape of video 3's "boards hum together": the box alone, the boards join one by one humming, then all hum,
  // then "ah" together, humming and "ah" taking turns, ending on "ah" with a fade
  const n = Math.ceil(TOTAL * RATE), L = new Float32Array(n), R = new Float32Array(n), list = [];
  const BOX_ALONE = Math.min(10, dur), JOIN = 4, allIn = BOX_ALONE + boards.length * JOIN, f = (x) => allIn + (TOTAL - allIn) * x;
  const sections = [['hum', allIn, f(0.18)], ['ah', f(0.18), f(0.42)], ['hum', f(0.42), f(0.56)], ['ah', f(0.56), f(0.74)], ['hum', f(0.74), f(0.84)], ['ah', f(0.84), TOTAL - 0.5]];
  // what the box is ringing (loudly enough to matter) at loop time u, and whether a tone is clear of it (no half-step)
  const ringing = (u) => ring(u).filter((r) => r.w > 0.06).map((r) => r.pc);
  const safe = (pc, u) => !ringing(u).some((x) => semi(x, pc));
  const gate = (t) => { const u = loopT(t); return triad(chordAt(t)).some((x) => safe(x, u)) ? 1 : 0.2; };   // no clear tone at all: hush
  const PAN = [0, -0.24, 0.24, -0.38, 0.38, 0.53];
  const timeline = [], lamps = [];
  boards.forEach((b, i) => {
    const part = b.part, [deg, c] = VOICE[b.job], enter = BOX_ALONE + i * JOIN;
    const near = (pc) => { let m = c - (((c - pc) % 12) + 12) % 12; if (c - m > 6) m += 12; return m; };
    const pick = (t) => { const u = loopT(t), tri = triad(chordAt(t)), want = near(tri[deg]);
      if (safe(want % 12, u)) return want;
      // the box is ringing a note a half-step from this tone: slide to the nearest other tone of the chord that is clear
      return tri.filter((x) => safe(x, u)).map(near).sort((a, z) => Math.abs(a - want) - Math.abs(z - want))[0] ?? want; };
    const v = { board: b.board, job: b.job, deg, center: c, cents, midiAt: pick, gate, pan: PAN[i] };
    const amp = (k) => (k === 'ah' ? (b.job === 'bass' ? 0.06 : 0.055) : (b.job === 'bass' ? 0.05 : 0.04));
    timeline.push({ at: enter, board: b.board, job: b.job, line: part.line, what: 'joins' });
    lamps.push({ board: b.board, organ: ORGANS[b.board], job: b.job, enter, lights: part.lights, ah: part.ah, vowel: part.vowel, line: part.line, fixed: part.fixed, missing: !!b.missing });
    list.push({ ...v, kind: part.vowel, from: enter, to: allIn + 1.2, amp: amp('hum'), fade: 2 });
    for (const [k, a, z] of sections) list.push({ ...v, kind: k === 'ah' ? 'ah' : part.vowel, from: a - 0.6 + i * 0.12, to: z + 1.2, amp: amp(k), fade: k === 'ah' && z > TOTAL - 1 ? 6 : 2.2 });
  });
  timeline.push({ at: +allIn.toFixed(1), what: 'all six humming' });
  for (const [k, a] of sections.slice(1)) timeline.push({ at: +a.toFixed(1), what: k === 'ah' ? 'everyone sings "ah"' : 'back to humming' });
  // the check: one loop of the box with everyone singing
  let clashW = 0, ringW = 0;
  for (let u = 0; u < dur; u += 0.05) { const t = sections[1][1] + 2 + u, h = list.filter((x) => x.from <= t && x.to > t && x.gate(t) > 0.5).map((x) => x.midiAt(t) % 12);
    for (const { pc, w } of ring(loopT(t))) { ringW += w; if (h.some((x) => semi(x, pc))) clashW += w; } }
  const clash = +(100 * clashW / (ringW || 1)).toFixed(1);
  lap(`check: ${clash}% of the box's ringing sound has a hummed tone a half-step from it (0 = nothing sour)`);
  choir(L, R, list, n, chordAt);
  wav(L, R, dir + '/choir.wav');
  lap(`synthesized: ${boards.length} boards, ${list.length} voice entries`);
  execFileSync(PY, ['-I', '-c', `
import soundfile as sf, numpy as np, sys
a, _ = sf.read(sys.argv[1], dtype='float32'); b, _ = sf.read(sys.argv[2], dtype='float32')
x = int(0.08 * ${RATE}); r = a.copy(); fi = np.linspace(0, 1, x)[:, None]
while len(r) < len(b): r = np.concatenate([r[:-x], r[-x:] * (1 - fi) + a[:x] * fi, a[x:]])
a = r[:len(b)]
f = np.ones(len(a)); k = int(8 * ${RATE}); f[-k:] = np.linspace(1, 0, k); a = a * f[:, None]
a = a / (np.abs(a).max() + 1e-9) * 0.75; m = a + b * 0.7; m = m / (np.abs(m).max() + 1e-9) * 0.9     # the same balance as the waltz hum-along
sf.write(sys.argv[3], m, ${RATE}, subtype='PCM_16')
`, dir + '/in24k.wav', dir + '/choir.wav', dir + '/along.wav']);
  const concert = { total: TOTAL, loop: dur, allIn, sections, stretches: S.map((s, i) => ({ from: s.from, to: s.to, chord: chords[i], minor: chords[i].endsWith('m') })),
    plucks: mel.map((m) => m.t), chordFixed, clashPct: clash, by: P.by || 'unknown', boards: lamps, timeline: timeline.sort((a, b) => a.at - b.at) };
  fs.writeFileSync(dir + '/concert.json', JSON.stringify(concert, null, 1));
  lap(`done: ${dir}/along.wav, choir.wav, concert.json (the light shows and who sings when)`);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'tune') await tune(args[0], args[1]);
else if (mode === 'stitch') await stitch(args[0], +args[1] || 180);
else if (import.meta.url === `file://${process.argv[1]}`) { console.error('usage: concert.mjs tune <recording> <dir> | stitch <dir> [seconds]'); process.exit(1); }
