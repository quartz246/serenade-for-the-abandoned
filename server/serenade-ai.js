// The boards' agents for Serenade for the Abandoned. They think with Kiro (kiro-cli headless, no-tools agent serenade-voice);
// if Kiro fails a call, that call falls back to Claude, and every call is logged with its provider (data/agent_calls.jsonl).
// The provider follows the switch on /minds/ (data/brain.json, the same one the board agents use).
// Each board writes (1) a note to the next board about what its organ senses, and (2) its own sung part, live.
// The voice rules come from .kiro/steering/serenade.md, the same file that sets the wake/sleep order.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MODEL = process.env.SERENADE_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });
const OFFLINE = process.env.MYSTERY_AI === 'test' || process.env.SERENADE_AI === 'off';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KIRO = process.env.KIRO_BIN || (process.env.HOME + '/.local/bin/kiro-cli');
const CALLS = ROOT + 'data/agent_calls.jsonl';
export const calls = [];                          // the last model calls: {at, provider, ms, ok, what, fellBack}
const provider = () => { try { return JSON.parse(readFileSync(ROOT + 'data/brain.json', 'utf8')).provider || 'kiro'; } catch { return 'kiro'; } };
const STEERING = fileURLToPath(new URL('../.kiro/steering/serenade.md', import.meta.url));
const steer = () => { const md = readFileSync(STEERING, 'utf8'); return md.slice(0, md.indexOf('```json')).replace(/^---[\s\S]*?---/, '').trim(); };

