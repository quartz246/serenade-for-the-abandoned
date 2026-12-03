// End-to-end: winding the box drives the wake chain even in scene mode (R19-R22, task 23).
// Boots the real hub (server/mystery-server.js, scene mode, 7 simulated boards) in a throwaway copy of the working tree:
// no boards/boards.json (no real board is contacted), no data/ from the live hub. The model is a fake kiro-cli that takes
// a fixed time per call. By default time is scaled (call 1.56 s, run-down 40 s, ~90 s test); E2E_REAL=1 uses the
// real 15.6 s per call and the steering file's own timings (~5 min).
// MYSTERY_AI is not set: the fake Kiro must answer, so notes prove the whole path (hub -> serenade-ai -> kiro-cli).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const WS = createRequire(import.meta.url)(REPO + 'node_modules/ws');
const REAL = process.env.E2E_REAL === '1';
const CALL_S = REAL ? 15.6 : 1.56, RUNDOWN_S = REAL ? null : 40, GAP_S = REAL ? null : 0.5;
const CHAIN = ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));

// the fake kiro-cli: reads the prompt on stdin, waits CALL_S, answers a note or a part
const FAKE = `#!/usr/bin/env node
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => setTimeout(() => {
  const note = /You are the (\\w+) board[^]*Write ONE note to (\\w+)/.exec(s);
  if (note) console.log('Fake Kiro note from ' + note[1].toLowerCase() + ' to ' + note[2].toLowerCase() + ': the key turns and I feel it.');
  else console.log(JSON.stringify({ part: [1,0,0,3,0,0,5,0,0,3,0,0,6,0,0,1,0,0,4,0,0,5,0,0] }));
}, ${CALL_S * 1000}));
`;

test('winding a scene-mode hub wakes the boards one by one, then they fall asleep in reverse', { timeout: REAL ? 420000 : 150000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-e2e-'));
  execFileSync('cp', ['-r', REPO + 'server', REPO + 'kit', REPO + '.kiro', REPO + 'package.json', dir]);
  symlinkSync(REPO + 'node_modules', join(dir, 'node_modules'));
  symlinkSync(REPO + 'web', join(dir, 'web'));
  const steer = join(dir, '.kiro/steering/serenade.md');
  let md = readFileSync(steer, 'utf8');
  if (RUNDOWN_S) md = md.replace(/"runDownSeconds":\s*\d+/, `"runDownSeconds": ${RUNDOWN_S}`).replace(/"wakeGapSeconds":\s*\d+/, `"wakeGapSeconds": ${GAP_S}`);
  writeFileSync(steer, md);
  writeFileSync(join(dir, 'fake-kiro.mjs'), FAKE); chmodSync(join(dir, 'fake-kiro.mjs'), 0o755);
  const port = rnd(20000, 40000), simBase = rnd(41000, 59000);
  const env = { ...process.env, KIT_SIM: '1', TTS: 'off', PORT: String(port), KIT_SIM_PORT: String(simBase), KIRO_BIN: join(dir, 'fake-kiro.mjs'), HOME: dir };
  for (const k of ['HEART_SIM', 'MYSTERY_AI', 'SERENADE_AI']) delete env[k];
  const hub = spawn(process.execPath, ['server/mystery-server.js'], { cwd: dir, env, stdio: 'ignore' });
  const says = [], order = [], strip = [];
  let maxStep = 0, last = [], sceneMode = false, ws, dark = false;
  try {
    let up = false;   // the hub can take a while to start while the other test files run
    for (let i = 0; i < 300 && !up; i++) { try { await fetch(`http://127.0.0.1:${port}/heart/api/state`); up = true; } catch { await wait(200); } }
    assert.ok(up, 'the hub started');
    ws = new WS(`ws://127.0.0.1:${port}/heart/ws`);
    ws.on('message', (raw) => { const m = JSON.parse(raw);
      if (m.type === 'say') says.push(m);
      if (m.type === 'state') {
        if (m.scene) sceneMode = true;
        const now = m.organs.filter((o) => o.alive).map((o) => o.organ), added = now.filter((o) => !last.includes(o));
        if (m.spring > 0) maxStep = Math.max(maxStep, added.length);
        for (const o of added) if (!order.includes(o)) order.push(o);
        last = now; if (m.spring <= 0 && !now.length) dark = true;
      } });
    await new Promise((r) => ws.once('open', r));
    const lamps = setInterval(async () => { try { strip.push((await (await fetch(`http://127.0.0.1:${simBase + 1}/status`)).json()).lights); } catch {} }, 1000);
    for (let i = 0; i < 18; i++) { ws.send(JSON.stringify({ type: 'wind' })); await wait(330); }   // hold the key 6 s, like the page
    const t0 = Date.now(), until = t0 + (REAL ? 400000 : 140000);
    while (Date.now() < until && !says.some((s) => s.kind === 'zero')) await wait(500);
    await wait(1500); clearInterval(lamps);
    console.log(`# e2e: ${says.filter((s) => s.kind === 'note').length} notes, zero line after ${Math.round((Date.now() - t0) / 1000)} s (call ${CALL_S} s)`);

    const notes = says.filter((s) => s.kind === 'note');
    assert.ok(sceneMode, 'the hub runs in scene mode (the mode that used to stop the chain)');
    assert.equal(says.filter((s) => s.kind === 'anyone').length, 1, '"Is anyone there?" on the first wind');
    assert.equal(says.find((s) => s.kind === 'anyone').text, 'Is anyone there?');
    assert.deepEqual(order.slice(0, 7), CHAIN, 'wake order follows the steering chain');
    assert.equal(maxStep, 1, 'one board wakes at a time while the box is wound');
    assert.deepEqual(notes.map((n) => n.from).slice(0, 7), CHAIN, 'each board writes one note, in chain order');
    assert.ok(notes.every((n) => /^Fake Kiro note from \w+ to \w+/.test(n.text)), 'the notes came from the model, not the fallback');
    assert.equal(says.filter((s) => s.kind === 'full').length, 1, "the 'full' line once, after the 7th board");
    assert.ok(strip.some((l) => l === 'segments:7/7'), 'all seven lamps lit on the simulated strip');
    assert.deepEqual(says.filter((s) => s.kind === 'sleep').map((s) => s.from), ['ears', 'eyes', 'memory', 'lights', 'voice', 'light'], 'sleep lines in reverse chain order');
    assert.equal(says.filter((s) => s.kind === 'low').length, 1);
    const zero = says.filter((s) => s.kind === 'zero');
    assert.equal(zero.length, 1); assert.equal(zero[0].from, 'heart', 'the heart says the last line');
    assert.ok(dark, 'nobody is awake at the end');
  } finally {
    try { ws && ws.close(); } catch {}
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
