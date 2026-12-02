// SK9822 / APA102 LED strip over SPI. Node 4+ (ES5), no dependencies besides libmraa on the board.
// frame(pixels, maxbr) is pure (testable anywhere); open() talks to the hardware.
// Wiring on an Intel Galileo Gen 1: strip DI -> IO11 (MOSI), CI -> IO13 (SCK), GND -> GND. mraa.Spi(0) sets the mux.
'use strict';

// pixels: [[r,g,b], ...] 0..255. maxbr: global brightness 0..31 (each LED's 5-bit current limit).
function frame(pixels, maxbr) {
  var n = pixels.length, br = Math.max(0, Math.min(31, maxbr | 0));
  var len = 4 + n * 4 + 4 + Math.ceil(n / 16) + 1;
  var buf = Buffer.alloc ? Buffer.alloc(len) : new Buffer(len);   // Node 4.4 has no Buffer.alloc
  buf.fill(0);                                             // start frame: 4 zero bytes
  for (var i = 0; i < n; i++) {
    var p = pixels[i] || [0, 0, 0], b = 4 + i * 4;
    buf[b] = 0xE0 | br; buf[b + 1] = clamp(p[2]); buf[b + 2] = clamp(p[1]); buf[b + 3] = clamp(p[0]);   // B, G, R
  }
  for (var e = 4 + n * 4; e < buf.length; e++) buf[e] = 0;  // end frame (zeros work for SK9822 and APA102)
  return buf;
}
function clamp(v) { v = Math.round(+v || 0); return v < 0 ? 0 : v > 255 ? 255 : v; }

// open the strip; returns {write(pixels)} or throws when there is no SPI (not a board, or mraa missing)
function open(n, maxbr, hz) {
  var mraa = require('mraa');
  var spi = new mraa.Spi(0);
  spi.frequency(hz || 1000000); spi.mode(0);
  return { leds: n, write: function (pixels) { spi.write(frame(pixels, maxbr)); } };
}

exports.frame = frame;
exports.open = open;
