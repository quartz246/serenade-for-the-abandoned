// agentd — an agent that lives on an Intel Galileo board. Node 4.4+ (ES5), no npm, no dependencies.
// The mini-swe-agent loop, run on the board's own chip: ask the model -> get ONE shell command -> run it HERE ->
// show the model the output -> repeat, until the model answers with the finish line.
// The only thing the board borrows is the model: each step POSTs the conversation to the Kiro pipe (pipe/kiro-pipe.js)
// on any 64-bit computer on the same network, which asks Kiro CLI and never runs commands. No key or login sits on the board.
//
//   POST /task   {task, steps?}  -> {id}            start a task (one at a time; 409 while busy)
//   GET  /task                   -> {id, task, state, steps:[{say, cmd, rc, out}], answer, maxSteps}
//   GET  /status                 -> {name, busy, brain}
// env: BRAIN (required, e.g. http://<pipe-host>:8302), AGENT_PORT 8301, AGENT_ALLOW (comma IPs that may give tasks; default: the pipe host),
//      AGENT_STEPS 15 (the step limit; shown in every reply), AGENT_NOTES (extra facts about this board for the agent), NAME
'use strict';
var http = require('http');
var os = require('os');
var exec = require('child_process').exec;
var url = require('url');
var fs = require('fs');

var PORT = +process.env.AGENT_PORT || 8301;
var BRAIN = process.env.BRAIN || '';
if (!BRAIN && require.main === module) { console.error('set BRAIN=http://<pipe-host>:8302 (the computer running pipe/kiro-pipe.js)'); process.exit(1); }
var NAME = process.env.NAME || os.hostname();
var MAX_STEPS = +process.env.AGENT_STEPS || 15;
var ALLOW = (process.env.AGENT_ALLOW || url.parse(BRAIN || 'http://127.0.0.1').hostname).split(',').map(function (s) { return s.trim(); }).concat(['127.0.0.1']);
var DONE = 'COMPLETE_TASK_AND_SUBMIT_FINAL_OUTPUT';
var CWD = process.env.AGENT_CWD || (fs.existsSync('/home/root') ? '/home/root' : process.cwd());

var SYSTEM = [
  'You are ' + NAME + ', an old Intel Galileo Gen 1 board brought back to life. You are an agent running ON this board:',
  'every shell command you write runs here, on a 400 MHz Quark X1000 with 256 MB RAM, Yocto Linux (BusyBox tools), Node v4 at /usr/bin/node.',
  process.env.AGENT_NOTES || 'Look around with ordinary commands (uname, cat /proc/..., ls /sys/class/..., ps) before you answer.',
  'Rules: never stop or edit agentd (this program) or its folder, never reboot, never change network or SSH settings, never write to /dev/ttyACM*.',
  'Keep commands short and quick (each one is killed after 30 s). Outputs are cut to 3000 characters.',
  'Format: every reply is one short sentence saying what you will do next, then exactly ONE ```bash block with one command. Nothing after the block.',
  'When the task is done, reply with a ```bash block whose command is: echo ' + DONE + ' && echo "<your answer in one or two plain sentences>"'
].join('\n');

var job = null;           // the current or last task

