// Runs recipes on a fleet (real or simulated): reads the sensors and vitals each second, decides which recipes are on,
// lights the strip and speaks when a recipe turns on. Lights are refreshed while on (boardd fades them if we stop).
//   KIT_SIM=1 node kit/host/runner.js kit/recipes/fridge-door.json
//   KIT_BOARDS=boards/boards.json KIT_RELAY=http://10.77.0.11:8399 node kit/host/runner.js data/recipes/*.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Recipe, checkRecipe, lightsFor } from './recipe.js';
import { Fleet } from './fleet.js';

// While a recipe holds the strip, other apps on the same strip (Serenade's hub) step aside: they check this file.
export const STRIP_LOCK = fileURLToPath(new URL('../../data/kit-strip.lock', import.meta.url));

export class Runner {
  constructor(fleet, { say = (text, r) => console.log(`[${r.name}] says: ${text}`), log = console.log, now = Date.now, stripLock = STRIP_LOCK } = {}) {
    this.fleet = fleet; this.say = say; this.log = log; this.now = now;
    this.stripLock = stripLock;                            // where to write the strip hold; the default is the real lock
    this.items = [];                                       // {recipe, engine, on}
  }
  add(recipe) {
    const errs = checkRecipe(recipe);
    if (errs.length) throw new Error(`${recipe && recipe.name}: ${errs.join('; ')}`);
    this.items = this.items.filter((x) => x.recipe.name !== recipe.name);
    this.items.push({ recipe, engine: new Recipe(recipe), on: false, lastLights: 0 });
    this.log(`recipe ${recipe.name}: ${recipe.summary || recipe.need}`);
  }
  remove(name) { this.items = this.items.filter((x) => x.recipe.name !== name); }
  async tick() {
    const t = this.now();
    const sensorBoards = new Set(this.items.map((x) => x.recipe.sensor && x.recipe.sensor.board).filter(Boolean));
    const vitalBoards = new Set(this.items.flatMap((x) => [...JSON.stringify(x.recipe.when).matchAll(/"(?:silent|hot)":(\d+)/g)].map((m) => +m[1])));
    const reads = Object.fromEntries(await Promise.all([...sensorBoards].map(async (b) => [b, await this.fleet.sense(b)])));
    const vitals = Object.fromEntries(await Promise.all([...vitalBoards].map(async (b) => [b, await this.fleet.status(b)])));
    let holding = false;
    for (const x of this.items) {
      const sb = x.recipe.sensor && x.recipe.sensor.board;
      if (sb) { const r = reads[sb]; x.engine.reading(r && r.mm != null && (!r.at || t - r.at < 5000) ? r.mm : null, t); }
      for (const [b, st] of Object.entries(vitals)) x.engine.vitals(+b, st, t);
      const on = x.engine.on(t);
      if (on !== x.on) {
        x.on = on;
        this.log(`[${x.recipe.name}] ${on ? 'ON' : 'off'}`);
        const act = on ? x.recipe.then : x.recipe.otherwise;
        if (act && act.say) this.say(act.say, x.recipe);
        x.lastLights = 0;
      }
      const act = x.on ? x.recipe.then : x.recipe.otherwise;
      const l = lightsFor(act);
      if (x.on && l) holding = true;
      if (l && t - x.lastLights > 2000) { x.lastLights = t; await this.fleet.lights(l.board, l.body); }
    }
    try { if (holding) { mkdirSync(dirname(this.stripLock), { recursive: true }); writeFileSync(this.stripLock, String(t)); } } catch {}
    return this.items.map((x) => ({ name: x.recipe.name, on: x.on }));
  }
  start(ms = 1000) { this.timer = setInterval(() => this.tick().catch((e) => this.log('tick: ' + e.message)), ms); return this; }
  stop() { clearInterval(this.timer); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  if (!files.length) { console.log('usage: runner.js recipe.json [...]   (KIT_SIM=1 for simulated boards)'); process.exit(2); }
  const fleet = await Fleet.fromEnv();
  const run = new Runner(fleet);
  for (const f of files) { const d = JSON.parse(readFileSync(f, 'utf8')); run.add(d.recipe || d); }
  console.log(`running ${files.length} recipe(s) on ${fleet.mode} boards; Ctrl+C to stop`);
  run.start();
}
