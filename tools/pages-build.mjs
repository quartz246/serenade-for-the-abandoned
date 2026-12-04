#!/usr/bin/env node
// Builds the Cloudflare Pages copy of the landing page, the copies of the serenade and wizard pages and the pages it
// links that work from static files (.kiro/specs/pages-host, R1 R5 R10 R13 R13a R14-R20).
//   node tools/pages-build.mjs [--src <dir>] [--out <dir>] [--site <dir>]
// Without --src the file list comes from git (tracked + untracked-not-ignored) in web/mystery; with --src, from a walk.
// Mirror mode: the real build (no --src), or a fixture with --site <dir> (extra pages copied as they are). In mirror mode
// /serenade/ and /wizard/ are the mirror's own pages (deploy/pages/serenade/, deploy/pages/wizard/), links to them stay
// local, the data is inlined and the landing copies get the mirror edits (R10).
// R14: no link goes to another host. /build/ and /play/ are copied with what they load; other pages are dropped.
// R20: /play/ keeps only the tracks made from our own waltz.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules } from '../server/heart.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MAX_BYTES = 25 * 1024 * 1024;   // Pages: 25 MiB per file
const MAX_FILES = 20000;              // Pages: 20,000 files
const ALLOW = new Set(['/heart/api/state', '/ears/api/job/boards', '/ears/api/job/frame']);   // served by the Function (R2)
const ENTRIES = ['index.html', 'front.js', 'nav.js'];   // parsed and rewritten; front.json is handled as JSON
const EVIDENCE = join(ROOT, 'docs/evidence');
// R13a: the evidence the mirror publishes, under undated names, cleaned of dates (the sources are never edited)
const SRC = { boards: 'wizard-boards-2026-12-04.json', job: 'wizard-job-2026-12-03.json', run: 'serenade-run-2026-12-03.jsonl', rack: 'rack-state-snapshot.json' };
const PUBLISH = { boards: 'wizard-boards.json', job: 'wizard-job.json', run: 'serenade-run.jsonl', rack: 'rack-state.json' };   // in evidence/
// R17: the film, embedded on top of the mirror's landing page
const FILM = { id: 'oVYKeWOa8Xs', url: 'https://youtu.be/oVYKeWOa8Xs' };
const FILM_HTML = '<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/' + FILM.id + '" title="Serenade for the Abandoned, the film" ' +
  'allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>\n' +
  '  <p class="watch"><a href="' + FILM.url + '">Watch on YouTube</a></p>\n';
const FILM_CSS = '.video { position: relative; width: 100%; aspect-ratio: 16 / 9; border: 1px solid var(--line); background: var(--panel); margin: 0 0 8px; overflow: hidden; }\n' +
  '.video iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }\n' +
  '.watch { margin: 0 0 20px; font-size: 16px; }\n.watch a, .do a { color: var(--teal); }\n';
// R10 R15 R17: the mirror's edits to the landing copies: [file, from, to, count]. Each must match `count` times ('+': at
// least once), or the build fails. `awake` is the snapshot's count of real boards (R15).
const mirrorEdits = (awake) => [
  ['index.html', '>Open the wizard</a>', '>Open the wizard preview</a>', 1],
  ['index.html', '<p class="legend">real: the board answers on the network. sim: a simulated board on this computer, running the real board program. not answering: it is quiet right now. not known: nobody could check.</p>',
    '<p class="legend">On this copy the board row is a snapshot of the seven boards, not live. real: the board answered on the network when the snapshot was taken.</p>', 1],
  ['index.html', '<h3>Jobs</h3>', '<h3>Jobs (snapshot)</h3>', 1],
  // R15: the live line, from the snapshot, and its script never shows a failure
  ['index.html', 'aria-live="polite">Checking the rack…</p>', 'aria-live="polite">' + awake + ' of 7 boards awake on the rack</p>', 1],
  ['index.html', "if (n === null) { live.className = 'live'; live.textContent = 'Rack status unavailable right now.'; return; }", 'if (n === null) return;', 1],
  ['index.html', "\n    if (n === 0) { live.className = 'live asleep'; live.textContent = 'The rack is off right now (boards off). Winding still works in the simulator.'; return; }", '', 1],
  ['index.html', "' of 7 boards answering on the rack'", "' of 7 boards awake on the rack'", 1],
  ['index.html', 'What the boards are doing right now', 'What the boards do', 2],
  ['index.html', 'Or tell the kit what you need and get a recipe for one board.', 'Or give a board a job in the <a href="/wizard/">wizard</a>.', 1],
  ['index.html', '<h3>What the boards are writing</h3>', '<h3>What the boards are writing</h3>\n    <p class="legend">Written by each board\'s Kiro agent in a real run.</p>', 1],
  ['index.html', "note: written by that board's agent for the next board. The agents think with Kiro; if a Kiro call fails, Claude writes that note, and when no model answers, as in a copy run offline, the hub uses a built-in line. ",
    "note: written by that board's Kiro agent for the next board. ", 1],
  // R17: the film first under the title (the film card is dropped before these edits run)
  ['index.html', '</h1>\n', '</h1>\n  ' + FILM_HTML, 1],
  ['index.html', '</style>', FILM_CSS + '</style>', 1],
  // R15: front.js reads the snapshot; its error-path words are neutral, its internal state names are not words
  ['front.js', "'Spring ' + pct + '%'", "(str(hubState.springWords) || 'Spring ' + pct + '%')", 1],
  ['front.js', "'Awake now: '", "'Awake: '", 1],
  ['front.js', "'All seven are asleep.'", "''", 1],
  ['front.js', "'The camera is not open to visitors.'", "''", 1],
  ['front.js', "'No camera frame right now.'", "''", 1],
  ['front.js', "var want = st.job === 'closed' ? 'closed' : st.job === 'down' ? 'down' : 'link';", "var want = 'link';   // R15: the mirror always links its wizard preview", 1],
  ['front.js', "p.textContent = want === 'closed' ? 'The wizard is closed to visitors right now.' : 'The wizard is not answering right now.';", "p.textContent = '';", 1],
  ['front.js', "el.hubmsg.textContent = down ? 'The hub is not answering right now.' : '';", "el.hubmsg.textContent = '';", 1],
  ['front.js', 'el.hubmsg.hidden = !down;', 'el.hubmsg.hidden = true;', 1],
  ['front.js', "'Jobs are not known right now.'", "'No jobs to show.'", 1],
  ['front.js', "'No board has a job right now.'", "'No board has a job in this snapshot.'", 1],
  ['front.js', "'closed'", "'shut'", '+'],
  ['front.js', "'not answering'", "'quiet'", '+'],
  // owner, Dec 4: the home page of the mirror does not show the boards' status, jobs and notes
  ['index.html', '<a href="#work">What the boards do</a> · ', '', 1],
  ['index.html', '<section class="svc" id="work">', '<section class="svc" id="work" hidden style="display:none">', 1],
  // owner, Dec 4: nor the awake line, the jump links and the intro line
  ['index.html', '</style>', '#live, .jump, .do, #built { display: none; }\n' +
    // owner, Dec 4: the home page fits one screen: the film left, the words and the buttons right
    '@media (min-width: 1000px) {\n' +
    '  main { max-width: 1240px; display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); column-gap: 36px; align-items: start; }\n' +
    '  main > .kicker, main > h1 { grid-column: 1 / -1; }\n' +
    '  main > .kicker { margin-top: 18px; }\n' +
    '  main > h1 { margin-bottom: 14px; }\n' +
    '  main > .video { grid-column: 1; grid-row: 3 / span 3; margin: 0 0 8px; }\n' +
    '  main > .watch { grid-column: 2; grid-row: 6; margin: 10px 0 0; }\n' +
    '  main > .tag { grid-column: 2; grid-row: 3; font-size: 21px; margin: 0 0 12px; }\n' +
    '  main > .why { grid-column: 2; grid-row: 4; font-size: 16px; margin: 0 0 16px; }\n' +
    '  main > .btns { grid-column: 2; grid-row: 5; gap: 8px; }\n' +
    '  .btn { min-height: 46px; padding: 9px 14px; font-size: 17px; }\n' +
    '  body { padding-bottom: 16px; }\n' +
    '}\n</style>', 1],  // owner, Dec 4: a "Give a board a job" button with the others, and no wizard block under them
  ['index.html', '    <li><a class="btn" href="/build/">Build one</a></li>\n', '    <li><a class="btn" href="/wizard/">Give a board a job</a></li>\n    <li><a class="btn" href="/build/">Build one</a></li>\n', 1],
  ['index.html', '<section class="svc" id="service">', '<section class="svc" id="service" hidden style="display:none">', 1],  ['index.html', '    <li><a class="btn" href="/build/">Build one</a></li>\n', '    <li><a class="btn" href="/kiro-concerto/">Kiro Concerto</a></li>\n    <li><a class="btn" href="/build/">Build one</a></li>\n', 1],
];
// R15: words on copied pages (applied wherever they are; the forbidden-words check catches what is left)
const COPY_EDITS = [
  ['build/index.html', 'They fall asleep in reverse as the spring runs down.', 'They go back to sleep in reverse as the spring runs down.'],
  ['build/index.html', "'kit runs in simulator'", "'kit runs with no hardware'"],
  ['build/index.html', 'runs end to end in a simulator with no hardware, so anyone can try it', 'runs end to end on simulated boards with no hardware, so anyone can try it'],
];
// R20: every file in web/mystery/play/ made from the real music box (THIRD_PARTY.md §5.2; its tune is not identified, so
// its copyright is not cleared). Never copied; the build fails if a name is left in a written file or a path a script
// builds. /play/ keeps only the tracks made from our own waltz (§5.1).
const BOX_FILES = ['box.wav', 'call-and-answer.wav', 'eyes.wav', 'heart.wav', 'light.wav', 'lights.wav', 'voice.wav', 'together.wav',
  'boards-hum-your-box.mp3', 'hum-along-along.mp3', 'hum-along-4min-along.mp3', 'concert-3min-along.mp3', 'crew-concert-along.mp3',
  'hum-along-choir.mp3', 'hum-along-4min-choir.mp3', 'crew-concert-choir.mp3', 'concert-3min-choir.mp3', 'crew-concert.json',
  'index.html.bak-loop'];
