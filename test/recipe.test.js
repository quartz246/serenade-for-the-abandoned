// Recipes: plain-English needs become checked data that is proven in the simulator before it touches a board.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRecipe, runScenario, Recipe, scenarioClock } from '../kit/host/recipe.js';
import { examples, prove, makeRecipe } from '../kit/host/maker.js';
import { Fleet } from '../kit/host/fleet.js';
import { Runner } from '../kit/host/runner.js';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('every built-in example recipe is valid and passes all its scenarios', () => {
  const ex = examples();
  assert.ok(ex.length >= 4);
  for (const e of ex) {
    assert.deepEqual(checkRecipe(e.recipe), [], e.recipe.name);
    for (const sc of e.scenarios) { const r = runScenario(e.recipe, sc); assert.ok(r.ok, `${e.recipe.name} / ${sc.name}: ${r.fails.join('; ')}`); }
  }
});

test('bad recipes are refused with a reason an agent can fix', () => {
  const base = { name: 'x-y', need: 'n', sensor: { board: 2 }, when: { above: 100 }, then: { say: 'hi' } };
  assert.deepEqual(checkRecipe(base), []);
  assert.match(checkRecipe({ ...base, name: 'Bad Name' }).join(), /name/);
  assert.match(checkRecipe({ ...base, when: { above: 9000 } }).join(), /1\.\.2000/);
  assert.match(checkRecipe({ ...base, when: { wiggle: 1 } }).join(), /unknown condition/);
  assert.match(checkRecipe({ ...base, sensor: undefined }).join(), /sensor\.board/);
  assert.match(checkRecipe({ ...base, then: { lights: { board: 1, color: 'red' } } }).join(), /#rrggbb/);
  assert.match(checkRecipe({ ...base, when: { after: '25:00' } }).join(), /HH:MM/);
  assert.deepEqual(checkRecipe({ ...base, sensor: undefined, when: { hot: 1, above: 80 } }), [], 'hot reads temperature, not the distance sensor');
});

test('a scenario that expects the wrong thing fails, so a wrong recipe cannot pass as proven', () => {
  const fridge = examples().find((e) => e.recipe.name === 'fridge-door');
  const wrong = { ...fridge.recipe, when: { above: 150, for: 5 } };          // too eager: fires on a 30 s snack
  const p = prove({ recipe: wrong, scenarios: fridge.scenarios });
  assert.ok(p.problems.some((x) => /snack/.test(x)));
  assert.match(prove({ recipe: fridge.recipe, scenarios: [fridge.scenarios[0], fridge.scenarios[0]] }).problems.join(), /turning ON somewhere/);
});

test('"held for" conditions need the whole stretch: a gap restarts the count', () => {
  const r = new Recipe({ when: { above: 100, for: 10 } }, { clock: scenarioClock('12:00') });
  for (let s = 0; s <= 8; s++) r.reading(500, s * 1000);
  r.reading(50, 9000);
  for (let s = 10; s <= 18; s++) r.reading(500, s * 1000);
  assert.equal(r.on(18000), false);
  for (let s = 19; s <= 20; s++) r.reading(500, s * 1000);
  assert.equal(r.on(20000), true);
});

test('clock conditions wrap past midnight', () => {
  const sc = scenarioClock('23:59');
  const r = new Recipe({ when: { before: '00:30' } }, { clock: sc });
  assert.equal(r.on(0), false);
  assert.equal(r.on(120000), true, '00:01 is before 00:30');
});

test('offline maker falls back to the closest example and says so', async () => {
  process.env.KIT_AI = 'off';
  const r = await makeRecipe('remind me if grandma forgets her pills');
  assert.equal(r.offline, true); assert.equal(r.recipe.name, 'pillbox'); assert.equal(r.proven, true);
  assert.ok((await makeRecipe('hi')).error);
});

test('the runner lights the real strip program and speaks once when a recipe turns on (simulated boards)', async () => {
  const f = await Fleet.sim({ basePort: 9300 });
  try {
    const said = [];
    let t = 0;
    const dir = mkdtempSync(join(tmpdir(), 'strip-test-'));
    const lock = join(dir, 'hold.lock');
    const run = new Runner(f, { say: (x) => said.push(x), log: () => {}, now: () => t, stripLock: lock });
    run.add(examples().find((e) => e.recipe.name === 'fridge-door').recipe);
    await f.setSense(2, 40); await run.tick();
    await f.setSense(2, 400);
    for (t = 1000; t <= 59000; t += 1000) await run.tick();
    assert.equal(run.items[0].on, false, 'not yet: open 58 s');
    for (; t <= 62000; t += 1000) await run.tick();
    assert.equal(run.items[0].on, true);
    assert.deepEqual(said, ['The fridge door is open.']);
    assert.equal(readFileSync(lock, 'utf8'), '62000', 'the strip hold went to the temp lock');
    rmSync(dir, { recursive: true, force: true });
    await new Promise((r) => setTimeout(r, 120));
    const px = (await f.pixels(1)).pixels;
    assert.ok(px[0][0] > 50 && px[0][2] === 0, `strip shows red: ${px[0]}`);
  } finally { f.close(); }
});

test('no test refers to the real strip lock, so the suite cannot write it', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('./', import.meta.url);
  const needle = new RegExp(['kit-strip', '\\.lock|STRIP', '_LOCK'].join(''));   // built in pieces so this file does not match itself
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    assert.ok(!needle.test(readFileSync(new URL(f, dir), 'utf8')), `${f} refers to the real strip lock`);
  }
});
