// DAEMON mystery (owner, Dec 1): masks + sleepers + 3 questions.
// 7 minds, one per machine. One mind is IT. Each night: innocents nap for a while (light off),
// IT leaves its own machine (its light goes dark), slips into the victim's machine wearing a MASK
// (any living mind's colour) and kills it at an hour it chose. In the morning you get 3 questions:
// "What did your eye see at <hour>?" Innocents answer truthfully; IT lies. Accuse when sure.
// Deterministic given rng; no time inside.

export const MINDS = {
  1: { name: 'Ruby', color: '#ff3b3b' }, 2: { name: 'Amber', color: '#ff9f1c' },
  3: { name: 'Sunny', color: '#ffe14d' }, 4: { name: 'Moss', color: '#3dff8a' },
  5: { name: 'Mint', color: '#2ec4ff' }, 6: { name: 'Sky', color: '#5b6cff' },
  7: { name: 'Plum', color: '#c45bff' },
};
// Dead-end aisle: left row 1 3 5, right row 2 4 6, 7 at the dead end. Each eye watches 2 machines,
// each machine is watched by 2 eyes.
export const SEES = { 1: [2, 4], 2: [1, 3], 3: [4, 6], 4: [3, 5], 5: [6, 7], 6: [5, 7], 7: [1, 2] };
export const watchersOf = (m) => Object.keys(SEES).map(Number).filter((w) => SEES[w].includes(m));
export const HOURS = [1, 2, 3, 4, 5, 6];      // the night, 1 a.m. to 6 a.m.
// Tuned by simulation (Dec 1): sleeping eyes are shut; 1-hour naps so most witnesses are awake.
// Solved by morning 1/2/3/4 = 15/71/98/100 % for a sensible 3-question player. Always provable by the last morning; skill = proving it earlier.
export const RULES = { questionsPerMorning: 3, napHours: 1, loseAtAlive: 2 };

export class Mystery {
  constructor({ rng = Math.random, killer = null } = {}) {
    this.rng = rng;
    this.alive = new Set([1, 2, 3, 4, 5, 6, 7]);
    this.killer = killer ?? 1 + Math.floor(rng() * 7);
    this.night = 0;
    this.nights = [];          // full truth per night (revealed at the end)
    this.notes = [];           // every answer the player got
    this.phase = 'dusk';
    this.result = null;
  }

  // ---- night ----
  // plan from IT: { victim, hour, mask } (mask = a living mind id whose colour it wears, never its own)
  validPlan(p) {
    return p && this.alive.has(p.victim) && p.victim !== this.killer && HOURS.includes(p.hour)
      && this.alive.has(p.mask) && p.mask !== this.killer && p.mask !== p.victim;
  }

  runNight(plan) {
    if (this.phase !== 'dusk') throw new Error('not dusk');
    if (!this.validPlan(plan)) plan = this.fallbackPlan();
    this.night++;
    // each living innocent naps for napHours consecutive hours
    const naps = {};
    for (const m of this.alive) if (m !== this.killer) {
      const start = 1 + Math.floor(this.rng() * (HOURS.length - RULES.napHours + 1));
      naps[m] = HOURS.filter((h) => h >= start && h < start + RULES.napHours);
    }
    // what every machine's light showed each hour: [] = dark, [colours...] = minds inside
    const lights = {};
    for (const h of HOURS) {
      lights[h] = {};
      for (const m of this.alive) {
        if (m === this.killer) lights[h][m] = h === plan.hour ? [] : [m];           // away killing at the kill hour
        else if (m === plan.victim && h > plan.hour) lights[h][m] = [];             // dead after the kill
        else if (m === plan.victim && h === plan.hour) lights[h][m] = [m, plan.mask]; // two colours: victim + mask
        else lights[h][m] = naps[m].includes(h) ? [] : [m];
      }
    }
    // LAST WORDS: as it dies, the victim gets one true fact out: one living innocent it knows is not IT.
    const innocents = [...this.alive].filter((m) => m !== this.killer && m !== plan.victim);
    const lastWords = innocents.length ? innocents[Math.floor(this.rng() * innocents.length)] : null;
    const truth = { night: this.night, plan, naps, lights, lastWords };
    this.nights.push(truth);
    this.alive.delete(plan.victim);
    this.questionsLeft = RULES.questionsPerMorning;
    this.phase = 'morning';
    if (this.alive.size <= RULES.loseAtAlive) this.finish('lost');
    return this.morningNews();
  }

