// DAEMON prediction loop (qfn order A, Nov 30): code stands in for every Galileo.
// The core loop: a player calls "the ghost enters G<n> next"; it resolves the instant the ghost jumps
// (or after 10 s). The round (ghost reaches the host) is a bonus, not the feedback.
// Deterministic: time only enters through step(now).
import { EventEmitter } from 'node:events';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { COLORS } from './graph.js';

export const RULES = {
  tokenMs: 400,      // a board accepts at most one token per 0.4 s (the token meter)
  minSpell: 20,      // 20 tokens before a jump = >= 8 s of light; a bluffed board name costs the same light
  silenceMs: 10000,  // 10 s with no token -> dragged back one board
  callMs: 10000,     // a call must come true within 10 s
  rebootMs: 66000,   // measured on a real Galileo Gen 1 (Nov 30); used when a board is rebooted
  nextRoundMs: 8000,
  loudFloor: 0.6,    // flat-room reflection floor (qfn default until measured); 0 = free field
};

const sha = (s) => createHash('sha256').update(s).digest('hex');

export function loadMap(path = new URL('../maps/funnel.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// ---- (1) a board: flash-on-token, its own monotonic counter, a signed hash-chained log ----
export class Board extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.key = randomBytes(32);   // stands in for the board's own secret; never leaves the board object
    this.counter = 0;             // tokens this board has shown
    this.seen = 0;                // flashes this board's camera has counted on the boards it watches
    this.prev = '0'.repeat(64);
    this.lines = [];
  }
  flash(at) { this.counter++; return this.write(at); }
  // light sensor: every board counts every flash in the room; camera adds the colour; mic adds a loudness rank
  count(at, colour = null, loudRank = null) { this.seen++; this.colour = colour; this.loudRank = loudRank; return this.write(at); }
  write(at) {
    const line = { board: this.id, counter: this.counter, seen: this.seen, colour: this.colour ?? null, loud: this.loudRank ?? null, ts: at, prev: this.prev };
    const hash = sha(JSON.stringify(line));
    const sig = createHmac('sha256', this.key).update(hash).digest('hex');
    this.prev = hash;
    const entry = { ...line, hash, sig };
    this.lines.push(entry);
    this.emit('line', entry);     // published the moment it is written
    return entry;
  }
}

// A chain is intact if every line's prev is the previous line's hash and every hash matches its line.
export function verifyChain(lines) {
  let prev = '0'.repeat(64);
  for (const e of lines) {
    const { hash, sig, ...line } = e;
    if (line.prev !== prev || sha(JSON.stringify(line)) !== hash) return false;
    prev = hash;
  }
  return true;
}

// ---- the room ----
export class Room extends EventEmitter {
  constructor({ map = loadMap(), watch = 'facing-approach', level = 1, rules = {}, rng = Math.random } = {}) {
    super();
    this.map = map;
    this.rules = { ...RULES, ...rules };
    this.rng = rng;
    this.setWatch(watch);
    this.setLevel(level);
    this.boards = {};
    for (const id of map.rows.flat()) this.boards[id] = new Board(id);
    this.ledger = [];             // server copy of every published line, stamped with receive time
    this.neighbourCopies = {};    // board -> last hashes it received from the boards it watches/is watched by
    for (const b of Object.values(this.boards)) b.on('line', (e) => this.publish(e));
    this.seats = Object.keys(this.cams).map((id) => ({ seat: +id, kind: 'agent', name: `agent-${id}` }));
    this.calls = new Map();       // seat -> { board, at, legal }
    this.stats = { human: { hits: 0, calls: 0, chance: 0 }, agent: { hits: 0, calls: 0, chance: 0 }, locate: { hits: 0, calls: 0 } };
    this.phase = 'idle';
    this.round = 0;
  }

  setWatch(name) { this.watchName = name; this.cams = this.map.watch[name].cams; }
  setLevel(n) { this.level = Math.max(1, Math.min(this.map.levels.length, n)); this.jumps = this.map.levels[this.level - 1].jumps; }
  sees(board) { return this.cams[board] || []; }
  witnesses(board) { return Object.keys(this.cams).map(Number).filter((c) => this.sees(c).includes(board)); }
  allowedFrom(board) { return this.jumps.filter(([a]) => a === board).map(([, b]) => b); }

