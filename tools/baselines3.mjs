// qfn round 3: (a) liar-seat split at 10x N; (b) board spacing 1/2/3 at fixed b=0.6, robust rule, best-response liars.
// Loudness model identical to Room.loudness: L = (1/(1+d^2) + b) * U(0.85, 1.15), d = grid distance * spacing.
const B = [1, 2, 3, 4, 5, 6, 7];
const pos = {}; [[6, 7], [4, 5], [2, 3], [1]].forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
const CAMS = { 1: [2, 3], 2: [4, 5], 3: [4, 5], 4: [6, 7], 5: [6, 7] };
const GRID = Array.from({ length: 31 }, (_, i) => 0.05 * Math.pow(1.17, i));
const d2 = (a, b, sp) => ((pos[a][0] - pos[b][0]) ** 2 + (pos[a][1] - pos[b][1]) ** 2) * sp * sp;
const loud = (src, b, sp) => Object.fromEntries(B.map((x) => [x, (1 / (1 + d2(x, src, sp)) + b) * (0.85 + 0.3 * Math.random())]));
function robust(c, b, sp, trim = 2) {
  let best = null, bl = Infinity;
  for (const s of B) { if (s === 1) continue;
    const res = B.map((x) => Math.log(c[x]) - Math.log(1 / (1 + d2(x, s, sp)) + b));
    const med = [...res].sort((p, q) => p - q)[3];
    const loss = res.map((r) => Math.abs(r - med)).sort((p, q) => p - q).slice(0, 7 - trim).reduce((p, q) => p + q, 0);
    if (loss < bl) { bl = loss; best = s; } }
  return best;
}
function br(c0, liars, rule, src) { const c = { ...c0 }; for (const l of liars) for (const v of GRID) { const t = { ...c, [l]: v }; if (rule(t) !== src) { c[l] = v; break; } } return c; }
function run(N, b, sp, nl, split) {
  let ok = 0; const s = { sees: [0, 0], blind: [0, 0] };
  for (let k = 0; k < N; k++) {
    const src = 2 + (k % 6), L = loud(src, b, sp);
    const liars = B.filter((x) => x !== src).sort(() => Math.random() - 0.5).slice(0, nl);
    const rule = (c) => robust(c, b, sp);
    const hit = rule(br(L, liars, rule, src)) === src; if (hit) ok++;
    if (split && nl === 1) { const key = (CAMS[liars[0]] || []).includes(src) ? 'sees' : 'blind'; s[key][1]++; if (hit) s[key][0]++; }
  }
  return { acc: ok / N, s };
}
const ci = (p, n) => 1.96 * Math.sqrt(p * (1 - p) / n) * 100;
const t0 = Date.now();
const a = process.env.SKIP ? { s: { sees: [0, 1], blind: [0, 1] } } : run(30000, 0.6, 1, 1, true);
for (const k of ['sees', 'blind']) { const [h, n] = a.s[k]; console.log(`(a) b=0.6 spacing 1, 1 liar, liar camera ${k === 'sees' ? 'SEES' : "can't see"} ghost: ${(100 * h / n).toFixed(1)}% ±${ci(h / n, n).toFixed(1)} (n=${n})`); }
console.log(`(b) robust rule, b=0.6, best-response liars, N=3000 each`);
for (const sp of [0.5, 0.75, 1, 2, 3]) console.log(`    spacing ${sp}: 0 liars ${(100 * run(3000, 0.6, sp, 0).acc).toFixed(1)}% | 1 liar ${(100 * run(3000, 0.6, sp, 1).acc).toFixed(1)}% | 2 liars ${(100 * run(3000, 0.6, sp, 2).acc).toFixed(1)}%`);
console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
