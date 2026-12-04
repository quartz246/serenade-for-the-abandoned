// The waltz and the boards humming together from video 3, at a steady tempo (no run-down), as wav files for /play/.
// Synth code copied verbatim from ~/kaggle/kiro-pitches/render.mjs (music box synth + choir); only the schedule is new.
//   node tools/waltz-choir.mjs OUT_DIR
import fs from 'node:fs';
const RATE = 24000, FPS = 30;
// ---------- music box synth ----------
const N = s => { const m = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }; const r = /^([A-G])(#|b)?(\d)$/.exec(s); return 12 * (+r[3] + 1) + m[r[1]] + (r[2] === '#' ? 1 : r[2] === 'b' ? -1 : 0); };
// an original 16-bar waltz in A minor: [note, beats]
const MEL = [['E5',2],['A4',1], ['C5',1],['B4',1],['A4',1], ['G#4',2],['E4',1], ['A4',3],
             ['E5',2],['F5',1], ['E5',1],['D5',1],['C5',1], ['B4',2],['G#4',1], ['A4',3],
             ['C5',2],['D5',1], ['E5',1],['G5',1],['E5',1], ['D5',2],['B4',1], ['C5',3],
             ['A5',2],['G5',1], ['F5',1],['E5',1],['D5',1], ['E5',1],['D5',1],['B4',1], ['A4',3]];
const HAR = ['Am','Am','E','Am','Am','Dm','E','Am','C','C','G','C','F','Dm','E','Am'];
const CH = { Am: ['A2', 'C4', 'E4'], E: ['E2', 'B3', 'G#4'], Dm: ['D3', 'F4', 'A4'], C: ['C3', 'E4', 'G4'], G: ['G2', 'B3', 'D4'], F: ['F2', 'A3', 'C4'] };
const NOTES = []; { let b = 0; for (const [n, d] of MEL) { NOTES.push({ b, m: N(n), v: 0.55 }); b += d; }
  HAR.forEach((h, i) => { const [bass, a, c] = CH[h]; NOTES.push({ b: i * 3, m: N(bass) + 12, v: 0.3 }); NOTES.push({ b: i * 3 + 1, m: N(a), v: 0.16 }, { b: i * 3 + 1, m: N(c), v: 0.13 }); NOTES.push({ b: i * 3 + 2, m: N(a), v: 0.14 }, { b: i * 3 + 2, m: N(c), v: 0.11 }); }); }
NOTES.sort((x, y) => x.b - y.b);
const LOOP = 48, BEAT = 0.42;
function tine(L, R, t0, freq, vel, cut, gain) {
  const parts = [[1, 1, 1.7], [2.0, 0.22, 0.6], [5.4, 0.1, 0.16], [8.9, 0.04, 0.07]];
  const n = Math.round(Math.min(2.4, cut - t0) * RATE), o = Math.round(t0 * RATE);
  for (let i = 0; i < n; i++) { const t = i / RATE; let s = 0;
    for (const [r, a, d] of parts) s += a * Math.sin(2 * Math.PI * freq * r * t) * Math.exp(-t / d);
    s *= Math.min(1, t / 0.003) * vel * gain; const rem = cut - (t0 + t); if (rem < 0.03) s *= Math.max(0, rem / 0.03);
    if (o + i < L.length) { L[o + i] += s; R[o + i] += s; } }
}
function music(L, R, segs, total) {
  const phase = new Float32Array(Math.ceil(total * FPS) + 1), on = new Uint8Array(phase.length);
  let m = 0; const dt = 1 / 1000;
  for (const sg of segs) {
    const rate = t => { let r = sg.rate; if (sg.rate1 != null) { const u = sg.ramp ? Math.min(1, (t - sg.t0) / sg.ramp) : (t - sg.t0) / (sg.t1 - sg.t0); r = sg.rate + (sg.rate1 - sg.rate) * u; }
      return r * (1 + 0.014 * Math.sin(2 * Math.PI * 0.31 * t) + 0.007 * Math.sin(2 * Math.PI * 1.7 * t)); };
    for (let t = sg.t0; t < sg.t1; t += dt) {
      const r = rate(t), m2 = m + r * dt / BEAT;
      for (const nt of NOTES) { const k0 = Math.floor((m - nt.b) / LOOP), k1 = Math.floor((m2 - nt.b) / LOOP);
        if (k1 > k0 || (m === 0 && nt.b === 0 && t === sg.t0)) tine(L, R, t, 440 * 2 ** ((nt.m - 69) / 12) * Math.pow(r / 0.9, 0.3), nt.v, sg.cut ?? total + 3, 0.42 * (sg.gain ?? 1)); }
      m = m2; const f = Math.round(t * FPS); if (f < phase.length) { phase[f] = m; on[f] = 1; }
    }
  }
  for (let f = 1; f < phase.length; f++) if (!on[f] && phase[f] === 0) phase[f] = phase[f - 1];
  return { phase, on };
}
// ---------- sfx ----------
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
function sfx(L, R, type, t0, o2 = {}) {
  const add = (i, s, p = 0) => { if (i >= 0 && i < L.length) { L[i] += s * (1 - p) ; R[i] += s * (1 + p); } };
  const o = Math.round(t0 * RATE);
  if (type === 'click') { for (let i = 0; i < 0.09 * RATE; i++) { const t = i / RATE; add(o + i, (rnd() * 0.5 * Math.exp(-t / 0.006) + 0.6 * Math.sin(2 * Math.PI * 140 * t) * Math.exp(-t / 0.03)) * 0.5); } }
  if (type === 'zap') { let lp = 0; for (let i = 0; i < 0.6 * RATE; i++) { const t = i / RATE; lp += (rnd() - lp) * 0.3; const crack = Math.random() < 0.004 ? rnd() * 3 : 0;
    add(o + i, (lp * 0.6 + crack * 0.3 + 0.35 * Math.sign(Math.sin(2 * Math.PI * 60 * t))) * Math.exp(-t / 0.18) * 0.32); } }
  if (type === 'hum') { for (let i = 0; i < 6 * RATE; i++) { const t = i / RATE; const env = Math.min(1, t / 2.5) * Math.min(1, (6 - t) / 2);
    add(o + i, (Math.sin(2 * Math.PI * 55 * t) * 0.5 + Math.sin(2 * Math.PI * 110.6 * t) * 0.25 + Math.sin(2 * Math.PI * 164.2 * t) * 0.1) * env * 0.09); } }
  if (type === 'chime') { for (let i = 0; i < 2.5 * RATE; i++) { const t = i / RATE; add(o + i, (Math.sin(2 * Math.PI * 1318 * t) + 0.5 * Math.sin(2 * Math.PI * 1327 * t) + 0.3 * Math.sin(2 * Math.PI * 3530 * t) * Math.exp(-t / 0.3)) * Math.exp(-t / 0.9) * 0.08, -0.3); } }
  if (type === 'wake') { const f = o2.freq || 440, p = o2.pan || 0; for (let i = 0; i < 3.2 * RATE; i++) { const t = i / RATE, env = Math.min(1, t / 0.35) * Math.exp(-t / 1.1);
    add(o + i, (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * 2.001 * f * t) + 0.08 * Math.sin(2 * Math.PI * 3.003 * f * t)) * env * 0.055, p); } }
  if (type === 'wind') { for (let c = 0; c < 9; c++) { const ci = o + Math.round(c * 0.11 * RATE); for (let i = 0; i < 0.03 * RATE; i++) { const t = i / RATE; add(ci + i, (rnd() * Math.exp(-t / 0.004) * 0.5 + 0.4 * Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t / 0.006)) * 0.45); } } }
}

