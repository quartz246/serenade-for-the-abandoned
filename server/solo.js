// DAEMON single player. Deterministic engine: time only enters through step(now).
// Rules (owner, Nov 30): the FUNNEL. No loop. Boards face the host G1 (see funnel.js).
// A level = which camera-visible jumps are open; the ghost goes from the back row to the host.
// The board you watch from glows green; if the ghost's path jumps onto your green board, it has you.
// The host and back-row cameras are locked (those seats would win every level).
// Kept: writing is light, 10 s silence drags it back, it sees only through its own board's camera,
// one gun (real reboot), 20 words per jump, at most one word per 0.4 s.
import { EventEmitter } from 'node:events';
import { N, COLORS } from './graph.js';
import { HOST, LOCKED, SEATS, sees, legalNext, level as funnelLevel, LEVELS } from './funnel.js';

export const SOLO_RULES = {
  tokenMs: 400,      // at most one word per 0.4 s
  minSpell: 20,      // 20 words before a jump (>= 8 s of light)
  silenceMs: 10000,  // 10 s without a word -> dragged back one board
  switchMs: 1500,    // camera switch: 1.5 s of static (owner's yes pending on the number)
  rechargeMs: 60000, // gun recharge after a shot
  rebootMs: 66000,   // measured on a real Galileo Gen 1, Nov 30
  waitMs: 1000,      // the ghost's WAIT word: 1 s of darkness (still counts toward silence)
};

export const WORD_RE = /^(?:[A-Za-z]{1,14}|G[1-7])$/;

export class Solo extends EventEmitter {
  constructor({ rules = {}, rng = Math.random, level = 1, startCam = null } = {}) {
    super();
    this.rules = { ...SOLO_RULES, ...rules };
    this.rng = rng;
    this.phase = 'ready';
    this.level = Math.max(1, Math.min(LEVELS.length, level));
    const L = funnelLevel(this.level);
    this.host = HOST;
    this.openJumps = L.open;      // [[from, to], ...] drawn on the map
    this.open = L.routes;         // every route those jumps allow (the ghost may switch between them)
    this.startCam = startCam;
    this.cam = null;              // board you watch from = your green light
    this.switching = null;        // { to, at } while the camera warms up
    this.dark = new Map();        // board -> back-at
    this.gunFiredAt = null;
  }

  start(now) {
    const route = this.open[Math.floor(this.rng() * this.open.length)];
    this.ghost = route[0];
    // your first camera: not the host, not the ghost's board, and out of sight both ways if possible
    const ok = (w) => SEATS.includes(w) && w !== this.ghost;
    const hidden = SEATS.filter((w) => ok(w) && !sees(w).includes(this.ghost) && !sees(this.ghost).includes(w));
    const pool = hidden.length ? hidden : SEATS.filter(ok);
    this.cam = this.startCam && ok(this.startCam) ? this.startCam : pool[Math.floor(this.rng() * pool.length)];
    this.history = [this.ghost];
    this.path = [this.ghost];
    this.spell = [];
    this.spells = [];
    this.queue = [];
    this.lastWordAt = now;
    this.nextWordAt = now;
    this.startedAt = now;
    this.phase = 'night';
    this.lastGhostSeen = this.ghostSees();
    this.emitState(now);
    this.emit('ghost:need', this.ghostView(now, 'The night starts.'));
  }

  // ---- what each side can see ----
  green() { return this.switching || this.dark.has(this.cam) ? null : this.cam; }

  playerSees() {
    if (this.switching || this.dark.has(this.cam)) return [];
    return sees(this.cam);
  }

  ghostSees() {
    return sees(this.ghost).map((b) => ({ board: b, dark: this.dark.has(b), green: this.green() === b }));
  }

  ghostView(now, note = '') {
    return {
      board: this.ghost,
      sees: this.ghostSees(),
      words: this.spell.length,
      minSpell: this.rules.minSpell,
      legal: legalNext(this.history, this.open).filter((b) => !this.dark.has(b)),
      host: this.host,
      visited: [...this.history],
      silentFor: Math.round((now - this.lastWordAt) / 100) / 10,
      note,
    };
  }

