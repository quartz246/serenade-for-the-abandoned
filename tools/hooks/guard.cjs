// Kiro CLI hooks for the builder agent (.kiro/agents/builder.json). Spec: .kiro/specs/cli-hooks/.
//   node tools/hooks/guard.cjs            preToolUse on `shell`: exit 2 blocks (reason on stderr), exit 0 allows
//   node tools/hooks/guard.cjs post       postToolUse on `write`: run the fast checks for the file that changed
//   node tools/hooks/guard.cjs log <name> log one firing (agentSpawn, stop) and exit 0
// The hook event is JSON on stdin: {hook_event_name, tool_name, tool_input, cwd}.
// Every firing appends one line to docs/kiro-log/hooks.jsonl (override: GUARD_LOG).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LOG = process.env.GUARD_LOG || path.join(ROOT, 'docs', 'kiro-log', 'hooks.jsonl');

const ALLOWED_UNITS = /^(tune-lab|violin-worker)(\.service)?$/;
const SYSTEMCTL_VERBS = new Set(['restart', 'try-restart', 'reload-or-restart', 'reload', 'stop', 'start', 'kill', 'disable', 'enable', 'mask', 'unmask', 'daemon-reload', 'isolate', 'reboot', 'poweroff', 'halt']);
const READ_ONLY = new Set(['cat', 'grep', 'egrep', 'rg', 'head', 'tail', 'ls', 'wc', 'git', 'diff', 'echo', 'printf', 'less', 'file', 'stat', 'sha256sum']);
const PROTECTED = /(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0):(?:8190|8193|8195|8302|8303)(?!\d)/;
const SECRETISH = /secret|token|passw|api[_-]?key|authorization|bearer|credential|\.env\b|kit-ear\.code/i;

const POST_SETS = [
  { name: 'kit-tests', test: (p) => p.startsWith('kit/board/'), args: ['--test', 'test/kit.test.js', 'test/organs.test.js'] },
  { name: 'heart-tests', test: (p) => p === '.kiro/steering/serenade.md' || p === 'server/heart.js', args: ['--test', 'test/heart.test.js', 'test/heart.property.test.js'] },
];

