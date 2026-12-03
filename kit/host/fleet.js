// The Resurrection Kit, host side: talk to a row of resurrected boards (real, through a relay, or simulated).
// Same calls in every mode, so an app written against the simulator runs unchanged on the real boards.
//
//   const fleet = await Fleet.fromEnv();      // KIT_SIM=1 | KIT_RELAY=http://host:8399 | KIT_BOARDS=boards.json
//   fleet.list()                              // [{n, name, ip, mode}]
//   await fleet.status(1)                     // boardd /status, or null when the board does not answer
//   await fleet.lights(1, { fill: '#ff8800', level: 0.5 })
//   await fleet.sense(2)                      // { mm, at } from the board's distance sensor
//
// boards.json: { "1": { "name": "board1", "ip": "192.168.1.70" }, ... }   (extra fields are ignored)
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export class Fleet {
  constructor({ boards = {}, relay = null, port = 8300, timeoutMs = 2500, mode } = {}) {
    this.boards = boards; this.relay = relay; this.port = port; this.timeoutMs = timeoutMs;
    this.mode = mode || (relay ? 'relay' : 'direct');
    this.sims = [];
  }

  // From the environment: KIT_SIM=1 starts 7 simulated boards on 127.0.0.1:8301..8307 (STRIP on board 1).
  static async fromEnv(env = process.env) {
    if (env.KIT_SIM === '1') return Fleet.sim({ count: +env.KIT_SIM_COUNT || 7, basePort: +env.KIT_SIM_PORT || 8300 });
    const file = env.KIT_BOARDS || 'boards/boards.json';
    const boards = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    return new Fleet({ boards, relay: env.KIT_RELAY || null });
  }

  // A simulated row: the real board program (boardd.js) runs here, drawing its strip in memory.
  // the real row for a hub: BOARD_RELAY set -> through that relay; otherwise straight to the IPs in boards/boards.json
  static real(env = process.env) {
    const nums = [1, 2, 3, 4, 5, 6, 7];
    if (env.BOARD_RELAY) return new Fleet({ boards: Object.fromEntries(nums.map((n) => [n, {}])), relay: env.BOARD_RELAY });
    let file = {}; try { file = JSON.parse(readFileSync(env.KIT_BOARDS || new URL('../../boards/boards.json', import.meta.url), 'utf8')); } catch {}
    return new Fleet({ boards: Object.fromEntries(nums.map((n) => [n, { ip: (file[n] && file[n].ip) || '0.0.0.0' }])) });
  }
  static async sim({ count = 7, basePort = 8300, stripOn = [1] } = {}) {
    const { create } = require('../board/boardd.js');
    const boards = {}, sims = [];
    for (let n = 1; n <= count; n++) {
      const port = basePort + n;
      sims.push(create({ name: `sim${n}`, port, host: '127.0.0.1', strip: stripOn.includes(n) ? 'sim' : false, sim: true, quiet: true }));
      boards[n] = { name: `sim${n}`, ip: '127.0.0.1', port };
    }
    await Promise.all(sims.map((s) => new Promise((r) => (s.server.listening ? r() : s.server.once('listening', r)))));
    const f = new Fleet({ boards, mode: 'sim' });
    f.sims = sims;
    return f;
  }

  list() {
    return Object.entries(this.boards).map(([n, b]) => ({ n: +n, name: b.name || `board${n}`, ip: b.ip, mode: this.mode }));
  }
  url(n, path) {
    const b = this.boards[n];
    if (!b) throw new Error(`no board ${n} in this fleet`);
    return this.relay ? `${this.relay}/b/${n}/${path}` : `http://${b.ip}:${b.port || this.port}/${path}`;
  }
  async _req(n, path, body) {
    try {
      const r = await fetch(this.url(n, path), body === undefined ? { signal: AbortSignal.timeout(this.timeoutMs) }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
  status(n) { return this._req(n, 'status'); }
  sense(n) { return this._req(n, 'sense'); }
  pixels(n) { return this._req(n, 'pixels'); }
  lights(n, body) { return this._req(n, 'lights', validLights(body)); }
  setSense(n, mm) { return this._req(n, 'sense', { mm }); }      // simulated boards only
  post(n, path, body) { return this._req(n, path, body); }   // raw POST, for apps with their own board endpoints
  async statusAll() { return Object.fromEntries(await Promise.all(this.list().map(async (b) => [b.n, await this.status(b.n)]))); }
  close() { for (const s of this.sims) s.close(); this.sims = []; }
}

// Check a lights request before it goes to a board (the board checks again; this gives the caller a clear error).
const COLOR = /^#[0-9a-fA-F]{6}$/;
export function validLights(b) {
  if (!b || typeof b !== 'object') throw new Error('lights: body must be an object');
  if (b.off) return { off: true };
  const hold = b.hold == null ? undefined : Math.max(1, Math.min(3600, +b.hold || 10));
  if (b.fill) { if (!COLOR.test(b.fill)) throw new Error('lights: fill must be #rrggbb'); return { fill: b.fill, level: clamp01(b.level, 1), hold }; }
  if (b.pixels) {
    if (!Array.isArray(b.pixels) || b.pixels.length > 2000) throw new Error('lights: pixels must be an array (max 2000)');
    if (!b.pixels.every((p) => (typeof p === 'string' && COLOR.test(p)) || (Array.isArray(p) && p.length === 3))) throw new Error('lights: each pixel is #rrggbb or [r,g,b]');
    return { pixels: b.pixels, hold };
  }
  if (b.segments) {
    if (!Array.isArray(b.segments) || b.segments.length > 100) throw new Error('lights: segments must be an array (max 100)');
    for (const s of b.segments) if (s.color && !COLOR.test(s.color)) throw new Error('lights: segment color must be #rrggbb');
    return { segments: b.segments, size: b.size, step: b.step, breathe: b.breathe, hold };
  }
  throw new Error('lights: give one of off, fill, pixels, segments');
}
const clamp01 = (v, d) => (v == null ? d : Math.max(0, Math.min(1, +v || 0)));
