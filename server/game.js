// DAEMON rules engine. Deterministic: time only enters through step(now).
// Implements OUR RULES (DESIGN.md, owner approved Nov 30):
//  1 writing is light   2 it can't go dark   3 it sees only through its own camera
//  4 one gun            5 one camera each, meetings, votes   6 no clock; levels = open routes
import { EventEmitter } from 'node:events';
import { N, COLORS, sees, levelRoutes, legalNext } from './graph.js';

export const RULES = {
  tokenMs: 400,        // a board accepts at most 1 token per 0.4 s
  minSpell: 20,        // a spell needs at least 20 tokens -> a jump shows >= 8 s of light
  silenceMs: 10000,    // 10 s without a token -> dragged back one board
  rechargeMs: 60000,   // gun recharge after any shot
  rebootMs: 66000,     // measured on G1 (Galileo Gen 1, factory image), Nov 30: ~66 s to network
  meetingMs: 45000,
};

const BOARD_RE = /^G([1-7])$/;

export class Game extends EventEmitter {
  constructor({ level = 1, host = 1, rules = {}, rng = Math.random } = {}) {
    super();
    this.rules = { ...RULES, ...rules };
    this.rng = rng;
    this.level = level;
    this.host = host;
    this.phase = 'lobby';
    this.seats = Array.from({ length: N }, (_, i) => ({ seat: i + 1, kind: 'empty', name: '' }));
    this.notes = [];
    this.votes = new Map(); // seat -> board
    this.dark = new Map();  // board -> back-at ms
    this.meetingsUsed = new Set();
  }

  // ---- lifecycle ----
  start(now) {
    this.open = levelRoutes(this.level, this.host);
    this.route = this.open[Math.floor(this.rng() * this.open.length)]; // the ghost's secret intent (it may change its mind within open routes)
    this.history = [this.route[0]];
    this.spell = [];
    this.spells = [];
    this.queue = [];
    this.lastTokenAt = now;
    this.nextTokenAt = now;
    this.gunReadyAt = now;
    this.gunFiredAt = null;
    this.meeting = null;
    this.nightStartedAt = now;
    this.phase = 'night';
    this.emit('event', { kind: 'info', board: null, text: `Night falls. Level ${this.level}. Something is writing.` });
    this.emit('ghost:need', this.ghostView(now));
    this.emitState(now);
  }

  get ghostBoard() { return this.history[this.history.length - 1]; }

  // ---- the ghost's pen ----
  ghostWrite(text) {
    if (this.phase !== 'night' && this.phase !== 'meeting') return;
    for (const w of String(text).split(/\s+/)) if (w) this.queue.push(w);
  }

  ghostView(now) {
    const b = this.ghostBoard;
    const [s1, s2] = sees(b);
    return {
      board: b,
      history: [...this.history],
      seesBoards: [s1, s2].map((x) => ({ board: x, dark: this.dark.has(x), isHost: x === this.host })),
      hostGunCharge: [s1, s2].includes(this.host) ? this.gunCharge(now) : null,
      legalNext: legalNext(this.history, this.open).filter((x) => !this.dark.has(x)),
      spellSoFar: this.spell.length,
      minSpell: this.rules.minSpell,
      host: this.host,
    };
  }

  // ---- time ----
  step(now) {
    if (this.phase !== 'night' && this.phase !== 'meeting') return;
    for (const [b, at] of this.dark) if (now >= at) { this.dark.delete(b); this.emit('event', { kind: 'boot', board: b, text: `G${b} is back.` }); this.emitState(now); }
    if (this.gunFiredAt !== null && now >= this.gunReadyAt) { this.gunFiredAt = null; this.emit('event', { kind: 'recharged', board: this.host, text: 'The gun is charged.' }); this.emitState(now); }

    if (this.phase === 'meeting') {
      if (now >= this.meeting.endsAt) this.endMeeting(now);
      return; // the room is frozen: no tokens, no silence clock
    }

    if (this.queue.length && now >= this.nextTokenAt) {
      this.emitToken(this.queue.shift(), now);
      if (this.queue.length < 6) this.emit('ghost:need', this.ghostView(now));
    } else if (!this.queue.length && now - this.lastTokenAt >= this.rules.silenceMs) {
      this.dragBack(now);
    }
  }

  emitToken(tok, now) {
    const b = this.ghostBoard;
    const m = BOARD_RE.exec(tok.replace(/[^\w]/g, ''));
    const color = m ? COLORS[+m[1]] : '#e8f0ff';
    this.spell.push(tok);
    this.lastTokenAt = now;
    this.nextTokenAt = now + this.rules.tokenMs;
    this.emit('flicker', { board: b, color, level: m ? 1 : 0.6, at: now });
    this.emit('tick', { at: now });
    // A jump is the last two tokens: "JUMP Gx"
    const n = this.spell.length;
    if (m && n >= 2 && /^JUMP$/i.test(this.spell[n - 2])) this.tryJump(+m[1], now);
  }

