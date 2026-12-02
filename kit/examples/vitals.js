// App #2 on the Resurrection Kit: "Vital signs". The strip shows whether each old board is alive and how it feels.
// One segment per board: dark = not answering, blue (cool) -> red (hot) by chip temperature, and it blinks faster
// the busier the board is. The whole app is the kit's Fleet API; it runs the same on simulated or real boards.
//   KIT_SIM=1 node kit/examples/vitals.js                 (no hardware: seven simulated boards)
//   KIT_BOARDS=boards/boards.json KIT_RELAY=http://10.77.0.11:8399 node kit/examples/vitals.js
import { Fleet } from '../host/fleet.js';

const STRIP = +(process.env.VITALS_STRIP || 1);   // the board whose strip draws everyone's vitals
const ONCE = process.argv.includes('--once');

export function color(tempC) {                     // 35 °C blue -> 85 °C red
  const k = Math.max(0, Math.min(1, ((tempC ?? 35) - 35) / 50));
  const h = (v) => Math.round(v).toString(16).padStart(2, '0');
  return `#${h(255 * k)}${h(40 * (1 - Math.abs(k - 0.5) * 2))}${h(255 * (1 - k))}`;
}
export function heartbeat(load) {                  // busier board -> faster beat (pattern of 8 steps)
  const beats = Math.max(1, Math.min(4, Math.round(1 + (load || 0) * 3)));
  return Array.from({ length: 8 }, (_, i) => (i % Math.round(8 / beats) === 0 ? 1 : 0));
}
export function segments(statuses) {
  return Object.keys(statuses).sort((a, b) => a - b).map((n) => {
    const s = statuses[n];
    return s ? { on: true, color: color(s.tempC), level: 0.8, pattern: heartbeat(s.load) } : { on: false };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fleet = await Fleet.fromEnv();
  const tick = async () => {
    const st = await fleet.statusAll();
    const segs = segments(st);
    const r = await fleet.lights(STRIP, { segments: segs, size: Math.floor(150 / segs.length), step: 0.2, breathe: 0.3, hold: 15 });
    console.log(new Date().toISOString().slice(11, 19), Object.entries(st).map(([n, s]) => `${n}:${s ? `${s.tempC ?? '?'}°C load ${(+s.load).toFixed(2)}` : 'silent'}`).join('  '), r ? '' : '(strip board silent)');
  };
  await tick();
  if (ONCE) fleet.close(); else setInterval(tick, 5000);
}
