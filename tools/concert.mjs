// concert: Kiro gives each of the six boards its own job, and the boards build a growing hum-along on the music box.
//   node tools/concert.mjs <recording (m4a/wav/mp3)> <out dir> [total seconds, default 180]
// 1. hear     basic-pitch (tools/notes-worker.py, 127.0.0.1:8196): the recording -> notes
// 2. key+beat the scale that leaves least sound outside it (Krumhansl breaks ties); the beat that best explains the gaps between notes
// 3. Kiro     kiro-cli (agent serenade-voice) chooses the chords AND gives each board a job, its entry order and one line it says
// 4. concert  the box alone; the boards come in one by one, each doing its job; then each board calls in echoes of itself
//             (octaves, spread wide) so the hum keeps growing to ~36 voices, turns to "ah" at the top, and fades with the box
// 5. out      choir.wav (boards only) and along.wav (box looping under them), plan.json (jobs, lines, who sings when)
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { choir, wav, triad, RATE } from './choir-synth.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PY = process.env.HUM_PY || process.env.HOME + '/venvs/musicgen/bin/python';
const KIRO = process.env.KIRO_BIN || process.env.HOME + '/.local/bin/kiro-cli';
const [src, out, lenArg] = process.argv.slice(2);
if (!src || !out) { console.error('usage: node tools/concert.mjs <recording> <out dir> [seconds]'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const T0 = Date.now(), lap = (what) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 0. decode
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
const notes = heard.notes.filter((n) => n.midi >= 55 && n.midi <= 100 && n.amp >= 0.33);
lap(`heard ${notes.length} notes in ${dur.toFixed(1)} s`);

// 2. key and beat
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const pc = new Array(12).fill(0); for (const n of notes) pc[n.midi % 12] += (n.end - n.t) * n.amp;
const total = pc.reduce((a, b) => a + b, 0) || 1;
const corr = (p, k) => { const x = pc, y = p.map((_, i) => p[(i - k + 12) % 12]), mx = x.reduce((a, b) => a + b) / 12, my = y.reduce((a, b) => a + b) / 12;
  let s = 0, sx = 0, sy = 0; for (let i = 0; i < 12; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return s / Math.sqrt(sx * sy + 1e-12); };
const outside = (k, mode) => { const sc = (mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((x) => (x + k) % 12); return pc.reduce((a, w, i) => a + (sc.includes(i) ? 0 : w), 0) / total; };
let key = { score: -9 }; for (let k = 0; k < 12; k++) for (const [mode, p] of [['major', MAJ], ['minor', MIN]]) { const r = corr(p, k), o = outside(k, mode), score = r - 4 * o; if (score > key.score) key = { score, r, tonic: k, mode }; }
const scale = (key.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((s) => (s + key.tonic) % 12);
const qual = key.mode === 'major' ? ['', 'm', 'm', '', '', 'm', 'dim'] : ['m', 'dim', '', 'm', 'm', '', ''];
const CHORDS_OK = scale.map((r, i) => NAMES[r] + qual[i]).filter((c) => !c.endsWith('dim'));
const keyName = `${NAMES[key.tonic]} ${key.mode}`;
const onsets = [...new Set(notes.map((n) => Math.round(n.t * 50) / 50))].sort((a, b) => a - b);
const diffs = []; for (let i = 0; i < onsets.length; i++) for (let j = i + 1; j < onsets.length && onsets[j] - onsets[i] < 4; j++) diffs.push(onsets[j] - onsets[i]);
let bp = { s: -1, p: 0.6 };
for (let p = 0.3; p <= 1.0; p += 0.005) { let s = 0; for (const d of diffs) { const k = Math.round(d / (p / 2)); if (k < 1) continue; const e = (d - k * p / 2) / (p * 0.06); s += Math.exp(-e * e) / Math.sqrt(k); } if (s > bp.s) bp = { s, p }; }
const beat = bp.p, anchor = onsets[0] || 0;
// the box's melody as one line: at each onset, the highest in-scale note
const mel = []; for (const t of onsets) { const top = notes.filter((n) => Math.abs(n.t - t) < 0.03 && scale.includes(n.midi % 12)).sort((a, b) => b.midi - a.midi)[0]; if (top) mel.push([top.t, top.midi]); }
lap(`key ${keyName}, beat ${(beat * 1000).toFixed(0)} ms (${Math.round(60 / beat)} bpm), melody ${mel.length} notes`);

// 3. Kiro: chords + jobs
const ORGANS = { 1: 'lights (the boss, board 1)', 2: 'heart', 3: 'light', 4: 'voice', 5: 'eyes', 6: 'ears' };
const JOBS = {
  melody: 'hums the music box tune itself',
  echo: 'sings the tune back one beat late, on "oo"',
  bass: 'a deep hum on the root, pulsing on every beat like a heartbeat',
  third: 'holds the warm middle of each chord (the third)',
  fifth: 'holds the open fifth of each chord',
  descant: 'a high soft "ah" floating above everything',
};
const ask = `Six old Intel Galileo boards, brought back to life, will give a concert humming along with a real music box. You are their conductor. `
  + `Key: ${keyName}. The box's melody (seconds from the start, it loops every ${dur.toFixed(1)} s): ${mel.map(([t, m]) => `${t.toFixed(2)}s:${NAMES[m % 12]}${Math.floor(m / 12) - 1}`).join(' ')}. `
  + `1) Choose the chord under the melody (about every 1 to 2.5 s, each starting on one of the note times), only from: ${CHORDS_OK.join(', ')}. A gentle lullaby. `
  + `2) Give each board exactly one different job from this list: ${Object.entries(JOBS).map(([k, v]) => `${k} (${v})`).join('; ')}. The boards: ${Object.entries(ORGANS).map(([b, o]) => `board ${b} = ${o}`).join(', ')}. Match each job to the board's nature. `
  + `3) Choose the order they come in, one by one (the concert grows from one hum to all of them). `
  + `4) For each board, one short line (under 12 words) it says as it joins, in its own voice. `
  + `Output ONLY JSON: {"chords": [[start_seconds, "chord"], ...], "boards": [{"board": 1, "job": "bass", "line": "..."}, ...] in entry order}`;
let plan = null, by = 'kiro';
const kiroOut = await new Promise((resolve) => {
  const p = spawn(KIRO, ['chat', '--no-interactive', '--agent', 'serenade-voice'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'] });
  let s = ''; const t = setTimeout(() => { p.kill('SIGKILL'); resolve(''); }, 60000);
  p.stdout.on('data', (d) => (s += d)); p.on('close', () => { clearTimeout(t); resolve(s); }); p.on('error', () => resolve('')); p.stdin.end(ask);
});
try {
  const j = JSON.parse(kiroOut.slice(kiroOut.indexOf('{'), kiroOut.lastIndexOf('}') + 1).replace(/\x1b\[[0-9;]*m/g, ''));
  const chords = j.chords.filter((c) => CHORDS_OK.includes(c[1])).map(([t, c]) => [+t, c]).sort((a, b) => a[0] - b[0]);
  const seenB = new Set(), seenJ = new Set();
  const boards = j.boards.filter((b) => ORGANS[b.board] && JOBS[b.job] && !seenB.has(b.board) && !seenJ.has(b.job) && seenB.add(b.board) && seenJ.add(b.job));
  if (chords.length && boards.length === 6) plan = { chords, boards };
} catch {}
if (!plan) {                                     // Kiro did not answer in time: say so, and use the plain plan
  by = 'fallback';
  const chords = []; for (let t = 0; t < dur; t += 2) { const w = new Array(12).fill(0); for (const n of notes) if (n.t >= t && n.t < t + 2) w[n.midi % 12] += n.amp;
    let best = CHORDS_OK[0], bs = -1; for (const c of CHORDS_OK) { const s = triad(c).reduce((a, p) => a + w[p], 0); if (s > bs) { bs = s; best = c; } } chords.push([t, best]); }
  plan = { chords, boards: [[2, 'bass'], [4, 'melody'], [3, 'third'], [5, 'fifth'], [6, 'echo'], [1, 'descant']].map(([board, job]) => ({ board, job, line: '' })) };
}
const chords = plan.chords; chords[0][0] = 0;
const chordAt = (t) => { const u = ((t % dur) + dur) % dur; let c = chords[0][1]; for (const [s, n] of chords) if (u >= s) c = n; return c; };
const tuneAt = (t) => { const u = ((t % dur) + dur) % dur; let m = null; for (const [s, x] of mel) if (u >= s) m = x; return m ?? (mel.length ? mel[mel.length - 1][1] : null); };
lap(`plan by ${by}: chords ${chords.map(([t, c]) => `${t}s ${c}`).join(', ')}`);
for (const b of plan.boards) lap(`  board ${b.board} (${ORGANS[b.board]}): ${b.job}${b.line ? ` - "${b.line}"` : ''}`);

// 4. the concert
const TOTAL = Math.max(dur, +lenArg || 180), n = Math.ceil(TOTAL * RATE), L = new Float32Array(n), R = new Float32Array(n), list = [];
const pulse = (t) => { const ph = ((t - anchor) % beat + beat) % beat; return 0.35 + 0.65 * Math.exp(-ph / (beat * 0.45)); };
const swell = (t) => 0.7 + 0.3 * Math.sin(2 * Math.PI * (t - anchor) / (beat * 12));
const SPEC = {                                    // job -> how it sounds: [kind, centre midi, deg | 'tune' | 'echo', gate, base amp]
  melody: ['hum', 71, 'tune', null, 0.05], echo: ['oo', 66, 'echo', null, 0.045], bass: ['hum', 43, 0, pulse, 0.06],
  third: ['hum', 62, 1, null, 0.04], fifth: ['hum', 67, 2, null, 0.04], descant: ['ah', 83, 1, swell, 0.03],
};
const BOX_ALONE = Math.min(8, dur), JOIN = 10, allIn = BOX_ALONE + 6 * JOIN;                 // one board every 10 s
const AH = TOTAL * 0.72, END = TOTAL;                                                          // the top: everyone turns to "ah"
const COPIES = [[0, 0, 0], [12, 0.35, 0.02], [-12, -0.35, 0.04], [7, 0.6, 0.03], [12, -0.7, 0.05], [-12, 0.8, 0.06]];    // echoes: [octave shift, pan, delay s]
const echoAt = (k, i) => allIn + 4 + (k - 1) * ((AH - allIn - 4) / (COPIES.length - 1)) + i * 1.3;   // each round of echoes spread to the top
const timeline = [];
plan.boards.forEach((b, i) => {
  const [kind, center, deg, gate, amp] = SPEC[b.job], pan0 = [-0.15, 0.15, -0.45, 0.45, -0.75, 0.75][i];
  timeline.push({ at: BOX_ALONE + i * JOIN, board: b.board, job: b.job, line: b.line, what: 'joins' });
  COPIES.forEach(([shift, dpan, delay], k) => {
    const from = k === 0 ? BOX_ALONE + i * JOIN : echoAt(k, i);
    if (k === 1) timeline.push({ at: +from.toFixed(1), board: b.board, job: b.job, what: 'calls its echoes' });
    const c = Math.min(92, Math.max(38, center + (b.job === 'bass' && shift < 0 ? 12 : shift)));
    const v = { board: b.board, job: b.job, deg: typeof deg === 'number' ? deg : 0, center: c, pan: Math.max(-1, Math.min(1, pan0 + dpan * (pan0 < 0 ? -1 : 1) * 0.5)),
      amp: amp * (k === 0 ? 1 : 0.7), gate };
    if (deg === 'tune') v.midiAt = (t) => tuneAt(t - delay);
    if (deg === 'echo') v.midiAt = (t) => tuneAt(t - beat - delay);
    const ahKind = b.job === 'echo' ? 'oo' : 'ah';
    list.push({ ...v, kind, from, to: AH + 1.2, fade: k === 0 ? 2.5 : 4 });
    list.push({ ...v, kind: ahKind, from: AH - 0.6 + i * 0.1 + k * 0.05, to: END, fade: 10, amp: v.amp * (ahKind === 'ah' ? 1.15 : 1) });
  });
});
timeline.push({ at: +AH.toFixed(1), what: 'everyone turns to "ah"' });
choir(L, R, list, n, chordAt);
wav(L, R, out + '/choir.wav');
lap(`concert synthesized: ${list.length / 2} voices at the top (choir.wav)`);

// 5. the box looping under it, fading with the boards
execFileSync(PY, ['-c', `
import soundfile as sf, numpy as np, sys
a, _ = sf.read(sys.argv[1], dtype='float32'); b, _ = sf.read(sys.argv[2], dtype='float32')
x = int(0.08 * ${RATE}); r = a.copy(); fi = np.linspace(0, 1, x)[:, None]
while len(r) < len(b): r = np.concatenate([r[:-x], r[-x:] * (1 - fi) + a[:x] * fi, a[x:]])
a = r[:len(b)]
f = np.ones(len(a)); k = int(12 * ${RATE}); f[-k:] = np.linspace(1, 0, k); a = a * f[:, None]
a = a / (np.abs(a).max() + 1e-9) * 0.7; m = a + b * 0.8; m = m / (np.abs(m).max() + 1e-9) * 0.9
sf.write(sys.argv[3], m, ${RATE}, subtype='PCM_16')
`, out + '/in24k.wav', out + '/choir.wav', out + '/along.wav']);
fs.writeFileSync(out + '/plan.json', JSON.stringify({ src, seconds: +dur.toFixed(2), total: TOTAL, key: keyName, beatMs: Math.round(beat * 1000), planBy: by,
  chords, boards: plan.boards.map((b) => ({ ...b, organ: ORGANS[b.board], does: JOBS[b.job] })), timeline: timeline.sort((a, b) => a.at - b.at), voicesAtTop: list.length / 2 }, null, 1));
lap(`done: ${out}/along.wav (box + boards), ${out}/choir.wav (boards only), plan.json`);
