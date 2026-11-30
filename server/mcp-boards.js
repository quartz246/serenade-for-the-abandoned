// MCP server (stdio): the 7 Galileo boards as tools, so Kiro can touch the real hardware while building.
// Tools: board_flicker, board_reboot, board_shell (read-only allowlist).
import { createInterface } from 'node:readline';
import { readFileSync, existsSync } from 'node:fs';
import { GalileoBridge } from './bridge.js';

const cfg = process.env.BOARDS && existsSync(process.env.BOARDS) ? JSON.parse(readFileSync(process.env.BOARDS, 'utf8')) : {};
const bridge = new GalileoBridge(cfg);

const tools = [
  { name: 'board_flicker', description: 'Flash one Galileo board\'s LED strip once.',
    inputSchema: { type: 'object', properties: { board: { type: 'integer', minimum: 1, maximum: 7 }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, level: { type: 'number', minimum: 0, maximum: 1 } }, required: ['board'] } },
  { name: 'board_reboot', description: 'Really reboot one Galileo board (~66 s until it is back on the network).',
    inputSchema: { type: 'object', properties: { board: { type: 'integer', minimum: 1, maximum: 7 } }, required: ['board'] } },
  { name: 'boards_list', description: 'List configured boards and whether each is real or simulated.',
    inputSchema: { type: 'object', properties: {} } },
];

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function text(s) { return { content: [{ type: 'text', text: s }] }; }

createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') return reply(m.id, { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'galileo-boards', version: '0.1.0' } });
  if (m.method === 'tools/list') return reply(m.id, { tools });
  if (m.method === 'tools/call') {
    const { name, arguments: a = {} } = m.params;
    const real = !!cfg[a.board];
    if (name === 'board_flicker') { bridge.flicker(a.board, a.color || '#ffffff', a.level ?? 0.5); return reply(m.id, text(`G${a.board} flickered (${real ? 'real board' : 'SIMULATED'})`)); }
    if (name === 'board_reboot') { bridge.reboot(a.board); return reply(m.id, text(`G${a.board} reboot sent (${real ? 'real board' : 'SIMULATED'})`)); }
    if (name === 'boards_list') return reply(m.id, text([1, 2, 3, 4, 5, 6, 7].map((b) => `G${b}: ${cfg[b] ? 'real ' + cfg[b].ip : 'simulated'}`).join('\n')));
    return reply(m.id, { isError: true, ...text('unknown tool') });
  }
  if (m.id !== undefined) reply(m.id, {});
});
