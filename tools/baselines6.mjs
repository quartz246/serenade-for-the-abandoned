// qfn round 6 (uniform liar picks). b=0.6, spacing 1, best-response adversaries, N=30k per cell.
// (1) per-seat cost of a planted liar, incl. G1 (prices "the ghost may never own G1").
// (2) conditions: A planted liar only | B source board's OWN claim adversarial | C both; full fit vs LOO.
const B = [1, 2, 3, 4, 5, 6, 7];
const pos = {}; [[6, 7], [4, 5], [2, 3], [1]].forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
const GRID = Array.from({ length: 31 }, (_, i) => 0.05 * Math.pow(1.17, i));
const d2 = (a, b) => (pos[a][0] - pos[b][0]) ** 2 + (pos[a][1] - pos[b][1]) ** 2;
const floor = 0.6, N = +process.env.N || 30000;
const loud = (src) => Object.fromEntries(B.map((x) => [x, (1 / (1 + d2(x, src)) + floor) * (0.85 + 0.3 * Math.random())]));
function fit(c, loo) {
  let best = null, bl = Infinity;
  for (const s of B) { if (s === 1) continue;
    const use = loo ? B.filter((x) => x !== s) : B;
    const res = use.map((x) => Math.log(c[x]) - Math.log(1 / (1 + d2(x, s)) + floor));
    const sorted = [...res].sort((p, q) => p - q), med = sorted[Math.floor(sorted.length / 2)];
    const keep = use.length - 2;
    const loss = res.map((r) => Math.abs(r - med)).sort((p, q) => p - q).slice(0, keep).reduce((p, q) => p + q, 0) / keep;
    if (loss < bl) { bl = loss; best = s; } }
  return best;
}
const br = (c0, seats, rule, src) => { let c = { ...c0 }; for (const l of seats) for (const v of GRID) { const t = { ...c, [l]: v }; if (rule(t) !== src) { c = t; break; } } return c; };
const ci = (p, n) => (1.96 * Math.sqrt(p * (1 - p) / n) * 100).toFixed(1);
const pct = (h, n) => `${(100 * h / n).toFixed(1)}% ±${ci(h / n, n)}`;

// (1) per liar seat, full fit (the current rule)
const per = {}; for (const b of B) per[b] = [0, 0];
for (let k = 0; k < N; k++) {
  const src = 2 + (k % 6), L = loud(src), liar = B.filter((x) => x !== src)[Math.floor(Math.random() * 6)];
  const rule = (c) => fit(c, false); const hit = rule(br(L, [liar], rule, src)) === src;
  per[liar][1]++; if (hit) per[liar][0]++;
}
console.log('(1) full fit, 1 planted liar, accuracy by liar seat:');
for (const b of B) console.log(`    liar on G${b}: ${pct(...per[b])} (n=${per[b][1]})`);
const noG1 = B.filter((b) => b !== 1).reduce((a, b) => [a[0] + per[b][0], a[1] + per[b][1]], [0, 0]);
console.log(`    excluding G1: ${pct(...noG1)}`);

// (2) conditions
console.log('(2) conditions (planted liar uniform over non-source seats, never the source):');
for (const [name, adv] of [['A planted only', (src, liar) => [liar]], ['B source own claim only', (src) => [src]], ['C both', (src, liar) => [src, liar]]]) {
  const row = [];
  for (const loo of [false, true]) {
    let h = 0;
    for (let k = 0; k < N; k++) {
      const src = 2 + (k % 6), L = loud(src), liar = B.filter((x) => x !== src)[Math.floor(Math.random() * 6)];
      const rule = (c) => fit(c, loo); if (rule(br(L, adv(src, liar), rule, src)) === src) h++;
    }
    row.push(`${loo ? 'LOO ' : 'full'} ${pct(h, N)}`);
  }
  console.log(`    ${name.padEnd(26)} ${row.join(' | ')}`);
}
