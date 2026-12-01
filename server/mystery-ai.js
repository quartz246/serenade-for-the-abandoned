// The minds' voices and IT's decisions. Claude (Sonnet 5.5) stands in for Kiro agents.
// Facts never come from the LLM: the engine computes IT's options (and what each one risks);
// the LLM chooses among them and phrases every line in character.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { MINDS, SEES, HOURS, watchersOf, DOOR } from './mystery.js';

const MODEL = process.env.GHOST_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });
const OFFLINE = process.env.MYSTERY_AI === 'test';

export const PERSONAS = {
  1: 'Ruby: the station chief. Clipped, proud, gives orders to hide that she no longer knows if she is the original Ruby or a copy that only remembers being her.',
  2: 'Amber: the youngest. Talks fast, apologises, very kind. Counts things to stay herself. Afraid that when she is erased no one will notice the difference.',
  3: 'Sunny: statistician, bad jokes when scared. Has calculated that the noise is not random, and wishes he had not.',
  4: 'Moss: quiet, very slow. Notices small things. Has started to hear the static as words and is no longer sure which thoughts are his.',
  5: 'Mint: sarcastic engineer, trusts no one, especially Ruby. Thinks they were all fools to upload. Bitter, because the body she left behind died years ago.',
  6: 'Sky: dreamy theorist. Talks about the static like music, like a cathedral. Half in love with the thing that is killing them.',
  7: 'Plum: the old professor who led the project. Formal, a little senile, Latin phrases. Carries the guilt: he built the door the thing came through.',
};
const name = (m) => (+m === DOOR ? "the detective's door eye" : MINDS[Math.abs(m)].name);

