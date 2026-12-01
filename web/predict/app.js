/* DAEMON prediction loop - browser client. Plain JS, no build. Server: ../../server/predict-server.js
   The loop: press a board (or 1-7) to call "it enters G<n> next". It resolves the instant the ghost jumps.
   ?mock=1 runs an in-browser fake room (&full=1 to try spectating). Camera + audio lifted from ../solo/app.js. */
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const MOCK = params.get('mock') === '1';
  const N = 7, LEDS = 21;
  const FALLBACK_COLORS = { 1: '#ff3b3b', 2: '#ff9f1c', 3: '#ffe14d', 4: '#18c9b5', 5: '#2ec4ff', 6: '#8b5cff', 7: '#ff4fd8' };
  const CALL_MS = 10000, NEXT_ROUND_MS = 8000;   // display; the server decides

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function hexRgb(hex) {
    const h = String(hex || '#ffffff').replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, 'f');
    return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
  }
  const rgba = (hex, a) => { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; };

  /* ---------------- client state ---------------- */
  const G = {
    hello: null, st: null, offset: 0, conn: 'down',
    name: '', wantSeat: false, seat: null, sees: [], spectate: false,
    myCall: null,                 // { board, at (performance.now), pending }
    me: { hits: 0, calls: 0, chance: 0 },
    seatCalling: {}, seatLast: {}, seatTally: {},
    wordsSinceMove: 0,
    lastEnd: null, endAt: 0, showReveal: false,
    mapFlash: {},                 // board -> { kind, until }
    mode: 'call',                 // 'call' | 'locate'
    loc: { hits: 0, calls: 0 }, locUntil: 0, locPending: 0,
    loud: null, loudAt: 0,        // { mine, rank } at your board's mic, last token
  };
  const serverNow = () => Date.now() + G.offset;
  const boardColor = (id) => {
    const b = G.hello && G.hello.boards && G.hello.boards.find((x) => x.id === +id);
    return (b && b.color) || FALLBACK_COLORS[id] || '#ffffff';
  };
  const phase = () => (G.st && G.st.phase) || 'idle';
  const camsOf = (seat) => ((G.st && G.st.cams && G.st.cams[seat]) || []).map(Number);
  // hooks the lifted camera renderer expects
  const viewBoards = () => (G.seat ? (G.sees.length ? G.sees : camsOf(G.seat)) : []);
  const darkSet = () => new Set();
  const isSwitching = () => false;
  const ownDark = () => false;
  function clockStr(ms) { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }

  /* ---------------- audio (Web Audio only) ---------------- */
  const Snd = {
    ctx: null, master: null, drone: null, noiseBuf: null, longNoise: null, muted: false, droneLevel: 0, hiss: null,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = (this.ctx = new AC());
      this.master = c.createGain();
      this.master.gain.value = 0.9;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp).connect(c.destination);
      const len = Math.floor(c.sampleRate * 0.04);
      const b = c.createBuffer(1, len, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
      this.noiseBuf = b;
      const ll = c.sampleRate * 2, lb = c.createBuffer(1, ll, c.sampleRate), ld = lb.getChannelData(0);
      for (let i = 0; i < ll; i++) ld[i] = Math.random() * 2 - 1;
      this.longNoise = lb;
      this.buildDrone();
      this.setDrone(this.droneLevel);
    },
    buildDrone() {
      const c = this.ctx;
      const out = (this.drone = c.createGain());
      out.gain.value = 0;
      out.connect(this.master);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 190; lp.Q.value = 7;
      lp.connect(out);
      const f0 = 41.2;
      [[f0, 'sawtooth', 0.32], [f0 * 1.0067, 'sawtooth', 0.32], [f0 * 1.498, 'sine', 0.12], [f0 / 2, 'sine', 0.5]].forEach(([f, t, g]) => {
        const o = c.createOscillator(); o.type = t; o.frequency.value = f;
        const gg = c.createGain(); gg.gain.value = g; o.connect(gg).connect(lp); o.start();
      });
      const lfo = c.createOscillator(); lfo.frequency.value = 0.06;
      const lfoG = c.createGain(); lfoG.gain.value = 80; lfo.connect(lfoG).connect(lp.frequency); lfo.start();
      const nl = c.sampleRate * 3, nb = c.createBuffer(1, nl, c.sampleRate), nd = nb.getChannelData(0);
      let last = 0;
      for (let i = 0; i < nl; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; nd[i] = last * 3; }
      const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true;
      const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 520; nf.Q.value = 0.6;
      const ng = c.createGain(); ng.gain.value = 0.5;
      ns.connect(nf).connect(ng).connect(out); ns.start();
    },
    setDrone(level) {
      this.droneLevel = level;
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.drone.gain.cancelScheduledValues(t);
      this.drone.gain.setTargetAtTime(this.muted ? 0 : level, t, 1.4);
    },
    ok() { return this.ctx && !this.muted && this.ctx.state === 'running'; },
    tick() {
      if (!this.ok()) return;
      const c = this.ctx, t = c.currentTime + 0.005;
      const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.playbackRate.value = 0.75 + Math.random() * 0.6;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 2400; f.Q.value = 3 + Math.random() * 5;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.55 + Math.random() * 0.25, t + 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.015);
      let node = s.connect(f).connect(g);
      if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = (Math.random() - 0.5) * 0.5; node = node.connect(p); }
      node.connect(this.master);
      s.start(t); s.stop(t + 0.06);
    },
    thump(freq = 70, dur = 1.2, vol = 0.9) {
      if (!this.ok()) return;
      const c = this.ctx, t = c.currentTime + 0.01;
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.35, t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
      const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.playbackRate.value = 0.25;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
      const g2 = c.createGain(); g2.gain.value = 1.4;
      s.connect(f).connect(g2).connect(this.master); s.start(t);
    },
    staticFor(ms) {
      if (!this.ok()) return;
      this.stopStatic();
      const c = this.ctx, t = c.currentTime;
      const s = c.createBufferSource(); s.buffer = this.longNoise; s.loop = true;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3200; f.Q.value = 0.7;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.04);
      g.gain.setValueAtTime(0.09, t + ms / 1000 - 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + ms / 1000 + 0.05);
      this.hiss = s;
    },
    stopStatic() { if (this.hiss) { try { this.hiss.stop(); } catch (e) { /* already stopped */ } this.hiss = null; } },
    glitch() {
      if (!this.ok()) return;
      const c = this.ctx, t0 = c.currentTime + 0.01;
      for (let i = 0; i < 9; i++) {
        const t = t0 + i * 0.13 + Math.random() * 0.05, d = 0.05 + Math.random() * 0.1;
        const o = c.createOscillator(); o.type = i % 2 ? 'square' : 'sawtooth';
        o.frequency.setValueAtTime(80 + Math.random() * 900, t); o.frequency.exponentialRampToValueAtTime(40 + Math.random() * 60, t + d);
        const g = c.createGain(); g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g).connect(this.master); o.start(t); o.stop(t + d + 0.02);
        const s = c.createBufferSource(); s.buffer = this.longNoise; s.playbackRate.value = 0.5 + Math.random();
        const gn = c.createGain(); gn.gain.setValueAtTime(0.35, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + d * 1.3);
        s.connect(gn).connect(this.master); s.start(t, Math.random()); s.stop(t + d * 1.4);
      }
      this.thump(48, 2.2, 1.0);
    },
    tone(freqs, dur = 0.35, vol = 0.12) {
      if (!this.ok()) return;
      const c = this.ctx;
      freqs.forEach((fr, i) => {
        const t = c.currentTime + 0.02 + i * dur;
        const o = c.createOscillator(); o.type = 'square'; o.frequency.value = fr;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200;
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.95);
        o.connect(lp).connect(g).connect(this.master); o.start(t); o.stop(t + dur);
      });
    },
    setMuted(m) { this.muted = m; if (m) this.stopStatic(); if (this.ctx) this.setDrone(this.droneLevel); },
  };

  /* ---------------- camera renderer (lifted from ../app.js) ---------------- */
  function makeNoise(w, h, contrast = 1) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'), img = x.createImageData(w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.pow(Math.random(), contrast) * 255;
      d[i] = v; d[i + 1] = v * 1.02; d[i + 2] = v * 0.97; d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  const FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';

  /* ---------------- camera: a perspective warehouse aisle, 2D canvas ----------------
     Static scene (racks, floor, ceiling, the two boards) is drawn once per size into an offscreen canvas.
     Per frame: board light (bloom, floor pool, rack spill, anamorphic streak), dust in the light,
     auto-gain, sensor noise, tracking tears, vignette. Capped at 30 fps; DPR capped for phones. */
  const Cam = {
    cv: null, ctx: null, W: 0, H: 0, base: null, baseKey: '', vig: null, noise: [], coarse: [],
    sprites: new Map(), leds: {}, slotsCache: [], tearUntil: 0, nextTear: 0, tearY: 0, tearDx: 0, lastDraw: 0,
    dust: [], shake: 0, shakeKind: '', shakeAt: 0,
    init() {
      this.cv = $('#cam');
      this.ctx = this.cv.getContext('2d');
      for (let i = 0; i < 4; i++) this.coarse.push(makeNoise(128, 72, 1));
      for (let i = 0; i < 46; i++) this.dust.push({ x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.7, vx: (Math.random() - 0.5) * 0.00012, vy: -0.00004 - Math.random() * 0.0001, ph: Math.random() * 6.28 });
      if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.cv);
      window.addEventListener('resize', () => this.resize());
      this.resize();
    },
    resize() {
      const r = this.cv.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(r.width < 600 ? 1.5 : 2, window.devicePixelRatio || 1);
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (W === this.W && H === this.H) return;
      this.W = W; this.H = H; this.cv.width = W; this.cv.height = H;
      this.base = null; this.vig = null;
      const nw = Math.min(640, Math.round(W / 2)), nh = Math.min(400, Math.round(H / 2));
      this.noise = [];
      for (let i = 0; i < 4; i++) this.noise.push(makeNoise(nw, nh, 2.6));
    },
    reset() { this.leds = {}; },
    kick(kind) { this.shakeKind = kind; this.shakeAt = performance.now(); },
    flicker(m) {
      const id = +m.board;
      const now = performance.now();
      const L = this.leds[id] || (this.leds[id] = { level: 0, t: 0, color: '#ffffff', jit: [] });
      const cur = this.intensity(L, now);
      L.color = m.color || '#ffffff';
      L.level = Math.max(clamp(typeof m.level === 'number' ? m.level : 1, 0, 1), cur);
      L.t = now;
      L.jit = Array.from({ length: LEDS }, () => 0.6 + Math.random() * 0.4);
    },
    intensity(L, now) {
      if (!L || !L.t) return 0;
      const a = now - L.t;
      if (a > 700) return 0;
      return L.level * Math.exp(-a / 110);
    },
    sprite(color) {
      let s = this.sprites.get(color);
      if (s) return s;
      s = document.createElement('canvas'); s.width = s.height = 64;
      const x = s.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, rgba(color, 1)); g.addColorStop(0.16, rgba(color, 0.6)); g.addColorStop(0.42, rgba(color, 0.14)); g.addColorStop(1, rgba(color, 0));
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      if (this.sprites.size > 40) this.sprites.clear();
      this.sprites.set(color, s);
      return s;
    },
    // perspective helpers: depth z >= 1 (1 = near the lens)
    vp() { return [this.W * 0.5, this.H * 0.43]; },
    P(side, z, hy) {   // a point on a rack face: side -1 left / +1 right, height hy in [-1 top .. +1 floor]
      const [vx, vy] = this.vp(), s = 1 / z;
      return [vx + side * this.W * 0.62 * s, vy + (hy > 0 ? hy * this.H * 0.62 : hy * this.H * 0.78) * s];
    },
    buildBase(sees) {
      const W = this.W, H = this.H, [vx, vy] = this.vp();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      // air
      let g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#040605'); g.addColorStop(0.43, '#0a0d0b'); g.addColorStop(0.44, '#0b0e0c'); g.addColorStop(1, '#050605');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // far end: faint exit sign and a cold window
      g = x.createRadialGradient(vx, vy - H * 0.05, 0, vx, vy - H * 0.05, W * 0.18);
      g.addColorStop(0, 'rgba(60,150,100,0.14)'); g.addColorStop(1, 'rgba(60,150,100,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.fillStyle = 'rgba(110,210,150,0.35)'; x.fillRect(vx - W * 0.012, vy - H * 0.085, W * 0.024, H * 0.012);
      x.fillStyle = 'rgba(20,26,24,0.9)'; x.fillRect(vx - W * 0.035, vy - H * 0.04, W * 0.07, H * 0.09);
      // floor: concrete, seams to the vanishing point, a wet sheen down the middle
      x.save();
      x.beginPath(); x.moveTo(0, H); x.lineTo(W, H); x.lineTo(vx + W * 0.04, vy); x.lineTo(vx - W * 0.04, vy); x.closePath(); x.clip();
      g = x.createLinearGradient(0, vy, 0, H);
      g.addColorStop(0, '#0a0c0b'); g.addColorStop(1, '#121614');
      x.fillStyle = g; x.fillRect(0, vy, W, H - vy);
      g = x.createLinearGradient(vx - W * 0.25, 0, vx + W * 0.25, 0);
      g.addColorStop(0, 'rgba(150,170,160,0)'); g.addColorStop(0.5, 'rgba(150,170,160,0.045)'); g.addColorStop(1, 'rgba(150,170,160,0)');
      x.fillStyle = g; x.fillRect(0, vy, W, H - vy);
      x.strokeStyle = 'rgba(150,170,155,0.05)'; x.lineWidth = Math.max(1, W / 1000);
      for (let i = -5; i <= 5; i++) { x.beginPath(); x.moveTo(vx + i * W * 0.2, H); x.lineTo(vx, vy); x.stroke(); }
      for (let z = 1.1; z < 14; z *= 1.32) { const y = vy + (H * 0.62) / z; x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
      // painted lane lines
      x.strokeStyle = 'rgba(200,170,70,0.09)'; x.lineWidth = Math.max(1.5, W / 500);
      [-1, 1].forEach((sd) => { x.beginPath(); x.moveTo(vx + sd * W * 0.3, H); x.lineTo(vx + sd * W * 0.012, vy); x.stroke(); });
      x.restore();
      // ceiling: dead lamp fixtures receding
      for (let z = 1.3; z < 12; z *= 1.45) {
        const s = 1 / z, y = vy - H * 0.72 * s, w = W * 0.09 * s;
        x.fillStyle = `rgba(30,36,33,${0.9 - z * 0.05})`; x.fillRect(vx - w / 2, y, w, Math.max(1, H * 0.012 * s));
        x.strokeStyle = 'rgba(40,48,44,0.6)'; x.lineWidth = Math.max(1, W * 0.001); x.beginPath(); x.moveTo(vx, 0); x.lineTo(vx, y); x.stroke();
      }
      // racks: uprights, beams, boxes, both sides, far to near
      const depths = []; for (let z = 11; z >= 0.9; z /= 1.38) depths.push(z);
      [-1, 1].forEach((side) => {
        for (let i = 0; i < depths.length - 1; i++) {
          const zf = depths[i], zn = depths[i + 1];
          const [xf, yfT] = this.P(side, zf, -1), [, yfB] = this.P(side, zf, 1);
          const [xn, ynT] = this.P(side, zn, -1), [, ynB] = this.P(side, zn, 1);
          const shade = clamp(0.25 + 0.75 / zn, 0, 1);
          // shelf levels with boxes
          for (let lv = 0; lv < 4; lv++) {
            const t0 = lv / 4, t1 = (lv + 1) / 4;
            const yf0 = yfT + (yfB - yfT) * t0, yf1 = yfT + (yfB - yfT) * t1, yn0 = ynT + (ynB - ynT) * t0, yn1 = ynT + (ynB - ynT) * t1;
            if ((i * 7 + lv * 3 + (side > 0 ? 1 : 0)) % 5 !== 0) {
              const bh = 0.62 + ((i + lv) % 3) * 0.1;
              x.fillStyle = `rgba(${34 + lv * 3},${40 + lv * 2},${34},${0.9 * shade})`;
              x.beginPath();
              x.moveTo(xf, yf1 - (yf1 - yf0) * bh); x.lineTo(xn, yn1 - (yn1 - yn0) * bh); x.lineTo(xn, yn1); x.lineTo(xf, yf1); x.closePath(); x.fill();
              x.strokeStyle = `rgba(0,0,0,${0.5 * shade})`; x.lineWidth = 1; x.stroke();
            }
            // beam
            x.strokeStyle = `rgba(96,114,104,${0.7 * shade})`; x.lineWidth = Math.max(1, (W * 0.004) / zn);
            x.beginPath(); x.moveTo(xf, yf1); x.lineTo(xn, yn1); x.stroke();
          }
          // upright
          const uw = Math.max(1, (W * 0.012) / zn);
          x.fillStyle = `rgba(18,22,20,${0.95})`; x.fillRect(xn - (side < 0 ? uw : 0), ynT, uw, ynB - ynT);
          x.fillStyle = `rgba(120,140,128,${0.28 * shade})`; x.fillRect(xn - (side < 0 ? uw : 0), ynT, Math.max(1, uw * 0.15), ynB - ynT);
        }
      });
      // IR illuminator: the camera's own night light, a soft green-grey cone down the aisle
      g = x.createRadialGradient(vx, H * 0.95, 0, vx, H * 0.75, W * 0.75);
      g.addColorStop(0, 'rgba(120,170,140,0.16)'); g.addColorStop(0.5, 'rgba(90,130,110,0.06)'); g.addColorStop(1, 'rgba(90,130,110,0)');
      x.globalCompositeOperation = 'lighter'; x.fillStyle = g; x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'source-over';
      // the two boards this camera sees: left rack (near) and right rack (farther)
      this.slotsCache = [];
      const places = [{ side: -1, z: 1.5, hy: 0.18 }, { side: 1, z: 1.95, hy: 0.14 }];
      sees.forEach((id, i) => {
        const pl = places[i]; if (!pl) return;
        const zA = pl.z + 0.45, zB = pl.z - 0.25;
        const [xa, ya] = this.P(pl.side, zA, pl.hy), [xb, yb] = this.P(pl.side, zB, pl.hy);
        const pts = [];
        for (let k = 0; k < LEDS; k++) { const t = (k + 0.5) / LEDS; pts.push([xa + (xb - xa) * t, ya + (yb - ya) * t]); }
        const size = Math.abs(xb - xa) / LEDS;
        // PCB under the strip, in perspective
        const [pa, pya] = this.P(pl.side, zA, pl.hy + 0.16), [pb, pyb] = this.P(pl.side, zB, pl.hy + 0.16);
        x.fillStyle = '#101814';
        x.beginPath(); x.moveTo(xa, ya); x.lineTo(xb, yb); x.lineTo(pb, pyb); x.lineTo(pa, pya); x.closePath(); x.fill();
        x.strokeStyle = 'rgba(130,150,138,0.22)'; x.lineWidth = Math.max(1, W / 1400); x.stroke();
        // chips on the PCB
        x.fillStyle = '#18211c';
        for (let k = 0; k < 3; k++) { const t = 0.2 + k * 0.28; const cx = xa + (xb - xa) * t, cy = ya + (yb - ya) * t; x.fillRect(cx - size, cy + size * 0.9, size * 2.2, size * 1.6); }
        // the strip and its dead LEDs
        x.strokeStyle = '#151a17'; x.lineWidth = size * 0.9; x.lineCap = 'round';
        x.beginPath(); x.moveTo(xa, ya); x.lineTo(xb, yb); x.stroke(); x.lineCap = 'butt';
        for (const [px, py] of pts) { x.fillStyle = '#20262300'; x.fillStyle = 'rgba(190,205,196,0.10)'; x.fillRect(px - size * 0.22, py - size * 0.22, size * 0.44, size * 0.44); }
        // label tape
        const fs = Math.max(10, Math.round(size * 2.6));
        const tx = Math.min(xa, xb), ty = Math.min(ya, yb) - fs * 1.6;
        x.fillStyle = 'rgba(175,185,176,0.34)'; x.fillRect(tx, ty, fs * 2.1, fs * 1.15);
        x.fillStyle = 'rgba(6,8,7,0.92)'; x.font = `600 ${fs}px ${FONT}`; x.textBaseline = 'middle';
        x.fillText('G' + id, tx + fs * 0.25, ty + fs * 0.62);
        x.fillStyle = rgba(boardColor(id), 0.5); x.fillRect(tx + fs * 1.65, ty + fs * 0.32, fs * 0.25, fs * 0.5);
        const mid = pts[(LEDS / 2) | 0];
        const [, floorY] = this.P(pl.side, pl.z, 1);
        this.slotsCache.push({ id, pts, size, cx: mid[0], cy: mid[1], len: Math.hypot(xb - xa, yb - ya), floorX: mid[0] + (vx - mid[0]) * 0.18, floorY, side: pl.side, z: pl.z });
      });
      this.base = c;
      const v = document.createElement('canvas'); v.width = W; v.height = H;
      const vx2 = v.getContext('2d');
      g = vx2.createRadialGradient(W / 2, H / 2, H * 0.22, W / 2, H / 2, W * 0.68);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.7, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0.9)');
      vx2.fillStyle = g; vx2.fillRect(0, 0, W, H);
      this.vig = v;
    },
    drawStatic(now, heavy) {
      const x = this.ctx, W = this.W, H = this.H;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.imageSmoothingEnabled = false;
      const n = this.coarse[(Math.random() * this.coarse.length) | 0];
      x.drawImage(n, -Math.random() * 20, -Math.random() * 12, W + 40, H + 24);
      x.fillStyle = heavy ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.42)'; x.fillRect(0, 0, W, H);
      const ry = ((now / 9) % (H * 1.4)) - H * 0.2;
      const g = x.createLinearGradient(0, ry, 0, ry + H * 0.18);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, ry, W, H * 0.18);
      x.imageSmoothingEnabled = true;
      if (this.vig) x.drawImage(this.vig, 0, 0);
    },
    frame(now) {
      if (!this.W) { this.resize(); if (!this.W) return; }
      if (now - this.lastDraw < 1000 / 30) return;
      const dt = Math.min(100, now - this.lastDraw);
      this.lastDraw = now;
      const x = this.ctx, W = this.W, H = this.H;
      const sees = viewBoards();
      const key = `${W}x${H}:${sees.join(',')}`;
      if (!this.base || this.baseKey !== key) { this.buildBase(sees); this.baseKey = key; }
      if (G.conn !== 'up' || !sees.length) { this.drawStatic(now, false); return; }
      // HIT / MISS camera kick
      const ka = now - this.shakeAt;
      let sx = 0, sy = 0;
      if (ka < 450) { const k = (1 - ka / 450) * (this.shakeKind === 'miss' ? 1 : 0.55); sx = (Math.random() - 0.5) * W * 0.02 * k; sy = (Math.random() - 0.5) * H * 0.02 * k; }
      x.setTransform(1, 0, 0, 1, sx, sy);
      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.drawImage(this.base, 0, 0);
      let total = 0, tint = null;
      x.globalCompositeOperation = 'lighter';
      for (const sl of this.slotsCache) {
        const L = this.leds[sl.id];
        const I = this.intensity(L, now);
        if (I <= 0.004) continue;
        total += I;
        const col = L.color; tint = col;
        const R = sl.len;
        // bloom around the strip
        let g = x.createRadialGradient(sl.cx, sl.cy, 0, sl.cx, sl.cy, R * 1.25);
        g.addColorStop(0, rgba(col, 0.34 * I)); g.addColorStop(0.35, rgba(col, 0.1 * I)); g.addColorStop(1, rgba(col, 0));
        x.fillStyle = g; x.fillRect(sl.cx - R * 1.3, sl.cy - R * 1.3, R * 2.6, R * 2.6);
        // light pool on the floor (flattened ellipse)
        x.save(); x.translate(sl.floorX, sl.floorY); x.scale(1, 0.26);
        g = x.createRadialGradient(0, 0, 0, 0, 0, R * 1.5);
        g.addColorStop(0, rgba(col, 0.3 * I)); g.addColorStop(0.5, rgba(col, 0.08 * I)); g.addColorStop(1, rgba(col, 0));
        x.fillStyle = g; x.fillRect(-R * 1.6, -R * 1.6, R * 3.2, R * 3.2);
        x.restore();
        // spill up and down the rack face
        g = x.createLinearGradient(0, sl.cy - R * 0.9, 0, sl.cy + R * 0.6);
        g.addColorStop(0, rgba(col, 0)); g.addColorStop(0.6, rgba(col, 0.07 * I)); g.addColorStop(1, rgba(col, 0));
        x.fillStyle = g; x.fillRect(sl.cx - R * 0.7, sl.cy - R * 0.9, R * 1.4, R * 1.5);
        // LEDs
        const sp = this.sprite(col), core = this.sprite('#ffffff');
        const gz = sl.size * 4.2, cz = sl.size * 1.1;
        for (let k = 0; k < LEDS; k++) {
          const [lx, ly] = sl.pts[k], a = clamp(I * (L.jit[k] || 1), 0, 1);
          x.globalAlpha = a; x.drawImage(sp, lx - gz / 2, ly - gz / 2, gz, gz);
          x.globalAlpha = a * 0.9; x.drawImage(core, lx - cz / 2, ly - cz / 2, cz, cz);
        }
        x.globalAlpha = 1;
        // anamorphic streak on strong flashes
        if (I > 0.35) {
          const sw = W * 0.7 * I, sh = Math.max(1.5, H * 0.006);
          g = x.createLinearGradient(sl.cx - sw / 2, 0, sl.cx + sw / 2, 0);
          g.addColorStop(0, rgba(col, 0)); g.addColorStop(0.5, rgba(col, 0.32 * I)); g.addColorStop(1, rgba(col, 0));
          x.fillStyle = g; x.fillRect(sl.cx - sw / 2, sl.cy - sh / 2, sw, sh);
        }
      }
      // dust drifting through the air, lit by whatever is glowing
      const da = 0.05 + Math.min(1, total) * 0.4;
      x.fillStyle = tint && total > 0.05 ? rgba(tint, 1) : '#cfd8d2';
      for (const p of this.dust) {
        p.x += p.vx * dt; p.y += p.vy * dt; p.ph += dt * 0.002;
        if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
        if (p.x < -0.02) p.x = 1.02; if (p.x > 1.02) p.x = -0.02;
        x.globalAlpha = da * p.z * (0.6 + 0.4 * Math.sin(p.ph));
        const r = Math.max(1, (W / 700) * p.z);
        x.fillRect(p.x * W + Math.sin(p.ph) * 3, p.y * H, r, r);
      }
      x.globalAlpha = 1;
      // auto-gain: a bright frame lifts the whole picture a touch
      if (total > 0.02) { x.fillStyle = `rgba(150,165,155,${0.04 * Math.min(1, total)})`; x.fillRect(-20, -20, W + 40, H + 40); }
      // sensor noise, more of it when the frame is dark
      x.globalCompositeOperation = 'lighter';
      x.imageSmoothingEnabled = false;
      x.globalAlpha = 0.06 + 0.06 * (1 - Math.min(1, total));
      const n = this.noise[(Math.random() * this.noise.length) | 0];
      const ox = (Math.random() * 8) | 0, oy = (Math.random() * 8) | 0;
      x.drawImage(n, -ox, -oy, n.width * 2, n.height * 2);
      x.drawImage(n, n.width * 2 - ox, -oy, n.width * 2, n.height * 2);
      x.drawImage(n, -ox, n.height * 2 - oy, n.width * 2, n.height * 2);
      x.globalAlpha = 1; x.imageSmoothingEnabled = true;
      x.globalCompositeOperation = 'source-over';
      x.setTransform(1, 0, 0, 1, 0, 0);
      // tracking tears (more of them right after a MISS)
      if (ka < 600 && this.shakeKind === 'miss' && Math.random() < 0.6) { this.tearUntil = now + 80; this.tearY = Math.random() * H * 0.9; this.tearDx = (Math.random() - 0.5) * W * 0.06; }
      else if (now > this.nextTear) {
        this.tearUntil = now + 90 + Math.random() * 120; this.nextTear = now + 4000 + Math.random() * 9000;
        this.tearY = Math.random() * H * 0.9; this.tearDx = (Math.random() - 0.5) * W * 0.025;
      }
      if (now < this.tearUntil) {
        const h = H * 0.04;
        x.drawImage(this.cv, 0, this.tearY, W, h, this.tearDx, this.tearY, W, h);
        x.fillStyle = 'rgba(220,230,222,0.06)'; x.fillRect(0, this.tearY, W, Math.max(1, h * 0.1));
      }
      x.drawImage(this.vig, 0, 0);
    },
  };

  // prediction-loop sounds on top of the lifted set
  Object.assign(Snd, {
    chime() {   // HIT: bright rising triad + shimmer
      if (!this.ok()) return;
      const c = this.ctx, t0 = c.currentTime + 0.01;
      [659.3, 830.6, 987.8, 1318.5].forEach((f, i) => {
        const t = t0 + i * 0.06;
        const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.22, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
        o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.95);
      });
    },
    thud() {    // MISS: low dull hit + short buzz
      if (!this.ok()) return;
      this.thump(58, 0.7, 0.8);
      const c = this.ctx, t = c.currentTime + 0.02;
      const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.25);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
      const g = c.createGain(); g.gain.setValueAtTime(0.14, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(lp).connect(g).connect(this.master); o.start(t); o.stop(t + 0.32);
    },
    blip(freq = 880, vol = 0.06) { this.tone([freq], 0.07, vol); },
  });

  /* ---------------- the aisle map: a funnel, top-down (rows from state.rows, top = back) ----------------
     No loop, no closed shape: two open walls narrowing to the host. */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const Map7 = {
    el: null, nodes: {}, pos: {}, cone: null, jumps: null, built: '', jumpKey: '',
    mk(tag, attrs, parent) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; },
    build() {
      const rows = (G.st && G.st.rows) || [[6, 7], [4, 5], [2, 3], [1]];
      const key = JSON.stringify(rows);
      if (key === this.built) return;
      this.built = key; this.jumpKey = '';
      const s = (this.el = $('#map'));
      s.textContent = '';
      this.nodes = {}; this.pos = {};
      const R = rows.length, top = 46, gap = R > 1 ? Math.min(92, 254 / (R - 1)) : 0;
      rows.forEach((row, r) => {
        const y = top + r * gap, n = row.length;
        row.forEach((b, k) => { this.pos[b] = [n === 1 ? 160 : 100 + (120 * k) / (n - 1), y]; });
      });
      const defs = this.mk('defs', {}, s);
      const mkr = this.mk('marker', { id: 'jhead', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto' }, defs);
      this.mk('path', { d: 'M0,0 L10,5 L0,10 Z', class: 'jhead' }, mkr);
      const lastY = top + (R - 1) * gap, preY = top + Math.max(0, R - 2) * gap;
      const pat = this.mk('pattern', { id: 'bpgrid', width: 14, height: 14, patternUnits: 'userSpaceOnUse' }, defs);
      this.mk('path', { d: 'M14,0 L0,0 L0,14', class: 'bpline' }, pat);
      const lg = this.mk('linearGradient', { id: 'bpfade', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      this.mk('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '0' }, lg);
      this.mk('stop', { offset: '0.22', 'stop-color': '#fff', 'stop-opacity': '1' }, lg);
      const msk = this.mk('mask', { id: 'bpmask', maskContentUnits: 'userSpaceOnUse' }, defs);
      this.mk('path', { d: `M34,0 L34,${preY + 22} L126,${lastY + 30} L194,${lastY + 30} L286,${preY + 22} L286,0`, fill: 'url(#bpfade)' }, msk);
      this.mk('path', { class: 'bpfloor', d: `M34,0 L34,${preY + 22} L126,${lastY + 30} L194,${lastY + 30} L286,${preY + 22} L286,0`, mask: 'url(#bpmask)' }, s);
      // the open back of the aisle: walls stop short, nothing closes the shape
      this.mk('polyline', { class: 'wall glow', points: `34,10 34,${preY + 22} 126,${lastY + 30}` }, s);
      this.mk('polyline', { class: 'wall glow', points: `286,10 286,${preY + 22} 194,${lastY + 30}` }, s);
      this.mk('polyline', { class: 'wall', points: `34,10 34,${preY + 22} 126,${lastY + 30}` }, s);
      this.mk('polyline', { class: 'wall', points: `286,10 286,${preY + 22} 194,${lastY + 30}` }, s);
      const ent = this.mk('text', { class: 'rowlbl ent', x: 160, y: 14 }, s); ent.textContent = '↓ IT COMES FROM THE BACK ↓';
      const names = ['BACK', 'MIDDLE', 'FRONT'];
      rows.slice(0, -1).forEach((row, r) => { if (row.length === 2) { const e = this.mk('text', { class: 'rowlbl', x: 160, y: top + r * gap + 4 }, s); e.textContent = names[r] || ''; } });
      this.jumps = this.mk('g', { class: 'jumps' }, s);
      this.cone = this.mk('polygon', { class: 'cone', points: '' }, s);
      for (const b of rows.flat()) {
        const [x, y] = this.pos[b];
        const g = this.mk('g', { class: 'node', 'data-board': b, tabindex: 0, role: 'button' }, s);
        g.style.setProperty('--c', boardColor(b));
        this.mk('circle', { class: 'hit', cx: x, cy: y, r: 30 }, g);
        const glow = this.mk('circle', { class: 'glow', cx: x, cy: y, r: 27 }, g);
        this.mk('circle', { class: 'hostring', cx: x, cy: y, r: 25 }, g);
        this.mk('circle', { class: 'disc', cx: x, cy: y, r: 19 }, g);
        const lbl = this.mk('text', { class: 'lbl', x, y }, g); lbl.textContent = 'G' + b;
        const tag = this.mk('text', { class: 'tag', x, y: y + 35 }, g);
        const htag = this.mk('text', { class: 'htag', x: x + 34, y: y + 1 }, g); htag.textContent = 'HOST';
        this.nodes[b] = { g, glow, tag };
      }
    },
    drawJumps() {
      const open = (G.st && G.st.jumps) || [];
      const key = JSON.stringify(open);
      if (key === this.jumpKey) return;
      this.jumpKey = key;
      this.jumps.textContent = '';
      for (const [a, b] of open) {
        if (!this.pos[a] || !this.pos[b]) continue;
        const [x1, y1] = this.pos[a], [x2, y2] = this.pos[b];
        const d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
        const same = Math.abs(y2 - y1) < 1;   // sideways jump inside a row: bow it so both directions stay readable
        const sx = x1 + ux * 23, sy = y1 + uy * 23, ex = x2 - ux * 24, ey = y2 - uy * 24;
        if (same) { const bow = x2 > x1 ? -12 : 12; this.mk('path', { class: 'jump', d: `M${sx},${sy + bow / 2} Q${(sx + ex) / 2},${sy + bow * 2} ${ex},${ey + bow / 2}`, 'marker-end': 'url(#jhead)' }, this.jumps); }
        else this.mk('line', { class: 'jump', x1: sx, y1: sy, x2: ex, y2: ey, 'marker-end': 'url(#jhead)' }, this.jumps);
      }
    },
    render() {
      this.build();
      this.drawJumps();
      const host = (G.st && G.st.host) || 1;
      const sees = viewBoards();
      const called = G.myCall && G.myCall.board;
      const now = performance.now();
      for (const b of Object.keys(this.nodes).map(Number)) {
        const n = this.nodes[b];
        const fl = G.mapFlash[b] && G.mapFlash[b].until > now ? G.mapFlash[b].kind : '';
        n.g.classList.toggle('me', b === G.seat);
        n.g.classList.toggle('seen', sees.includes(b));
        n.g.classList.toggle('host', b === host);
        n.g.classList.toggle('called', b === called);
        n.g.classList.toggle('flash-hit', fl === 'hit');
        n.g.classList.toggle('flash-miss', fl === 'miss');
        n.g.classList.toggle('flash-found', fl === 'found');
        n.g.classList.toggle('flash-empty', fl === 'empty');
        let tag = '';
        if (fl === 'hit') tag = 'IT CAME IN';
        else if (fl === 'miss') tag = 'IT WENT HERE';
        else if (fl === 'found') tag = 'IT IS HERE';
        else if (fl === 'empty') tag = 'NOT HERE';
        else if (b === called) tag = 'YOUR CALL';
        else if (b === G.seat) tag = 'YOU';
        else if (sees.includes(b)) tag = 'IN VIEW';
        n.tag.textContent = tag;
        n.g.setAttribute('aria-label', `G${b}${b === host ? ', host' : ''}${tag ? ', ' + tag.toLowerCase() : ''}${canAct() ? (G.mode === 'locate' ? ', locate it here' : ', call it') : ''}`);
      }
      if (G.seat && sees.length === 2 && this.pos[G.seat]) {
        this.cone.setAttribute('points', [this.pos[G.seat], this.pos[sees[0]], this.pos[sees[1]]].filter(Boolean).map((p) => p.join(',')).join(' '));
      } else this.cone.setAttribute('points', '');
      this.el.classList.toggle('nocall', !canAct());
      this.el.classList.toggle('locate', G.mode === 'locate');
    },
    frame(now) {
      for (const b of Object.keys(this.nodes)) {
        const L = Cam.leds[b], I = Cam.intensity(L, now), n = this.nodes[b];
        if (I > 0.01) { n.glow.style.fill = L.color; n.glow.style.opacity = (I * 0.55).toFixed(3); }
        else if (n.glow.style.opacity !== '0') n.glow.style.opacity = '0';
      }
    },
  };

  /* ---------------- networking ---------------- */
  const Net = {
    ws: null, mock: null, backoff: 500, timer: null, retryAt: 0,
    connect() {
      if (MOCK) {
        if (!this.mock) this.mock = createMock(onMessage);
        setConn('up'); this.mock.connect(); this.onOpen(); return;
      }
      const url = (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws';
      let ws;
      try { ws = new WebSocket(url); } catch (e) { setConn('down'); this.retry(); return; }
      this.ws = ws; setConn('connecting');
      ws.onopen = () => { this.backoff = 500; setConn('up'); this.onOpen(); };
      ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m && m.type) onMessage(m); };
      ws.onclose = () => { if (this.ws === ws) this.ws = null; setConn('down'); this.retry(); };
      ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
    },
    retry() {
      if (this.timer) return;
      const d = Math.round(Math.min(10000, this.backoff) * (0.75 + Math.random() * 0.5));
      this.backoff = Math.min(10000, this.backoff * 2);
      this.retryAt = Date.now() + d;
      this.timer = setTimeout(() => { this.timer = null; this.connect(); }, d);
    },
    onOpen() { if (G.wantSeat && G.name) this.send({ type: 'join', name: G.name }); },
    send(o) {
      if (this.mock) { this.mock.receive(o); return true; }
      if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(o)); return true; }
      return false;
    },
  };

  function setConn(s) {
    const was = G.conn;
    G.conn = s;
    const el = $('#linkState');
    el.dataset.state = s;
    el.querySelector('b').textContent = s === 'up' ? (MOCK ? 'MOCK LINK' : 'LINKED') : s === 'connecting' ? 'LINKING' : 'NO LINK';
    if (was === 'up' && s !== 'up') {
      sysLog('link lost: your seat goes back to an agent until you reconnect');
      G.seat = null; G.sees = []; G.myCall = null; G.seatCalling = {};
    }
    renderAll();
  }

  /* ---------------- messages ---------------- */
  const ticks = [];
  function onMessage(m) {
    switch (m.type) {
      case 'hello': G.hello = m; Map7.built = ''; renderAll(); break;
      case 'state': {
        const prevPhase = phase();
        G.st = m;
        if (typeof m.now === 'number') G.offset = m.now - Date.now();
        if (prevPhase !== 'between' && m.phase === 'between' && !G.lastEnd) G.endAt = performance.now();
        renderAll();
        break;
      }
      case 'seat':
        G.seat = +m.seat; G.sees = (m.sees || []).map(Number); G.spectate = false;
        $('#joinBtn').textContent = 'TAKE A CAMERA';
        sysLog(`you hold seat G${G.seat}: your camera sees G${G.sees.join(' and G')}`);
        Cam.reset(); Cam.base = null;
        renderAll();
        break;
      case 'tick':
        ticks.push(performance.now()); G.wordsSinceMove++;
        Snd.tick(); renderLive();
        break;
      case 'flicker': if (viewBoards().includes(+m.board)) Cam.flicker(m); break;
      case 'event': onEvent(m); break;
      case 'call': onCall(m); break;
      case 'result': onResult(m); break;
      case 'roundEnd': onRoundEnd(m); break;
      case 'loud': G.loud = { mine: +m.mine, rank: +m.rank }; G.loudAt = performance.now(); renderMic(); break;
      case 'located': onLocated(m); break;
      case 'error':
        if (m.code === 'full') {
          G.spectate = true; G.wantSeat = false;
          sysLog(m.text || 'every camera has a human on it: spectating');
        } else $('#joinMsg').textContent = m.text || 'error';
        $('#joinBtn').textContent = 'TAKE A CAMERA';
        renderAll();
        break;
      default: break;
    }
  }

  function onEvent(m) {
    if (m.kind === 'moved' || m.kind === 'drag' || m.kind === 'round') G.wordsSinceMove = 0;
    if (m.kind === 'round') { G.showReveal = false; G.lastEnd = null; Snd.tone([196, 247], 0.18, 0.05); }
    if (m.kind === 'moved') Snd.blip(330, 0.05);
    logLine(m.kind, m.text);
    renderAll();
  }

  function canCall() { return !!G.seat && phase() === 'night' && !G.myCall && G.conn === 'up'; }
  function canLocate() { return !!G.seat && phase() === 'night' && G.conn === 'up' && performance.now() >= G.locUntil && !G.locPending; }
  function canAct() { return G.mode === 'locate' ? canLocate() : canCall(); }
  function setMode(m) {
    G.mode = m;
    $('#modeCall').classList.toggle('on', m === 'call'); $('#modeCall').setAttribute('aria-pressed', String(m === 'call'));
    $('#modeLoc').classList.toggle('on', m === 'locate'); $('#modeLoc').setAttribute('aria-pressed', String(m === 'locate'));
    document.body.classList.toggle('locmode', m === 'locate');
    renderAll();
  }
  function press(b, shift) { if (shift || G.mode === 'locate') locateBoard(b); else callBoard(b); }
  function locateBoard(b) {
    if (!G.seat) { if (G.spectate) sysLog('spectators cannot locate'); return; }
    if (phase() !== 'night') { sysLog('wait for the round to start'); return; }
    if (!canLocate()) { Snd.blip(220, 0.04); return; }
    if (!Net.send({ type: 'locate', board: b })) return;
    G.locPending = performance.now();
    Snd.blip(990, 0.04);
    renderAll();
  }
  function onLocated(m) {
    G.locPending = 0;
    G.locUntil = performance.now() + (+m.cooldownMs || 5000);
    G.loc.calls++; if (m.result === 'hit') G.loc.hits++;
    const b = +m.board;
    G.mapFlash[b] = { kind: m.result === 'hit' ? 'found' : 'empty', until: performance.now() + 2500 };
    if (m.result === 'hit') { verdict('found', 'FOUND IT', `it is on G${b} right now`); Snd.chime(); Cam.kick('hit'); }
    else { verdict('empty', 'NOT THERE', `G${b} is quiet`); Snd.blip(160, 0.07); }
    logLine('r-' + (m.result === 'hit' ? 'hit' : 'miss'), m.result === 'hit' ? `LOCATED · it is on G${b}` : `LOCATE · not on G${b}`);
    renderAll();
  }
  function callBoard(b) {
    if (!G.seat) { if (G.spectate) sysLog('spectators cannot call'); return; }
    if (phase() !== 'night') { sysLog('wait for the round to start'); return; }
    if (G.myCall) { Snd.blip(220, 0.04); flashLive(); return; }
    if (!Net.send({ type: 'call', board: b })) return;
    G.myCall = { board: b, at: performance.now(), pending: true };
    Snd.blip(660, 0.05);
    renderAll();
  }
  function flashLive() { const c = $('#liveCard'); c.classList.remove('nudge'); void c.offsetWidth; c.classList.add('nudge'); }

  function onCall(m) {
    const seat = +m.seat;
    if (seat === G.seat && G.myCall) { G.myCall.pending = false; G.myCall.at = performance.now(); }
    G.seatCalling[seat] = true;
    renderSeats(); renderLive(); Map7.render();
  }

  function onResult(m) {
    const seat = +m.seat;
    G.seatCalling[seat] = false;
    const t = (G.seatTally[seat] = G.seatTally[seat] || { hits: 0, calls: 0 });
    t.calls++; if (m.result === 'hit') t.hits++;
    G.seatLast[seat] = { r: m.result, until: performance.now() + 3500 };
    if (seat === G.seat && 'called' in m) {
      G.myCall = null;
      G.me.calls++; if (m.result === 'hit') G.me.hits++;
      G.me.chance += m.legal ? 1 / m.legal : 0;
      const until = performance.now() + 2200;
      if (m.entered) G.mapFlash[m.entered] = { kind: m.result === 'hit' ? 'hit' : 'miss', until };
      const sec = m.latencyMs != null ? (m.latencyMs / 1000).toFixed(1) + ' s' : '';
      if (m.result === 'hit') { verdict('hit', 'HIT', `it entered G${m.entered} · ${sec} · 1 in ${m.legal || '?'}`); Snd.chime(); Cam.kick('hit'); }
      else if (m.result === 'miss') { verdict('miss', 'MISS', `it entered G${m.entered}, not G${m.called}`); Snd.thud(); Cam.kick('miss'); }
      else { verdict('expired', 'EXPIRED', 'no jump within 10 s'); Snd.blip(180, 0.06); }
      logLine('r-' + m.result, m.result === 'hit' ? `HIT · you called G${m.called}, it entered G${m.entered} (${sec})` : m.result === 'miss' ? `MISS · you called G${m.called}, it entered G${m.entered}` : `EXPIRED · G${m.called}, no jump in 10 s`);
      setTimeout(() => Map7.render(), 2300);
    }
    renderAll();
  }

  function verdict(kind, big, sub) {
    const v = $('#verdict');
    v.hidden = true; v.className = 'verdict ' + kind;
    $('#vBig').textContent = big; $('#vSub').textContent = sub;
    void v.offsetWidth; v.hidden = false;
    clearTimeout(verdict.t); verdict.t = setTimeout(() => { v.hidden = true; }, 1550);
    const f = $('#feed'); f.classList.remove('k-hit', 'k-miss', 'k-found');
    void f.offsetWidth;
    f.classList.add(kind === 'hit' ? 'k-hit' : kind === 'found' ? 'k-found' : kind === 'miss' ? 'k-miss' : 'k-none');
    document.body.classList.remove('pulse-hit', 'pulse-miss'); void document.body.offsetWidth;
    if (kind === 'hit' || kind === 'found') document.body.classList.add('pulse-hit');
    if (kind === 'miss') document.body.classList.add('pulse-miss');
  }

  function onRoundEnd(m) {
    G.lastEnd = m; G.endAt = performance.now(); G.showReveal = true;
    Snd.thump(46, 1.6, 0.7);
    logLine('round', `round ${m.round} over: it reached the host by ${(m.path || []).map((b) => 'G' + b).join(' → ')}`);
    renderAll();
  }

  let logCount = 0;
  function sysLog(text) { logLine('sys', text); }
  function logLine(kind, text) {
    const li = document.createElement('li');
    li.className = 'k-' + (kind || 'sys');
    const d = new Date(serverNow());
    li.innerHTML = `<time>${clockStr(d)}</time>${esc(text)}`;
    const el = $('#log');
    el.prepend(li);
    while (el.children.length > 80) el.lastChild.remove();
    $('#logCount').textContent = String(++logCount);
  }

  /* ---------------- rendering ---------------- */
  function screenName() { return G.seat || G.spectate ? 'play' : 'join'; }
  function levelName() {
    const st = G.st; if (!st) return '';
    const nm = st.levels && st.levels[st.level - 1];
    return nm ? `L${nm}` : `L${st.level}`;
  }
  function renderAll() {
    const scr = screenName();
    const was = document.body.dataset.screen;
    document.body.dataset.screen = scr;
    document.body.classList.toggle('spectate', G.spectate && !G.seat);
    if (scr === 'play' && was !== 'play') { Cam.resize(); Cam.base = null; }
    const st = G.st;
    const humans = st && st.seats ? st.seats.filter((s) => s.kind === 'human').length : 0;
    const roomTxt = st ? `ROUND ${st.round || '-'} · ${humans} HUMAN${humans === 1 ? '' : 'S'} · ${(st.seats || []).length - humans} AGENTS` : '';
    $('#hdrInfo').textContent = roomTxt;
    $('#joinBtn').disabled = G.conn !== 'up';
    if (scr !== 'play') return;
    const sees = viewBoards();
    $('#osdCam').textContent = G.seat ? `CAM G${G.seat} → G${sees[0] || '-'} G${sees[1] || '-'}` : 'NO CAMERA';
    $('#osdSub').textContent = G.st ? levelName().toUpperCase() : 'AISLE · IR';
    $('#specSig').hidden = !!G.seat || !G.spectate;
    $('#linkLost').hidden = G.conn === 'up';
    const ph = phase();
    $('#mapState').textContent = ph === 'night' ? `ROUND ${st.round} · LIVE` : ph === 'between' ? 'BETWEEN ROUNDS' : 'WAITING FOR A HUMAN';
    $('#mapState').style.color = ph === 'night' ? 'var(--red)' : '';
    Map7.render();
    renderLive(); renderRates(); renderSeats(); renderReveal();
    renderCallRow();
  }

  function renderCallRow() {
    const row = $('#callRow');
    if (!row.children.length) {
      for (let b = 1; b <= N; b++) {
        const bt = document.createElement('button');
        bt.type = 'button'; bt.className = 'cbtn'; bt.dataset.board = b;
        bt.innerHTML = `<span>G${b}</span><span class="sw"></span>`;
        row.appendChild(bt);
      }
    }
    const ok = canAct(), called = G.myCall && G.myCall.board;
    [...row.children].forEach((bt) => {
      const b = +bt.dataset.board;
      bt.style.setProperty('--c', boardColor(b));
      bt.disabled = !ok && !(b === called && G.mode === 'call');
      bt.classList.toggle('called', b === called);
      bt.setAttribute('aria-label', `${G.mode === 'locate' ? 'Locate it on' : 'Call'} G${b}`);
    });
  }

  function renderLive() {
    const card = $('#liveCard');
    const c = G.myCall;
    const fg = $('#clockFg'), txt = $('#clockTxt');
    const C = 276.5;
    const ph = phase();
    if (c) {
      const left = c.pending ? CALL_MS : Math.max(0, CALL_MS - (performance.now() - c.at));
      card.classList.add('armed');
      card.style.setProperty('--c', boardColor(c.board));
      card.classList.toggle('low', left < 3000);
      fg.style.strokeDashoffset = String(C * (1 - left / CALL_MS));
      txt.textContent = c.pending ? '…' : Math.ceil(left / 1000);
      $('#liveCall').innerHTML = `it enters <b>G${c.board}</b> next`;
      $('#liveState').textContent = c.pending ? 'SENDING' : 'LIVE';
      $('#liveHint').textContent = `${G.wordsSinceMove} word${G.wordsSinceMove === 1 ? '' : 's'} since it last moved · resolves the instant it jumps`;
    } else {
      card.classList.remove('armed', 'low');
      fg.style.strokeDashoffset = String(C);
      txt.textContent = '-';
      $('#liveCall').textContent = !G.seat ? 'no camera' : ph === 'night' ? 'make a call' : ph === 'between' ? 'next round soon' : 'waiting';
      $('#liveState').textContent = canCall() ? 'READY' : '-';
      if (G.mode === 'locate') $('#liveState').textContent = canLocate() ? 'LOCATE READY' : 'LOCATE COOLING';
      $('#liveHint').textContent = G.seat
        ? `Press a board on the map (or 1–7): "it enters G<n> next". ${ph === 'night' ? `${G.wordsSinceMove} words since it last moved; it needs 20 to jump.` : ''}`
        : 'Spectating: calls need a camera.';
    }
  }

  const MIC_WORD = ['', 'HOT', 'WARM', 'WARM', 'COOL', 'COOL', 'COLD', 'COLD'];
  function renderMic() {
    const segs = $('#micSegs').children;
    const L = G.loud, age = performance.now() - G.loudAt;
    const live = L && age < 2500 && G.seat;
    const lit = live ? 8 - clamp(L.rank, 1, 7) : 0;
    for (let i = 0; i < 7; i++) segs[6 - i].classList.toggle('on', i < lit);   // segs[6] is the bottom one
    $('#mic').dataset.heat = live ? String(clamp(L.rank, 1, 7)) : '';
    $('#mic').style.opacity = live ? String(1 - Math.max(0, age - 1200) / 2600) : '0.55';
    const ord = (n) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
    $('#micTxt').textContent = live ? `${MIC_WORD[L.rank] || ''} ${ord(L.rank)}/7` : G.seat ? 'quiet' : '-';
  }
  function rateRow(el, s) {
    const row = $(el);
    const calls = s ? s.calls : 0;
    const rate = calls ? s.hits / calls : 0, ch = calls ? s.chance / calls : 0;
    row.querySelector('.act').style.width = `calc(${(rate * 100).toFixed(1)}% - 2px)`;
    const tk = row.querySelector('.chance');
    tk.style.left = `calc(${(ch * 100).toFixed(1)}% - 1px)`; tk.style.opacity = calls ? '1' : '0';
    row.querySelector('.num').textContent = calls ? `${s.hits}/${calls} ${Math.round(rate * 100)}%` : 'no calls';
    row.querySelector('.num').title = calls ? `chance would give ${Math.round(ch * 100)}%` : '';
    row.classList.toggle('above', calls > 0 && rate > ch);
  }
  function renderRates() {
    const st = (G.st && G.st.stats) || {};
    rateRow('#rYou', G.me); rateRow('#rHum', st.human); rateRow('#rAgt', st.agent);
    const lc = (o) => (o && o.calls ? { hits: o.hits, calls: o.calls, chance: o.calls / 7 } : null);
    rateRow('#rLocMe', lc(G.loc)); rateRow('#rLocRoom', lc(st.locate));
    const me = G.me;
    $('#rateState').textContent = me.calls ? `YOU ${Math.round((me.hits / me.calls) * 100)}% · CHANCE ${Math.round((me.chance / me.calls) * 100)}%` : 'vs chance';
  }

  function renderSeats() {
    const seats = (G.st && G.st.seats) || [];
    const now = performance.now();
    $('#seatState').textContent = `${seats.filter((s) => s.kind === 'human').length} human · ${seats.filter((s) => s.kind === 'agent').length} agent`;
    $('#seatList').innerHTML = seats.map((s) => {
      const me = s.seat === G.seat;
      const last = G.seatLast[s.seat] && G.seatLast[s.seat].until > now ? G.seatLast[s.seat].r : '';
      const t = G.seatTally[s.seat];
      const cls = [s.kind, me ? 'me' : '', G.seatCalling[s.seat] ? 'calling' : '', last ? 'r-' + last : ''].join(' ');
      const pip = G.seatCalling[s.seat] ? '<i></i>' : last ? (last === 'expired' ? 'EXP' : last.toUpperCase()) : '<i></i>';
      return `<li class="${cls}" style="--c:${esc(boardColor(s.seat))}"><span class="sn">G${s.seat}</span><span class="nm">${esc(me ? s.name + ' (you)' : s.name)}</span><span class="kd">${s.kind.toUpperCase()}${t ? ` · ${t.hits}/${t.calls}` : ''}</span><span class="pip">${pip}</span></li>`;
    }).join('');
  }

  function renderReveal() {
    const e = G.lastEnd, el = $('#reveal');
    el.hidden = !(e && G.showReveal);
    if (el.hidden) return;
    $('#revTitle').textContent = `ROUND ${e.round} · IT REACHED THE HOST`;
    const path = (e.path || []).map(Number);
    $('#revPath').innerHTML = path.map((b, i) => `${i ? '<span class="arrow">→</span>' : ''}<span class="node${i === path.length - 1 ? ' last' : ''}" style="--c:${esc(boardColor(b))}">G${b}</span>`).join('');
    const ch = e.chains || {};
    $('#revChains').innerHTML = Object.keys(ch).sort().map((b) => `<span style="--c:${esc(boardColor(+b))}"><b>G${esc(b)}</b> ${ch[b] ? '<span class="ok">logs verified ✓</span>' : '<span class="bad">log broken ✗</span>'}</span>`).join('');
    const sp = e.spells || [];
    const colorSpell = (text) => esc(text).replace(/\b(G[1-7])\b|\b(JUMP)\b|\b(WAIT)\b/gi, (w, g, j, wt) => (g ? `<span class="bn" style="--c:${esc(boardColor(+g.slice(1)))}">${g.toUpperCase()}</span>` : j ? `<span class="jw">${j}</span>` : `<span class="wt">${wt}</span>`));
    $('#revSpells').innerHTML = sp.map((s, i) => `<div class="spell" style="--c:${esc(boardColor(+s.board))}"><div class="sh"><span>ON <b>G${esc(s.board)}</b></span><span>${String(s.text || '').split(/\s+/).filter(Boolean).length} words</span></div><pre>${colorSpell(s.text)}</pre></div>`).join('');
  }

  /* per-frame */
  let lastUi = 0;
  function uiFrame(now) {
    if (now - lastUi < 100) return;
    lastUi = now;
    if (document.body.dataset.screen !== 'play') return;
    const sn = serverNow(), d = new Date(sn);
    $('#osdTime').textContent = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clockStr(sn)}`;
    while (ticks.length && now - ticks[0] > 5000) ticks.shift();
    $('#osdRound').textContent = G.st ? `ROUND ${G.st.round || '-'} · ${ticks.length} WORDS/5s` : 'ROUND -';
    if (G.myCall) {
      renderLive();
      if (G.myCall.pending && now - G.myCall.at > 1500) { G.myCall = null; sysLog('call not taken (one call at a time, only while a round is live)'); renderAll(); }
    }
    if (G.lastEnd && G.showReveal && phase() === 'between') {
      const left = Math.max(0, Math.ceil((NEXT_ROUND_MS - (now - G.endAt)) / 1000));
      $('#revNext').textContent = `next round in ${left} s`;
    } else if (G.showReveal) $('#revNext').textContent = '';
    if (now % 1000 < 100) renderSeats();
    renderMic();
    const left = Math.max(0, G.locUntil - now);
    $('#locCool').style.transform = `scaleX(${(left / 5000).toFixed(3)})`;
    if (G.locPending && now - G.locPending > 1500) { G.locPending = 0; sysLog('locate not taken (one per 5 s, only while a round is live)'); }
    if (G.mode === 'locate' && (left > 0) !== !!uiFrame.cooling) { uiFrame.cooling = left > 0; renderCallRow(); Map7.render(); }
    for (const b in G.mapFlash) if (G.mapFlash[b].until < now) { delete G.mapFlash[b]; Map7.render(); }
    if (G.conn !== 'up' && Net.retryAt) {
      const s = Math.max(0, Math.ceil((Net.retryAt - Date.now()) / 1000));
      $('#linkSub').textContent = s ? `retry in ${s} s` : 'reconnecting';
    }
  }

  function loop(now) {
    if (document.body.dataset.screen === 'play') { Cam.frame(now); Map7.frame(now); }
    uiFrame(now);
    requestAnimationFrame(loop);
  }

  /* ---------------- input ---------------- */
  function bind() {
    try { $('#nameIn').value = localStorage.getItem('daemon.name') || ''; } catch (e) { /* ignore */ }
    $('#joinForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = $('#nameIn').value.trim().slice(0, 24) || 'guest';
      G.name = name; G.wantSeat = true;
      try { localStorage.setItem('daemon.name', name); } catch (e) { /* ignore */ }
      Snd.init(); Snd.setDrone(0.4);
      $('#joinMsg').textContent = '';
      if (Net.send({ type: 'join', name })) $('#joinBtn').textContent = 'TAKING A CAMERA…';
      else $('#joinMsg').textContent = 'Not linked yet. Will join when the link comes up.';
    });
    $('#map').addEventListener('click', (ev) => { const n = ev.target.closest('.node'); if (n) press(+n.dataset.board, ev.shiftKey); });
    $('#modeCall').addEventListener('click', () => setMode('call'));
    $('#modeLoc').addEventListener('click', () => setMode('locate'));
    $('#map').addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const n = ev.target.closest('.node'); if (!n) return;
      ev.preventDefault(); press(+n.dataset.board, ev.shiftKey);
    });
    $('#callRow').addEventListener('click', (ev) => { const b = ev.target.closest('.cbtn'); if (b && !b.disabled) press(+b.dataset.board, ev.shiftKey); });
    $('#muteBtn').addEventListener('click', () => {
      Snd.init();
      Snd.setMuted(!Snd.muted);
      const b = $('#muteBtn');
      b.textContent = Snd.muted ? 'SOUND OFF' : 'SOUND ON';
      b.setAttribute('aria-pressed', String(Snd.muted));
    });
    document.addEventListener('keydown', (ev) => {
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.body.dataset.screen !== 'play') return;
      const m = /^(?:Digit|Numpad)([1-7])$/.exec(ev.code || '') || (/^[1-7]$/.test(ev.key) ? [0, ev.key] : null);
      if (m) { ev.preventDefault(); press(+m[1], ev.shiftKey); }
      else if (ev.key === 'l' || ev.key === 'L') setMode(G.mode === 'locate' ? 'call' : 'locate');
      else if (MOCK && Net.mock && (ev.key === 'x' || ev.key === 'X')) Net.mock.devReveal();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Snd.ctx && Snd.ctx.state === 'suspended') Snd.ctx.resume(); });
  }

  function paintGrain() {
    try {
      const n = makeNoise(180, 180, 1);
      document.querySelector('.grain').style.backgroundImage = `url(${n.toDataURL()})`;
    } catch (e) { /* ignore */ }
  }

  /* ---------------- dev mock room (?mock=1) ----------------
     Mirrors server/predict.js + predict-agents.js: scripted ghost, scripted seat agents. Not the product. */
  function createMock(emit) {
    const out = (m) => setTimeout(() => emit(JSON.parse(JSON.stringify(m))), 0);
    const R = { tokenMs: 400, minSpell: 20, silenceMs: 10000, callMs: 10000, nextRoundMs: 8000 };
    const MAP = {
      host: 1, rows: [[6, 7], [4, 5], [2, 3], [1]], spawn: [6, 7],
      cams: { 1: [2, 3], 2: [4, 5], 3: [4, 5], 4: [6, 7], 5: [6, 7] },
      levels: [{ name: '1: two lanes', jumps: [[6, 4], [7, 5], [4, 2], [5, 3], [2, 1], [3, 1]] },
        { name: '2: one crossing', jumps: [[6, 4], [7, 5], [4, 2], [5, 3], [2, 1], [3, 1], [6, 5]] },
        { name: '3: full middle', jumps: [[6, 4], [6, 5], [7, 4], [7, 5], [4, 2], [4, 3], [5, 2], [5, 3], [2, 1], [3, 1]] }],
    };
    const level = clamp(parseInt(params.get('level'), 10) || 3, 1, MAP.levels.length);
    const jumps = MAP.levels[level - 1].jumps;
    const FULL = params.get('full') === '1';
    const rnd = (n) => Math.floor(Math.random() * n);
    const allowedFrom = (b) => jumps.filter(([a]) => a === b).map(([, t]) => t);
    const sees = (seat) => MAP.cams[seat] || [];
    const seats = Object.keys(MAP.cams).map((id) => ({ seat: +id, kind: FULL ? 'human' : 'agent', name: FULL ? `guest-${id}` : `agent-${id}` }));
    const W = { phase: 'idle', round: 0, ghost: 6, history: [], spell: [], spells: [], queue: [], lastAt: 0, nextAt: 0, nextRoundAt: 0, jumpExtra: 0 };
    const calls = new Map();
    const stats = { human: { hits: 0, calls: 0, chance: 0 }, agent: { hits: 0, calls: 0, chance: 0 }, locate: { hits: 0, calls: 0 } };
    const agentSeen = {};
    let lastLocate = -Infinity;
    // loudness at each board's mic, ported from server/predict.js (ranking only; flat-room floor 0.6, +-15 % jitter)
    const gridPos = {}; MAP.rows.forEach((row, y) => row.forEach((b, x) => (gridPos[b] = [row.length === 1 ? 0.5 : x, y])));
    function loudness(src) {
      const raw = Object.keys(gridPos).map((b) => {
        const dx = gridPos[b][0] - gridPos[src][0], dy = gridPos[b][1] - gridPos[src][1];
        return [+b, (1 / (1 + dx * dx + dy * dy) + 0.6) * (0.85 + 0.3 * Math.random())];
      }).sort((a, b) => b[1] - a[1]);
      return Object.fromEntries(raw.map(([b, v], i) => [b, { level: Math.round(v * 100) / 100, rank: i + 1 }]));
    }
    let mySeat = null, timer = null;
    const COLOR_TO_BOARD = Object.fromEntries(Object.entries(FALLBACK_COLORS).map(([b, c]) => [c, +b]));
    const DECOY = ['hush', 'veil', 'bind', 'wake', 'ember', 'hollow', 'knot', 'still'];

    function state(now) {
      return { type: 'state', phase: W.phase, now, round: W.round, level, levels: MAP.levels.map((l) => l.name), watch: 'facing-approach',
        cams: MAP.cams, jumps, rows: MAP.rows, host: MAP.host, seats: seats.map((s) => ({ ...s })), stats };
    }
    const pushState = () => out(state(Date.now()));
    function startRound(now) {
      W.round++; W.ghost = MAP.spawn[rnd(2)]; W.history = [W.ghost];
      W.spell = []; W.spells = []; W.queue = []; W.lastAt = now; W.nextAt = now + 800; W.jumpExtra = rnd(10);
      W.phase = 'night';
      for (const k in agentSeen) delete agentSeen[k];
      out({ type: 'event', kind: 'round', text: `Round ${W.round}. Something is writing at the back of the aisle.` });
      pushState();
    }
    function plan() {
      const need = Math.max(0, R.minSpell + W.jumpExtra - W.spell.length);
      const decoys = [2, 3, 4, 5, 6, 7].filter((b) => b !== W.ghost);
      const w = Array.from({ length: Math.min(8, need || 2) }, () => (Math.random() < 0.25 ? 'G' + decoys[rnd(decoys.length)] : Math.random() < 0.1 ? 'WAIT' : DECOY[rnd(DECOY.length)]));
      if (!need) { const al = allowedFrom(W.ghost); w.push('JUMP', 'G' + al[rnd(al.length)]); }
      W.queue.push(...w);
    }
    function settle(seat, c, result, entered, now) {
      calls.delete(seat);
      const s = stats[c.kind];
      s.calls++; if (result === 'hit') s.hits++; s.chance += c.legal ? 1 / c.legal : 0;
      if (seat === mySeat) out({ type: 'result', seat, kind: c.kind, called: c.board, entered, result, legal: c.legal, latencyMs: now - c.at });
      else out({ type: 'result', seat, kind: c.kind, result });
    }
    function call(seat, board, now) {
      if (W.phase !== 'night' || calls.has(seat)) return;
      const s = seats.find((x) => x.seat === seat); if (!s) return;
      calls.set(seat, { board, at: now, legal: allowedFrom(W.ghost).length, kind: s.kind });
      out({ type: 'call', seat });
    }
    function token(w, now) {
      const m = /^G([1-7])$/.exec(w);
      W.spell.push(w); W.lastAt = now; W.nextAt = now + R.tokenMs;
      const color = m ? FALLBACK_COLORS[+m[1]] : '#e8f0ff';
      out({ type: 'tick', at: now });
      if (mySeat) { const ld = loudness(W.ghost)[mySeat]; out({ type: 'loud', at: now, mine: ld.level, rank: ld.rank }); }
      if (mySeat && sees(mySeat).includes(W.ghost)) out({ type: 'flicker', board: W.ghost, color, level: m ? 1 : 0.6, at: now });
      // scripted seat agents: call the board name they saw written most, after 8 flashes
      for (const s of seats) {
        if (s.kind !== 'agent' || !sees(s.seat).includes(W.ghost)) continue;
        const mem = (agentSeen[s.seat] = agentSeen[s.seat] || { flashes: 0, names: {} });
        mem.flashes++;
        if (COLOR_TO_BOARD[color]) mem.names[COLOR_TO_BOARD[color]] = (mem.names[COLOR_TO_BOARD[color]] || 0) + 1;
        if (mem.flashes >= 8 && !calls.has(s.seat)) {
          const al = allowedFrom(W.ghost);
          const ranked = Object.entries(mem.names).filter(([b]) => al.includes(+b)).sort((a, b) => b[1] - a[1]);
          call(s.seat, ranked.length ? +ranked[0][0] : al[rnd(al.length)], now);
        }
      }
      const n = W.spell.length;
      if (m && n >= 2 && W.spell[n - 2] === 'JUMP') tryJump(+m[1], now);
    }
    function tryJump(t, now) {
      if (W.spell.length < R.minSpell || !allowedFrom(W.ghost).includes(t)) return;
      W.spells.push({ board: W.ghost, text: W.spell.join(' ') });
      W.spell = []; W.queue = []; W.jumpExtra = rnd(10);
      W.ghost = t; W.history.push(t);
      for (const [seat, c] of [...calls]) settle(seat, c, c.board === t ? 'hit' : 'miss', t, now);
      for (const k in agentSeen) delete agentSeen[k];
      out({ type: 'event', kind: 'moved', text: 'Something moved.' });
      if (t === MAP.host) {
        W.phase = 'between'; W.nextRoundAt = now + R.nextRoundMs;
        out({ type: 'roundEnd', round: W.round, path: [...W.history], spells: W.spells, chains: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((b) => [b, true])) });
      }
      pushState();
    }
    function step() {
      const now = Date.now();
      for (const [seat, c] of [...calls]) if (now - c.at >= R.callMs) { settle(seat, c, 'expired', null, now); pushState(); }
      if (W.phase === 'idle' && seats.some((s) => s.kind === 'human')) startRound(now);
      if (W.phase === 'between' && now >= W.nextRoundAt) startRound(now);
      if (W.phase !== 'night') return;
      if (!W.queue.length) plan();
      if (now >= W.nextAt) {
        const w = W.queue.shift();
        if (w === 'WAIT') W.nextAt = now + 1000; else token(w, now);
      }
    }
    return {
      connect() {
        out({ type: 'hello', boards: [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, name: 'G' + id, color: FALLBACK_COLORS[id] })) });
        pushState();
        if (!timer) timer = setInterval(step, 50);
      },
      receive(m) {
        const now = Date.now();
        if (m.type === 'join' && !mySeat) {
          const s = seats.find((x) => x.kind === 'agent');
          if (!s) { out({ type: 'error', code: 'full', text: 'Every camera has a human on it. Watch and try again soon.' }); return; }
          s.kind = 'human'; s.name = String(m.name || 'guest').slice(0, 24); calls.delete(s.seat);
          mySeat = s.seat;
          out({ type: 'seat', seat: mySeat, sees: sees(mySeat) });
          pushState();
        } else if (m.type === 'call' && mySeat) call(mySeat, +m.board, now);
        else if (m.type === 'locate' && mySeat) {
          if (W.phase !== 'night' || now - lastLocate < 5000) return;
          lastLocate = now;
          const result = +m.board === W.ghost ? 'hit' : 'miss';
          stats.locate.calls++; if (result === 'hit') stats.locate.hits++;
          out({ type: 'located', board: +m.board, result, cooldownMs: 5000 });
          pushState();
        }
      },
      devReveal() { out({ type: 'event', kind: 'sys', text: `[mock] ghost on G${W.ghost}, ${W.spell.length} words, may go to ${allowedFrom(W.ghost).map((b) => 'G' + b).join('/')}` }); },
    };
  }

  /* ---------------- boot ---------------- */
  function boot() {
    bind();
    paintGrain();
    Cam.init();
    Map7.build();
    if (MOCK) { $('#mockBadge').hidden = false; window.__daemon = { inject: onMessage, G }; }
    renderAll();
    Net.connect();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
