// Seat fillers and the ghost for the prediction loop.
//  - SeatAgent: a SCRIPTED stand-in for a Kiro agent in an empty seat. It sees only its own camera's boards
//    and calls the board name it saw written most since the ghost last moved. Not the product agent.
//  - LlmGhost: Claude CLI (Sonnet 5.5) standing in for the Kiro ghost, writing through the same token meter.
import { spawn } from 'node:child_process';
import { mkdirSync, appendFileSync } from 'node:fs';
const PROMPT_LOG = new URL('../data/ghost_prompts.jsonl', import.meta.url);

export class SeatAgents {
  constructor(room, rng = Math.random) {
    this.room = room; this.rng = rng; this.seen = {};
    room.on('flicker', (f) => this.onFlicker(f));
    room.on('event', (e) => { if (e.kind === 'moved' || e.kind === 'round') this.seen = {}; });
  }
  onFlicker(f) {
    for (const s of this.room.seats) {
      if (s.kind !== 'agent' || !this.room.sees(s.seat).includes(f.board)) continue;
      const mem = (this.seen[s.seat] ||= { flashes: 0, names: {}, on: f.board });
      mem.flashes++; mem.on = f.board;
      const name = Object.entries(COLOR_TO_BOARD).find(([c]) => c === f.color);
      if (name) mem.names[name[1]] = (mem.names[name[1]] || 0) + 1;
      if (mem.flashes >= 8 && !this.room.calls.has(s.seat)) {
        const allowed = this.room.allowedFrom(mem.on);
        const ranked = Object.entries(mem.names).filter(([b]) => allowed.includes(+b)).sort((a, b) => b[1] - a[1]);
        const pick = ranked.length ? +ranked[0][0] : allowed[Math.floor(this.rng() * allowed.length)];
        if (pick) this.room.call(s.seat, pick, f.at);
      }
    }
  }
}

import { COLORS } from './graph.js';
const COLOR_TO_BOARD = Object.fromEntries(Object.entries(COLORS).map(([b, c]) => [c, +b]));

const MODEL = process.env.GHOST_MODEL || 'claude-sonnet-5-5';
const CWD = process.env.GHOST_CWD || '/tmp/scratch/ghost-cwd';
mkdirSync(CWD, { recursive: true });

export const GHOST_SYSTEM = `You are the ghost in a game called DAEMON. You live in seven old computer boards, G1 to G7, in a dark warehouse aisle shaped like a funnel:
  back   G6 G7
  middle G4 G5
  front  G2 G3
  HOST   G1
You start at the back. You win the round by reaching G1. A crowd of players watches through the boards' cameras. Every few seconds they try to CALL which board you will enter next; every correct call is a point for them. You cannot see their calls. Your real goal: reach G1 while making their calls wrong.

What is true:
- You move by writing. Every word you write flashes the light on the board you are on, and every player hears it.
- A board name (G1..G7) flashes in THAT board's colour. Players read those colours to guess where you are going. You can bluff by writing other boards' names, but every word is more light, and you need at least 20 words on a board before you can jump.
- To move, end with JUMP G<n> using one of the allowed jumps you are given.
- At most one word every 0.4 s. If you write nothing for 10 s you are dragged back one board. WAIT is one silent dark second (still counts as silence).

Output ONLY words separated by spaces. No punctuation, no numbers, no explanation.`;

export function buildPrompt(memory, v) { return `Recent memory:\n${memory.join('\n')}\n\nNow:\n${viewText(v)}`; }

function viewText(v) {
  return [
    v.note,
    `You are on G${v.board}. Path: ${v.history.map((b) => 'G' + b).join(' > ')}. HOST is G${v.host}.`,
    `Allowed jumps from here: ${v.allowed.map((b) => 'G' + b).join(' or ')}.`,
    `Words on this board: ${v.words} (need ${v.minSpell} to jump). Cameras watching your board: ${v.watchedBy.length ? v.watchedBy.map((b) => 'G' + b).join(', ') : 'none'}.`,
    'Write your next 6 to 14 words now.',
  ].filter(Boolean).join('\n');
}

export class LlmGhost {
  constructor(room) {
    this.room = room; this.proc = null; this.memory = [];
    room.on('ghost:need', (v) => { if (!this.proc) this.think(v); });
    room.on('ghost:interrupt', (v) => { this.kill(); room.clearQueue(); this.think(v); });
    room.on('roundEnd', () => this.kill());
  }
  kill() { if (this.proc) { try { this.proc.kill('SIGKILL'); } catch {} this.proc = null; } }
  think(v) {
    if (this.room.phase !== 'night') return;
    this.memory.push(`on G${v.board}${v.note ? ' (' + v.note + ')' : ''}`);
    this.memory = this.memory.slice(-8);
    const args = ['-p', '--model', MODEL, '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
      '--tools', '', '--no-session-persistence', '--setting-sources', 'local', '--system-prompt', GHOST_SYSTEM];
    const p = spawn('claude', args, { cwd: CWD, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = p;
    let buf = '', line = '';
    p.stdout.on('data', (d) => {
      line += d; let i;
      while ((i = line.indexOf('\n')) >= 0) {
        const l = line.slice(0, i); line = line.slice(i + 1);
        let m; try { m = JSON.parse(l); } catch { continue; }
        const t = m?.event?.delta?.type === 'text_delta' ? m.event.delta.text : null;
        if (t === null || this.proc !== p) continue;
        buf += t; const parts = buf.split(/(\s+)/); buf = parts.pop();
        this.room.ghostWrite(parts.join(''));
      }
    });
    p.on('close', () => {
      if (this.proc !== p) return;
      if (buf) this.room.ghostWrite(buf);
      this.proc = null;
      if (this.room.phase === 'night' && this.room.queue.length < 4) setTimeout(() => this.room.phase === 'night' && !this.proc && this.think(this.room.ghostView(Date.now())), 50);
    });
    const prompt = buildPrompt(this.memory, v);
    try { appendFileSync(PROMPT_LOG, JSON.stringify({ at: Date.now(), round: this.room.round, prompt }) + '\n'); } catch {}
    p.stdin.end(prompt);
  }
}

// Scripted ghost for tests/offline: filler with bluffed names, then a jump. Not the product ghost.
export class TestGhost {
  constructor(room, rng = Math.random) {
    const go = (v) => {
      const decoys = [2, 3, 4, 5, 6, 7].filter((b) => b !== v.board);
      const need = Math.max(0, v.minSpell - v.words);
      const w = Array.from({ length: Math.min(10, need || 2) }, (_, i) => (rng() < 0.25 ? 'G' + decoys[Math.floor(rng() * decoys.length)] : 'hush'));
      if (!need) w.push('JUMP', 'G' + v.allowed[Math.floor(rng() * v.allowed.length)]);
      room.ghostWrite(w.join(' '));
    };
    room.on('ghost:need', go);
    room.on('ghost:interrupt', (v) => { room.clearQueue(); go(v); });
  }
  kill() {}
}
