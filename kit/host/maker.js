// The recipe maker: a person types what they need in plain words; an agent writes a recipe for the boards plus the
// scenarios that prove it; the kit checks the recipe and runs every scenario in the simulator. If something fails,
// the agent sees exactly what failed and gets one more try. Nothing reaches a real board from here.
// Agent: Claude CLI (KIT_MODEL, default Sonnet) standing in for a Kiro agent. Offline (KIT_AI=off): the closest example.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkRecipe, runScenario } from './recipe.js';

const MODEL = process.env.KIT_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
const offline = () => process.env.KIT_AI === 'off' || process.env.MYSTERY_AI === 'test';
const DIR = fileURLToPath(new URL('../recipes/', import.meta.url));
const GRAMMAR = readFileSync(fileURLToPath(new URL('./recipe.js', import.meta.url)), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 26).join('\n');

export const examples = () => readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(DIR + f, 'utf8')));

// what this fleet can sense and do (the agent must stay inside it, or say what part is missing)
export const HARDWARE = `Boards available (old Intel Galileos brought back with the Resurrection Kit):
- board 2 and board 3 each have a VL53L0X distance sensor (reads 30..2000 mm, ~10 times a second). Mounting it is up to the person: say where in sensor.says.
- board 1 has a 150-LED strip (any color, steady or blink).
- the box can speak a short sentence (say).
- every board reports whether it answers and its chip temperature (silent / hot).
There is NO microphone, camera, light, motion/vibration, temperature-of-the-room, door-contact or internet input yet.`;

const SYSTEM = `You turn a person's plain-English need into a recipe for old resurrected boards. Output ONLY one JSON object, no prose.
${HARDWARE}

Recipe grammar (from the kit's source):
${GRAMMAR}

Write: {"recipe": {...}, "scenarios": [...]}.
- recipe.need = the person's words exactly. recipe.summary = one or two plain sentences a grandparent understands, saying what the boards will do.
- Pick thresholds from how the sensor would be mounted (say it in sensor.says).
- 2 to 4 scenarios: at least one where it must turn ON and one where it must stay off (the near-miss), each with expect times on both sides of the change. Times are seconds from start; start is HH:MM. Readings hold until the next one.
- If the need cannot be met with this hardware, output {"cannot": "<why, plainly>", "would_need": "<the cheapest part that would make it possible>"}.`;

function claude(prompt, timeoutMs = 90000) {
  if (offline()) return Promise.resolve(null);
  mkdirSync(CWD, { recursive: true });
  return new Promise((resolve) => {
    const p = spawn('claude', ['-p', '--model', MODEL, '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', SYSTEM], { cwd: CWD, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} resolve(null); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => { clearTimeout(t); resolve(out.trim() || null); });
    p.on('error', () => { clearTimeout(t); resolve(null); });
    p.stdin.end(prompt);
  });
}
const parse = (s) => { if (!s) return null; const a = s.indexOf('{'), b = s.lastIndexOf('}'); try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; } };

// check + prove; returns the problems (empty = proven in the simulator)
export function prove(out) {
  if (!out || typeof out !== 'object') return { problems: ['not JSON'], results: [] };
  if (out.cannot) return { problems: [], results: [], cannot: true };
  const problems = checkRecipe(out.recipe);
  const scs = Array.isArray(out.scenarios) ? out.scenarios.slice(0, 6) : [];
  if (scs.length < 2) problems.push('needs at least 2 scenarios');
  if (problems.length) return { problems, results: [] };
  const results = scs.map((sc) => runScenario(out.recipe, sc));
  const expects = scs.flatMap((s) => (s.expect || []).map((e) => e[1]));
  if (!expects.includes(true) || !expects.includes(false)) problems.push('scenarios must show it turning ON somewhere and staying off somewhere');
  for (const r of results) if (!r.ok) problems.push(`scenario "${r.name}": ${r.fails.join('; ')}`);
  return { problems, results };
}

const words = (s) => new Set(String(s).toLowerCase().match(/[a-z]+/g) || []);
function closestExample(need) {
  const w = words(need);
  let best = null, score = -1;
  for (const ex of examples()) { const s = [...words(ex.recipe.need + ' ' + ex.recipe.summary)].filter((x) => x.length > 3 && w.has(x)).length; if (s > score) { score = s; best = ex; } }
  return best;
}

// need -> {recipe, scenarios, results, proven, tries, by} | {cannot, would_need}
export async function makeRecipe(need, { log = () => {} } = {}) {
  need = String(need || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (need.length < 8) return { error: 'Tell me a little more: what should happen, and when?' };
  let prompt = `The person's need: "${need}"`, out = null, check = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    out = parse(await claude(prompt));
    log(`attempt ${attempt}: ${out ? 'answer' : 'no answer'} in ${Date.now() - t0} ms`);
    if (!out) break;
    check = prove(out);
    if (out.cannot) return { need, cannot: String(out.cannot).slice(0, 300), would_need: String(out.would_need || '').slice(0, 200), by: MODEL };
    if (!check.problems.length) return { need, recipe: { ...out.recipe, need }, scenarios: out.scenarios, results: check.results.map(({ trace, ...r }) => ({ ...r, trace: thin(trace) })), proven: true, tries: attempt, by: MODEL };
    prompt = `The person's need: "${need}"\n\nYour last answer:\n${JSON.stringify(out)}\n\nThe kit checked it and found:\n- ${check.problems.join('\n- ')}\n\nFix the recipe or the scenarios (whichever is wrong) and answer again with the whole JSON.`;
  }
  if (out && check) return { need, recipe: out.recipe, scenarios: out.scenarios, results: check.results.map(({ trace, ...r }) => ({ ...r, trace: thin(trace) })), proven: false, problems: check.problems, tries: 2, by: MODEL };
  const ex = closestExample(need);                       // offline, or the agent did not answer
  const p = prove(ex);
  return { need, recipe: ex.recipe, scenarios: ex.scenarios, results: p.results.map(({ trace, ...r }) => ({ ...r, trace: thin(trace) })), proven: !p.problems.length, offline: true, note: 'No agent available: this is the closest built-in example, not a recipe written for your words.' };
}
// keep traces small for the page: at most ~240 points, always keeping the changes
export function thin(trace) {
  if (trace.length <= 240) return trace;
  const step = Math.ceil(trace.length / 240);
  return trace.filter((p, i) => i % step === 0 || i === trace.length - 1 || (i > 0 && (p[2] !== trace[i - 1][2] || p[1] !== trace[i - 1][1])));
}
