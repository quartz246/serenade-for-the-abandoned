// Strip mapper: a page to see the rack, the strip's path through the boxes, and which LEDs sit in which board's lamp.
// Lights the real strip on board1 while you nudge each lamp's range; saves data/lamp-map.json for the show.
//   node tools/strip-mapper.cjs [port=8193] [board1=192.168.2.25]
// While the page is open it keeps the hub off board1's lights (data/kit-strip.lock, read by heart-server.js).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = +(process.argv[2] || 8193), B1 = process.argv[3] || '192.168.2.25';
const ROOT = path.join(__dirname, '..');
const MAP = path.join(ROOT, 'data', 'lamp-map.json'), LOCK = path.join(ROOT, 'data', 'kit-strip.lock');
const PAGE = path.join(__dirname, 'strip-mapper.html');
const DEFAULT = {
  leds: 150, board1: B1,
  rack: { top: ['G1'], middle: ['G3', 'G2'], bottom: ['G6', 'G5', 'G4'] },   // left -> right as you face the rack
  order: ['G1', 'G2', 'G3', 'G6', 'G5', 'G4'],                                // the strip's path
  lamps: { G1: { start: 1, count: 10 }, G2: { start: 45, count: 10 }, G3: { start: 70, count: 10 }, G6: { start: 95, count: 10 }, G5: { start: 115, count: 10 }, G4: { start: 135, count: 10 } },
  measured: { G1: 'Dec 2: owner saw LEDs 1-10 in G1 lamp' },
};
const readMap = () => { try { const m = JSON.parse(fs.readFileSync(MAP, 'utf8')); return m.order ? m : { ...DEFAULT, measured: m.measured || DEFAULT.measured }; } catch (e) { return DEFAULT; } };
const hold = () => fs.writeFileSync(LOCK, String(Date.now() + 5 * 60000));   // hub stays off board1 for 5 min after the last page call
function post(body) {
  return new Promise(ok => {
    const data = JSON.stringify(body);
    const r = http.request({ host: B1, port: 8300, path: '/lights', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }, timeout: 4000 },
      res => { let s = ''; res.on('data', d => s += d); res.on('end', () => ok({ ok: res.statusCode === 200, s })); });
    r.on('error', e => ok({ ok: false, s: e.message })); r.on('timeout', () => { r.destroy(); ok({ ok: false, s: 'timeout' }); });
    r.end(data);
  });
}
function status() {
  return new Promise(ok => {
    const r = http.get({ host: B1, port: 8300, path: '/status', timeout: 3000 }, res => { let s = ''; res.on('data', d => s += d); res.on('end', () => { try { ok(JSON.parse(s)); } catch (e) { ok(null); } }); });
    r.on('error', () => ok(null)); r.on('timeout', () => { r.destroy(); ok(null); });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  // routes work with or without an /api or /strip prefix (direct on :8193, or forwarded from the public site)
  const url = '/api' + (req.url.split('?')[0].replace(/^\/strip(?=\/|$)/, '').replace(/^\/api(?=\/|$)/, '') || '/');
  if (url === '/api/' || url === '/api/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return fs.createReadStream(PAGE).pipe(res); }
  if (req.method === 'GET' && url === '/api/map') return json(res, 200, readMap());
  if (req.method === 'GET' && url === '/api/status') { hold(); return status().then(s => json(res, 200, { board1: B1, online: !!s, strip: s && s.strip, lights: s && s.lights, tempC: s && s.tempC, hubPausedUntil: +fs.readFileSync(LOCK, 'utf8') || 0 })); }
  if (req.method === 'POST') {
    let body = ''; req.on('data', d => { body += d; if (body.length > 100000) req.destroy(); });
    req.on('end', async () => {
      let m; try { m = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { error: 'bad json' }); }
      if (url === '/api/pixels') {
        if (!Array.isArray(m.pixels) || m.pixels.length > 2000) return json(res, 400, { error: 'pixels[] required' });
        hold(); const r = await post({ pixels: m.pixels, hold: 3600 }); return json(res, r.ok ? 200 : 502, r);
      }
      if (url === '/api/map') {
        const cur = readMap(), lamps = {};
        for (const g of cur.order) { const l = (m.lamps || {})[g]; if (!l) continue; lamps[g] = { start: Math.max(1, Math.min(cur.leds, l.start | 0)), count: Math.max(0, Math.min(cur.leds, l.count | 0)) }; }
        const out = { ...cur, lamps: { ...cur.lamps, ...lamps }, savedAt: new Date().toISOString() };
        fs.writeFileSync(MAP + '.tmp', JSON.stringify(out, null, 1)); fs.renameSync(MAP + '.tmp', MAP);
        return json(res, 200, out);
      }
      if (url === '/api/release') { fs.writeFileSync(LOCK, '0'); return json(res, 200, { released: true }); }
      json(res, 404, { error: 'not found' });
    });
    return;
  }
  json(res, 404, { error: 'not found' });
}).listen(PORT, '0.0.0.0', () => console.log('strip mapper on', PORT, 'board1', B1));
