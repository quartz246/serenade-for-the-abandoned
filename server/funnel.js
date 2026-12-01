// The funnel (owner, Nov 30): no loop. Boards are bolted facing the host G1.
//   far   G6  G7      each camera sees G4, G5
//         G4  G5      each camera sees G2, G3
//         G2  G3      G2 sees G1, G3 · G3 sees G1, G2
//   host  G1
// The ghost can only jump to a board its own camera sees. A level = which of those jumps Kiro opens.
// The host's camera and the back row's cameras are locked: the back row sees the whole choke row (G4, G5),
// so camping there would win every level.
import { legalNext } from './graph.js';

export const HOST = 1;
export const SEES = { 1: [2, 3], 2: [1, 3], 3: [1, 2], 4: [2, 3], 5: [2, 3], 6: [4, 5], 7: [4, 5] };
export const LOCKED = [1, 6, 7];
export const SEATS = [2, 3, 4, 5];
export const FAR = [6, 7];
export const sees = (b) => SEES[b] || [];
export { legalNext };

const EDGES = [6, 7, 4, 5, 2, 3].flatMap((a) => SEES[a].map((b) => [a, b]));

export function routesOf(open) {
  const adj = {}, out = [];
  for (const [a, b] of open) (adj[a] ||= []).push(b);
  const walk = (p) => {
    const c = p[p.length - 1];
    if (c === HOST) return out.push([...p]);
    for (const n of adj[c] || []) if (!p.includes(n)) { p.push(n); walk(p); p.pop(); }
  };
  for (const s of FAR) walk([s]);
  return out;
}

// Camping on seat w against route r: the first thing that happens decides it.
export function campOutcome(w, r) {
  for (let k = 0; k < r.length; k++) {
    const b = r[k];
    if (sees(w).includes(b)) return 'win';
    if (b === w && k > 0) return 'caught';
    if (b === HOST) return 'lost';
  }
  return 'lost';
}

export function safeSeats(routes) {
  return SEATS.filter((w) => routes.every((r) => campOutcome(w, r) === 'win'));
}

// All levels: every open-jump set where each open jump lies on a route to the host, no G2<->G3
// back-and-forth, and NO seat wins by camping. Ordered by number of routes (easy -> hard).
export const LEVELS = (() => {
  const out = [];
  for (let m = 1; m < 1 << EDGES.length; m++) {
    const open = EDGES.filter((_, i) => m & (1 << i));
    if (open.some(([a, b]) => a === 2 && b === 3) && open.some(([a, b]) => a === 3 && b === 2)) continue;
    const routes = routesOf(open);
    if (!routes.length) continue;
    const used = new Set(routes.flatMap((r) => r.slice(1).map((b, i) => r[i] + '>' + b)));
    if (open.some(([a, b]) => !used.has(a + '>' + b))) continue;
    if (safeSeats(routes).length) continue;
    out.push({ mask: m, open, routes });
  }
  out.sort((a, b) => a.routes.length - b.routes.length || a.open.length - b.open.length || a.mask - b.mask);
  return out;
})();

export function level(n) {
  return LEVELS[Math.max(1, Math.min(LEVELS.length, n)) - 1];
}
