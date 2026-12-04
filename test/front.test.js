import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const index = read('web/mystery/index.html');
// the film card's own markup, from its opening tag to its closing tag (task 16)
const filmCard = () => {
  const at = index.indexOf('<div class="film" id="film">');
  assert.ok(at >= 0, 'the film card');
  const end = index.indexOf('</div>', at);
  assert.ok(end > at, 'the film card closes');
  return index.slice(at, end + '</div>'.length);
};
const imgTags = () => index.match(/<img\b[^>]*>/gi) || [];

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
  assert.ok(index.includes('<a class="btn" id="src" href="https://github.com/quartz246/serenade-for-the-abandoned">Source code</a>'), 'the source code button links the public repository');
  assert.ok(!/daemon/i.test(index), 'page still mentions DAEMON');
});

test('front page opens with the text from docs/WHY.md', () => {
  const why = read('docs/WHY.md');
  const tag = /## Tagline\s+\*\*([^*]+)\*\*/.exec(why)[1];
  assert.ok(index.includes(tag), 'tagline differs from docs/WHY.md');
  const block = /## Block[^\n]*\n\n([^\n]+)/.exec(why)[1].replace(/ ?\[\d\]/g, '');
  assert.ok(index.includes(block.replace(/'/g, "'")), 'block differs from docs/WHY.md');
});

test('front page makes no external requests and polls the state API every 10 s', () => {
  // the one outside address is the link to the public repository; nothing is loaded from another host
  const noRepo = index.split('href="https://github.com/quartz246/serenade-for-the-abandoned"').join('');
  assert.ok(!/(src|href)="https?:\/\//.test(noRepo) && !/url\(https?:/.test(noRepo));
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
    // task 16 (R17 changed): the page now shows pictures; the film card itself still holds none,
    // and every picture on the page loads from /build/img/
    assert.ok(!/<img\b/i.test(filmCard()), 'the film card has an img tag');
    assert.ok(imgTags().every((t) => /\ssrc="\/build\/img\//.test(t)), 'an img tag loads from outside /build/img/');
    assert.ok(!/poster/i.test(index.replace(/c\.poster|typeof c\.poster|\/\/[^\n]*/g, '')), 'index.html names a poster file');
    assert.ok(!index.includes('/serenade-film-5/'), 'index.html links /serenade-film-5/');
    assert.ok(!/href="\/serenade-film/.test(index));
    assert.match(index, /The film is on its way/);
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

// ---- Task 10: the row of boards and the service (R10, R11, R14, R15) ----
import vm from 'node:vm';

const frontSrc = read('web/mystery/front.js');
function loadFront() {
  const ctx = vm.createContext({});
  vm.runInContext(frontSrc, ctx, { filename: 'front.js' });
  return ctx.FrontLive;
}
const ORGANS = ['lights', 'heart', 'light', 'voice', 'eyes', 'ears', 'memory'];
const jobBoard = (n, extra = {}) => ({ board: n, label: 'G' + n, organ: ORGANS[n - 1], color: '#ffd27a', truth: 'real', lamp: true, building: false, job: null, concert: null, ...extra });
const jobRow = (over = {}) => [1, 2, 3, 4, 5, 6, 7].map((n) => jobBoard(n, over[n] || {}));
const hubState = (over = {}) => ({
  spring: 0, plays: 1, chain: ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears'], log: [], serverNow: 1,
  organs: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ board: n, organ: ORGANS[n - 1], color: '#c45bff', alive: false, real: false, sim: false, ...(over[n] || {}) })),
});

test('front.js runs in an empty context and sets FrontLive', () => {
  const F = loadFront();
  assert.equal(typeof F, 'object');
  for (const k of ['goodState', 'goodRow', 'truthOf', 'jobWords', 'tiles', 'mount']) assert.equal(typeof F[k], 'function', k);
});

test('tiles: the truth comes from the job row, then a fresh hub state, else "not known"', () => {
  const F = loadFront();
  const t = F.tiles(jobRow({ 2: { truth: 'real' }, 3: { truth: 'sim' }, 4: { truth: 'weird' } }), null);
  assert.equal(t.length, 7);
  // Array.from: the vm context has its own Array prototype
  assert.deepEqual(Array.from(t, (x) => x.board), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(Array.from(t, (x) => x.label), ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
  assert.equal(t[1].truth, 'real');
  assert.equal(t[2].truth, 'sim');
  assert.equal(t[3].truth, 'not known');

  const h = F.tiles(null, hubState({ 2: { real: true }, 3: { sim: true } }));
  assert.equal(h.length, 7);
  assert.equal(h[1].truth, 'real');
  assert.equal(h[2].truth, 'sim');
  for (const i of [0, 3, 4, 5, 6]) assert.equal(h[i].truth, 'not answering', 'board ' + (i + 1));
  for (const x of h) assert.equal(x.job, 'job not known');

  const none = F.tiles(null, null);
  assert.equal(none.length, 7);
  for (const x of none) { assert.equal(x.truth, 'not known'); assert.equal(x.job, 'job not known'); }
  assert.ok(!none.some((x) => x.truth === 'real'));

  const six = jobRow().slice(0, 6);
  assert.equal(F.goodRow(six), false);
  assert.equal(F.goodRow({ boards: six }), false);
  assert.equal(F.goodRow({ boards: jobRow() }), true);
  assert.ok(!F.tiles(six, null).some((x) => x.truth === 'real'), 'a row of 6 must not make a tile real');
  assert.equal(F.goodState(hubState()), true);
  assert.equal(F.goodState({ ...hubState(), organs: hubState().organs.slice(0, 6) }), false);
  assert.equal(F.goodState({ ...hubState(), spring: '0' }), false);
});

test('tiles: colours are kept only as #rrggbb, and lamp false is kept', () => {
  const F = loadFront();
  const t = F.tiles(jobRow({ 1: { color: 'red' }, 2: { color: '#12345' }, 3: { color: 'url(x)' }, 4: { lamp: false } }), null);
  assert.equal(t[0].color, null);
  assert.equal(t[1].color, null);
  assert.equal(t[2].color, null);
  assert.equal(t[4].color, '#ffd27a');
  assert.equal(t[3].lamp, false);
  assert.equal(t[4].lamp, true);
});

test('jobWords follows R11', () => {
  const F = loadFront();
  assert.equal(F.jobWords(jobBoard(1, { building: true })), 'Kiro is building its job');
  assert.equal(F.jobWords(jobBoard(1, { concert: 'bass' })), 'in the concert: bass');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'running' } })), 'job running');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'stopped' } })), 'last job stopped');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'ended' } })), 'last job ended');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'failed' } })), 'last job failed');
  assert.equal(F.jobWords(jobBoard(1, { job: null })), 'no job');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'dancing' } })), 'job not known');
  assert.equal(F.jobWords(jobBoard(1, { job: { state: 'toString' } })), 'job not known');
  assert.equal(F.jobWords(null), 'job not known');
  assert.equal(F.truthOf(null, null), 'not known');
});

// A small fake page: elements record their children and text; nothing is parsed as HTML.
function fakeEl(tag) {
  const el = {
    tag, children: [], attrs: {}, className: '', style: {}, parentNode: null, _text: '',
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(' '); },
    set textContent(v) { this._text = String(v); this.children = []; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    replaceChildren(...kids) { this._text = ''; for (const k of kids) k.parentNode = this; this.children = kids; },
  };
  return el;
}
function fakePage({ hidden = false } = {}) {
  const boards = fakeEl('div');
  const box = fakeEl('p');
  const wiz = fakeEl('a');
  wiz.setAttribute('href', '/wizard'); wiz.setAttribute('id', 'wiz'); wiz._text = 'Open the wizard';
  box.replaceChildren(wiz);
  const listeners = {};
  const document = {
    hidden,
    getElementById: (id) => ({ boards, wiz })[id] || null,
    createElement: (t) => fakeEl(t),
    addEventListener: (k, f) => { (listeners[k] = listeners[k] || []).push(f); },
  };
  return { document, boards, box, wiz, fire: (k) => (listeners[k] || []).forEach((f) => f()) };
}
function fakeEnv(page, table) {
  const calls = [];
  const intervals = [];
  let clock = 1000;
  const env = {
    document: page.document,
    now: () => clock,
    setTimeout: () => 0, clearTimeout: () => {},
    setInterval: (f, ms) => { intervals.push({ f, ms }); return intervals.length; },
    fetch: (url, opts) => {
      calls.push({ url, opts });
      const a = table[url];
      if (!a || a.fail) return Promise.reject(new Error('down'));
      return Promise.resolve({ ok: a.status >= 200 && a.status < 300, status: a.status, json: () => Promise.resolve(a.body) });
    },
  };
  const tick = (ms) => { clock += ms; for (const i of intervals) if (i.ms <= ms || ms % i.ms === 0) i.f(); };
  return { env, calls, intervals, tick, advance: (ms) => { clock += ms; } };
}
const settle = () => new Promise((r) => setImmediate(r));
const STATE = '/heart/api/state', JOBS = '/ears/api/job/boards';
const wizText = (p) => p.box.children.map((c) => c.textContent).join('');

