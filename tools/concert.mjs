// concert: the music box's tune is heard by ML, Kiro Crew gives each board agent a job, each board writes its own hum part and
// its own light show, and this stitches them into one concert where more and more hums come together.
//   node tools/concert.mjs tune <recording (m4a/wav/mp3)> <dir>    ML: tune.json (melody, stretches, the chords that fit each, tuning)
//   (tools/crew-concert.sh runs Kiro Crew on tune.json -> parts.json: chords chosen by the boss, a job + part + lights per board)
//   node tools/concert.mjs stitch <dir> [seconds, default 180]      parts.json -> choir.wav, along.wav, lights.json, concert.json
// tune:   basic-pitch notes; the melody (overtones heard as notes dropped); the loop cut into stretches of 1.2-2.6 s at the box's
//         own notes; per stretch the chords that hold what the box plays and put no tone a half-step from a box note
// stitch: every hum sits on a tone of the chord under it (a board picks root / third / fifth / tune / rest per stretch, so none
//         can clash); boards come in one by one in the conductor's order, then call in octave echoes of themselves (18 voices),
//         turn to their peak vowel at the top and fade with the box; the box stays on top in the mix. check: clash % (0 = clean)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { choir, wav, triad, RATE } from './choir-synth.mjs';

const PY = process.env.HUM_PY || process.env.HOME + '/venvs/musicgen/bin/python';
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const T0 = Date.now(), lap = (what) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const semi = (a, b) => { const d = ((a - b) % 12 + 12) % 12; return d === 1 || d === 11; };
export const JOBS = {
  bass: 'the deep floor: a low hum under everything',
  lead: 'hums along with the box\'s tune',
  echo: 'answers the tune, a little behind',
  third: 'the warm middle of each chord',
  fifth: 'the open, steady part of each chord',
  descant: 'a high soft voice floating above everything',
};
export const REG = { bass: 45, lead: 71, echo: 64, third: 62, fifth: 67, descant: 81 };   // each job's register (midi centre)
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
const TONES = ['root', 'third', 'fifth', 'tune', 'rest'], PATTERNS = ['steady', 'pulse', 'breathe', 'flicker', 'sparkle'];
export function cleanPart(p, board, ns) {
  let fixed = 0; const fx = (ok, v, d) => (ok ? v : (fixed++, d));
  const hex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
  const tones = Array.from({ length: ns }, (_, i) => { const t = p && p.tones && p.tones[i]; return fx(TONES.includes(t), t, 'root'); });
  const lights = Array.from({ length: ns }, (_, i) => { const l = (p && p.lights && p.lights[i]) || {};
    return { color: fx(hex(l.color), l.color, COLORS[board]), level: fx(l.level >= 0 && l.level <= 1, +l.level, 0.6), pattern: fx(PATTERNS.includes(l.pattern), l.pattern, 'breathe') }; });
  if (tones.every((t) => t === 'rest')) { tones[0] = 'root'; fixed++; }
  const peak = (p && p.peak) || {};
  return { tones, lights, vowel: fx(['hum', 'oo'].includes(p && p.vowel), p && p.vowel, 'hum'), motion: fx(['steady', 'pulse', 'swell'].includes(p && p.motion), p && p.motion, 'steady'),
    peak: { vowel: fx(['ah', 'oo', 'hum'].includes(peak.vowel), peak.vowel, 'ah'), color: fx(hex(peak.color), peak.color, COLORS[board]), pattern: fx(PATTERNS.includes(peak.pattern), peak.pattern, 'breathe') },
    line: String((p && p.line) || '').slice(0, 140), fixed };
}

