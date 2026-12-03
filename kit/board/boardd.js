// boardd — the Resurrection Kit's program on each old board. Node 4.4+ (ES5), no npm, no dependencies.
// Gives a dead board three organs over one HTTP port:
//   GET  /status   {name, kit, uptime, load, tempC, strip:{leds,frames}|null, sensor, lights}
//   GET  /sense    {mm, at}  last VL53L0X distance (or {mm:null} when no sensor answers)
//   POST /lights   one of:
//                  {segments:[{on, color:'#rrggbb', level:0..1, pattern:[0/1...], flicker, start?, count?}], size:21, step:0.25, breathe:0..1, hold:10}
//                  (start/count = that segment's own LEDs, 1-based; without them segments are size LEDs each, in order)
//                  {pixels:['#rrggbb' | [r,g,b], ...], hold}      {fill:'#rrggbb', level, hold}      {off:true}
//   GET  /pixels   the colors being drawn right now (what a camera would see), for simulators and tests
//   POST /sense    {mm}  simulated boards only: play the sensor (tests, the web page)
// Safety: lights fade out `hold` seconds (default 10, max 3600) after the last POST, so a dead host never leaves a strip lit.
// env: PORT 8300, STRIP=1 (real SK9822 on SPI) | STRIP=sim (draw in memory), LEDS 150, MAXBR 4 (of 31), SENSOR=1, NAME
'use strict';
var http = require('http');
var os = require('os');
var fs = require('fs');
var sk9822 = require('./sk9822.js');

function hex(c) {
  if (Array.isArray(c)) return [c[0] | 0, c[1] | 0, c[2] | 0];
  c = String(c || '#ffffff').replace('#', '');
  return [parseInt(c.substr(0, 2), 16) || 0, parseInt(c.substr(2, 2), 16) || 0, parseInt(c.substr(4, 2), 16) || 0];
}
function clamp01(v, d) { v = v == null ? d : +v; return v > 1 ? 1 : v >= 0 ? v : 0; }

// Pure renderer: light state + time -> pixel colors. `rand` lets tests make flicker deterministic.
function render(L, t, n, rand) {
  rand = rand || Math.random;
  var px = [], i, k;
  if (!L || L.off || L.at == null) { for (i = 0; i < n; i++) px.push([0, 0, 0]); return px; }
  var fade = t - L.at > L.hold * 1000 ? Math.max(0, 1 - (t - L.at - L.hold * 1000) / 2000) : 1;   // watchdog fade
  if (L.pixels) {
    for (i = 0; i < n; i++) { var p = L.pixels[i] ? hex(L.pixels[i]) : [0, 0, 0]; px.push([p[0] * fade, p[1] * fade, p[2] * fade]); }
  } else if (L.fill) {
    var f = hex(L.fill), fl = clamp01(L.level, 1) * fade;
    for (i = 0; i < n; i++) px.push([f[0] * fl, f[1] * fl, f[2] * fl]);
  } else {
    var segs = L.segments || [], size = Math.max(1, L.size | 0 || 21), step = +L.step > 0.02 ? +L.step : 0.25, speed = clamp01(L.breathe, 0.5);
    var placed = segs.some(function (s) { return s && s.start > 0; });                 // segments with their own LED range (a lamp map)
    if (placed) for (i = 0; i < n; i++) px.push([0, 0, 0]);
    for (i = 0; i < segs.length && (placed || px.length < n); i++) {
      var s = segs[i] || {}, rgb = hex(s.color), v = 0;
      if (s.on) {
        v = clamp01(s.level, 1) * (0.75 + 0.25 * Math.sin(t / 1000 * (0.6 + 1.4 * speed) * Math.PI * 2 + i));   // breathing
        if (s.pattern && s.pattern.length) v *= s.pattern[Math.floor((t - L.zero) / 1000 / step) % s.pattern.length] ? 1 : 0.35;   // its rhythm
        if (s.flicker) v *= rand() < 0.35 ? 0.05 : 1;                                                       // the flicker before it goes
        if (s.since != null) v *= Math.min(1, (t - s.since) / 1500);                                         // fades in when it turns on
      }
      v *= fade;
      if (placed) { for (k = Math.max(0, (s.start | 0) - 1); k < Math.min(n, (s.start | 0) - 1 + (s.count | 0)); k++) px[k] = [rgb[0] * v, rgb[1] * v, rgb[2] * v]; continue; }
      for (k = 0; k < size && px.length < n; k++) px.push([rgb[0] * v, rgb[1] * v, rgb[2] * v]);
    }
  }
  while (px.length < n) px.push([0, 0, 0]);
  return px.map(function (p) { return [Math.round(p[0]), Math.round(p[1]), Math.round(p[2])]; });
}

