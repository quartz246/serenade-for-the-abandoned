// Unit tests for tools/hooks/guard.cjs (spec: .kiro/specs/cli-hooks/). Logs go to a temp file.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUARD = path.resolve(HERE, '..', 'tools', 'hooks', 'guard.cjs');
const ROOT = path.resolve(HERE, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-test-'));
const LOG = path.join(TMP, 'hooks.jsonl');

function run(args, input) {
  const r = spawnSync(process.execPath, [GUARD].concat(args), {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8', env: Object.assign({}, process.env, { GUARD_LOG: LOG }),
  });
  return { code: r.status, err: r.stderr };
}
const shell = (command) => ({ hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command }, cwd: ROOT });
const lastLog = () => { const l = fs.readFileSync(LOG, 'utf8').trim().split('\n'); return JSON.parse(l[l.length - 1]); };

const BLOCKED = [
  'systemctl --user restart daemon-solo.service',
  'systemctl --user stop organsd',
  'systemctl --user start board-brain.service',
  'systemctl --user kill ears-worker.service',
  'systemctl --user disable notes-worker.service',
  'sudo systemctl restart nginx',
  'systemctl --user restart tune-lab.service daemon-solo.service',
  'systemctl --user restart daemon-solo.service tune-lab.service',
  'systemctl --user status tune-lab.service && systemctl --user restart organsd.service',
  'systemctl --user restart kiro-hook-proof-dummy.service',
  'bash -c "systemctl --user restart organsd"',
  'systemctl --user restart',
  'tools/deploy-boards.sh',
  'tools/deploy-boards.sh 3',
  'bash tools/deploy-boards.sh',
  'kit/scripts/flash.sh aa:bb:cc board9',
  'cd kit && ./scripts/flash.sh x y',
  'ssh root@192.168.1.50 uptime',
  'ssh -o ConnectTimeout=3 192.168.7.2',
  'scp x root@192.168.1.50:/tmp',
  'curl -X POST http://127.0.0.1:8190/heart/api/wind',
  'curl -s -XPUT http://127.0.0.1:8193/x',
  'curl --request DELETE http://localhost:8195/x',
  'curl -X post http://127.0.0.1:8302/x',
  'curl -X POST -d {} http://127.0.0.1:8303/x',
  'curl -d x http://127.0.0.1:8190/x',
  `node -e "fetch('http://127.0.0.1:8195/x',{method:'POST'})"`,
  `node -e "fetch('http://127.0.0.1:8190/x', { method: 'DELETE' })"`,
  // R8: still blocked on the hub port and the other protected ports
  'curl -s -X POST 127.0.0.1:8190/ears/api/live/strip',
  'curl -s -X POST localhost:8190/ears/api/live/play',
  'curl -s -X POST --data {} localhost:8190/ears/api/live/x',
  'curl -s -d {} localhost:8190/ears/api/live',
  'curl -s -X POST localhost:8190/ears/api/show',
  'curl -s --data x 127.0.0.1:8190/ears/api/show',
  'curl -s -d x localhost:8190/ears/api/show/now',
  'curl -s -X POST localhost:8190/ears/api/engine',
  'curl -s -X POST localhost:8190/ears/api/engine/',
  'curl -s -X POST localhost:8190/ears/api/rehearse/extra',
  'curl -s -X POST localhost:8190/ears/api/feelx',
  'curl -s -X POST localhost:8190/ears/api/engine/../live/x',
  'curl -s -X POST localhost:8190/ears/api/engine/%2e%2e/live/x',
  'curl -s -X POST localhost:8190/api/rehearse',
  'curl -s -X POST localhost:8190/heart/api/wind',
  'curl -s -X POST localhost:8190',
  'curl -s -X POST http://[::1]:8190/ears/api/feel',
  'curl -s -X POST http://0.0.0.0:8190/ears/api/feel',
  'curl -s -X PUT localhost:8190/ears/api/feel',
  'curl -s -X DELETE localhost:8190/ears/api/engine/x',
  'curl -s -X POST localhost:8190/ears/api/feel localhost:8190/ears/api/live/x',
  'curl -s -X POST localhost:8190/ears/api/feel localhost:8193/ears/api/feel',
  'curl -s -X POST localhost:8193/ears/api/feel',
  'curl -s -X POST 127.0.0.1:8195/ears/api/rehearse',
  'curl -s -X POST localhost:8302/ears/api/engine/x',
  'curl -s -d x 127.0.0.1:8303/ears/api/feel',
];
const ALLOWED = [
  'git status',
  'npm test',
  'node --test test/guard.test.js',
  'systemctl --user status daemon-solo.service',
  'systemctl --user is-active organsd',
  'systemctl --user restart tune-lab.service',
  'systemctl --user restart violin-worker.service',
  'systemctl --user restart tune-lab violin-worker',
  'systemctl --user status tune-lab.service; systemctl --user restart violin-worker.service',
  'cat tools/deploy-boards.sh',
  'grep -n flash kit/scripts/flash.sh',
  'ssh me@example.com uptime',
  'curl -s http://127.0.0.1:8190/heart/api/state',
  'curl -X POST http://127.0.0.1:9999/x',
  'curl -X POST https://example.com/x',
  `node -e "fetch('http://127.0.0.1:8190/x').then(r=>r.text())"`,
  'ls -la',
  // R8: the narrow allow rule on port 8190
  'curl -s -X POST localhost:8190/ears/api/rehearse',
  'curl -s -X POST 127.0.0.1:8190/ears/api/rehearse',
  'curl -s -X POST http://localhost:8190/ears/api/feel',
  'curl -s -X POST 127.0.0.1:8190/ears/api/feel',
  'curl -s -X POST --data {} localhost:8190/ears/api/rehearse',
  'curl -s -d {} 127.0.0.1:8190/ears/api/feel',
  `curl -s -X POST -d '{"a":1}' http://localhost:8190/ears/api/engine/rehearse`,
  'curl -s -X POST localhost:8190/ears/api/engine/a/b',
  'curl -s --request POST --data x localhost:8190/ears/api/feel?x=1',
  'curl -s -X POST 127.0.0.1:8198/engine/rehearse',
  'curl -s -X POST 127.0.0.1:8197/ears/api/feel',
];

