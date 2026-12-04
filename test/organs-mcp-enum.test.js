// R1 (crew-seven): the lamp tool's mood enum is exactly MOOD_WORDS from server/moods.js.
// Stdio only: spawns the MCP server, sends initialize and tools/list, calls no tool, starts no HTTP server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { MOOD_WORDS } from '../server/moods.js';

test('organs-mcp lamp tool: mood enum equals MOOD_WORDS', async () => {
  const child = spawn(process.execPath, ['kit/host/organs-mcp.cjs'], { env: { ...process.env, BOARD: '2' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m); } });
  const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout waiting for ' + method)), 10000);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  try {
    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.serverInfo.name, 'organs');
    const list = await rpc(2, 'tools/list');
    const lamp = list.result.tools.find((t) => t.name === 'lamp');
    assert.ok(lamp, 'lamp tool is listed');
    assert.deepEqual(lamp.inputSchema.properties.mood.enum, MOOD_WORDS);
    for (const w of MOOD_WORDS) assert.ok(lamp.description.includes(w), `description lists ${w}`);
  } finally { child.kill(); }
});
