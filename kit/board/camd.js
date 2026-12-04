// camd — board 7's camera daemon. Node 4.4+ (ES5), no npm, no dependencies.
// Runs v4l2-ctl on the USB camera, splits its MJPEG byte stream into JPEG frames (FFD8 ... FFD9), keeps the latest one:
//   GET /frame.jpg   the latest frame (503 until one arrives)
//   GET /stream      multipart/x-mixed-replace, one part per new frame
//   GET /status      {frames, fps, since}   frames = total decoded, fps = over the last 5 s, since = when camd started (ISO)
// If v4l2-ctl exits, it is started again after a second.
// env: PORT 8304, V4L2 'v4l2-ctl' (the command; tests point it at a fake script), DEVICE /dev/video0, WIDTH 640, HEIGHT 480
'use strict';
var http = require('http');
var spawn = require('child_process').spawn;

var BOUNDARY = 'camdframe';
var MAXBUF = 4 * 1024 * 1024;          // a frame is ~30-60 KB; if no frame ends within 4 MB the stream is garbage

function create(opt) {
  opt = opt || {};
  var PORT = +(opt.port || 8304), CMD = opt.v4l2 || 'v4l2-ctl', DEV = opt.device || '/dev/video0';
  var W = +(opt.width || 640), H = +(opt.height || 480);
  var latest = null, frames = 0, stamps = [], buf = new Buffer(0), clients = [], child = null, closed = false, retry = null;
  var since = new Date().toISOString();

  function onFrame(jpg) {
    var now = Date.now(), i, c;
    latest = jpg; frames++; stamps.push(now);
    while (stamps.length && now - stamps[0] > 5000) stamps.shift();
    for (i = 0; i < clients.length; i++) {
      c = clients[i];
      if (c.busy) continue;                                  // a slow viewer skips frames instead of piling them up
      sendPart(c, jpg);
    }
  }
  function sendPart(res, jpg) {
    res.write('--' + BOUNDARY + '\r\nContent-Type: image/jpeg\r\nContent-Length: ' + jpg.length + '\r\n\r\n');
    res.write(jpg);
    if (!res.write('\r\n')) { res.busy = true; res.once('drain', function () { res.busy = false; }); }
  }

  function feed(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      var s = indexOfPair(buf, 0xFF, 0xD8, 0);
      if (s < 0) { buf = buf.length ? buf.slice(buf.length - 1) : buf; return; }   // keep a trailing byte: it may be the FF of the next FFD8
      var e = indexOfPair(buf, 0xFF, 0xD9, s + 2);
      if (e < 0) {
        buf = buf.slice(s);
        if (buf.length > MAXBUF) buf = new Buffer(0);
        return;
      }
      onFrame(new Buffer(buf.slice(s, e + 2)));             // copy: buf's memory is shared with later chunks
      buf = buf.slice(e + 2);
    }
  }
  function indexOfPair(b, x, y, from) {
    for (var i = from; i < b.length - 1; i++) if (b[i] === x && b[i + 1] === y) return i;
    return -1;
  }

  function start() {
    if (closed) return;
    var args = ['-d', DEV, '--set-fmt-video=width=' + W + ',height=' + H + ',pixelformat=MJPG', '--stream-mmap', '--stream-to=-'];
    buf = new Buffer(0);
    try { child = spawn(CMD, args, { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (e) { console.log('camd: cannot start', CMD, e.message); retry = setTimeout(start, 1000); return; }
    var mine = child;
    mine.stdout.on('data', feed);
    mine.on('error', function (e) { console.log('camd:', CMD, e.message); });
    mine.on('close', function () {
      if (child === mine) child = null;
      if (!closed) retry = setTimeout(start, 1000);
    });
  }

  var server = http.createServer(function (req, res) {
    var url = req.url.split('?')[0];
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (url === '/frame.jpg') {
      if (!latest) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"no frame yet"}'); }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': latest.length, 'cache-control': 'no-store' });
      return res.end(latest);
    }
    if (url === '/stream') {
      res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=' + BOUNDARY, 'cache-control': 'no-store' });
      res.busy = false;
      clients.push(res);
      req.on('close', function () { var i = clients.indexOf(res); if (i >= 0) clients.splice(i, 1); });
      if (latest) sendPart(res, latest);
      return;
    }
    if (url === '/status') {
      var now = Date.now(), n = 0, i;
      for (i = 0; i < stamps.length; i++) if (now - stamps[i] <= 5000) n++;
      var span = Math.min(5, (now - Date.parse(since)) / 1000);
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      return res.end(JSON.stringify({ frames: frames, fps: span > 0 ? Math.round(n / span * 10) / 10 : 0, since: since }));
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not found"}');
  });
  server.listen(PORT, opt.host || '0.0.0.0', function () { if (!opt.quiet) console.log('camd on', PORT, 'via', CMD); });
  start();

  return {
    server: server,
    close: function () {
      closed = true;
      if (retry) clearTimeout(retry);
      if (child) child.kill();
      clients.forEach(function (c) { c.end(); });
      server.close();
    }
  };
}

exports.create = create;

if (require.main === module) {
  var e = process.env;
  create({ port: e.PORT, v4l2: e.V4L2, device: e.DEVICE, width: e.WIDTH, height: e.HEIGHT });
}
