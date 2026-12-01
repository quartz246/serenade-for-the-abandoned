// Fairness sim for the mystery: a sensible human-like detective vs the smart (hacker) IT.
// env: N games, BLIND=0/1, SMART=0/1. Prints % solved by each morning and overall win rate.
import { Mystery, RULES, SEES } from '../server/mystery.js';
RULES.blindPerNight = process.env.BLIND === '0' ? 0 : 1;
RULES.puppetsPerGame = +(process.env.PUPPET ?? 1); RULES.badBulbs = +(process.env.BULB ?? 1); RULES.doorEye = process.env.DOOR !== '0';
const SMART = process.env.SMART !== '0', N = +process.env.N || 5000;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
let wins = 0, wrongNames = 0; const solvedAt = {};
for (let k = 0; k < N; k++) {
  const g = new Mystery();
  let caught = null;
  while (g.phase !== 'over') {
    let plan;
    if (SMART) { const o = g.planOptions()[0]; plan = { ...o.plan, hour: pick([1, 2, 3, 4, 5, 6]) }; }
    else { const others = [...g.alive].filter((m) => m !== g.killer); const v = pick(others); plan = { victim: v, hour: pick([1, 2, 3, 4, 5, 6]), mask: pick(others.filter((m) => m !== v)), blind: null }; }
    const news = g.runNight(plan); if (g.phase === 'over') break;
    // door eye: aim at a suspect for the coming night (a sensible player picks the suspect fewest eyes cover)
    // 3 recordings: cover the most unresolved suspects across any death, skip blinded eyes
    for (let q = 0; q < RULES.questionsPerMorning; q++) {
      const sus = new Set(g.publicSuspects());
      let best = null, bs = 0;
      for (const d of g.nights) for (const w of g.alive) {
        if (g.notes.some((n) => n.night === d.night && n.witness === w) || w === d.plan.blind) continue;
        const covered = (t) => g.notes.some((n) => n.night === d.night && n.saw && n.saw[t] !== undefined);
        const s = SEES[w].filter((t) => sus.has(t) && !covered(t)).length + (d.night === g.night ? 0.1 : 0) + Math.random() * 0.01;
        if (s > bs) { bs = s; best = [w, d]; }
      }
      if (!best || bs < 1) break;
      const [w, d] = best;
      let lie;
      if (w === g.killer) { const opts = g.lieOptions(d.plan.hour, d.night); lie = SMART ? opts.filter((o) => !o.exposedBy.length).pop() || opts[0] : pick(opts); }
      g.ask(w, d.plan.hour, lie, d.night);
    }
    // caught: claimed awake but someone recorded its light dark at that hour
    for (const n of g.notes) if (n.me === 'awake' && g.notes.some((o) => o.night === n.night && o.saw && Array.isArray(o.saw[n.witness]) && !o.saw[n.witness].length && o.witness !== n.witness && g.killer !== o.witness)) caught = n.witness;
    const sus = g.publicSuspects();
    const lastChance = g.alive.size - 1 <= RULES.loseAtAlive;
    const name = caught && g.alive.has(caught) ? caught : sus.length === 1 ? sus[0] : lastChance ? pick(sus) : null;
    if (name != null) { const r = g.accuse(name); if (r.correct) { wins++; solvedAt[g.night] = (solvedAt[g.night] || 0) + 1; break; } wrongNames++; }
    if (RULES.doorEye) { const sus = g.publicSuspects(); if (sus.length) g.setWatch(pick(sus)); }
    g.endMorning();
  }
}
let acc = 0; const line = [1, 2, 3, 4].map((m) => { acc += solvedAt[m] || 0; return `m${m} ${(100 * acc / N).toFixed(0)}%`; }).join(' ');
console.log(`smart=${SMART} blind=${RULES.blindPerNight} puppet=${RULES.puppetsPerGame} bulb=${RULES.badBulbs} door=${RULES.doorEye} | solved by ${line} | win ${(100 * wins / N).toFixed(1)}% | wrong names/game ${(wrongNames / N).toFixed(2)}`);
