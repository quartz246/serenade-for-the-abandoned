// End-to-end replay of the Dec 4 real-key test (R23, task 24): the spring held at 0.75-0.93 by short winds while the
// room's sound flickers loud/silent. The ears must stay awake while the spring is above their run-down point (0.75),
// and "All seven of us are awake" is said once per wind, even when the ears dip below 0.75 and come back.
// Boots the real hub in a throwaway copy (like hub.e2e.test.mjs): 7 simulated boards, a fake kiro-cli, run-down 40 s,
// no ears worker (EARS_WORKER points at a closed port, so the clips only feed the hub's loudness sense), and no live
// senses file (HEART_SENSES), so the real key's winding sense can't wind this hub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const WS = createRequire(import.meta.url)(REPO + 'node_modules/ws');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));
const FAKE = `#!/usr/bin/env node
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => setTimeout(() => {
  const note = /You are the (\\w+) board[^]*Write ONE note to (\\w+)/.exec(s);
  if (note) console.log('Fake Kiro note from ' + note[1].toLowerCase() + ' to ' + note[2].toLowerCase() + ': I hear the waltz.');
  else console.log(JSON.stringify({ part: [1,0,0,3,0,0,5,0,0,3,0,0,6,0,0,1,0,0,4,0,0,5,0,0] }));
}, 800));
`;
// a 1 s, 16 kHz mono 16-bit clip: a loud 880 Hz tone or silence
const wav = (loud) => {
  const n = 16000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  if (loud) for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(16000 * Math.sin(2 * Math.PI * 880 * i / 16000)), 44 + i * 2);
  return b;
};

test('ears stay awake while the spring is held at 0.75-0.93 with flickering sound; "full" once per wind', { timeout: 150000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-ears-'));
  execFileSync('cp', ['-r', REPO + 'server', REPO + 'kit', REPO + '.kiro', REPO + 'package.json', dir]);
  symlinkSync(REPO + 'node_modules', join(dir, 'node_modules'));
  symlinkSync(REPO + 'web', join(dir, 'web'));
  const steer = join(dir, '.kiro/steering/serenade.md');
  writeFileSync(steer, readFileSync(steer, 'utf8').replace(/"runDownSeconds":\s*\d+/, '"runDownSeconds": 40').replace(/"wakeGapSeconds":\s*\d+/, '"wakeGapSeconds": 0.5'));
  writeFileSync(join(dir, 'fake-kiro.mjs'), FAKE); chmodSync(join(dir, 'fake-kiro.mjs'), 0o755);
  const clips = join(dir, 'data/ears/phone'); mkdirSync(clips, { recursive: true });
  const port = rnd(20000, 40000), simBase = rnd(41000, 59000);
  const env = { ...process.env, KIT_SIM: '1', TTS: 'off', PORT: String(port), KIT_SIM_PORT: String(simBase), KIRO_BIN: join(dir, 'fake-kiro.mjs'), HOME: dir, EARS_WORKER: 'http://127.0.0.1:9', HEART_SENSES: join(dir, 'no-senses.json'), HEART_LAMPS: join(dir, 'no-lamps.json') };
  for (const k of ['HEART_SIM', 'MYSTERY_AI', 'SERENADE_AI']) delete env[k];
  const hub = spawn(process.execPath, ['server/mystery-server.js'], { cwd: dir, env, stdio: 'ignore' });
  const says = [];
  let spring = 0, earsAwake = false, ws, ear = null, clip = 0;
  const wind = (n) => fetch(`http://127.0.0.1:${port}/heart/api/wind?n=${n}`, { method: 'POST' });
  const until = async (ok, ms) => { const t = Date.now() + ms; while (Date.now() < t && !ok()) await wait(100); return ok(); };
  try {
    let up = false;
    for (let i = 0; i < 300 && !up; i++) { try { await fetch(`http://127.0.0.1:${port}/heart/api/state`); up = true; } catch { await wait(200); } }
    assert.ok(up, 'the hub started');
    ws = new WS(`ws://127.0.0.1:${port}/heart/ws`);
    ws.on('message', (raw) => { const m = JSON.parse(raw);
      if (m.type === 'say') says.push({ ...m, spring });
      if (m.type === 'state') { spring = m.spring; earsAwake = !!m.organs.find((o) => o.organ === 'ears').alive; } });
    await new Promise((r) => ws.once('open', r));
    // the room's sound flickers: a loud clip, then silence, every 1.5 s
    ear = setInterval(() => { clip++; try { writeFileSync(join(clips, `clip-${String(clip).padStart(5, '0')}.wav`), wav(clip % 2 === 1)); } catch {} }, 1500);

    await wind(20);
    assert.ok(await until(() => says.some((s) => s.kind === 'full'), 90000), 'all seven woke');
    const earsNotes = () => says.filter((s) => s.kind === 'note' && s.from === 'ears').length;
    const earsSleeps = () => says.filter((s) => s.kind === 'sleep' && s.from === 'ears');

    // hold: short winds keep the spring between 0.75 and 0.93 for 25 s (the pattern from the real-key log)
    assert.ok(await until(() => spring < 0.9, 15000), 'the spring ran down from full');
    let low = 1, high = 0;
    const t1 = Date.now() + 25000;
    while (Date.now() < t1) {
      if (spring < 0.79) await wind(1);
      await wait(150);
      low = Math.min(low, spring); high = Math.max(high, spring);
    }
    assert.ok(low > 0.75 && high <= 0.93, `the spring stayed in the replayed band (${low}-${high})`);
    assert.equal(earsSleeps().length, 0, 'the ears never sleep while the spring is above their run-down point');
    assert.ok(earsAwake, 'the ears are awake at the end of the hold');

    // dip: the spring runs down past 0.75 (the ears sleep, by the steering rule), then two half-turns bring them back
    assert.ok(await until(() => earsSleeps().length === 1, 15000), 'the ears sleep once the spring reaches 0.75');
    assert.ok(earsSleeps()[0].spring <= 0.76, `the ears slept at their run-down point (${earsSleeps()[0].spring})`);
    await wind(2);
    assert.ok(await until(() => earsNotes() === 2, 20000), 'the ears came back with a new note');
    await wait(1000);
    assert.equal(says.filter((s) => s.kind === 'full').length, 1, '"full" said once per wind, not on the ears\' re-wake');
  } finally {
    clearInterval(ear);
    try { ws && ws.close(); } catch {}
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
