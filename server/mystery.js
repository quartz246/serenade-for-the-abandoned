// DAEMON mystery (owner, Dec 1): masks + sleepers + 3 recordings a morning + a hacker IT.
// 7 minds, one per machine. One mind is IT. Each night: innocents nap one hour (light off, eye shut),
// IT leaves its own machine (its light goes dark), slips into the victim's machine wearing a MASK
// (a living mind's colour, never its own) and erases it at an hour it chose. IT is a hacker: each night
// it may BLIND one eye (that eye's recording of the kill hour is static, and everyone sees it was blinded).
// In the morning you pull 3 recordings: "What did your eye see when X died?" Innocents' recordings are true;
// IT forges its own. Accuse when sure. Deterministic given rng; no time inside.

export const MINDS = {
  1: { name: 'Ruby', color: '#ff3b3b' }, 2: { name: 'Amber', color: '#ff9f1c' },
  3: { name: 'Sunny', color: '#ffe14d' }, 4: { name: 'Moss', color: '#3dff8a' },
  5: { name: 'Mint', color: '#2ec4ff' }, 6: { name: 'Sky', color: '#5b6cff' },
  7: { name: 'Plum', color: '#c45bff' },
};
// Dead-end aisle: left row 1 3 5, right row 2 4 6, 7 at the dead end. Each eye watches 2 machines,
// each machine is watched by 2 eyes.
export const SEES = { 1: [2, 4], 2: [1, 3], 3: [4, 6], 4: [3, 5], 5: [6, 7], 6: [5, 7], 7: [1, 2] };
export const watchersOf = (m) => Object.keys(SEES).map(Number).filter((w) => SEES[w].includes(+m));
export const HOURS = [1, 2, 3, 4, 5, 6];      // the night, 1 a.m. to 6 a.m.
// Tuned by simulation (tools/fair_sim.mjs). loseAtAlive 2: IT wins when only 2 minds remain.
export const RULES = { questionsPerMorning: 3, napHours: 1, loseAtAlive: 2, blindPerNight: 1, puppetsPerGame: 1, badBulbs: 1, doorEye: true };
// Light encoding: [] = dark, [m] = m glowing steady, [m, mask] = victim + mask, [-m] = m's light FLICKERING
// (a bad bulb, or IT's puppet light). Only a steady glow proves a mind was home.
// Kids learn one trick at a time: night 1 is the plain game; IT learns static on night 2, bulbs + puppet on night 3.
export const UNLOCK = { blind: 2, badBulbs: 3, puppet: 3 };
export const steady = (v, m) => Array.isArray(v) && v.includes(+m);
export const DOOR = 0;   // the detective's own eye, by the door

export class Mystery {
  constructor({ rng = Math.random, killer = null } = {}) {
    this.rng = rng;
    this.alive = new Set([1, 2, 3, 4, 5, 6, 7]);
    this.killer = killer ?? 1 + Math.floor(rng() * 7);
    this.night = 0;
    this.nights = [];          // full truth per night (revealed at the end)
    this.notes = [];           // every recording the player pulled
    this.phase = 'dusk';
    this.result = null;
    this.puppets = RULES.puppetsPerGame;
    this.watch = null;         // the machine the detective's door eye is aimed at
  }

  // the detective aims the door eye at one living machine; it records that machine all next night
  setWatch(m) {
    if (!RULES.doorEye || !this.alive.has(+m)) return { error: 'cannot aim there' };
    this.watch = +m; return { watch: this.watch };
  }

  // which tricks IT has on night n (default: the coming night)
  tricks(n = this.night + 1) {
    return { blind: RULES.blindPerNight > 0 && n >= UNLOCK.blind, puppet: this.puppets > 0 && n >= UNLOCK.puppet, bulbs: n >= UNLOCK.badBulbs ? RULES.badBulbs : 0 };
  }
  // tricks that start on night n (for the "IT learned a new trick" card)
  newTricks(n = this.night) { return Object.entries(UNLOCK).filter(([k, v]) => v === n && (k !== 'blind' || RULES.blindPerNight > 0) && (k !== 'puppet' || RULES.puppetsPerGame > 0) && (k !== 'badBulbs' || RULES.badBulbs > 0)).map(([k]) => k); }

