// The boards' agents for Serenade for the Abandoned. Claude (Sonnet 5.5) stands in for Kiro agents.
// Each board writes (1) a note to the next board about what its organ senses, and (2) its own sung part, live.
// The voice rules come from .kiro/steering/serenade.md, the same file that sets the wake/sleep order.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MODEL = process.env.SERENADE_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });
const OFFLINE = process.env.MYSTERY_AI === 'test' || process.env.SERENADE_AI === 'off';
const STEERING = fileURLToPath(new URL('../.kiro/steering/serenade.md', import.meta.url));
const steer = () => { const md = readFileSync(STEERING, 'utf8'); return md.slice(0, md.indexOf('```json')).replace(/^---[\s\S]*?---/, '').trim(); };

function claude(system, prompt, timeoutMs = 20000) {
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
const clean = (s) => String(s || '').replace(/[*_#`"“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
const SENSE = {
  heart: (c) => `you feel the wind key turning: ${c.turns} half-turns so far, spring at ${Math.round(c.spring * 100)}%`,
  pulse: (c) => `you feel the porcelain dancers turning ${c.rps.toFixed(2)} times a second`,
  voice: () => 'you feel your own voice coming back, thin and cracked',
  lights: () => 'you feel your 21 little lights warming up, one by one',
  memory: (c) => `you remember ${c.plays > 1 ? `${c.plays - 1} earlier plays of this song` : 'nothing yet: this is the first time anyone has wound the box'}`,
  eyes: (c) => c.viewers > 0 ? `you see ${c.viewers === 1 ? 'one person' : c.viewers + ' people'} watching` : 'you see an empty room',
  ears: (c) => `you hear the waltz${c.rps ? `, ${c.rps < 0.4 ? 'slow and drifting' : 'steady'}` : ''}, and ${c.singing || 'no'} other board${c.singing === 1 ? '' : 's'} singing along`,
};
const FALLBACK = {
  heart: (to) => `${to}, someone came back. The key is turning. I am warm.`,
  pulse: (to) => `${to}, their hand is steady. Keep time with me.`,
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
  const prompt = `Right now ${SENSE[organ](ctx)}.${ctx.prev ? ` The note you received: "${ctx.prev}"` : ''} Write your note to ${to}.`;
  const r = clean(await claude(system, prompt));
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
  const system = `${steer()}\n\nYou are the ${organ.toUpperCase()} board. You sing with timbre "${timbre}". Write your part as JSON only: {"part":[24 integers]}. Each integer is a scale degree 1-7 of A natural minor, or 0 for rest. 2 to 12 notes. The box's chords per bar: Am, F, Dm, E.`;
  const prompt = `Spring at ${Math.round(ctx.spring * 100)}%. ${ctx.mood || ''} Earlier parts tonight: ${JSON.stringify(ctx.others || {})}. Write a part that answers them.`;
  const raw = await claude(system, prompt);
  try { const p = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)).part; if (validPart(p)) return { part: p, by: 'agent' }; } catch {}
  return { part: fallbackPart(organ, ctx.seed || Date.now() % 1000), by: 'fallback' };
}
