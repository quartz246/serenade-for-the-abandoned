// Serenade for the Abandoned: printable cases for seven Intel Galileo Gen 1 boards (JSCAD v2, plain JS).
//   node case.js OUT_DIR        -> writes one binary STL per part + parts.json
// Units: mm. Board facts:
//   PCB 106.7 x 71.1 x 1.6 (Intel spec, 4.2 x 2.8 in; inferred, not measured on our boards)
//   Hole centres + port positions measured from our board photo (docs/diagrams/galileo-gen1.jpg), about +-1 mm.
//   Print fit-check.stl (1 mm plate) and lay a board on it before printing a full case.
// Board coordinates: x from the power-jack edge (left), y from the analog/power-header edge (front),
// so the Ethernet/USB edge is the back wall.
'use strict';
const fs = require('fs');
const path = require('path');
const jscad = require('@jscad/modeling');
const stl = require('@jscad/stl-serializer');
const { cuboid, cylinder, circle, rectangle, polygon } = jscad.primitives;
const { union, subtract } = jscad.booleans;
const { translate, rotateX, rotateZ } = jscad.transforms;
const { extrudeLinear } = jscad.extrusions;
const { hull, hullChain } = jscad.hulls;
const { vectorText } = jscad.text;
const { expand } = jscad.expansions;
const { path2 } = jscad.geometries;

// ---------- dimensions ----------
const PCB = { x: 106.7, y: 71.1, t: 1.6 };
const HOLES = [[4.8, 3.5], [102.5, 3.5], [4.8, 67.6], [102.5, 67.6]]; // photo-measured, +-1 mm
const C = 1.0;      // gap board -> wall
const W = 2.4;      // wall
const F = 2.0;      // floor
const S = 6.0;      // standoff height (mini-PCIe socket + solder tails underneath)
const HEAD = 15.0;  // room above the PCB (RJ45 is ~13.5)
const L = PCB.x + 2 * C + 2 * W;          // 113.5
const D = PCB.y + 2 * C + 2 * W;          // 77.9
const H = F + S + PCB.t + HEAD;           // 24.6
const ZT = F + S + PCB.t;                 // PCB top surface
const bx = x => W + C + x, by = y => W + C + y;

// ports (board coords, from the photo)
const BACK = [            // on the back wall (y = PCB.y edge), [x0, x1, zBelowTop, zAboveTop]
  ['ethernet', 11.5, 32.0, 0.5, 14.5],
  ['uart jack', 34.8, 44.0, 0.5, 8.0],
  ['usb client', 46.5, 58.0, 0.5, 8.5],
  ['usb host', 60.8, 72.3, 0.5, 8.5],
];
const LEFT = [            // on the left wall (x = 0 edge), [y0, y1, zBelowTop, zAboveTop]
  ['5V power jack', 26.7, 37.5, 0.5, 12.0],
  ['SD card', 12.5, 23.5, 0.5, 3.5],
];
const HEADER_SLOTS = [    // lid slots the jumpers pass through, board coords [x0, x1, y0, y1]
  ['digital header (SCL..D0)', 56.0, 105.0, 57.5, 63.2],
  ['power + analog header', 66.0, 105.0, 7.3, 12.3],
];

// ---------- helpers ----------
const box = (x0, y0, z0, x1, y1, z1) => cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] });
const cyl = (x, y, z0, z1, r, seg = 40) => cylinder({ radius: r, height: z1 - z0, center: [x, y, (z0 + z1) / 2], segments: seg });
const ext = (g2, z0, z1) => translate([0, 0, z0], extrudeLinear({ height: z1 - z0 }, g2));

function text2d(str, h, x, y) {
  const segs = vectorText({ height: h, input: str });
  const parts = segs.map(pts => expand({ delta: h * 0.07, corners: 'round', segments: 8 }, path2.fromPoints({}, pts)));
  return translate([x, y, 0], union(parts));
}

