// The ghost's brain. Two drivers behind one interface: attach(game).
//  - KiroGhost: a real Kiro agent, driven over ACP (Agent Client Protocol, JSON-RPC on stdio).
//    Every streamed chunk becomes words; every word is one token = one flicker on the board.
//  - TestGhost: a scripted stand-in for tests and offline runs. It is NOT the product ghost.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

function viewToPrompt(v) {
  const seen = v.seesBoards.map((s) => `G${s.board}${s.isHost ? ' (HOST)' : ''}${s.dark ? ' DARK' : ''}`).join(', ');
  return [
    v.dragged ? 'You went silent and were DRAGGED BACK.' : '',
    `You are on G${v.board}. Path so far: ${v.history.map((b) => 'G' + b).join(' > ')}.`,
    `Your camera shows: ${seen}.`,
    v.hostGunCharge === null ? 'You cannot see the gun.' : `The gun on G${v.host} is ${Math.round(v.hostGunCharge * 100)}% charged.`,
    `You may jump to: ${v.legalNext.map((b) => 'G' + b).join(' or ') || 'nowhere yet (a target is dark) — keep writing'}.`,
    `This spell has ${v.spellSoFar} tokens; a jump needs at least ${v.minSpell}.`,
    'Continue the spell. Output only spell words, separated by spaces. End with JUMP G<n> when ready.',
  ].filter(Boolean).join('\n');
}

class Base {
  attach(game) {
    this.game = game;
    this.busy = false;
    game.on('ghost:need', (view) => this.need(view));
  }
  async need(view) {
    if (this.busy || !['night', 'meeting'].includes(this.game.phase)) return;
    this.busy = true;
    let buf = '';
    const flushWords = (final) => {
      const parts = buf.split(/(\s+)/);
      const keep = final ? '' : parts.pop();
      this.game.ghostWrite(parts.join(''));
      buf = keep;
    };
    try {
      await this.think(view, (chunk) => { buf += chunk; flushWords(false); });
      flushWords(true);
    } catch (e) {
      this.game.emit('event', { kind: 'info', board: null, text: `ghost error: ${e.message}` });
    } finally {
      this.busy = false;
    }
  }
}

export class TestGhost extends Base {
  // Writes a filler spell with decoy board names, then jumps along a legal edge.
  async think(view, onChunk) {
    const words = ['wake', 'bind', 'lamp', 'veil', 'read', 'echo', 'hush', 'turn'];
    const decoys = [1, 2, 3, 4, 5, 6, 7].filter((b) => b !== view.board);
    const need = Math.max(0, view.minSpell - view.spellSoFar - 2);
    const out = [];
    for (let i = 0; i < need; i++) out.push(Math.random() < 0.2 ? 'G' + decoys[(i * 3) % decoys.length] : words[i % words.length]);
    if (view.legalNext.length) out.push('JUMP', 'G' + view.legalNext[0]); else out.push('hush', 'hush');
    onChunk(out.join(' ') + ' ');
  }
}

export class KiroGhost extends Base {
  constructor({ cmd = process.env.KIRO_ACP_CMD || 'kiro-cli acp', cwd = process.cwd() } = {}) {
    super();
    this.cmd = cmd; this.cwd = cwd; this.id = 0; this.pending = new Map(); this.onChunk = null;
  }

  async start() {
    const [bin, ...args] = this.cmd.split(' ');
    this.proc = spawn(bin, args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'inherit'] });
    this.proc.on('exit', (c) => { for (const p of this.pending.values()) p.reject(new Error(`kiro exited ${c}`)); });
    createInterface({ input: this.proc.stdout }).on('line', (l) => this.onLine(l));
    await this.rpc('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const s = await this.rpc('session/new', { cwd: this.cwd, mcpServers: [] });
    this.sessionId = s.sessionId;
  }

  rpc(method, params) {
    const id = ++this.id;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  onLine(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && this.pending.has(m.id) && !m.method) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      return m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
    if (m.method === 'session/update') {
      const u = m.params?.update;
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') this.onChunk?.(u.content.text);
      return;
    }
    if (m.method === 'session/request_permission' && m.id !== undefined) {
      // The ghost gets no tools during a night: its only power is the pen.
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'cancelled' } } }) + '\n');
    }
  }

  async think(view, onChunk) {
    if (!this.sessionId) await this.start();
    this.onChunk = onChunk;
    try {
      await this.rpc('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text: viewToPrompt(view) }] });
    } finally { this.onChunk = null; }
  }
}

export { viewToPrompt };