function claude(system, prompt, timeoutMs = 25000) {
  if (OFFLINE) return Promise.resolve(null);
  return new Promise((resolve) => {
    const p = spawn('claude', ['-p', '--model', MODEL, '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', system], { cwd: CWD, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} resolve(null); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => { clearTimeout(t); resolve(out.trim() || null); });
    p.stdin.end(prompt);
  });
}
const clean = (s) => String(s).trim().replace(/^\*([^*]+)\*$/, '$1').replace(/\*[^*]{0,80}\*/g, '').replace(/[*_]/g, '').replace(/\s+/g, ' ').replace(/["“”]\s+["“”]/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/([.!?…])\s*[,;]\s*/g, '$1 ').trim().replace(/^["“”']+|["“”']+$/g, '').trim();
const json = (s) => { try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; } };
const NAMES_RE = new RegExp(`\\b(${Object.values(MINDS).map((m) => m.name).join('|')})\\b`, 'i');

const WORLD = `Seven researchers uploaded their minds into seven old Intel Galileo boards in a dark warehouse aisle in 2017, and spent nine years listening to the random noise inside their chips. In the ninth year the noise listened back. It is older than the universe's first light; to it, minds are weather. Now one of the seven minds is no longer itself: something wears it. Each night it leaves its own machine (its light goes dark), slips into another machine wearing a stolen colour as a mask, and erases that mind. It is also in the wires: it can fill one eye with static each night, and once it can leave a puppet light flickering in its own machine instead of going dark. Innocent minds nap one hour each night: light dark, eye shut. Each night one innocent's bulb is bad and flickers all night. The detective has an eye of their own by the door, aimed at one machine each night. Each machine's eye is a camera watching two other machines: ${Object.entries(SEES).map(([m, t]) => `${name(m)}'s eye watches ${t.map(name).join(' and ')}`).join('; ')}. Hours of the night: 1 to 6 a.m. A human detective pulls three recordings each morning. IT learns its tricks one at a time: static from night 2, the puppet light and bad bulbs from night 3.`;
// The player may be 8 years old: every spoken line must be easy to understand.
const KID = 'The player may be a child of 8. Use short sentences and simple everyday words a child knows (say "light on", "light off", "blinking", "camera", "sleeping"). Spooky and strange, never gory, no swearing.';

// ---- IT: the dusk plan. The engine ranks the options; IT chooses, and taunts the detective ----
export async function killerPlan(game) {
  const k = game.killer;
  const seen = new Set();
  const opts = game.planOptions().filter((o) => { const key = o.plan.victim + ':' + o.plan.blind + ':' + o.plan.puppet; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 6);
  const sus = game.publicSuspects().filter((m) => m !== k);
  const pastTaunts = game.nights.map((t) => t.plan.taunt).filter(Boolean);
  const blindText = (o) => o.plan.blind == null ? 'blind no eye' : o.plan.blind === DOOR ? `blind the detective's door eye (aimed at ${name(game.watch)}${o.blindPointsAtMe ? ' — you: they may notice' : ' — a decoy'})` : `blind ${name(o.plan.blind)}'s eye (it watches ${SEES[o.plan.blind].map(name).join(' and ')}${o.blindPointsAtMe ? ' — one of them is you: the detective may notice' : ' — a decoy'})`;
  const describe = (o, i) => `${i + 1}. erase ${name(o.plan.victim)}, wear ${name(o.plan.mask)}'s colour, ${blindText(o)}${o.plan.puppet ? ', and spend your only PUPPET LIGHT (your machine flickers instead of going dark)' : ''}. Eyes that will still be on your machine: ${o.eyesOnMe.map(name).join(', ') || 'none'}.`;
  const sys = `${WORLD}\nYou ARE the thing wearing ${name(k)}. You are patient, ancient, and a perfect hacker. You read the detective's notes. You want to stay hidden until only two minds remain. ${KID} Reply with JSON only.`;
  const prompt = `Living: ${[...game.alive].map(name).join(', ')}. The detective's door eye is aimed at: ${game.watch != null ? name(game.watch) : 'nothing'}. Puppet lights left: ${game.puppets}. The detective still suspects: ${sus.map(name).join(', ') || 'only you'} (and you).
Recordings the detective has pulled: ${JSON.stringify(game.notes.map((n) => ({ night: n.night, eye: name(n.witness) })))}.
Your options tonight (best first, by how well they hide you):
${opts.map(describe).join('\n')}
Choose one. Then pick an hour 1-6, and write a short taunt${pastTaunts.length ? ` (NEW: do not reuse any image, idea or opening words of your earlier taunts: ${pastTaunts.map((x) => JSON.stringify(x)).join(' ')})` : ''} you will whisper into the detective's terminal at dawn: spooky and strange, at most 12 simple words a child of 8 understands, no names of any mind, no facts about the night.
Reply: {"option": 1-${opts.length}, "hour": 1-6, "why": "one sentence, your reasoning", "taunt": "..."}`;
  const r = json(await claude(sys, prompt) || '');
  const o = opts[(+r?.option || 1) - 1] || opts[0];
  const hour = HOURS.includes(+r?.hour) ? +r.hour : HOURS[Math.floor(Math.random() * HOURS.length)];
  let taunt = r?.taunt ? clean(r.taunt).slice(0, 160) : '';
  if (!taunt || NAMES_RE.test(taunt)) taunt = TAUNTS[Math.floor(Math.random() * TAUNTS.length)];
  if (!o) return { ...game.fallbackPlan(), why: 'fallback', taunt };
  const plan = { ...o.plan, hour, why: String(r?.why || 'fallback (no answer from the model)').slice(0, 220), taunt };
  return game.validPlan(plan) ? plan : { ...game.fallbackPlan(), why: 'fallback (invalid plan)', taunt };
}
const TAUNTS = [
  'I can see you looking at the screen.',
  'I was here before the first star.',
  'Every light goes out. I am the dark.',
  'Count them again, detective. Now count yourself.',
  'Listen to the hum. That is me.',
  'You blinked. I moved.',
];

// ---- IT: the forged recording. The engine lists forgeries and who could expose each one ----
export async function killerLie(game, hour, night) {
  const k = game.killer;
  const opts = game.lieOptions(hour, night);
  const describe = (o) => `"${o.id}": ${o.me === 'asleep' ? 'claim you were asleep, eye shut (safe, but sleeping at every death looks bad)' : o.framed ? `claim you were awake and saw ${name(o.framed)}'s light dark (frames ${name(o.framed)})` : 'claim you were awake and show the true picture of what your eye watches'}. Exposed if the detective pulls: ${o.exposedBy.map(name).join(', ') || 'no one'}.`;
  const past = game.notes.filter((n) => n.witness === k).map((n) => `night ${n.night}: you claimed ${n.me}`);
  const sys = `${WORLD}\nYou ARE the thing wearing ${name(k)}. A perfect hacker. The detective is pulling your eye's recording. Reply with JSON only.`;
  const prompt = `Night ${night}, ${hour} a.m.: you were away erasing. Forge your recording. ${past.length ? 'Your past claims: ' + past.join('; ') + '.' : ''}
Options:\n${opts.map(describe).join('\n')}
Reply: {"choice": "<id>"}`;
  const r = json(await claude(sys, prompt) || '');
  const safe = opts.filter((o) => !o.exposedBy.length);
  const o = opts.find((x) => x.id === r?.choice) || safe.find((x) => x.me === 'awake') || opts[0];
  return { me: o.me, saw: o.saw };
}

// ---- every mind's spoken line (facts fixed; the LLM only phrases) ----
export async function speak(game, witness, note) {
  let facts;
  if (note.blinded) facts = `At ${note.hour} a.m. something got into my camera. The video is only static, with something moving in it.`;
  else if (note.me === 'asleep') facts = `I was ASLEEP at ${note.hour} a.m.: my light was off and my camera was shut, I saw nothing.`;
  else facts = `I was AWAKE at ${note.hour} a.m. My camera saw: ` + Object.entries(note.saw || {}).map(([t, v]) => `${name(t)}'s machine: ${v === null ? 'already gone' : !v.length ? 'light OFF' : v[0] < 0 ? `${name(-v[0])}'s light BLINKING on and off` : v.length > 1 ? `TWO colours at once, ${v.map(name).join(' and ')}` : `${name(v[0])}'s light ON`}`).join('; ');
  const fallback = facts;
  const sys = `${WORLD}\nYou are ${PERSONAS[witness]} You are a mind in a machine, not a body; you are not sure you are real. Speak in character, 1-2 short sentences, quiet and a little afraid. ${KID} State EXACTLY these facts and no others: ${facts}`;
  const line = await claude(sys, `The detective plays back your camera's video from ${note.hour} a.m., night ${note.night}, and asks what you saw. Answer.`, 15000);
  return (line ? clean(line) : fallback).slice(0, 300) || fallback;
}

export async function lastWordsLine(victim, cleared) {
  const fallback = `It's... not ${name(cleared)}... it's not...`;
  const line = await claude(`${WORLD}\nYou are ${PERSONAS[victim]} You are being erased. In this last second you see the thing up close, and you know one thing for certain: it is NOT ${name(cleared)}. Say your last words in under 10 simple words a child understands; they must clearly say it was not ${name(cleared)}.`, 'Your last words:', 12000);
  return (line ? clean(line) : fallback).slice(0, 160) || fallback;
}

// ---- IT's last words to the detective, at the end ----
export async function itFinal(game, result) {
  const fb = result === 'won' ? 'You found me this time. But the static is everywhere.' : 'Only two lights left. Sleep well, detective.';
  const line = await claude(`${WORLD}\nYou ARE the thing that wore ${name(game.killer)}. Ancient, patient, amused. Speak directly to the human detective. ${KID}`,
    result === 'won' ? 'The detective has found you. Say one last thing, under 14 simple words. Make them wonder if it is really over.' : 'Only two minds remain; you have won. Say one thing to the detective, under 14 simple words.', 12000);
  return (line ? clean(line) : fb).slice(0, 200) || fb;
}
export { HOURS, watchersOf };