test('mount: seven tiles after the first answers, with no-store reads of both routes', async () => {
  const F = loadFront();
  const page = fakePage();
  const f = fakeEnv(page, { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 200, body: { boards: jobRow({ 7: { job: { state: 'running' } }, 4: { lamp: false } }) } } });
  F.mount(f.env);
  await settle();
  assert.deepEqual(f.calls.map((c) => c.url).sort(), [JOBS, STATE].sort());
  for (const c of f.calls) assert.equal(c.opts.cache, 'no-store');
  assert.deepEqual(f.intervals.map((i) => i.ms).sort(), [3000, 5000]);
  assert.equal(page.boards.children.length, 7);
  assert.match(page.boards.children[0].textContent, /^G1 lights real no job$/);
  assert.match(page.boards.children[3].textContent, /no lamp/);
  assert.match(page.boards.children[6].textContent, /job running/);
  assert.equal(page.boards.children[0].style.borderTopColor, '#ffd27a');
  assert.equal(page.box.children[0], page.wiz);
});

test('mount: when both routes fail every tile says "not known" and "job not known"', async () => {
  const F = loadFront();
  const page = fakePage();
  const f = fakeEnv(page, { [STATE]: { fail: true }, [JOBS]: { status: 502, body: { error: 'down' } } });
  F.mount(f.env);
  await settle();
  assert.equal(page.boards.children.length, 7);
  for (const t of page.boards.children) {
    assert.match(t.textContent, /not known/);
    assert.match(t.textContent, /job not known/);
    assert.doesNotMatch(t.textContent, /\breal\b/);
  }
});

test('mount: a state answer older than 30 s no longer counts for the truth', async () => {
  const F = loadFront();
  const page = fakePage();
  const table = { [STATE]: { status: 200, body: hubState({ 2: { real: true } }) }, [JOBS]: { status: 502, body: {} } };
  const f = fakeEnv(page, table);
  F.mount(f.env);
  await settle();
  assert.match(page.boards.children[1].textContent, /\breal\b/);
  // the hub now hangs (no answer), the job route keeps failing: after 31 s board 2 must not say real
  table[STATE] = undefined;
  f.env.fetch = ((orig) => (url, o) => (url === STATE ? new Promise(() => {}) : orig(url, o)))(f.env.fetch);
  f.advance(31000);
  for (const i of f.intervals) if (i.ms === 5000) i.f();
  await settle();
  assert.match(page.boards.children[1].textContent, /not known/);
  assert.doesNotMatch(page.boards.children[1].textContent, /\breal\b/);
});

test('mount: 403 closes the wizard link, asks again once a minute, and a good answer brings it back', async () => {
  const F = loadFront();
  const page = fakePage();
  const table = { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 403, body: {} } };
  const f = fakeEnv(page, table);
  F.mount(f.env);
  await settle();
  assert.equal(wizText(page), 'The wizard is closed to visitors right now.');
  assert.ok(!page.box.children.includes(page.wiz));
  const jobCalls = () => f.calls.filter((c) => c.url === JOBS).length;
  assert.equal(jobCalls(), 1);
  for (let s = 0; s < 11; s++) { f.advance(5000); for (const i of f.intervals) if (i.ms === 5000) i.f(); await settle(); }
  assert.equal(jobCalls(), 1, 'asked the closed route again within a minute');
  table[JOBS] = { status: 200, body: { boards: jobRow() } };
  f.advance(5000); for (const i of f.intervals) if (i.ms === 5000) i.f();
  await settle();
  assert.equal(jobCalls(), 2);
  assert.equal(page.box.children.length, 1);
  assert.equal(page.box.children[0], page.wiz);
  assert.equal(page.wiz.getAttribute('href'), '/wizard');
  assert.equal(wizText(page), 'Open the wizard');
});

test('mount: 401 also closes; 502 says the wizard is not answering, and the link comes back', async () => {
  const F = loadFront();
  for (const [status, words] of [[401, 'The wizard is closed to visitors right now.'], [502, 'The wizard is not answering right now.']]) {
    const page = fakePage();
    const table = { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status, body: { error: 'x' } } };
    const f = fakeEnv(page, table);
    F.mount(f.env);
    await settle();
    assert.equal(wizText(page), words, String(status));
    if (status === 502) {
      table[JOBS] = { status: 200, body: { boards: jobRow() } };
      for (const i of f.intervals) if (i.ms === 5000) i.f();
      await settle();
      assert.equal(page.box.children[0], page.wiz);
      assert.equal(page.wiz.getAttribute('href'), '/wizard');
    }
  }
  // a reply that is not seven boards counts as not answering
  const page = fakePage();
  const f = fakeEnv(page, { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 200, body: { boards: jobRow().slice(0, 6) } } });
  F.mount(f.env);
  await settle();
  assert.equal(wizText(page), 'The wizard is not answering right now.');
});

test('mount: no request while the page is hidden, and both at once when it shows again', async () => {
  const F = loadFront();
  const page = fakePage({ hidden: true });
  const f = fakeEnv(page, { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 200, body: { boards: jobRow() } } });
  F.mount(f.env);
  await settle();
  for (let s = 0; s < 5; s++) { f.advance(5000); for (const i of f.intervals) i.f(); await settle(); }
  assert.equal(f.calls.length, 0);
  assert.equal(page.box.children[0], page.wiz, 'the link stays before the first answer');
  page.document.hidden = false;
  page.fire('visibilitychange');
  await settle();
  assert.deepEqual(f.calls.map((c) => c.url).sort(), [JOBS, STATE].sort());
  assert.equal(page.boards.children.length, 7);
});

test('mount does nothing for missing elements', async () => {
  const F = loadFront();
  const document = { hidden: false, getElementById: () => null, createElement: (t) => fakeEl(t), addEventListener() {} };
  const f = fakeEnv({ document }, { [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 403, body: {} } });
  F.mount(f.env);
  await settle();
  assert.equal(f.calls.length, 2);
});

// R10's words for the two paragraphs under "Give a board a job" (task 15)
const SVC_P1 = "Pick one board or several and say what you need, in plain words. Kiro writes a task for each board. You read the tasks and press Start. Kiro then writes the program and tests it, and the workshop on the PC starts it as that board's job.";
const SVC_P2 = "The program runs on the PC the boards are connected to. It can use that board's own organ (the name on its tile), its lamp, its voice and board 7's camera. Boards G1 to G6 can also be given the concert job: the board's part then plays in the live concert. The PC's GPU plays the instruments, and the board's lamp follows its part.";

