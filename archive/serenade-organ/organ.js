// The Wind-Up Heart: the program on each Galileo (Node 4.4 on iot-devkit 3.5, no npm, ES5-ish).
// One HTTP port, no dependencies:
//   GET  /status          -> {name, organ, uptime, strip, sensor, frames}
//   POST /organs          -> body {organs:[{organ, alive, level, color}...7], spring, mode}; the LIGHTS board renders them
//   GET  /sensor          -> {mm, at} last distance reading (when a VL53L0X is wired; null otherwise)
// Only the board that has the SK9822 strip (STRIP=1) draws: 7 segments of 21 LEDs, one per organ, in board order.
'use strict';
var http = require('http');
var os = require('os');
var fs = require('fs');

var NAME = os.hostname();
var PORT = +(process.env.PORT || 8300);
var STRIP = process.env.STRIP === '1';
var N = 150, SEG = 21, MAXBR = +(process.env.MAXBR || 4);   // global brightness 0..31; 4 keeps the strip under ~0.5 A (inferred)
var FPS = 30;

var spi = null;
if (STRIP) {
  try { var mraa = require('mraa'); spi = new mraa.Spi(0); spi.frequency(1000000); spi.mode(0); }
  catch (e) { console.log('no spi:', e.message); spi = null; }
}

// ---- state pushed by the hub ----
var state = { organs: [], spring: 1, mode: 'idle', at: 0 };
var frames = 0, started = Date.now(), stepZero = Date.now();

function hex(c) { c = String(c || '#ffffff').replace('#', ''); return [parseInt(c.substr(0, 2), 16) || 0, parseInt(c.substr(2, 2), 16) || 0, parseInt(c.substr(4, 2), 16) || 0]; }

// one organ's segment at time t: alive = steady glow breathing with the spring; dying = flicker then dark; dead = dark
function segment(o, t, i) {
  var out = [];
  var rgb = hex(o.color), lvl = Math.max(0, Math.min(1, o.level == null ? 1 : o.level));
  for (var k = 0; k < SEG; k++) {
    var v = 0;
    if (o.alive) {
      var breathe = 0.75 + 0.25 * Math.sin(t / 1000 * (0.6 + 1.4 * state.spring) * Math.PI * 2 + i);
      v = lvl * breathe;
      if (o.part && o.part.length === 24) {                       // its own sung part: brighter on its notes
        var stepNow = Math.floor((t - stepZero) / 1000 / (state.step || 0.25)) % 24;
        v *= o.part[stepNow] ? 1 : 0.35;
      }
      if (o.dying) v *= (Math.random() < 0.35 ? 0.05 : 1);          // the flicker before an organ goes
      if (o.reviving) v *= Math.min(1, (t - o.since) / 1500);       // fades back in
    }
    out.push([Math.round(rgb[0] * v), Math.round(rgb[1] * v), Math.round(rgb[2] * v)]);
  }
  return out;
}

var buf = new Buffer(4 + N * 4 + 4 + Math.ceil(N / 16) + 1);
function draw() {
  if (!spi) return;
  var t = Date.now(), px = [];
  for (var i = 0; i < 7; i++) px = px.concat(state.organs[i] ? segment(state.organs[i], t, i) : segment({ alive: false }, t, i));
  while (px.length < N) px.push([0, 0, 0]);
  buf.fill(0);
  for (var j = 0; j < N; j++) { var b = 4 + j * 4; buf[b] = 0xE0 | MAXBR; buf[b + 1] = px[j][2]; buf[b + 2] = px[j][1]; buf[b + 3] = px[j][0]; }
  spi.write(buf); frames++;
}
if (spi) setInterval(draw, 1000 / FPS);

// ---- optional distance sensor (filled by sensor.js when wired) ----
var sensor = null;
try { if (process.env.SENSOR === '1') sensor = require('./vl53l0x.js').start(function (mm) { sensor = { mm: mm, at: Date.now() }; }); } catch (e) { console.log('no sensor:', e.message); }

function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(obj)); }
http.createServer(function (req, res) {
  if (req.method === 'GET' && req.url === '/status')
    return send(res, 200, { name: NAME, strip: !!spi, awake: state.organs.filter(function (o) { return o.alive; }).map(function (o) { return o.organ; }), spring: state.spring, sensor: sensor && sensor.mm != null ? sensor : null, frames: frames, uptime: Math.round((Date.now() - started) / 1000), load: os.loadavg()[0] });
  if (req.method === 'GET' && req.url === '/sensor') return send(res, 200, sensor || { mm: null });
  if (req.method === 'POST' && req.url === '/organs') {
    var body = '';
    req.on('data', function (d) { body += d; if (body.length > 20000) req.destroy(); });
    req.on('end', function () {
      try {
        var m = JSON.parse(body), now = Date.now();
        (m.organs || []).forEach(function (o, i) { var prev = state.organs[i]; if (prev && !prev.alive && o.alive) { o.reviving = true; o.since = now; } else if (prev && prev.reviving && now - prev.since < 1500) { o.reviving = true; o.since = prev.since; } });
        state = { organs: m.organs || [], spring: +m.spring || 0, step: +m.step || 0.25, mode: m.mode || 'live', at: now };
        send(res, 200, { ok: true });
      } catch (e) { send(res, 400, { error: 'bad json' }); }
    });
    return;
  }
  send(res, 404, { error: 'not found' });
}).listen(PORT, function () { console.log(NAME, 'organ program on', PORT, spi ? '(strip)' : '(no strip)'); });

// a dead hub must not leave the strip lit: 10 s without news -> everything fades out
setInterval(function () { if (state.at && Date.now() - state.at > 10000) state.organs.forEach(function (o) { o.alive = false; }); }, 1000);
