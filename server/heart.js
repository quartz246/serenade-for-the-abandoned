// The Wind-Up Heart engine: a spring that runs down, seven organs (one per Galileo) that die in the order the
// steering file decides, and come back when someone winds the key. Pure logic: time enters only through tick(now).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const STEERING = fileURLToPath(new URL('../.kiro/steering/serenade.md', import.meta.url));

// the JSON block inside the steering markdown
export function loadRules(path = STEERING) {
  const md = readFileSync(path, 'utf8');
  const m = /```json\s*([\s\S]*?)```/.exec(md);
  if (!m) throw new Error('serenade.md has no ```json block');
  const r = JSON.parse(m[1]);
  if (!Array.isArray(r.organs) || r.organs.length !== 7) throw new Error('serenade.md must list 7 organs');
  return r;
}

export class Heart {
  constructor({ rules = loadRules(), now = 0, spring = 1 } = {}) {
    this.rules = rules;
    this.spring = spring;                      // 0..1
    this.t = now;
    this.organs = rules.organs.map((o) => ({ ...o, alive: spring > o.dieAt || (o.dieAt === 0 && spring > 0) }));
    this.begged = false;                       // "please wind me" once per run-down
    this.dead = spring <= 0;
    this.events = [];                          // drained by the caller
    this.turns = 0;                            // half-turns of the key since start
  }
  get rate() { return 1 / this.rules.runDownSeconds; }   // spring per second
  // a half-turn of the wind key (from the key sensor, or a browser click)
  wind(n = 1) {
    if (n <= 0) return;
    const was = this.spring;
    this.spring = Math.min(1, this.spring + n * this.rules.halfTurn);
    this.turns += n;
    this.events.push({ type: 'wind', from: was, to: this.spring });
    this._settle(was);
  }
  // measured spring level (from the dancer sensor), blended toward the model so one noisy reading can't kill an organ
  measure(level, weight = 0.3) {
    if (!(level >= 0 && level <= 1)) return;
    const was = this.spring;
    this.spring = was + (level - was) * weight;
    this._settle(was);
  }
  tick(now) {
    const dt = Math.max(0, (now - this.t) / 1000);
    this.t = now;
    if (dt === 0 || this.spring <= 0) return;
    const was = this.spring;
    this.spring = Math.max(0, this.spring - dt * this.rate);
    this._settle(was);
  }
  _settle(was) {
    const s = this.spring, h = this.rules.hysteresis;
    // deaths in the steering order (highest dieAt first), revivals in reverse
    const byDeath = [...this.organs].sort((a, b) => b.dieAt - a.dieAt);
    for (const o of byDeath) {
      const diesNow = o.dieAt === 0 ? s <= 0 : s <= o.dieAt;
      if (o.alive && diesNow) { o.alive = false; this.events.push({ type: 'sleep', board: o.board, organ: o.organ, line: o.sleep }); }
    }
    for (const o of byDeath.reverse()) {
      if (!o.alive && s >= o.dieAt + h && !(o.dieAt === 0 && s <= 0)) { o.alive = true; this.events.push({ type: 'wake', board: o.board, organ: o.organ, line: o.wake }); }
    }
    if (was > this.rules.lowAt && s <= this.rules.lowAt && !this.begged && s > 0) { this.begged = true; this.events.push({ type: 'low', line: this.rules.lines.low }); }
    if (s > this.rules.lowAt + h) this.begged = false;
    if (s <= 0 && !this.dead) { this.dead = true; this.events.push({ type: 'zero', line: this.rules.lines.zero }); }
    if (s > 0 && this.dead) this.dead = false;
    if (was < 1 && s >= 1) this.events.push({ type: 'full', line: this.rules.lines.full });
  }
  drain() { const e = this.events; this.events = []; return e; }
  // what a dancer / the waltz looks like at this spring level: turns per second, and how far out of tune
  waltz() { const s = this.spring; return { rps: s <= 0 ? 0 : 0.15 + 0.55 * Math.sqrt(s), detune: (1 - s) * 0.06 }; }
  state() {
    return { spring: +this.spring.toFixed(4), turns: this.turns, dead: this.dead, waltz: this.waltz(),
      organs: this.organs.map(({ board, organ, color, alive, dieAt }) => ({ board, organ, color, alive, dieAt })) };
  }
}

// key sensor: distance readings (mm) -> half-turn events. The key blade passing in front makes the distance drop.
export class KeyCounter {
  constructor({ near = 60, far = 90 } = {}) { this.near = near; this.far = far; this.blocked = false; }
  push(mm) {
    if (mm == null || !(mm > 0)) return 0;
    if (!this.blocked && mm < this.near) { this.blocked = true; return 1; }   // blade arrived: one half-turn
    if (this.blocked && mm > this.far) this.blocked = false;                  // blade left
    return 0;
  }
}

// dancer sensor: a paper flag on the platform passes once per turn -> turns per second -> spring level
export class PulseMeter {
  constructor({ near = 60, far = 90, fullRps = 0.7 } = {}) { this.near = near; this.far = far; this.fullRps = fullRps; this.blocked = false; this.last = null; this.rps = null; }
  push(mm, now) {
    if (mm == null || !(mm > 0)) return null;
    if (!this.blocked && mm < this.near) {
      this.blocked = true;
      if (this.last != null) { const p = (now - this.last) / 1000; if (p > 0.2 && p < 30) this.rps = 1 / p; }
      this.last = now;
    } else if (this.blocked && mm > this.far) this.blocked = false;
    if (this.last != null && now - this.last > 15000) this.rps = 0;           // no pass for 15 s: the platform stopped
    return this.level();
  }
  // inverse of Heart.waltz(): rps = 0.15 + 0.55*sqrt(s)
  level() { if (this.rps == null) return null; if (this.rps <= 0.15) return 0; return Math.min(1, ((this.rps - 0.15) / 0.55) ** 2); }
}
