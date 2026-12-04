#!/usr/bin/env node
// Builds the data for web/mystery/kiro/ (the "what is Kiro building" page). Read-only on
// .kiro/specs/*/tasks.md and docs/kiro-log/<dir>/{prompt,summary,output}. No dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPECS = path.join(ROOT, '.kiro', 'specs');
const LOGS = path.join(ROOT, 'docs', 'kiro-log');
const OUT = path.join(ROOT, 'web', 'mystery', 'kiro');
const DIR_RE = /^([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z-([a-z0-9-]+)$/;
const NAME_RE = /^[A-Za-z0-9._-]+$/;

export function parseTasks(text) {
  const tasks = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^- \[([ xX])\]\s+(\d+)\.\s*(.*)$/);
    if (m) {
      cur = { n: Number(m[2]), done: m[1] !== ' ', raw: m[3] };
      tasks.push(cur);
    } else if (cur && /^\s+\S/.test(line)) {
      cur.raw += ' ' + line.trim();
    } else if (!/^\s*$/.test(line)) {
      cur = null;
    }
  }
  return tasks.map((t) => {
    const all = t.raw;
    const by = /built by kiro/i.test(all) ? 'kiro' : /by hand/i.test(all) ? 'hand' : null;
    let s = all.replace(/\((?:built )?by (?:Kiro|hand)[^)]*\)/gi, ' ').replace(/_R[^_]*_/g, ' ').replace(/\s+/g, ' ').trim();
    const b = s.match(/\*\*(.+?)\*\*/);
    let title;
    if (b) title = b[1].trim();
    else { const i = s.search(/\.\s|\.$/); title = (i > 0 ? s.slice(0, i + 1) : s).trim(); }
    if (title.length > 140) title = title.slice(0, 137) + '...';
    return { n: t.n, done: t.done, title, by };
  });
}

