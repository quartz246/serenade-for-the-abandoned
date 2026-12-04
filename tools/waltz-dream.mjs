// The boards, dreaming: a hypnotic, seamless-loop version of "the boards hum together" (tools/waltz-choir.mjs).
// Same waltz, same seven board voices; all seven always present, each swelling on its own slow cycle,
// morphing hum <-> "ah", circling around the listener; breathing drone, soft heartbeat, echo + hall. Steady tempo.
// One loop = 11 waltz loops = 246.4 s, and the file loops with no seam.   node tools/waltz-dream.mjs OUT_DIR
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

// ---------- one seamless cycle: every write wraps around, so the end flows into the start ----------
const LOOPS = +process.env.LOOPS || 11, T = LOOPS * LOOP * BEAT / 0.9, n = Math.round(T * RATE);
const boxL = new Float32Array(n), boxR = new Float32Array(n), vL = new Float32Array(n), vR = new Float32Array(n);
const wrap = i => ((i % n) + n) % n;
// steady tempo 0.9 with the music box's small wobble; wobble periods fit the cycle exactly, so beats land on the same grid every cycle
const A1 = 0.014, F1 = Math.round(0.31 * T) / T, A2 = 0.007, F2 = Math.round(1.7 * T) / T;
const rateAt = t => 0.9 * (1 + A1 * Math.sin(2 * Math.PI * F1 * t) + A2 * Math.sin(2 * Math.PI * F2 * t));
const beatAt = t => 0.9 / BEAT * (t + A1 / (2 * Math.PI * F1) * (1 - Math.cos(2 * Math.PI * F1 * t)) + A2 / (2 * Math.PI * F2) * (1 - Math.cos(2 * Math.PI * F2 * t)));
const timeOf = b => { let lo = 0, hi = T + 1; for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (beatAt(mid) < b) lo = mid; else hi = mid; } return (lo + hi) / 2; };
const rnd = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 * 2 - 1; }; })();
const hsh = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------- music box (same tine as video 3), softer, into its own bus for the echo ----------
function tine(t0, freq, vel, gain) {
  const parts = [[1, 1, 1.7], [2.0, 0.22, 0.6], [5.4, 0.1, 0.16], [8.9, 0.04, 0.07]], o = Math.round(t0 * RATE), m = Math.round(2.6 * RATE);
  for (let i = 0; i < m; i++) { const t = i / RATE; let s = 0;
    for (const [r, a, d] of parts) s += a * Math.sin(2 * Math.PI * freq * r * t) * Math.exp(-t / d);
    s *= Math.min(1, t / 0.003) * vel * gain; const j = wrap(o + i); boxL[j] += s; boxR[j] += s; }
}
for (let k = 0; k < LOOPS; k++) for (const nt of NOTES) { const t = timeOf(nt.b + k * LOOP);
  tine(t, 440 * 2 ** ((nt.m - 69) / 12) * Math.pow(rateAt(t) / 0.9, 0.3), nt.v, 0.42 * 0.62); }

// ping-pong echo on the box, a dotted beat apart (1.5 beats), run around the cycle until it settles
{ const D = Math.round(1.5 * BEAT / 0.9 * RATE), fb = 0.5, eL = new Float32Array(n), eR = new Float32Array(n);
  for (let pass = 0; pass < 4; pass++) for (let i = 0; i < n; i++) { const j = wrap(i - D);
    eL[i] = 0.38 * (boxL[j] + boxR[j]) * 0.5 + fb * eR[j]; eR[i] = fb * eL[j]; }
  let lp1 = 0, lp2 = 0; for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) { lp1 += (eL[i] - lp1) * 0.35; lp2 += (eR[i] - lp2) * 0.35; if (pass) { boxL[i] += lp1; boxR[i] += lp2; } } }