// Merge a POST into the light state. A segment that was off and is now on remembers when, so it can fade in.
function apply(prev, body, now) {
  var L = { at: now, zero: prev && prev.zero || now, hold: Math.max(1, Math.min(3600, +body.hold || 10)) };
  if (body.off) { L.off = true; return L; }
  if (Array.isArray(body.pixels)) { L.pixels = body.pixels.slice(0, 2000); return L; }
  if (body.fill) { L.fill = body.fill; L.level = body.level; return L; }
  L.size = body.size; L.step = body.step; L.breathe = body.breathe;
  L.segments = (Array.isArray(body.segments) ? body.segments.slice(0, 100) : []).map(function (s, i) {
    s = s || {};
    var was = prev && prev.segments && prev.segments[i], out = { on: !!s.on, color: s.color, level: s.level, flicker: !!s.flicker,
      pattern: Array.isArray(s.pattern) ? s.pattern.slice(0, 64) : null };
    if (+s.start > 0 && +s.count > 0) { out.start = Math.floor(+s.start); out.count = Math.min(2000, Math.floor(+s.count)); }
    if (out.on && was && !was.on) out.since = now;
    else if (out.on && was && was.since != null && now - was.since < 1500) out.since = was.since;
    return out;
  });
  return L;
}

function tempC() {
  try { return Math.round(+fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8') / 100) / 10; } catch (e) { return null; }
}

// Start one board program. Returns {server, state()} so a simulator can run seven in one process.
function create(opt) {
  opt = opt || {};
  var NAME = opt.name || os.hostname(), PORT = +(opt.port || 8300), N = +(opt.leds || 150), MAXBR = +(opt.maxbr || 4), FPS = +(opt.fps || 30);
  var strip = null, sensor = null, sensorErr = null, lights = null, frames = 0, last = [];
  if (opt.strip === 'sim') strip = { leds: N, sim: true, write: function () {} };
  else if (opt.strip) { try { strip = sk9822.open(N, MAXBR); } catch (e) { console.log('no strip:', e.message); } }
  if (opt.sensor) {
    try { require('./vl53l0x.js').start(function (mm) { sensor = { mm: mm, at: Date.now() }; }); }
    catch (e) { sensorErr = e.message; console.log('no sensor:', e.message); }
  }
  var timer = strip ? setInterval(function () { last = render(lights, Date.now(), N); strip.write(last); frames++; }, 1000 / FPS) : null;

  function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(obj)); }
  var server = http.createServer(function (req, res) {
    var url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/status')
      return send(res, 200, { name: NAME, kit: 'resurrect/1', sim: !!(strip && strip.sim) || !!opt.sim, uptime: Math.round(process.uptime()), load: os.loadavg()[0], tempC: opt.sim ? 40 + (PORT % 7) : tempC(),
        strip: strip ? { leds: N, frames: frames, maxbr: MAXBR } : null, sensor: sensor ? sensor : sensorErr ? { error: sensorErr } : null,
        lights: !lights || lights.off ? 'off' : lights.pixels ? 'pixels' : lights.fill ? 'fill' : 'segments:' + lights.segments.filter(function (s) { return s.on; }).length + '/' + lights.segments.length });
    if (req.method === 'GET' && (url === '/sense' || url === '/sensor')) return send(res, 200, sensor || { mm: null });
    if (req.method === 'POST' && url === '/sense' && opt.sim) {        // simulator only: a test or a page plays the sensor
      var sb = '';
      req.on('data', function (d) { sb += d; if (sb.length > 1000) req.destroy(); });
      req.on('end', function () { try { var v = JSON.parse(sb || '{}').mm; sensor = { mm: v == null ? null : +v, at: Date.now() }; send(res, 200, sensor); } catch (e) { send(res, 400, { error: 'bad json' }); } });
      return;
    }
    if (req.method === 'GET' && url === '/pixels') return send(res, 200, { leds: N, pixels: strip ? last : null });
    if (req.method === 'POST' && url === '/lights') {
      var body = '';
      req.on('data', function (d) { body += d; if (body.length > 64000) req.destroy(); });
      req.on('end', function () {
        var m; try { m = JSON.parse(body || '{}'); } catch (e) { return send(res, 400, { error: 'bad json' }); }
        lights = apply(lights, m, Date.now());
        send(res, 200, { ok: true, strip: !!strip, hold: lights.hold });
      });
      return;
    }
    send(res, 404, { error: 'not found' });
  });
  server.listen(PORT, opt.host || '0.0.0.0', function () { if (!opt.quiet) console.log(NAME, 'boardd on', PORT, strip ? (strip.sim ? '(sim strip)' : '(strip)') : '(no strip)'); });
  return { server: server, close: function () { if (timer) clearInterval(timer); server.close(); }, state: function () { return lights; } };
}

exports.render = render;
exports.apply = apply;
exports.create = create;

if (require.main === module) {
  var e = process.env;
  create({ port: e.PORT, name: e.NAME, strip: e.STRIP === 'sim' ? 'sim' : e.STRIP === '1', sensor: e.SENSOR === '1', leds: e.LEDS, maxbr: e.MAXBR });
}
