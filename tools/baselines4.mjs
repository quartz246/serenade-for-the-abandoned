// qfn round 4: does a PUBLIC prior (down-weight the 2 seats whose cameras watch the candidate board, when they
// disagree with the rest) erase the informed liar's 4.4-pt edge? b=0.6, spacing 1, 1 best-response liar, N=30k.
const B = [1, 2, 3, 4, 5, 6, 7];
const pos = {}; [[6, 7], [4, 5], [2, 3], [1]].forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
const CAMS = { 1: [2, 3], 2: [4, 5], 3: [4, 5], 4: [6, 7], 5: [6, 7] };
const watchers = (s) => Object.keys(CAMS).map(Number).filter((c) => CAMS[c].includes(s));
const GRID = Array.from({ length: 31 }, (_, i) => 0.05 * Math.pow(1.17, i));
const d2 = (a, b) => (pos[a][0] - pos[b][0]) ** 2 + (pos[a][1] - pos[b][1]) ** 2;
const floor = 0.6;
const loud = (src) => Object.fromEntries(B.map((x) => [x, (1 / (1 + d2(x, src)) + floor) * (0.85 + 0.3 * Math.random())]));
function fit(c, w) {
  let best = null, bl = Infinity;
  for (const s of B) { if (s === 1) continue;
    const ws = watchers(s);
    const res = B.map((x) => Math.log(c[x]) - Math.log(1 / (1 + d2(x, s)) + floor));
    const med = [...res].sort((p, q) => p - q)[3];
    const dev = B.map((x, i) => Math.abs(res[i] - med) * (ws.includes(x) ? w : 1)).sort((p, q) => p - q).slice(0, 5);
    const loss = dev.reduce((p, q) => p + q, 0);
    if (loss < bl) { bl = loss; best = s; } }
  return best;
}
const br = (c0, l, rule, src) => { for (const v of GRID) { const t = { ...c0, [l]: v }; if (rule(t) !== src) return t; } return c0; };
const ci = (p, n) => (1.96 * Math.sqrt(p * (1 - p) / n) * 100).toFixed(1);
for (const w of [1, 0.5, 0.25]) {
  const s = { sees: [0, 0], blind: [0, 0] }; let all = 0; const N = 30000;
  for (let k = 0; k < N; k++) {
    const src = 2 + (k % 6), L = loud(src);
    const liar = B.filter((x) => x !== src)[Math.floor(Math.random() * 6)];
    const rule = (c) => fit(c, w);
    const hit = rule(br(L, liar, rule, src)) === src; if (hit) all++;
    const key = (CAMS[liar] || []).includes(src) ? 'sees' : 'blind'; s[key][1]++; if (hit) s[key][0]++;
  }
  const f = ([h, n]) => `${(100 * h / n).toFixed(1)}% ±${ci(h / n, n)}`;
  console.log(`watcher weight ${w}: overall ${(100 * all / N).toFixed(1)}% | liar SEES target ${f(s.sees)} | liar blind ${f(s.blind)}`);
}
