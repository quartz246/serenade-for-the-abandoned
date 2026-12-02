// Runs ON the board (Node 4): kit VL53L0X driver + the extra numbers each reading carries.
// Prints: <mm|0> <signalMcps> <ambientMcps> <spads> <status>   (mm 0 = nothing in range)
// Register block 0x14 (as in ST's API / Pololu): [0] range status, [2..3] effective SPAD count (8.8),
// [6..7] signal rate (9.7 MCPS), [8..9] ambient rate (9.7 MCPS), [10..11] range mm.
// Exits when stdin closes, so a dropped SSH never leaves the sensor busy.
'use strict';
var Sensor = require('./vl53l0x.js').Sensor;
process.stdin.resume(); process.stdin.on('end', function () { process.exit(0); });
var s = new Sensor(0).init().startContinuous();
setInterval(function () {
  try {
    if ((s.r(0x13) & 0x07) === 0) return;
    var b = s.rN(0x14, 12);
    s.w(0x0B, 0x01);
    var mm = (b[10] << 8) | b[11];
    var sig = ((b[6] << 8) | b[7]) / 128, amb = ((b[8] << 8) | b[9]) / 128, spads = ((b[2] << 8) | b[3]) / 256, st = (b[0] & 0x78) >> 3;
    if (mm >= 8190 || mm === 0) mm = 0;
    console.log(mm + ' ' + sig.toFixed(2) + ' ' + amb.toFixed(2) + ' ' + spads.toFixed(1) + ' ' + st);
  } catch (e) { /* bus glitch: next tick */ }
}, 30);