  tryJump(target, now) {
    if (this.spell.length < this.rules.minSpell) return; // too short: the spell just keeps going
    if (!legalNext(this.history, this.open).includes(target)) return;
    if (this.dark.has(target)) return;
    this.spells.push({ board: this.ghostBoard, text: this.spell.join(' ') });
    this.history.push(target);
    this.spell = [];
    this.queue = []; // the old board's unwritten words die with the move
    if (target === this.host) return this.end('lost', now);
    this.emit('ghost:need', this.ghostView(now));
  }

  dragBack(now) {
    this.lastTokenAt = now;
    this.spell = [];
    if (this.history.length > 1) this.history.pop();
    this.emit('event', { kind: 'drag', board: null, text: 'Silence. Something was dragged back.' });
    this.emit('ghost:need', { ...this.ghostView(now), dragged: true });
  }

  // ---- the crowd ----
  join(name, kind = 'human') {
    const s = this.seats.find((x) => x.kind === 'empty');
    if (!s) return null;
    s.kind = kind; s.name = name;
    return s.seat;
  }

  leave(seat) {
    const s = this.seats[seat - 1];
    if (s) { s.kind = 'empty'; s.name = ''; }
    this.votes.delete(seat);
  }

  get quorum() {
    const voters = this.seats.filter((s) => s.kind !== 'empty').length;
    return Math.max(1, Math.ceil(voters / 2));
  }

  gunCharge(now) {
    if (this.gunFiredAt === null) return 1;
    return Math.min(1, (now - this.gunFiredAt) / this.rules.rechargeMs);
  }

  note(seat, text, now) {
    this.notes.push({ seat, name: this.seats[seat - 1]?.name || '', text: String(text).slice(0, 400), at: now });
  }

  vote(seat, board, now) {
    if (this.phase !== 'night' && this.phase !== 'meeting') return;
    if (!board) this.votes.delete(seat); else this.votes.set(seat, board);
    const count = [...this.votes.values()].filter((b) => b === board).length;
    if (board && count >= this.quorum && this.gunCharge(now) >= 1) this.fire(board, now);
    this.emitState(now);
  }

  fire(board, now) {
    this.votes.clear();
    this.gunFiredAt = now;
    this.gunReadyAt = now + this.rules.rechargeMs;
    this.emit('reboot', { board });
    this.emit('event', { kind: 'shot', board, text: `The gun fires. G${board} goes down.` });
    if (this.phase === 'meeting') this.meeting = null, this.phase = 'night', this.lastTokenAt = now, this.nextTokenAt = now;
    if (board === this.ghostBoard) {
      this.emit('event', { kind: 'hit', board, text: `G${board} screamed mid-spell. It is dead.` });
      return this.end('won', now);
    }
    this.dark.set(board, now + this.rules.rebootMs);
    this.emit('event', { kind: 'miss', board, text: `Nothing on G${board}. Its camera is dark now.` });
  }

  callMeeting(seat, now) {
    if (this.phase !== 'night' || this.meetingsUsed.has(seat)) return false;
    this.meetingsUsed.add(seat);
    this.phase = 'meeting';
    this.meeting = { endsAt: now + this.rules.meetingMs, notes: [...this.notes] };
    this.emit('event', { kind: 'meeting', board: null, text: `Seat ${seat} called a meeting. The room freezes.` });
    this.emitState(now);
    return true;
  }

  endMeeting(now) {
    this.meeting = null;
    this.phase = 'night';
    this.lastTokenAt = now; this.nextTokenAt = now; // the ghost is not punished for the freeze
    this.emitState(now);
  }

  end(result, now) {
    this.phase = result;
    if (this.spell.length) this.spells.push({ board: this.ghostBoard, text: this.spell.join(' ') });
    this.emit('end', { result, path: [...this.history], spells: this.spells });
    this.emitState(now);
  }

  // ---- views ----
  state(now) {
    return {
      type: 'state',
      phase: this.phase,
      now,
      level: this.level,
      host: this.host,
      nightStartedAt: this.nightStartedAt ?? null,
      gun: { charge: this.gunCharge(now), ready: this.gunCharge(now) >= 1 },
      dark: [...this.dark.keys()],
      seats: this.seats.map((s) => ({ ...s })),
      votes: Object.fromEntries([...this.votes.values()].reduce((m, b) => m.set(b, (m.get(b) || 0) + 1), new Map())),
      quorum: this.quorum,
      meeting: this.meeting ? { endsAt: this.meeting.endsAt, notes: this.meeting.notes } : null,
    };
  }

  emitState(now) { this.emit('state', this.state(now)); }
}
