// qfn round 5: (1) explain 74.5 vs 70.8: biased-shuffle liar pick vs uniform, same rule, N=30k.
// (2) leave-one-out: score candidate X using only the 6 claims from boards other than X.
const B = [1, 2, 3, 4, 5, 6, 7];
const pos = {}; [[6, 7], [4, 5], [2, 3], [1]].forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
const CAMS = { 1: [2, 3], 2: [4, 5], 3: [4, 5], 4: [6, 7], 5: [6, 7] };
const GRID = Array.from({ length: 31 }, (_, i) => 0.05 * Math.pow(1.17, i));
const d2 = (a, b) => (pos[a][0] - pos[b][0]) ** 2 + (pos[a][1] - pos[b][1]) ** 2;
const floor = 0.6;
const loud = (src) => Object.fromEntries(B.map((x) => [x, (1 / (1 + d2(x, src)) + floor) * (0.85 + 0.3 * Math.random())]));
function fit(c, loo) {
  let best = null, bl = Infinity;
  for (const s of B) { if (s === 1) continue;
    const use = loo ? B.filter((x) => x !== s) : B;
    const res = use.map((x) => Math.log(c[x]) - Math.log(1 / (1 + d2(x, s)) + floor));
    const sorted = [...res].sort((p, q) => p - q), med = sorted[Math.floor(sorted.length / 2)];
    const keep = use.length - 2;                                   // trim the 2 worst, as before
    const loss = res.map((r) => Math.abs(r - med)).sort((p, q) => p - q).slice(0, keep).reduce((p, q) => p + q, 0) / keep;
    if (loss < bl) { bl = loss; best = s; } }
  return best;
}
const br = (c0, l, rule, src) => { for (const v of GRID) { const t = { ...c0, [l]: v }; if (rule(t) !== src) return t; } return c0; };
const ci = (p, n) => (1.96 * Math.sqrt(p * (1 - p) / n) * 100).toFixed(1);
const N = 30000;
const pickers = {
  'biased sort-shuffle (old b2/b3)': (src) => B.filter((x) => x !== src).sort(() => Math.random() - 0.5)[0],
  'uniform (b4)': (src) => B.filter((x) => x !== src)[Math.floor(Math.random() * 6)],
};
for (const [name, pick] of Object.entries(pickers)) for (const loo of [false, true]) {
  const s = { sees: [0, 0], blind: [0, 0] }; let all = 0; const seatCount = {};
  for (let k = 0; k < N; k++) {
    const src = 2 + (k % 6), L = loud(src), liar = pick(src); seatCount[liar] = (seatCount[liar] || 0) + 1;
    const rule = (c) => fit(c, loo);
    const hit = rule(br(L, liar, rule, src)) === src; if (hit) all++;
    const key = (CAMS[liar] || []).includes(src) ? 'sees' : 'blind'; s[key][1]++; if (hit) s[key][0]++;
  }
  const f = ([h, n]) => `${(100 * h / n).toFixed(1)}% ±${ci(h / n, n)}`;
  console.log(`${name.padEnd(32)} ${loo ? 'LOO ' : 'full'}: overall ${(100 * all / N).toFixed(1)}% ±${ci(all / N, N)} | SEES ${f(s.sees)} | blind ${f(s.blind)}${loo ? '' : ' | liar seats ' + JSON.stringify(seatCount)}`);
}