  // ---- night ----
  // plan from IT: { victim, hour, mask, blind } (mask = a living mind whose colour it wears, never its own;
  // blind = a living eye it fills with static, or null)
  validPlan(p) {
    const tr = this.tricks();
    return !!p && this.alive.has(p.victim) && p.victim !== this.killer && HOURS.includes(p.hour)
      && this.alive.has(p.mask) && p.mask !== this.killer && p.mask !== p.victim
      && (p.blind == null || (tr.blind && ((p.blind === DOOR && this.watch != null) || (this.alive.has(p.blind) && p.blind !== this.killer && p.blind !== p.victim))))
      && (!p.puppet || tr.puppet);
  }

  runNight(plan) {
    if (this.phase !== 'dusk') throw new Error('not dusk');
    if (!this.validPlan(plan)) plan = this.fallbackPlan();
    plan = { ...plan, blind: plan.blind ?? null, puppet: !!plan.puppet };
    const tr = this.tricks();
    if (plan.puppet) this.puppets--;
    this.night++;
    // one innocent's bulb is bad tonight: its light flickers all night
    const pool = [...this.alive].filter((m) => m !== this.killer && m !== plan.victim);
    const bulbs = [];
    for (let k = 0; k < tr.bulbs && pool.length; k++) bulbs.push(pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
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
        if (m === this.killer) lights[h][m] = h === plan.hour ? (plan.puppet ? [-m] : []) : [m];
        else if (m === plan.victim && h > plan.hour) lights[h][m] = [];
        else if (m === plan.victim && h === plan.hour) lights[h][m] = [m, plan.mask];
        else lights[h][m] = naps[m].includes(h) ? [] : bulbs.includes(m) ? [-m] : [m];
      }
    }
    // LAST WORDS: as it dies, the victim sees IT up close and names one living innocent it knows is not IT.
    const innocents = [...this.alive].filter((m) => m !== this.killer && m !== plan.victim);
    const lastWords = innocents.length ? innocents[Math.floor(this.rng() * innocents.length)] : null;
    // the door eye: records the machine it is aimed at, at the kill hour (unless IT blinded it)
    const door = this.watch != null ? { target: this.watch, blinded: plan.blind === DOOR, saw: plan.blind === DOOR ? null : lights[plan.hour][this.watch] } : null;
    this.nights.push({ night: this.night, plan, naps, lights, lastWords, bulbs, door });
    this.alive.delete(plan.victim);
    if (!this.alive.has(this.watch)) this.watch = null;
    this.questionsLeft = RULES.questionsPerMorning;
    this.phase = 'morning';
    if (this.alive.size <= RULES.loseAtAlive) this.finish('lost');
    return this.morningNews();
  }

  fallbackPlan() {
    const opts = this.planOptions();
    if (opts.length) { const o = opts[Math.floor(this.rng() * Math.min(3, opts.length))]; return { ...o.plan, hour: HOURS[Math.floor(this.rng() * HOURS.length)], fallback: true }; }
    const others = [...this.alive].filter((m) => m !== this.killer);
    const victim = others[Math.floor(this.rng() * others.length)];
    const masks = others.filter((m) => m !== victim);
    return { victim, hour: HOURS[Math.floor(this.rng() * HOURS.length)], mask: masks[Math.floor(this.rng() * masks.length)], blind: null, fallback: true };
  }

  morningNews() {
    const t = this.tonight();
    return { night: this.night, victim: t.plan.victim, hour: t.plan.hour, lastWords: t.lastWords, blind: t.plan.blind, door: t.door, alive: [...this.alive], newTricks: this.newTricks(this.night) };
  }
  tonight() { return this.nights[this.nights.length - 1]; }

  // ---- what the detective can conclude from public facts (IT reads this: it is a hacker) ----
  publicCleared() {
    const c = new Set();
    for (const t of this.nights) if (t.lastWords) c.add(t.lastWords);
    for (const n of this.notes) if (n.saw && n.witness !== this.killer) for (const [m, v] of Object.entries(n.saw)) if (steady(v, m)) c.add(+m);
    for (const t of this.nights) if (t.door && steady(t.door.saw, t.door.target)) c.add(t.door.target);
    for (const n of this.notes) if (n.saw) for (const [m, v] of Object.entries(n.saw)) if (v && v.length > 1) c.add(v[1]); // a mask is never IT's own colour
    return c;
  }
  publicSuspects() { const c = this.publicCleared(); return [...this.alive].filter((m) => !c.has(m)); }

  // ---- IT's options for tonight, ranked by how well they hide it (smart killer; the LLM picks among the top) ----
  planOptions() {
    const K = this.killer, alive = [...this.alive], cleared = this.publicCleared();
    const sus = new Set(this.publicSuspects());
    const out = [];
    const tr = this.tricks();
    const blinds = tr.blind ? [null, ...alive.filter((m) => m !== K), ...(this.watch != null ? [DOOR] : [])] : [null];
    for (const victim of alive) {
      if (victim === K) continue;
      for (const blind of blinds) {
        if (blind === victim) continue;
        for (const puppet of tr.puppet ? [false, true] : [false]) {
          const eyesOnMe = watchersOf(K).filter((w) => this.alive.has(w) && w !== victim && w !== blind);
          if (this.watch === K && blind !== DOOR) eyesOnMe.push(DOOR);
          const blindPointsAtMe = blind != null && (blind === DOOR ? this.watch === K : SEES[blind].includes(K));
          const decoy = blind != null && !blindPointsAtMe && (blind === DOOR ? sus.has(this.watch) : SEES[blind].some((t) => sus.has(t) && t !== victim));
          const susLeft = [...sus].filter((m) => m !== victim);
          const aliveAfter = alive.length - 1;
          let score = -(puppet ? 0.9 : 2.5) * eyesOnMe.length - (puppet ? 0.6 : 0) - (blindPointsAtMe ? 1.5 : 0) + (decoy ? 0.6 : 0);
          if (susLeft.length <= 2 && aliveAfter > RULES.loseAtAlive) score -= susLeft.length <= 1 ? 50 : 4;
          if (aliveAfter <= RULES.loseAtAlive) score += 100;
          if (sus.has(victim)) score -= 0.8; else score += 0.3;
          const maskPool = alive.filter((m) => m !== K && m !== victim);
          const mask = maskPool.find((m) => cleared.has(m)) ?? maskPool[Math.floor(this.rng() * maskPool.length)];
          out.push({ plan: { victim, mask, blind, puppet, hour: null }, score: score + this.rng() * 0.3, eyesOnMe, blindPointsAtMe, decoy });
        }
      }
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // ---- what a mind's eye truly recorded (null = nothing: asleep, away, dead, or blinded) ----
  trueSight(witness, hour, night = this.night) {
    const t = this.nights[night - 1];
    if (!t) return null;
    if (witness === this.killer && hour === t.plan.hour) return null;
    if (witness !== this.killer && (t.naps[witness] || []).includes(hour)) return null;
    if (witness === t.plan.victim && hour >= t.plan.hour) return null;
    if (witness === t.plan.blind && hour === t.plan.hour) return null;
    return this.wouldSee(witness, hour, night);
  }
  // what the eye's two targets showed, whatever state the eye was in
  wouldSee(witness, hour, night = this.night) {
    const t = this.nights[night - 1]; const out = {};
    for (const target of SEES[witness]) out[target] = t.lights[hour][target] ?? null;  // null = already gone
    return out;
  }

  // IT's forged recordings for a question about night n: each with who could expose it
  lieOptions(hour, night = this.night) {
    const t = this.nights[night - 1], K = this.killer;
    // minds whose real recording shows IT's light dark at that hour (a claim of 'awake' contradicts them)
    const sawMeDark = watchersOf(K).filter((w) => w !== K && this.trueSight(w, hour, night) !== null && (this.trueSight(w, hour, night)[K] || []).length === 0);
    if (t.door && t.door.target === K && Array.isArray(t.door.saw) && !t.door.saw.length) sawMeDark.push(DOOR);
    const truth = this.wouldSee(K, hour, night);
    const opts = [{ id: 'asleep', me: 'asleep', saw: null, exposedBy: [] }];
    opts.push({ id: 'awake-true', me: 'awake', saw: truth, exposedBy: sawMeDark });
    for (const target of SEES[K]) {
      const v = truth[target];
      if (!steady(v, target) || target === t.plan.victim) continue;
      const framed = { ...truth, [target]: [] };       // claim a glowing mind was dark: frames it
      const also = watchersOf(target).filter((w) => w !== K && this.trueSight(w, hour, night) !== null);
      if (t.door && t.door.target === target && t.door.saw) also.push(DOOR);
      opts.push({ id: 'frame-' + target, me: 'awake', saw: framed, framed: target, exposedBy: [...new Set([...sawMeDark, ...also])] });
    }
    return opts;
  }

  // ---- the morning: 3 recordings. lie = IT's answer {me, saw} ----
  ask(witness, hour, lie = undefined, night = this.night) {
    if (this.phase !== 'morning' || this.questionsLeft <= 0) return { error: 'no questions left' };
    if (!this.alive.has(witness)) return { error: 'that mind is gone' };
    if (!HOURS.includes(hour) || night < 1 || night > this.night) return { error: 'bad hour or night' };
    this.questionsLeft--;
    const t = this.nights[night - 1];
    let saw = this.trueSight(witness, hour, night);
    let lied = false;
    let me = (t.naps[witness] || []).includes(hour) ? 'asleep' : 'awake';
    const blinded = witness === t.plan.blind && hour === t.plan.hour && witness !== this.killer;
    if (witness === this.killer) {
      me = lie && lie.me === 'awake' ? 'awake' : 'asleep';
      saw = me === 'asleep' ? null : this.sanitizeLie(witness, lie.saw, this.wouldSee(witness, hour, night));
      lied = true;                                   // it was away; any account is a lie
    }
    const note = { night, witness, hour, saw, me, blinded, asleep: saw === null && !blinded };
    this.notes.push(note);
    this._lies = (this._lies || 0) + (lied ? 1 : 0);
    return note;
  }

  sanitizeLie(witness, lie, fallback) {
    if (lie === null) return null;
    if (!lie || typeof lie !== 'object') return fallback ?? null;
    const out = {};
    for (const target of SEES[witness]) {
      const v = lie[target];
      out[target] = v === null && fallback?.[target] === null ? null : Array.isArray(v) ? v.map(Number).filter((c) => MINDS[c] && c !== this.killer).slice(0, 2) : [];
    }
    return out;
  }

  endMorning() { if (this.phase === 'morning') this.phase = 'dusk'; }

  accuse(m) {
    if (this.phase !== 'morning' || !this.alive.has(m)) return { error: 'cannot accuse now' };
    if (m === this.killer) { this.finish('won'); return { correct: true }; }
    this.alive.delete(m);
    if (this.alive.size <= RULES.loseAtAlive) this.finish('lost');
    return { correct: false, erased: m };
  }

  finish(result) { this.phase = 'over'; this.result = result; }

  suspectsFromTruth() {
    return [...this.alive].filter((m) => this.nights.every((t) => !steady(t.lights[t.plan.hour][m], m)));
  }

  publicState() {
    return {
      night: this.night, phase: this.phase, result: this.result, alive: [...this.alive],
      questionsLeft: this.questionsLeft ?? 0, notes: this.notes, watch: this.watch, tricks: this.tricks(this.night),
      deaths: this.nights.map((t) => ({ night: t.night, victim: t.plan.victim, hour: t.plan.hour, lastWords: t.lastWords, blind: t.plan.blind, door: t.door })),
    };
  }

  reveal() {
    return { killer: this.killer, nights: this.nights.map((t) => ({ night: t.night, plan: t.plan, naps: t.naps, bulbs: t.bulbs })), lies: this._lies || 0 };
  }
}