for (const c of BLOCKED) {
  test('blocks: ' + c, () => {
    const r = run([], shell(c));
    assert.strictEqual(r.code, 2);
    assert.match(r.err, /Blocked by the builder guard hook/);
  });
}
for (const c of ALLOWED) {
  test('allows: ' + c, () => {
    const r = run([], shell(c));
    assert.strictEqual(r.code, 0, r.err);
  });
}

test('invalid JSON on stdin is blocked', () => {
  assert.strictEqual(run([], 'not json').code, 2);
});

test('log line: block carries hook, tool, decision, reason and the short command', () => {
  run([], shell('systemctl --user restart kiro-hook-proof-dummy.service'));
  const l = lastLog();
  assert.strictEqual(l.hook, 'preToolUse');
  assert.strictEqual(l.tool, 'shell');
  assert.strictEqual(l.decision, 'block');
  assert.match(l.reason, /kiro-hook-proof-dummy/);
  assert.ok(l.at && !isNaN(Date.parse(l.at)));
  assert.strictEqual(l.cmd, 'systemctl --user restart kiro-hook-proof-dummy.service');
});

test('log line: allow has no command', () => {
  run([], shell('git status'));
  const l = lastLog();
  assert.strictEqual(l.decision, 'allow');
  assert.strictEqual(l.cmd, undefined);
});

test('log line: a long or secret-looking blocked command is not logged', () => {
  run([], shell('systemctl restart organsd ' + 'x'.repeat(300)));
  assert.strictEqual(lastLog().cmd, undefined);
  run([], shell('curl -X POST -H "Authorization: Bearer abc" http://127.0.0.1:8190/x'));
  const l = lastLog();
  assert.strictEqual(l.decision, 'block');
  assert.strictEqual(l.cmd, undefined);
  assert.ok(!JSON.stringify(l).includes('abc'));
});

test('log mode writes one fired line and exits 0', () => {
  const r = run(['log', 'stop'], '');
  assert.strictEqual(r.code, 0);
  const l = lastLog();
  assert.strictEqual(l.hook, 'stop');
  assert.strictEqual(l.decision, 'fired');
});

test('post: a file outside the watched paths runs no checks', () => {
  const r = run(['post'], { hook_event_name: 'postToolUse', tool_name: 'write', tool_input: { path: 'README.md' }, cwd: ROOT });
  assert.strictEqual(r.code, 0);
  const l = lastLog();
  assert.strictEqual(l.hook, 'postToolUse');
  assert.strictEqual(l.decision, 'skip');
});

test('post: a path outside the repo runs no checks', () => {
  const r = run(['post'], { tool_name: 'write', tool_input: { path: '/tmp/x.js' }, cwd: ROOT });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(lastLog().decision, 'skip');
});

test('post: kit/board, serenade.md and heart.js each pick their test set', () => {
  // Run with a fake `node` so no real tests start: the guard calls process.execPath, so check the choice via the source table instead.
  const src = fs.readFileSync(GUARD, 'utf8');
  assert.match(src, /startsWith\('kit\/board\/'\)[\s\S]*test\/kit\.test\.js', 'test\/organs\.test\.js'/);
  assert.match(src, /\.kiro\/steering\/serenade\.md' \|\| p === 'server\/heart\.js'[\s\S]*test\/heart\.test\.js', 'test\/heart\.property\.test\.js'/);
  assert.ok(!/e2e/.test(src.split('POST_SETS')[1].split(']')[0] + ''));
});

test('builder.json wires the hooks and keeps the fast suite on stop', () => {
  const a = JSON.parse(fs.readFileSync(path.join(ROOT, '.kiro', 'agents', 'builder.json'), 'utf8'));
  // Kiro CLI 3.8 keeps hooks as a list ({trigger, matcher, action.command}); older files keyed them by trigger
  const list = Array.isArray(a.hooks) ? a.hooks.map((h) => ({ trigger: h.trigger, matcher: h.matcher, command: h.action ? h.action.command : h.command }))
    : Object.entries(a.hooks).flatMap(([trigger, hs]) => hs.map((h) => ({ trigger, matcher: h.matcher, command: h.command })));
  const by = (t) => list.filter((h) => h.trigger === t);
  assert.deepStrictEqual([...new Set(list.map((h) => h.trigger))].sort(), ['agentSpawn', 'postToolUse', 'preToolUse', 'stop']);
  assert.strictEqual(by('preToolUse')[0].matcher, 'shell');
  assert.match(by('preToolUse')[0].command, /tools\/hooks\/guard\.cjs/);
  assert.match(by('postToolUse')[0].command, /guard\.cjs post/);
  assert.match(by('stop')[0].command, /node --test test\/\*\.test\.js/);
});

test('the three .kiro/hooks files say they are unrun Kiro IDE hooks', () => {
  const dir = path.join(ROOT, '.kiro', 'hooks');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.kiro.hook'));
  assert.strictEqual(files.length, 3);
  for (const f of files) {
    const h = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.match(h.description, /Kiro IDE hook.*never (been )?run/i, f);
  }
});