function brain(messages, cb) {
  var body = JSON.stringify({ board: NAME, messages: messages });
  var u = url.parse(BRAIN + '/think');
  var req = http.request({ host: u.hostname, port: u.port, path: u.path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, function (res) {
    var s = ''; res.setEncoding('utf8');
    res.on('data', function (d) { s += d; });
    res.on('end', function () { var j; try { j = JSON.parse(s); } catch (e) { return cb(new Error('brain said: ' + s.slice(0, 200))); } cb(j.text ? null : new Error(j.error || 'empty answer'), j.text, j.provider); });
  });
  req.setTimeout(120000, function () { req.abort(); });
  req.on('error', function (e) { cb(e); });
  req.end(body);
}

function command(text) {
  var m = text.match(/```(?:bash|sh)?\s*\n([\s\S]*?)\n?```/g);
  if (!m || m.length !== 1) return null;
  return m[0].replace(/^```(?:bash|sh)?\s*\n/, '').replace(/\n?```$/, '').trim();
}

function cut(s) { return s.length <= 3000 ? s : s.slice(0, 1500) + '\n...[' + (s.length - 3000) + ' chars cut]...\n' + s.slice(-1500); }

function run(cmd, cb) {
  exec(cmd, { cwd: CWD, timeout: 30000, maxBuffer: 1 << 20, shell: '/bin/sh' }, function (err, stdout, stderr) {
    var rc = err ? (typeof err.code === 'number' ? err.code : (err.killed ? 124 : 1)) : 0;
    var out = String(stdout) + String(stderr);
    if (err && !out) out = err.message;
    cb(rc, cut(out) + (err && err.killed ? '\n[killed after 30 s]' : ''));
  });
}

function solve(task, maxSteps) {
  job = { id: Date.now().toString(36), task: task, state: 'thinking', steps: [], answer: null, maxSteps: maxSteps, started: Date.now() };
  var me = job;
  var messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: 'Task: ' + task }];
  function step() {
    if (me.steps.length >= maxSteps) { me.state = 'stopped'; me.answer = 'Stopped at the step limit (' + maxSteps + ') before finishing.'; return; }
    me.state = 'thinking';
    brain(messages, function (err, text, provider) {
      if (err) { me.state = 'error'; me.answer = 'brain: ' + err.message; return; }
      messages.push({ role: 'assistant', content: text });
      var cmd = command(text);
      var say = text.split('```')[0].trim();
      if (!cmd) { me.steps.push({ say: say, cmd: null, rc: null, out: 'format error', provider: provider }); messages.push({ role: 'user', content: 'Format error: reply with one short sentence, then exactly ONE ```bash block.' }); return step(); }
      me.state = 'running';
      run(cmd, function (rc, out) {
        me.steps.push({ say: say, cmd: cmd, rc: rc, out: out, provider: provider });
        var lines = out.replace(/^\s+/, '').split('\n');
        if (lines[0].trim() === DONE) { me.state = 'done'; me.answer = lines.slice(1).join('\n').trim(); return; }
        messages.push({ role: 'user', content: '<returncode>' + rc + '</returncode>\n<output>\n' + out + '\n</output>\nStep ' + me.steps.length + ' of ' + maxSteps + '.' });
        step();
      });
    });
  }
  step();
  return me;
}

function send(res, code, obj) { var b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json' }); res.end(b); }

function create(opts) {
  opts = opts || {};
  var server = http.createServer(function (req, res) {
    var ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    var path = url.parse(req.url).pathname;
    if (req.method === 'GET' && path === '/status') return send(res, 200, { name: NAME, agent: 'agentd/1', busy: !!(job && (job.state === 'thinking' || job.state === 'running')), brain: BRAIN, maxSteps: MAX_STEPS });
    if (req.method === 'GET' && path === '/task') return send(res, 200, job || { state: 'idle' });
    if (req.method === 'POST' && path === '/task') {
      if (ALLOW.indexOf(ip) < 0) return send(res, 403, { error: 'not allowed from ' + ip });
      var s = ''; req.setEncoding('utf8');
      req.on('data', function (d) { s += d; if (s.length > 4000) req.destroy(); });
      req.on('end', function () {
        var b; try { b = JSON.parse(s); } catch (e) { return send(res, 400, { error: 'json' }); }
        if (!b.task || typeof b.task !== 'string' || b.task.length > 1000) return send(res, 400, { error: 'task: a string up to 1000 chars' });
        if (job && (job.state === 'thinking' || job.state === 'running')) return send(res, 409, { error: 'busy', id: job.id });
        var j = solve(b.task, Math.max(1, Math.min(40, +b.steps || MAX_STEPS)));
        send(res, 200, { id: j.id, maxSteps: j.maxSteps });
      });
      return;
    }
    send(res, 404, { error: 'not found' });
  });
  server.listen(opts.port || PORT, opts.host || '0.0.0.0', function () { if (!opts.quiet) console.log('agentd ' + NAME + ' on :' + (opts.port || PORT) + ', brain ' + BRAIN + ', step limit ' + MAX_STEPS); });
  return { server: server };
}

module.exports = { create: create, command: command, cut: cut, DONE: DONE };
if (require.main === module) create();
