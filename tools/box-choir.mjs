// The boards hum together — on the owner's REAL music box tune (audio.m4a), not the made-up waltz.
// Notes: Spotify basic-pitch transcribed the recording (F# major); chords: chosen by Kiro (kiro-cli, agent serenade-voice).
// Synth: the music-box tine and the boards' choir from video 3 (tools/waltz-choir.mjs <- kiro-pitches/render.mjs), unchanged;
// only the score is new: the real tune's notes at their recorded times, looped steadily, and Kiro's chords under the choir.
//   node tools/box-choir.mjs <melody.json [[t, midi, amp]]> <chords.json {chords:[[t,"C#"],...]}> <out.wav> [loop seconds]
import fs from 'node:fs';
const RATE = 24000;
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
function tine(L, R, t0, freq, vel, cut, gain) {
  const parts = [[1, 1, 1.7], [2.0, 0.22, 0.6], [5.4, 0.1, 0.16], [8.9, 0.04, 0.07]];
  const n = Math.round(Math.min(2.4, cut - t0) * RATE), o = Math.round(t0 * RATE);
  for (let i = 0; i < n; i++) { const t = i / RATE; let s = 0;
    for (const [r, a, d] of parts) s += a * Math.sin(2 * Math.PI * freq * r * t) * Math.exp(-t / d);
    s *= Math.min(1, t / 0.003) * vel * gain; const rem = cut - (t0 + t); if (rem < 0.03) s *= Math.max(0, rem / 0.03);
    if (o + i < L.length) { L[o + i] += s; R[o + i] += s; } }
}
const VOW = { hum: [[300, 1, 90], [870, 0.35, 120], [2250, 0.08, 200]], ah: [[700, 1, 110], [1220, 0.6, 130], [2600, 0.2, 220]] };
const hsh = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function wav(L, R, file) {
  let pk = 1e-9; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.89 / pk, n = L.length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const fade = Math.min(1, i / (0.05 * RATE), (n - i) / (2.5 * RATE)); b.writeInt16LE(Math.round(L[i] * g * fade * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * g * fade * 32767), 46 + i * 4); }
  fs.writeFileSync(file, b);
}

const [melFile, chordFile, outFile] = process.argv.slice(2), LOOP = +(process.argv[5] || 10.3);
const MEL = JSON.parse(fs.readFileSync(melFile, 'utf8'));
const CHORDS = JSON.parse(fs.readFileSync(chordFile, 'utf8')).chords;
const PC = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const triad = (name) => { const minor = name.endsWith('m'), r = PC[minor ? name.slice(0, -1) : name]; return [r, (r + (minor ? 3 : 4)) % 12, (r + 7) % 12]; };
const chordAt = (t) => { const u = ((t % LOOP) + LOOP) % LOOP; let c = CHORDS[0][1]; for (const [s, n] of CHORDS) if (u >= s) c = n; return c; };

// the music box: the real tune's notes, steady, looped; a soft low tine on each chord root (like the box's own comb bass)
function box(L, R, total, gain) {
  for (let k = 0; k * LOOP < total; k++) {
    for (const [t, m, a] of MEL) { const t0 = k * LOOP + t; if (t0 < total) tine(L, R, t0, 440 * 2 ** ((m - 69) / 12), 0.25 + 0.5 * a, total + 3, 0.42 * gain); }
    for (const [s, n] of CHORDS) { const t0 = k * LOOP + s; if (t0 < total) tine(L, R, t0, 440 * 2 ** ((triad(n)[0] + 48 - 69) / 12), 0.3, total + 3, 0.42 * gain); }
  }
}
// the boards' choir: video 3's voice, each board on one chord tone (root/third/fifth) near its own pitch centre
function choir(L, R, list, n) {
  list.forEach((c, vi) => {
    const t0 = c.from, t1 = c.to, o0 = Math.max(0, Math.round(t0 * RATE)), o1 = Math.min(n, Math.round(t1 * RATE)), fade = c.fade ?? 2;
    const a = ((c.pan ?? 0) + 1) * Math.PI / 4, gl = Math.cos(a), gr = Math.sin(a), amp = c.amp ?? (c.kind === 'ah' ? 0.06 : 0.045);
    const det = 1 + (hsh(vi + 1) - 0.5) * 0.008, vph = hsh(vi + 7) * Math.PI * 2, vrate = 4.6 + hsh(vi + 3) * 0.9;
    let ph = 0, f0 = 0, tgt = 0, amps = [], lp = 0;
    for (let i = o0; i < o1; i++) { const t = i / RATE;
      if ((i - o0) % 256 === 0) { const pc = triad(chordAt(t))[c.deg];
        let m = c.center - (((c.center - pc) % 12) + 12) % 12; if (c.center - m > 6) m += 12;
        tgt = 440 * 2 ** ((m - 69) / 12) * det; if (!f0) f0 = tgt;
        const nh = Math.max(1, Math.min(24, Math.floor(9000 / f0))); amps = []; let ss = 0;
        for (let k = 1; k <= nh; k++) { let g = 0.04; for (const [Fq, w, bw] of VOW[c.kind]) g += w / (1 + ((k * f0 - Fq) / bw) ** 2); const v = g / k; amps.push(v); ss += v * v; }
        const nm = 1 / Math.sqrt(ss); amps = amps.map(v => v * nm); }
      f0 += (tgt - f0) * 0.0006;
      const env = Math.min(1, (t - t0) / fade) * Math.min(1, (t1 - t) / fade), fv = f0 * (1 + 0.006 * Math.sin(2 * Math.PI * vrate * t + vph) * Math.min(1, (t - t0) / 1.2));
      ph = (ph + fv / RATE) % 1; let s = 0; for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(2 * Math.PI * (k + 1) * ph);
      lp += (rnd() - lp) * 0.08; s = (s + lp * 0.12) * amp * env;
      L[i] += s * gl * 1.3; R[i] += s * gr * 1.3;
    }
  });
}
// the seven boards, as in video 3: [board, deg, center, pan]
const BOARDS = [[3, 0, 57, 0], [2, 2, 64, -0.24], [4, 1, 72, 0.24], [1, 0, 69, -0.38], [5, 2, 76, 0.38], [0, 1, 60, -0.53], [6, 0, 45, 0.53]];
// the box alone for one loop, the boards join one by one humming, then all sing "ah" together; steady the whole way
const T = 8 * LOOP + 3, j0 = LOOP, ah0 = j0 + 3 * LOOP, n = Math.ceil(T * RATE), L = new Float32Array(n), R = new Float32Array(n);
box(L, R, T - 3, 0.8);
const list = [];
BOARDS.forEach(([board, deg, center, pan], i) => {
  list.push({ board, kind: 'hum', deg, center, pan, from: j0 + i * 1.6, to: ah0 + 1.2, amp: board === 6 ? 0.05 : 0.04, fade: 2 });
  list.push({ board, kind: 'ah', deg, center, pan, from: ah0 - 0.6 + i * 0.25, to: T - 0.5, amp: board === 6 ? 0.06 : 0.055, fade: 2.2 });
});
choir(L, R, list, n);
wav(L, R, outFile);
console.log('wrote', outFile, T.toFixed(1) + ' s');