  fallbackPlan() {
    const others = [...this.alive].filter((m) => m !== this.killer);
    const victim = others[Math.floor(this.rng() * others.length)];
    const masks = others.filter((m) => m !== victim);
    return { victim, hour: HOURS[Math.floor(this.rng() * HOURS.length)], mask: masks[Math.floor(this.rng() * masks.length)], fallback: true };
  }

  morningNews() {
    const t = this.tonight();
    return { night: this.night, victim: t.plan.victim, hour: t.plan.hour, lastWords: t.lastWords, alive: [...this.alive] };
  }
  tonight() { return this.nights[this.nights.length - 1]; }

  // ---- what a mind's eye truly saw (null = it saw nothing: asleep, away, or dead) ----
  trueSight(witness, hour, night = this.night) {
    const t = this.nights[night - 1];
    if (!t) return null;
    // A sleeping mind's eye is shut; IT's eye sees nothing while IT is away killing; an erased machine sees nothing.
    if (witness === this.killer && hour === t.plan.hour) return null;
    if (witness !== this.killer && (t.naps[witness] || []).includes(hour)) return null;
    if (witness === t.plan.victim && hour >= t.plan.hour) return null;
    const out = {};
    for (const target of SEES[witness]) out[target] = t.lights[hour][target] ?? null;  // null = already dead before tonight
    return out;
  }

  // ---- the morning: 3 questions. lie = IT's answer (same shape as trueSight) ----
  ask(witness, hour, lie = undefined, night = this.night) {
    if (this.phase !== 'morning' || this.questionsLeft <= 0) return { error: 'no questions left' };
    if (!this.alive.has(witness)) return { error: 'that mind is gone' };
    // (an innocent who was asleep says so: its eye was shut)
    if (!HOURS.includes(hour) || night < 1 || night > this.night) return { error: 'bad hour or night' };
    this.questionsLeft--;
    let saw = this.trueSight(witness, hour, night);
    let lied = false;
    const t = this.nights[night - 1];
    // where the mind itself was at that hour: innocents truthfully; IT claims whatever it likes
    let me = (t.naps[witness] || []).includes(hour) ? 'asleep' : 'awake';
    if (witness === this.killer) {
      me = lie && lie.me === 'awake' ? 'awake' : 'asleep';
      saw = me === 'asleep' ? null : this.sanitizeLie(witness, lie.saw, saw);
      lied = JSON.stringify(saw) !== JSON.stringify(this.trueSight(witness, hour, night)) || me === 'awake';
    }
    const note = { night, witness, hour, saw, me, asleep: saw === null };
    this.notes.push(note);
    this._lies = (this._lies || 0) + (lied ? 1 : 0);
    return note;
  }

  // IT may claim anything about its own 2 targets, or claim it was asleep. Shape is enforced.
  sanitizeLie(witness, lie, fallback) {
    if (lie === null) return null;                  // IT claims it was asleep: eye shut, saw nothing
    if (!lie || typeof lie !== 'object') return fallback ?? null;
    const out = {};
    for (const target of SEES[witness]) {
      const v = lie[target];
      out[target] = Array.isArray(v) ? v.filter((c) => MINDS[c]).slice(0, 2) : [];
    }
    return out;
  }

  endMorning() {
    if (this.phase !== 'morning') return;
    this.phase = 'dusk';
  }

  // ---- accusation: right = win; wrong = that innocent is erased and the night goes on ----
  accuse(m) {
    if (this.phase !== 'morning' || !this.alive.has(m)) return { error: 'cannot accuse now' };
    if (m === this.killer) { this.finish('won'); return { correct: true }; }
    this.alive.delete(m);
    if (this.alive.size <= RULES.loseAtAlive) this.finish('lost');
    return { correct: false, erased: m };
  }

  finish(result) { this.phase = 'over'; this.result = result; }

  // ---- for the solver / tests: which minds are consistent with being IT, given TRUE sights ----
  // IT is dark in its own machine at every kill hour; an innocent napping then is dark too.
  suspectsFromTruth() {
    return [...this.alive].filter((m) => this.nights.every((t) => (t.lights[t.plan.hour][m] || []).length === 0));
  }

  publicState() {
    return {
      night: this.night, phase: this.phase, result: this.result, alive: [...this.alive],
      questionsLeft: this.questionsLeft ?? 0, notes: this.notes,
      deaths: this.nights.map((t) => ({ night: t.night, victim: t.plan.victim, hour: t.plan.hour, lastWords: t.lastWords })),
    };
  }

  reveal() {
    return { killer: this.killer, nights: this.nights.map((t) => ({ night: t.night, plan: t.plan, naps: t.naps })), lies: this._lies || 0 };
  }
}