// ---------- tray (same for every board) ----------
function tray(label) {
  let g = box(0, 0, 0, L, D, H);
  g = subtract(g, box(W, W, F, L - W, D - W, H + 1));
  // standoffs
  const posts = HOLES.map(([x, y]) => subtract(cyl(bx(x), by(y), F - 0.01, F + S, 3.0), cyl(bx(x), by(y), F, F + S + 1, 1.25)));
  g = union(g, ...posts);
  // ports: U-slots open to the top so the board drops in with its overhanging jacks
  const cuts = [];
  for (const [, x0, x1, zb] of BACK) cuts.push(box(bx(x0), D - W - 1, ZT - zb, bx(x1), D + 1, H + 1));
  for (const [, y0, y1, zb] of LEFT) cuts.push(box(-1, by(y0), ZT - zb, W + 1, by(y1), H + 1));
  // vent slots in the floor
  for (let i = 0; i < 7; i++) cuts.push(box(30 + i * 8, 22, -1, 33 + i * 8, D - 22, F + 1));
  // engraved label on the front wall
  cuts.push(translate([0, 0.6, 0], rotateX(Math.PI / 2, ext(text2d(label, 6, 8, 8), 0, 1.5))));
  return subtract(g, ...cuts);
}

// ---------- lid ----------
const LIP_IN = W + 0.25, LIP_T = 1.2, LIP_H = 3.0, LT = 2.0;
function lidBase() {
  const plate = box(0, 0, 0, L, D, LT);
  const lip = subtract(box(LIP_IN, LIP_IN, -LIP_H, L - LIP_IN, D - LIP_IN, 0.01), box(LIP_IN + LIP_T, LIP_IN + LIP_T, -LIP_H - 1, L - LIP_IN - LIP_T, D - LIP_IN - LIP_T, 1));
  // the lid also covers the top of the port U-slots: notch the lip there so it clears the jacks
  const notches = [];
  for (const [, x0, x1] of BACK) notches.push(box(bx(x0), D - LIP_IN - LIP_T - 1, -LIP_H - 1, bx(x1), D, 0));
  for (const [, y0, y1] of LEFT) notches.push(box(0, by(y0), -LIP_H - 1, LIP_IN + LIP_T + 1, by(y1), 0));
  return subtract(union(plate, lip), ...notches);
}
const CX = L / 2, CY = by(35); // lid feature centre (between the header slots)

const ORGAN_CUT = {
  lights() { // diamond lattice: light leaks through
    const out = [];
    for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
      if ((i + j) % 2) continue;
      out.push(rotateZ(Math.PI / 4, rectangle({ size: [5, 5] })));
      out[out.length - 1] = translate([CX + i * 7, CY + j * 7, 0], out[out.length - 1]);
    }
    return out;
  },
  heart() {
    const tip = circle({ radius: 0.5, center: [0, -13] });
    return [translate([CX, CY + 2, 0], union(hull(circle({ radius: 7.5, center: [-6.5, 3], segments: 48 }), tip), hull(circle({ radius: 7.5, center: [6.5, 3], segments: 48 }), tip)))];
  },
  pulse() { // three rings, bridged so no island falls out
    let rings = [];
    for (const r of [6, 11, 16]) rings.push(subtract(circle({ radius: r + 0.8, segments: 64 }), circle({ radius: r - 0.8, segments: 64 })));
    let g = union(rings);
    g = subtract(g, rectangle({ size: [2.4, 40] }), rectangle({ size: [40, 2.4] }));
    return [translate([CX, CY, 0], g)];
  },
  voice() { // speaker grille, hex pattern inside a 40 mm circle
    const out = [];
    for (let j = -5; j <= 5; j++) for (let i = -6; i <= 6; i++) {
      const x = i * 4.2 + (j % 2 ? 2.1 : 0), y = j * 3.64;
      if (Math.hypot(x, y) < 18) out.push(circle({ radius: 1.5, center: [CX + x, CY + y], segments: 16 }));
    }
    return out;
  },
  eyes() { // 12 mm lens window
    return [circle({ radius: 6.2, center: [CX, CY], segments: 64 })];
  },
  ears() { // two banks of slots, left and right
    const out = [];
    for (const side of [-1, 1]) for (let i = 0; i < 5; i++) out.push(rectangle({ size: [1.8, 18 - Math.abs(i - 2) * 3], center: [CX + side * (14 + i * 4), CY] }));
    return out;
  },
  memory() { // one spiral groove cut through: an unbroken line, no islands
    const pts = [];
    for (let a = 0; a <= Math.PI * 6; a += 0.12) { const r = 3 + a * 0.75; pts.push(circle({ radius: 0.85, center: [CX + r * Math.cos(a), CY + r * Math.sin(a)], segments: 12 })); }
    return [hullChain(pts)];
  },
};

