import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const index = read('web/mystery/index.html');

test('front page has the six buttons in order and no DAEMON', () => {
  const hrefs = ['/serenade/', '/kit/', '/build/', '/play/', '/kiro/'];
  let at = -1;
  for (const h of hrefs) {
    const i = index.indexOf(`href="${h}"`);
    assert.ok(i > at, `link ${h} missing or out of order`);
    at = i;
  }
  const src = index.indexOf('id="src"');
  assert.ok(src > at, 'Source button missing or out of order');
  assert.match(index, /Source code \(published Dec 4\)/);
  assert.ok(!/daemon/i.test(index), 'page still mentions DAEMON');
});

test('front page opens with the text from docs/WHY.md', () => {
  const why = read('docs/WHY.md');
  const tag = /\*\*(Dead 2013[^*]+)\*\*/.exec(why)[1];
  assert.ok(index.includes(tag), 'tagline differs from docs/WHY.md');
  const block = /## Block[^\n]*\n\n([^\n]+)/.exec(why)[1].replace(/ ?\[\d\]/g, '');
  assert.ok(index.includes(block.replace(/'/g, "'")), 'block differs from docs/WHY.md');
});

test('front page makes no external requests and polls the state API every 10 s', () => {
  assert.ok(!/(src|href)="https?:\/\//.test(index) && !/url\(https?:/.test(index));
  assert.match(index, /\/heart\/api\/state/);
  assert.match(index, /setInterval\(poll, 10000\)/);
  assert.match(index, /real === true/);
});

test('nav.js exists and each of the five pages includes it once; serenade does not', () => {
  assert.ok(existsSync(join(ROOT, 'web/mystery/nav.js')));
  for (const p of ['kit', 'build', 'play', 'kiro', 'live']) {
    const html = read(`web/mystery/${p}/index.html`);
    assert.equal(html.split('<script src="/nav.js" defer></script>').length - 1, 1, p);
  }
  assert.ok(!read('web/mystery/serenade/index.html').includes('nav.js'));
  const nav = read('web/mystery/nav.js');
  assert.match(nav, /position:fixed/);
  assert.match(nav, /film\|kiosk/);
});

test('front.json parses', () => {
  const c = JSON.parse(read('web/mystery/front.json'));
  assert.equal(typeof c.film, 'string');
  assert.equal(typeof c.repo, 'string');
  assert.equal(typeof c.poster, 'string');
});

test('with an empty film, the front page loads no poster and links no film', () => {
  const c = JSON.parse(read('web/mystery/front.json'));
  if (c.film === '') {
    assert.equal(c.poster, '');
    assert.ok(!/<img\b/i.test(index), 'index.html has an img tag');
    assert.ok(!/poster/i.test(index.replace(/c\.poster|typeof c\.poster|\/\/[^\n]*/g, '')), 'index.html names a poster file');
    assert.ok(!index.includes('/serenade-film-5/'), 'index.html links /serenade-film-5/');
    assert.ok(!/href="\/serenade-film/.test(index));
    assert.match(index, /The film arrives Dec 4/);
  }
  // the film card only becomes a link when both fields are set
  assert.match(index, /c\.film && typeof c\.poster === 'string' && c\.poster/);
});

test('DAEMON is archived', () => {
  for (const f of ['index.html', 'app.js', 'style.css']) assert.ok(existsSync(join(ROOT, 'web/mystery/archive/daemon', f)), f);
  assert.ok(/DAEMON/.test(read('web/mystery/archive/daemon/index.html')));
});

test('package.json name and start script', () => {
  const p = JSON.parse(read('package.json'));
  assert.equal(p.name, 'serenade-for-the-abandoned');
  assert.ok(p.description && p.description.startsWith('Dead 2013 computers'));
  assert.equal(p.scripts.start, 'node server/try.js');
  assert.ok(p.scripts.try && p.scripts.try.includes('KIT_SIM=1'));
});

test('server/try.js sets KIT_SIM=1 and the three dead upstreams', () => {
  const t = read('server/try.js');
  assert.match(t, /KIT_SIM = '1'/);
  assert.match(t, /DEAD = 'http:\/\/127\.0\.0\.1:9'/);
  for (const k of ['STRIP_MAPPER', 'BRAIN_CTL', 'TUNE_LAB']) assert.match(t, new RegExp(`${k} = DEAD`));
  assert.match(t, /import\('\.\/mystery-server\.js'\)/);
});