const OWN_TRACKS = ['waltz-steady.mp3', 'boards-hum-together.mp3', 'boards-dreaming.mp3', 'crew-concert-waltz-along.mp3', 'crew-concert-waltz-choir.mp3', 'crew-concert-waltz.json'];
const BOX_SET = new Set(BOX_FILES);
const BOX_RE = new RegExp('(?<![\\w.-])(?:' + BOX_FILES.map((f) => f.replace(/[.]/g, '\\.')).join('|') + ')(?![\\w-]|\\.\\w)', 'g');
const isBoxFile = (rel) => rel !== null && BOX_SET.has(posix(rel).split('/').pop());
// R20: words about the box recording that no visitor may read (case-insensitive)
const BOX_WORDS = /\bmusic box recording\b|\byour (?:music )?box\b|\byour recording\b|\bbox's (?:tune|melody|notes)\b|\baudio\.m4a\b|\bMusicGen\b/gi;
// R20: the copied /play/ pages read naturally without the box's tracks (real build; exact, or the build fails). The cards
// that play an excluded file are dropped by dropBoxCards in every build.
const BOX_EDITS = {
  'play/index.html': [
    ['<p class="s">The music box recording, then each board\'s part. MusicGen-Melody followed the box\'s melody; Kiro chose each board\'s voice.</p>',
      '<p class="s">Our own A-minor waltz, on a music box made in code, with the seven boards humming along.</p>', 1],
    ['<i>The same crew run on video 3\'s waltz (A minor):', '<i>A Kiro Crew run on video 3\'s waltz (A minor):', 1],
    { span: ['<div id="parts"></div>', ".join('')</script>"], to: '</div>', what: 'nothing (the parts were made from the box recording)' },
    // the concerts visitors made on /serenade/ (owner, Dec 4: "these get saved, and can be played from hear them")
    ['with the seven boards humming along.</p>\n', 'with the seven boards humming along.</p>\n' + readFileSync(join(ROOT, 'deploy/pages/play/made.html'), 'utf8'), 1],
  ],
  'play/concert/index.html': [
    ["get('c') || 'crew-concert'", "get('c') || 'crew-concert-waltz'", 1],
    ["stretches of the box's tune", 'stretches of the waltz', 1],
    ["The box's tune was heard by an ML model (basic-pitch).", 'The waltz was heard by an ML model (basic-pitch).', 1],
  ],
};
// R15: failure words about the rack that no visitor may read on the mirror (case-insensitive; "off" as a word)
const FORBIDDEN = ['unavailable', 'asleep', 'off', 'not answering', 'offline', 'closed', 'simulator', 'rack is off', 'right now', 'hub is not answering', 'if a Kiro call fails'];
const FORBIDDEN_RE = new RegExp('\\b(?:' + FORBIDDEN.slice().sort((a, b) => b.length - a.length).map((w) => w.replace(/ /g, '\\s+')).join('|') + ')\\b', 'gi');
// R13: dated words on the landing copies, replaced wherever they are (zero matches is fine: the sources may have none).
const DATE_EDITS = [
  ['The film arrives Dec 4', 'The film is coming soon.'],
  ['Source code (published Dec 4)', 'Source code (coming soon)'],
];
// R14: the source-code button while front.json has no repo (applied like DATE_EDITS).
const SOURCE_EDITS = [['Source code (not published yet)', 'Source code (coming soon)']];
const TEXT_EDITS = DATE_EDITS.concat(SOURCE_EDITS);

// ---- The mirror's own pages: /serenade/ and /wizard/ (the sources are read, never written) ----
// Each is a page of its own under deploy/pages/<name>/, taken as it is, then rewritten and filled like a landing file.
// The files that sit beside its index.html go with it (the serenade's recorded concert runs and its live.json).
// An entry may instead be a copy of a real page with exact edits: {out, src, edits: () => [[from, to, count] | {span, to, what}]}.
const PAGE_COPIES = [
  // the serenade: the concert as it plays now (owner, Dec 4). Live from the room when the concert gateway answers,
  // else a recorded run of the same engine (deploy/pages/serenade/runs/). It keeps the real page's look and its ids.
  { out: 'serenade/index.html', page: 'deploy/pages/serenade/index.html' },
  // the wizard: a step-by-step preview page of its own (deploy/pages/wizard/index.html), not a copy of the real one
  { out: 'wizard/index.html', page: 'deploy/pages/wizard/index.html' },
  // the film, both cuts (subtitles, voice), 720p copies under the 25 MiB limit (owner, Dec 4)
  { out: 'kiro-concerto/index.html', page: 'deploy/pages/kiro-concerto/index.html' },
];
const short = (s) => JSON.stringify(s.length > 90 ? s.slice(0, 87) + '…' : s);
function applyEdits(file, text, list, log, from) {
  log.push(file + ': a copy of ' + from + ' with ' + list.length + ' edits');
  for (const e of list) {
    if (!Array.isArray(e)) {
      const [a, b] = e.span, i = text.indexOf(a), j = i < 0 ? -1 : text.indexOf(b, i);
      if (i < 0 || text.indexOf(a, i + 1) >= 0 || j < 0 || text.indexOf(b, j + 1) >= 0) die('copy edit: the span ' + short(a.trim()) + ' to ' + short(b.trim()) + ' is not in ' + from + ' once');
      text = text.slice(0, i) + e.to + text.slice(j + b.length);
      log.push(file + ':   ' + short(a.trim()) + ' to ' + short(b.trim()) + ' -> ' + e.what);
      continue;
    }
    const [f, to, count] = e, n = text.split(f).length - 1;
    if (n !== count) die('copy edit: ' + short(f) + ' is in ' + from + ' ' + n + ' times, not ' + count);
    text = text.split(f).join(to);
    log.push(file + ':   ' + short(f) + ' -> ' + short(to) + (n > 1 ? ' (' + n + ' times)' : ''));
  }
  return text;
}