// ---------- choir: boards hum / sing chord tones over the waltz ----------
const TRI = { Am: [9, 0, 4], E: [4, 8, 11], Dm: [2, 5, 9], C: [0, 4, 7], G: [7, 11, 2], F: [5, 9, 0] };   // pitch classes root, third, fifth
const VOW = { hum: [[300, 1, 90], [870, 0.35, 120], [2250, 0.08, 200]], ah: [[700, 1, 110], [1220, 0.6, 130], [2600, 0.2, 220]] };
const hsh = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function choir(L, R, list, at, mus, total, n) {
  const F = mus.phase.length, sing = Array.from({ length: Math.ceil(total * FPS) }, () => new Array(7).fill(0));
  const rf = new Float32Array(F); let last = 1;
  for (let f = 0; f < F; f++) { if (f < F - 1 && mus.on[f] && mus.on[f + 1]) { const r = (mus.phase[f + 1] - mus.phase[f]) * FPS * BEAT; if (r > 0.02) last = Math.pow(r / 0.9, 0.3); } rf[f] = last; }
  list.forEach((c, vi) => {
    const t0 = at(c.from), t1 = at(c.to), o0 = Math.max(0, Math.round(t0 * RATE)), o1 = Math.min(n, Math.round(t1 * RATE)), fade = c.fade ?? 2;
    const a = ((c.pan ?? 0) + 1) * Math.PI / 4, gl = Math.cos(a), gr = Math.sin(a), amp = c.amp ?? (c.kind === 'ah' ? 0.06 : 0.045);
    const det = 1 + (hsh(vi + 1) - 0.5) * 0.008, vph = hsh(vi + 7) * Math.PI * 2, vrate = 4.6 + hsh(vi + 3) * 0.9;
    let ph = 0, f0 = 0, tgt = 0, amps = [], lp = 0;
    for (let i = o0; i < o1; i++) { const t = i / RATE;
      if ((i - o0) % 256 === 0) { const fr = Math.min(F - 1, Math.round(t * FPS)), bar = Math.floor(mus.phase[fr] / 3) % 16, pc = TRI[HAR[(bar + 16) % 16]][c.deg];
        let m = c.center - (((c.center - pc) % 12) + 12) % 12; if (c.center - m > 6) m += 12;
        tgt = 440 * 2 ** ((m - 69) / 12) * rf[fr] * det; if (!f0) f0 = tgt;
        const nh = Math.max(1, Math.min(24, Math.floor(9000 / f0))); amps = []; let ss = 0;
        for (let k = 1; k <= nh; k++) { let g = 0.04; for (const [Fq, w, bw] of VOW[c.kind]) g += w / (1 + ((k * f0 - Fq) / bw) ** 2); const v = g / k; amps.push(v); ss += v * v; }
        const nm = 1 / Math.sqrt(ss); amps = amps.map(v => v * nm); }
      f0 += (tgt - f0) * 0.0006;                                   // ~80 ms glide at 24 kHz
      const env = Math.min(1, (t - t0) / fade) * Math.min(1, (t1 - t) / fade), fv = f0 * (1 + 0.006 * Math.sin(2 * Math.PI * vrate * t + vph) * Math.min(1, (t - t0) / 1.2));
      ph = (ph + fv / RATE) % 1; let s = 0; for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(2 * Math.PI * (k + 1) * ph);
      lp += (rnd() - lp) * 0.08; s = (s + lp * 0.12) * amp * env;
      L[i] += s * gl * 1.3; R[i] += s * gr * 1.3;
      if ((i - o0) % 800 === 0) { const f = Math.floor(t * FPS); if (sing[f]) sing[f][c.board] = Math.min(1, sing[f][c.board] + env); }
    }
  });
  return sing.map(r => r.map(v => +v.toFixed(2)));
}


