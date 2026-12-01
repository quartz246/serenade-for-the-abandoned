// qfn: (naive, ROBUST, omniscient) x (0, 1, 2 liars), liar plays a BEST RESPONSE against the rule in use,
// split by whether the liar's seat camera can see the ghost's board. Sim numbers on invented +-15 % jitter.
import { Room } from '../server/predict.js';
const B = [1, 2, 3, 4, 5, 6, 7];
const pos = {}; [[6, 7], [4, 5], [2, 3], [1]].forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
const CAMS = { 1: [2, 3], 2: [4, 5], 3: [4, 5], 4: [6, 7], 5: [6, 7] };
const N = +process.env.N || 3000, GRID = Array.from({ length: 31 }, (_, i) => 0.05 * Math.pow(1.17, i));

const naive = (c) => B.reduce((a, b) => (c[b] > c[a] ? b : a), B[0]);
function robust(c, floor, trim) {
  let best = null, bestLoss = Infinity;
  for (const s of B) {
    if (s === 1) continue;                                   // the ghost is never on the host mid-round
    const res = B.map((b) => { const d2 = (pos[b][0] - pos[s][0]) ** 2 + (pos[b][1] - pos[s][1]) ** 2; return Math.log(c[b]) - Math.log(1 / (1 + d2) + floor); });
    const med = [...res].sort((a, b) => a - b)[3];
    const dev = res.map((r) => Math.abs(r - med)).sort((a, b) => a - b).slice(0, 7 - trim);   // trimmed: drop the worst
    const loss = dev.reduce((a, x) => a + x, 0);
    if (loss < bestLoss) { bestLoss = loss; best = s; }
  }
  return best;
}
function bestResponse(claims, liars, rule, src) {           // each liar, greedily, picks the claim that makes the rule miss
  const c = { ...claims };
  for (const l of liars) {
    let pick = c[l];
    for (const v of GRID) { const t = { ...c, [l]: v }; if (rule(t) !== src) { pick = v; break; } }
    c[l] = pick;
  }
  return c;
}
for (const floor of [0, 0.6]) {
  const r = new Room({ rng: Math.random, rules: { loudFloor: floor } });
  const out = {}; const split = { sees: [0, 0], blind: [0, 0] };
  const rules = { naive, robust: (c) => robust(c, floor, 2), omniscient: null };
  for (let k = 0; k < N; k++) {
    const src = 2 + (k % 6);
    const L = r.loudness(src); const honest = Object.fromEntries(B.map((b) => [b, L[b].level]));
    for (const nl of [0, 1, 2]) {
      const liars = B.filter((b) => b !== src).sort(() => Math.random() - 0.5).slice(0, nl);
      for (const [name, rule] of Object.entries(rules)) {
        const key = `${name}/${nl}`; out[key] ??= 0;
        const pick = rule ? rule(bestResponse(honest, liars, rule, src)) : naive(honest);   // omniscient reads the true mics
        if (pick === src) out[key]++;
        if (name === 'robust' && nl === 1) { const sk = (CAMS[liars[0]] || []).includes(src) ? 'sees' : 'blind'; split[sk][1]++; if (pick === src) split[sk][0]++; }
      }
    }
  }
  const p = (x, n = N) => (100 * x / n).toFixed(1).padStart(5) + '%';
  console.log(`\nb=${floor}  (N=${N}, best-response liars)`);
  for (const name of Object.keys(rules)) console.log(`  ${name.padEnd(10)} 0 liars ${p(out[name + '/0'])} | 1 liar ${p(out[name + '/1'])} | 2 liars ${p(out[name + '/2'])}`);
  console.log(`  robust, 1 liar, split by liar seat: camera SEES ghost's board ${p(...split.sees.slice(0, 1), split.sees[1])} (n=${split.sees[1]}) | camera can't see it ${p(split.blind[0], split.blind[1])} (n=${split.blind[1]})`);
}