// ---------- the seven boards: always present, each swelling on its own slow cycle ----------
const TRI = { Am: [9, 0, 4], E: [4, 8, 11], Dm: [2, 5, 9], C: [0, 4, 7], G: [7, 11, 2], F: [5, 9, 0] };
const VOW = { hum: [[300, 1, 90], [870, 0.35, 120], [2250, 0.08, 200]], ah: [[700, 1, 110], [1220, 0.6, 130], [2600, 0.2, 220]], oo: [[330, 1, 80], [800, 0.5, 110], [2300, 0.06, 200]] };
// [board, chord degree, center midi, home angle, swells per cycle, vowel turns per cycle]
const BOARDS = [[3, 0, 57, 0.0, 3, 4], [2, 2, 64, 0.9, 5, 5], [4, 1, 72, 1.8, 4, 6], [1, 0, 69, 2.7, 7, 4], [5, 2, 76, 3.6, 6, 5], [0, 1, 60, 4.5, 5, 7], [6, 0, 45, 5.4, 2, 3]];
const X = 4;   // seconds rendered past the cycle end, crossfaded over the start
BOARDS.forEach(([board, deg, center, home, swells, turns], vi) => {
  const det = 1 + (hsh(vi + 1) - 0.5) * 0.008, vrate = Math.round((4.6 + hsh(vi + 3) * 0.9) * T) / T, vph = hsh(vi + 7) * 6.283;
  const amp = board === 6 ? 0.06 : 0.05, spin = (vi % 2 ? -1 : 1) * 2 / T;   // circles the listener twice a cycle, alternate directions
  let ph = 0, f0 = 0, tgt = 0, amps = [], lp = 0, gl = 0, gr = 0;
  const m = Math.round((T + X) * RATE);
  for (let i = 0; i < m; i++) { const t = i / RATE;
    if (i % 256 === 0) {
      const bt = beatAt(t), bar = Math.floor(bt / 3) % 16, pc = TRI[HAR[bar]][deg];
      let mm = center - (((center - pc) % 12) + 12) % 12; if (center - mm > 6) mm += 12;
      tgt = 440 * 2 ** ((mm - 69) / 12) * Math.pow(rateAt(t) / 0.9, 0.3) * det; if (!f0) f0 = tgt;
      // vowel: hum -> oo -> ah and back, slowly
      const u = 0.5 - 0.5 * Math.cos(2 * Math.PI * turns * t / T + vi), fm = VOW.hum.map((h, q) => {
        const o2 = VOW.oo[q], a = VOW.ah[q], w1 = Math.max(0, 1 - 2 * u), w3 = Math.max(0, 2 * u - 1), w2 = 1 - w1 - w3;
        return [h[0] * w1 + o2[0] * w2 + a[0] * w3, h[1] * w1 + o2[1] * w2 + a[1] * w3, h[2] * w1 + o2[2] * w2 + a[2] * w3]; });
      const nh = Math.max(1, Math.min(24, Math.floor(9000 / f0))); amps = []; let ss = 0;
      for (let k = 1; k <= nh; k++) { let g = 0.04; for (const [Fq, w, bw] of fm) g += w / (1 + ((k * f0 - Fq) / bw) ** 2); const v = g / k; amps.push(v); ss += v * v; }
      const nm = 1 / Math.sqrt(ss); amps = amps.map(v => v * nm);
      const ang = home + 2 * Math.PI * spin * t, pan = Math.sin(ang) * 0.85, a = (pan + 1) * Math.PI / 4; gl = Math.cos(a); gr = Math.sin(a);
    }
    f0 += (tgt - f0) * 0.0004;
    const swell = 0.12 + 0.88 * Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * swells * t / T), 1.4);
    const seam = t < X ? Math.sin(Math.PI / 2 * t / X) : t > T ? Math.cos(Math.PI / 2 * (t - T) / X) : 1;
    const fv = f0 * (1 + 0.005 * Math.sin(2 * Math.PI * vrate * t + vph));
    ph = (ph + fv / RATE) % 1; let s = 0; for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(2 * Math.PI * (k + 1) * ph);
    lp += (rnd() - lp) * 0.06; s = (s + lp * 0.1) * amp * swell * seam;
    const j = wrap(i); vL[j] += s * gl * 1.3; vR[j] += s * gr * 1.3;
  }
});