test('front page has the service section, the row, the legend and the front.js line', () => {
  const svc = index.slice(index.indexOf('<section'), index.indexOf('</section>'));
  assert.ok(index.indexOf('<section class="svc" id="service">') > index.indexOf('<ul class="btns">'));
  assert.match(svc, /id="service"/);
  assert.match(svc, /<h2>Give a board a job<\/h2>/);
  // task 15 (R10 changed): the workshop starts the job; boards G1 to G6 can be given the concert job
  assert.ok(svc.includes(SVC_P1));
  assert.ok(svc.includes(SVC_P2));
  assert.match(svc, /<div[^>]*id="boards"[^>]*role="group"[^>]*aria-label="The seven boards, G1 to G7"/);
  // task 14 (R11 changed): the legend says what a sim board is
  assert.ok(svc.includes('real: the board answers on the network. sim: a simulated board on this computer, running the real board program. not answering: it is quiet right now. not known: nobody could check.'));
  assert.ok(svc.includes('<a class="btn" id="wiz" href="/wizard">Open the wizard</a>'));
  assert.equal(index.split('href="/wizard"').length - 1, 1);
  assert.equal(index.split('<script src="/front.js" defer></script>').length - 1, 1);
  assert.match(index, /<a href="#work">What the boards are doing right now<\/a>/);
  assert.match(index, /<a href="#service">Give a board a job<\/a>/);
  assert.match(index, /answering on the rack/);
  assert.ok(!index.includes('awake on the rack'));
  assert.match(index, /The rack is off right now \(boards off\)\. Winding still works in the simulator\./);
  assert.match(index, /grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
});

test('front.js names its two routes and writes no HTML and no external address', () => {
  assert.ok(frontSrc.includes('/ears/api/job/boards'));
  assert.ok(frontSrc.includes('/heart/api/state'));
  for (const bad of ['innerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'http://', 'https://']) assert.ok(!frontSrc.includes(bad), bad);
  assert.ok(!/^\s*(import|export)\b/m.test(frontSrc) && !/\brequire\(/.test(frontSrc));
});

// ---- Task 11: the boards' work (R12, R14, R15) ----
const CHAIN = ['heart', 'light', 'voice', 'lights', 'memory', 'eyes', 'ears'];

test('front.js sets the work functions on FrontLive', () => {
  const F = loadFront();
  for (const k of ['ageWords', 'journal', 'spring', 'played', 'awake', 'jobLines']) assert.equal(typeof F[k], 'function', k);
});

test('ageWords: just now, then s, min and h, rounded down; nothing for a bad number', () => {
  const F = loadFront();
  const cases = [[0, 'just now'], [9999, 'just now'], [10000, '10 s ago'], [59999, '59 s ago'], [60000, '1 min ago'],
    [3599999, '59 min ago'], [3600000, '1 h ago'], [7200000, '2 h ago'], [-1, ''], [NaN, ''], [Infinity, ''], ['5', ''], [null, '']];
  for (const [ms, words] of cases) assert.equal(F.ageWords(ms), words, String(ms));
});

const realOrgans = () => [
  { board: 1, organ: 'lights', color: '#ffd27a' }, { board: 2, organ: 'heart', color: '#ff4d6d' }, { board: 3, organ: 'light', color: '#ff9f1c' },
  { board: 4, organ: 'voice', color: '#3dff8a' }, { board: 5, organ: 'eyes', color: '#2ec4ff' }, { board: 6, organ: 'ears', color: 'pink' },
  { board: 7, organ: 'memory', color: '#c45bff' },
].map((o) => ({ alive: false, real: true, sim: false, ...o }));
const workState = (over = {}) => ({ spring: 0, plays: 10, chain: CHAIN.slice(), serverNow: 100000, organs: realOrgans(), log: [], ...over });

test('journal: newest first and capped, who and to, the box, other names, no text left out, ages from serverNow', () => {
  const F = loadFront();
  const log = [
    { at: 10000, kind: 'note', from: 'heart', text: 'Light, the key turns.' },
    { at: 20000, kind: 'note', from: 'ears', text: 'Everyone, the waltz reaches me thin.' },
    { at: 30000, kind: 'full', from: null, text: 'All seven of us are awake. We are singing for you.' },
    { at: 40000, kind: 'sleep', from: 'heart', text: 'Asleep now.' },
    { at: 50000, kind: 'say', from: 'kiro', text: 'Hello from Kiro.' },
    { at: 60000, kind: 'note', from: 'light', voice: 'no text here' },
    { at: 95000, kind: 'low', text: 'Please. Wind me.' },
  ];
  const s = workState({ log, serverNow: 100000 });
  const all = Array.from(F.journal(s, 10), (e) => ({ ...e }));
  assert.equal(all.length, 6, 'the entry with no text is left out');
  assert.deepEqual(all.map((e) => e.text), ['Please. Wind me.', 'Hello from Kiro.', 'Asleep now.',
    'All seven of us are awake. We are singing for you.', 'Everyone, the waltz reaches me thin.', 'Light, the key turns.']);
  assert.deepEqual(all[5], { who: 'G2 heart', to: 'G3 light', text: 'Light, the key turns.', age: '1 min ago', kind: 'note', tag: 'note', color: '#ff4d6d' });
  assert.equal(all[4].who, 'G6 ears');
  assert.equal(all[4].to, '', 'the last organ in the chain has no next');
  assert.equal(all[4].color, null, 'a colour that is not #rrggbb is dropped');
  assert.equal(all[4].age, '1 min ago');
  assert.equal(all[3].who, 'the box');
  assert.equal(all[3].to, '');
  assert.equal(all[3].age, '1 min ago');
  assert.equal(all[2].who, 'G2 heart');
  assert.equal(all[2].to, '', 'only a note gets a to');
  assert.equal(all[1].who, 'kiro');
  assert.equal(all[1].color, null);
  assert.equal(all[1].age, '50 s ago');
  assert.equal(all[0].who, 'the box', 'a missing from is the box');
  assert.equal(all[0].age, 'just now');

  assert.deepEqual(Array.from(F.journal(s, 2), (e) => e.text), ['Please. Wind me.', 'Hello from Kiro.']);
  // the hub's order does not matter, only at
  const shuffled = workState({ log: [log[3], log[0], log[6], log[1]] });
  assert.deepEqual(Array.from(F.journal(shuffled, 8), (e) => e.text), ['Please. Wind me.', 'Asleep now.', 'Everyone, the waltz reaches me thin.', 'Light, the key turns.']);
  // no serverNow: no age
  const noNow = workState({ log: [log[0]], serverNow: undefined });
  assert.equal(F.journal(noNow, 8)[0].age, '');
  assert.equal(F.journal(workState({ log: [{ kind: 'note', from: 'heart', text: 'x' }] }), 8)[0].age, '');
  // not a good state: []
  assert.equal(F.journal(null, 8).length, 0);
  assert.equal(F.journal({ ...s, organs: s.organs.slice(0, 6) }, 8).length, 0);
  assert.equal(F.journal(workState(), 8).length, 0);
});

test('spring, played and awake follow R12', () => {
  const F = loadFront();
  assert.deepEqual({ ...F.spring(workState({ spring: 0 })) }, { pct: 0, words: 'The spring is still.' });
  assert.deepEqual({ ...F.spring(workState({ spring: 0.62 })) }, { pct: 62, words: 'Spring 62%' });
  assert.deepEqual({ ...F.spring(workState({ spring: 1.3 })) }, { pct: 100, words: 'Spring 100%' });
  assert.deepEqual({ ...F.spring(workState({ spring: -0.2 })) }, { pct: 0, words: 'The spring is still.' });
  assert.equal(F.spring(null), null);
  assert.equal(F.spring(workState({ spring: '0.5' })), null);

  assert.equal(F.played(workState({ plays: 10 })), 'Played 10 times since the hub last started.');
  assert.equal(F.played(workState({ plays: 1 })), 'Played 1 time since the hub last started.');
  assert.equal(F.played(workState({ plays: 0 })), 'Played 0 times since the hub last started.');
  for (const bad of [-1, 1.5, '3', null, undefined, NaN]) assert.equal(F.played(workState({ plays: bad })), '', String(bad));
  assert.equal(F.played(null), '');

  const organs = realOrgans();
  for (const n of [4, 3, 2]) organs[n - 1].alive = true;   // voice, light, heart, listed out of chain order
  organs[0].alive = 'yes';                                  // only true counts
  const a = F.awake(workState({ organs }));
  assert.equal(a.words, 'Awake now: heart, light, voice (3 of 7)');
  assert.equal(a.none, false);
  const z = F.awake(workState());
  assert.equal(z.words, 'All seven are asleep.');
  assert.equal(z.none, true);
  assert.equal(F.awake(null), null);
});

test('jobLines: building, concert and running jobs, with the plan; null for a row that is not good', () => {
  const F = loadFront();
  const row = jobRow({
    2: { building: true, job: { id: 'b', state: 'building', plan: null } },
    5: { concert: 'shimmer' },
    7: { job: { id: 'a', state: 'running', plan: 'I will tell you when the box is closed.' } },
    3: { job: { id: 'c', state: 'ended', plan: 'Old plan.' } },
    4: { job: { id: 'd', state: 'running', plan: 42 } },
  });
  const lines = Array.from(F.jobLines(row), (l) => ({ ...l }));
  assert.deepEqual(lines, [
    { who: 'G2 heart', doing: 'Kiro is building its job', plan: '' },
    { who: 'G4 voice', doing: 'job running', plan: '' },
    { who: 'G5 eyes', doing: 'in the concert: shimmer', plan: '' },
    { who: 'G7 memory', doing: 'job running', plan: 'I will tell you when the box is closed.' },
  ]);
  assert.equal(F.jobLines({ boards: jobRow() }).length, 0);
  assert.equal(F.jobLines(null), null);
  assert.equal(F.jobLines(jobRow().slice(0, 6)), null);
});

test('R11 corrections: a board missing from a good row is not known, and a missing job field is job not known', () => {
  const F = loadFront();
  const row = jobRow();
  row[2] = { board: 9, organ: 'x', truth: 'real' };   // no entry for board 3
  const t = F.tiles(row, null);
  assert.equal(t[2].truth, 'not known');
  assert.equal(t[2].job, 'job not known');
  assert.equal(t[1].job, 'no job');
  const { job, ...noJobField } = jobBoard(1);
  assert.equal(F.jobWords(noJobField), 'job not known');
  assert.equal(F.jobWords(jobBoard(1, { job: null })), 'no job');
});

function fakeWorkPage() {
  const els = {};
  for (const id of ['boards', 'hubmsg', 'spring', 'springbar', 'played', 'awake', 'journal', 'jobs']) els[id] = fakeEl(id === 'springbar' ? 'i' : 'p');
  els.hubmsg.hidden = true;
  const document = { hidden: false, getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), addEventListener() {} };
  return { document, els };
}
const pollStateNow = (f) => { for (const i of f.intervals) if (i.ms === 3000) i.f(); };
const pollJobsNow = (f) => { for (const i of f.intervals) if (i.ms === 5000) i.f(); };

test('mount: the work section fills from a good state, empties when the hub stops answering, and fills again', async () => {
  const F = loadFront();
  const page = fakeWorkPage();
  const organs = realOrgans();
  organs[1].alive = true; organs[2].alive = true;
  const good = workState({ spring: 0.62, organs, serverNow: 100000, log: [
    { at: 90000, kind: 'note', from: 'heart', text: 'Light, the key is warm.' },
    { at: 95000, kind: 'sleep', from: 'ears', text: 'The music is too far away now.' },
  ] });
  const table = { [STATE]: { status: 200, body: good }, [JOBS]: { status: 200, body: { boards: jobRow({ 7: { job: { id: 'a', state: 'running', plan: 'I will watch the box.' } } }) } } };
  const f = fakeEnv({ document: page.document }, table);
  F.mount(f.env);
  await settle();
  const e = page.els;
  assert.equal(e.hubmsg.hidden, true);
  assert.equal(e.hubmsg.textContent, '');
  assert.equal(e.spring.textContent, 'Spring 62%');
  assert.equal(e.springbar.style.width, '62%');
  assert.equal(e.played.textContent, 'Played 10 times since the hub last started.');
  assert.equal(e.awake.textContent, 'Awake now: heart, light (2 of 7)');
  assert.equal(e.journal.children.length, 2);
  // task 13 (R12 changed): the journal shows the hub's entries oldest first
  const [older, newest] = e.journal.children;
  assert.equal(newest.className, 'dim');
  assert.match(newest.textContent, /G6 ears/);
  assert.match(newest.textContent, /just now/);
  assert.match(newest.textContent, /The music is too far away now\./);
  assert.match(older.textContent, /G2 heart\s+→ G3 light/);
  assert.match(older.textContent, /10 s ago/);
  assert.equal(older.className, '');
  assert.equal(older.children[0].children[0].style.color, '#ff4d6d');
  assert.equal(newest.children[0].children[0].style.color, undefined, 'a colour that is not #rrggbb is not used');
  assert.equal(e.jobs.children.length, 1);
  assert.match(e.jobs.textContent, /^G7 memory: job running\.\s+I will watch the box\.$/);

  // the next state read fails
  table[STATE] = { fail: true };
  f.advance(3000); pollStateNow(f);
  await settle();
  assert.equal(e.hubmsg.textContent, 'The hub is not answering right now.');
  assert.equal(e.hubmsg.hidden, false);
  for (const id of ['spring', 'played', 'awake', 'journal']) assert.equal(e[id].textContent, '', id);
  assert.equal(e.journal.children.length, 0);
  assert.equal(e.springbar.style.width, '0%');

  // a reply that is not a good state counts the same
  table[STATE] = { status: 200, body: { ...good, log: 'x' } };
  f.advance(3000); pollStateNow(f);
  await settle();
  assert.equal(e.hubmsg.textContent, 'The hub is not answering right now.');
  assert.equal(e.spring.textContent, '');

  // a good read fills it again
  table[STATE] = { status: 200, body: { ...good, spring: 0, organs: realOrgans(), log: [] } };
  f.advance(3000); pollStateNow(f);
  await settle();
  assert.equal(e.hubmsg.hidden, true);
  assert.equal(e.hubmsg.textContent, '');
  assert.equal(e.spring.textContent, 'The spring is still.');
  assert.equal(e.springbar.style.width, '0%');
  assert.match(e.awake.textContent, /^All seven are asleep\.\s+Wind the box\s+to wake them\.$/);
  const link = e.awake.children.find((c) => c.tag === 'a');
  assert.equal(link.getAttribute('href'), '/serenade/');
  assert.equal(link.textContent, 'Wind the box');
  assert.equal(e.journal.children.length, 1);
  assert.equal(e.journal.textContent, 'Nothing written since the hub last started.');
});

test('mount: the jobs list says none, and says when the job route is not answering', async () => {
  const F = loadFront();
  const page = fakeWorkPage();
  const table = { [STATE]: { status: 200, body: workState() }, [JOBS]: { status: 200, body: { boards: jobRow() } } };
  const f = fakeEnv({ document: page.document }, table);
  F.mount(f.env);
  await settle();
  assert.equal(page.els.jobs.textContent, 'No board has a job right now.');
  table[JOBS] = { status: 502, body: {} };
  pollJobsNow(f);
  await settle();
  assert.equal(page.els.jobs.textContent, 'Jobs are not known right now.');
  table[JOBS] = undefined;   // the fake fetch rejects: the route does not answer at all
  pollJobsNow(f);
  await settle();
  assert.equal(page.els.jobs.textContent, 'Jobs are not known right now.');
});

test('front page has the work section after the service section', () => {
  const at = index.indexOf('<section class="svc" id="work">');
  assert.ok(at > index.indexOf('<section class="svc" id="service">'), 'work comes after service');
  assert.ok(at > index.indexOf('</section>'), 'work starts after service ends');
  const work = index.slice(at, index.indexOf('</section>', at));
  assert.match(work, /<h2>What the boards are doing right now<\/h2>/);
  assert.match(work, /<p[^>]*id="hubmsg"[^>]*hidden/);
  assert.match(work, /<p id="spring">/);
  assert.match(work, /<div class="gauge"[^>]*><i id="springbar"><\/i><\/div>/);
  for (const id of ['played', 'awake', 'jobs', 'journal']) assert.match(work, new RegExp(`id="${id}"`), id);
  assert.match(work, /<ul[^>]*id="jobs"/);
  assert.match(work, /<ol[^>]*id="journal"/);
  assert.match(work, /<h3>Jobs<\/h3>/);
  assert.match(work, /<h3>What the boards are writing<\/h3>/);
  assert.ok(work.indexOf('id="jobs"') > work.indexOf('<h3>Jobs</h3>'));
  assert.ok(work.indexOf('id="journal"') > work.indexOf('<h3>What the boards are writing</h3>'));
  // task 13 (R12 changed): the old closing line gave way to the kind legend
  assert.ok(work.includes("note: written by that board's agent for the next board."));
  assert.ok(!work.includes('href='), 'the work section has no link in the HTML');
});

// ---- Task 12: the camera (R13, R14, R15) ----
const FRAME = '/ears/api/job/frame', FRONT = '/front.json';

test('sameBytes: same length and same bytes; false for anything else', () => {
  const F = loadFront();
  const a = new Uint8Array([1, 2, 3]);
  assert.equal(F.sameBytes(a, new Uint8Array([1, 2, 3])), true);
  assert.equal(F.sameBytes(new Uint8Array(0), new Uint8Array(0)), true);
  assert.equal(F.sameBytes(a, new Uint8Array([1, 2, 4])), false);
  assert.equal(F.sameBytes(a, new Uint8Array([1, 2])), false);
  for (const bad of [null, undefined, [1, 2, 3], '123', { length: 3, 0: 1, 1: 2, 2: 3 }, new Uint16Array([1, 2, 3]), a.buffer]) {
    assert.equal(F.sameBytes(a, bad), false, String(bad));
    assert.equal(F.sameBytes(bad, a), false, String(bad));
  }
});

test('camWords follows R13', () => {
  const F = loadFront();
  assert.equal(F.camWords({ state: 'first' }), "The camera's latest picture.");
  assert.equal(F.camWords({ state: 'live' }), 'Live.');
  assert.equal(F.camWords({ state: 'still', stillMs: 5000 }), 'No new picture for 5 s.');
  assert.equal(F.camWords({ state: 'still', stillMs: 12999 }), 'No new picture for 12 s.');
  assert.equal(F.camWords({ state: 'closed' }), 'The camera is not open to visitors.');
  assert.equal(F.camWords({ state: 'none' }), 'No camera frame right now.');
  assert.equal(F.camWords({ state: 'stopped' }), 'The camera stopped after 2 minutes.');
  for (const bad of [{ state: 'dancing' }, { state: '' }, {}, null, undefined, 'live']) assert.equal(F.camWords(bad), '', JSON.stringify(bad));
});

// A camera page: buttons that can be pressed, one queue of timers on a fake clock, a fake URL and Blob.
function camPage({ hidden = false } = {}) {
  const els = {};
  for (const id of ['camBox', 'camBtn', 'camHide', 'cam', 'camMsg']) {
    const el = fakeEl(id === 'camBtn' || id === 'camHide' ? 'button' : 'div');
    el.on = {};
    el.addEventListener = (k, f) => { (el.on[k] = el.on[k] || []).push(f); };
    el.click = () => (el.on.click || []).forEach((f) => f());
    els[id] = el;
  }
  els.camBox.hidden = true;
  els.camHide.hidden = true;
  els.camBtn._text = "Show board 7's camera";
  const listeners = {};
  const document = {
    hidden,
    getElementById: (id) => els[id] || null,
    createElement: (t) => fakeEl(t),
    addEventListener: (k, f) => { (listeners[k] = listeners[k] || []).push(f); },
  };
  return { document, els, fire: (k) => (listeners[k] || []).forEach((f) => f()) };
}
function camEnv(page, table) {
  const calls = [];
  const timers = [];
  let clock = 1000, seq = 0, blobs = 0;
  const made = [], revoked = [];
  class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } }
  const add = (f, ms, every) => { const id = ++seq; timers.push({ id, f, at: clock + ms, every }); return id; };
  const env = {
    document: page.document,
    now: () => clock,
    setTimeout: (f, ms) => add(f, ms, 0),
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    setInterval: (f, ms) => add(f, ms, ms),
    URL: {
      createObjectURL: (b) => { assert.ok(b instanceof FakeBlob); assert.equal(b.type, 'image/jpeg'); const u = 'blob:cam/' + (++blobs); made.push(u); return u; },
      revokeObjectURL: (u) => { revoked.push(u); },
    },
    Blob: FakeBlob,
    fetch: (url, opts) => {
      calls.push({ url, opts });
      const a = typeof table[url] === 'function' ? table[url]() : table[url];
      if (!a || a.fail) return Promise.reject(new Error('down'));
      return Promise.resolve({
        ok: a.status >= 200 && a.status < 300, status: a.status,
        json: () => Promise.resolve(a.body),
        arrayBuffer: () => Promise.resolve(Uint8Array.from(a.bytes || []).buffer),
      });
    },
  };
  // Move the clock by ms, firing each timer when it is due, earliest first, and letting its promises settle.
  const run = async (ms) => {
    const end = clock + ms;
    for (;;) {
      timers.sort((x, y) => x.at - y.at || x.id - y.id);
      const t = timers[0];
      if (!t || t.at > end) break;
      clock = t.at;
      if (t.every) t.at += t.every; else timers.shift();
      t.f();
      await settle(); await settle();
    }
    clock = end;
    await settle();
  };
  const frames = () => calls.filter((c) => c.url === FRAME).length;
  return { env, calls, timers, run, made, revoked, frames, settle: async () => { await settle(); await settle(); } };
}
const camTable = (frame) => ({
  [STATE]: { status: 200, body: hubState() }, [JOBS]: { status: 200, body: { boards: jobRow() } },
  [FRONT]: { status: 200, body: { film: '', poster: '', repo: '' } }, [FRAME]: frame,
});
const picture = (p) => p.els.cam.children.find((c) => c.tag === 'img') || null;

test('camera: no camera request after mount and many timer steps, before any press', async () => {
  const F = loadFront();
  const page = camPage();
  const f = camEnv(page, camTable({ status: 200, bytes: [1, 2, 3] }));
  F.mount(f.env);
  await f.settle();
  for (let s = 0; s < 20; s++) await f.run(7000);
  assert.ok(f.calls.length > 0);
  for (const c of f.calls) assert.ok(!/frame|stream|cam/i.test(c.url), c.url);
  assert.equal(f.calls.filter((c) => c.url === FRONT).length, 1, '/front.json is read once');
  assert.equal(f.made.length, 0);
  assert.equal(page.els.cam.children.length, 0);
});

test('camera: a press gives one GET of the frame route; first, live, then still after 5 s of the same bytes', async () => {
  const F = loadFront();
  const page = camPage();
  let bytes = [1, 2, 3];
  const f = camEnv(page, camTable(() => ({ status: 200, bytes })));
  F.mount(f.env);
  await f.settle();
  assert.equal(page.els.camBox.hidden, false);
  page.els.camBtn.click();
  await f.settle();
  const camCalls = f.calls.filter((c) => /frame|stream|cam/i.test(c.url));
  assert.equal(camCalls.length, 1);
  assert.equal(camCalls[0].url, FRAME);
  assert.equal(camCalls[0].opts.cache, 'no-store');
  assert.ok(!camCalls[0].opts.method || camCalls[0].opts.method === 'GET');
  assert.equal(page.els.camMsg.textContent, "The camera's latest picture.");
  assert.equal(page.els.camBtn.hidden, true);
  assert.equal(page.els.camHide.hidden, false);
  const img = picture(page);
  assert.ok(img);
  assert.equal(page.els.cam.children.length, 1);
  assert.equal(img.alt, "Board 7's camera");
  assert.equal(img.src, f.made[0]);

  bytes = [9, 9, 9];
  await f.run(1000);
  assert.equal(f.frames(), 2, 'the next request goes 1 s after the answer');
  assert.equal(page.els.camMsg.textContent, 'Live.');
  assert.equal(f.made.length, 2);
  assert.deepEqual(f.revoked, [f.made[0]], 'the first object URL is revoked');
  assert.equal(picture(page), img, 'one img element, reused');
  assert.equal(img.src, f.made[1]);
  assert.equal(page.els.cam.children.length, 1);

  // the same bytes again: no new picture; after 5 s of them since the last new one, "still"
  for (let s = 1; s <= 4; s++) {
    await f.run(1000);
    assert.equal(page.els.camMsg.textContent, 'Live.', 'still live after ' + s + ' s');
  }
  await f.run(1000);
  assert.equal(page.els.camMsg.textContent, 'No new picture for 5 s.');
  assert.equal(f.made.length, 2, 'the same bytes make no new object URL');
  assert.equal(f.frames(), 7);
});

test('camera: never two requests at once', async () => {
  const F = loadFront();
  const page = camPage();
  let release;
  const table = camTable({ status: 200, bytes: [1] });
  const f = camEnv(page, table);
  const orig = f.env.fetch;
  f.env.fetch = (url, o) => (url === FRAME ? (f.calls.push({ url, opts: o }), new Promise((r) => { release = r; })) : orig(url, o));
  F.mount(f.env);
  await f.settle();
  page.els.camBtn.click();
  await f.run(10000);
  assert.equal(f.frames(), 1, 'no second request while the first has no answer');
  page.els.camHide.click();
  page.els.camBtn.click();
  await f.run(5000);
  assert.equal(f.frames(), 1, 'a new press waits for the request still open');
  release({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(Uint8Array.from([5]).buffer) });
  await f.settle();
  assert.equal(f.frames(), 2, 'it asks once the open request has answered');
});

test('camera: 403 and 401 give "not open to visitors", remove the picture, and no request follows', async () => {
  for (const status of [403, 401]) {
    const F = loadFront();
    const page = camPage();
    const table = camTable({ status: 200, bytes: [1, 2] });
    const f = camEnv(page, table);
    F.mount(f.env);
    await f.settle();
    page.els.camBtn.click();
    await f.settle();
    assert.ok(picture(page));
    table[FRAME] = { status, body: { error: 'closed' } };
    await f.run(1000);
    assert.equal(f.frames(), 2);
    assert.equal(page.els.camMsg.textContent, 'The camera is not open to visitors.', String(status));
    assert.equal(picture(page), null);
    assert.equal(page.els.cam.children.length, 0);
    assert.deepEqual(f.revoked, [f.made[0]]);
    assert.equal(page.els.camHide.hidden, true);
    assert.equal(page.els.camBtn.hidden, false);
    for (let s = 0; s < 30; s++) await f.run(5000);
    assert.equal(f.frames(), 2, 'no camera request after a ' + status);
    assert.equal(page.els.camMsg.textContent, 'The camera is not open to visitors.');
  }
  // a 403 on the very first request: the words, and nothing more
  const F = loadFront();
  const page = camPage();
  const f = camEnv(page, camTable({ status: 403, body: {} }));
  F.mount(f.env);
  await f.settle();
  page.els.camBtn.click();
  await f.settle();
  assert.equal(page.els.camMsg.textContent, 'The camera is not open to visitors.');
  for (let s = 0; s < 30; s++) await f.run(5000);
  assert.equal(f.frames(), 1);
  assert.equal(f.made.length, 0);
});

test('camera: 502, an empty body or a network error give "No camera frame right now." and one new request after 2 s', async () => {
  for (const bad of [{ status: 502, body: { error: 'down' } }, { status: 503, body: {} }, { status: 200, bytes: [] }, { fail: true }]) {
    const F = loadFront();
    const page = camPage();
    const table = camTable(bad);
    const f = camEnv(page, table);
    F.mount(f.env);
    await f.settle();
    page.els.camBtn.click();
    await f.settle();
    assert.equal(page.els.camMsg.textContent, 'No camera frame right now.', JSON.stringify(bad));
    assert.equal(f.frames(), 1);
    assert.equal(picture(page), null);
    await f.run(1999);
    assert.equal(f.frames(), 1, 'not before 2 s');
    await f.run(1);
    assert.equal(f.frames(), 2, 'one new request after 2 s');
    table[FRAME] = { status: 200, bytes: [4, 5] };
    await f.run(2000);
    assert.equal(f.frames(), 3);
    assert.equal(page.els.camMsg.textContent, "The camera's latest picture.");
    assert.ok(picture(page));
  }
});

test('camera: no camera request while the page is hidden; it goes on when the page shows again', async () => {
  const F = loadFront();
  const page = camPage();
  const f = camEnv(page, camTable({ status: 200, bytes: [1] }));
  F.mount(f.env);
  await f.settle();
  page.els.camBtn.click();
  await f.settle();
  assert.equal(f.frames(), 1);
  page.document.hidden = true;
  for (let s = 0; s < 10; s++) await f.run(3000);
  assert.equal(f.frames(), 1, 'asked while hidden');
  page.document.hidden = false;
  page.fire('visibilitychange');
  await f.settle();
  assert.equal(f.frames(), 2);

  // hidden from the start: not even /front.json is read, so the block stays hidden and a press does nothing
  const F2 = loadFront();
  const p2 = camPage({ hidden: true });
  const f2 = camEnv(p2, camTable({ status: 200, bytes: [1] }));
  F2.mount(f2.env);
  await f2.settle();
  p2.els.camBtn.click();
  for (let s = 0; s < 10; s++) await f2.run(3000);
  assert.equal(f2.calls.length, 0);
  assert.equal(p2.els.camBox.hidden, true);
});

test('camera: it stops after 120 s, the picture is gone and the button reads "Show it again"', async () => {
  const F = loadFront();
  const page = camPage();
  let n = 0;
  const f = camEnv(page, camTable(() => ({ status: 200, bytes: [n++ % 256, 7] })));
  F.mount(f.env);
  await f.settle();
  page.els.camBtn.click();
  await f.settle();
  await f.run(119000);
  assert.ok(picture(page), 'still running before 120 s');
  assert.equal(page.els.camMsg.textContent, 'Live.');
  await f.run(1000);
  assert.equal(page.els.camMsg.textContent, 'The camera stopped after 2 minutes.');
  assert.equal(page.els.camBtn.textContent, 'Show it again');
  assert.equal(page.els.camBtn.hidden, false);
  assert.equal(page.els.camHide.hidden, true);
  assert.equal(picture(page), null);
  assert.equal(page.els.cam.children.length, 0);
  assert.equal(f.made.length, f.revoked.length, 'every object URL is revoked');
  assert.ok(f.revoked.includes(f.made[f.made.length - 1]));
  const asked = f.frames();
  assert.ok(asked <= 121, 'about one request a second: ' + asked);
  for (let s = 0; s < 20; s++) await f.run(5000);
  assert.equal(f.frames(), asked, 'no request after it stopped');
  // a new press starts it again
  page.els.camBtn.click();
  await f.settle();
  assert.equal(f.frames(), asked + 1);
  assert.ok(picture(page));
});

test('camera: Hide stops it at once, removes the picture, revokes its URL and empties the words', async () => {
  const F = loadFront();
  const page = camPage();
  const f = camEnv(page, camTable({ status: 200, bytes: [1, 2, 3] }));
  F.mount(f.env);
  await f.settle();
  page.els.camBtn.click();
  await f.settle();
  assert.ok(picture(page));
  page.els.camHide.click();
  assert.equal(picture(page), null);
  assert.deepEqual(f.revoked, [f.made[0]]);
  assert.equal(page.els.camMsg.textContent, '');
  assert.equal(page.els.camHide.hidden, true);
  assert.equal(page.els.camBtn.hidden, false);
  for (let s = 0; s < 10; s++) await f.run(3000);
  assert.equal(f.frames(), 1, 'no request after Hide');
});

test('camera: #camBox shows only after /front.json answers without "camera": false', async () => {
  const cases = [
    [{ status: 200, body: { film: '', poster: '', repo: '' } }, false],
    [{ status: 200, body: { camera: false } }, true],
    [{ fail: true }, true],
    [{ status: 404, body: {} }, true],
    [{ status: 200, body: 'camera' }, true],
  ];
  for (const [answer, staysHidden] of cases) {
    const F = loadFront();
    const page = camPage();
    const table = camTable({ status: 200, bytes: [1] });
    table[FRONT] = answer;
    let release;
    const f = camEnv(page, table);
    const orig = f.env.fetch;
    // /front.json answers only when the test releases it (the fake logs the call then)
    f.env.fetch = (url, o) => (url === FRONT ? new Promise((r) => { release = r; }).then(() => orig(url, o)) : orig(url, o));
    F.mount(f.env);
    await f.settle();
    assert.equal(typeof release, 'function', '/front.json is asked at mount');
    assert.equal(page.els.camBox.hidden, true, 'hidden before /front.json answers');
    page.els.camBtn.click();
    await f.settle();
    assert.equal(f.frames(), 0, 'no press counts before /front.json answers');
    release();
    await f.settle(); await f.settle();
    const front = f.calls.filter((c) => c.url === FRONT);
    assert.equal(front.length, 1);
    assert.equal(front[0].opts.cache, 'no-store');
    assert.equal(page.els.camBox.hidden, staysHidden, JSON.stringify(answer));
    page.els.camBtn.click();
    await f.settle();
    assert.equal(f.frames(), staysHidden ? 0 : 1, 'a press counts only when the block is shown: ' + JSON.stringify(answer));
  }
});

test('front.js: the only camera address is /ears/api/job/frame, and nothing is stored', () => {
  for (const bad of ['api/job/stream', '/frames', '8310', '8304', '192.168', 'localStorage', 'sessionStorage', 'indexedDB', 'caches.', 'download']) {
    assert.ok(!frontSrc.includes(bad), bad);
  }
  const paths = new Set((frontSrc.match(/'\/[^']*'/g) || []).map((s) => s.slice(1, -1)));
  assert.deepEqual([...paths].sort(), ['/ears/api/job/boards', '/ears/api/job/frame', '/front.json', '/heart/api/state', '/serenade/']);
  assert.equal(frontSrc.split("'/ears/api/job/frame'").length - 1, 1);
  assert.ok(!/["`]\//.test(frontSrc.replace(/\/\/[^\n]*/g, '')), 'no address in other quotes');
  assert.match(frontSrc, /cache: 'no-store'/);
  assert.match(frontSrc, /revokeObjectURL/);
});

test('front page has the camera block, hidden, inside #work, with its words and no img tag', () => {
  const at = index.indexOf('<section class="svc" id="work">');
  const work = index.slice(at, index.indexOf('</section>', at));
  const boxAt = work.indexOf('<div id="camBox" hidden>');
  assert.ok(boxAt > 0, '#camBox with hidden inside #work');
  // task 13 (R13): the camera block sits after the jobs and before the journal
  assert.ok(boxAt > work.indexOf('id="jobs"') && work.indexOf('id="jobs"') > 0, 'after the jobs');
  assert.ok(boxAt < work.indexOf('id="journal"'), 'before the journal');
  const box = work.slice(boxAt);
  assert.match(box, /<h3>Board 7's camera<\/h3>/);
  assert.ok(box.includes("Board 7 has a camera, and every board's job can use it. The page asks for no picture until you press the button."));
  assert.ok(box.includes('<button class="btn" id="camBtn" type="button">Show board 7\'s camera</button>'));
  assert.ok(box.includes('<button class="btn" id="camHide" type="button" hidden>Hide</button>'));
  assert.ok(box.includes('<div id="cam"></div>'));
  assert.ok(box.includes('<p id="camMsg" role="status" aria-live="polite"></p>'));
  assert.ok(box.indexOf('</div>', box.indexOf('id="camMsg"')) > 0, '#camMsg inside #camBox');
  // task 16 (R17 changed): the page now shows pictures; the camera's own block and #work still hold none,
  // and every picture on the page loads from /build/img/
  assert.ok(!/<img\b/i.test(work), '#work has an img tag');
  assert.ok(imgTags().every((t) => /\ssrc="\/build\/img\//.test(t)), 'an img tag loads from outside /build/img/');
  assert.match(index, /aspect-ratio: 4 \/ 3/);
  assert.match(index, /button:focus-visible/);
});

// ---- Task 13: after the browser check (R7, R12, R13, R16) ----
const LEGEND = "note: written by that board's agent for the next board. The agents think with Kiro; if a Kiro call fails, Claude writes that note, and when no model answers, as in a copy run offline, the hub uses a built-in line. fixed line: the same words every time, from the steering file. spoken: a line a board says aloud, to answer someone in the room or as part of its job.";

test('kindWords: note, fixed line, spoken, and nothing for any other kind', () => {
  const F = loadFront();
  assert.equal(typeof F.kindWords, 'function');
  assert.equal(F.kindWords('note'), 'note');
  for (const k of ['sleep', 'low', 'zero', 'full', 'anyone', 'kill', 'revive']) assert.equal(F.kindWords(k), 'fixed line', k);
  assert.equal(F.kindWords('talk'), 'spoken');
  for (const k of ['say', 'wake', '', 'Note', 'toString', 'hasOwnProperty', '__proto__']) assert.equal(F.kindWords(k), '', k);
  for (const bad of [null, undefined, 1, true, {}, ['note']]) assert.equal(F.kindWords(bad), '', String(bad));
});

test('journal: each entry carries its kind words as tag, and the cap defaults to 14', () => {
  const F = loadFront();
  const kinds = ['note', 'sleep', 'full', 'talk', 'say', 'kill', 'revive', 'low', 'zero', 'anyone', undefined];
  const log = kinds.map((kind, i) => ({ at: 1000 * (i + 1), kind, from: 'heart', text: 't' + i }));
  const byText = {};
  for (const e of Array.from(F.journal(workState({ log }), 20))) byText[e.text] = e.tag;
  assert.deepEqual(byText, { t0: 'note', t1: 'fixed line', t2: 'fixed line', t3: 'spoken', t4: '', t5: 'fixed line', t6: 'fixed line',
    t7: 'fixed line', t8: 'fixed line', t9: 'fixed line', t10: '' });
  const many = Array.from({ length: 20 }, (_, i) => ({ at: 1000 * (i + 1), kind: 'note', from: 'heart', text: 'n' + i }));
  assert.equal(F.journal(workState({ log: many })).length, 14);
  assert.equal(F.journal(workState({ log: many }), 3).length, 3);
});

const headText = (li) => li.children[0].children.map((c) => c._text).join('');
const kindSpan = (li) => li.children[0].children.find((c) => c.className === 'kind') || null;

test('mount: #journal shows each entry\'s kind after who and to and before the age; fixed lines are dim', async () => {
  const F = loadFront();
  const page = fakeWorkPage();
  const H = 3600000;
  const log = [
    { at: 1000, kind: 'note', from: 'heart', text: 'Light, the key is warm.' },
    { at: 2000, kind: 'talk', from: 'voice', text: 'Hello, you in the blue coat.' },
    { at: 3000, kind: 'say', from: 'eyes', text: 'Something else.' },
    { at: 4000, kind: 'full', from: null, text: 'All seven of us are awake. We are singing for you.' },
    { at: 5000, kind: 'sleep', from: 'ears', text: 'The music is too far away now.' },
  ];
  const f = fakeEnv({ document: page.document }, { [STATE]: { status: 200, body: workState({ log, serverNow: 5000 + H }) }, [JOBS]: { status: 200, body: { boards: jobRow() } } });
  F.mount(f.env);
  await settle();
  const items = page.els.journal.children;
  assert.equal(items.length, 5);
  const [note, talk, say, full, sleep] = items;
  assert.equal(headText(note), 'G2 heart \u2192 G3 light \u00b7 note \u00b7 1 h ago');
  assert.equal(headText(talk), 'G4 voice \u00b7 spoken \u00b7 1 h ago');
  assert.equal(headText(say), 'G5 eyes \u00b7 1 h ago');
  assert.equal(kindSpan(say), null, 'a kind with no words shows none');
  assert.equal(headText(full), 'the box \u00b7 fixed line \u00b7 1 h ago');
  assert.equal(headText(sleep), 'G6 ears \u00b7 fixed line \u00b7 1 h ago');
  assert.equal(note.className, '');
  assert.equal(talk.className, '');
  assert.equal(say.className, '');
  assert.equal(full.className, 'dim');
  assert.equal(sleep.className, 'dim');
  assert.doesNotMatch(page.els.journal.textContent, /written by/i, 'no entry says who wrote it');
});

test('mount: #journal shows all 14 entries the hub keeps, oldest first', async () => {
  const F = loadFront();
  const page = fakeWorkPage();
  // the hub appends, so its own order is oldest first; the last six are the run-down
  const log = Array.from({ length: 14 }, (_, i) => ({ at: 10000 + 1000 * i, kind: i < 8 ? 'note' : 'sleep', from: CHAIN[i % 7], text: 'e' + i }));
  const f = fakeEnv({ document: page.document }, { [STATE]: { status: 200, body: workState({ log, serverNow: 100000 }) }, [JOBS]: { status: 200, body: { boards: jobRow() } } });
  F.mount(f.env);
  await settle();
  const items = page.els.journal.children;
  assert.equal(items.length, 14);
  assert.deepEqual(items.map((li) => li.children[1]._text), log.map((e) => e.text));
  assert.equal(items.filter((li) => li.className === 'dim').length, 6);
});

test('front page: the kind legend word for word, the old line gone, and no "written by Kiro"', () => {
  assert.ok(index.includes(`<p class="legend">${LEGEND}</p>`), 'legend, in the look of the row\'s legend');
  assert.equal(index.split(LEGEND).length - 1, 1);
  const at = index.indexOf('<section class="svc" id="work">');
  const work = index.slice(at, index.indexOf('</section>', at));
  assert.ok(work.indexOf(LEGEND) > work.indexOf('id="journal"'), 'the legend is under the journal');
  assert.ok(!index.includes('Each note is written by Kiro for that board.'));
  for (const [name, src] of [['index.html', index], ['front.js', frontSrc]]) assert.ok(!/written by Kiro/i.test(src), name);
});

test('front page: the camera block comes after the jobs and before the journal', () => {
  const jobs = index.indexOf('id="jobs"'), cam = index.indexOf('id="camBox"'), jour = index.indexOf('id="journal"');
  assert.ok(jobs > 0 && cam > 0 && jour > 0);
  assert.ok(jobs < cam && cam < jour, 'jobs, then camBox, then journal');
  assert.ok(cam < index.indexOf('<h3>What the boards are writing</h3>'));
});

// The page's own inline script, run with node:vm against a fake document and a fake fetch.
function inlinePage(front) {
  const el = (tag) => {
    const e = {
      tag, id: '', className: '', children: [], parentNode: null, attrs: {}, on: {}, _text: '',
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v); this.children = []; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      replaceChild(n, o) { const i = this.children.indexOf(o); assert.ok(i >= 0, 'replaceChild of a child'); n.parentNode = this; o.parentNode = null; this.children[i] = n; return o; },
      addEventListener(k, f) { (this.on[k] = this.on[k] || []).push(f); },
    };
    return e;
  };
  const main = el('main');
  const live = main.appendChild(el('p')); live.id = 'live';
  const film = main.appendChild(el('div')); film.id = 'film'; film.className = 'film';
  const card = film.appendChild(el('span')); card.className = 'card'; card._text = 'The film is on its way';
  const src = main.appendChild(el('span')); src.id = 'src';
  const all = () => { const out = []; const walk = (n) => { out.push(n); n.children.forEach(walk); }; walk(main); return out; };
  const document = {
    getElementById: (id) => all().find((n) => n.id === id) || null,
    createElement: (t) => el(t),
  };
  const calls = [];
  const fetch = (url) => {
    calls.push(url);
    if (url === '/front.json') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(front) });
    return Promise.reject(new Error('down'));
  };
  const script = /<script>([\s\S]*?)<\/script>/.exec(index)[1];
  vm.runInContext(script, vm.createContext({ document, fetch, setInterval: () => 0 }), { filename: 'index.html inline' });
  return { main, calls, film: () => main.children[1], all };
}

test('front page: when the film\'s picture cannot load, the card goes back to words and is no link', async () => {
  const inline = /<script>([\s\S]*?)<\/script>/.exec(index)[1];
  assert.match(inline, /addEventListener\('error'/);
  assert.ok(inline.includes('The film is not in this copy of the site.'));
  const p = inlinePage({ film: '/kiro-concerto/', poster: '/kiro-concerto/poster.jpg', repo: '' });
  await settle(); await settle();
  assert.ok(p.calls.includes('/front.json'));
  const a = p.film();
  assert.equal(a.tag, 'a');
  assert.equal(a.href, '/kiro-concerto/');
  const img = a.children.find((c) => c.tag === 'img');
  assert.ok(img, 'a picture in the link');
  assert.equal(img.src, '/kiro-concerto/poster.jpg');
  assert.equal((img.on.error || []).length, 1, 'one error handler on the picture');
  img.on.error[0]();
  const back = p.film();
  assert.notEqual(back.tag, 'a');
  assert.equal(back.id, 'film');
  assert.equal(back.className, 'film');
  assert.equal(back.textContent, 'The film is not in this copy of the site.');
  assert.ok(!p.all().some((n) => n.tag === 'a' || n.tag === 'img'), 'no link and no picture left');
  assert.equal(back.href, undefined);

  // with an empty film the card stays as it is
  const q = inlinePage({ film: '', poster: '', repo: '' });
  await settle(); await settle();
  assert.equal(q.film().tag, 'div');
  assert.equal(q.film().textContent, 'The film is on its way');
  assert.ok(!q.all().some((n) => n.tag === 'a' || n.tag === 'img'));
});

test('front page asks for no icon file and still has no external address', () => {
  const head = index.slice(0, index.indexOf('</head>'));
  assert.ok(head.includes('<link rel="icon" href="data:,">'));
  assert.ok(!/(src|href)="http/.test(index.split('href="https://github.com/quartz246/serenade-for-the-abandoned"').join('')));
});

test('front page: the spring gauge has a 1 px edge and is 10 px high', () => {
  const rule = /\.gauge \{([^}]*)\}/.exec(index)[1];
  assert.match(rule, /height: 10px/);
  // task 14: the edge takes the dim colour; the line colour did not show on the panel
  assert.match(rule, /border: 1px solid var\(--dim\)/);
});

// ---- Task 14: the legend says what "sim" is; the gauge and the camera words (R11, R12, R13) ----
const ROW_LEGEND = 'real: the board answers on the network. sim: a simulated board on this computer, running the real board program. not answering: it is quiet right now. not known: nobody could check.';

test('front page: the row legend has R11\'s new words, and the old sim words are gone', () => {
  const at = index.indexOf('<section class="svc" id="service">');
  const svc = index.slice(at, index.indexOf('</section>', at));
  assert.ok(svc.includes('<p class="legend">' + ROW_LEGEND + '</p>'));
  assert.equal(index.split(ROW_LEGEND).length - 1, 1, 'the legend once');
  assert.ok(!index.includes('only drawn on the screen'));
});

test('front page: the gauge edge is 1 px in the dim colour, 10 px high, with the amber fill', () => {
  const rules = index.match(/(^|\n)\.gauge \{[^}]*\}/g) || [];
  assert.equal(rules.length, 1, 'one .gauge rule');
  const rule = rules[0];
  assert.match(rule, /height: 10px/);
  assert.match(rule, /border: 1px solid var\(--dim\)/);
  assert.ok(!/var\(--line\)/.test(rule), 'no line colour on the gauge');
  assert.match(index, /\.gauge i \{[^}]*background: var\(--gold\)/);
  assert.match(index, /--gold:#e8c27a/);
});

test('front page: an empty #camMsg takes no room', () => {
  const m = /#camMsg:empty \{([^}]*)\}/.exec(index);
  assert.ok(m, 'a #camMsg:empty rule');
  const rule = m[1];
  const gone = /display: none/.test(rule) || (/min-height: 0/.test(rule) && /(^|[;\s])margin: 0(;|\s|$)/.test(rule));
  assert.ok(gone, 'display none, or no height and no margin');
  // the rest of the camera words keep their look
  assert.match(index, /#camMsg \{ color: var\(--dim\); font-size: 15px; min-height: 1\.55em; \}/);
});

// ---- Task 15: who starts a job, and what the concert job is (R10) ----
test('front page: the service paragraphs say the workshop starts the job and G1 to G6 can take the concert job', () => {
  const at = index.indexOf('<section class="svc" id="service">');
  assert.ok(at >= 0, 'the #service section');
  const svc = index.slice(at, index.indexOf('</section>', at));
  assert.ok(svc.includes('<p>' + SVC_P1 + '</p>'), 'the first paragraph, word for word');
  assert.ok(svc.includes('<p>' + SVC_P2 + '</p>'), 'the second paragraph, word for word');
  assert.ok(svc.indexOf(SVC_P1) < svc.indexOf(SVC_P2), 'in that order');
  assert.ok(svc.indexOf(SVC_P2) < svc.indexOf('id="boards"'), 'both before the row');
  assert.equal(index.split(SVC_P1).length - 1, 1, 'the first paragraph once');
  assert.equal(index.split(SVC_P2).length - 1, 1, 'the second paragraph once');
  assert.ok(!index.includes("Then Kiro builds and tests the program and starts it as that board's job."), 'the old first sentence is gone');
  assert.ok(!index.includes('The concert is one such job.'), 'the old concert sentence is gone');
});

// ---- Task 16: how it is built (R17, R7) ----
import { statSync } from 'node:fs';

const BUILT_LINES = [
  'G1 lights: a 150-LED strip.',
  'G2 heart: a motion sensor at the winding key (a VL53L0X distance sensor).',
  'G3 light: a light sensor by the candle (a second VL53L0X, read for its light).',
  'G4 voice: a speaker on its serial jack.',
  'G5 eyes: a camera in the room.',
  'G6 ears: a microphone in the room.',
  'G7 memory: its memory of past plays, and a webcam.',
];
const BUILT_WIRED = 'The strip, the two sensors, the speaker and the webcam are wired to their boards. The camera and the microphone are not: they reach their boards through the hub.';
const BUILT_KIRO = "How it connects to Kiro: each board has its own Kiro agent (g1 to g7). Through the organs MCP server an agent can use its own board's organ and no other board's, and Kiro Crew conducts the agents.";
const BUILT_PICS = [
  { src: '/build/img/3d-row.png', cap: 'Design render: the seven cases in a row behind the music box.' },
  { src: '/build/img/small/g1-lights-board-pins.jpg', cap: "A Galileo with the LED strip's wires marked: pin 11 is data, pin 13 is clock, and ground.", full: '/build/img/g1-lights-board-pins.png', png: 'web/mystery/build/img/g1-lights-board-pins.png' },
  { src: '/build/img/small/g2-heart.jpg', cap: "G2's motion sensor: a VL53L0X distance sensor at the winding key, on four wires.", full: '/build/img/g2-heart.png', png: 'web/mystery/build/img/g2-heart.png' },
];
const builtSection = () => {
  const at = index.indexOf('<section class="svc" id="built">');
  assert.ok(at >= 0, 'the #built section');
  const end = index.indexOf('</section>', at);
  assert.ok(end > at, '#built closes');
  return index.slice(at, end);
};
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? m[1] : null; };
const onDisk = (src) => join(ROOT, 'web/mystery', src);
// a JPEG's width and height, from the first start-of-frame marker in its bytes
function jpegSize(buf) {
  assert.ok(buf[0] === 0xff && buf[1] === 0xd8, 'JPEG bytes FF D8');
  let i = 2;
  while (i + 9 < buf.length) {
    assert.equal(buf[i], 0xff, 'a JPEG marker at ' + i);
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  assert.fail('no start-of-frame marker');
}
// a PNG's width and height, from its IHDR chunk
const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

test('#built sits after #service ends and before #work starts, with its heading', () => {
  const svc = index.indexOf('<section class="svc" id="service">');
  const svcEnd = index.indexOf('</section>', svc);
  const built = index.indexOf('<section class="svc" id="built">');
  const work = index.indexOf('<section class="svc" id="work">');
  assert.ok(svc >= 0 && svcEnd > svc && built >= 0 && work >= 0);
  assert.ok(built > svcEnd, '#built starts after #service ends');
  assert.ok(index.indexOf('</section>', built) < work, '#built ends before #work starts');
  assert.equal(index.split('id="built"').length - 1, 1);
  assert.match(builtSection(), /<h2>How it is built<\/h2>/);
});

test('#built: the seven lines in order, the two paragraphs and the three captions, word for word', () => {
  const b = builtSection();
  let at = -1;
  for (const line of BUILT_LINES) {
    const i = b.indexOf('<li>' + line + '</li>');
    assert.ok(i > at, 'list line missing or out of order: ' + line);
    at = i;
  }
  const ul = /<ul[^>]*>([\s\S]*?)<\/ul>/.exec(b);
  assert.ok(ul, 'a list');
  assert.equal((ul[1].match(/<li>/g) || []).length, 7, 'seven lines in the list');
  assert.ok(b.includes('<p>' + BUILT_WIRED + '</p>'), 'the wired paragraph');
  assert.ok(b.includes('<p>' + BUILT_KIRO + '</p>'), 'the Kiro paragraph');
  for (const p of BUILT_PICS) assert.ok(b.includes('<figcaption>' + p.cap + '</figcaption>'), 'caption: ' + p.cap);
  assert.equal((b.match(/<figure>/g) || []).length, 3, 'three figures');
  assert.equal((b.match(/<figcaption>/g) || []).length, 3, 'three captions');
});

test('#built: one link to /build/, styled as a button, after the six buttons; the in-page link to #built', () => {
  const b = builtSection();
  assert.equal(b.split('href="/build/"').length - 1, 1, 'exactly one href="/build/" in #built');
  assert.ok(b.includes('<a class="btn" href="/build/">All the build steps, wiring and parts</a>'));
  assert.ok(index.indexOf('href="/build/"', index.indexOf('<section class="svc" id="built">')) > index.indexOf('id="src"'));
  const jump = /<p class="jump">([\s\S]*?)<\/p>/.exec(index)[1];
  assert.ok(jump.includes('<a href="#built">How it is built</a>'));
  const w = jump.indexOf('href="#work"'), bu = jump.indexOf('href="#built"'), s = jump.indexOf('href="#service"');
  assert.ok(w >= 0 && w < bu && bu < s, 'the new link sits between the two that were there');
  // the two wiring pictures link to their full PNG
  for (const p of BUILT_PICS.slice(1)) {
    const re = new RegExp(`<a href="${p.full.replace(/[.\/]/g, '\\$&')}"><img[^>]*src="${p.src.replace(/[.\/]/g, '\\$&')}"`);
    assert.match(b, re, p.full);
  }
  // the focus ring covers the new links
  assert.match(index, /a:focus-visible, button:focus-visible \{ outline: 3px solid var\(--gold\)/);
});

test('#built: three img tags, lazy, with numeric width and height and an alt; the copies match their files', () => {
  const tags = builtSection().match(/<img\b[^>]*>/gi) || [];
  assert.deepEqual(tags.map((t) => attr(t, 'src')), BUILT_PICS.map((p) => p.src));
  for (const [i, t] of tags.entries()) {
    assert.equal(attr(t, 'loading'), 'lazy', t);
    assert.equal(attr(t, 'decoding'), 'async', t);
    assert.match(attr(t, 'width') || '', /^\d+$/, 'width ' + t);
    assert.match(attr(t, 'height') || '', /^\d+$/, 'height ' + t);
    assert.ok((attr(t, 'alt') || '').trim().length > 0, 'alt ' + t);
    const p = BUILT_PICS[i];
    const buf = readFileSync(onDisk(p.src));
    const size = p.png ? jpegSize(buf) : pngSize(buf);
    assert.equal(Number(attr(t, 'width')), size.width, 'width matches the file ' + p.src);
    assert.equal(Number(attr(t, 'height')), size.height, 'height matches the file ' + p.src);
    if (p.png) {
      const big = pngSize(readFileSync(join(ROOT, p.png)));
      const r = (size.width / size.height) / (big.width / big.height);
      assert.ok(Math.abs(r - 1) < 0.01, 'same proportions as its PNG within 1 %: ' + p.src);
    }
  }
});

test('the two copies are JPEGs under 400 000 bytes, and no img on the page loads a PNG over 500 000 bytes', () => {
  for (const p of BUILT_PICS.slice(1)) {
    const f = onDisk(p.src);
    assert.ok(existsSync(f), p.src);
    const buf = readFileSync(f);
    assert.ok(buf[0] === 0xff && buf[1] === 0xd8, 'starts with FF D8: ' + p.src);
    assert.ok(buf.length < 400000, p.src + ' is ' + buf.length + ' bytes');
  }
  for (const t of imgTags()) {
    const src = attr(t, 'src');
    assert.ok(src && src.startsWith('/build/img/'), 'img loads from /build/img/: ' + t);
    const f = onDisk(src);
    assert.ok(existsSync(f), 'the picture is there: ' + src);
    if (/\.png$/i.test(src)) assert.ok(statSync(f).size <= 500000, src + ' is ' + statSync(f).size + ' bytes');
  }
});

test('R17 outside the film test: the film card holds no img, and every img loads from /build/img/', () => {
  assert.ok(!/<img\b/i.test(filmCard()), 'the film card has an img tag');
  assert.ok(imgTags().length >= 3, 'the pictures of #built');
  assert.ok(imgTags().every((t) => /\ssrc="\/build\/img\//.test(t)), 'an img tag loads from outside /build/img/');
});

test('index.html does not use the word "phone", in any letter case', () => {
  // "microphone" is the owner's word and stays; the word "phone" on its own (or "phones") must not appear
  assert.ok(!/\bphones?\b/i.test(index), 'the page says phone');
});

test('#built: pictures never wider than the column, and the two wiring pictures side by side from 560 px', () => {
  assert.match(index, /\.svc figure img \{[^}]*width: 100%;[^}]*max-width: 100%;[^}]*height: auto;/);
  assert.match(index, /\.svc figure \{[^}]*margin: 0 0 14px;[^}]*min-width: 0;/);
  assert.match(index, /\.pics \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(index, /@media \(min-width: 560px\) \{ \.pics \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); \} \}/);
  const b = builtSection();
  const pics = b.slice(b.indexOf('<div class="pics">'));
  assert.ok(pics.indexOf(BUILT_PICS[1].src) > 0 && pics.indexOf(BUILT_PICS[2].src) > 0, 'both wiring pictures in .pics');
  assert.ok(b.indexOf(BUILT_PICS[0].src) < b.indexOf('<div class="pics">'), 'the render goes across, above them');
  // captions in the legend's dim small type, with at least 4.5:1 on the page and the panel
  assert.match(index, /\.svc figcaption \{ color: var\(--dim\); font-size: 14px;/);
  const hex = (n) => /--(\w+):(#[0-9a-f]{6})/g;
  const vars = Object.fromEntries([...index.matchAll(hex())].map((m) => [m[1], m[2]]));
  const lum = (c) => {
    const ch = [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const fg of ['dim', 'fg', 'teal', 'gold']) for (const bg of ['bg', 'panel']) {
    assert.ok(ratio(vars[fg], vars[bg]) >= 4.5, `${fg} on ${bg}: ${ratio(vars[fg], vars[bg]).toFixed(2)}`);
  }
});

test('no month-and-day date in the text a visitor reads (front, nav, build, kit)', () => {
  const DATE = /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?!\d)/;
  // the pattern itself: it catches the old forms and leaves a bare year alone
  for (const s of ['lit Dec 1', 'published Dec 4', 'measured, Dec 2 2026', 'on December 2']) assert.match(s, DATE, s);
  for (const s of ['Dec 2026', 'Intel 2013', 'May contain']) assert.doesNotMatch(s, DATE, s);
  // code comments are not visitor text
  const visible = (t) => t.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\w'"])\/\/[^\n]*/gm, '$1');
  for (const f of ['web/mystery/index.html', 'web/mystery/nav.js', 'web/mystery/build/index.html', 'web/mystery/kit/index.html']) {
    const lines = visible(read(f)).split('\n');
    const hits = lines.map((l, i) => [i + 1, l]).filter(([, l]) => DATE.test(l)).map(([n, l]) => `${f}:${n}: ${l.match(DATE)[0]}`);
    assert.deepEqual(hits, [], `visitor text still holds a date:\n${hits.join('\n')}`);
  }
});