  publish(e) {
    this.ledger.push({ ...e, recvAt: e.ts });
    for (const n of new Set([...this.witnesses(e.board), ...this.sees(e.board)])) {
      (this.neighbourCopies[n] ||= {})[e.board] = e.hash;
    }
    this.emit('line', e);
  }

  // ---- rounds ----
  startRound(now) {
    this.round++;
    this.ghost = this.map.spawn[Math.floor(this.rng() * this.map.spawn.length)];
    this.history = [this.ghost];
    this.spell = []; this.spells = []; this.queue = [];
    this.lastTokenAt = now; this.nextTokenAt = now;
    this.phase = 'night';
    this.emit('event', { kind: 'round', text: `Round ${this.round}. Something is writing at the back of the aisle.` });
    this.emit('ghost:need', this.ghostView(now, 'A new round starts.'));
    this.emitState(now);
  }

  ghostView(now, note = '') {
    return {
      board: this.ghost, host: this.map.host, history: [...this.history],
      allowed: this.allowedFrom(this.ghost), words: this.spell.length, minSpell: this.rules.minSpell,
      watchedBy: this.witnesses(this.ghost), silentFor: Math.round((now - this.lastTokenAt) / 100) / 10,
      note,   // rule 3: the ghost gets NO room state (no crowd calls, no other boards' counters); watchedBy is the public static map
    };
  }