function section(text, head) {
  const lines = String(text).split(/\r?\n/);
  const i = lines.findIndex((l) => /^##\s/.test(l) && l.toLowerCase().includes(head));
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < lines.length && !/^##\s/.test(lines[j]); j++) out.push(lines[j]);
  return out;
}

export function parseSummary(text) {
  text = String(text || '');
  const field = (name) => { const m = text.match(new RegExp('^- ' + name + ':\\s*(.*)$', 'm')); return m ? m[1].trim() : null; };
  const num = (v) => (v !== null && /^-?\d+$/.test(v) ? Number(v) : null);
  const bullets = (head) => { const a = []; for (const l of section(text, head)) { const m = l.match(/^- `(.+)`\s*$/); if (m) a.push(m[1]); } return a; };
  let files = [];
  for (const head of ['files kiro changed', 'files changed', 'files kiro created']) {
    if (section(text, head).length) { files = bullets(head); break; }
  }
  const other_files = bullets('other changes during the run');
  const npm = section(text, 'npm test').join('\n').split('```')[0];
  const f2 = (name) => { const m = npm.match(new RegExp('^- ' + name + ':\\s*(\\S+)', 'm')); return m ? num(m[1]) : null; };
  const ticked = [];
  for (const l of section(text, 'spec tasks ticked')) {
    const m = l.match(/^- (?:\.kiro\/specs\/)?([^/\s]+)\/tasks\.md:\s*(.*)$/);
    if (!m) continue;
    const rest = m[2];
    let nums = [...rest.matchAll(/\[x\]\s*(\d+)\./g)].map((x) => x[1]);
    if (!nums.length) nums = [rest.trim()];
    ticked.push(m[1] + ': ' + nums.join(', '));
  }
  const start = field('Start \\(UTC\\)');
  return { start, seconds: num(field('Seconds')), exit: num(field('Kiro exit code')),
    tests: { pass: f2('Pass'), fail: f2('Fail'), exit: f2('Exit code') }, files, other_files, ticked };
}

const escRe = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (v) => new RegExp('(?<![A-Za-z0-9_])' + escRe(v) + '(?![A-Za-z0-9_])', 'gi');
const safe = (f) => { try { return f(); } catch { return ''; } };

// Removes what must not reach the public page: home folder, assistant scratch paths, e-mail addresses,
// then the machine and user names (the machine name may contain the user name; home folder and scratch first, so paths collapse whole).
export function redact(text) {
  let s = String(text === null || text === undefined ? '' : text);
  const home = safe(() => os.homedir());
  if (home && home.length > 1) s = s.split(home.replace(/\/+$/, '')).join('~');
  s = s.replace(/\/tmp\/claude-[^\s'"`]*/g, '<scratch>');
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '<email>');
  const host = safe(() => os.hostname());
  if (host) s = s.replace(wordRe(host), '<pc>');
  const user = safe(() => os.userInfo().username);
  if (user) s = s.replace(wordRe(user), '<user>');
  return s;
}

const redactDeep = (v) => Array.isArray(v) ? v.map(redactDeep)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k), redactDeep(x)]))
  : typeof v === 'string' ? redact(v) : v;

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const tailLines = (t, n) => { const a = String(t || '').split(/\r?\n/); if (a.length && a[a.length - 1] === '') a.pop(); return a.slice(-n); };
const dirTime = (dir) => { const m = dir.match(DIR_RE); return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

function chatStarts(now) {
  try {
    const out = execFileSync('ps', ['-eo', 'etimes=,args='], { encoding: 'utf8' });
    return out.split('\n').map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter((m) => m && /kiro-cli(\s|.*\/kiro-cli\s)+chat\b/.test(m[2]) && !/\bps -eo\b/.test(m[2]))
      .map((m) => now - Number(m[1]) * 1000);
  } catch { return []; }
}

function readSpecs() {
  const specs = [];
  let names = [];
  try { names = fs.readdirSync(SPECS).filter((n) => NAME_RE.test(n)).sort(); } catch {}
  for (const name of names) {
    const text = read(path.join(SPECS, name, 'tasks.md'));
    if (text === null) continue;
    const tasks = parseTasks(text);
    const h = text.match(/^#\s+(.+)$/m);
    specs.push({ name, title: h ? h[1].trim() : name, done: tasks.filter((t) => t.done).length, total: tasks.length, tasks });
  }
  return specs;
}

export function build(now = Date.now()) {
  let dirs = [];
  const plain = new Map();
  try {
    const all = fs.readdirSync(LOGS);
    dirs = all.filter((d) => DIR_RE.test(d));
    for (const f of all) {
      const id = f.endsWith('.log') ? f.slice(0, -4) : null;
      if (id && DIR_RE.test(id) && !dirs.includes(id)) {
        let isFile = false;
        try { isFile = fs.statSync(path.join(LOGS, f)).isFile(); } catch {}
        if (isFile) { dirs.push(id); plain.set(id, path.join(LOGS, f)); }
      }
    }
    dirs.sort().reverse();
  } catch {}
  const starts = chatStarts(now);
  const runs = [], nowList = [], details = {};
  for (const dir of dirs) {
    const base = path.join(LOGS, dir);
    const t0 = dirTime(dir);
    const logFile = plain.get(dir) || path.join(base, 'output.log');
    const prompt = plain.has(dir) ? '' : read(path.join(base, 'prompt.md')) || '';
    const sumText = plain.has(dir) ? null : read(path.join(base, 'summary.md'));
    const outText = read(logFile) || '';
    let running = false;
    if (sumText === null) {
      let mt = null;
      try { mt = fs.statSync(logFile).mtimeMs; } catch {}
      const young = now - t0 < 2 * 3600e3;
      running = starts.some((s) => s >= t0 - 5000 && s <= t0 + 120000)
        || (young && mt !== null && now - mt < 600e3)
        || (young && mt === null && now - t0 < 600e3);
    }
    const s = parseSummary(sumText || '');
    const started = s.start || iso(t0);
    const seconds = s.seconds !== null ? s.seconds : running ? Math.max(0, Math.round((now - t0) / 1000)) : null;
    runs.push({ dir, slug: dir.replace(DIR_RE, '$7'), started, seconds, exit: s.exit, tests: s.tests, files: s.files, other_files: s.other_files, ticked: s.ticked, running });
    details[dir] = { prompt, summary: sumText || '', output: tailLines(outText, 400).join('\n') };
    if (running) nowList.push({ dir, slug: dir.replace(DIR_RE, '$7'), started, seconds_so_far: seconds, tail: tailLines(outText, 25) });
  }
  return redactDeep({ data: { updated: iso(now), specs: readSpecs(), runs, now: nowList }, details });
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp' + process.pid;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export function writeOnce() {
  const { data, details } = build();
  fs.mkdirSync(path.join(OUT, 'runs'), { recursive: true });
  for (const [dir, d] of Object.entries(details)) {
    const f = path.join(OUT, 'runs', dir + '.json');
    const text = JSON.stringify(d);
    if (read(f) !== text) writeAtomic(f, text);
  }
  writeAtomic(path.join(OUT, 'data.json'), JSON.stringify(data));
  return data;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tick = () => { try { writeOnce(); } catch (e) { console.error('kiro-index:', e.message); } };
  if (process.argv.includes('--once')) { const d = writeOnce(); console.log(`specs ${d.specs.length}, runs ${d.runs.length}, now ${d.now.length}`); }
  else { tick(); setInterval(tick, 5000); }
}
