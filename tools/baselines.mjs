// qfn: OMNISCIENT (argmax over all 7 mics) vs DECENTRALISED (each seat posts its one reading, crowd takes the
// hottest claim; L liars post a fake max reading from a non-source seat). Sim numbers on invented jitter.
import { Room } from '../server/predict.js';
const B = [1, 2, 3, 4, 5, 6, 7];
for (const floor of [0, 0.6]) {
  const r = new Room({ rng: Math.random, rules: { loudFloor: floor } });
  const res = { omni: 0, d0: 0, d1: 0, d2: 0, coarse0: 0 }; const N = 20000;
  for (let k = 0; k < N; k++) {
    const src = 2 + (k % 6);                                   // ghost never sits on the host mid-round
    const L = r.loudness(src);
    const lvl = (b) => L[b].level;
    const argmax = (claims) => { const m = Math.max(...Object.values(claims)); const top = B.filter((b) => claims[b] === m); return top[Math.floor(Math.random() * top.length)]; };
    const honest = Object.fromEntries(B.map((b) => [b, lvl(b)]));
    if (argmax(honest) === src) { res.omni++; res.d0++; }
    // coarse human claim: hot / warm / cold (thirds of the possible range)
    const hi = 1 + floor, lo = floor;
    const coarse = Object.fromEntries(B.map((b) => [b, Math.min(2, Math.floor(3 * (lvl(b) / 1.15 - lo) / (hi - lo)))]));
    if (argmax(coarse) === src) res.coarse0++;
    for (const [key, nl] of [['d1', 1], ['d2', 2]]) {
      const liars = B.filter((b) => b !== src).sort(() => Math.random() - 0.5).slice(0, nl);
      const c = { ...honest }; for (const l of liars) c[l] = 99;  // a liar claims the loudest possible reading
      if (argmax(c) === src) res[key]++;
    }
  }
  const p = (x) => (100 * x / N).toFixed(1) + '%';
  console.log(`b=${floor}: omniscient ${p(res.omni)} | decentralised exact claims 0 liars ${p(res.d0)}, hot/warm/cold claims ${p(res.coarse0)} | 1 liar ${p(res.d1)} | 2 liars ${p(res.d2)}`);
}