  ghostWrite(text) {
    if (this.phase !== 'night') return;
    for (const w of String(text).split(/\s+/)) {
      const t = w.replace(/^[.,;:!?'"()\-*_]+|[.,;:!?'"()\-*_]+$/g, '');
      if (/^g[1-7]$/i.test(t)) this.queue.push(t.toUpperCase());
      else if (/^[A-Za-z]{1,14}$/.test(t)) this.queue.push(t);
    }
  }
  clearQueue() { this.queue = []; }

  step(now) {
    this.expireCalls(now);
    if (this.phase === 'between' && now >= this.nextRoundAt) this.startRound(now);
    if (this.phase !== 'night') return;
    if (this.queue.length && now >= this.nextTokenAt) {
      const w = this.queue.shift();
      if (/^WAIT$/i.test(w)) this.nextTokenAt = now + 1000;
      else this.token(w, now);
      if (this.phase === 'night' && this.queue.length < 4) this.emit('ghost:need', this.ghostView(now));
    }
    if (this.phase === 'night' && now - this.lastTokenAt >= this.rules.silenceMs) this.dragBack(now);
  }

  token(w, now) {
    const b = this.ghost;
    const m = /^G([1-7])$/.exec(w);
    this.spell.push(w);
    this.lastTokenAt = now; this.nextTokenAt = now + this.rules.tokenMs;
    const color = m ? COLORS[+m[1]] : '#e8f0ff';
    this.boards[b].flash(now);
    const loud = this.loudness(b);
    for (const o of Object.values(this.boards)) if (o.id !== b) o.count(now, this.sees(o.id).includes(b) ? color : null, loud[o.id].rank);
    this.emit('tick', { at: now });
    this.emit('loud', { at: now, loud });
    this.emit('flicker', { board: b, color, level: m ? 1 : 0.6, at: now });
    const n = this.spell.length;
    if (m && n >= 2 && /^JUMP$/i.test(this.spell[n - 2])) this.tryJump(+m[1], now);
  }

  tryJump(target, now) {
    if (this.spell.length < this.rules.minSpell || !this.allowedFrom(this.ghost).includes(target)) return;
    this.spells.push({ board: this.ghost, text: this.spell.join(' ') });
    this.spell = []; this.queue = [];
    this.ghost = target; this.history.push(target);
    this.resolveCalls(target, now);
    this.emit('event', { kind: 'moved', text: 'Something moved.' });
    if (target === this.map.host) return this.endRound(now);
    this.emit('ghost:interrupt', this.ghostView(now, `You jumped to G${target}.`));
    this.emitState(now);
  }

  dragBack(now) {
    this.lastTokenAt = now; this.spell = []; this.queue = [];
    if (this.history.length > 1) { this.history.pop(); this.ghost = this.history[this.history.length - 1]; }
    this.emit('event', { kind: 'drag', text: 'Silence. Something was dragged back.' });
    this.emit('ghost:interrupt', this.ghostView(now, 'You were silent for 10 s and were DRAGGED BACK.'));
  }

  endRound(now) {
    this.phase = 'between';
    this.nextRoundAt = now + this.rules.nextRoundMs;
    if (this.spell.length) this.spells.push({ board: this.ghost, text: this.spell.join(' ') });
    this.emit('roundEnd', { round: this.round, path: [...this.history], spells: this.spells, chains: Object.fromEntries(Object.entries(this.boards).map(([id, b]) => [id, verifyChain(b.lines)])) });
    this.emitState(now);
  }

  // ---- (3) the 30-second loop: call the next board, resolved the instant it jumps ----
  call(seat, board, now) {
    if (this.phase !== 'night' || this.calls.has(seat) || !this.seats.find((s) => s.seat === seat)) return false;
    const legal = this.allowedFrom(this.ghost);
    this.calls.set(seat, { board, at: now, legal: legal.length, kind: this.seats.find((s) => s.seat === seat).kind });
    this.emit('call', { seat, board, at: now });
    return true;
  }

  resolveCalls(entered, now) {
    for (const [seat, c] of this.calls) this.settle(seat, c, c.board === entered ? 'hit' : 'miss', entered, now);
  }

  expireCalls(now) {
    for (const [seat, c] of this.calls) if (now - c.at >= this.rules.callMs) this.settle(seat, c, 'expired', null, now);
  }

  settle(seat, c, result, entered, now) {
    this.calls.delete(seat);
    const s = this.stats[c.kind];
    s.calls++; if (result === 'hit') s.hits++; s.chance += c.legal ? 1 / c.legal : 0;
    const r = { seat, kind: c.kind, called: c.board, entered, result, legal: c.legal, latencyMs: now - c.at, at: now, round: this.round, level: this.level, watch: this.watchName };
    this.emit('result', r);
  }

  // ---- sound places: loudness at each board's mic. Ranking only, no triangulation (qfn). ----
  // L = a/(1+d^2) + b, d in layout grid units (row spacing = 1; NOT metres, NOT measured).
  // b = reflection floor. Default is the FLAT-ROOM case (qfn) until Dec 1 measures a real room.
  loudness(src, floor = this.rules.loudFloor) {
    const pos = {}; this.map.rows.forEach((row, y) => row.forEach((b, x) => (pos[b] = [row.length === 1 ? 0.5 : x, y])));
    const raw = Object.keys(pos).map((b) => {
      const [dx, dy] = [pos[b][0] - pos[src][0], pos[b][1] - pos[src][1]];
      return [+b, (1 / (1 + dx * dx + dy * dy) + floor) * (0.85 + 0.3 * this.rng())];   // +-15 % jitter (not measured)
    }).sort((a, b) => b[1] - a[1]);
    return Object.fromEntries(raw.map(([b, v], i) => [b, { level: Math.round(v * 100) / 100, rank: i + 1 }]));
  }

  // ---- the 5-second game: "it is on G<n> right now", resolved instantly ----
  locate(seat, board, now) {
    if (this.phase !== 'night') return null;
    const last = (this.lastLocate ||= {})[seat] ?? -Infinity;
    if (now - last < 5000) return null;
    this.lastLocate[seat] = now;
    const result = board === this.ghost ? 'hit' : 'miss';
    this.stats.locate.calls++; if (result === 'hit') this.stats.locate.hits++;
    const r = { seat, board, result, at: now, mode: 'locate', round: this.round };
    this.emit('located', r);
    return r;
  }

  // ---- (5) seats: agents fill them, a human replaces one ----
  join(name) {
    const s = this.seats.find((x) => x.kind === 'agent');
    if (!s) return null;
    s.kind = 'human'; s.name = String(name || 'guest').slice(0, 24);
    this.calls.delete(s.seat);
    return s.seat;
  }
  leave(seat) {
    const s = this.seats.find((x) => x.seat === seat);
    if (s) { s.kind = 'agent'; s.name = `agent-${seat}`; this.calls.delete(seat); }
  }

  state(now) {
    return {
      type: 'state', phase: this.phase, now, round: this.round, level: this.level, levels: this.map.levels.map((l) => l.name),
      watch: this.watchName, cams: this.cams, jumps: this.jumps, rows: this.map.rows, host: this.map.host,
      seats: this.seats.map((s) => ({ ...s })), stats: this.stats,
    };
  }
  emitState(now) { this.emit('state', this.state(now)); }
}
