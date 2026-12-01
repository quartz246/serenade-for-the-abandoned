// Board geometry and levels. Pure functions, no I/O.
// Physical mount (bolted once): the camera on board i sees boards i+1 and i+2 (mod 7).
// The ghost can only jump to a board its own camera sees (rule 3), so every jump is +1 or +2.
// Rule (owner, Nov 30): the ghost must pass through all 6 other boards before the host.

export const N = 7;
export const COLORS = {
  1: '#ff3b3b', 2: '#ff9f1c', 3: '#ffe14d', 4: '#18c9b5',
  5: '#2ec4ff', 6: '#8b5cff', 7: '#ff4fd8',
};

const wrap = (i) => ((i - 1 + N * 10) % N) + 1;

export function sees(board) {
  return [wrap(board + 1), wrap(board + 2)];
}

// Seats whose camera sees `board` (its 2 witnesses).
export function witnesses(board) {
  return [wrap(board - 1), wrap(board - 2)];
}

// Every route that starts anywhere, steps +1/+2, visits all 7 boards once, and ends on the host.
export function fullRoutes(host = 1) {
  const out = [];
  const walk = (path) => {
    const cur = path[path.length - 1];
    if (path.length === N) { if (cur === host) out.push([...path]); return; }
    for (const nxt of sees(cur)) {
      if (path.includes(nxt)) continue;
      if (nxt === host && path.length !== N - 1) continue;
      path.push(nxt); walk(path); path.pop();
    }
  };
  for (let s = 1; s <= N; s++) if (s !== host) walk([s]);
  // Names fixed as saved in LEVELS.md (step patterns):
  // A all +1 | B all +2 | C +2+2+1+1+2+2 | D +2+1+1+1+1+2
  const order = ['111111', '222222', '221122', '211112'];
  const key = (r) => r.slice(1).map((b, i) => ((b - r[i] + N) % N)).join('');
  out.sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b)));
  return out;
}

// The 15 levels from LEVELS.md, as subsets of routes A..D, ranked by difficulty.
export const LEVEL_SETS = [
  'A', 'B', 'C', 'D', 'BC', 'BD', 'CD', 'AB', 'AC', 'AD', 'BCD', 'ABC', 'ABD', 'ACD', 'ABCD',
];

export function levelRoutes(level, host = 1) {
  const routes = fullRoutes(host);
  const letters = 'ABCD';
  const set = LEVEL_SETS[(level - 1) % LEVEL_SETS.length];
  return [...set].map((ch) => routes[letters.indexOf(ch)]);
}

// A jump is legal iff the ghost's history + target is a prefix of some open route.
export function legalNext(history, openRoutes) {
  const next = new Set();
  for (const r of openRoutes) {
    if (history.every((b, i) => r[i] === b) && r.length > history.length) next.add(r[history.length]);
  }
  return [...next];
}

// Boards the ghost could be on given only the count of jumps made (what the crowd can reason about).
export function candidates(jumps, openRoutes) {
  return [...new Set(openRoutes.map((r) => r[jumps]).filter(Boolean))];
}

// Single-player levels (owner, Nov 30): host fixed per level, ghost must pass all 6 other boards.
// Levels 5-15 use only route mixes where NO camera seat wins by camping (checked over all hosts):
// AC, ABC, ABD, ACD, ABCD. Levels 1-4 are single-route tutorials. Every level is a different (routes, host).
export const SOLO_LEVELS = [
  { set: 'A', host: 1 }, { set: 'B', host: 4 }, { set: 'C', host: 7 }, { set: 'D', host: 3 },
  { set: 'AC', host: 6 }, { set: 'AC', host: 2 }, { set: 'ABC', host: 5 }, { set: 'ABD', host: 1 },
  { set: 'ACD', host: 4 }, { set: 'ABC', host: 7 }, { set: 'ABD', host: 3 }, { set: 'ACD', host: 6 },
  { set: 'ABCD', host: 2 }, { set: 'ABCD', host: 5 }, { set: 'ABCD', host: 1 },
];

export function soloLevel(level) {
  const L = SOLO_LEVELS[Math.max(1, Math.min(SOLO_LEVELS.length, level)) - 1];
  const routes = fullRoutes(L.host);
  return { ...L, routes: [...L.set].map((c) => routes['ABCD'.indexOf(c)]) };
}

// Seat check: camping on seat w against route r. First thing that happens decides it.
export function campOutcome(w, r, host) {
  for (let k = 0; k < r.length; k++) {
    const b = r[k];
    if (sees(w).includes(b)) return 'win';
    if (b === w && k > 0) return 'caught';
    if (b === host) return 'lost';
  }
  return 'lost';
}