// ---- R14: the pages the landing links to ----
// Copied with every file they load or link (static references and the paths their scripts build). /kiro/ is not here: it
// polls data.json and runs/ (written by tools/kiro-index.mjs, ignored by git), and every run it shows carries its start
// date (R13). /kit/ needs the rack. Their buttons and nav entries are dropped from the copies.
const COPY_PAGES = ['build', 'play'];
const REL_EXT = 'png|jpe?g|gif|svg|webp|ico|stl|mp3|wav|ogg|m4a|mp4|webm|json|jsonl|js|mjs|cjs|css|woff2?|ttf|txt|pdf|html?';
// The paths the copied pages' scripts build at runtime, read from those scripts (design: "Runtime paths").
// Each rule: the entry, the template text it stands for, and the paths (relative to the entry's folder).
const boardsOf = (t) => [...t.matchAll(/\{\s*g\s*:\s*'(G\d)'\s*,\s*organ\s*:\s*'([A-Za-z]+)'/g)].map((m) => [m[1], m[2]]);
const RUNTIME = [
  { file: 'build/index.html', template: 'img/3d-case-${b.g}.png', paths: (t) => boardsOf(t).map(([g]) => 'img/3d-case-' + g + '.png') },
  { file: 'build/index.html', template: 'img/3d-explode-${b.g}.png', paths: (t) => boardsOf(t).map(([g]) => 'img/3d-explode-' + g + '.png') },
  { file: 'build/index.html', template: 'stl/lid-${b.g}-${b.organ.toLowerCase()}.stl', paths: (t) => boardsOf(t).map(([g, o]) => 'stl/lid-' + g + '-' + o.toLowerCase() + '.stl') },
  { file: 'build/viewer.js', template: "'stl/' + name + '.stl'",
    paths: (t) => [...t.matchAll(/\bpart\('([a-z0-9-]+)'/g)].map((m) => m[1]).concat(boardsOf(t).map(([g, o]) => 'lid-' + g + '-' + o)).map((n) => 'stl/' + n + '.stl') },
  { file: 'play/index.html', template: "'+k+'.wav", paths: (t) => { const m = /const v=\{([^}]*)\}/.exec(t); return m ? [...m[1].matchAll(/"([a-z0-9-]+)":/g)].map((x) => x[1] + '.wav') : []; } },
  { file: 'play/concert/index.html', template: '../${name}-${m}.mp3', paths: (t, q) => concertNames(t, q).flatMap((n) => [...t.matchAll(/setSrc\('([a-z]+)'\)/g)].map((m) => '../' + n + '-' + m[1] + '.mp3')) },
  { file: 'play/concert/index.html', template: '../${name}.json', paths: (t, q) => concertNames(t, q).map((n) => '../' + n + '.json') },
];
function concertNames(t, q) {
  const d = /get\('c'\)\s*\|\|\s*'([a-z0-9-]+)'/.exec(t);
  return [...new Set((d ? [d[1]] : []).concat(q('c')))];
}
// Files a copy page asks for under another name. The build page's Files list names G3's lid after its organ (light);
// the model file keeps its old name (pulse). Used only while the source has no file of that name.
const ALIASES = [['build/stl/lid-G3-light.stl', 'build/stl/lid-G3-pulse.stl']];

// ---- R13: the "dates left" check, on the text a visitor can read ----
const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DATE_RE = new RegExp('\\b' + MONTH + '\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+' + MONTH + '\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b', 'g');
// String and template literals of a script, skipping comments. Regex literals are not parsed (a quote in one could
// shift the scan; none of the copied scripts has one today).
function jsStrings(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { const n = src.indexOf('\n', i); i = n < 0 ? src.length : n; continue; }
    if (c === '/' && src[i + 1] === '*') { const n = src.indexOf('*/', i + 2); i = n < 0 ? src.length : n + 1; continue; }
    if (c !== '"' && c !== "'" && c !== '`') continue;
    let j = i + 1, s = '';
    for (; j < src.length && src[j] !== c; j++) {
      if (src[j] === '\\') { s += src[j + 1] || ''; j++; } else if (src[j] === '\n' && c !== '`') break; else s += src[j];
    }
    out.push(s); i = j;
  }
  return out;
}
const decode = (t) => t.replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
function visibleStrings(file, text) {
  if (/\.json$/i.test(file)) {
    const out = [];
    const walkJ = (v) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walkJ(v[k]); };
    try { walkJ(JSON.parse(text)); } catch { out.push(text); }
    return out;
  }
  if (/\.m?js$/i.test(file)) return jsStrings(text);
  if (!/\.html?$/i.test(file)) return [];
  const out = [];
  let t = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ');
  t = t.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (m, attrs, body) => {
    if (!/type\s*=\s*["']?application\/(?:ld\+)?json/i.test(attrs)) out.push(...jsStrings(body));   // the preview data is data
    return ' ';
  });
  t = t.replace(/<[a-z][^>]*>/gi, (tag) => {
    for (const m of tag.matchAll(/\s(alt|title|aria-label|placeholder|content)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) out.push(decode(m[2] ?? m[3]));
    return ' ';
  }).replace(/<\/[^>]*>/g, ' ');
  out.push(decode(t).replace(/\s+/g, ' '));
  return out;
}
function datesLeft(file, text) {
  const found = [];
  for (const s of visibleStrings(file, text)) {
    for (const m of s.matchAll(DATE_RE)) {
      const ctx = s.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
      found.push(file + ': ' + JSON.stringify(m[0]) + ' in ' + JSON.stringify(ctx));
    }
  }
  return found;
}

// the inlined data of a copied page (R18 R19): shown on the page, and data like evidence/
const PREVIEW_DATA = /<script type="application\/json" id="preview-data"[^>]*>([\s\S]*?)<\/script>/gi;
// R13a: dates in a file name or in the raw text of a data file. Numbers alone (epoch ms) never match.
const DATA_DATE = [new RegExp(DATE_RE.source, 'g'), /\b\d{8}T\d{4,6}Z?\b/g, /December/gi];
function dataDatesLeft(where, text) {
  const found = [];
  for (const re of DATA_DATE) for (const m of text.matchAll(re)) {
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
    found.push(where + ': ' + JSON.stringify(m[0]) + ' in ' + JSON.stringify(ctx));
  }
  return found;
}
// R15: the visitor text of one written file (the R13 scan; .jsonl by line; the Function's string literals)
function visitorText(file, text) {
  if (/\.jsonl$/i.test(file)) return text.split('\n');
  const out = visibleStrings(file, text);
  if (/\.html?$/i.test(file)) {   // the inlined preview data is shown on the page
    for (const m of text.matchAll(PREVIEW_DATA)) out.push(...visibleStrings('data.json', m[1]));
  }
  return out;
}
function forbiddenLeft(file, text) {
  const found = [];
  for (const s of visitorText(file, text)) {
    for (const m of s.matchAll(FORBIDDEN_RE)) {
      const ctx = s.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
      found.push(file + ': ' + JSON.stringify(m[0]) + ' in ' + JSON.stringify(ctx));
    }
  }
  return found;
}

function die(msg, code) { console.error('pages-build: ' + msg); process.exit(code || 1); }

function args(argv) {
  const o = { src: null, out: join(ROOT, 'dist/pages'), site: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k !== '--src' && k !== '--out' && k !== '--site') die('unknown flag ' + JSON.stringify(k) + (k === '--link-base' ? ' (R14: no link goes to another host)' : ''), 2);
    if (v === undefined || v.startsWith('--')) die(k + ' needs a value', 2);
    if (k === '--src') o.src = resolve(v);
    if (k === '--out') o.out = resolve(v);
    if (k === '--site') o.site = resolve(v);
    i++;
  }
  o.mirror = !o.src || !!o.site;   // R18: the copies need no site dir
  return o;
}