// ---------- breathing drone on A, and a soft heartbeat (lub on beat 1, dub on beat 2) ----------
const dL = new Float32Array(n), dR = new Float32Array(n);
{ const fit = f => Math.round(f * T) / T, a1 = fit(55), a1r = fit(55.4), a2 = fit(110), a2r = fit(110.3);
  for (let i = 0; i < n; i++) { const t = i / RATE, breath = 0.55 + 0.45 * Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * beatAt(t) / 12), 1.5);
    dL[i] = (Math.sin(2 * Math.PI * a1 * t) * 0.6 + Math.sin(2 * Math.PI * a2 * t) * 0.3) * 0.05 * breath;
    dR[i] = (Math.sin(2 * Math.PI * a1r * t) * 0.6 + Math.sin(2 * Math.PI * a2r * t) * 0.3) * 0.05 * breath; }
  const beat = (t0, g) => { const o = Math.round(t0 * RATE); for (let i = 0; i < 0.35 * RATE; i++) { const t = i / RATE, f = 48 + 30 * Math.exp(-t / 0.03);
    const s = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.09) * Math.min(1, t / 0.004) * g; const j = wrap(o + i); dL[j] += s; dR[j] += s; } };
  for (let b = 0; b < LOOPS * LOOP; b += 3) { beat(timeOf(b), 0.09); beat(timeOf(b + 1), 0.05); } }

// ---------- hall: Schroeder reverb on box + voices, run around the cycle ----------
function hall(inL, inR) {
  const combs = [0.0353, 0.0389, 0.0437, 0.0473, 0.0511, 0.0557].map(s => Math.round(s * 1.5 * RATE)), aps = [Math.round(0.0051 * RATE), Math.round(0.0017 * RATE)];
  const out = [new Float32Array(n), new Float32Array(n)];
  [inL, inR].forEach((x, c) => {
    const y = out[c];
    combs.forEach((D0, ci) => { const D = D0 + c * 23, buf = new Float32Array(n); let lp = 0;
      for (let pass = 0; pass < 3; pass++) for (let i = 0; i < n; i++) { const j = wrap(i - D); lp += (buf[j] - lp) * 0.45; buf[i] = x[i] + 0.86 * lp; }
      for (let i = 0; i < n; i++) y[i] += buf[wrap(i - D)] / combs.length; });
    for (const D of aps) { const z = new Float32Array(n);
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) { const j = wrap(i - D); z[i] = y[i] + 0.6 * z[j]; }
      for (let i = 0; i < n; i++) y[i] = z[wrap(i - D)] - 0.6 * z[i]; }
  });
  return out;
}
const sendL = new Float32Array(n), sendR = new Float32Array(n);
for (let i = 0; i < n; i++) { sendL[i] = boxL[i] * 0.8 + vL[i]; sendR[i] = boxR[i] * 0.8 + vR[i]; }
const [hL, hR] = hall(sendL, sendR);
const L = new Float32Array(n), R = new Float32Array(n);
for (let i = 0; i < n; i++) { L[i] = boxL[i] + vL[i] + dL[i] + 0.55 * hL[i]; R[i] = boxR[i] + vR[i] + dR[i] + 0.55 * hR[i]; }

// ---------- wav: no fade in or out, so it repeats with no seam ----------
const out = process.argv[2] || '.', file = out + '/boards-dreaming.wav';
{ let pk = 1e-9; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.89 / pk, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
  fs.writeFileSync(file, b); }
console.log('wrote', file, (n / RATE).toFixed(1) + ' s', 'seam jump L', Math.abs(L[0] - L[n - 1]).toFixed(4));