  // ---- the ghost's pen ----
  ghostWrite(text) {
    if (this.phase !== 'night') return;
    for (const w of String(text).split(/\s+/)) {
      const t = w.replace(/^[.,;:!?'"()\-*_]+|[.,;:!?'"()\-*_]+$/g, ''); // trim edge punctuation only
      if (/^g[1-7]$/i.test(t)) this.queue.push(t.toUpperCase());
      else if (WORD_RE.test(t)) this.queue.push(t);                    // anything with symbols/digits inside is dropped
    }
  }

  clearQueue() { this.queue = []; }

  step(now) {
    if (this.phase !== 'night') return;
    for (const [b, at] of this.dark) if (now >= at) { this.dark.delete(b); this.emit('event', { kind: 'boot', text: `G${b} is back up.` }); this.viewChanged(now); }
    if (this.switching && now >= this.switching.at) {
      this.cam = this.switching.to; this.switching = null;
      this.viewChanged(now);
    }
    if (this.queue.length && now >= this.nextWordAt) {
      const w = this.queue.shift();
      if (/^WAIT$/i.test(w)) { this.nextWordAt = now + this.rules.waitMs; }
      else this.word(w, now);
      if (this.phase === 'night' && this.queue.length < 4) this.emit('ghost:need', this.ghostView(now));
    }
    if (this.phase === 'night' && now - this.lastWordAt >= this.rules.silenceMs) this.dragBack(now);
    this.emitState(now);
  }

  word(w, now) {
    const g = this.ghost;
    const m = /^G([1-7])$/.exec(w);
    this.spell.push(w);
    this.lastWordAt = now;
    this.nextWordAt = now + this.rules.tokenMs;
    const color = m ? COLORS[+m[1]] : '#e8f0ff';
    this.emit('tick', { at: now });
    if (this.playerSees().includes(g)) this.emit('flicker', { board: g, color, level: m ? 1 : 0.6, at: now });
    const n = this.spell.length;
    if (m && n >= 2 && /^JUMP$/i.test(this.spell[n - 2])) this.tryJump(+m[1], now);
  }

  tryJump(target, now) {
    if (this.spell.length < this.rules.minSpell) return;
    if (!legalNext(this.history, this.open).includes(target) || this.dark.has(target)) return;
    this.spells.push({ board: this.ghost, text: this.spell.join(' ') });
    this.spell = [];
    this.queue = [];
    if (target === this.green()) {
      this.ghost = target; this.path.push(target);
      return this.end('caught', now);
    }
    if (target === this.host) {
      this.ghost = target; this.path.push(target);
      return this.end('lost', now);   // it reached the host: it's in
    }
    this.ghost = target;
    this.history.push(target);
    this.path.push(target);
    this.emit('event', { kind: 'moved', text: 'Something moved.' });
    this.viewChanged(now, `You jumped to G${target}.`);
  }

  dragBack(now) {
    this.lastWordAt = now;
    this.spell = [];
    this.queue = [];
    if (this.history.length > 1) { this.history.pop(); this.ghost = this.history[this.history.length - 1]; this.path.push(this.ghost); }
    this.emit('event', { kind: 'drag', text: 'Silence. Something was dragged back.' });
    this.viewChanged(now, 'You went silent for 10 s and were DRAGGED BACK.');
  }

  // Wake the ghost when what its camera shows has changed.
  viewChanged(now, note = '') {
    if (this.phase !== 'night') return;
    const v = this.ghostSees();
    const key = JSON.stringify(v);
    if (note || key !== JSON.stringify(this.lastGhostSeen)) {
      this.lastGhostSeen = v;
      this.emit('ghost:interrupt', this.ghostView(now, note || 'What your camera shows just changed.'));
    }
  }

  // ---- the player ----
  switchTo(board, now) {
    if (this.phase !== 'night' || board < 1 || board > N || LOCKED.includes(board) || board === this.cam && !this.switching) return;
    this.switching = { to: board, at: now + this.rules.switchMs };
    this.viewChanged(now); // your green goes out while the camera warms up
    this.emitState(now);
  }

  gunCharge(now) { return this.gunFiredAt === null ? 1 : Math.min(1, (now - this.gunFiredAt) / this.rules.rechargeMs); }

  shoot(board, now) {
    if (this.phase !== 'night' || this.gunCharge(now) < 1 || board < 1 || board > N) return;
    this.gunFiredAt = now;
    this.emit('event', { kind: 'shot', board, text: `You fire. G${board} goes down.` });
    if (board === this.ghost) return this.end('won', now);
    this.dark.set(board, now + this.rules.rebootMs);
    this.emit('event', { kind: 'miss', board, text: `Nothing on G${board}. It is dark for a minute. Your gun is empty.` });
    this.viewChanged(now);
    this.emitState(now);
  }

  end(result, now) {
    this.phase = result;
    if (this.spell.length) this.spells.push({ board: this.ghost, text: this.spell.join(' ') });
    this.emit('end', { result, path: this.path, spells: this.spells, seconds: Math.round((now - this.startedAt) / 1000) });
    this.emitState(now);
  }

  state(now) {
    return {
      type: 'state', phase: this.phase, now,
      level: this.level, maxLevel: LEVELS.length, host: this.host, locked: LOCKED,
      openJumps: this.openJumps, routes: this.open.length,
      cam: this.cam, switching: this.switching ? { to: this.switching.to, at: this.switching.at } : null,
      sees: this.playerSees(), dark: [...this.dark.keys()],
      gun: { charge: this.gunCharge(now), ready: this.gunCharge(now) >= 1 },
      rules: { switchMs: this.rules.switchMs, minSpell: this.rules.minSpell },
    };
  }

  emitState(now) {
    const s = this.state(now);
    const key = JSON.stringify({ ...s, now: 0, gun: { ...s.gun, charge: Math.round(s.gun.charge * 50) } });
    if (key !== this._lastState) { this._lastState = key; this.emit('state', s); }
  }
}