async function stitch(dir, TOTAL) {
  const T = JSON.parse(fs.readFileSync(dir + '/tune.json', 'utf8')), P = JSON.parse(fs.readFileSync(dir + '/parts.json', 'utf8'));
  const dur = T.seconds, mel = T.melody, S = T.stretches, ns = S.length, cents = T.tuningCents, ring = ringer(T.notes, dur);
  const loopT = (t) => ((t % dur) + dur) % dur;
  const sAt = (u) => { let k = 0; for (let i = 0; i < ns; i++) if (u >= S[i].from) k = i; return k; };
  let chordFixed = 0;
  const chords = S.map((s, i) => { const c = P.chords && P.chords[i]; if (s.fits.some((f) => f.chord === c)) return c; chordFixed++; return s.fits[0].chord; });
  const chordAt = (t) => chords[sAt(loopT(t))];
  const melAt = (u, back = 0) => { let k = -1; for (let i = 0; i < mel.length; i++) if (mel[i].t <= u) k = i; k = ((k - back) % mel.length + mel.length) % mel.length; return mel[k].midi; };
  const toneNear = (t, target, center) => { const tri = triad(chordAt(t)); let best = null;
    for (let m = center - 9; m <= center + 9; m++) if (tri.includes(m % 12)) { const d = Math.abs(((m - target) % 12 + 18) % 12 - 6); const s = (6 - d) * 3 - Math.abs(m - center) * 0.3; if (!best || s > best.s) best = { m, s }; }
    return best ? best.m : center; };
  // the boards in the conductor's order; any board missing gets the job left over and a plain part (counted)
  const seen = new Set(), used = new Set(), boards = [];
  for (const b of P.boards || []) if (ORGANS[b.board] && JOBS[b.job] && !seen.has(b.board) && !used.has(b.job)) { seen.add(b.board); used.add(b.job); boards.push({ ...b, part: cleanPart(b.part, b.board, ns) }); }
  const missing = Object.keys(ORGANS).map(Number).filter((b) => !seen.has(b)), left = Object.keys(JOBS).filter((j) => !used.has(j));
  missing.forEach((b, i) => boards.push({ board: b, job: left[i], part: cleanPart(null, b, ns), missing: true }));
  lap(`chords (${chordFixed} replaced): ${chords.join(' ')}; boards in order: ${boards.map((b) => `${b.board}:${b.job}${b.missing ? '(missing)' : ''}${b.part.fixed ? `(${b.part.fixed} fixed)` : ''}`).join(' ')}`);

  const n = Math.ceil(TOTAL * RATE), L = new Float32Array(n), R = new Float32Array(n), list = [];
  const plucks = mel.map((m) => m.t);
  const BOX_ALONE = Math.min(8, dur), JOIN = 10, allIn = BOX_ALONE + 6 * JOIN, PEAK = TOTAL * 0.72;
  const COPIES = [[0, 0], [12, 0.5], [-12, -0.5]];
  const echoAt = (k, i) => allIn + 4 + (k - 1) * ((PEAK - allIn - 10) / 2) + i * 2;
  // what the box is ringing (loudly enough to matter) at loop time u, and whether a tone is clear of it (no half-step)
  const ringing = (u) => ring(u).filter((r) => r.w > 0.06).map((r) => r.pc);
  const safe = (pc, u) => !ringing(u).some((x) => semi(x, pc));
  const clearGate = (t) => { const u = loopT(t); return triad(chordAt(t)).some((x) => safe(x, u)) ? 1 : 0.2; };   // no clear tone at all: hush
  const timeline = [], lamps = [];
  boards.forEach((b, i) => {
    const part = b.part, center = REG[b.job], pan0 = [-0.15, 0.15, -0.45, 0.45, -0.7, 0.7][i], enter = BOX_ALONE + i * JOIN;
    // the board's own choices per stretch: which tone, or rest (smoothed at the edges so nothing clicks)
    const on = (u) => { const k = sAt(u), a = S[k].from, b2 = S[k].to ?? dur, v = part.tones[k] === 'rest' ? 0 : 1, prev = part.tones[(k - 1 + ns) % ns] === 'rest' ? 0 : 1;
      return u - a < 0.25 ? prev + (v - prev) * ((u - a) / 0.25) : v; };
    const motion = (t) => { const u = loopT(t);
      if (part.motion === 'pulse') { let dt = 9; for (const p of plucks) { let d = u - p; if (d < 0) d += dur; if (d < dt) dt = d; } return 0.4 + 0.6 * Math.exp(-dt / 0.35); }
      if (part.motion === 'swell') return 0.6 + 0.4 * Math.sin(Math.PI * u / dur) ** 2;
      return 1; };
    const gate = (t) => on(loopT(t)) * motion(t) * clearGate(t);
    timeline.push({ at: enter, board: b.board, job: b.job, line: part.line, what: 'joins' });
    lamps.push({ board: b.board, organ: ORGANS[b.board], job: b.job, enter, echoes: +echoAt(1, i).toFixed(1), lights: part.lights, peak: part.peak, motion: part.motion });
    COPIES.forEach(([shift, dpan], k) => {
      const from = k === 0 ? enter : echoAt(k, i), c = Math.min(88, Math.max(40, center + (b.job === 'bass' && shift < 0 ? 24 : shift)));
      if (k === 1) timeline.push({ at: +from.toFixed(1), board: b.board, job: b.job, what: 'calls its echoes' });
      const near = (pc) => { let m = c - (((c - pc) % 12) + 12) % 12; if (c - m > 6) m += 12; return m; };
      const pick = (t, u = loopT(t)) => { const tn = part.tones[sAt(u)];
        const want = tn === 'tune' ? toneNear(t, melAt(u, b.job === 'echo' ? 1 : 0), c) : near(triad(chordAt(t))[{ root: 0, third: 1, fifth: 2 }[tn] ?? 0]);
        if (safe(want % 12, u)) return want;
        // the box is ringing a note a half-step from the board's tone: slide to the nearest other tone of the chord that is clear
        const alt = triad(chordAt(t)).filter((x) => safe(x, u)).map(near).sort((a, b2) => Math.abs(a - want) - Math.abs(b2 - want))[0];
        return alt ?? want; };
      const v = { board: b.board, job: b.job, deg: 0, center: c, cents, midiAt: pick, gate, pan: Math.max(-1, Math.min(1, pan0 + dpan * 0.4)) };
      const amp = (b.job === 'bass' ? 0.055 : b.job === 'descant' ? 0.025 : b.job === 'lead' ? 0.045 : 0.037) * (k === 0 ? 1 : 0.6);
      list.push({ ...v, kind: part.vowel, from, to: PEAK + 1.2, fade: k === 0 ? 2.5 : 4, amp });
      list.push({ ...v, kind: part.peak.vowel, from: PEAK - 0.6 + i * 0.1 + k * 0.05, to: TOTAL, fade: 10, amp: amp * (part.peak.vowel === 'ah' ? 1.1 : 1) });
    });
  });
  timeline.push({ at: +PEAK.toFixed(1), what: 'the peak: everyone sings together' });
  // the check over one loop with everyone singing
  let clashW = 0, ringW = 0;
  for (let u = 0; u < dur; u += 0.05) { const t = PEAK + 5 + u, h = list.filter((v) => v.from <= t && v.to > t && v.gate(t) > 0.05).map((v) => v.midiAt(t) % 12);
    for (const { pc, w } of ring(loopT(t))) { ringW += w; if (h.some((x) => semi(x, pc))) clashW += w; } }
  const clash = +(100 * clashW / (ringW || 1)).toFixed(1);
  lap(`check: ${clash}% of the box's ringing sound has a hummed tone a half-step from it (0 = nothing sour)`);
  choir(L, R, list, n, chordAt);
  wav(L, R, dir + '/choir.wav');
  lap(`synthesized: ${list.length / 2} voices at the peak`);
  execFileSync(PY, ['-I', '-c', `
import soundfile as sf, numpy as np, sys
a, _ = sf.read(sys.argv[1], dtype='float32'); b, _ = sf.read(sys.argv[2], dtype='float32')
x = int(0.08 * ${RATE}); r = a.copy(); fi = np.linspace(0, 1, x)[:, None]
while len(r) < len(b): r = np.concatenate([r[:-x], r[-x:] * (1 - fi) + a[:x] * fi, a[x:]])
a = r[:len(b)]
f = np.ones(len(a)); k = int(12 * ${RATE}); f[-k:] = np.linspace(1, 0, k); a = a * f[:, None]
ra = np.sqrt((a ** 2).mean()); rb = np.sqrt((b[int(len(b) * 0.75):] ** 2).mean())        # the boards at their loudest sit 4 dB under the box
b = b * (ra / (rb + 1e-9)) * 10 ** (-4 / 20)
m = a + b; m = m / (np.abs(m).max() + 1e-9) * 0.9
sf.write(sys.argv[3], m, ${RATE}, subtype='PCM_16')
`, dir + '/in24k.wav', dir + '/choir.wav', dir + '/along.wav']);
  const concert = { total: TOTAL, loop: dur, peak: +PEAK.toFixed(1), stretches: S.map((s, i) => ({ from: s.from, to: s.to, chord: chords[i] })), plucks, chordFixed, clashPct: clash,
    by: P.by || 'unknown', boards: lamps.map((l) => ({ ...l, line: boards.find((b) => b.board === l.board).part.line, tones: boards.find((b) => b.board === l.board).part.tones,
      fixed: boards.find((b) => b.board === l.board).part.fixed, missing: !!boards.find((b) => b.board === l.board).missing })), timeline: timeline.sort((a, b) => a.at - b.at) };
  fs.writeFileSync(dir + '/concert.json', JSON.stringify(concert, null, 1));
  lap(`done: ${dir}/along.wav, choir.wav, concert.json (the light shows and who sings when)`);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'tune') await tune(args[0], args[1]);
else if (mode === 'stitch') await stitch(args[0], +args[1] || 180);
else if (import.meta.url === `file://${process.argv[1]}`) { console.error('usage: concert.mjs tune <recording> <dir> | stitch <dir> [seconds]'); process.exit(1); }
