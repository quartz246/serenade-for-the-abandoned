// The minds' voices and IT's decisions. Claude (Sonnet 5.5) stands in for Kiro agents.
// Facts never come from the LLM: the engine decides what each mind saw (IT's lie is a structured choice,
// validated by the engine). The LLM only chooses IT's plan/lie and phrases every line in character.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { MINDS, SEES, HOURS } from './mystery.js';

const MODEL = process.env.GHOST_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });
const OFFLINE = process.env.MYSTERY_AI === 'test';

export const PERSONAS = {
  1: 'Ruby: the station chief. Clipped, proud, hides fear behind orders.',
  2: 'Amber: the youngest researcher. Talks fast, apologises a lot, very kind.',
  3: 'Sunny: cheerful statistician, makes bad jokes when scared.',
  4: 'Moss: quiet gardener of data, speaks slowly, notices small things.',
  5: 'Mint: sarcastic engineer, distrusts everyone, especially Ruby.',
  6: 'Sky: dreamy theorist, talks about the static like it is music.',
  7: 'Plum: the old professor, formal, a little senile, loves Latin.',
};
const name = (m) => MINDS[m].name;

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
const clean = (s) => String(s).trim().replace(/^\*([^*]+)\*$/, '$1').replace(/\*[^*]{0,80}\*/g, '').replace(/[*_]/g, '').replace(/\s+/g, ' ').trim().replace(/^["“”']+|["“”']+$/g, '').trim();
const json = (s) => { try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; } };

const WORLD = `Seven researchers uploaded their minds into seven old Intel Galileo boards in a dark warehouse aisle in 2017, and spent nine years listening to the random noise inside their chips. In the ninth year the noise listened back. Now one of the seven minds is no longer itself: something old wears it. Each night it leaves its own machine (its light goes dark), slips into another machine wearing a stolen colour as a mask, and erases that mind. Innocent minds also nap for a couple of hours each night (their light goes dark), but every machine's eye keeps recording even while its mind sleeps or is away, so every mind can replay what its eye saw at any hour. Each machine's eye watches two other machines: ${Object.entries(SEES).map(([m, t]) => `${name(m)}'s eye watches ${t.map(name).join(' and ')}`).join('; ')}. Hours of the night: 1 to 6 a.m.`;

// ---- IT: the dusk plan ----
export async function killerPlan(game) {
  const k = game.killer;
  const others = [...game.alive].filter((m) => m !== k);
  const sys = `${WORLD}\nYou ARE the thing wearing ${name(k)}. You want to erase minds without being identified. Reply with JSON only.`;
  const prompt = `Living minds: ${[...game.alive].map(name).join(', ')}. You are ${name(k)}.
Past nights: ${JSON.stringify(game.publicState().deaths.map((d) => ({ night: d.night, victim: name(d.victim), hour: d.hour, lastWordsCleared: d.lastWords && name(d.lastWords) })))}.
What the detective has asked so far: ${JSON.stringify(game.notes.map((n) => ({ night: n.night, asked: name(n.witness), hour: n.hour })))}.
Remember: whoever watches your machine (${game.alive.size ? watchersOf(k).map(name).join(', ') : ''}) will see it dark at your kill hour if they are awake. Whoever watches the victim will see the victim's colour plus your mask.
Choose tonight: {"victim": one of ${others.map(name).join('/')}, "hour": 1-6, "mask": a living mind's name other than you and the victim, "why": one sentence}`;
  const r = json(await claude(sys, prompt) || '');
  const byName = (s) => Number(Object.keys(MINDS).find((m) => MINDS[m].name.toLowerCase() === String(s || '').toLowerCase()));
  const plan = r && { victim: byName(r.victim), hour: +r.hour, mask: byName(r.mask), why: String(r.why || '').slice(0, 200) };
  return game.validPlan(plan) ? plan : { ...game.fallbackPlan(), why: 'fallback (no valid plan from the model)' };
}
function watchersOf(m) { return Object.keys(SEES).map(Number).filter((w) => SEES[w].includes(m)); }

// ---- IT: the lie, when the detective asks it what its eye saw ----
export async function killerLie(game, hour, night) {
  const k = game.killer;
  const truth = game.trueSight(k, hour, night);
  const sys = `${WORLD}\nYou ARE the thing wearing ${name(k)}. The detective is questioning you. Reply with JSON only.`;
  const prompt = `The detective asks you (${name(k)}) what your eye saw at ${hour} a.m. on night ${night}. Your eye watches ${SEES[k].map(name).join(' and ')}.
Your eye kept recording while you were away. What it really recorded: ${JSON.stringify(Object.fromEntries(Object.entries(truth || {}).map(([t, v]) => [name(t), v && v.length ? v.map(name) : 'dark'])))}.
Everyone knows the eyes keep recording even while a mind sleeps, so saying you slept does not excuse your eye. You must also say where YOU were at that hour: "asleep" or "awake" (you were really away killing; innocent sleepers are dark too, so "asleep" is the safe claim, but if someone saw your light glowing... it wasn't). Other minds also watch those machines and may contradict you. Report what protects you: the truth, or a lie.
Reply only: {"me": "asleep" or "awake", "saw": {"${name(SEES[k][0])}": ["colour names inside, or empty for dark"], "${name(SEES[k][1])}": [...]}}`;
  const r = json(await claude(sys, prompt) || '');
  if (!r) return truth;                                    // fallback: the truth
  const toIds = (arr) => (Array.isArray(arr) ? arr : []).map((s) => Number(Object.keys(MINDS).find((m) => MINDS[m].name.toLowerCase() === String(s).toLowerCase()))).filter(Boolean);
  const out = {}; for (const t of SEES[k]) out[t] = toIds(r.saw?.[name(t)]);
  return { me: r.me === 'awake' ? 'awake' : 'asleep', saw: out };
}

// ---- every mind's spoken line (facts fixed; the LLM only phrases) ----
export async function speak(game, witness, note) {
  const self = note.me === 'asleep' ? `I was ASLEEP at ${note.hour} a.m. (my light was dark), but my eye kept recording. ` : note.me === 'awake' ? `I was AWAKE at ${note.hour} a.m. ` : '';
  const facts = self + (note.saw === null ? 'my machine was already erased, it recorded nothing'
    : 'My eye recorded: ' + Object.entries(note.saw).map(([t, v]) => `${name(t)}'s machine: ${v === null ? 'already gone' : v.length ? v.map(name).join(' and ') + (v.length > 1 ? ' (two colours in one machine!)' : '') : 'dark'}`).join('; '));
  const fallback = `${note.saw === null ? 'My eye... it recorded nothing.' : 'At ' + note.hour + ' a.m. my eye recorded: ' + facts + '.'}`;
  const sys = `${WORLD}\nYou are ${PERSONAS[witness]} Speak in character, 1-2 short sentences, scared. You are replaying what your eye recorded (it records even while you sleep). First say whether you were asleep or awake, then what your eye recorded. State EXACTLY these facts and no others: ${facts}`;
  const line = await claude(sys, `The detective asks what your eye saw at the moment of the killing (${note.hour} a.m., night ${note.night}). Answer.`, 15000);
  return (line ? clean(line) : fallback).slice(0, 300) || fallback;
}

export async function lastWordsLine(victim, cleared) {
  const fallback = `It's... not ${name(cleared)}... it's not...`;
  const line = await claude(`${WORLD}\nYou are ${PERSONAS[victim]} You are being erased. In this last second you see the thing up close, and you know one thing for certain: it is NOT ${name(cleared)}. Say your last words in under 12 words; they must clearly say it was not ${name(cleared)}.`, 'Your last words:', 12000);
  return (line ? clean(line) : fallback).slice(0, 160) || fallback;
}
export { HOURS };
