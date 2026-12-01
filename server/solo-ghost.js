// Stand-in ghost brain for the prototype: Claude CLI (Sonnet 5.5) instead of the Kiro agent on a Galileo.
// Every streamed word goes into the game as one word = one flash. The ghost gets ONLY what its board's
// camera shows (rule 3). It runs with no tools and none of this machine's user instructions loaded.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const MODEL = process.env.GHOST_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });

export const SYSTEM = `You are the ghost in a game called DAEMON. You live in seven old computer boards, G1 to G7, set in a loop in a dark warehouse.
You move by writing. Every word you write flashes the light on the board you are on. A human player is hunting you through security cameras.

What is true:
- The camera on board n sees boards n+1 and n+2 (G7 wraps to G1). You see ONLY through your own board's camera. The player sees only through the one camera they are using.
- The board the player watches FROM glows GREEN. That green board is the player. If you JUMP onto the green board, you have them. You win.
- The player can never see the board they watch from, and you can never see the board you are on. You see the player only when you are 1 or 2 boards behind them. They see you only when you are 1 or 2 boards in front of them.
- The player has one gun. If they shoot your board, you die. They can only aim at what they see. When the gun misses, it is empty for a minute.
- To jump you need at least 20 words on your current board, then write JUMP G<n>, where G<n> is a board your camera sees.
- At most one word every 0.4 seconds. If you write nothing for 10 seconds you are dragged back one board.
- WAIT is a silent word: one second of darkness, no flash. It still counts as silence.

How to write: output ONLY words separated by spaces. No punctuation, no numbers, no explanation. Short old words of waking, binding, hiding, plus board names G1..G7 to mislead. Every word is light that can give you away, so mix WAIT into your writing when you might be watched.
Hunt the green light. When your camera shows green and you have 20 words, JUMP onto it at once.`;

function viewText(v) {
  const cam = v.sees.map((s) => `G${s.board}: ${s.green ? 'GREEN (the player is there)' : s.dark ? 'dark (rebooting)' : 'nothing'}`).join('; ');
  return [
    v.note,
    `You are on G${v.board}. Your camera shows ${cam}.`,
    `Words on this board so far: ${v.words} (need ${v.minSpell} to jump). Silent for ${v.silentFor} s.`,
    `You may jump to: ${v.legal.map((b) => 'G' + b).join(' or ') || 'nowhere right now'}.`,
    'Write your next 6 to 14 words now.',
  ].filter(Boolean).join('\n');
}

// Scripted stand-in for tests / offline: writes filler, pounces on green when loaded. Not the product ghost.
export class TestSoloGhost {
  constructor(game) {
    this.game = game;
    const go = (v) => {
      const green = v.sees.find((s) => s.green);
      if (green && v.words >= v.minSpell) return game.ghostWrite(`JUMP G${green.board}`);
      const need = Math.max(0, v.minSpell - v.words);
      const words = Array.from({ length: Math.min(8, need || 4) }, (_, i) => ['wake', 'bind', 'hush', 'WAIT', 'veil'][i % 5]);
      if (!need && v.legal.length && !green) words.push('JUMP', 'G' + v.legal[0]);
      game.ghostWrite(words.join(' '));
    };
    game.on('ghost:need', go);
    game.on('ghost:interrupt', (v) => { game.clearQueue(); go(v); });
  }
  kill() {}
}

export class ClaudeGhost {
  constructor(game) {
    this.game = game;
    this.proc = null;
    this.memory = [];   // short log of what it saw, so it can reason across turns
    game.on('ghost:need', (v) => { if (!this.proc) this.think(v); });
    game.on('ghost:interrupt', (v) => { this.kill(); this.game.clearQueue(); this.think(v); });
    game.on('end', () => this.kill());
  }

  kill() { if (this.proc) { try { this.proc.kill('SIGKILL'); } catch {} this.proc = null; } }

  think(v) {
    if (this.game.phase !== 'night') return;
    const greenAt = v.sees.find((s) => s.green);
    this.memory.push(`${new Date().toISOString().slice(14, 19)} on G${v.board}: ${greenAt ? 'saw GREEN on G' + greenAt.board : 'no green'}${v.note ? ' (' + v.note + ')' : ''}`);
    this.memory = this.memory.slice(-8);
    const prompt = `Recent memory:\n${this.memory.join('\n')}\n\nNow:\n${viewText(v)}`;
    const args = ['-p', '--model', MODEL, '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
      '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', SYSTEM];
    const p = spawn('claude', args, { cwd: CWD, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = p;
    let buf = '', line = '';
    p.stdout.on('data', (d) => {
      line += d;
      let i;
      while ((i = line.indexOf('\n')) >= 0) {
        const l = line.slice(0, i); line = line.slice(i + 1);
        let m; try { m = JSON.parse(l); } catch { continue; }
        const t = m?.event?.delta?.type === 'text_delta' ? m.event.delta.text : null;
        if (t === null || this.proc !== p) continue;
        buf += t;
        const parts = buf.split(/(\s+)/);
        buf = parts.pop();
        this.game.ghostWrite(parts.join(''));
      }
    });
    p.on('close', () => {
      if (this.proc !== p) return;
      if (buf) this.game.ghostWrite(buf);
      this.proc = null;
      if (this.game.phase === 'night' && this.game.queue.length < 4) setTimeout(() => this.game.phase === 'night' && !this.proc && this.think(this.game.ghostView(Date.now())), 50);
    });
    p.stdin.end(prompt);
  }
}
