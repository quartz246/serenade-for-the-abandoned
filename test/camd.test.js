// camd (board 7's camera daemon) against a fake v4l2-ctl that prints small JPEGs and keeps running.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CAMD = new URL('../kit/board/camd.js', import.meta.url).pathname;
const jpeg = (tag) => Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.from(tag), Buffer.from([0xFF, 0xD9])]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path: p }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on('error', reject);
  });
}
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { /* not up yet */ }
    if (Date.now() > end) throw new Error('timed out');
    await wait(50);
  }
}

// Frames are split across odd chunk boundaries on purpose; after A, B, C the script repeats C and keeps running.
function fakeV4l2(dir, log) {
  const file = path.join(dir, 'fake-v4l2');
  fs.writeFileSync(file, `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');
const j = (t) => Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.from(t), Buffer.from([0xFF, 0xD9])]);
const A = j('frame-A'), B = j('frame-B'), C = j('frame-C');
const first = Buffer.concat([A, B.slice(0, 5)]);
process.stdout.write(first);
setTimeout(() => { process.stdout.write(Buffer.concat([B.slice(5), C])); }, 100);
setInterval(() => process.stdout.write(C), 100);
`, { mode: 0o755 });
  return file;
}

async function withCamd(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camd-'));
  const log = path.join(dir, 'args.log');
  const port = 18000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [CAMD], { env: { ...process.env, PORT: String(port), V4L2: fakeV4l2(dir, log) }, stdio: 'ignore' });
  try {
    await until(async () => (await get(port, '/status')).status === 200);
    await fn(port, log);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('camd /frame.jpg returns the latest whole JPEG, even when frames arrive split across chunks', async () => {
  await withCamd(async (port) => {
    const r = await until(async () => { const x = await get(port, '/frame.jpg'); return x.status === 200 && x.body.equals(jpeg('frame-C')) && x; });
    assert.equal(r.headers['content-type'], 'image/jpeg');
    assert.equal(Number(r.headers['content-length']), r.body.length);
  });
});

test('camd runs v4l2-ctl on /dev/video0, 640x480 MJPG, streaming to stdout', async () => {
  await withCamd(async (port, log) => {
    await until(() => fs.existsSync(log));
    const line = fs.readFileSync(log, 'utf8').split('\n')[0];
    assert.match(line, /-d \/dev\/video0/);
    assert.match(line, /width=640,height=480,pixelformat=MJPG/);
    assert.match(line, /--stream-mmap/);
    assert.match(line, /--stream-to=-/);
  });
});

test('camd /stream sends multipart parts, each one a whole JPEG', async () => {
  await withCamd(async (port) => {
    await until(async () => (await get(port, '/frame.jpg')).status === 200);
    const got = await new Promise((resolve, reject) => {
      const req = http.get({ port, host: '127.0.0.1', path: '/stream' }, (res) => {
        assert.match(res.headers['content-type'], /^multipart\/x-mixed-replace; boundary=/);
        const chunks = [];
        let size = 0;
        res.on('data', (d) => {
          chunks.push(d); size += d.length;
          if (size > 300) { req.destroy(); resolve({ ct: res.headers['content-type'], body: Buffer.concat(chunks) }); }
        });
      });
      req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
      setTimeout(() => reject(new Error('no stream data')), 5000);
    });
    const boundary = got.ct.split('boundary=')[1];
    const text = got.body.toString('latin1');
    assert.ok(text.startsWith('--' + boundary + '\r\nContent-Type: image/jpeg\r\nContent-Length: '));
    assert.ok(got.body.includes(jpeg('frame-C')), 'a part carries the whole frame');
    assert.ok((text.match(new RegExp('--' + boundary, 'g')) || []).length >= 2, 'more than one part');
  });
});

test('camd /status counts frames and they keep growing', async () => {
  await withCamd(async (port) => {
    const a = await until(async () => { const s = JSON.parse((await get(port, '/status')).body); return s.frames >= 3 && s; });
    assert.equal(typeof a.fps, 'number');
    assert.ok(!Number.isNaN(Date.parse(a.since)), 'since is a date');
    await wait(400);
    const b = JSON.parse((await get(port, '/status')).body);
    assert.ok(b.frames > a.frames, 'frames grow while the camera runs');
    assert.ok(b.fps > 0);
  });
});

test('camd answers 404 for unknown paths and 503 on /frame.jpg before any frame', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camd-'));
  const file = path.join(dir, 'silent');
  fs.writeFileSync(file, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const port = 19000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [CAMD], { env: { ...process.env, PORT: String(port), V4L2: file }, stdio: 'ignore' });
  try {
    await until(async () => (await get(port, '/status')).status === 200);
    assert.equal((await get(port, '/frame.jpg')).status, 503);
    assert.equal((await get(port, '/nope')).status, 404);
    assert.equal(JSON.parse((await get(port, '/status')).body).frames, 0);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
