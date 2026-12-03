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
const PAGE = path.join(__dirname, 'strip-mapper.html'), SHOW = path.join(__dirname, 'show.html');
const DEFAULT = {
  leds: 150, board1: B1,
  rack: { top: ['G1'], middle: ['G3', 'G2'], bottom: ['G6', 'G5', 'G4'] },   // left -> right as you face the rack
  order: ['G1', 'G2', 'G3', 'G6', 'G5', 'G4'],                                // the strip's path
  lamps: { G1: { start: 1, count: 10 }, G2: { start: 45, count: 10 }, G3: { start: 70, count: 10 }, G6: { start: 95, count: 10 }, G5: { start: 115, count: 10 }, G4: { start: 135, count: 10 } },
  measured: { G1: 'Dec 2: owner saw LEDs 1-10 in G1 lamp' },
};
const readMap = () => { try { const m = JSON.parse(fs.readFileSync(MAP, 'utf8')); return m.order ? m : { ...DEFAULT, measured: m.measured || DEFAULT.measured }; } catch (e) { return DEFAULT; } };
const hold = () => fs.writeFileSync(LOCK, String(Date.now() + 2 * 60000));   // hub stays off board1 for 2 min after the last lamp change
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

// ---------------- senses: heart (winding) + light (candle), server-side, every 200 ms -> web/mystery/live/senses.json ----------------
const LIVE = path.join(ROOT, 'web', 'mystery', 'live'), SENSES = path.join(LIVE, 'senses.json'), CFG = path.join(ROOT, 'data', 'senses-config.json');
let cfg = { heartThr: 5, heartOffsetMm: -125, teach: { still: [], wind: [], dark: [], candle: [] }, candleThr: null };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch (e) {}
const saveCfg = () => { fs.writeFileSync(CFG + '.tmp', JSON.stringify(cfg, null, 1)); fs.renameSync(CFG + '.tmp', CFG); };
const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(LIVE, f), 'utf8')); } catch (e) { return null; } };
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
const median = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
function buckets(d, sec, pick) {             // 1-s medians of pick(i) over the last `sec` seconds (one stray reading can't move it)
  const end = d.now - d.t0, out = [];
  for (let k = 0; k < sec; k++) { const v = []; for (let i = d.at.length - 1; i >= 0; i--) { const a = end - d.at[i]; if (a < k * 1000) continue; if (a >= (k + 1) * 1000) break; const x = pick(i); if (x != null) v.push(x); } if (v.length < 3) return null; out.push(median(v)); }
  return out;
}
let heartState = { winding: false, since: Date.now(), above: 0, below: 0 }, collect = null;
function heartSense() {
  const d = rd('g2.json'); if (!d || !d.latest) return { fresh: false };
  const fresh = Date.now() - d.latest[0] < 2000;
  const bm = buckets(d, 10, i => d.mm[i] < 8000 ? d.mm[i] : null), bs = buckets(d, 10, i => d.mm[i] < 8000 ? d.sig[i] : null);
  if (!bm || !bs) return { fresh, score: null };
  const score = (Math.max(...bm) - Math.min(...bm)) + 6 * (Math.max(...bs) - Math.min(...bs));
  // too far / weak echo over the last 2 s (e.g. the glass box at ~23 cm gives ~2.3): too noisy to feel the arm, so it never says winding
  const echo2 = median(d.sig.slice(-50)), aimed = echo2 >= 0.8;   // only truly empty space counts as not aimed (owner Dec 2: box at 10 cm, echo ~2.3, is the setup)   // measured: arm area echo ~23, glass box ~10, empty space ~1.3
  if (!aimed) { heartState.above = 0; heartState.below++; if (heartState.winding) { heartState.winding = false; heartState.since = Date.now(); }
    return { fresh, winding: false, aimed: false, echo: +echo2.toFixed(2), score: +score.toFixed(2), thr: +cfg.heartThr.toFixed(2), since: heartState.since, mm: d.med[d.med.length - 1] }; }
  if (score > cfg.heartThr) { heartState.above++; heartState.below = 0; } else { heartState.below++; heartState.above = 0; }
  const next = heartState.above >= 3 ? true : heartState.below >= 8 ? false : heartState.winding;   // ~0.6 s to say winding, ~1.6 s to say still
  if (next !== heartState.winding) { heartState.winding = next; heartState.since = Date.now(); }
  return { fresh, winding: fresh && heartState.winding, aimed: true, echo: +echo2.toFixed(2), score: +score.toFixed(2), thr: +cfg.heartThr.toFixed(2), since: heartState.since, mm: d.med[d.med.length - 1] + (cfg.heartOffsetMm || 0) };
}
function lightSense() {
  const d = rd('g3.json'); if (!d || !d.latest || !d.amb) return { fresh: false, candle: null };
  const fresh = Date.now() - d.latest[0] < 2000, last = d.amb.slice(-50), level = mean(last);
  const b = buckets(d, 30, i => d.amb[i]) || [level], base = Math.min(...b), flicker = level > 0 ? sd(last) / level : 0;
  const candle = cfg.candleThr == null ? null : fresh && level > cfg.candleThr;
  return { fresh, candle, level: +level.toFixed(3), base: +base.toFixed(3), ratio: +(base > 0 ? level / base : 1).toFixed(2), flicker: +flicker.toFixed(3), thr: cfg.candleThr, mm: d.med[d.med.length - 1] };
}
function senseTick() {
  const heart = heartSense(), light = lightSense();
  if (collect) {
    const v = collect.kind === 'still' || collect.kind === 'wind' ? heart.score : light.level;
    if (v != null) cfg.teach[collect.kind].push(v);
    if (Date.now() > collect.until) {
      const t = cfg.teach;
      if (t.still.length && t.wind.length && mean(t.wind) > mean(t.still)) cfg.heartThr = (mean(t.still) + mean(t.wind)) / 2;
      if (t.dark.length && t.candle.length && mean(t.candle) > mean(t.dark)) cfg.candleThr = (mean(t.dark) + mean(t.candle)) / 2;
      collect = null; saveCfg();
    }
  }
  const doc = { now: Date.now(), heart, light, teaching: collect ? { kind: collect.kind, left: Math.max(0, Math.ceil((collect.until - Date.now()) / 1000)) } : null,
    taught: Object.fromEntries(Object.entries(cfg.teach).map(([k, v]) => [k, v.length])) };
  try { fs.writeFileSync(SENSES + '.tmp', JSON.stringify(doc)); fs.renameSync(SENSES + '.tmp', SENSES); } catch (e) {}
}
setInterval(senseTick, 200);

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  // routes work with or without an /api or /strip prefix (direct on :8193, or forwarded from the public site)
  const url = '/api' + (req.url.split('?')[0].replace(/^\/strip(?=\/|$)/, '').replace(/^\/api(?=\/|$)/, '') || '/');
  if (req.method === 'GET' && (url === '/api/show' || url === '/api/show/')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return fs.createReadStream(SHOW).pipe(res); }
  if (url === '/api/' || url === '/api/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return fs.createReadStream(PAGE).pipe(res); }
  if (req.method === 'GET' && url === '/api/map') return json(res, 200, readMap());
  if (req.method === 'GET' && url === '/api/senses') { try { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return fs.createReadStream(SENSES).pipe(res); } catch (e) { return json(res, 503, {}); } }
  if (req.method === 'GET' && url === '/api/status') { return status().then(s => json(res, 200, { board1: B1, online: !!s, strip: s && s.strip, lights: s && s.lights, tempC: s && s.tempC, hubPausedUntil: +fs.readFileSync(LOCK, 'utf8') || 0 })); }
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
      if (url === '/api/teach') {   // {kind: still|wind|dark|candle, seconds?} records that many seconds of examples; {reset:true} forgets them
        if (m.reset) { cfg.teach = { still: [], wind: [], dark: [], candle: [] }; cfg.heartThr = 5; cfg.candleThr = null; saveCfg(); return json(res, 200, { reset: true }); }
        if (!['still', 'wind', 'dark', 'candle'].includes(m.kind)) return json(res, 400, { error: 'kind: still|wind|dark|candle' });
        collect = { kind: m.kind, until: Date.now() + 1000 * Math.max(3, Math.min(30, +m.seconds || 10)) }; return json(res, 200, { recording: m.kind });
      }
      if (url === '/api/release') { fs.writeFileSync(LOCK, '0'); return json(res, 200, { released: true }); }
      json(res, 404, { error: 'not found' });
    });
    return;
  }
  json(res, 404, { error: 'not found' });
}).listen(PORT, '0.0.0.0', () => console.log('strip mapper on', PORT, 'board1', B1));