// Narrow allow rule (spec cli-hooks R8): a POST to the hub's proxy for the tune lab's rehearse, feel and engine routes.
// Everything else on a protected port stays blocked, including /ears/api/live/* and /ears/api/show.
const PROTECTED_URL = /(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0):(\d+)([^\s'"]*)/g;
const ALLOWED_POST_PATH = /^\/ears\/api\/(?:rehearse|feel|engine\/.+)$/;
function protectedUrlsAllowed(seg) {
  let found = 0;
  let m;
  PROTECTED_URL.lastIndex = 0;
  while ((m = PROTECTED_URL.exec(seg))) {
    if (!/^(?:8190|8193|8195|8302|8303)$/.test(m[2])) continue;
    found++;
    const p = m[3].split(/[?#]/)[0];
    const ok = (m[1] === 'localhost' || m[1] === '127.0.0.1') && m[2] === '8190' &&
      ALLOWED_POST_PATH.test(p) && !/(?:^|\/)\.\.?(?:\/|$)/.test(p) && !/%(?:2e|2f|5c)/i.test(p) && !p.includes('\\');
    if (!ok) return false;
  }
  return found > 0;
}

function segments(cmd) {
  return String(cmd).split(/[;&|()`\n]+/).map((s) => s.trim()).filter(Boolean);
}
function tokens(seg) {
  return seg.split(/\s+/).map((t) => t.replace(/^[\s'"]+|[\s'"]+$/g, '')).filter(Boolean);
}
function firstCommand(toks) {
  const skip = new Set(['sudo', 'env', 'nohup', 'time', 'exec', 'command']);
  for (const t of toks) {
    if (/^\w+=/.test(t) || skip.has(t) || t.startsWith('-')) continue;
    return path.basename(t);
  }
  return '';
}

// Returns a reason string if the command must be blocked, else ''.
function check(cmd) {
  const segs = segments(cmd);
  for (const seg of segs) {
    const toks = tokens(seg);
    const first = firstCommand(toks);

    // systemctl: every unit on the line must be a dev service.
    const si = toks.findIndex((t) => path.basename(t) === 'systemctl');
    if (si >= 0) {
      const vi = toks.findIndex((t, i) => i > si && SYSTEMCTL_VERBS.has(t));
      if (vi >= 0) {
        const units = toks.slice(vi + 1).filter((t) => !t.startsWith('-'));
        const bad = units.filter((u) => !ALLOWED_UNITS.test(u));
        if (units.length === 0) return 'systemctl ' + toks[vi] + ' with no unit named (only tune-lab and violin-worker may be changed)';
        if (bad.length) return 'systemctl ' + toks[vi] + ' on ' + bad.join(', ') + ' (only tune-lab and violin-worker may be changed)';
      }
    }

    // deploy and flash scripts
    if (/(^|[\/\s'"])(deploy-boards|flash)\.sh\b/.test(seg) && !READ_ONLY.has(first) && !(first === 'node' && toks.includes('--check'))) {
      return 'runs the board deploy or flash script (people do that, not the builder)';
    }

    // ssh to the boards' LAN
    if (toks.some((t) => /^(ssh|scp|sftp|rsync)$/.test(path.basename(t))) && /192\.168\./.test(seg)) {
      return 'opens a connection to a 192.168.* address (the boards)';
    }

    // curl with a mutating method
    if (toks.some((t) => path.basename(t) === 'curl') && PROTECTED.test(seg)) {
      const methods = [];
      const mre = /(?:^|\s)(?:-X\s*|--request[=\s]\s*)['"]?([A-Za-z]+)/gi;
      let m;
      while ((m = mre.exec(seg))) methods.push(m[1].toUpperCase());
      const mutating = methods.some((x) => x === 'POST' || x === 'PUT' || x === 'DELETE') ||
        /(?:^|\s)(?:-d|-F|--data[\w-]*|--form|--json)(?:\s|=|['"]|$)/.test(seg);
      if (mutating && !(methods.every((x) => x === 'POST') && protectedUrlsAllowed(seg))) {
        return 'changes state on a live service with curl (ports 8190, 8193, 8195, 8302, 8303)';
      }
    }
  }
  // fetch(...) in a one-liner: the method and the URL may sit in different segments, so read the whole command.
  if (/\bfetch\b/.test(cmd) && PROTECTED.test(cmd) && /method['"]?\s*:\s*['"](?:POST|PUT|DELETE)['"]/i.test(cmd)) {
    return 'changes state on a live service with fetch (ports 8190, 8193, 8195, 8302, 8303)';
  }
  return '';
}

function log(rec) {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.appendFileSync(LOG, JSON.stringify(Object.assign({ at: new Date().toISOString() }, rec)) + '\n');
  } catch (e) { /* the log never changes a decision */ }
}

function relToRoot(file, cwd) {
  if (!file) return '';
  const abs = path.resolve(cwd || process.cwd(), file);
  const rel = path.relative(ROOT, abs);
  return rel.startsWith('..') ? '' : rel.split(path.sep).join('/');
}

function readEvent(raw) {
  try { return JSON.parse(raw || ''); } catch (e) { return null; }
}

function pre(ev) {
  if (!ev || typeof ev !== 'object') {
    log({ hook: 'preToolUse', tool: '', decision: 'block', reason: 'event on stdin is not valid JSON' });
    process.stderr.write('Blocked by the builder guard hook: the hook event was not valid JSON.\n');
    return 2;
  }
  const tool = ev.tool_name || '';
  const cmd = String((ev.tool_input && (ev.tool_input.command || ev.tool_input.cmd)) || '');
  const reason = check(cmd);
  if (!reason) {
    log({ hook: 'preToolUse', tool, decision: 'allow', reason: 'no rule matched' });
    return 0;
  }
  const rec = { hook: 'preToolUse', tool, decision: 'block', reason };
  if (cmd.length <= 200 && !SECRETISH.test(cmd)) rec.cmd = cmd;
  log(rec);
  process.stderr.write('Blocked by the builder guard hook (tools/hooks/guard.cjs): this command ' + reason +
    '. Per .kiro/steering/build-with-kiro.md, say what should be restarted or deployed and let the people do it.\n');
  return 2;
}

function post(ev) {
  const tool = (ev && ev.tool_name) || '';
  const input = (ev && ev.tool_input) || {};
  const rel = relToRoot(input.path || input.file_path || input.filePath, ev && ev.cwd);
  const set = POST_SETS.find((s) => rel && s.test(rel));
  if (!set) {
    log({ hook: 'postToolUse', tool, decision: 'skip', reason: 'no checks for ' + (rel || 'a path outside the repo') });
    return 0;
  }
  const r = spawnSync(process.execPath, set.args, { cwd: ROOT, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
  const ok = r.status === 0;
  log({ hook: 'postToolUse', tool, decision: ok ? 'checks-passed' : 'checks-failed', reason: set.name + ' after a change to ' + rel });
  if (!ok) {
    const out = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-15).join('\n');
    process.stderr.write(set.name + ' failed after a change to ' + rel + ':\n' + out + '\n');
    return 1;
  }
  return 0;
}

function main() {
  const mode = process.argv[2] || 'pre';
  if (mode === 'log') {
    log({ hook: process.argv[3] || 'unknown', tool: '', decision: 'fired', reason: 'logged before the hook command' });
    process.exit(0);
  }
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { raw += d; });
  process.stdin.on('end', () => {
    const ev = readEvent(raw);
    process.exit(mode === 'post' ? post(ev || {}) : pre(ev));
  });
}

if (require.main === module) main();
module.exports = { check };
