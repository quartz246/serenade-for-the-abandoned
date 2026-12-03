// Resurrection Kit MCP server (stdio). Gives an agent hands on a row of old boards: find them, bring them back,
// lock them, install the board program, then light them and read their senses.
// env: KIT_SIM=1 (seven simulated boards, nothing real is touched) | KIT_BOARDS=boards.json [KIT_RELAY=url]
//      KIT_JUMP=host  machine on the boards' LAN that runs the LAN scripts (discover/flash/lock); unset = this machine
// Tools that change a board (flash, lock, install) do nothing without confirm:true; they return the plan instead.
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Fleet } from './fleet.js';
import { makeRecipe, prove } from './maker.js';
import { Runner } from './runner.js';

const KIT = fileURLToPath(new URL('..', import.meta.url));
const JUMP = process.env.KIT_JUMP || '';
const fleet = await Fleet.fromEnv();
const SIM = fleet.mode === 'sim';
const HUB = process.env.KIT_HUB || 'http://127.0.0.1:8190';   // the hub runs recipes on the real boards
let simRunner = null;                                            // on a simulated fleet, recipes run in this process

const board = { type: 'integer', minimum: 1, maximum: 99, description: 'board number (as in boards.json)' };
const ip = { type: 'string', pattern: '^[0-9]{1,3}(\\.[0-9]{1,3}){3}$' };
const confirm = { type: 'boolean', description: 'true to really do it; otherwise the tool only returns the plan' };
const tools = [
  { name: 'boards_list', description: 'List the boards in this fleet and whether each answers (real or simulated).', inputSchema: { type: 'object', properties: {} } },
  { name: 'board_status', description: 'One board\'s status: uptime, load, chip temperature, strip, sensor, what its lights are doing.', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'board_lights', description: 'Light a board\'s LED strip. Give ONE of: fill (#rrggbb, level 0..1), pixels (array of #rrggbb), segments ([{on,color,level,pattern}], size), or off:true. Lights fade out `hold` seconds (default 10) after the last call.',
    inputSchema: { type: 'object', properties: { board, fill: { type: 'string' }, level: { type: 'number' }, pixels: { type: 'array' }, segments: { type: 'array' }, size: { type: 'integer' }, step: { type: 'number' }, breathe: { type: 'number' }, off: { type: 'boolean' }, hold: { type: 'number' } }, required: ['board'] } },
  { name: 'board_see', description: 'What the strip is showing right now: runs of LEDs with their colors (to check your lights did what you meant).', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'board_sense', description: 'Latest distance reading (mm) from the board\'s VL53L0X sensor, or null.', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'boards_discover', description: 'Scan the boards\' LAN for Intel Galileos (MAC 98:4f:ee:…) and say what state each is in: factory, telnet, ssh, boardd.', inputSchema: { type: 'object', properties: { prefix: { type: 'string', pattern: '^[0-9]{1,3}(\\.[0-9]{1,3}){2}$' } } } },
  { name: 'board_flash', description: 'Bring a factory Galileo Gen 1 back: firmware 732 -> 1.1.0 so it boots Linux from its SD card, then name it. Needs the board on Ethernet + USB to the LAN machine. Runs ~10 min in the background; read progress with job_log.',
    inputSchema: { type: 'object', properties: { mac: { type: 'string', pattern: '^([0-9a-fA-F]{2}[:-]?){2,6}$' }, name: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,15}$' }, confirm }, required: ['mac', 'name'] } },
  { name: 'board_lock_ssh', description: 'Make root SSH key-only on a resurrected board, testing the new sshd config on the board before applying it.', inputSchema: { type: 'object', properties: { ip, confirm }, required: ['ip'] } },
  { name: 'board_install', description: 'Install or refresh the kit\'s board program (boardd) and start it at boot. strip: drives an SK9822 strip on SPI; sensor: reads a VL53L0X on I2C.',
    inputSchema: { type: 'object', properties: { ip, strip: { type: 'boolean' }, sensor: { type: 'boolean' }, leds: { type: 'integer', minimum: 1, maximum: 1000 }, confirm }, required: ['ip'] } },
  { name: 'recipe_make', description: 'Turn a person\'s plain-English need into a recipe for the boards (written by an agent), plus scenarios, and prove it in the simulator. Returns the recipe, a plain summary and each scenario\'s pass/fail; or what part is missing if today\'s senses cannot do it.', inputSchema: { type: 'object', properties: { need: { type: 'string', maxLength: 300 } }, required: ['need'] } },
  { name: 'recipe_try', description: 'Check a recipe and run its scenarios in the simulator (no boards touched).', inputSchema: { type: 'object', properties: { recipe: { type: 'object' }, scenarios: { type: 'array' } }, required: ['recipe', 'scenarios'] } },
  { name: 'recipe_run', description: 'Run a proven recipe on the boards (it must pass its scenarios first). Real boards need confirm:true; returns the plan otherwise.', inputSchema: { type: 'object', properties: { recipe: { type: 'object' }, scenarios: { type: 'array' }, confirm }, required: ['recipe', 'scenarios'] } },
  { name: 'lamp_say', description: 'Say a short sentence out loud through the lamp\'s voice (a phone on /kit/voice/ playing to a Bluetooth speaker). Needs confirm:true; on a simulated fleet it only shows the plan.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 300 }, confirm }, required: ['text'] } },
  { name: 'phone_listen', description: 'What the lamp heard: the newest sound clips from the phone on /kit/voice/ (its ears), with how old and how loud each is (loudness 0..1, RMS). Wav files on this machine for an agent to analyse. Read-only.', inputSchema: { type: 'object', properties: { n: { type: 'integer', minimum: 1, maximum: 50 } } } },
  { name: 'recipe_stop', description: 'Stop a running recipe by name.', inputSchema: { type: 'object', properties: { name: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,40}$' }, confirm }, required: ['name'] } },
  { name: 'board_agent', description: 'Give a board a task for the agent that lives ON it (agentd: a mini-swe loop on the board\'s own chip; each step it asks the model, runs one shell command on the board, reads the output). Waits up to 100 s, then returns the steps so far; read the rest with board_agent_log.',
    inputSchema: { type: 'object', properties: { board, task: { type: 'string', maxLength: 1000 }, steps: { type: 'integer', minimum: 1, maximum: 40 } }, required: ['board', 'task'] } },
  { name: 'board_agent_log', description: 'The board agent\'s current or last task: state (thinking/running/done/stopped/error), every step (thought, command, return code, output) and its answer. Read-only.', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'concert_status', description: 'The boards\' concert engine while a music box plays: what it hears (beat, key, the box\'s loop and speed), the section the boards are playing, the chords, and its log. Read-only.', inputSchema: { type: 'object', properties: {} } },
  { name: 'concert_steer', description: 'Steer the boards\' concert live, from the next block on: section (soft, melody, counter, tutti, breath, grand), intensity 0..1, style (legato or waltz), mute (roles: strings, violin, bass, flute, trumpet, inner), or end:true for the final chord now. Give null to a key to give it back to the engine.',
    inputSchema: { type: 'object', properties: { section: { type: ['string', 'null'], enum: ['soft', 'melody', 'counter', 'tutti', 'breath', 'grand', null] }, intensity: { type: ['number', 'null'], minimum: 0, maximum: 1 }, style: { type: ['string', 'null'], enum: ['legato', 'waltz', null] }, mute: { type: ['array', 'null'], items: { type: 'string', enum: ['strings', 'violin', 'bass', 'flute', 'trumpet', 'inner'] } }, end: { type: 'boolean' } } } },
  { name: 'job_log', description: 'Last lines of a background job (board_flash) by board name.', inputSchema: { type: 'object', properties: { name: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,15}$' } }, required: ['name'] } },
];

const text = (s) => ({ content: [{ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s, null, 1) }] });
const fail = (s) => ({ isError: true, ...text(s) });
const sshJump = JUMP ? ['ssh', '-o', 'ConnectTimeout=15', '-o', 'BatchMode=yes', JUMP] : null;

// run a command, capped at `ms`; returns combined output
function run(argv, { input, ms = 120000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => { p.kill('SIGTERM'); out += '\n[timed out]'; }, ms);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out: out.trim() }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    p.stdin.end(input || '');
  });
}
// a LAN script (kit/scripts/*.sh): copied to the jump machine's ~/kit/ and run there, or run here
async function lan(script, args, { background } = {}) {
  const path = `${KIT}scripts/${script}`;
  if (!sshJump) {
    if (background) { const p = spawn('bash', ['-c', `mkdir -p ~/kit-logs; nohup bash "$0" "$@" > ~/kit-logs/${background}.log 2>&1 &`, path, ...args], { stdio: 'ignore', detached: true }); p.unref(); return { code: 0, out: `started; log ~/kit-logs/${background}.log` }; }
    return run(['bash', path, ...args]);
  }
  const { readFileSync } = await import('node:fs');
  const put = await run([...sshJump, `mkdir -p ~/kit ~/kit-logs && cat > ~/kit/${script}`], { input: readFileSync(path) });
  if (put.code !== 0) return put;
  const cmd = `bash ~/kit/${script} ${args.join(' ')}`;          // args are pattern-checked by the tool schemas below
  return background ? run([...sshJump, `nohup ${cmd} > ~/kit-logs/${background}.log 2>&1 < /dev/null & echo started; log ~/kit-logs/${background}.log`])
    : run([...sshJump, cmd]);
}
const plan = (what, steps) => text({ dryRun: true, what, steps, howToRun: 'call again with confirm:true' });

// pixel runs: [[from,to,'#rrggbb'], ...] so an agent can read a 150-LED strip at a glance
function runs(px) {
  const hex = (p) => '#' + p.map((v) => v.toString(16).padStart(2, '0')).join('');
  const out = [];
  px.forEach((p, i) => { const h = hex(p); const last = out.at(-1); if (last && last[2] === h) last[1] = i; else out.push([i, i, h]); });
  return out;
}

const check = {
  board: (a) => Number.isInteger(a.board) && fleet.boards[a.board],
  ip: (a) => /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(a.ip || ''),
  mac: (a) => /^([0-9a-fA-F]{2}[:-]?){2,6}$/.test(a.mac || ''),
  name: (a) => /^[a-z][a-z0-9-]{0,15}$/.test(a.name || ''),
};

async function call(name, a) {
  if (['board_status', 'board_lights', 'board_see', 'board_sense', 'board_agent', 'board_agent_log'].includes(name) && !check.board(a)) return fail(`no board ${a.board}; boards: ${Object.keys(fleet.boards).join(', ') || 'none (set KIT_BOARDS or KIT_SIM=1)'}`);
  switch (name) {
    case 'boards_list': {
      const st = await fleet.statusAll();
      return text(fleet.list().map((b) => ({ ...b, answers: !!st[b.n], strip: !!(st[b.n] && st[b.n].strip), tempC: st[b.n] ? st[b.n].tempC : null })));
    }
    case 'board_status': { const s = await fleet.status(a.board); return s ? text(s) : fail(`board ${a.board} does not answer (boardd not installed, or the board is off)`); }
    case 'board_lights': {
      const { board: _, ...body } = a;
      let r; try { r = await fleet.lights(a.board, body); } catch (e) { return fail(e.message); }
      return r ? text({ ...r, board: a.board, sim: SIM }) : fail(`board ${a.board} does not answer`);
    }
    case 'board_see': { const p = await fleet.pixels(a.board); if (!p) return fail(`board ${a.board} does not answer`); return p.pixels ? text({ leds: p.leds, runs: runs(p.pixels) }) : fail(`board ${a.board} has no strip`); }
    case 'board_sense': { const s = await fleet.sense(a.board); return s ? text(s) : fail(`board ${a.board} does not answer`); }
    case 'boards_discover':
      if (SIM) return text(fleet.list().map((b) => `${b.ip}:${8300 + b.n} 98:4f:ee:00:00:0${b.n} boardd (simulated)`).join('\n'));
      if (a.prefix && !/^[0-9]{1,3}(\.[0-9]{1,3}){2}$/.test(a.prefix)) return fail('prefix like 192.168.1');
      return text((await lan('discover.sh', a.prefix ? [a.prefix] : [])).out || 'no Galileo on the LAN');
    case 'board_flash': {
      if (!check.mac(a) || !check.name(a)) return fail('mac like 98:4f:ee:00:4c:63 or 4c63; name like board7');
      const steps = ['find the board by MAC on the LAN', 'open a shell through its USB serial (the clloader "sketch" trick)', 'check firmware is 732 (stop otherwise)',
        'copy the 1.1.0 capsule, check md5 edb4432b…', 'trigger the capsule update, reboot -f', 'wait for SSH (~10 min), name the board'];
      if (!a.confirm || SIM) return plan(`flash ${a.mac} as ${a.name}${SIM ? ' (simulated fleet: nothing runs)' : ''}`, steps);
      return text((await lan('flash.sh', [a.mac, a.name], { background: a.name })).out);
    }
    case 'board_lock_ssh':
      if (!check.ip(a)) return fail('ip like 192.168.1.70');
      if (!a.confirm || SIM) return plan(`key-only SSH on ${a.ip}`, ['install the kit key (first login: empty factory password)', 'check the key logs in', 'write sshd_config.new with without-password', 'sshd -t on the board; only then swap it in', 'check the key still works and a no-key login is refused']);
      return text((await lan('lock-ssh.sh', [a.ip])).out);
    case 'board_install': {
      if (!check.ip(a)) return fail('ip like 192.168.1.70');
      const env = [a.strip && 'STRIP=1', a.sensor && 'SENSOR=1', a.leds && `LEDS=${a.leds | 0}`].filter(Boolean);
      if (!a.confirm || SIM) return plan(`install boardd on ${a.ip} ${env.join(' ')}`, ['copy boardd.js, sk9822.js, vl53l0x.js, boardd.service to /home/root/kit', 'write boardd.env', 'enable + restart the boardd service', 'print its /status']);
      return text((await run(['bash', `${KIT}scripts/install.sh`, a.ip, ...env])).out);
    }
    case 'recipe_make': {
      const r = await makeRecipe(a.need);
      if (r.error || r.cannot) return text(r);
      return text({ ...r, results: r.results.map(({ trace, ...x }) => x) });
    }
    case 'recipe_try': { const p = prove({ recipe: a.recipe, scenarios: a.scenarios }); return text({ proven: !p.problems.length, problems: p.problems, results: p.results.map(({ trace, ...x }) => x) }); }
    case 'recipe_run': {
      const p = prove({ recipe: a.recipe, scenarios: a.scenarios });
      if (p.problems.length) return fail(`not proven in the simulator: ${p.problems.join('; ')}`);
      if (SIM) { if (!simRunner) simRunner = new Runner(fleet, { log: () => {} }).start(); simRunner.add(a.recipe); return text({ running: a.recipe.name, on: 'simulated boards', scenarios: p.results.length }); }
      if (!a.confirm) return plan(`run "${a.recipe.name}" on the real boards`, [a.recipe.summary || a.recipe.need, `reads: ${a.recipe.sensor ? 'board ' + a.recipe.sensor.board + ' distance sensor' : 'board vitals / clock'}`, `${p.results.length} scenarios pass in the simulator`, 'the hub saves it in data/recipes/ and runs it every second']);
      try { const r = await fetch(`${HUB}/kit/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recipe: a.recipe, scenarios: a.scenarios }) }); return r.ok ? text(await r.json()) : fail(JSON.stringify(await r.json())); } catch (e) { return fail('hub not reachable: ' + e.message); }
    }
    case 'recipe_stop': {
      if (SIM) { if (simRunner) simRunner.remove(a.name); return text({ stopped: a.name }); }
      if (!a.confirm) return plan(`stop "${a.name}" on the real boards`, ['remove it from the hub', 'delete data/recipes/' + a.name + '.json']);
      try { const r = await fetch(`${HUB}/kit/api/stop?name=${encodeURIComponent(a.name)}`, { method: 'POST' }); return text(await r.json()); } catch (e) { return fail('hub not reachable: ' + e.message); }
    }
    case 'lamp_say': {
      const t = String(a.text || '').trim().slice(0, 300); if (!t) return fail('say what?');
      if (SIM || !a.confirm) return plan(`say out loud: "${t}"`, ['the hub turns it into the lamp\'s voice', 'every phone listening on /kit/voice/ plays it']);
      try { const r = await fetch(`${HUB}/kit/api/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) }); return r.ok ? text(await r.json()) : fail(JSON.stringify(await r.json())); } catch (e) { return fail('hub not reachable: ' + e.message); }
    }
    case 'phone_listen': {
      if (SIM) return text({ clips: [], note: 'simulated fleet: no phone' });
      try { const r = await fetch(`${HUB}/kit/api/ears/latest?n=${Math.min(50, Math.max(1, +a.n || 5))}`); const j = await r.json(); return r.ok ? text({ listening: !!(j.clips[0] && j.clips[0].ageS < 15), ...j }) : fail(JSON.stringify(j)); } catch (e) { return fail('hub not reachable: ' + e.message); }
    }
    case 'concert_status': case 'concert_steer': {
      const at = (process.env.CONCERT_URL || 'http://127.0.0.1:8198') + '/engine/' + (name === 'concert_status' ? 'status' : 'set');
      try {
        const r = name === 'concert_status' ? await fetch(at, { signal: AbortSignal.timeout(4000) })
          : await fetch(at, { method: 'POST', body: JSON.stringify(Object.fromEntries(['section', 'intensity', 'style', 'mute', 'end'].filter((k) => k in a).map((k) => [k, a[k]]))), signal: AbortSignal.timeout(4000) });
        return text(await r.json());
      } catch (e) { return fail('the concert engine is not running (tools/violin-worker.py on :8198): ' + e.message); }
    }
    case 'board_agent': case 'board_agent_log': {
      const b = fleet.boards[a.board];
      if (SIM || !b.ip) return fail('board agents run on real boards only (agentd on :8301)');
      const at = `http://${b.ip}:8301/task`;
      const get = async () => (await fetch(at, { signal: AbortSignal.timeout(5000) })).json();
      try {
        if (name === 'board_agent_log') return text(await get());
        const r = await fetch(at, { method: 'POST', body: JSON.stringify({ task: a.task, steps: a.steps }), signal: AbortSignal.timeout(5000) });
        const j = await r.json(); if (!r.ok) return fail(JSON.stringify(j));
        for (let i = 0; i < 50; i++) { await new Promise((ok) => setTimeout(ok, 2000)); const s = await get(); if (!['thinking', 'running'].includes(s.state)) return text(s); }
        return text({ ...(await get()), note: 'still working; read on with board_agent_log' });
      } catch (e) { return fail(`board ${a.board} agent does not answer: ${e.message}`); }
    }
    case 'job_log':
      if (!check.name(a)) return fail('name like board7');
      if (SIM) return text('simulated fleet: no jobs');
      return text((await (sshJump ? run([...sshJump, `tail -n 15 ~/kit-logs/${a.name}.log`]) : run(['bash', '-c', `tail -n 15 ~/kit-logs/${a.name}.log`]))).out);
  }
  return fail('unknown tool');
}

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
const pending = new Set();
createInterface({ input: process.stdin }).on('line', (line) => { const p = handle(line); pending.add(p); p.finally(() => pending.delete(p)); })
  .on('close', async () => { await Promise.allSettled([...pending]); if (simRunner) simRunner.stop(); fleet.close(); process.exit(0); });
async function handle(line) {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') return reply(m.id, { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'resurrect-kit', version: '1.0.0' } });
  if (m.method === 'tools/list') return reply(m.id, { tools });
  if (m.method === 'tools/call') { try { return reply(m.id, await call(m.params.name, m.params.arguments || {})); } catch (e) { return reply(m.id, fail(e.message)); } }
  if (m.id !== undefined) reply(m.id, {});
}
