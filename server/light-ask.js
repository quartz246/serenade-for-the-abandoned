// "make the lights blue", "board 3 red", "lights off", "rainbow", "lights back to normal": spoken or typed light requests.
// The hub repaints the strip every 2 s from the boards' moods, so a request holds the strip (kit-strip.lock) for HOLD_S seconds.
import { writeFileSync, readFileSync } from 'node:fs';
import { STRIP_LOCK } from '../kit/host/runner.js';

const ROOT = new URL('..', import.meta.url).pathname;
const COLORS = { red: '#ff2020', orange: '#ff8c1a', yellow: '#ffd21a', gold: '#ffc23a', green: '#2bd94a', blue: '#2060ff', cyan: '#20d8ff', teal: '#18c0a0',
  purple: '#9a3cff', violet: '#9a3cff', pink: '#ff5fb0', magenta: '#ff30d0', white: '#ffffff', warm: '#ffb060', amber: '#ffa020' };
const NUM = { one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 };
const HOLD_S = 120;
let timer = null, until = 0, body = null;

export function parseLight(text) {
  const t = String(text).toLowerCase();
  const colorWord = Object.keys(COLORS).some((k) => new RegExp('\\b' + k + '\\b').test(t)), boardRef = /\b(?:board|bored|bord)\s*(one|two|to|too|three|four|for|five|six|[1-6])\b/.test(t);
  if (!/\b(light|lights|lamp|lamps|strip|led|leds|glow|color|colour|rainbow|bright|brighter|dim|dimmer|dark)\b/.test(t) && !(colorWord && (boardRef || /\b(make|turn|change|set|paint|go)\b/.test(t)))) return null;
  if (/\b(normal|back|reset|stop|release|your own|moods?)\b/.test(t) && !/\b(back on)\b/.test(t)) return { kind: 'normal' };
  if (/\b(off|dark|out)\b/.test(t)) return { kind: 'off' };
  if (/\brainbow\b/.test(t)) return { kind: 'rainbow' };
  const level = /\b(brighter|bright|full)\b/.test(t) ? 1 : /\b(dim|dimmer|soft|low)\b/.test(t) ? 0.25 : 0.7;
  const c = Object.keys(COLORS).find((k) => new RegExp('\\b' + k + '\\b').test(t));
  const b = t.match(/\b(?:board|bored|bord|lamp)\s*(one|two|to|too|three|four|for|five|six|[1-6])\b/);
  if (!c && level === 0.7) return null;
  return { kind: 'color', color: COLORS[c || 'white'], name: c || 'white', level, board: b ? NUM[b[1]] : null };
}

function lamps() { try { return JSON.parse(readFileSync(ROOT + 'data/lamp-map.json', 'utf8')).lamps; } catch { return null; } }
function board1() { try { return JSON.parse(readFileSync(ROOT + 'boards/boards.json', 'utf8'))['1'].ip; } catch { return '192.168.2.25'; } }

export async function applyLight(req) {
  clearInterval(timer); timer = null;
  if (req.kind === 'normal') { try { writeFileSync(STRIP_LOCK, '0'); } catch {} return 'Back to our own colours.'; }
  const L = lamps();
  if (req.kind === 'off') body = { off: true };
  else if (req.kind === 'rainbow') body = { pixels: Array.from({ length: 150 }, (_, i) => { const h = i / 150 * 6, x = 1 - Math.abs(h % 2 - 1), s = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6]; return s.map((v) => Math.round(v * 255)); }), hold: 10 };
  else if (req.board && L && L['G' + req.board]) {
    body = { segments: Object.entries(L).map(([g, r]) => ({ on: true, color: +g.slice(1) === req.board ? req.color : '#202020', level: +g.slice(1) === req.board ? req.level : 0.15, ...r })), size: 10, step: 0.25, breathe: 0, hold: 10 };
  } else body = { fill: req.color, level: req.level, hold: 10 };
  until = Date.now() + HOLD_S * 1000;
  const push = async () => {
    if (Date.now() > until) { clearInterval(timer); timer = null; try { writeFileSync(STRIP_LOCK, '0'); } catch {} return; }
    try { writeFileSync(STRIP_LOCK, String(Date.now())); } catch {}
    try { await fetch(`http://${board1()}:8300/lights`, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(1500) }); } catch {}
  };
  await push(); timer = setInterval(push, 3000);
  return req.kind === 'off' ? 'Lights off. Say "lights back to normal" when you want us again.'
    : req.kind === 'rainbow' ? 'A rainbow, for you.'
    : req.board ? `Board ${req.board}'s lamp is ${req.name} now.` : `All of us, ${req.name}${req.level === 1 ? ' and bright' : req.level < 0.5 ? ' and soft' : ''}.`;
}