// ---------- schedule: steady tempo 0.9 the whole way ----------
function wav(L, R, file) {
  let pk = 1e-9; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.89 / pk, n = L.length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const fade = Math.min(1, i / (0.05 * RATE), (n - i) / (2.5 * RATE)); b.writeInt16LE(Math.round(L[i] * g * fade * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * g * fade * 32767), 46 + i * 4); }
  fs.writeFileSync(file, b);
}
// the seven boards, as in video 3: [board, deg, center, pan]
const BOARDS = [[3, 0, 57, 0], [2, 2, 64, -0.24], [4, 1, 72, 0.24], [1, 0, 69, -0.38], [5, 2, 76, 0.38], [0, 1, 60, -0.53], [6, 0, 45, 0.53]];
function render(total, choirList, waltzGain) {
  const n = Math.ceil(total * RATE), L = new Float32Array(n), R = new Float32Array(n);
  const mus = music(L, R, [{ t0: 0, t1: total, rate: 0.9, gain: waltzGain }], total);
  if (choirList.length) choir(L, R, choirList, (x) => x, mus, total, n);
  return [L, R];
}
const out = process.argv[2] || '.';
// 1) the waltz alone, steady, ~2 loops
{ const T = 2 * 48 * 0.42 / 0.9 + 3; const [L, R] = render(T, [], 1); wav(L, R, out + '/waltz-steady.wav'); }
// 2) the waltz, then the boards join one by one humming, then sing together; hum and "ah" take turns every two loops
//    (MINUTES env, default 4); steady tempo throughout
{ const loop = 48 * 0.42 / 0.9, T = Math.round((+process.env.MINUTES || 4) * 60), j0 = loop * 0.5, list = [];
  BOARDS.forEach(([board, deg, center, pan], i) => {
    let t = j0 + i * 1.2, kind = 'hum', k = 0;
    while (t < T - 0.5) {
      const end = Math.min(T - 0.5, j0 + (k === 0 ? 1.5 : 1.5 + 2 * k) * loop + 1.2);
      list.push({ board, kind, deg, center, pan, from: t, to: end, fade: 2.2,
        amp: kind === 'hum' ? (board === 6 ? 0.05 : 0.04) : (board === 6 ? 0.06 : 0.055) });
      k++; kind = kind === 'hum' ? 'ah' : 'hum'; t = j0 + (k === 1 ? 1.5 : 1.5 + 2 * (k - 1)) * loop - 0.6 + i * 0.25;
    }
  });
  const [L, R] = render(T, list, 0.8); wav(L, R, out + '/boards-hum-together.wav');
}
console.log('wrote', out + '/waltz-steady.wav', out + '/boards-hum-together.wav');
