// relay.cjs — run it on a machine on the boards' LAN when your host cannot reach that LAN directly (Node 12+).
// Listens only on BIND (e.g. a WireGuard/VPN address, never 0.0.0.0 on a public network); forwards  /b/<n>/<path>  to  http://<board n ip>:8300/<path>.
// Only board numbers in the BOARDS map are reachable (not an open proxy). env: BIND (127.0.0.1), PORT (8399), BOARDS json
const http = require('http');
const BIND = process.env.BIND || '127.0.0.1', PORT = +process.env.PORT || 8399;
const BOARDS = JSON.parse(require('fs').readFileSync(process.env.BOARDS_FILE || (__dirname + '/boards-ip.json'), 'utf8'));   // {"1":"192.168.1.70", ...}
http.createServer((req, res) => {
  const m = /^\/b\/([0-9]{1,2})(\/(status|sense|sensor|pixels|lights|organs))$/.exec(req.url);
  const ip = m && BOARDS[m[1]];
  if (!ip) { res.writeHead(404); return res.end('{"error":"no such board"}'); }
  const up = http.request({ host: ip, port: 8300, path: m[2], method: req.method, headers: { 'content-type': 'application/json' }, timeout: 3000 }, (r) => {
    res.writeHead(r.statusCode, { 'content-type': 'application/json' }); r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(502); res.end(JSON.stringify({ error: e.message })); });
  req.pipe(up);
}).listen(PORT, BIND, () => console.log('board relay on', BIND + ':' + PORT, Object.keys(BOARDS).length, 'boards'));
