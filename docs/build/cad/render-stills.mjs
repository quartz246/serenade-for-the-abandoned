// Render every 3D scene of the build book to a PNG: node render-stills.mjs  (serves docs/build on a local port)
import http from 'http';
import fs from 'fs';
import path from 'path';
import puppeteer from '/home/user/devpost/hybridai/bench/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.stl': 'model/stl', '.png': 'image/png', '.json': 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const port = srv.address().port;
const scenes = ['row', 'tray', 'pod', 'fit', ...['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'].flatMap(g => [`case-${g}`, `explode-${g}`])];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.log('console:', m.text()); });
fs.mkdirSync(path.join(root, 'img'), { recursive: true });
for (const s of scenes) {
  if (only && !only.includes(s)) continue;
  const big = s === 'row';
  await page.setViewport({ width: big ? 2000 : 1400, height: big ? 1000 : 1000 });
  await page.goto(`http://127.0.0.1:${port}/render.html?scene=${s}`);
  await page.waitForFunction('window.__ready || window.__error', { timeout: 120000 });
  const err = await page.evaluate('window.__error'); if (err) { console.log(s, 'ERROR', err); continue; }
  await page.screenshot({ path: path.join(root, 'img', `3d-${s}.png`) });
  console.log('rendered', s);
}
await browser.close(); srv.close();
