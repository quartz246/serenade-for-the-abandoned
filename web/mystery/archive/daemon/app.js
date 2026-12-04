// DAEMON — The Listening Station. Client for server/mystery-server.js.
// The detective sits in the security room: an aisle map, a CRT monitor, a wall of seven camera eyes.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const POS = { 1: [80, 430], 3: [80, 300], 5: [80, 170], 2: [280, 430], 4: [280, 300], 6: [280, 170], 7: [180, 58] };
  const S = {
    minds: {}, sees: {}, hours: [1, 2, 3, 4, 5, 6], rules: {},
    alive: [1, 2, 3, 4, 5, 6, 7], night: 0, notes: [], deaths: [], questionsLeft: 0, phase: 'title',
    sel: null, erased: [], pending: false, ws: null, tapes: {}, myMarks: {},
  };
  const name = (m) => (+m === 0 ? 'Your eye' : S.minds[m]?.name || 'G' + m);
  const color = (m) => (+m === 0 ? '#d9d2bf' : S.minds[m]?.color || '#888');
  const isSteady = (v, m) => Array.isArray(v) && v.includes(+m);
  const isFlicker = (v) => Array.isArray(v) && v.length === 1 && v[0] < 0;
  const sees = (m) => (+m === 0 ? (S.watch ? [S.watch] : []) : (S.sees[m] || []).map(Number));
  const alive = (m) => S.alive.includes(+m);
  const pad = (n) => String(n).padStart(2, '0');
  const show = (id) => { document.querySelectorAll('.screen').forEach((e) => e.classList.remove('on')); $(id).classList.add('on'); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };
  const latest = () => S.deaths[S.deaths.length - 1];
  const saveMarks = () => { try { if (S.gid) sessionStorage.setItem('daemon-marks-' + S.gid, JSON.stringify(S.myMarks)); } catch {} };
  const loadMarks = () => { try { S.myMarks = JSON.parse(sessionStorage.getItem('daemon-marks-' + S.gid) || '{}'); } catch { S.myMarks = {}; } };

  // ================= audio: a room, a choir that is not quite a choir, the static =================
  const A = { ctx: null, master: null, verb: null, muted: false, hiss: null };
  function audioInit() {
    if (A.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    A.ctx = new C(); A.master = A.ctx.createGain(); A.master.gain.value = 0.8; A.master.connect(A.ctx.destination);
    A.verb = A.ctx.createConvolver(); const len = A.ctx.sampleRate * 4.5; const ir = A.ctx.createBuffer(2, len, A.ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    A.verb.buffer = ir; const vlp = A.ctx.createBiquadFilter(); vlp.type = 'lowpass'; vlp.frequency.value = 2200; const vg = A.ctx.createGain(); vg.gain.value = 0.55;
    A.verb.connect(vlp).connect(vg).connect(A.master);
    const pad = A.ctx.createGain(); pad.gain.value = 0; const vowel = A.ctx.createBiquadFilter(); vowel.type = 'bandpass'; vowel.frequency.value = 700; vowel.Q.value = 1.4;
    pad.connect(vowel); vowel.connect(A.master); vowel.connect(A.verb);
    for (const f of [73.4, 77.8, 110, 116.5, 146.8]) {
      const o = A.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const lfo = A.ctx.createOscillator(); lfo.frequency.value = 0.03 + Math.random() * 0.05; const lg = A.ctx.createGain(); lg.gain.value = f * 0.004; lfo.connect(lg).connect(o.frequency); lfo.start();
      const g = A.ctx.createGain(); g.gain.value = 0.016; o.connect(g).connect(pad); o.start();
    }
    const vl = A.ctx.createOscillator(); vl.frequency.value = 0.045; const vlg = A.ctx.createGain(); vlg.gain.value = 260; vl.connect(vlg).connect(vowel.frequency); vl.start();
    const sub = A.ctx.createOscillator(); sub.frequency.value = 36.7; const sg = A.ctx.createGain(); sg.gain.value = 0.14; sub.connect(sg).connect(A.master); sub.start();
    pad.gain.linearRampToValueAtTime(1, A.ctx.currentTime + 6);
    // the monitor's hiss: loops forever, its level follows how broken the picture is
    const n = A.ctx.createBufferSource(); n.buffer = noiseBuf(3); n.loop = true;
    const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.7;
    A.hiss = A.ctx.createGain(); A.hiss.gain.value = 0; n.connect(bp).connect(A.hiss).connect(A.master); n.start();
    setInterval(() => { if (!A.muted && Math.random() < 0.5) (Math.random() < 0.5 ? creak : drip)(); }, 5600);
  }
  function hiss(level) { if (A.hiss) A.hiss.gain.setTargetAtTime(level, A.ctx.currentTime, 0.08); }
  function noiseBuf(sec = 2) { const b = A.ctx.createBuffer(1, A.ctx.sampleRate * sec, A.ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
  function toRoom(node, dry = 0.4) { const p = A.ctx.createStereoPanner ? A.ctx.createStereoPanner() : A.ctx.createGain(); if (p.pan) p.pan.value = Math.random() * 1.6 - 0.8; const d = A.ctx.createGain(); d.gain.value = dry; node.connect(p); p.connect(d).connect(A.master); p.connect(A.verb); }
  function creak() {
    if (!A.ctx) return; const t = A.ctx.currentTime; const o = A.ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(90 + Math.random() * 60, t); o.frequency.linearRampToValueAtTime(140 + Math.random() * 120, t + 0.9);
    const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 9;
    const am = A.ctx.createOscillator(); am.frequency.value = 22 + Math.random() * 20; const ag = A.ctx.createGain(); ag.gain.value = 0.5; am.connect(ag);
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1); ag.connect(g.gain);
    o.connect(bp).connect(g); toRoom(g, 0.15); o.start(t); am.start(t); o.stop(t + 1.2); am.stop(t + 1.2);
  }
  function drip() {
    if (!A.ctx) return; const t = A.ctx.currentTime; const o = A.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(1800 + Math.random() * 900, t); o.frequency.exponentialRampToValueAtTime(500, t + 0.12);
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g); toRoom(g, 0.1); o.start(t); o.stop(t + 0.3);
  }
  function whisper(dur = 1.8) {
    if (!A.ctx) return; const t = A.ctx.currentTime; const n = A.ctx.createBufferSource(); n.buffer = noiseBuf(dur + 0.2);
    const f1 = A.ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 8; const f2 = A.ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 10;
    const vowels = [[700, 1200], [400, 2000], [300, 900], [600, 1700]];
    let k = 0; for (let x = 0; x < dur; x += 0.22) { const [a, b] = vowels[k++ % vowels.length]; f1.frequency.setValueAtTime(a, t + x); f2.frequency.setValueAtTime(b, t + x); }
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const mix = A.ctx.createGain(); n.connect(f1).connect(mix); n.connect(f2).connect(mix); mix.connect(g); toRoom(g, 0.35); n.start(t); n.stop(t + dur + 0.1);
  }
  function sting() {
    tremor(); if (!A.ctx) return; const t = A.ctx.currentTime;
    const boom = A.ctx.createOscillator(); boom.frequency.setValueAtTime(110, t); boom.frequency.exponentialRampToValueAtTime(28, t + 1.8);
    const bg = A.ctx.createGain(); bg.gain.setValueAtTime(0.0001, t); bg.gain.exponentialRampToValueAtTime(0.7, t + 0.02); bg.gain.exponentialRampToValueAtTime(0.0001, t + 2.2); boom.connect(bg); toRoom(bg, 0.8); boom.start(t); boom.stop(t + 2.3);
    const tear = A.ctx.createBufferSource(); tear.buffer = noiseBuf(1.5); const hp = A.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.setValueAtTime(400, t); hp.frequency.exponentialRampToValueAtTime(6000, t + 1.2);
    const tg = A.ctx.createGain(); tg.gain.setValueAtTime(0.3, t); tg.gain.exponentialRampToValueAtTime(0.0001, t + 1.4); tear.connect(hp).connect(tg); toRoom(tg, 0.5); tear.start(t);
    for (const f of [146.8, 155.6, 207.7, 220]) { const o = A.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t + 0.2); o.frequency.linearRampToValueAtTime(f * 0.97, t + 4);
      const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(300, t + 0.2); lp.frequency.linearRampToValueAtTime(1600, t + 2.5);
      const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + 0.2); g.gain.exponentialRampToValueAtTime(0.06, t + 2.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.5); o.connect(lp).connect(g); toRoom(g, 0.3); o.start(t + 0.2); o.stop(t + 4.6); }
    setTimeout(() => whisper(2.4), 900);
  }
  // a tape being pulled: a relay clunk, a motor whine
  function clunk() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    const o = A.ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.08);
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.connect(g); toRoom(g, 0.6); o.start(t); o.stop(t + 0.15);
    const w = A.ctx.createOscillator(); w.type = 'sawtooth'; w.frequency.setValueAtTime(180, t + 0.1); w.frequency.linearRampToValueAtTime(420, t + 0.9);
    const wl = A.ctx.createBiquadFilter(); wl.type = 'lowpass'; wl.frequency.value = 900;
    const wg = A.ctx.createGain(); wg.gain.setValueAtTime(0.0001, t + 0.1); wg.gain.exponentialRampToValueAtTime(0.03, t + 0.3); wg.gain.exponentialRampToValueAtTime(0.0001, t + 1); w.connect(wl).connect(wg); toRoom(wg, 0.5); w.start(t + 0.1); w.stop(t + 1.05);
  }
  function chime() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const [f, d] of [[523.25 * 0.985, 0], [622.25, 0.18], [392 * 1.01, 0.42]]) { const o = A.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.07, t + d + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.8); o.connect(g); toRoom(g, 0.5); o.start(t + d); o.stop(t + d + 1.9); }
  }
  function heartbeat() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const d of [0, 0.3]) { const o = A.ctx.createOscillator(); o.frequency.setValueAtTime(62, t + d); o.frequency.exponentialRampToValueAtTime(38, t + d + 0.16); const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.45, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.28); o.connect(g).connect(A.master); o.start(t + d); o.stop(t + d + 0.3); }
  }
  // voices: minds through a small speaker; IT through a ring modulator with a second, slower voice under it
  const vq = []; let vPlaying = false; const vcache = {};
  function playVoice(id, opts = {}) { if (!id || !A.ctx) return; vq.push([id, opts]); if (!vPlaying) nextVoice(); }
  async function nextVoice() {
    const item = vq.shift(); if (!item) { vPlaying = false; return; } vPlaying = true;
    const [id, opts] = item;
    try {
      const audio = vcache[id] || (vcache[id] = await A.ctx.decodeAudioData(await (await fetch('/tts/' + id)).arrayBuffer()));
      const src = A.ctx.createBufferSource(); src.buffer = audio;
      const out = A.ctx.createGain(); out.gain.value = 1.15;
      if (opts.it) {
        const ring = A.ctx.createGain(); ring.gain.value = 0; const car = A.ctx.createOscillator(); car.frequency.value = 38; const cg = A.ctx.createGain(); cg.gain.value = 0.9; car.connect(cg).connect(ring.gain); car.start();
        const dry = A.ctx.createGain(); dry.gain.value = 0.55; src.connect(dry).connect(out); src.connect(ring).connect(out);
        const low = A.ctx.createBufferSource(); low.buffer = audio; low.playbackRate.value = 0.71; const lg = A.ctx.createGain(); lg.gain.value = 0.28; low.connect(lg).connect(A.verb); low.start();
        const wet = A.ctx.createGain(); wet.gain.value = 0.7; out.connect(wet).connect(A.verb); out.connect(A.master);
        src.onended = () => { car.stop(); setTimeout(nextVoice, 500); };
      } else {
        const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500;
        const hp = A.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 150;
        src.connect(hp).connect(lp).connect(out); out.connect(A.master); const wet = A.ctx.createGain(); wet.gain.value = 0.3; out.connect(wet).connect(A.verb);
        src.onended = () => setTimeout(nextVoice, 350);
      }
      src.start();
    } catch { setTimeout(nextVoice, 100); }
  }
  function tremor() { document.body.classList.remove('tremor'); void document.body.offsetWidth; document.body.classList.add('tremor'); }
  $('#mute').onclick = () => { A.muted = !A.muted; if (A.master) A.master.gain.value = A.muted ? 0 : 0.8; $('#mute').textContent = A.muted ? '×' : '♪'; };

  // ================= the picture: a CCTV feed of two machines in the aisle =================
  const NOISE = [];
  for (let k = 0; k < 6; k++) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 200; const x = c.getContext('2d'); const im = x.createImageData(320, 200);
    for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    x.putImageData(im, 0, 0); NOISE.push(c);
  }
  function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

  // spec: { mode: live|play|shut|blind|nosignal|pending|standby, eye, targets:[{m, cols}], presence, night, hour, elapsed }
  function drawFeed(c, W, H, spec, t, small = false) {
    const s = W / 960;
    c.save(); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#030505'; c.fillRect(0, 0, W, H);
    let noiseA = 0.1, glitch = 0.03;
    if (spec.mode === 'live' || spec.mode === 'play') {
      drawRoom(c, W, H, s);
      spec.targets.forEach((tg, i) => drawBoard(c, W, H, s, tg, i, t, spec));
      if (spec.presence != null && Math.sin(t / 400) > 0.93) drawPresence(c, W, H, s, spec.presence, t);
      noiseA = 0.06; glitch = 0.008;
      if (spec.mode === 'play') { noiseA = 0.09; glitch = 0.015; if (spec.elapsed < 500) { noiseA = 0.5 - spec.elapsed / 1200; glitch = 0.3; } }
    } else if (spec.mode === 'shut') {
      const b = 0.025 + 0.02 * Math.sin(t / 900); c.fillStyle = `rgba(120,140,135,${b})`; c.fillRect(0, 0, W, H); noiseA = 0.05; glitch = 0.01;
    } else if (spec.mode === 'blind' || spec.mode === 'pending') { noiseA = spec.mode === 'blind' ? 0.75 : 0.5; glitch = 0.12; }
    else if (spec.mode === 'nosignal') { c.fillStyle = '#060a10'; c.fillRect(0, 0, W, H); noiseA = 0.06; }
    else { noiseA = 0.2; glitch = 0.02; }  // standby
    // static
    c.imageSmoothingEnabled = true; c.globalAlpha = noiseA; c.globalCompositeOperation = spec.mode === 'blind' || spec.mode === 'pending' ? 'source-over' : 'screen';
    c.drawImage(NOISE[(Math.random() * NOISE.length) | 0], 0, 0, W, H); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    if (spec.mode === 'blind') drawThing(c, W, H, s, t);
    // tears and colour bleed
    if (!small) {
      const tears = Math.random() < glitch ? 1 + ((Math.random() * 3) | 0) : 0;
      for (let k = 0; k < tears; k++) { const y = Math.random() * H, h = (4 + Math.random() * 40) * s, dx = (Math.random() - 0.5) * 80 * s; c.drawImage(c.canvas, 0, y, W, h, dx, y, W, h); }

    }
    // rolling bar, scanlines, vignette
    const ry = ((t / 22) % (H + 300)) - 150; const rg = c.createLinearGradient(0, ry - 80 * s, 0, ry + 80 * s); rg.addColorStop(0, 'rgba(255,255,255,0)'); rg.addColorStop(0.5, 'rgba(200,255,240,.025)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = rg; c.fillRect(0, ry - 80 * s, W, 160 * s);
    c.fillStyle = 'rgba(0,0,0,.28)'; const step = Math.max(2, 3 * s); for (let y = 0; y < H; y += step) c.fillRect(0, y, W, step / 2.6);
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.75)'); c.fillStyle = vg; c.fillRect(0, 0, W, H);
    if (!small) osd(c, W, H, s, spec, t);
    c.restore();
  }
  function drawRoom(c, W, H, s) {
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#020404'); g.addColorStop(0.45, '#081110'); g.addColorStop(1, '#0b1514'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    const vx = W / 2, vy = H * 0.36; c.strokeStyle = 'rgba(90,140,130,.10)'; c.lineWidth = 1.2 * s;
    c.beginPath(); for (const x of [-0.2, 0.15, 0.85, 1.2]) { c.moveTo(vx, vy); c.lineTo(W * x, H); } for (const x of [-0.2, 1.2]) { c.moveTo(vx, vy); c.lineTo(W * x, 0); } c.stroke();
    // shelving uprights receding
    c.strokeStyle = 'rgba(90,140,130,.07)'; c.beginPath();
    for (let k = 1; k < 7; k++) { const f = Math.pow(0.72, k); const xl = vx - (vx + W * 0.2) * f, xr = vx + (W * 1.2 - vx) * f, yt = vy - vy * f, yb = vy + (H - vy) * f; c.moveTo(xl, yt); c.lineTo(xl, yb); c.moveTo(xr, yt); c.lineTo(xr, yb); }
    c.stroke();
  }
  function drawBoard(c, W, H, s, tg, i, t, spec) {
    const cx = spec.targets.length === 1 ? W / 2 : W * (0.29 + 0.42 * i), cy = H * 0.54, bw = 230 * s, bh = 150 * s, x = cx - bw / 2, y = cy - bh / 2;
    const flick = isFlicker(tg.cols);
    const cols = flick ? [-tg.cols[0]] : tg.cols, gone = cols === null, two = cols && cols.length > 1;
    // a flickering light stutters: mostly on, dropping out in uneven beats
    const on = !flick || ((Math.sin(t / 53) + Math.sin(t / 131) + Math.sin(t / 17)) > -0.6);
    const lit = cols && cols.length && on ? cols[0] : null;
    if (lit) for (const m of cols) {
      const h = c.createRadialGradient(cx, y, 10 * s, cx, y, 300 * s); h.addColorStop(0, rgba(color(m), two ? 0.22 : 0.3)); h.addColorStop(1, rgba(color(m), 0));
      c.globalCompositeOperation = 'lighter'; c.fillStyle = h; c.fillRect(cx - 320 * s, y - 320 * s, 640 * s, 640 * s); c.globalCompositeOperation = 'source-over';
    }
    c.fillStyle = gone ? '#070a0a' : '#0c2422'; c.fillRect(x, y, bw, bh); c.strokeStyle = gone ? '#1a1414' : '#1f4440'; c.lineWidth = 2 * s; c.strokeRect(x, y, bw, bh);
    c.fillStyle = '#050909'; c.fillRect(x + 22 * s, y + 46 * s, 54 * s, 44 * s); c.fillRect(x + 100 * s, y + 52 * s, 34 * s, 34 * s); c.fillRect(x + 150 * s, y + 98 * s, 56 * s, 26 * s);
    c.fillStyle = gone ? '#141010' : '#3b5a4f'; for (let k = 0; k < 14; k++) c.fillRect(x + 18 * s + k * 14 * s, y + bh - 14 * s, 6 * s, 6 * s);
    c.font = `${13 * s}px VT323, monospace`; c.fillStyle = 'rgba(160,200,190,.35)'; c.fillText('intel GALILEO', x + 104 * s, y + 42 * s);
    // the light
    const lx = x + 14 * s, ly = y + 12 * s, lw = bw - 28 * s, lh = 13 * s;
    if (gone) {
      c.strokeStyle = 'rgba(160,60,70,.5)'; c.lineWidth = 1.5 * s; c.beginPath(); c.moveTo(x + 30 * s, y); c.lineTo(x + 90 * s, y + 70 * s); c.lineTo(x + 70 * s, y + 90 * s); c.lineTo(x + 140 * s, y + bh); c.stroke();
    } else if (!lit) { c.fillStyle = '#0f1414'; c.fillRect(lx, ly, lw, lh); }
    else {
      c.shadowBlur = 34 * s; c.shadowColor = color(lit);
      if (two) { c.fillStyle = color(cols[0]); c.fillRect(lx, ly, lw / 2, lh); c.shadowColor = color(cols[1]); c.fillStyle = color(cols[1]); c.fillRect(lx + lw / 2, ly, lw / 2, lh); }
      else { c.fillStyle = color(lit); c.fillRect(lx, ly, lw, lh); }
      c.shadowBlur = 0; c.fillStyle = 'rgba(255,255,255,.5)'; c.fillRect(lx, ly + lh * 0.35, lw, lh * 0.25);
    }
    // what the camera reads off the machine
    c.font = `${24 * s}px VT323, monospace`; c.textAlign = 'center';
    c.fillStyle = 'rgba(210,220,210,.8)'; c.fillText(`G${tg.m} · ${name(tg.m).toUpperCase()}`, cx, y + bh + 30 * s);
    const read = gone ? 'ERASED' : !cols.length ? 'LIGHT OFF' : flick ? 'LIGHT BLINKING' : two ? 'TWO COLOURS: ' + cols.map((m) => name(m).toUpperCase()).join(' + ') : 'LIGHT ON';
    c.fillStyle = gone ? 'rgba(200,70,80,.85)' : !cols.length ? 'rgba(170,160,200,.95)' : flick ? 'rgba(240,200,120,.95)' : two ? 'rgba(255,120,130,.95)' : rgba(color(cols[0]), 0.95);
    c.font = `${28 * s}px VT323, monospace`; c.fillText(read, cx, y + bh + 58 * s);
    if (spec.mode === 'play') {
      const mean = gone ? '' : !cols.length ? 'asleep... or out being IT' : flick ? 'broken bulb... or IT\'s fake light' : two ? 'IT was here, in a costume' : 'was at home';
      c.font = `${22 * s}px VT323, monospace`; c.fillStyle = 'rgba(210,220,210,.75)'; c.fillText(mean, cx, y + bh + 82 * s);
    }
    c.textAlign = 'left';
  }
  // something stands beside the machine that is being emptied. It has no face you could name.
  function drawPresence(c, W, H, s, i, t) {
    const cx = W * (0.29 + 0.42 * i) + 150 * s, top = H * 0.2;
    const g = c.createLinearGradient(cx, top, cx, H * 0.95); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.3, 'rgba(0,0,0,.8)'); g.addColorStop(1, 'rgba(0,0,0,.5)');
    c.fillStyle = g; c.beginPath(); c.moveTo(cx - 30 * s, H * 0.95); c.quadraticCurveTo(cx - 60 * s, top + 80 * s, cx, top); c.quadraticCurveTo(cx + 70 * s, top + 120 * s, cx + 40 * s, H * 0.95); c.fill();
    c.fillStyle = 'rgba(230,230,210,.55)'; for (let k = 0; k < 9; k++) { const a = k * 2.4 + t / 2000; c.fillRect(cx + Math.cos(a) * 16 * s, top + 60 * s + Math.sin(a * 1.7) * 30 * s + k * 4 * s, 2 * s, 2 * s); }
  }
  // the blinded eye: static, and sometimes something looking back out of it
  function drawThing(c, W, H, s, t) {
    const ph = (t % 2600) / 2600;
    if (ph > 0.82 && ph < 0.9) {
      c.globalAlpha = 0.35; c.fillStyle = '#000'; c.beginPath(); c.ellipse(W / 2, H / 2, 260 * s, 110 * s, 0, 0, Math.PI * 2); c.fill();
      c.globalAlpha = 0.5; c.fillStyle = '#d8d2bf'; c.beginPath(); c.ellipse(W / 2, H / 2, 58 * s, 58 * s, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#000'; c.beginPath(); c.ellipse(W / 2, H / 2, 8 * s, 46 * s, 0, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1;
    }
    if (ph > 0.4 && ph < 0.44) { c.font = `${46 * s}px VT323, monospace`; c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.35)'; c.fillText(['I AM IN THE WIRE', 'YOU ARE ALSO NOISE', 'LOOK CLOSER'][((t / 2600) | 0) % 3], W / 2, H * 0.3); c.textAlign = 'left'; }
  }
  function osd(c, W, H, s, spec, t) {
    c.font = `${30 * s}px VT323, monospace`; c.fillStyle = 'rgba(225,235,225,.9)'; c.shadowColor = '#000'; c.shadowBlur = 4 * s;
    const blink = ((t / 600) | 0) % 2 === 0;
    if (spec.eye != null) c.fillText(spec.eye === 0 ? 'YOUR CAMERA (BY THE DOOR)' : `${name(spec.eye).toUpperCase()}'S CAMERA`, 28 * s, 46 * s);
    const right = spec.mode === 'live' ? (blink ? '● LIVE NOW' : '  LIVE NOW') : spec.mode === 'play' ? (spec.elapsed > 9000 ? '❚❚ VIDEO' : '▶ VIDEO') : spec.mode === 'pending' ? 'LOADING' : '';
    c.textAlign = 'right'; c.fillStyle = spec.mode === 'live' ? 'rgba(255,80,90,.95)' : 'rgba(225,235,225,.9)'; c.fillText(right, W - 28 * s, 46 * s); c.textAlign = 'left';
    c.fillStyle = 'rgba(225,235,225,.9)';
    if (spec.mode === 'play' || spec.mode === 'blind' || spec.mode === 'shut') {
      const secs = Math.min(59, Math.floor((spec.elapsed || 0) / 1000));
      const dd = S.deaths.find((x) => x.night === spec.night);
      c.fillText(`NIGHT ${spec.night} · ${dd ? 'WHEN ' + name(dd.victim).toUpperCase() + ' WAS ERASED' : spec.hour + ' A.M.'}`, 28 * s, 80 * s);
      c.textAlign = 'right'; c.fillText(`0${spec.hour}:00:${pad(secs)}`, W - 28 * s, 80 * s); c.textAlign = 'left';
    } else if (spec.mode === 'live') { const d = new Date(); c.fillText(`MORNING   ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, 28 * s, 80 * s); }
    c.font = `${44 * s}px VT323, monospace`; c.textAlign = 'center';
    const who = spec.eye ? name(spec.eye).toUpperCase() : '';
    const big = { shut: `CAMERA SHUT · ${who} WAS ASLEEP`, blind: 'STATIC · IT BROKE THIS VIDEO', nosignal: 'NO SIGNAL · ERASED', standby: spec.eye === 0 ? 'POINT YOUR CAMERA AT A MACHINE' : 'TAP A MACHINE TO LOOK', pending: 'LOADING VIDEO' + '.'.repeat(1 + (((t / 400) | 0) % 3)) }[spec.mode];
    if (big && (spec.mode !== 'blind' || blink)) c.fillText(big, W / 2, H / 2 + (spec.mode === 'pending' ? 0 : 14 * s));
    if (spec.mode === 'pending') { c.font = `${26 * s}px VT323, monospace`; c.fillText(`NIGHT ${spec.night} · 0${spec.hour}:00`, W / 2, H / 2 + 40 * s); }
    c.textAlign = 'left'; c.shadowBlur = 0;
  }

  // ================= the monitor and the wall =================
  const feed = $('#feed'), fctx = feed.getContext('2d');
  const MON = { mode: 'standby', eye: null, tape: null, t0: 0 };
  function liveSpec(eye) {
    if (eye == null) return { mode: 'standby' };
    if (eye === 0) return S.watch ? { mode: 'live', eye: 0, targets: [{ m: S.watch, cols: [S.watch] }] } : { mode: 'standby', eye: 0 };
    if (!alive(eye)) return { mode: 'nosignal', eye };
    return { mode: 'live', eye, targets: sees(eye).map((m) => ({ m, cols: alive(m) ? [m] : null })) };
  }
  function tapeSpec(tp, elapsed) {
    const base = { eye: tp.witness, night: tp.night, hour: tp.hour, elapsed };
    if (tp.blinded) return { ...base, mode: 'blind' };
    if (tp.saw === null) return { ...base, mode: 'shut' };
    const d = S.deaths.find((x) => x.night === tp.night);
    const targets = Object.entries(tp.saw).map(([m, cols]) => ({ m: +m, cols }));
    const pi = targets.findIndex((x) => d && x.m === d.victim && x.cols && x.cols.length > 1);
    return { ...base, mode: 'play', targets, presence: pi >= 0 ? pi : null };
  }
  function monSpec(now) {
    if (MON.mode === 'tape') return tapeSpec(MON.tape, now - MON.t0);
    if (MON.mode === 'pending') return { mode: 'pending', eye: MON.eye, night: MON.night, hour: MON.hour };
    return liveSpec(MON.eye);
  }
  const HISS = { live: 0.006, play: 0.012, shut: 0.003, blind: 0.06, pending: 0.045, nosignal: 0.004, standby: 0.02 };
  let lastWall = 0;
  function frame(now) {
    if (S.phase !== 'title' && $('#game').classList.contains('on')) {
      const spec = monSpec(now);
      drawFeed(fctx, feed.width, feed.height, spec, now);
      hiss(A.muted ? 0 : (HISS[spec.mode] || 0) * (spec.mode === 'play' && spec.elapsed < 700 ? 5 : 1));
      if (now - lastWall > 450) { lastWall = now; for (const cam of CAMS) drawFeed(cam.ctx, cam.c.width, cam.c.height, liveSpec(cam.m), now, true); }
    } else hiss(0);
    requestAnimationFrame(frame);
  }
  const CAMS = [];
  function buildWall() {
    const wall = $('#wall'); wall.innerHTML = ''; CAMS.length = 0;
    for (const m of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const b = document.createElement('button'); b.className = 'cam' + (m === 0 ? ' door' : ''); b.dataset.m = m;
      const c = document.createElement('canvas'); c.width = 192; c.height = 120; b.appendChild(c);
      const tag = document.createElement('span'); tag.className = 'tag'; b.appendChild(tag);
      b.onclick = () => { if (m === 0 || alive(m)) selectEye(m); };
      wall.appendChild(b); CAMS.push({ m, c, ctx: c.getContext('2d'), b, tag });
    }
  }
  function renderWall() {
    const d = latest();
    for (const cam of CAMS) {
      cam.b.classList.toggle('sel', S.sel === cam.m); cam.b.classList.toggle('dead', cam.m !== 0 && !alive(cam.m));
      const blinded = d && d.blind === cam.m;
      cam.tag.innerHTML = cam.m === 0 ? `<span>YOU → ${S.watch ? `<span style="color:${color(S.watch)}">${esc(name(S.watch).toUpperCase())}</span>` : '?'}</span>${blinded ? ' <span style="color:#ff5a6e">STATIC</span>' : ''}`
        : `<span style="color:${color(cam.m)}">${esc(name(cam.m).toUpperCase())}</span>${blinded ? ' <span style="color:#ff5a6e">STATIC</span>' : ''}`;
    }
  }
  function selectEye(m) { S.sel = m; MON.mode = 'live'; MON.eye = m; MON.tape = null; S.lastTape = null; $('#sub').innerHTML = ''; clunk(); renderAll(); }

  // ================= title static =================
  (function titleStatic() {
    const c = $('#title-static'), x = c.getContext('2d');
    const tick = () => { if ($('#title').classList.contains('on')) { c.width = 320; c.height = 200; x.drawImage(NOISE[(Math.random() * NOISE.length) | 0], 0, 0); } setTimeout(tick, 90); };
    tick();
  })();

  // ================= connection =================
  function connect() {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws');
    S.ws = ws;
    ws.onmessage = (e) => onMsg(JSON.parse(e.data));
    ws.onopen = () => { S.retries = 0; const gid = S.gid || (() => { try { return sessionStorage.getItem('daemon-gid'); } catch { return null; } })(); if (gid && S.phase !== 'over' && S.phase !== 'starting') ws.send(JSON.stringify({ type: 'resume', gid })); };
    ws.onclose = () => {
      if (S.ws !== ws) return;
      if (S.phase === 'title' || S.phase === 'over') { setTimeout(connect, 2000); return; }
      $('#lost').hidden = false; $('#lost-text').textContent = 'Lost the connection. Trying again…';
      S.retries = (S.retries || 0) + 1; setTimeout(connect, Math.min(8000, 1000 * S.retries));
    };
  }
  function send(m) {
    if (S.ws && S.ws.readyState === 1) { S.ws.send(JSON.stringify(m)); return true; }
    S.pending = false; $('#confirm').hidden = true;
    if (S.phase === 'title' || S.phase === 'starting') $('#title-err').textContent = 'Not connected yet. Try again in a second.';
    else { $('#lost').hidden = false; $('#lost-text').textContent = 'Lost the connection. Trying again…'; }
    renderAll(); return false;
  }
  function lostLine(inGame) {
    if (!inGame) return;
    $('#lost').hidden = false; $('#lost-text').textContent = 'This game was lost. Press Play again for a new one.'; $('#lost-again').hidden = false;
  }
  $('#lost-again').onclick = () => { $('#lost').hidden = true; $('#lost-again').hidden = true; $('#again').onclick(); };
  // back on the line: restore the game exactly where it was
  function resumed(m) {
    $('#lost').hidden = true; clearInterval(nightTimer); clearInterval(termTimer);
    S.gid = m.gid; loadMarks(); Object.assign(S, { alive: m.alive, night: m.night, notes: m.notes, deaths: m.deaths, questionsLeft: m.questionsLeft, watch: m.watch, phase: m.phase === 'dusk' ? 'morning' : m.phase, pending: false });
    for (const a of m.answers || []) S.tapes[a.night + ':' + a.witness] = a;
    if (m.phase === 'dusk') { S.phase = 'night'; send({ type: 'sleep' }); }
    if (S.phase === 'morning') { show('#game'); if (m.morning) deathCard(m.morning); $('#sub').textContent = 'Back again. Your game is right where you left it.'; }
    S.mapKey = null; renderAll();
  }
  const clog = (text) => { try { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify({ type: 'clientlog', text })); } catch {} };
  window.addEventListener('error', (e) => clog('js error: ' + e.message + ' @' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => clog('promise: ' + (e.reason && e.reason.message || e.reason)));
  setInterval(() => { if (S.ws && S.ws.readyState === 1) S.ws.send('{"type":"ping"}'); }, 20000);   // keep the line open through the proxy
  connect();

  function onMsg(m) {
    if (m.type === 'hello') { Object.assign(S, { minds: m.minds, sees: m.sees, hours: m.hours, rules: m.rules, unlock: m.unlock, voicesOn: m.voices }); buildWall(); }
    else if (m.type === 'error') { if (S.phase === 'title' || S.phase === 'starting') $('#title-err').textContent = m.text; else $('#sub').textContent = m.text; S.pending = false; if (MON.mode === 'pending') { MON.mode = 'live'; } renderAll(); }
    else if (m.type === 'night') startNight(m.night);
    else if (m.type === 'morning') morning(m);
    else if (m.type === 'state') { Object.assign(S, { alive: m.alive, night: m.night, notes: m.notes, deaths: m.deaths, questionsLeft: m.questionsLeft, watch: m.watch }); if (m.phase !== 'over') S.phase = m.phase; renderAll(); }
    else if (m.type === 'started') { try { sessionStorage.setItem('daemon-gid', m.gid); } catch {} S.gid = m.gid; }
    else if (m.type === 'resumed') resumed(m);
    else if (m.type === 'resume-failed') { try { sessionStorage.removeItem('daemon-gid'); } catch {} lostLine(S.phase !== 'title' && S.phase !== 'over'); }
    else if (m.type === 'answer') answer(m);
    else if (m.type === 'accused') accused(m);
    else if (m.type === 'end') { try { sessionStorage.removeItem('daemon-gid'); } catch {} end(m); }
  }

  $('#enter').onclick = () => { audioInit(); S.phase = 'starting'; send({ type: 'start' }); };

  // ================= night: the map breathes, IT types =================
  let nightTimer = null, termTimer = null;
  const TERM = ['> lights going out...', '> someone is awake', '> listening', '> the static is counting', '> a door opens in the wires', '> who is reading this?', '> I am not who I was', '> it is warm in the wires', '> one light is moving', '> 7 minds. 7 minds.', '> sleep, detective', '> I can hear you breathing', '> the hum is getting louder', '> do not look at the screen', '> almost there', '> shhh'];
  function term(line, red = false) { const p = $('#night-term'); const s = document.createElement('span'); if (red) s.className = 'r'; s.textContent = line + '\n'; p.appendChild(s); while (p.childNodes.length > 14) p.removeChild(p.firstChild); }
  function startNight(n) {
    S.phase = 'night'; show('#night'); $('#night-title').textContent = 'Night ' + n; $('#night-term').innerHTML = ''; S.lastTape = null;
    const svg = $('#night-map'); drawMap(svg, { interactive: false });
    const lamps = [...svg.querySelectorAll('.lamp')];
    clearInterval(nightTimer); clearInterval(termTimer);
    nightTimer = setInterval(() => { for (const l of lamps) l.style.opacity = Math.random() < 0.3 ? 0.05 : 0.4 + Math.random() * 0.6; }, 380);
    let i = (Math.random() * TERM.length) | 0;
    termTimer = setInterval(() => { const red = Math.random() < 0.18; term(TERM[i++ % TERM.length], red); if (red) whisper(1.2); }, 900);
    heartbeat(); setTimeout(heartbeat, 1200);
  }
  function morning(m) {
    clearInterval(nightTimer); clearInterval(termTimer);
    S.phase = 'morning'; S.night = m.night; S.alive = m.alive; S.pending = false;
    const go = () => {
      $('#it').hidden = true;
      $('#flash').classList.remove('go'); void $('#flash').offsetWidth; $('#flash').classList.add('go'); sting();
      show('#game');
      deathCard(m);
      MON.mode = S.sel && (S.sel === 0 || alive(S.sel)) ? 'live' : 'standby'; MON.eye = MON.mode === 'live' ? S.sel : null; if (MON.eye == null) S.sel = null;
      $('#sub').innerHTML = `${esc(name(m.victim))} was erased at ${m.hour} a.m. Watch videos of that moment. Whose light was ON?`;
      setTimeout(() => { playVoice(m.narratorVoice); playVoice(m.lastWordsVoice); }, 1500);
      S.mapKey = null; renderAll();
      if (m.newTricks && m.newTricks.length) setTimeout(() => showTrick(m.newTricks), 1200);
    };
    if (m.taunt) {
      $('#it-text').textContent = m.taunt; $('#it').hidden = false; whisper(2.4);
      playVoice(m.itVoice, { it: true });
      let done = false; const once = () => { if (!done) { done = true; go(); } };
      $('#it').onclick = once; setTimeout(once, 7000);
    } else go();
  }
  function deathCard(m) {
      const d = $('#death');
      d.innerHTML = `<div class="d-head">Night ${m.night}: <span style="color:${color(m.victim)}">${name(m.victim)}</span> was erased at ${m.hour} a.m.</div>
        ${m.lastWordsLine ? `<div class="d-words">${esc(name(m.victim))}'s last words: “${esc(m.lastWordsLine.replace(/^["“]|["”]$/g, ''))}”</div>` : ''}
        ${m.lastWords ? `<span class="stamp">IT WAS NOT ${esc(name(m.lastWords).toUpperCase())}</span>` : ''}
        ${m.blind === 0 ? `<div class="d-blind">📺 IT put static on <b>your own camera</b>. It was pointed at <b style="color:${color(m.door.target)}">${esc(name(m.door.target))}</b>. Why that one? 🤔</div>` : m.blind ? `<div class="d-blind">📺 IT put static on <b style="color:${color(m.blind)}">${esc(name(m.blind))}</b>'s camera. That camera watches ${sees(m.blind).map((x) => `<b style="color:${color(x)}">${esc(name(x))}</b>`).join(' and ')}. Why that one? 🤔</div>` : ''}
        ${m.door && !m.door.blinded ? `<div class="d-door">🎯 Your camera: ${esc(doorLine(m))}</div>` : ''}`;
  }

  // ================= map =================
  function drawMap(svg, { interactive }) {
    svg.innerHTML = '';
    const defs = el('defs', {}, svg);
    const f = el('filter', { id: svg.id + '-glow', x: '-80%', y: '-80%', width: '260%', height: '260%' }, defs); el('feGaussianBlur', { stdDeviation: '7' }, f);
    el('path', { d: 'M20 520 L20 20 L340 20 L340 520', fill: 'none', stroke: '#1d2b28', 'stroke-width': 2 }, svg);
    el('line', { x1: 130, y1: 522, x2: 230, y2: 522, stroke: '#b99a5b', 'stroke-width': 3, 'stroke-dasharray': '8 6' }, svg);
    const door = el('text', { x: 180, y: 538, 'text-anchor': 'middle', class: 'm-id' }, svg); door.textContent = 'DOOR';
    const d = latest(); const blindEye = interactive && d ? d.blind : null;
    const lines = el('g', {}, svg);
    for (const [w, ts] of Object.entries(S.sees)) for (const t of ts) {
      const [x1, y1] = POS[w], [x2, y2] = POS[t]; const mx = (x1 + x2) / 2 + (y1 === y2 ? 0 : (x1 < 180 ? 28 : -28)), my = (y1 + y2) / 2 + (y1 === y2 ? -30 : 0);
      el('path', { d: `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`, class: 'eye-line' + (+w === blindEye ? ' blinded' : ''), 'data-w': w }, lines);
    }
    for (let m = 1; m <= 7; m++) {
      const [x, y] = POS[m]; const dead = !alive(m) && S.night > 0;
      const g = el('g', { class: 'm-box' + (dead ? ' dead' : '') + (S.sel === m && interactive ? ' sel' : ''), transform: `translate(${x - 55} ${y - 34})` }, svg);
      if (!dead) el('rect', { x: 8, y: 8, width: 94, height: 52, rx: 4, fill: color(m), opacity: 0.35, filter: `url(#${svg.id}-glow)`, class: 'lamp breath' }, g);
      el('rect', { x: 0, y: 0, width: 110, height: 68, rx: 3, class: 'shell' }, g);
      el('rect', { x: 10, y: 50, width: 90, height: 6, rx: 2, fill: dead ? '#2a1a1c' : color(m), opacity: dead ? 1 : 0.9, class: 'lamp' }, g);
      el('circle', { cx: 92, cy: 16, r: 6, fill: '#061010', stroke: dead ? '#3a2226' : m === blindEye ? '#c4223a' : '#5fe3b8', 'stroke-width': 1.2 }, g);
      el('circle', { cx: 92, cy: 16, r: 2, fill: dead ? '#3a2226' : m === blindEye ? '#ff5a6e' : '#9ff' }, g);
      const t = el('text', { x: 10, y: 24, class: 'm-name' }, g); t.textContent = name(m);
      const id = el('text', { x: 10, y: 40, class: 'm-id' }, g); id.textContent = 'G' + m + (dead ? ' · ERASED' : '');
      if (!dead && m === blindEye) { const c = el('text', { x: 36, y: 40, class: 'blind-mark' }, g); c.textContent = 'BLINDED'; }
      else if (!dead && interactive && S.myMarks[m]) { const c = el('text', { x: 36, y: 40, class: 'mine-mark' }, g); c.textContent = 'NOT IT'; }
      if (dead) el('path', { d: 'M18 6 L40 30 L30 38 L60 64', stroke: '#5a2a32', 'stroke-width': 1.5, fill: 'none' }, g);
      if (interactive && !dead) g.addEventListener('click', () => selectEye(m));
    }
    if (interactive && S.watch && alive(S.watch)) { const [wx, wy] = POS[S.watch]; el('path', { d: `M180 522 L${wx} ${wy + 34}`, class: 'eye-line door-line' }, lines); }
    if (interactive && S.sel) for (const p of svg.querySelectorAll(`.eye-line[data-w="${S.sel}"]`)) p.classList.add('hot');
  }

  // ================= the deck: pull a recording, replay old ones =================
  const key = (night, eye) => night + ':' + eye;
  function renderDeck() {
    if (S.sel === 0) return renderDoorDeck();
    $('#who-name').innerHTML = S.sel ? `📷 <span style="color:${color(S.sel)}">${esc(name(S.sel))}</span>'s camera <span class="persona">sees ${sees(S.sel).map((x) => `<span style="color:${color(x)}">${esc(name(x))}</span>`).join(' & ')}</span>` : 'Tap a machine on the map';
    const box = $('#tapes'); box.innerHTML = '';
    if (S.sel && alive(S.sel)) for (const d of [...S.deaths].reverse()) {
      const tp = S.tapes[key(d.night, S.sel)] || S.notes.find((n) => n.night === d.night && n.witness === S.sel);
      const b = document.createElement('button');
      const label = `when ${esc(name(d.victim))} was erased <small>night ${d.night} · ${d.hour} a.m.</small>`;
      if (tp) { b.className = 'tape play'; b.innerHTML = `▶ Watch again: ${label}`; b.onclick = () => playTape(S.tapes[key(d.night, S.sel)] || tp); }
      else if (d.blind === S.sel) { b.className = 'tape blinded'; b.innerHTML = `📺 Static: IT broke this video <small>night ${d.night}</small>`; b.disabled = true; }
      else { b.className = 'tape pull'; b.innerHTML = `📼 Watch: ${label}`; b.disabled = S.questionsLeft <= 0 || S.pending || S.phase !== 'morning'; b.onclick = () => pull(S.sel, d); }
      box.appendChild(b);
    }
    if (S.sel && alive(S.sel) && S.phase === 'morning') {
      const a = document.createElement('button'); a.className = 'tape aim' + (S.watch === S.sel ? ' on' : '');
      a.innerHTML = S.watch === S.sel ? `🎯 Your camera is on ${esc(name(S.sel))}<small>it will film this machine tonight</small>` : `🎯 Point YOUR camera here<small>free · films ${esc(name(S.sel))} tonight</small>`;
      a.disabled = S.watch === S.sel || S.pending; a.onclick = () => { clunk(); send({ type: 'watch', mind: S.sel }); };
      box.appendChild(a);
    }
    renderCandles();
  }
  function renderDoorDeck() {
    $('#who-name').innerHTML = `🎯 Your own camera <span class="persona">${S.watch ? `films <span style="color:${color(S.watch)}">${esc(name(S.watch))}</span> tonight` : 'not pointed yet: tap a machine, then “Point YOUR camera here”'}</span>`;
    const box = $('#tapes'); box.innerHTML = '';
    for (const d of [...S.deaths].reverse()) {
      if (!d.door) continue;
      const b = document.createElement('button'); const label = `when ${esc(name(d.victim))} was erased <small>night ${d.night} · filmed ${esc(name(d.door.target))} · free</small>`;
      if (d.door.blinded) { b.className = 'tape blinded'; b.innerHTML = `📺 Static: IT broke your video <small>night ${d.night}</small>`; b.disabled = true; }
      else { b.className = 'tape play'; b.innerHTML = `▶ Watch: ${label}`; b.onclick = () => playTape({ witness: 0, night: d.night, hour: d.hour, saw: { [d.door.target]: d.door.saw }, me: 'awake', line: doorLine(d) }); }
      box.appendChild(b);
    }
    if (!box.children.length) box.innerHTML = '<span class="hint">No videos yet. Point it at a machine, then sleep.</span>';
    renderCandles();
  }
  function doorLine(d) {
    const v = d.door.saw, m = d.door.target;
    return d.door.blinded ? 'Static. IT broke your own camera.' : v === null ? `${name(m)}'s machine was already gone.` : !v.length ? `${name(m)}'s light was OFF at ${d.hour} a.m.: asleep, or out being IT.` : isFlicker(v) ? `${name(m)}'s light was BLINKING at ${d.hour} a.m.: a broken bulb, or IT's fake light.` : v.length > 1 ? `Two colours in ${name(m)}'s machine: IT was there in a costume.` : `${name(m)}'s light was ON at ${d.hour} a.m.: it was at home.`;
  }
  function renderCandles() {
    const c = $('#candles'); c.innerHTML = '';
    for (let i = 0; i < (S.rules.questionsPerMorning || 3); i++) { const d = document.createElement('div'); d.className = 'vid' + (i >= S.questionsLeft ? ' out' : ''); d.textContent = '📼'; c.appendChild(d); }
    $('#accuse-btn').disabled = S.pending || S.phase !== 'morning';
    $('#sleep-btn').disabled = S.pending || S.phase !== 'morning';
  }
  function pull(eye, d) {
    S.pending = true; MON.mode = 'pending'; MON.eye = eye; MON.night = d.night; MON.hour = d.hour; $('#sub').innerHTML = ''; clunk(); renderAll();
    send({ type: 'ask', witness: eye, night: d.night });
  }
  function answer(m) {
    S.pending = false;
    const tp = { ...m }; S.tapes[key(m.night, m.witness)] = tp;
    renderAll(); playTape(tp, true);
  }
  function playTape(tp, first = false) {
    MON.mode = 'tape'; MON.tape = tp; MON.eye = tp.witness; MON.t0 = performance.now(); $('#sub').innerHTML = ''; clunk(); S.lastTape = tp; renderCoach();
    if (tp.blinded) whisper(2.2);
    setTimeout(() => { if (MON.tape !== tp) return; if (tp.line) $('#sub').innerHTML = `<b style="color:${color(tp.witness)}">${esc(name(tp.witness).toUpperCase())}</b>${esc(tp.line)}`; if (first) chime(); if (tp.voice) playVoice(tp.voice); }, 900);
  }

  // ================= suspects =================
  function maskedAt(m, d) {
    const r = S.notes.filter((n) => n.night === d.night && n.saw && Array.isArray(n.saw[d.victim]) && n.saw[d.victim].slice(1).includes(m));
    if (d.door && d.door.target === d.victim && Array.isArray(d.door.saw) && d.door.saw.slice(1).includes(m)) r.push({ witness: 0 });
    return r;
  }
  function statusAt(m, d) {
    if (d.lastWords === m) return { k: 'vision', t: `${name(d.victim)}'s last words: it was not ${name(m)}` };
    const reps = S.notes.filter((n) => n.night === d.night && n.saw && n.saw[m] !== undefined && n.witness !== m);
    if (d.door && !d.door.blinded && d.door.target === m) reps.push({ witness: 0, saw: { [m]: d.door.saw } });
    const lit = reps.filter((n) => isSteady(n.saw[m], m)), dark = reps.filter((n) => n.saw[m] && !n.saw[m].length), flick = reps.filter((n) => isFlicker(n.saw[m]));
    const self = S.notes.find((n) => n.night === d.night && n.witness === m && !n.blinded);
    const who = (a) => a.map((n) => name(n.witness)).join(', ');
    if (lit.length && dark.length) return { k: 'clash', t: `${who(lit)}'s video shows its light ON, ${who(dark)}'s shows it OFF. One video is FAKE` };
    if (dark.length && self && self.me === 'awake') return { k: 'clash', t: `says it was awake, but ${who(dark)}'s video shows its light OFF. It LIED` };
    if (lit.length) return { k: 'lit', t: `light ON in ${who(lit)}'s video: it was at home` };
    const mk = maskedAt(m, d);
    if (mk.length) return { k: 'mask', t: `its colour was IT's costume in ${name(d.victim)}'s machine (${who(mk)}'s video). IT never wears its own colour` };
    if (dark.length) return { k: 'dark', t: `light OFF in ${who(dark)}'s video: sleeping, or out being IT${self ? ` · says it was ${self.me}` : ''}` };
    if (flick.length) return { k: 'flicker', t: `light BLINKING in ${who(flick)}'s video: a broken bulb, or IT's fake light${self ? ` · says it was ${self.me}` : ''}` };
    if (self) return { k: 'claim', t: `says it was ${self.me} (no camera checked)` };
    return { k: 'unk' };
  }
  function renderBook() {
    const book = $('#book'); book.innerHTML = '';
    if (!S.deaths.length) return;
    const victims = S.deaths.map((d) => d.victim);
    const SHORT = { lit: '💡 ON', dark: '⚫ OFF', vision: '🗣 not them', clash: '⚡ FAKE', mask: '🎭 costume', flicker: '〰 blinks' };
    let html = '<table class="sb"><tr><th></th><th></th>' + S.deaths.map((d) => `<th>when <span style="color:${color(d.victim)}">${esc(name(d.victim))}</span><small>was erased</small></th>`).join('') + '</tr>';
    const facts = [];
    for (const d of S.deaths) if (d.blind === 0) facts.push(`Night ${d.night}: IT put static on <b>your camera</b>, which was pointed at <b style="color:${color(d.door.target)}">${esc(name(d.door.target))}</b>. Hiding IT? Or a trick?`);
    for (const d of S.deaths) if (d.blind) facts.push(`Night ${d.night}: IT put static on <b style="color:${color(d.blind)}">${esc(name(d.blind))}</b>'s camera, which watches ${sees(d.blind).map((x) => `<b style="color:${color(x)}">${esc(name(x))}</b>`).join(' and ')}. Hiding IT? Or a trick?`);
    for (let m = 1; m <= 7; m++) {
      if (victims.includes(m)) continue;
      const gone = !alive(m);
      const cells = S.deaths.map((d) => {
        const st = statusAt(m, d);
        if (st.k === 'unk') return '<td><span class="nil">·</span></td>';
        facts.push(`<b style="color:${color(m)}">${esc(name(m))}</b> at ${esc(name(d.victim))}'s death: ${esc(st.t)}.`);
        return `<td><span class="mk ${st.k}" title="${esc(st.t)}">${st.k === 'claim' ? '💬 ' + (st.t.includes('awake') ? 'awake?' : 'asleep?') : SHORT[st.k]}</span></td>`;
      }).join('');
      const mine = !gone && S.myMarks[m];
      const toggle = gone ? '<span class="s-verdict cleared">ERASED</span>' : `<button class="mark-btn${mine ? ' on' : ''}" data-m="${m}" title="${mine ? 'Tap again to make it a suspect again' : 'Tap if you are sure this one is not IT'}">${mine ? '☑ not IT' : '☐ not IT'}</button>`;
      html += `<tr class="${gone || mine ? 'is-cleared' : ''}${mine ? ' mine' : ''}"><td class="s-name" style="color:${color(m)}">${esc(name(m))}</td><td>${toggle}</td>${cells}</tr>`;
    }
    book.onclick = (e) => { const b = e.target.closest('.mark-btn'); if (!b) return; const m = +b.dataset.m; S.myMarks[m] = !S.myMarks[m]; saveMarks(); S.mapKey = null; renderAll(); };
    book.innerHTML = html + '</table>' + (facts.length ? `<ul class="facts">${facts.map((f) => `<li>${f}</li>`).join('')}</ul>` : '<p class="nb-tip">Watch videos. What the cameras saw shows up here.</p>');
  }

  function renderAll() {
    $('#night-label').textContent = S.night ? 'NIGHT ' + S.night : '';
    $('#alive-label').innerHTML = S.night ? `${S.alive.length} LEFT<span class="long"> · IT WINS AT ${S.rules.loseAtAlive || 2}</span>` : '';
    if (S.phase === 'morning' || S.phase === 'dusk') {
      const k = JSON.stringify([S.alive, S.sel, S.night, S.notes.length, S.watch, S.myMarks]); if (k !== S.mapKey) { S.mapKey = k; drawMap($('#map'), { interactive: true }); }
      renderDeck(); renderBook(); renderWall();
    }
    renderCoach();
  }

  // ================= the helper: always says the next step, in plain words =================
  const suspects = () => S.alive.filter((m) => !S.myMarks[m]);
  function tapeTip(tp) {
    const n = name(tp.witness);
    if (tp.blinded) return `📺 Static! IT broke ${n}'s video. Why would IT hide what this camera saw? Look at who it watches.`;
    if (tp.saw === null) return `😴 ${n} says it was asleep, so its camera saw nothing. Try another camera.`;
    const vals = Object.values(tp.saw || {});
    if (vals.some((v) => Array.isArray(v) && v.length > 1)) return '🎭 Two colours in one machine: IT was there, wearing a costume colour. IT never wears its own colour.';
    if (vals.some((v) => isFlicker(v))) return '〰 A BLINKING light could be a broken bulb, or IT\'s fake light. It does not prove anything.';
    return '👀 Look at each light. 💡 ON = it was at home. ⚫ OFF = sleeping, or out being IT. If you are sure someone is not IT, tap ✓.';
  }
  function renderCoach() {
    const c = $('#coach'); if (!c) return;
    let t = '';
    if (S.phase === 'morning') {
      const sus = suspects(), d = latest();
      const pullable = S.sel && S.sel !== 0 && alive(S.sel) && S.deaths.some((x) => !S.tapes[key(x.night, S.sel)] && !S.notes.find((n) => n.night === x.night && n.witness === S.sel) && x.blind !== S.sel);
      if (S.pending) t = '⏳ Wait a moment…';
      else if (sus.length === 1) t = `👉 Only <b style="color:${color(sus[0])}">${esc(name(sus[0]))}</b> is left on your suspect list. Press <b>I know who IT is!</b>`;
      else if (S.lastTape && MON.mode === 'tape') t = tapeTip(S.lastTape);
      else if (S.questionsLeft <= 0) t = '👉 No videos left today. Tap a suspect\'s machine and press 🎯 to film it tonight, then press 🌙 <b>Sleep</b>. Sure who IT is? Press <b>I know who IT is!</b>';
      else if (S.sel == null) t = S.night === 1 && S.questionsLeft === (S.rules.questionsPerMorning || 3) ? `👉 Step 1: tap a machine on the map. You will see through its camera.` : `👉 Tap a machine whose camera watches someone on your suspect list. ${S.questionsLeft} video${S.questionsLeft === 1 ? '' : 's'} left.`;
      else if (S.sel === 0) t = '👉 This is your own camera. Tap a machine, then press 🎯 to point your camera at it for tonight.';
      else if (pullable) t = `👉 Press 📼 <b>Watch</b> to see what ${esc(name(S.sel))}'s camera saw when ${esc(name(d.victim))} was erased.`;
      else t = `👉 Nothing new on ${esc(name(S.sel))}'s camera. Tap another machine. ${S.questionsLeft} video${S.questionsLeft === 1 ? '' : 's'} left.`;
    }
    if (c.innerHTML !== t) c.innerHTML = t;
  }

  // ================= new tricks and how to play =================
  const TRICKS = {
    blind: '📺 <b>Static.</b> Each night IT can fill one camera with static, so its video shows only snow. Ask yourself: why that camera? Who was it watching?',
    badBulbs: '〰 <b>Broken bulbs.</b> Each night one innocent mind has a broken bulb, so its light BLINKS. Blinking does not prove anything.',
    puppet: '🎭 <b>Fake light.</b> Once in the game, IT can leave a BLINKING light at home while it sneaks out. So blinking could be IT, or a broken bulb. Only a light that is ON clears someone.',
  };
  function showTrick(list) {
    $('#trick-text').innerHTML = list.map((k) => `<p>${TRICKS[k] || ''}</p>`).join('');
    $('#trick').hidden = false;
  }
  $('#trick-ok').onclick = () => { $('#trick').hidden = true; };
  $('#help-btn').onclick = () => {
    const U = S.unlock || { blind: 2, badBulbs: 3, puppet: 3 }; const tr = ['blind', 'badBulbs', 'puppet'].filter((k) => S.night >= U[k]);
    $('#help-text').innerHTML = `<h3>How to play</h3><ol class="help-list">
      <li>💡 <b>Light ON</b> = that mind is at home.</li>
      <li>🌙 To erase someone, IT must leave home, so <b>its light goes OFF</b>. Sleepy minds also turn their light off for one hour.</li>
      <li>🎭 IT wears a <b>costume colour</b> when it erases someone. Two colours in one machine = IT was there. The costume is <b>never IT's own colour</b>.</li>
      <li>📷 Every machine has a camera that watches two others. The lines on the map show which.</li>
      <li>📼 Each morning, watch <b>3 videos</b> of the moment someone was erased.</li>
      <li>🤥 <b>IT lies.</b> Its own video can be fake. If two videos disagree, one is fake.</li>
      <li>🗣 The erased mind's last words tell you one mind that is <b>not</b> IT.</li>
      <li>🎯 You have your own camera too. Point it at one machine each day; it films that machine at night.</li>
      <li>✓ Mark the minds you are sure are <b>not IT</b>. When you know, press <b>I know who IT is!</b> A wrong guess lets IT erase another mind.</li>
      <li>⏳ If only two minds are left, IT wins.</li></ol>
      ${tr.length ? `<h3>IT's tricks so far</h3>${tr.map((k) => `<p>${TRICKS[k]}</p>`).join('')}` : '<p class="nb-tip">IT will learn new tricks. Each one is explained when it happens.</p>'}`;
    $('#help').hidden = false;
  };
  $('#help-ok').onclick = () => { $('#help').hidden = true; };

  // ================= accuse / sleep =================
  $('#accuse-btn').onclick = () => {
    clog(`ui: Name IT opened (phase ${S.phase}, pending ${S.pending}, alive ${S.alive.join(',')})`);
    const list = $('#confirm-list'); list.innerHTML = '';
    for (const m of [...S.alive].sort((a, b) => (S.myMarks[a] ? 1 : 0) - (S.myMarks[b] ? 1 : 0))) { const b = document.createElement('button'); b.className = 'chip' + (S.myMarks[m] ? ' marked' : ''); b.style.color = color(m); b.textContent = name(m) + (S.myMarks[m] ? ' (you said not IT)' : ''); b.onclick = () => { clog('ui: named ' + m); $('#confirm').hidden = true; S.pending = true; renderAll(); heartbeat(); send({ type: 'accuse', mind: m }); }; list.appendChild(b); }
    $('#confirm').hidden = false;
  };
  $('#confirm-cancel').onclick = () => ($('#confirm').hidden = true);
  function accused(m) {
    S.pending = false;
    if (!m.correct) {
      S.erased.push({ mind: m.mind, night: S.night });
      $('#flash').classList.remove('go'); void $('#flash').offsetWidth; $('#flash').classList.add('go'); sting();
      $('#sub').innerHTML = `${esc(name(m.mind))} was not IT. IT laughed, and erased ${esc(name(m.mind))}. Keep looking.`;
      if (S.sel === m.mind) { S.sel = null; MON.mode = 'standby'; MON.eye = null; }
    }
    renderAll();
  }
  $('#sleep-btn').onclick = () => { S.pending = true; renderAll(); send({ type: 'sleep' }); };

  // ================= end =================
  function end(m) {
    S.phase = 'over'; clearInterval(nightTimer); clearInterval(termTimer);
    setTimeout(() => {
      show('#end');
      const t = $('#end-title'); t.className = m.result; t.textContent = m.result === 'won' ? 'YOU FOUND IT!' : 'IT GOT AWAY';
      $('#end-sub').innerHTML = m.result === 'won'
        ? `IT was hiding inside <b style="color:${color(m.killer)}">${esc(name(m.killer))}</b>. You said its name and it melted into static.`
        : `IT was <b style="color:${color(m.killer)}">${esc(name(m.killer))}</b> all along. Only two lights are left. Try again?`;
      $('#end-it').textContent = m.itWords || '';
      if (m.result === 'won') chime(); else sting();
      setTimeout(() => playVoice(m.itVoice, { it: true }), 900);
      const rv = $('#reveal'); rv.innerHTML = '';
      const erasedBy = (n) => S.erased.filter((e) => e.night < n).map((e) => e.mind);
      for (const nt of m.nights) {
        const p = nt.plan; const box = document.createElement('div'); box.className = 'rv-night';
        box.innerHTML = `<div class="rv-plan"><b>Night ${nt.night}.</b> IT (${esc(name(m.killer))}) sneaked out at ${p.hour} a.m. in a <span style="color:${color(p.mask)}">${esc(name(p.mask))}</span>-coloured costume and erased <span style="color:${color(p.victim)}">${esc(name(p.victim))}</span>.${p.blind === 0 ? ' It put static on your camera.' : p.blind ? ` It put static on <span style="color:${color(p.blind)}">${esc(name(p.blind))}</span>'s camera.` : ''}${p.puppet ? ' It left a <b>fake blinking light</b> at home.' : ''}${nt.bulbs && nt.bulbs.length ? ` Broken bulb: ${nt.bulbs.map((b) => `<span style="color:${color(b)}">${esc(name(b))}</span>`).join(', ')}.` : ''} ${p.why && !/^fallback/.test(p.why) ? `<span class="why">What IT was thinking: “${esc(p.why)}”</span>` : ''}</div>`;
        const grids = document.createElement('div'); grids.className = 'rv-grids';
        const deadBefore = m.nights.filter((x) => x.night < nt.night).map((x) => x.plan.victim).concat(erasedBy(nt.night));
        let truth = '<tr><th></th>' + S.hours.map((h) => `<th class="${h === p.hour ? 'killhour' : ''}">${h}</th>`).join('') + '</tr>';
        for (let x = 1; x <= 7; x++) {
          if (deadBefore.includes(x)) continue;
          truth += `<tr><td class="name" style="color:${color(x)}">${esc(name(x))}${x === m.killer ? ' ◆' : ''}</td>`;
          for (const h of S.hours) {
            let cls = 'c' + (h === p.hour ? ' killcol' : ''), inner = '';
            const ring = `<i class="dot ring" style="--dc:${color(x)}"></i>`;
            if (x === m.killer) { if (h === p.hour) { if (p.puppet) inner = ring; else cls += ' dark'; } else inner = `<i class="dot" style="--dc:${color(x)}"></i>`; }
            else if (x === p.victim && h > p.hour) cls += ' gone';
            else if (x === p.victim && h === p.hour) inner = `<i class="dot" style="--dc:${color(x)}"></i><i class="dot" style="--dc:${color(p.mask)}"></i>`;
            else if ((nt.naps[x] || []).includes(h)) cls += ' dark';
            else if ((nt.bulbs || []).includes(x)) inner = ring;
            else inner = `<i class="dot" style="--dc:${color(x)}"></i>`;
            truth += `<td class="${cls}">${inner}</td>`;
          }
          truth += '</tr>';
        }
        grids.innerHTML = `<p>What really happened, hour by hour (● light on · ◯ blinking · empty = off · red column = the erasing)</p><table class="nb">${truth}</table>`;
        box.appendChild(grids); rv.appendChild(box);
      }
      const lies = document.createElement('p'); lies.className = 'nb-tip'; lies.textContent = `IT showed you ${m.lies} fake video${m.lies === 1 ? '' : 's'}.`; rv.appendChild(lies);
    }, m.result === 'won' ? 600 : 1400);
  }
  $('#again').onclick = () => { Object.assign(S, { notes: [], deaths: [], erased: [], tapes: {}, myMarks: {}, mapKey: null, night: 0, sel: null, watch: null, gid: null, alive: [1, 2, 3, 4, 5, 6, 7], phase: 'starting' }); MON.mode = 'standby'; MON.eye = null; send({ type: 'start' }); };

  requestAnimationFrame(frame);
})();
