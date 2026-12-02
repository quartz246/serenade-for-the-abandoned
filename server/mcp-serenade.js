// MCP server (stdio) for Serenade for the Abandoned: Kiro's hands on the live machine.
// Tools talk to the hub's local API (server/heart-server.js), which only accepts calls from this machine.
// env: HUB (http://127.0.0.1:8190)
import { createInterface } from 'node:readline';

const HUB = process.env.HUB || 'http://127.0.0.1:8190';
const call = async (op, { method = 'POST', query = '', body } = {}) => {
  const r = await fetch(`${HUB}/heart/api/${op}${query}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
const board = { type: 'integer', minimum: 1, maximum: 7, description: 'physical board label G1..G7' };
const tools = [
  { name: 'serenade_state', description: 'Read the music box: spring level 0..1, which boards are awake, each board\'s live part, the recent notes, and which Galileos are real (answering on the network).', inputSchema: { type: 'object', properties: {} } },
  { name: 'wind', description: 'Turn the wind key n half-turns (each adds about 6% spring). Wakes the boards along the chain, heart first.', inputSchema: { type: 'object', properties: { n: { type: 'integer', minimum: 1, maximum: 20 } } } },
  { name: 'board_sleep', description: 'Put one board to sleep for 30 s (its lights go dark, its part stops), as if its organ failed.', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'board_wake', description: 'Wake one board for 30 s regardless of the spring.', inputSchema: { type: 'object', properties: { board }, required: ['board'] } },
  { name: 'say', description: 'Speak one line through the box\'s voice and write it into the boards\' journal (max 200 chars). Follow .kiro/steering/serenade.md: first person, fragile, never gory.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 200 } }, required: ['text'] } },
];
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
const text = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) }] });

createInterface({ input: process.stdin }).on('line', async (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') return reply(m.id, { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'serenade', version: '1.0.0' } });
  if (m.method === 'tools/list') return reply(m.id, { tools });
  if (m.method === 'tools/call') {
    const { name, arguments: a = {} } = m.params;
    try {
      if (name === 'serenade_state') { const s = await call('state', { method: 'GET' }); return reply(m.id, text({ spring: s.spring, plays: s.plays, viewers: s.viewers, awake: s.organs.filter((o) => o.alive).map((o) => `G${o.board} ${o.organ}`), real: s.organs.filter((o) => o.real).map((o) => `G${o.board}`), parts: Object.fromEntries(s.organs.filter((o) => o.part).map((o) => [o.organ, o.part.join('')])), notes: s.log.slice(-5).map((e) => `${e.from || 'box'}: ${e.text}`) })); }
      if (name === 'wind') return reply(m.id, text(await call('wind', { query: `?n=${a.n || 1}` })));
      if (name === 'board_sleep') return reply(m.id, text(await call('kill', { query: `?board=${a.board}` })));
      if (name === 'board_wake') return reply(m.id, text(await call('revive', { query: `?board=${a.board}` })));
      if (name === 'say') return reply(m.id, text(await call('say', { body: { text: a.text } })));
      return reply(m.id, { isError: true, ...text('unknown tool') });
    } catch (e) { return reply(m.id, { isError: true, ...text('hub not reachable: ' + e.message) }); }
  }
  if (m.id !== undefined) reply(m.id, {});
});