function lid(organ, label) {
  let g = lidBase();
  const cuts = HEADER_SLOTS.map(([, x0, x1, y0, y1]) => box(bx(x0), by(y0), -1, bx(x1), by(y1), LT + 1));
  for (const c2 of ORGAN_CUT[organ]()) cuts.push(ext(c2, -1, LT + 1));
  cuts.push(ext(text2d(label, 5, 8, D - 9.5), LT - 0.6, LT + 1)); // engraved name, back edge
  return subtract(g, ...cuts);
}

// ---------- sensor pod (heart + pulse): holds one VL53L0X breakout on its side, eye facing sideways ----------
// Breakout ~25 x 10.7 mm (common GY-530 size; inferred, measure yours). Module slides in from the back.
function sensorPod() {
  const PL = 32, PW = 16, PD = 10;
  let body = box(0, 0, 0, PL, PW, PD);
  body = subtract(body,
    box(2.8, 2.4, -1, PL - 2.8, PW - 2.4, 6.0),          // pocket for the module (+0.4 clearance)
    box(PL / 2 - 5, PW / 2 - 2.5, 5, PL / 2 + 5, PW / 2 + 2.5, PD + 1), // window over the chip
    box(PL - 4, 3.5, -1, PL + 1, PW - 3.5, 4.5));         // wire exit at the pin end
  // foot: the pod stands on its long edge so the window looks sideways, under the music box
  const foot = box(-4, -2.4, -8, PL + 4, 0.01, PD + 8);
  return union(body, foot);
}
function sensorPodBack() { return subtract(box(0, 0, 0, 32, 16, 1.6), box(28, 3.5, -1, 33, 12.5, 2)); }

// ---------- fit check: 1 mm plate with the board outline + the four holes ----------
function fitCheck() {
  let g = box(-3, -3, 0, PCB.x + 3, PCB.y + 3, 1);
  g = subtract(g, box(0.4, 0.4, 0.6, PCB.x - 0.4, PCB.y - 0.4, 2)); // outline groove ring
  g = union(g, subtract(box(0.4, 0.4, 0, PCB.x - 0.4, PCB.y - 0.4, 1), box(6, 6, -1, PCB.x - 6, PCB.y - 6, 2)));
  return subtract(g, ...HOLES.map(([x, y]) => cyl(x, y, -1, 2, 1.6)));
}

// ---------- the seven boards ----------
const BOARDS = [
  { g: 'G1', organ: 'lights', color: '#ffd27a', pod: false },
  { g: 'G2', organ: 'heart', color: '#ff4d6d', pod: true },
  { g: 'G3', organ: 'pulse', color: '#ff9f1c', pod: true },
  { g: 'G4', organ: 'voice', color: '#3dff8a', pod: false },
  { g: 'G5', organ: 'eyes', color: '#2ec4ff', pod: false },
  { g: 'G6', organ: 'ears', color: '#f8bbd0', pod: false },
  { g: 'G7', organ: 'memory', color: '#c45bff', pod: false },
];

function write(dir, name, geom) {
  const buf = Buffer.concat(stl.serialize({ binary: true }, geom).map(a => Buffer.from(a)));
  fs.writeFileSync(path.join(dir, name + '.stl'), buf);
  return { file: name + '.stl', bytes: buf.length };
}

if (require.main === module) {
  const out = process.argv[2] || 'stl';
  fs.mkdirSync(out, { recursive: true });
  const parts = [];
  const t0 = Date.now();
  parts.push({ part: 'tray', ...write(out, 'tray', tray('SERENADE')) });
  for (const b of BOARDS) parts.push({ part: 'lid', g: b.g, organ: b.organ, color: b.color, ...write(out, `lid-${b.g}-${b.organ}`, lid(b.organ, `${b.g} ${b.organ.toUpperCase()}`)) });
  parts.push({ part: 'sensor-pod', ...write(out, 'sensor-pod', sensorPod()) });
  parts.push({ part: 'sensor-pod-back', ...write(out, 'sensor-pod-back', sensorPodBack()) });
  parts.push({ part: 'fit-check', ...write(out, 'fit-check', fitCheck()) });
  fs.writeFileSync(path.join(out, 'parts.json'), JSON.stringify({ outer: { L, D, H, lid: LT }, boards: BOARDS, parts }, null, 1));
  console.log(`case ${L.toFixed(1)} x ${D.toFixed(1)} x ${(H + LT).toFixed(1)} mm, ${parts.length} parts, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
module.exports = { BOARDS, L, D, H, LT };
