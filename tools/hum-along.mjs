// hum-along: music in -> the boards hum along with it, in under a minute.
//   node tools/hum-along.mjs <recording (m4a/wav/mp3)> <out dir>
// 1. hear     basic-pitch (tools/notes-worker.py, 127.0.0.1:8196) turns the recording into notes
// 2. key      Krumhansl key profiles over the notes (weighted by length and loudness)
// 3. Kiro     kiro-cli (agent serenade-voice) chooses the chord under each stretch of the melody, at the recording's own times
// 4. hum      video 3's choir voices (tools/choir-synth.mjs) sing those chords: the boards join one by one humming, then "ah"
// 5. along    the choir alone (choir.wav, for playing live next to the box) and mixed over the recording (along.wav) to judge it
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { choir, wav, triad, BOARDS, RATE } from './choir-synth.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PY = process.env.HUM_PY || process.env.HOME + '/venvs/musicgen/bin/python';
const KIRO = process.env.KIRO_BIN || process.env.HOME + '/.local/bin/kiro-cli';
const [src, out, lenArg] = process.argv.slice(2);   // optional 3rd arg: total seconds (e.g. 240); the recording repeats to fill it
if (!src || !out) { console.error('usage: node tools/hum-along.mjs <recording> <out dir>'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const T0 = Date.now(), lap = (what) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 0. the recording as 16 kHz mono (for the ears) and 24 kHz stereo (for the mix)
execFileSync(PY, ['-c', `
import av, numpy as np, soundfile as sf, sys
def load(p, sr, layout):
    c = av.open(p); r = av.AudioResampler(format='fltp', layout=layout, rate=sr); o = []
    for f in c.decode(audio=0):
        for g in r.resample(f): o.append(g.to_ndarray())
    for g in r.resample(None): o.append(g.to_ndarray())
    return np.concatenate(o, axis=1)
sf.write(sys.argv[2], load(sys.argv[1], 16000, 'mono')[0], 16000, subtype='PCM_16')
sf.write(sys.argv[3], load(sys.argv[1], ${RATE}, 'stereo').T, ${RATE}, subtype='PCM_16')
`, src, out + '/in16k.wav', out + '/in24k.wav']);
lap('recording decoded');

// 1. hear
const heard = await (await fetch('http://127.0.0.1:8196/notes', { method: 'POST', body: JSON.stringify({ path: fs.realpathSync(out + '/in16k.wav') }) })).json();
if (heard.error) throw new Error('notes-worker: ' + heard.error);
const dur = fs.statSync(out + '/in16k.wav').size / 32000;
const notes = heard.notes.filter((n) => n.midi >= 55 && n.midi <= 100 && n.amp >= 0.33);   // the comb's range; low thumps and faint ghosts out
lap(`heard ${notes.length} notes in ${dur.toFixed(1)} s of music`);

// 2. key
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const pc = new Array(12).fill(0); for (const n of notes) pc[n.midi % 12] += (n.end - n.t) * n.amp;
const corr = (p, k) => { const x = pc, y = p.map((_, i) => p[(i - k + 12) % 12]), mx = x.reduce((a, b) => a + b) / 12, my = y.reduce((a, b) => a + b) / 12;
  let s = 0, sx = 0, sy = 0; for (let i = 0; i < 12; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return s / Math.sqrt(sx * sy + 1e-12); };
// a music box comb is tuned to one scale: the key is the scale that leaves the least sound outside it; Krumhansl breaks ties
const total = pc.reduce((a, b) => a + b, 0) || 1;
const outside = (k, mode) => { const sc = (mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((x) => (x + k) % 12); return pc.reduce((a, w, i) => a + (sc.includes(i) ? 0 : w), 0) / total; };
let key = { score: -9 }; for (let k = 0; k < 12; k++) for (const [mode, p] of [['major', MAJ], ['minor', MIN]]) { const r = corr(p, k), o = outside(k, mode), score = r - 4 * o; if (score > key.score) key = { score, r, out: o, tonic: k, mode }; }
const scale = (key.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((s) => (s + key.tonic) % 12);
const qual = key.mode === 'major' ? ['', 'm', 'm', '', '', 'm', 'dim'] : ['m', 'dim', '', 'm', 'm', '', ''];
const CHORDS_OK = scale.map((r, i) => NAMES[r] + qual[i]).filter((c) => !c.endsWith('dim'));
const keyName = `${NAMES[key.tonic]} ${key.mode}`;
lap(`key ${keyName} (profile fit ${key.r.toFixed(2)}, ${Math.round(key.out * 100)}% of the sound outside the scale); chords allowed: ${CHORDS_OK.join(' ')}`);

// 3. Kiro chooses the chords, at the recording's own times
const mel = notes.filter((n) => scale.includes(n.midi % 12)).map((n) => `${n.t.toFixed(2)}s:${NAMES[n.midi % 12]}${Math.floor(n.midi / 12) - 1}`).join(' ');
const ask = `You harmonise a music box for a choir of seven old computer boards that will hum along with it. Key: ${keyName}. `
  + `The music box melody as heard from a real recording (seconds from the start, the recording is ${dur.toFixed(1)} s long): ${mel}. `
  + `Choose the chord under the melody, changing where the harmony changes (about every 1 to 2.5 s), starting each chord exactly on one of the note times above. `
  + `Use only these chords: ${CHORDS_OK.join(', ')}. Make it a gentle lullaby. Output ONLY JSON: {"chords": [[start_seconds, "chord"], ...]} starting at 0.`;
let chords = null, by = 'kiro';
const kiroOut = await new Promise((resolve) => {
  const p = spawn(KIRO, ['chat', '--no-interactive', '--agent', 'serenade-voice'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'] });
  let s = ''; const t = setTimeout(() => { p.kill('SIGKILL'); resolve(''); }, 40000);
  p.stdout.on('data', (d) => (s += d)); p.on('close', () => { clearTimeout(t); resolve(s); }); p.on('error', () => resolve('')); p.stdin.end(ask);
});
try { const j = JSON.parse(kiroOut.slice(kiroOut.indexOf('{'), kiroOut.lastIndexOf('}') + 1)); chords = j.chords.filter((c) => CHORDS_OK.includes(c[1])).map(([t, c]) => [+t, c]).sort((a, b) => a[0] - b[0]); if (!chords.length) chords = null; } catch {}
if (!chords) {                                                     // Kiro did not answer: best-fitting chord per 2 s, said out loud in the log
  by = 'fallback'; chords = [];
  for (let t = 0; t < dur; t += 2) { const w = new Array(12).fill(0); for (const n of notes) if (n.t >= t && n.t < t + 2) w[n.midi % 12] += n.amp;
    let best = CHORDS_OK[0], bs = -1; for (const c of CHORDS_OK) { const s = triad(c).reduce((a, p) => a + w[p], 0); if (s > bs) { bs = s; best = c; } } chords.push([t, best]); }
}
chords[0][0] = 0;
const chordAt = (t) => { const u = t % dur; let c = chords[0][1]; for (const [s, n] of chords) if (u >= s) c = n; return c; };
lap(`chords by ${by}: ${chords.map(([t, c]) => `${t}s ${c}`).join(', ')}`);

// 4. the hum. Short (just the recording): the boards join one by one humming, then all sing "ah" from just past the middle.
//    Long (total > recording, the recording repeats): the box alone for one pass, the boards join one by one humming,
//    all hum, then "ah" together, then humming and "ah" take turns, ending on "ah" with a fade.
const TOTAL = Math.max(dur, +lenArg || 0), loops = Math.ceil(TOTAL / dur);
const n = Math.ceil(TOTAL * RATE), L = new Float32Array(n), R = new Float32Array(n), list = [];
if (TOTAL <= dur + 0.01) {
  const join = Math.min(1.6, (dur * 0.3) / 7), ah0 = dur * 0.55;
  BOARDS.forEach(([board, deg, center, pan], i) => {
    list.push({ board, kind: 'hum', deg, center, pan, from: 0.3 + i * join, to: ah0 + 1.2, amp: board === 6 ? 0.05 : 0.04, fade: Math.min(2, dur / 8) });
    list.push({ board, kind: 'ah', deg, center, pan, from: ah0 - 0.6 + i * 0.12, to: dur, amp: board === 6 ? 0.06 : 0.055, fade: Math.min(2.2, dur / 8) });
  });
} else {
  const j0 = dur, join = 3, sections = [];                     // [kind, from, to]: after everyone has joined, take turns
  const allIn = j0 + 7 * join, f = (x) => allIn + (TOTAL - allIn) * x;
  sections.push(['hum', allIn, f(0.18)], ['ah', f(0.18), f(0.42)], ['hum', f(0.42), f(0.56)], ['ah', f(0.56), f(0.74)], ['hum', f(0.74), f(0.84)], ['ah', f(0.84), TOTAL - 0.5]);
  BOARDS.forEach(([board, deg, center, pan], i) => {
    const amp = (k) => (k === 'ah' ? (board === 6 ? 0.06 : 0.055) : (board === 6 ? 0.05 : 0.04));
    list.push({ board, kind: 'hum', deg, center, pan, from: j0 + i * join, to: allIn + 1.2, amp: amp('hum'), fade: 2 });
    for (const [k, a, b] of sections) list.push({ board, kind: k, deg, center, pan, from: a - 0.6 + i * 0.12, to: b + 1.2, amp: amp(k), fade: k === 'ah' && b > TOTAL - 1 ? 6 : 2.2 });
  });
}
choir(L, R, list, n, chordAt);
wav(L, R, out + '/choir.wav');
lap('choir synthesized (choir.wav)');

// 5. along: the choir over the recording
execFileSync(PY, ['-c', `
import soundfile as sf, numpy as np, sys
a, _ = sf.read(sys.argv[1], dtype='float32'); b, _ = sf.read(sys.argv[2], dtype='float32')
if len(b) > len(a) + 100:                                   # the recording repeats under a long choir, 80 ms crossfades at the seams
    x = int(0.08 * ${RATE}); r = a.copy(); fi = np.linspace(0, 1, x)[:, None]
    while len(r) < len(b): r = np.concatenate([r[:-x], r[-x:] * (1 - fi) + a[:x] * fi, a[x:]])
    a = r[:len(b)]
n = max(len(a), len(b))
a = np.pad(a, ((0, n - len(a)), (0, 0))); b = np.pad(b, ((0, n - len(b)), (0, 0)))
a = a / (np.abs(a).max() + 1e-9) * 0.75; m = a + b * 0.7; m = m / (np.abs(m).max() + 1e-9) * 0.9
sf.write(sys.argv[3], m, ${RATE}, subtype='PCM_16')
`, out + '/in24k.wav', out + '/choir.wav', out + '/along.wav']);
fs.writeFileSync(out + '/plan.json', JSON.stringify({ src, seconds: +dur.toFixed(2), total: +TOTAL.toFixed(1), loops, key: keyName, keyFit: +key.r.toFixed(3), chordsBy: by, chords, notes: notes.length, voices: list }, null, 1));
lap(`done: ${out}/along.wav (box + boards), ${out}/choir.wav (boards only), plan.json`);