const posix = (p) => p.split(sep).join('/');

function walk(dir, base, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.add(posix(relative(base, p)));
  }
  return out;
}

function listFiles(src, fromGit) {
  let files;
  if (fromGit) {
    const raw = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: src, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    files = new Set(raw.split('\0').filter(Boolean));
    files.add('front.json');   // R1: even if git does not track it
  } else files = walk(src, src, new Set());
  for (const f of [...files]) { try { if (!statSync(join(src, f)).isFile()) files.delete(f); } catch { files.delete(f); } }
  return files;
}

// A site path ("/x/y.png?q#h") to a relative file path ("x/y.png"); a folder means its index.html. Null if it climbs out.
function toRel(path) {
  let p = path.split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { return null; }
  if (p.endsWith('/')) p += 'index.html';
  p = p.replace(/^\/+/, '');
  if (p.split('/').some((s) => s === '..' || s === '.')) return null;
  return p;
}

const pathOf = (v) => v.split(/[?#]/)[0];
const isApi = (p) => /\/api(\/|$)/.test(p) || /\/ws$/.test(p);
const isAsset = (p) => { const e = extname(p.split('/').pop() || '').toLowerCase(); return e !== '' && e !== '.html' && e !== '.htm'; };

// Every same-origin path in a text: quoted strings (HTML attributes, JS literals) and CSS url(...). Returns [{start, end, value}].
function refs(text) {
  const found = new Map();
  const q = /(["'])(\/(?![/\\])[^"'\s<>()\\]*)\1/g;
  for (let m; (m = q.exec(text));) found.set(m.index + 1, { start: m.index + 1, end: m.index + 1 + m[2].length, value: m[2] });
  const u = /url\(\s*(["']?)(\/(?![/\\])[^"')\s\\]*)\1\s*\)/g;
  for (let m; (m = u.exec(text));) {
    const start = m.index + m[0].indexOf(m[2], 4);
    if (!found.has(start)) found.set(start, { start, end: start + m[2].length, value: m[2] });
  }
  return [...found.values()].sort((a, b) => a.start - b.start);
}

// R14: relative references in a copied page: quoted relative file paths with a known extension, and relative folder hrefs.
const REL_FILE = new RegExp('(["\'])((?:\\.{1,2}/)*(?:[\\w-]+/)*[\\w.-]*\\w\\.(?:' + REL_EXT + '))([?#][^"\'\\s<>]*)?\\1', 'g');
const REL_DIR = /\bhref\s*=\s*(["'])((?:\.{1,2}\/)*(?:[\w-]+\/)+)([?#][^"'\s<>]*)?\1/g;
function relRefs(text) {
  const out = [];
  for (const re of [REL_FILE, REL_DIR]) for (const m of text.matchAll(re)) out.push({ path: m[2], query: m[3] || '' });
  return out;
}
// A relative path from an entry ("play/index.html" + "concert/") to a file path ("play/concert/index.html"); null if it climbs out.
function resolveRel(entry, path) {
  let p = path;
  if (p.endsWith('/')) p += 'index.html';
  const parts = posix(dirname(entry)).split('/').filter((x) => x && x !== '.');
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(s);
  }
  return parts.join('/');
}
// Paths a script builds: a ${...} template or a 'a' + x + '.ext' concatenation that ends in a known extension.
const TEMPLATED = [
  new RegExp('[\\w./-]*\\$\\{[^}`]*\\}[\\w./${}()-]*\\.(?:' + REL_EXT + ')\\b', 'g'),
  new RegExp('[\\w./-]*\'\\s*\\+\\s*[\\w$.()[\\]]+\\s*\\+\\s*\'[\\w./-]*\\.(?:' + REL_EXT + ')\\b', 'g'),
];
const templatedPaths = (text) => TEMPLATED.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));

// R14: "viaboxwarehouse" anywhere in a written file, as file:line.
function viaboxIn(file, buf) {
  const found = [], needle = /viaboxwarehouse/i;
  if (!needle.test(buf.toString('latin1'))) return found;
  const text = /\.(html?|m?js|cjs|css|json|jsonl|txt|md|svg)$/i.test(file) || file === '_headers';
  const lines = buf.toString(text ? 'utf8' : 'latin1').split('\n');
  for (let i = 0; i < lines.length; i++) if (needle.test(lines[i])) found.push(file + ':' + (i + 1) + (text ? ': ' + lines[i].trim().slice(0, 160) : ' (binary)'));
  return found;
}

// ---- R8 R9 R13a R15: the data the previews and the Function hold, every text taken from docs/evidence ----
function readJson(f) { return JSON.parse(readFileSync(join(EVIDENCE, f), 'utf8')); }
// R13a: a compact ISO date-time inside a name ("7-20261204T041629Z-describe…" -> "7-describe…"), in every string value
const STAMP = /-?\b\d{8}T\d{4,6}Z?\b/g;
const unstamp = (v) => typeof v === 'string' ? v.replace(STAMP, '') : Array.isArray(v) ? v.map(unstamp)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unstamp(x)])) : v;
function readRun() {
  return readFileSync(join(EVIDENCE, SRC.run), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
    .map(({ at, ...e }) => e);   // R13a: no page orders by `at` (the run is in order), so the copy has none
}
function evidence() {
  const rules = loadRules();
  const run = readRun();
  const { recorded, ...job } = readJson(SRC.job);   // R13a: `recorded` names the day and the clock
  return { rules, run, boards: unstamp(readJson(SRC.boards)), job: unstamp(job), rack: rackState(rules, run) };
}
// R15: the state /heart/api/state answers on the mirror: the rack snapshot (boards, plays, snapshot kept as they are),
// with what the landing page needs to draw it, from the steering file and the recorded run.
function rackState(rules, run) {
  const snap = readJson(SRC.rack);
  if (!snap || typeof snap.boards !== 'object' || !snap.boards) die(SRC.rack + ' has no boards');
  for (const o of Array.isArray(snap.organs) ? snap.organs : []) {
    const r = rules.organs.find((x) => x.board === o.board);
    if (!r || r.organ !== o.organ) die(SRC.rack + ': board ' + o.board + ' is ' + o.organ + ', the steering file says ' + (r ? r.organ : 'no organ'));
  }
  const real = (n) => { const b = snap.boards[String(n)]; return !!(b && b.real === true); };
  const said = (n) => { const o = Array.isArray(snap.organs) ? snap.organs.find((x) => x && x.board === n) : null; return o && typeof o.alive === 'boolean' ? o.alive : null; };
  const organs = rules.organs.map((o) => ({ board: o.board, organ: o.organ, color: o.color, alive: said(o.board) ?? real(o.board), real: real(o.board) }));
  const chain = rules.organs.slice().sort((a, b) => a.dieAt - b.dieAt).map((o) => o.organ);
  const log = chain.map((name) => {
    const e = run.find((x) => x.kind === 'note' && x.from === name && typeof x.text === 'string' && x.text);
    if (!e) die('the run has no note from ' + name);
    return { from: name, kind: 'note', text: e.text };
  });
  const full = run.find((x) => x.kind === 'full' && typeof x.text === 'string');
  if (full) log.push({ from: null, kind: 'full', text: full.text });
  const out = Object.assign({}, snap, { organs, chain, log });
  if (typeof snap.spring === 'number' && isFinite(snap.spring)) out.spring = Math.max(0, Math.min(1, snap.spring));
  else {
    // no spring in the snapshot: the rules' bound. A board is awake only above its sleep level (dieAt).
    const up = rules.organs.filter((o) => organs.find((x) => x.organ === o.organ).alive);
    const bound = up.length ? Math.max(...up.map((o) => o.dieAt)) : 0;
    out.spring = up.length ? Math.max(bound, 0.01) : 0;
    if (up.length) out.springWords = 'Spring above ' + Math.round(bound * 100) + '%';
  }
  return out;
}
function serenadeData(ev) {
  const { rules, run } = ev;
  const line = (e) => ({ text: e.text });
  const notes = {}, sleep = {}, fixed = {};
  for (const o of rules.organs) notes[o.organ] = [];
  for (const e of run) {
    if (typeof e.text !== 'string' || !e.text) continue;
    if (e.kind === 'note' && notes[e.from]) notes[e.from].push(line(e));
    else if (e.kind === 'sleep' && notes[e.from] && !sleep[e.from]) sleep[e.from] = line(e);
    else if (['full', 'low', 'zero', 'anyone'].includes(e.kind) && !fixed[e.kind]) fixed[e.kind] = Object.assign({ from: e.from }, line(e));
  }
  for (const o of rules.organs) if (!notes[o.organ].length) die('the run has no note from ' + o.organ);
  for (const k of ['full', 'low', 'zero', 'anyone']) if (!fixed[k]) die('the run has no "' + k + '" line');
  return {
    source: '/evidence/' + PUBLISH.run,
    organs: rules.organs.map(({ board, organ, color, dieAt, timbre }) => ({ board, organ, color, dieAt, timbre })),
    rules: { runDownSeconds: rules.runDownSeconds, halfTurn: rules.halfTurn, hysteresis: rules.hysteresis, lowAt: rules.lowAt, wakeGapSeconds: rules.wakeGapSeconds },
    lines: Object.assign({ notes, sleep }, fixed),
    real: ev.rack.organs.filter((o) => o.real).map((o) => o.board),   // R18: the boards real in the rack snapshot
  };
}
let EV = null;
const ev = () => EV || (EV = evidence());
function previewData(kind) {
  if (kind === 'wizard') return { snapshot: ev().boards, job: ev().job };
  if (kind === 'serenade') return serenadeData(ev());
  die('unknown preview data ' + JSON.stringify(kind));
}
const DATA_TAG = /(<script type="application\/json" id="preview-data" data-preview="([a-z]+)">)(<\/script>)/;
function fillData(file, text) {
  const m = DATA_TAG.exec(text);
  if (!m) return text;
  const json = JSON.stringify(previewData(m[2])).replace(/</g, '\\u003c');
  return text.slice(0, m.index) + m[1] + json + m[3] + text.slice(m.index + m[0].length);
}

function build(o) {
  const fromGit = !o.src;
  const src = o.src || join(ROOT, 'web/mystery');
  const out = o.out;
  if (!existsSync(join(src, 'index.html'))) die('no index.html in ' + src);
  const holds = (a, b) => (b + sep).startsWith(a.replace(/[\\/]+$/, '') + sep);   // a is b or a folder above b
  if (holds(out, src) || holds(out, ROOT) || holds(src, out)) die('refusing to wipe ' + out);
  if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, 'index.html'))) die('refusing to wipe ' + out + ': not empty and not an earlier build');

  const files = listFiles(src, fromGit);
  const copy = new Set(), skipped = new Map(), rewritten = [], seenRewrite = new Set(), edits = [];
  const site = o.site, mirror = !!o.mirror;
  if (site && !existsSync(site)) die('no site dir ' + site);
  const siteFiles = site ? walk(site, site, new Set()) : new Set();
  const extra = new Set(siteFiles);                                   // files the out dir gets besides the landing page's
  if (mirror) for (const f of Object.values(PUBLISH)) extra.add('evidence/' + f);
  const pages = new Set(siteFiles);                                   // the pages the mirror serves itself
  if (mirror) for (const c of PAGE_COPIES) pages.add(c.out);          // R18 R19
  const rack = mirror ? ev().rack : null;                             // R15
  const awake = rack ? Object.keys(rack.boards).filter((k) => rack.boards[k] && rack.boards[k].real === true).length : 0;
  // a page link whose folder is a preview stays on the mirror, with its trailing slash
  const localPage = (p) => { const d = p.replace(/\/+$/, ''); return d && pages.has(d.replace(/^\/+/, '') + '/index.html') ? d + '/' : null; };
  // R14: a page copied with what it loads, when its index.html is in the file list
  const copyPage = (p) => { const d = p.replace(/^\/+|\/+$/g, ''); return COPY_PAGES.includes(d) && files.has(d + '/index.html') ? '/' + d + '/' : null; };
  const queue = [], queued = new Set(), queries = new Map();          // copy-page entries, and the ?query each was linked with
  const enqueue = (rel, query) => {
    if (query && query[0] === '?') { if (!queries.has(rel)) queries.set(rel, []); queries.get(rel).push(new URLSearchParams(query.slice(1).split('#')[0])); }
    if (!queued.has(rel)) { queued.add(rel); queue.push(rel); }
  };

  function sizeOk(rel) {
    const n = statSync(join(src, rel)).size;
    if (n > MAX_BYTES) { skipped.set(rel, n); return false; }
    return true;
  }
  // What to do with one reference: 'keep' (left as it is) or a new value. R14: never another host.
  function decide(value) {
    const p = pathOf(value);
    if (p === '/' || p === '/index.html' || ALLOW.has(p) || isApi(p)) return 'keep';   // the page itself, the Function, or (broken) API
    if (isAsset(p)) {
      const rel = toRel(p);
      if (rel === null || extra.has(rel)) return 'keep';           // a preview's own file, or the evidence
      if (isBoxFile(rel)) return 'keep';                           // R20: never copied; the box check lists the reference
      if (files.has(rel) && sizeOk(rel)) copy.add(rel);
      return 'keep';                                               // not copied (ignored by git, too big, missing): shows up as broken
    }
    const lp = localPage(p) || copyPage(p);
    if (!lp) return 'keep';                                        // a page that needs the rack: dropped from the copies, else broken
    if (!localPage(p)) enqueue(lp.slice(1) + 'index.html', value.slice(p.length));
    return lp === p ? 'keep' : lp + value.slice(p.length);         // a preview (R10) or a copied page (R14) on the mirror
  }
  function note(file, from, to) {
    const k = file + '\0' + from;
    if (seenRewrite.has(k)) return;
    seenRewrite.add(k); rewritten.push(file + ': ' + from + ' -> ' + to);
  }
  function rewriteText(file, text) {
    let res = '', at = 0;
    for (const r of refs(text)) {
      const d = decide(r.value);
      if (d === 'keep') continue;
      res += text.slice(at, r.start) + d; at = r.end; note(file, r.value, d);
    }
    return res + text.slice(at);
  }
  function rewriteJson(file, v) {
    if (typeof v === 'string') {
      if (!/^\/(?![/\\])/.test(v)) return v;
      const d = decide(v);
      if (d === 'keep') return v;
      note(file, v, d); return d;
    }
    if (Array.isArray(v)) return v.map((x) => rewriteJson(file, x));
    if (v && typeof v === 'object') { const r = {}; for (const k of Object.keys(v)) r[k] = rewriteJson(file, v[k]); return r; }
    return v;
  }
  // R14: a link to the tunnel counts as the same path here; a page link that is not on the mirror is "dropped".
  const onTunnel = (h) => { const m = /^https?:\/\/(?:[\w-]+\.)*viaboxwarehouse\.com(\/[^"'\s]*)?$/i.exec(h); return m ? (m[1] || '/') : null; };
  const isDropped = (h) => {
    const p = pathOf(h);
    if (!/^\/(?![/\\])/.test(p) || p === '/' || p === '/index.html' || ALLOW.has(p) || isApi(p) || isAsset(p)) return false;
    return !localPage(p) && !copyPage(p);
  };
  function delink(file, text, copied) {
    // the landing's buttons and the nav's entries to dropped pages go, with their line
    text = text.replace(/[ \t]*<li>\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>[^<]*<\/a>\s*<\/li>[ \t]*\r?\n?/g, (m, h) => {
      if (!isDropped((copied && onTunnel(h)) || h)) return m;
      edits.push(file + ': dropped the button to ' + h); return '';
    });
    text = text.replace(/\[\s*'([^'\n]*)'\s*,\s*'([^'\n]+)'\s*\]\s*,\s*/g, (m, w, h) => {
      if (!isDropped((copied && onTunnel(h)) || h)) return m;
      edits.push(file + ': dropped the nav entry ' + JSON.stringify(w) + ' to ' + h); return '';
    });
    // any other link to the tunnel or to a dropped page: the mirror's own copy or preview, or plain text
    return text.replace(/<a\b([^>]*?)\shref="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/gi, (m, pre, h, post, inner) => {
      const p = copied ? onTunnel(h) : null;               // a tunnel link in a landing source is left, and fails the R14 check
      if (p === null && !isDropped(h)) return m;
      let to = null;
      if (p !== null) { const q = pathOf(p); if (q === '/' || localPage(q) || copyPage(q)) { const d = decide(p); to = d === 'keep' ? p : d; } }
      if (to) { edits.push(file + ': ' + h + ' -> ' + to); return '<a' + pre + ' href="' + to + '"' + post + '>' + inner + '</a>'; }
      edits.push(file + ': ' + h + ' -> plain text'); return inner;
    });
  }

  // R1: wipe, then write the entries (rewritten copies) and the assets they load
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const written = [], writtenSet = new Set();
  const put = (rel, text) => { mkdirSync(dirname(join(out, rel)), { recursive: true }); writeFileSync(join(out, rel), text); written.push(rel); writtenSet.add(rel); };
  const mirrorEdit = (file, text) => {
    for (const [f, from, to, count] of mirrorEdits(awake)) {
      if (f !== file) continue;
      const n = text.split(from).length - 1;
      if (count === '+' ? n < 1 : n !== count) die('mirror edit: ' + JSON.stringify(from) + ' is in ' + file + ' ' + n + ' times, not ' + (count === '+' ? 'at least once' : count));
      text = text.split(from).join(to); edits.push(file + ': ' + JSON.stringify(from) + ' -> ' + JSON.stringify(to) + (n > 1 ? ' (' + n + ' times)' : ''));
    }
    return text;
  };
  const copyEdit = (file, text) => {
    for (const [f, from, to] of COPY_EDITS) {
      if (f !== file) continue;
      const n = text.split(from).length - 1;
      if (!n) continue;
      text = text.split(from).join(to); edits.push(file + ': ' + JSON.stringify(from) + ' -> ' + JSON.stringify(to));
    }
    return text;
  };
  const dateEdit = (file, text) => {
    for (const [from, to] of TEXT_EDITS) {
      const n = text.split(from).length - 1;
      if (!n) continue;
      text = text.split(from).join(to); edits.push(file + ': ' + JSON.stringify(from) + ' -> ' + JSON.stringify(to) + (n > 1 ? ' (' + n + ' times)' : ''));
    }
    return text;
  };
  const dateEditJson = (v) => typeof v === 'string' ? TEXT_EDITS.reduce((t, [from, to]) => t.split(from).join(to), v)
    : Array.isArray(v) ? v.map(dateEditJson) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dateEditJson(x)])) : v;

  // R14: the film card, decided before the landing copies are written
  let fjSrc = null, filmDrop = 'there is no front.json';
  if (existsSync(join(src, 'front.json')) && sizeOk('front.json')) {
    try { fjSrc = JSON.parse(readFileSync(join(src, 'front.json'), 'utf8')); } catch { die('front.json does not parse'); }
    const offHost = (u) => typeof u === 'string' && /^https?:\/\/[^/\s]/i.test(u) && !/viaboxwarehouse/i.test(u);
    const onMirror = (u) => { if (typeof u !== 'string' || !/^\/(?![/\\])/.test(u) || !isAsset(pathOf(u))) return false; const r = toRel(pathOf(u)); return r !== null && files.has(r) && sizeOk(r); };
    const c = fjSrc && typeof fjSrc === 'object' ? fjSrc : {};
    filmDrop = !offHost(c.film) ? 'front.json film ' + JSON.stringify(c.film || '') + ' is not a link away from the rack'
      : !(offHost(c.poster) || onMirror(c.poster)) ? 'front.json poster ' + JSON.stringify(c.poster || '') + ' is not on the mirror' : null;
  }
  if (mirror) filmDrop = 'R17: the film is embedded on top';   // the card goes; the iframe comes in with the mirror edits
  const dropFilm = (file, text) => {
    if (!filmDrop) return text;
    return text.replace(/[ \t]*<div class="film" id="film">[\s\S]*?<\/div>[ \t]*\r?\n?/, () => { edits.push(file + ': film card dropped (' + filmDrop + ')'); return ''; });
  };

  for (const e of ENTRIES) {
    const from = join(src, e);
    if (!existsSync(from)) continue;
    if (!sizeOk(e)) continue;
    let text = dropFilm(e, delink(e, dateEdit(e, rewriteText(e, readFileSync(from, 'utf8'))), false));
    if (mirror) text = mirrorEdit(e, text);
    put(e, text); copy.delete(e);
  }
  // R8 R9: the previews. .html/.js/.css are entries (rewritten, then the data is filled in); other files are copied.
  for (const rel of [...siteFiles].sort()) {
    const to = join(out, rel);
    if (existsSync(to)) die('the site file ' + rel + ' would overwrite a landing file');
    mkdirSync(dirname(to), { recursive: true });
    if (/\.(html?|js|css)$/i.test(rel)) put(rel, fillData(rel, rewriteText(rel, readFileSync(join(site, rel), 'utf8'))));
    else copyFileSync(join(site, rel), to);
  }
  // R18 R19: the real serenade and wizard pages, copied with their exact edits, then rewritten and filled like a site page
  if (mirror) for (const c of PAGE_COPIES) {
    if (writtenSet.has(c.out) || siteFiles.has(c.out)) die('the copy ' + c.out + ' would overwrite another file');
    const text = c.page ? readFileSync(join(ROOT, c.page), 'utf8') : applyEdits(c.out, readFileSync(join(ROOT, c.src), 'utf8'), c.edits(), edits, c.src);
    put(c.out, fillData(c.out, rewriteText(c.out, text)));
  }
  // a page of its own brings the files beside its index.html (data and sound, copied as they are; the checks below read them)
  if (mirror) for (const c of PAGE_COPIES) {
    if (!c.page) continue;
    const dir = join(ROOT, dirname(c.page));
    for (const f of [...walk(dir, dir, new Set())].sort()) {
      if (f === 'index.html') continue;
      const to = join(out, dirname(c.out), f);
      if (existsSync(to)) die('the file ' + f + ' beside ' + c.page + ' would overwrite another file');
      if (statSync(join(dir, f)).size > MAX_BYTES) { skipped.set(posix(join(dirname(c.out), f)), statSync(join(dir, f)).size); continue; }
      mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(dir, f), to);
    }
  }
  if (mirror) {
    mkdirSync(join(out, 'evidence'), { recursive: true });
    const e = ev();   // R13a R15: undated names, cleaned copies (the sources are never edited)
    writeFileSync(join(out, 'evidence', PUBLISH.boards), JSON.stringify(e.boards) + '\n');
    writeFileSync(join(out, 'evidence', PUBLISH.job), JSON.stringify(e.job, null, 1) + '\n');
    writeFileSync(join(out, 'evidence', PUBLISH.run), e.run.map((x) => JSON.stringify(x)).join('\n') + '\n');
    writeFileSync(join(out, 'evidence', PUBLISH.rack), JSON.stringify(e.rack, null, 1) + '\n');
  }
  if (fjSrc !== null) {
    let fj = fjSrc;
    if (filmDrop && !mirror && fj && typeof fj === 'object' && !Array.isArray(fj)) { fj = Object.assign({}, fj, { film: '', poster: '' }); edits.push('front.json: film and poster -> "" (' + filmDrop + ')'); }   // R14
    if (mirror && fj && typeof fj === 'object' && !Array.isArray(fj)) { fj = Object.assign({}, fj, { film: FILM.url, poster: '' }); edits.push('front.json: film -> ' + FILM.url + ', poster -> "" (R17)'); }
    fj = rewriteJson('front.json', fj);
    const undated = dateEditJson(fj);
    if (JSON.stringify(undated) !== JSON.stringify(fj)) { fj = undated; edits.push('front.json: dated words -> coming soon'); }   // R13
    if (mirror && fj && typeof fj === 'object' && !Array.isArray(fj)) { fj = Object.assign({}, fj, { camera: false }); edits.push('front.json: camera -> false'); }   // R10
    put('front.json', JSON.stringify(fj) + '\n'); copy.delete('front.json');
  }

  // R14: the copied pages. Each entry is rewritten like a landing file; its relative references are copied, its page
  // and script links queued (not vendor/: third-party, copied as it is); a track over 25 MiB loses its card.
  const copied = [], relChecks = [], runtime = [], aliases = [], boxRefs = [];
  // R20: a card (one <div class="c"> line) that plays or links a file made from the box recording is dropped
  const dropBoxCards = (rel, text) => text.replace(/^[ \t]*<div class="c">.*<\/div>[ \t]*\r?\n?/gm, (line) => {
    const names = [...new Set(line.match(BOX_RE) || [])];
    if (!names.length) return line;
    edits.push(rel + ': dropped the card of ' + names.join(', ') + ' (R20: made from the box recording)'); return '';
  });
  const want = (from, t) => {                                      // a file a copied page loads: copy it, or an alias
    if (t === null) return;
    if (isBoxFile(t)) { boxRefs.push(from + ': ' + t + ' (R20: not copied)'); return; }
    if (files.has(t)) { if (sizeOk(t)) copy.add(t); return; }
    const a = ALIASES.find(([to, f]) => to === t && files.has(f));
    if (a && sizeOk(a[1]) && !aliases.some(([x]) => x === t)) { aliases.push(a); edits.push(from + ': ' + t + ' is a copy of ' + a[1] + ' (alias)'); }
  };
  while (queue.length) {
    const rel = queue.shift();
    if (!files.has(rel) || writtenSet.has(rel)) continue;          // a missing page is listed as broken
    let text = copyEdit(rel, delink(rel, rewriteText(rel, readFileSync(join(src, rel), 'utf8')), true));
    if (fromGit && BOX_EDITS[rel]) text = applyEdits(rel, text, BOX_EDITS[rel], edits, 'web/mystery/' + rel);   // R20
    text = dropBoxCards(rel, text);
    const drop = [];
    for (const r of relRefs(text)) {
      const t = resolveRel(rel, r.path);
      if (t === null) continue;
      if (/\.html?$/i.test(t) || (/\.m?js$/i.test(t) && !/(^|\/)vendor\//.test(t))) { if (files.has(t)) enqueue(t, r.query); continue; }
      if (files.has(t) && statSync(join(src, t)).size > MAX_BYTES) { sizeOk(t); drop.push(r.path); continue; }
      want(rel, t);
    }
    for (const p of drop) {
      text = text.replace(/^[ \t]*<div class="c">.*<\/div>[ \t]*\r?\n?/gm, (line) => {
        if (!line.includes('src="' + p + '"')) return line;
        edits.push(rel + ': dropped the card of ' + p + ' (over 25 MiB)'); return '';
      });
    }
    put(rel, text); copied.push(rel); copy.delete(rel);
    relChecks.push(rel);
  }
  // R14: the paths the copied scripts build at runtime (RUNTIME), with a guard against templates nobody read. Read from
  // the written copy: R20's edits remove scripts and change what they build.
  for (const rel of copied) {
    const text = readFileSync(join(out, rel), 'utf8');
    const rules = RUNTIME.filter((r) => r.file === rel && text.includes(r.template));
    for (const t of templatedPaths(text)) {
      if (!rules.some((r) => t.includes(r.template) || r.template.includes(t))) die(rel + ' builds the path ' + JSON.stringify(t) + ' at runtime, and RUNTIME in tools/pages-build.mjs has no rule for it');
    }
    const q = (k) => (queries.get(rel) || []).map((u) => u.get(k)).filter(Boolean);
    for (const r of rules) {
      const paths = r.paths(text, q);
      if (!paths.length) die(rel + ': the RUNTIME rule for ' + JSON.stringify(r.template) + ' finds no path; read the script again');
      for (const p of paths) { const t = resolveRel(rel, p); runtime.push({ from: rel, path: p, rel: t }); want(rel, t); }
    }
  }

  for (const rel of [...copy].sort()) {
    if (extra.has(rel) || writtenSet.has(rel)) continue;           // the site's own file, or a rewritten entry, wins
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    copyFileSync(join(src, rel), join(out, rel));
  }
  for (const [to, from] of aliases) { mkdirSync(dirname(join(out, to)), { recursive: true }); copyFileSync(join(src, from), join(out, to)); }
  const deploy = join(ROOT, 'deploy/pages');
  if (existsSync(join(deploy, 'functions'))) cpSync(join(deploy, 'functions'), join(out, 'functions'), { recursive: true });
  if (existsSync(join(deploy, '_headers'))) copyFileSync(join(deploy, '_headers'), join(out, '_headers'));

  // R5 R14: what is left as a same-origin path must be a file here or a Function route; on copied pages also every
  // relative path and every path their scripts build
  const isFile = (rel) => rel !== null && existsSync(join(out, rel)) && statSync(join(out, rel)).isFile();
  const broken = [];
  for (const e of written) {
    for (const r of refs(readFileSync(join(out, e), 'utf8'))) {
      const p = pathOf(r.value);
      if (ALLOW.has(p) || isFile(toRel(p))) continue;
      broken.push(e + ': ' + r.value);
    }
  }
  for (const e of relChecks) {
    for (const r of relRefs(readFileSync(join(out, e), 'utf8'))) if (!isFile(resolveRel(e, r.path))) broken.push(e + ': ' + r.path + r.query);
  }
  for (const r of runtime) if (!isFile(r.rel)) broken.push(r.from + ': ' + r.path + ' (built by its script)');
  if (filmDrop === null && fjSrc && typeof fjSrc.poster === 'string' && /^\/(?![/\\])/.test(fjSrc.poster) && !isFile(toRel(pathOf(fjSrc.poster)))) broken.push('front.json: ' + fjSrc.poster);

  // R13: no date in the text a visitor reads (the entries, and the data files the copied pages load; not evidence/,
  // functions/ or vendor/)
  const dates = [];
  for (const e of written) dates.push(...datesLeft(e, readFileSync(join(out, e), 'utf8')));
  for (const f of [...copy].sort()) if (/\.json$/i.test(f) && !writtenSet.has(f) && !extra.has(f) && !/(^|\/)vendor\//.test(f)) dates.push(...datesLeft(f, readFileSync(join(out, f), 'utf8')));

  const all = [...walk(out, out, new Set())];
  // R13a: no date in a file name, in the raw text of a data file, or in the inlined preview data (a date the page-text
  // check already listed for that file is not listed twice)
  const listed = new Set(dates.map((d) => d.slice(0, d.indexOf(' in '))));
  const raw = [];
  for (const f of all.sort()) {
    raw.push(...dataDatesLeft('file name ' + f, f));
    if (f.startsWith('functions/')) continue;
    if (/\.jsonl?$/i.test(f)) raw.push(...dataDatesLeft(f, readFileSync(join(out, f), 'utf8')));
    else if (/\.html?$/i.test(f)) for (const m of readFileSync(join(out, f), 'utf8').matchAll(PREVIEW_DATA)) raw.push(...dataDatesLeft(f + ' (inlined data)', m[1]));
  }
  for (const d of raw) { const k = d.slice(0, d.indexOf(' in ')); if (!listed.has(k)) { listed.add(k); dates.push(d); } }
  // R15: no failure words about the rack in anything a visitor reads (not vendor/: third-party code)
  const forbidden = [];
  for (const f of all) if (/\.(html?|m?js|json|jsonl)$/i.test(f) && !/(^|\/)vendor\//.test(f)) forbidden.push(...forbiddenLeft(f, readFileSync(join(out, f), 'utf8')));
  // R14: nothing outside functions/ names the tunnel
  const viabox = [];
  for (const f of all.sort()) if (!f.startsWith('functions/')) viabox.push(...viaboxIn(f, readFileSync(join(out, f))));
  // R20: no file made from the box recording, no reference to one, no words about the recording
  const box = boxRefs.slice();
  for (const f of all.sort()) {
    if (isBoxFile(f)) box.push('file ' + f);
    if (!/\.(html?|m?js|cjs|css|json|jsonl|txt|md|svg)$/i.test(f) && f !== '_headers') continue;
    const text = readFileSync(join(out, f), 'utf8'), lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) for (const m of lines[i].matchAll(BOX_RE)) box.push(f + ':' + (i + 1) + ': ' + m[0]);
    if (/\.(html?|m?js|json|jsonl)$/i.test(f) && !/(^|\/)vendor\//.test(f)) for (const s of visitorText(f, text)) for (const m of s.matchAll(BOX_WORDS)) {
      const ctx = s.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
      box.push(f + ': ' + JSON.stringify(m[0]) + ' in ' + JSON.stringify(ctx));
    }
  }
  const bytes = all.reduce((n, f) => n + statSync(join(out, f)).size, 0);
  return { box: [...new Set(box)], out, files: all.length, bytes, skipped: [...skipped].map(([f, n]) => ({ file: f, bytes: n })), rewritten, broken: [...new Set(broken)], site: mirror, edits, dates, viabox, copied, forbidden };
}

export { visibleStrings, datesLeft, DATE_RE, FORBIDDEN, FORBIDDEN_RE, forbiddenLeft, visitorText, FILM, BOX_FILES, OWN_TRACKS };

// Run as a script (the test imports the scanner above without building).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = args(process.argv.slice(2));
  const r = build(o);
  const mib = (n) => (n / 1048576).toFixed(1) + ' MiB';
  console.log('pages-build: ' + relative(process.cwd(), r.out || '.') + '/');
  console.log('skipped (over 25 MiB):' + (r.skipped.length ? '' : ' none'));
  for (const s of r.skipped) console.log('  ' + s.file + '  ' + s.bytes + ' bytes (' + mib(s.bytes) + ')');
  console.log('rewritten links:' + (r.rewritten.length ? '' : ' none'));
  for (const l of r.rewritten) console.log('  ' + l);
  if (r.site || r.edits.length) { console.log('mirror edits:' + (r.edits.length ? '' : ' none')); for (const l of r.edits) console.log('  ' + l); }
  console.log('broken links:' + (r.broken.length ? '' : ' none'));
  for (const l of r.broken) console.log('  ' + l);
  console.log('totals: ' + r.files + ' files, ' + r.bytes + ' bytes (' + mib(r.bytes) + '), ' + r.skipped.length + ' skipped');
  console.log('dates left:' + (r.dates.length ? '' : ' none'));
  for (const l of r.dates) console.log('  ' + l);
  console.log('viaboxwarehouse left (outside functions/):' + (r.viabox.length ? '' : ' none'));
  for (const l of r.viabox) console.log('  ' + l);
  console.log('forbidden words left (' + FORBIDDEN.join(', ') + '):' + (r.forbidden.length ? '' : ' none'));
  for (const l of r.forbidden) console.log('  ' + l);
  console.log('box recordings left (R20):' + (r.box.length ? '' : ' none'));
  for (const l of r.box) console.log('  ' + l);
  const fail = [];
  if (r.files > MAX_FILES) fail.push('more than ' + MAX_FILES + ' files');
  if (r.dates.length) fail.push(r.dates.length + ' date(s) left in the visitor text (R13)');
  if (r.viabox.length) fail.push(r.viabox.length + ' line(s) name viaboxwarehouse (R14)');
  if (r.forbidden.length) fail.push(r.forbidden.length + ' forbidden word(s) left in the visitor text (R15)');
  if (r.box.length) fail.push(r.box.length + ' reference(s) to the box recording left (R20)');
  if (fail.length) die(fail.join('; '));
}