function run(bin, args, input, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let p; try { p = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return resolve(null); }
    let out = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} resolve(null); }, timeoutMs);
    p.on('error', () => { clearTimeout(t); resolve(null); });
    p.stdout.on('data', (d) => (out += d));
    p.on('close', (code) => { clearTimeout(t); out = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/^>\s?/, '').trim(); resolve(code === 0 && out && !/^API Error/.test(out) ? out : null); });
    p.stdin.end(input);
  });
}
const claudeRaw = (model, system, prompt, timeoutMs) => run('claude', ['-p', '--model', model, '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', system], prompt, CWD, timeoutMs);
const kiroRaw = (system, prompt, timeoutMs) => run(KIRO, ['chat', '--no-interactive', '--agent', 'serenade-voice'], `${system}\n\n---\n\n${prompt}`, ROOT, timeoutMs);
// at most MAX_KIRO model calls at once: each kiro-cli is a big process and the hub runs under a memory cap
const MAX_KIRO = +process.env.MAX_KIRO || 3;
let running = 0; const waiting = [];
const slot = () => new Promise((ok) => { if (running < MAX_KIRO) { running++; ok(); } else waiting.push(ok); });
const free = () => { const next = waiting.shift(); if (next) next(); else running--; };
// one model call: Kiro first (when the switch says kiro), Claude if Kiro fails; logged either way
async function think(system, prompt, opts = {}) { await slot(); try { return await thinkNow(system, prompt, opts); } finally { free(); } }
async function thinkNow(system, prompt, { model = MODEL, timeoutMs = 20000, what = '' } = {}) {
  if (OFFLINE) return null;
  const t0 = Date.now(), want = provider();
  let out = null, used = want, fellBack = false;
  if (want === 'kiro') { out = await kiroRaw(system, prompt, Math.max(timeoutMs, 45000)); if (!out) { fellBack = true; used = 'claude'; } }
  if (!out) out = await claudeRaw(model, system, prompt, timeoutMs);
  const e = { at: new Date(t0).toISOString(), provider: used, ms: Date.now() - t0, ok: !!out, what, ...(fellBack ? { fellBack: 'kiro failed' } : {}) };
  calls.push(e); if (calls.length > 50) calls.shift();
  try { appendFileSync(CALLS, JSON.stringify(e) + '\n'); } catch {}
  return out;
}
const claude = (system, prompt, timeoutMs = 20000, what = '') => think(system, prompt, { timeoutMs, what });
const clean = (s) => String(s || '').replace(/[*_#`"“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
// what each board senses, in its own words. The real readings come in ctx.senses (null = that sensor is not reporting).
const pct = (x) => Math.round(x * 100);
const SENSE = {
  heart: (c) => { const h = c.senses && c.senses.heart; return `you feel the wind key turning${h ? (h.winding ? ' right now, a hand on it' : ', the hand has let go') : ''}: ${c.turns} half-turns so far, spring at ${pct(c.spring)}%`; },
  light: (c) => { const l = c.senses && c.senses.light;
    if (!l) return 'you look for the candle but your eye is still dark';
    if (l.candle === true) return `you see a candle flame${l.flicker != null ? `, flickering ${l.flicker > 0.3 ? 'hard' : 'softly'}` : ''}${l.level != null ? ` (light ${pct(l.level)}%)` : ''}`;
    if (l.candle === false) return `you look for the candle and see no flame${l.level != null ? `, only the room light (${pct(l.level)}%)` : ''}`;
    return `you feel light on your eye${l.level != null ? ` (${pct(l.level)}%)` : ''}, but you are not sure yet if it is a flame`; },
  pulse: (c) => `you feel the porcelain dancers turning ${c.rps.toFixed(2)} times a second`,
  voice: () => 'you feel your own voice coming back, thin and cracked',
  lights: () => 'you feel your little lights warming up, one by one',
  memory: (c) => `you remember ${c.plays > 1 ? `${c.plays - 1} earlier plays of this song` : 'nothing yet: this is the first time anyone has wound the box'}`,
  eyes: (c) => c.viewers > 0 ? `you see ${c.viewers === 1 ? 'one person' : c.viewers + ' people'} watching` : 'you see an empty room',
  ears: (c) => { const e = c.senses && c.senses.ears;
    const room = !e ? 'the room through a far-away microphone' : e.loudness > 0.02 ? 'the room loud with music' : e.loudness > 0.003 ? 'the music box playing, soft' : 'a quiet room';
    return `you hear ${room}, and ${c.singing || 'no'} other board${c.singing === 1 ? '' : 's'} singing along`; },
};
export const senseLine = (organ, ctx) => { try { return (SENSE[organ] || (() => ''))(ctx); } catch { return ''; } };
const FALLBACK = {
  heart: (to) => `${to}, someone came back. The key is turning. I am warm.`,
  pulse: (to) => `${to}, their hand is steady. Keep time with me.`,
  light: (to) => `${to}, there is a little flame here. I can see it moving.`,
  voice: (to) => `${to}, I have a voice again. It is thin, but it is mine.`,
  lights: (to) => `${to}, my lights are warm. I had forgotten warm.`,
  memory: (to) => `${to}, I remember this song. Someone played it here before.`,
  eyes: (to) => `${to}, I can see them. Someone leaning close. They are smiling, I think.`,
  ears: () => 'I am the last to wake. I can hear all of you singing. Someone is still winding.',
};
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// the note a board writes to the next one in the chain
export async function writeNote(organ, toOrgan, ctx) {
  const to = toOrgan ? cap(toOrgan) : 'Everyone';
  const system = `${steer()}\n\nYou are the ${organ.toUpperCase()} board, one of seven old Intel Galileo computers that have just been woken by a wind-up music box. Write ONE note to ${to}. One or two short sentences, under 28 words. No quotes, no stage directions.`;
  const prompt = `Right now ${senseLine(organ, ctx)}.${ctx.prev ? ` The note you received: "${ctx.prev}"` : ''} Write your note to ${to}.`;
  const r = clean(await claude(system, prompt, 20000, `note ${organ}`));
  return r && r.length > 8 ? r : FALLBACK[organ](to);
}

// the part a board writes and sings: 24 eighth-note steps, scale degrees 1..7 of A minor or 0 = rest
export function validPart(p) {
  return Array.isArray(p) && p.length === 24 && p.every((x) => Number.isInteger(x) && x >= 0 && x <= 7) && p.filter((x) => x > 0).length >= 2 && p.filter((x) => x > 0).length <= 12;
}
export function fallbackPart(organ, seed) {
  let s = (seed * 9301 + organ.length * 49297) % 233280;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const chord = [[1, 3, 5], [6, 1, 3], [4, 6, 1], [5, 7, 2]];
  return Array.from({ length: 24 }, (_, i) => { const bar = Math.floor(i / 6), beat1 = i % 6 === 0; return beat1 || rnd() < 0.22 ? chord[bar][Math.floor(rnd() * 3)] : 0; });
}
export async function writePart(organ, timbre, ctx) {
  // with a tune the ears learned from the real music box: write against THAT tune, in its key, on its beat
  const t = ctx.tune;
  const key = t ? `${t.keyName} (scale degrees 1-7 of ${t.keyName}, 1 = ${t.tonicName})` : 'A natural minor';
  const system = `${steer()}\n\nYou are the ${organ.toUpperCase()} board. You sing with timbre "${timbre}". Write your part as JSON only: {"part":[24 integers]}. Each integer is a scale degree 1-7 of ${key}, or 0 for rest. 24 steps = eighth notes. 2 to 12 notes.${t ? ' You are playing ALONG with a real music box: do not copy its tune, answer it and harmonise under or over it.' : ' The box\'s chords per bar: Am, F, Dm, E.'}`;
  const prompt = t
    ? `The music box's tune, as the ears heard it (scale degrees of ${t.keyName}, in order): ${t.degrees.join(' ')}. About ${t.bpm} beats a minute. Parts the other boards wrote: ${JSON.stringify(ctx.others || {})}. Write your part to play along.`
    : `Spring at ${Math.round(ctx.spring * 100)}%. ${ctx.mood || ''} Earlier parts tonight: ${JSON.stringify(ctx.others || {})}. Write a part that answers them.`;
  const raw = await claude(system, prompt, 20000, `part ${organ}`);
  try { const p = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)).part; if (validPart(p)) return { part: p, by: (calls.at(-1) || {}).provider || 'agent' }; } catch {}
  return { part: fallbackPart(organ, ctx.seed || Date.now() % 1000), by: 'fallback' };
}

// one agent call with any system prompt (the scene: boards talking with a person). Returns the raw text or null.
export const askAgent = (system, prompt, { model, timeoutMs = 25000, what = 'scene' } = {}) => think(system, prompt, { model: model || MODEL, timeoutMs, what });

// board 5, the eyes: Kiro (agent eyes, read-only) opens one photo from the phone's camera and says what it sees. Logged like every call.
export async function look(photo, question = 'What has the person placed in front of you?', { waking = false } = {}) {
  if (OFFLINE) return null;
  await slot(); const t0 = Date.now();
  const out = await run(KIRO, ['chat', '--no-interactive', '--agent', 'eyes'], `Here is the photo: ${photo} . ${waking ? 'You were asleep and board 1 just woke you: start with a short sleepy waking word. ' : ''}Board 1 asks: ${question}`, ROOT, 45000);
  free();
  const text = out ? out.split('\n').filter((l) => !/^\[tool\]/.test(l.trim())).join(' ').replace(/\s+/g, ' ').trim() : null;
  const e = { at: new Date(t0).toISOString(), provider: 'kiro', ms: Date.now() - t0, ok: !!text, what: 'look eyes' };
  calls.push(e); if (calls.length > 50) calls.shift(); try { appendFileSync(CALLS, JSON.stringify(e) + '\n'); } catch {}
  return text;
}
