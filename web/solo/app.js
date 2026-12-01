/* DAEMON single-player browser client. Plain JS, no build. Server: ../../server/solo-server.js
   ?mock=1 runs a fake in-browser server with a scripted ghost (X logs where it is, E ends the night). */
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const MOCK = params.get('mock') === '1';
  const N = 7, LEDS = 21;
  const FALLBACK_COLORS = { 1: '#ff3b3b', 2: '#ff9f1c', 3: '#ffe14d', 4: '#18c9b5', 5: '#2ec4ff', 6: '#8b5cff', 7: '#ff4fd8' };
  const YOU = '#39ff5a';
  const RECHARGE_MS = 60000, REBOOT_MS = 66000, SILENCE_MS = 10000;  // display estimates; server is the authority

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // The funnel (owner, Nov 30): fixed cameras, every board faces the host G1. No loop.
  const SEES = { 1: [2, 3], 2: [1, 3], 3: [1, 2], 4: [2, 3], 5: [2, 3], 6: [4, 5], 7: [4, 5] };
  const DEFAULT_LOCKED = [1, 6, 7];
  const seesOf = (b) => SEES[b] || [];
  function hexRgb(hex) {
    const h = String(hex || '#ffffff').replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, 'f');
    return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
  }
  const rgba = (hex, a) => { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; };

  /* ---------------- client state ---------------- */
  const G = {
    hello: null,
    st: null,            // last state message
    stAt: 0,             // performance.now() when it arrived
    end: null,           // end message
    showEnd: false,
    inNight: false,      // we have a live night on this link
    starting: false,
    offset: 0,           // server clock - local clock
    nightStart: 0,       // performance.now()
    sinceMove: 0,        // words heard since the last 'moved' / 'drag'
    aim: false,
    darkAt: {},          // board -> performance.now() it went dark (estimate for countdown)
    conn: 'down',
    msg: '',
    level: 1,            // picked on the title screen; follows the server's level once a night starts
  };
  const ticks = [];
  let lastTick = 0;
  const serverNow = () => Date.now() + G.offset;
  const boardColor = (id) => {
    const b = G.hello && G.hello.boards && G.hello.boards.find((x) => x.id === id);
    return (b && b.color) || FALLBACK_COLORS[id] || '#ffffff';
  };
  const phase = () => (G.st && G.st.phase) || 'none';
  const myCam = () => (G.st && G.st.cam) || 0;
  const darkSet = () => new Set((G.st && G.st.dark) || []);
  const isSwitching = () => !!(G.st && G.st.switching);
  const ownDark = () => darkSet().has(myCam());
  const hostId = () => (G.st && G.st.host) || 1;
  const maxLevel = () => (G.st && G.st.maxLevel) || G.maxLevel || 315;
  const lockedSet = () => new Set((G.st && G.st.locked) || DEFAULT_LOCKED);
  const routesLabel = () => { const k = G.st && G.st.routes; return k ? `${k} route${k === 1 ? '' : 's'} tonight` : 'routes unknown'; };
  const nightLabel = () => `NIGHT ${(G.st && G.st.level) || G.level} / ${maxLevel()}`;
  // the 2 boards the feed shows (layout); empty `sees` from the server means blind right now
  const viewBoards = () => (myCam() ? seesOf(myCam()) : []);
  const liveSees = () => (G.st && G.st.sees) || [];
  function clockStr(ms) { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
  function nightClock() {
    if (!G.nightStart) return '00:00';
    const s = Math.max(0, Math.floor((performance.now() - G.nightStart) / 1000));
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }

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

  const Cam = {
    cv: null, ctx: null, W: 0, H: 0, base: null, baseKey: '', vig: null, noise: [], coarse: [],
    sprites: new Map(), leds: {}, tearUntil: 0, nextTear: 0, tearY: 0, tearDx: 0, lastDraw: 0,
    init() {
      this.cv = $('#cam');
      this.ctx = this.cv.getContext('2d');
      for (let i = 0; i < 4; i++) this.coarse.push(makeNoise(128, 72, 1));
      if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.cv);
      window.addEventListener('resize', () => this.resize());
      this.resize();
    },
    resize() {
      const r = this.cv.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (W === this.W && H === this.H) return;
      this.W = W; this.H = H; this.cv.width = W; this.cv.height = H;
      this.base = null; this.vig = null;
      const nw = Math.min(960, Math.round(W / 2)), nh = Math.min(540, Math.round(H / 2));
      this.noise = [];
      for (let i = 0; i < 5; i++) this.noise.push(makeNoise(nw, nh, 2.6));
    },
    reset() { this.leds = {}; },
    flicker(m) {
      const id = +m.board;
      const now = performance.now();
      const L = this.leds[id] || (this.leds[id] = { level: 0, t: 0, color: '#ffffff', jit: [] });
      const cur = this.intensity(L, now);
      const lv = clamp(typeof m.level === 'number' ? m.level : 1, 0, 1);
      L.color = m.color || '#ffffff';
      L.level = Math.max(lv, cur);
      L.t = now;
      L.jit = Array.from({ length: LEDS }, () => 0.62 + Math.random() * 0.38);
    },
    intensity(L, now) {
      if (!L || !L.t) return 0;
      const a = now - L.t;
      if (a > 520) return 0;
      return L.level * Math.exp(-a / 85);
    },
    sprite(color) {
      let s = this.sprites.get(color);
      if (s) return s;
      s = document.createElement('canvas'); s.width = s.height = 64;
      const x = s.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, rgba(color, 1)); g.addColorStop(0.18, rgba(color, 0.55)); g.addColorStop(0.45, rgba(color, 0.12)); g.addColorStop(1, rgba(color, 0));
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      if (this.sprites.size > 40) this.sprites.clear();
      this.sprites.set(color, s);
      return s;
    },
    slots() {
      const W = this.W, H = this.H;
      return [
        { cx: W * 0.285, cy: H * 0.5, len: W * 0.38, s: 1 },
        { cx: W * 0.735, cy: H * 0.405, len: W * 0.285, s: 0.76 },
      ];
    },
    buildBase(sees) {
      const W = this.W, H = this.H;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      let g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#060807'); g.addColorStop(0.62, '#0c0f0d'); g.addColorStop(0.68, '#0a0c0b'); g.addColorStop(1, '#040504');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      const vx = W * 0.56, vy = H * 0.34;
      g = x.createRadialGradient(vx, vy, 0, vx, vy, W * 0.35);
      g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.strokeStyle = 'rgba(150,170,155,0.035)'; x.lineWidth = Math.max(1, W / 900);
      for (let i = -6; i <= 6; i++) { x.beginPath(); x.moveTo(vx + i * W * 0.22, H); x.lineTo(vx, vy); x.stroke(); }
      g = x.createRadialGradient(vx - W * 0.02, vy - H * 0.06, 0, vx - W * 0.02, vy - H * 0.06, W * 0.05);
      g.addColorStop(0, 'rgba(70,160,110,0.10)'); g.addColorStop(1, 'rgba(70,160,110,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.fillStyle = 'rgba(120,200,150,0.18)'; x.fillRect(vx - W * 0.032, vy - H * 0.072, W * 0.024, H * 0.016);
      const upr = (ux, w, a) => {
        x.fillStyle = `rgba(22,27,24,${a})`; x.fillRect(ux, 0, w, H);
        x.fillStyle = `rgba(60,70,64,${a * 0.25})`; x.fillRect(ux, 0, Math.max(1, w * 0.12), H);
        x.fillStyle = 'rgba(0,0,0,0.35)';
        for (let y = 0; y < H; y += H / 28) x.fillRect(ux + w * 0.35, y, w * 0.3, H / 90);
      };
      upr(W * 0.035, W * 0.022, 0.95); upr(W * 0.51, W * 0.014, 0.8); upr(W * 0.955, W * 0.016, 0.85);
      const slots = this.slots();
      sees.forEach((id, i) => {
        const sl = slots[i]; if (!sl) return;
        const { cx, cy, len, s } = sl;
        const x0 = cx - len / 2, step = len / LEDS;
        const by = cy + len * 0.36;
        x.fillStyle = '#0f1311'; x.fillRect(i === 0 ? W * 0.035 : W * 0.51, by, i === 0 ? W * 0.49 : W * 0.46, len * 0.05);
        x.fillStyle = 'rgba(90,105,95,0.10)'; x.fillRect(i === 0 ? W * 0.035 : W * 0.51, by, i === 0 ? W * 0.49 : W * 0.46, Math.max(1, len * 0.006));
        const px = cx - len * 0.36, py = cy + len * 0.055, pw = len * 0.72, ph = len * 0.305;
        x.fillStyle = '#111915'; x.fillRect(px, py, pw, ph);
        x.strokeStyle = 'rgba(130,150,138,0.18)'; x.lineWidth = Math.max(1, s * W / 1200); x.strokeRect(px, py, pw, ph);
        x.fillStyle = '#141a17';
        x.fillRect(px + pw * 0.06, py + ph * 0.1, pw * 0.5, ph * 0.06);
        x.fillRect(px + pw * 0.06, py + ph * 0.84, pw * 0.44, ph * 0.06);
        x.fillRect(px + pw * 0.62, py + ph * 0.3, pw * 0.2, pw * 0.2);
        x.fillRect(px + pw * 0.86, py + ph * 0.22, pw * 0.14, ph * 0.3);
        x.fillRect(px + pw * 0.86, py + ph * 0.62, pw * 0.1, ph * 0.16);
        x.fillStyle = 'rgba(160,175,165,0.07)';
        for (let k = 0; k < 14; k++) x.fillRect(px + pw * (0.07 + k * 0.034), py + ph * 0.11, Math.max(1, pw * 0.01), ph * 0.04);
        x.fillStyle = '#121513'; x.fillRect(x0 - step * 0.3, cy - step * 0.38, len + step * 0.6, step * 0.76);
        x.strokeStyle = 'rgba(120,135,125,0.08)'; x.strokeRect(x0 - step * 0.3, cy - step * 0.38, len + step * 0.6, step * 0.76);
        for (let k = 0; k < LEDS; k++) {
          const lx = x0 + step * (k + 0.5);
          x.fillStyle = '#181c1a'; x.fillRect(lx - step * 0.2, cy - step * 0.2, step * 0.4, step * 0.4);
          x.fillStyle = 'rgba(200,215,205,0.06)'; x.fillRect(lx - step * 0.2, cy - step * 0.2, step * 0.4, Math.max(1, step * 0.06));
        }
        const fs = Math.round(len * 0.07);
        const tw = fs * 1.9, th = fs * 1.15, tx = x0, ty = cy - step * 0.6 - th - len * 0.02;
        x.fillStyle = 'rgba(170,180,172,0.34)'; x.fillRect(tx, ty, tw, th);
        x.fillStyle = 'rgba(6,8,7,0.92)'; x.font = `600 ${fs}px ${FONT}`;
        x.textBaseline = 'middle'; x.fillText('G' + id, tx + fs * 0.25, ty + th * 0.54);
        x.fillStyle = rgba(boardColor(id), 0.35); x.fillRect(tx + tw - fs * 0.38, ty + th * 0.3, fs * 0.22, th * 0.4);
      });
      this.base = c;
      const v = document.createElement('canvas'); v.width = W; v.height = H;
      const vx2 = v.getContext('2d');
      g = vx2.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, W * 0.66);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.82)');
      vx2.fillStyle = g; vx2.fillRect(0, 0, W, H);
      this.vig = v;
    },
    drawStatic(now, heavy) {
      const x = this.ctx, W = this.W, H = this.H;
      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.imageSmoothingEnabled = false;
      const n = this.coarse[(Math.random() * this.coarse.length) | 0];
      x.drawImage(n, -Math.random() * 20, -Math.random() * 12, W + 40, H + 24);
      x.fillStyle = heavy ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.35)'; x.fillRect(0, 0, W, H);
      const ry = ((now / 9) % (H * 1.4)) - H * 0.2;
      const g = x.createLinearGradient(0, ry, 0, ry + H * 0.18);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, ry, W, H * 0.18);
      if (heavy) {   // rolling sync bars while the camera warms up
        for (let i = 0; i < 3; i++) {
          const y = Math.random() * H, h = H * (0.01 + Math.random() * 0.05);
          x.fillStyle = `rgba(230,240,232,${0.05 + Math.random() * 0.12})`; x.fillRect(0, y, W, h);
        }
      }
      x.imageSmoothingEnabled = true;
      if (this.vig) x.drawImage(this.vig, 0, 0);
    },
    frame(now) {
      if (!this.W) { this.resize(); if (!this.W) return; }
      if (now - this.lastDraw < 1000 / 30) return;
      this.lastDraw = now;
      const x = this.ctx, W = this.W, H = this.H;
      const sees = viewBoards(), dark = darkSet();
      const key = `${W}x${H}:${sees.join(',')}`;
      if (!this.base || this.baseKey !== key) { this.buildBase(sees); this.baseKey = key; }
      if (isSwitching()) { this.drawStatic(now, true); return; }
      if (ownDark() || G.conn !== 'up' || !sees.length) { this.drawStatic(now, false); return; }

      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.drawImage(this.base, 0, 0);
      const slots = this.slots();
      let total = 0;
      sees.forEach((id, i) => {
        const sl = slots[i]; if (!sl) return;
        const { cx, cy, len } = sl;
        const step = len / LEDS, x0 = cx - len / 2;
        if (dark.has(id)) {
          x.globalCompositeOperation = 'source-over';
          x.fillStyle = 'rgba(0,0,0,0.72)'; x.fillRect(cx - len * 0.56, cy - len * 0.2, len * 1.12, len * 0.62);
          if (Math.floor(now / 700) % 2 === 0) {
            const fs = Math.round(len * 0.045);
            x.font = `${fs}px ${FONT}`;
            x.fillStyle = 'rgba(210,70,60,0.55)'; x.textBaseline = 'middle';
            x.fillText(`G${id} · NO POWER`, x0, cy);
          }
          return;
        }
        const L = this.leds[id];
        const I = this.intensity(L, now);
        total += I;
        x.globalCompositeOperation = 'lighter';
        if (I > 0.004) {
          const col = L.color;
          let g = x.createRadialGradient(cx, cy, 0, cx, cy, len * 0.95);
          g.addColorStop(0, rgba(col, 0.26 * I)); g.addColorStop(0.4, rgba(col, 0.08 * I)); g.addColorStop(1, rgba(col, 0));
          x.fillStyle = g; x.fillRect(cx - len, cy - len, len * 2, len * 2);
          g = x.createRadialGradient(cx, cy + len * 0.42, 0, cx, cy + len * 0.42, len * 0.7);
          g.addColorStop(0, rgba(col, 0.09 * I)); g.addColorStop(1, rgba(col, 0));
          x.fillStyle = g; x.fillRect(cx - len, cy - len * 0.3, len * 2, len * 1.4);
          const sp = this.sprite(col), core = this.sprite('#ffffff');
          const gz = step * 3.4, cz = step * 0.9;
          for (let k = 0; k < LEDS; k++) {
            const lx = x0 + step * (k + 0.5), a = clamp(I * (L.jit[k] || 1), 0, 1);
            x.globalAlpha = a; x.drawImage(sp, lx - gz / 2, cy - gz / 2, gz, gz);
            x.globalAlpha = a * 0.85; x.drawImage(core, lx - cz / 2, cy - cz / 2, cz, cz);
          }
          x.globalAlpha = 1;
        }
      });
      x.globalCompositeOperation = 'lighter';
      if (total > 0.02) { x.fillStyle = `rgba(150,165,155,${0.035 * Math.min(1, total)})`; x.fillRect(0, 0, W, H); }
      x.imageSmoothingEnabled = false;
      x.globalAlpha = 0.05 + 0.06 * (1 - Math.min(1, total));
      const n = this.noise[(Math.random() * this.noise.length) | 0];
      const ox = (Math.random() * 8) | 0, oy = (Math.random() * 8) | 0;
      x.drawImage(n, -ox, -oy, n.width * 2, n.height * 2);
      x.drawImage(n, n.width * 2 - ox, -oy, n.width * 2, n.height * 2);
      x.drawImage(n, -ox, n.height * 2 - oy, n.width * 2, n.height * 2);
      x.globalAlpha = 1; x.imageSmoothingEnabled = true;
      x.globalCompositeOperation = 'source-over';
      if (now > this.nextTear) {
        this.tearUntil = now + 90 + Math.random() * 120; this.nextTear = now + 4000 + Math.random() * 9000;
        this.tearY = Math.random() * H * 0.9; this.tearDx = (Math.random() - 0.5) * W * 0.025;
      }
      if (now < this.tearUntil) {
        const h = H * 0.035;
        x.drawImage(this.cv, 0, this.tearY, W, h, this.tearDx, this.tearY, W, h);
        x.fillStyle = 'rgba(220,230,222,0.05)'; x.fillRect(0, this.tearY, W, Math.max(1, h * 0.1));
      }
      x.drawImage(this.vig, 0, 0);
    },
  };

  /* ---------------- floor map: the funnel, top-down ----------------
     Back of the aisle at the top, host at the bottom. No loop: nothing leads from the host back up.
       back   G6  G7   (locked)
       middle G4  G5
       front  G2  G3
       host     G1     (locked) */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MAP_POS = { 6: [100, 52], 7: [220, 52], 4: [100, 140], 5: [220, 140], 2: [100, 228], 3: [220, 228], 1: [160, 306] };
  const Map7 = {
    el: null, nodes: {}, cone: null, jumps: null, jumpKey: '',
    pos(i) { return MAP_POS[i]; },
    mk(tag, attrs, parent) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; },
    init() {
      const s = (this.el = $('#map'));
      const defs = this.mk('defs', {}, s);
      const mkr = this.mk('marker', { id: 'jhead', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
      this.mk('path', { d: 'M0,0 L10,5 L0,10 Z', class: 'jhead' }, mkr);
      // two open walls narrowing to the host: a funnel, never a closed shape
      this.mk('polyline', { class: 'wall', points: '34,14 34,248 128,334' }, s);
      this.mk('polyline', { class: 'wall', points: '286,14 286,248 192,334' }, s);
      [['BACK', 52], ['MIDDLE', 140], ['FRONT', 228]].forEach(([t, y]) => { const e = this.mk('text', { class: 'row', x: 160, y: y + 4 }, s); e.textContent = t; });
      this.jumps = this.mk('g', { class: 'jumps' }, s);
      this.cone = this.mk('polygon', { class: 'cone', points: '' }, s);
      for (let i = 1; i <= N; i++) {
        const [x, y] = this.pos(i);
        const g = this.mk('g', { class: 'node', 'data-board': i, tabindex: 0, role: 'button', 'aria-label': `G${i}` }, s);
        g.style.setProperty('--c', boardColor(i));
        this.mk('circle', { class: 'hit', cx: x, cy: y, r: 30 }, g);
        const glow = this.mk('circle', { class: 'glow', cx: x, cy: y, r: 27 }, g);
        this.mk('circle', { class: 'hostring', cx: x, cy: y, r: 25 }, g);
        this.mk('circle', { class: 'disc', cx: x, cy: y, r: 19 }, g);
        this.mk('path', { class: 'x', d: `M${x - 9},${y - 9} L${x + 9},${y + 9} M${x + 9},${y - 9} L${x - 9},${y + 9}` }, g);
        this.mk('path', { class: 'cross', d: `M${x - 26},${y} L${x - 12},${y} M${x + 12},${y} L${x + 26},${y} M${x},${y - 26} L${x},${y - 12} M${x},${y + 12} L${x},${y + 26}` }, g);
        const lbl = this.mk('text', { class: 'lbl', x, y }, g); lbl.textContent = 'G' + i;
        const tag = this.mk('text', { class: 'tag', x, y: y + 35 }, g);
        const htag = this.mk('text', { class: 'htag', x: x + 34, y: y + 4 }, g); htag.textContent = 'HOST';
        this.nodes[i] = { g, glow, tag };
      }
    },
    recolor() { for (let i = 1; i <= N; i++) if (this.nodes[i]) this.nodes[i].g.style.setProperty('--c', boardColor(i)); },
    drawJumps() {
      const open = (G.st && G.st.openJumps) || [];
      const key = JSON.stringify(open);
      if (key === this.jumpKey) return;
      this.jumpKey = key;
      this.jumps.textContent = '';
      for (const [a, b] of open) {
        const [x1, y1] = this.pos(a), [x2, y2] = this.pos(b);
        const d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
        // G2<->G3 sideways jumps bow a little so both directions would stay readable
        const side = a === 2 || a === 3 ? (b === 1 ? 0 : (a === 2 ? -10 : 10)) : 0;
        const sx = x1 + ux * 23, sy = y1 + uy * 23, ex = x2 - ux * 24, ey = y2 - uy * 24;
        if (side) this.mk('path', { class: 'jump', d: `M${sx},${sy + side} Q${(sx + ex) / 2},${(sy + ey) / 2 + side * 2.2} ${ex},${ey + side}`, 'marker-end': 'url(#jhead)' }, this.jumps);
        else this.mk('line', { class: 'jump', x1: sx, y1: sy, x2: ex, y2: ey, 'marker-end': 'url(#jhead)' }, this.jumps);
      }
    },
    render() {
      const cam = myCam(), dark = darkSet(), sw = G.st && G.st.switching, sees = cam ? seesOf(cam) : [];
      const host = hostId(), locked = lockedSet();
      const watchers = cam ? [1, 2, 3, 4, 5, 6, 7].filter((b) => b !== cam && seesOf(b).includes(cam)) : [];
      const now = performance.now();
      this.drawJumps();
      for (let i = 1; i <= N; i++) {
        const n = this.nodes[i];
        n.g.classList.toggle('me', i === cam && !sw && !dark.has(i));
        n.g.classList.toggle('seen', !sw && !dark.has(cam) && sees.includes(i));
        n.g.classList.toggle('dark', dark.has(i));
        n.g.classList.toggle('host', i === host);
        n.g.classList.toggle('locked', locked.has(i));
        n.g.classList.toggle('target', !!(sw && sw.to === i));
        let tag = '';
        if (dark.has(i)) {
          const t0 = G.darkAt[i];
          tag = t0 ? `DARK ${Math.max(0, Math.ceil((REBOOT_MS - (now - t0)) / 1000))}s` : 'DARK';
        } else if (sw && sw.to === i) tag = 'WARMING';
        else if (i === cam) tag = sw ? 'LEAVING' : 'YOU';
        else if (!sw && sees.includes(i)) tag = 'IN VIEW';
        else if (!sw && watchers.includes(i)) tag = 'CAN SEE YOU';
        else if (locked.has(i)) tag = 'LOCKED';
        n.tag.textContent = tag;
        n.g.classList.toggle('watcher', tag === 'CAN SEE YOU');
        const act = G.aim ? 'shoot' : locked.has(i) ? 'camera locked' : 'watch from here';
        n.g.setAttribute('aria-label', `G${i}${i === host ? ', host' : ''}${tag ? ', ' + tag.toLowerCase() : ''}, ${act}`);
      }
      if (cam && !sw && !dark.has(cam) && sees.length === 2) {
        this.cone.setAttribute('points', [this.pos(cam), this.pos(sees[0]), this.pos(sees[1])].map((p) => p.join(',')).join(' '));
      } else this.cone.setAttribute('points', '');
      this.el.classList.toggle('aim', G.aim);
      $('#mapState').textContent = sw ? `SWITCHING → G${sw.to}` : cam ? `YOU ON G${cam}` : 'YOU ON G-';
      $('#mapState').style.color = sw ? 'var(--amber)' : cam ? 'var(--you)' : '';
      if (!G.aim) $('#mapHint').textContent = `${routesLabel()} · faint arrows are tonight's open jumps. Click a seat (G2–G5) to watch from it.`;
    },
    frame(now) {   // map nodes echo the flashes the feed shows
      for (let i = 1; i <= N; i++) {
        const L = Cam.leds[i], I = Cam.intensity(L, now);
        const n = this.nodes[i];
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
        setConn('up'); this.mock.hello(); return;
      }
      const url = (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws';
      let ws;
      try { ws = new WebSocket(url); } catch (e) { setConn('down'); this.retry(); return; }
      this.ws = ws; setConn('connecting');
      ws.onopen = () => { this.backoff = 500; setConn('up'); };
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
      sysLog('link lost');
      if (G.inNight && !G.end) { G.inNight = false; G.msg = 'The link dropped and that night was lost. Begin again.'; }
      G.starting = false;
    }
    renderAll();
  }

  /* ---------------- message handling ---------------- */
  function onMessage(m) {
    switch (m.type) {
      case 'hello': G.hello = m; Map7.recolor(); renderAll(); break;
      case 'state': onState(m); break;
      case 'tick': onTick(m); break;
      case 'flicker': if (liveSees().includes(+m.board)) Cam.flicker(m); break;
      case 'event': onEvent(m); break;
      case 'end': onEnd(m); break;
      case 'error':
        G.starting = false; G.inNight = false; G.end = null; G.showEnd = false;
        G.msg = m.text || (m.code === 'busy' ? 'All nights are taken. Try again in a minute.' : 'Error.');
        Snd.setDrone(0.12);
        renderAll();
        break;
      default: break;
    }
  }

  function onState(m) {
    if (m.phase === 'night' && G.end && !G.starting) return;   // stale state from a night that already ended
    const prev = G.st;
    G.st = m; G.stAt = performance.now();
    if (typeof m.now === 'number') G.offset = m.now - Date.now();
    if (m.phase === 'night' && !G.inNight) startLocalNight();
    // camera switch began: static hiss for the warm-up time
    if (m.switching && !(prev && prev.switching)) {
      const ms = Math.max(200, m.switching.at - m.now);
      Snd.staticFor(ms);
      Cam.reset();
    }
    if (!m.switching && prev && prev.switching) { Snd.stopStatic(); sysLog(`now watching from G${m.cam}`); }
    // dark tracking for countdowns
    const d = new Set(m.dark || []);
    for (const b of d) if (!G.darkAt[b]) G.darkAt[b] = performance.now();
    for (const b of Object.keys(G.darkAt)) if (!d.has(+b)) delete G.darkAt[b];
    renderAll();
  }

  function startLocalNight() {
    G.inNight = true; G.starting = false; G.end = null; G.showEnd = false; G.msg = '';
    G.nightStart = performance.now(); G.sinceMove = 0; G.darkAt = {}; G.aim = false;
    if (G.st.level) G.level = G.st.level;
    ticks.length = 0; lastTick = 0;
    Cam.reset();
    $('#log').innerHTML = ''; logCount = 0;
    sysLog(`${nightLabel().toLowerCase()} starts · you watch from G${G.st.cam} · ${routesLabel()}`);
    Snd.setDrone(0.5);
  }

  function onTick() {
    const now = performance.now();
    ticks.push(now); lastTick = now;
    G.sinceMove++;
    Snd.tick();
    renderWords();
  }

  function onEvent(m) {
    if (m.kind === 'moved' || m.kind === 'drag') G.sinceMove = 0;
    if (m.kind === 'shot') {
      Snd.thump(62, 1.4, 1.0);
      const f = $('#shotFlash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
      setAim(false);
    }
    if (m.kind === 'moved') Snd.tone([196, 185], 0.22, 0.05);
    if (m.kind === 'miss' && m.board) G.darkAt[m.board] = performance.now();
    logLine(m);
    renderWords();
  }

  function onEnd(m) {
    G.end = m; G.inNight = false; G.starting = false; setAim(false);
    Snd.stopStatic();
    logLine({ kind: 'sys', text: `night over: ${m.result}` });
    if (m.result === 'caught' || m.result === 'lost') {
      Snd.glitch();
      const fx = $('#caughtFx'); fx.hidden = false;
      const t = m.result === 'lost' ? 'IT GOT IN' : 'FOUND YOU';
      fx.firstElementChild.textContent = t; fx.firstElementChild.dataset.text = t;
      setTimeout(() => { fx.hidden = true; G.showEnd = true; renderAll(); }, 1600);
      Snd.setDrone(0.2);
    } else {
      if (m.result === 'won') Snd.tone([392, 523, 659], 0.28, 0.08);
      setTimeout(() => { G.showEnd = true; renderAll(); }, m.result === 'won' ? 900 : 300);
      Snd.setDrone(0.15);
    }
    renderAll();
  }

  function sysLog(text) { logLine({ kind: 'sys', text }); }
  let logCount = 0;
  function logLine(m) {
    const li = document.createElement('li');
    li.className = 'k-' + (m.kind || 'sys');
    li.innerHTML = `<time>${nightClock()}</time>${esc(m.text || m.kind)}`;
    const el = $('#log');
    el.prepend(li);
    while (el.children.length > 80) el.lastChild.remove();
    logCount++;
    $('#logCount').textContent = String(logCount);
  }

  /* ---------------- rendering ---------------- */
  function screenName() {
    if (G.end && G.showEnd) return 'end';
    if (G.end || (G.inNight && G.st && G.st.phase === 'night')) return 'night';
    return 'title';
  }
  function renderAll() {
    const scr = screenName();
    const was = document.body.dataset.screen;
    document.body.dataset.screen = scr;
    document.body.dataset.phase = phase();
    if (G.end) document.body.dataset.result = G.end.result; else delete document.body.dataset.result;
    if (scr === 'night' && was !== 'night') { Cam.resize(); Cam.base = null; }
    const tb = $('#beginBtn');
    tb.disabled = G.starting || G.conn !== 'up';
    tb.textContent = G.starting ? 'WAKING THE BOARDS…' : G.conn !== 'up' ? 'NO LINK' : 'BEGIN THE NIGHT';
    $('#titleMsg').textContent = G.msg;
    const lvIn = $('#lvOut');
    lvIn.max = String(maxLevel());
    if (document.activeElement !== lvIn) lvIn.value = String(G.level);
    $('#lvMax').textContent = `/ ${maxLevel()}`;
    $('#lvMinus').disabled = G.level <= 1;
    $('#lvPlus').disabled = G.level >= maxLevel();
    $('#hdrInfo').textContent = scr === 'night' && myCam() ? `${nightLabel()} · CAM G${myCam()} · ${nightClock()}` : '';
    if (scr === 'night') { renderNight(); }
    if (scr === 'end') renderEnd();
  }

  function renderNight() {
    const cam = myCam(), sw = G.st && G.st.switching, sees = cam ? seesOf(cam) : [];
    $('#osdNight').textContent = `${nightLabel()} · ${nightClock()}`;
    $('#osdCam').textContent = sw ? `CAM G${sw.to} → G${seesOf(sw.to).join(' G')}` : cam ? `CAM G${cam} → G${sees[0]} G${sees[1]}` : 'CAM -';
    $('#osdSub').textContent = sw ? 'CONNECTING' : ownDark() ? 'NO SIGNAL' : 'AISLE 7 · IR';
    $('#switchSig').hidden = !sw;
    if (sw) $('#switchSub').textContent = `CAM G${sw.to} WARMING UP`;
    $('#noSig').hidden = !!sw || !ownDark();
    if (ownDark()) $('#noSigSub').textContent = `G${cam} IS DOWN · REBOOTING`;
    $('#linkLost').hidden = G.conn === 'up';
    Map7.render();
    renderGun();
    renderWords();
  }

  function gunNow() {
    const g = (G.st && G.st.gun) || { charge: 1, ready: true };
    if (g.ready) return { charge: 1, ready: true };
    const est = g.charge + (performance.now() - G.stAt) / RECHARGE_MS;
    return { charge: Math.min(0.995, est), ready: false };
  }
  function renderGun() {
    const g = gunNow();
    const card = $('#gunCard');
    card.classList.toggle('ready', g.ready);
    card.classList.toggle('charging', !g.ready);
    $('#gunFill').style.width = `${Math.round(g.charge * 100)}%`;
    $('#gunState').textContent = g.ready ? (G.aim ? 'AIMING · PICK A BOARD' : 'READY') : `RELOADING ${Math.max(1, Math.ceil((1 - g.charge) * RECHARGE_MS / 1000))} s`;
    $('#aimBtn').disabled = !g.ready || phase() !== 'night';
  }

  function renderWords() {
    const min = (G.st && G.st.rules && G.st.rules.minSpell) || 20;
    const n = G.sinceMove;
    $('#sinceMove').textContent = String(n);
    $('#sinceMoveTxt').textContent = n >= min ? `words since it last moved — it can jump` : `words since it last moved (jumps at ${min})`;
    $('#rateCard').classList.toggle('armed', n >= min);
  }

  function colorSpell(text) {
    return esc(text).replace(/\b(G[1-7])\b|\b(JUMP)\b|\b(WAIT)\b/gi, (w, g, j, wt) => {
      if (g) return `<span class="bn" style="--c:${esc(boardColor(+g.slice(1)))}">${g.toUpperCase()}</span>`;
      if (j) return `<span class="jw">${j}</span>`;
      return `<span class="wt">${wt}</span>`;
    });
  }

  function renderEnd() {
    const e = G.end || {};
    const path = (e.path || []).map(Number);
    const last = path[path.length - 1];
    const T = { won: 'GOT IT', caught: 'CAUGHT', lost: 'IT GOT IN', dawn: 'DAWN' };
    const lv = G.level, maxL = maxLevel(), host = hostId();
    $('#endTitle').textContent = T[e.result] || 'END';
    $('#endTitle').dataset.text = T[e.result] || 'END';
    $('#endSys').textContent = `NIGHT ${lv} / ${maxL} · END OF TAPE · ${pad(Math.floor((e.seconds || 0) / 60))}:${pad((e.seconds || 0) % 60)}`;
    const sub = {
      won: lv >= maxL ? `You shot G${last} with it inside. You survived all ${maxL} nights.` : `You shot G${last} with it inside. ${e.seconds || 0} s.`,
      lost: `It came down the aisle and reached the host, G${host || last}. ${e.seconds || 0} s.`,
      caught: `It jumped onto your green light on G${last}. ${e.seconds || 0} s.`,
      dawn: `The night ran out. It is still in there, on G${last}.`,
    };
    $('#endSub').textContent = sub[e.result] || '';
    const busy = G.starting || G.conn !== 'up';
    const nb = $('#nextBtn'), ab = $('#againBtn');
    const won = e.result === 'won';
    nb.hidden = !won || lv >= maxL;
    nb.textContent = G.starting ? 'WAKING THE BOARDS…' : `NEXT NIGHT · ${lv + 1}`;
    nb.disabled = busy;
    ab.disabled = busy;
    ab.textContent = won ? 'REPLAY' : 'TRY THIS NIGHT AGAIN';
    ab.className = 'btn' + (won && lv < maxL ? '' : ' primary');
    const moves = Math.max(0, path.length - 1);
    $('#endPathSub').textContent = `${moves} move${moves === 1 ? '' : 's'}`;
    $('#endPath').innerHTML = path.length
      ? path.map((b, i) => {
        const back = i > 0 && !seesOf(path[i - 1]).includes(b);
        return `${i ? `<span class="arrow${back ? ' back' : ''}" title="${back ? 'dragged back' : 'jumped'}">${back ? '↶' : '→'}</span>` : ''}<span class="node${i === path.length - 1 ? ' last' : ''}" style="--c:${esc(boardColor(b))}">G${esc(b)}</span>`;
      }).join('')
      : '<span class="dim" style="font-family:var(--mono);font-size:12px">not revealed</span>';
    const spells = e.spells || [];
    $('#endSpells').innerHTML = spells.length
      ? spells.map((s, i) => {
        const words = String(s.text || '').split(/\s+/).filter(Boolean).length;
        return `<div class="spell" style="--c:${esc(boardColor(+s.board))}"><div class="sh"><span>SPELL ${i + 1} · ON <b>G${esc(s.board)}</b></span><span>${words} words</span></div><pre>${colorSpell(s.text)}</pre></div>`;
      }).join('')
      : '<p class="dim">Nothing written.</p>';
  }

  /* per-frame UI */
  const bars = [];
  function buildBars() {
    const el = $('#tickBars');
    for (let i = 0; i < 25; i++) { const b = document.createElement('i'); el.appendChild(b); bars.push(b); }
  }
  let lastUi = 0;
  function uiFrame(now) {
    if (now - lastUi < 100) return;
    lastUi = now;
    if (document.body.dataset.screen !== 'night') return;
    const sn = serverNow();
    const d = new Date(sn);
    $('#osdTime').textContent = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clockStr(sn)}`;
    $('#osdNight').textContent = `${nightLabel()} · ${nightClock()}`;
    $('#hdrInfo').textContent = myCam() ? `${nightLabel()} · CAM G${myCam()} · ${nightClock()}` : '';
    while (ticks.length && now - ticks[0] > 5000) ticks.shift();
    const rate = ticks.length / 5;
    const bins = new Array(25).fill(0);
    for (const t of ticks) { const k = Math.min(24, Math.floor((now - t) / 200)); bins[24 - k]++; }
    for (let i = 0; i < 25; i++) bars[i].style.height = `${Math.min(100, bins[i] * 45)}%`;
    $('#tickRate').textContent = `${ticks.length} in 5 s`;
    $('#rateCard').classList.toggle('hot', rate >= 1.5);
    const live = phase() === 'night' && !G.end;
    const since = lastTick ? (now - lastTick) / 1000 : (live ? (now - G.nightStart) / 1000 : Infinity);
    const ts = $('#tickSince');
    ts.textContent = !live ? 'the night is over'
      : !lastTick ? `no writing heard yet · silent ${since.toFixed(1)} s`
        : since < 0.6 ? 'writing now'
          : `silent ${since.toFixed(1)} s${since > 6 ? ` · dragged back at ${SILENCE_MS / 1000} s` : ''}`;
    ts.classList.toggle('warm', live && since > 6 && since < 10.5);
    if (G.st && G.st.switching) {
      const left = Math.max(0, (G.st.switching.at - sn) / 1000);
      $('#switchSub').textContent = `CAM G${G.st.switching.to} WARMING UP · ${left.toFixed(1)} s`;
    }
    renderGun();
    if (Object.keys(G.darkAt).length) Map7.render();
    if (G.conn !== 'up' && Net.retryAt) {
      const s = Math.max(0, Math.ceil((Net.retryAt - Date.now()) / 1000));
      $('#linkSub').textContent = s ? `retry in ${s} s` : 'reconnecting';
    }
  }

  function loop(now) {
    if (document.body.dataset.screen === 'night') { Cam.frame(now); Map7.frame(now); }
    uiFrame(now);
    requestAnimationFrame(loop);
  }

  /* ---------------- input ---------------- */
  function setAim(on) {
    G.aim = !!on && gunNow().ready && phase() === 'night';
    document.body.classList.toggle('aiming', G.aim);
    $('#aimBtn').setAttribute('aria-pressed', String(G.aim));
    $('#aimBtn').textContent = G.aim ? 'CANCEL' : 'AIM';
    $('#mapHint').textContent = G.aim ? 'Click the board to shoot. Esc cancels.' : 'Click a board to watch from it. The green ring is you.';
    Map7.render(); renderGun();
  }
  function switchTo(b) {
    if (phase() !== 'night' || G.end) return;
    const sw = G.st.switching;
    if ((b === myCam() && !sw) || (sw && sw.to === b)) return;
    if (lockedSet().has(b)) { sysLog(`G${b}'s camera is locked${b === hostId() ? ' (host)' : ''}`); return; }
    Net.send({ type: 'switch', board: b });
  }
  function shoot(b) {
    if (phase() !== 'night' || G.end) return;
    if (!gunNow().ready) { sysLog('the gun is not loaded yet'); return; }
    Net.send({ type: 'shoot', board: b });
    setAim(false);
  }
  function begin(level) {
    Snd.init();
    if (G.conn !== 'up' || G.starting) return;
    G.level = clamp(level || G.level, 1, maxLevel());
    G.starting = true; G.msg = '';
    if (!Net.send({ type: 'start', level: G.level })) G.starting = false;
    renderAll();
  }

  function bind() {
    $('#beginBtn').addEventListener('click', () => begin(G.level));
    $('#againBtn').addEventListener('click', () => begin(G.level));
    $('#nextBtn').addEventListener('click', () => begin(G.level + 1));
    $('#lvMinus').addEventListener('click', () => { G.level = clamp(G.level - 1, 1, maxLevel()); renderAll(); });
    $('#lvPlus').addEventListener('click', () => { G.level = clamp(G.level + 1, 1, maxLevel()); renderAll(); });
    $('#lvOut').addEventListener('change', (ev) => { G.level = clamp(parseInt(ev.target.value, 10) || 1, 1, maxLevel()); ev.target.value = String(G.level); renderAll(); });
    $('#lvOut').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); begin(G.level); } });
    $('#aimBtn').addEventListener('click', () => setAim(!G.aim));
    $('#map').addEventListener('click', (ev) => {
      const n = ev.target.closest('.node'); if (!n) return;
      const b = +n.dataset.board;
      if (G.aim || ev.shiftKey) shoot(b); else switchTo(b);
    });
    $('#map').addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const n = ev.target.closest('.node'); if (!n) return;
      ev.preventDefault();
      const b = +n.dataset.board;
      if (G.aim) shoot(b); else switchTo(b);
    });
    $('#muteBtn').addEventListener('click', () => {
      Snd.init();
      Snd.setMuted(!Snd.muted);
      const b = $('#muteBtn');
      b.textContent = Snd.muted ? 'SOUND OFF' : 'SOUND ON';
      b.setAttribute('aria-pressed', String(Snd.muted));
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.body.dataset.screen !== 'night') {
        if (ev.key === 'Enter' && document.body.dataset.screen === 'title' && document.activeElement === document.body) begin(G.level);
        return;
      }
      const m = /^(?:Digit|Numpad)([1-7])$/.exec(ev.code || '') || (/^[1-7]$/.test(ev.key) ? [0, ev.key] : null);
      if (m) {
        ev.preventDefault();
        const b = +m[1];
        if (ev.shiftKey || G.aim) shoot(b); else switchTo(b);
      } else if (ev.key === 'f' || ev.key === 'F') setAim(!G.aim);
      else if (ev.key === 'Escape') setAim(false);
      else if (MOCK && Net.mock && (ev.key === 'x' || ev.key === 'X')) Net.mock.devReveal();
      else if (MOCK && Net.mock && (ev.key === 'e' || ev.key === 'E')) Net.mock.devEnd();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Snd.ctx && Snd.ctx.state === 'suspended') Snd.ctx.resume(); });
  }

  function paintGrain() {
    try {
      const n = makeNoise(180, 180, 1);
      document.querySelector('.grain').style.backgroundImage = `url(${n.toDataURL()})`;
    } catch (e) { /* ignore */ }
  }

  /* ---------------- dev mock server (?mock=1) ----------------
     Mirrors server/solo.js rules with a scripted ghost. Not the product ghost. */
  function createMock(emit) {
    const send = (m) => setTimeout(() => emit(JSON.parse(JSON.stringify(m))), 0);
    const boards = Array.from({ length: N }, (_, i) => ({ id: i + 1, name: 'G' + (i + 1), color: FALLBACK_COLORS[i + 1] }));
    const R = { tokenMs: 400, minSpell: 20, silenceMs: 10000, switchMs: 1500, rechargeMs: 60000, rebootMs: 66000, waitMs: 1000 };
    const FILL = ['wake', 'bind', 'hush', 'veil', 'mend', 'hollow', 'under', 'cold', 'seal', 'ember', 'hide', 'thread', 'knot', 'still', 'deep', 'near'];
    const rnd = (n) => Math.floor(Math.random() * n);
    // funnel levels, ported from server/funnel.js: every open-jump set on a route to the host,
    // no G2<->G3 back-and-forth, and no seat that wins by camping; easy -> hard
    const HOST = 1, LOCKED = DEFAULT_LOCKED, SEATS = [2, 3, 4, 5], FAR = [6, 7];
    const EDGES = [6, 7, 4, 5, 2, 3].flatMap((a) => SEES[a].map((b) => [a, b]));
    function routesOf(open) {
      const adj = {}, out = [];
      for (const [a, b] of open) (adj[a] = adj[a] || []).push(b);
      const walk = (p) => {
        const c = p[p.length - 1];
        if (c === HOST) { out.push([...p]); return; }
        for (const n of adj[c] || []) if (!p.includes(n)) { p.push(n); walk(p); p.pop(); }
      };
      for (const st of FAR) walk([st]);
      return out;
    }
    function campOutcome(w, r) {
      for (let k = 0; k < r.length; k++) {
        const b = r[k];
        if (seesOf(w).includes(b)) return 'win';
        if (b === w && k > 0) return 'caught';
        if (b === HOST) return 'lost';
      }
      return 'lost';
    }
    const LEVELS = (() => {
      const out = [];
      for (let m = 1; m < 1 << EDGES.length; m++) {
        const open = EDGES.filter((_, i) => m & (1 << i));
        if (open.some(([a, b]) => a === 2 && b === 3) && open.some(([a, b]) => a === 3 && b === 2)) continue;
        const routes = routesOf(open);
        if (!routes.length) continue;
        const used = new Set(routes.flatMap((r) => r.slice(1).map((b, i) => r[i] + '>' + b)));
        if (open.some(([a, b]) => !used.has(a + '>' + b))) continue;
        if (SEATS.some((w) => routes.every((r) => campOutcome(w, r) === 'win'))) continue;
        out.push({ mask: m, open, routes });
      }
      out.sort((a, b) => a.routes.length - b.routes.length || a.open.length - b.open.length || a.mask - b.mask);
      return out;
    })();
    const MAXL = LEVELS.length;
    G.maxLevel = MAXL;
    const legalNext = (history, routes) => [...new Set(routes.filter((r) => history.every((b, i) => r[i] === b) && r.length > history.length).map((r) => r[history.length]))];
    let W = null, timer = null, lastKey = '';

    function green() { return W.switching || W.dark.has(W.cam) ? null : W.cam; }
    function playerSees() { return W.switching || W.dark.has(W.cam) ? [] : seesOf(W.cam); }
    function gunCharge(now) { return W.gunAt === null ? 1 : Math.min(1, (now - W.gunAt) / R.rechargeMs); }
    function state(now) {
      return {
        type: 'state', phase: W.phase, now, level: W.level, maxLevel: MAXL, host: HOST, locked: LOCKED, openJumps: W.lv.open, routes: W.lv.routes.length, cam: W.cam,
        switching: W.switching ? { ...W.switching } : null,
        sees: playerSees(), dark: [...W.dark.keys()],
        gun: { charge: gunCharge(now), ready: gunCharge(now) >= 1 },
        rules: { switchMs: R.switchMs, minSpell: R.minSpell },
      };
    }
    function pushState(now, force) {
      const s = state(now);
      const key = JSON.stringify({ ...s, now: 0, gun: { ...s.gun, charge: Math.round(s.gun.charge * 50) } });
      if (force || key !== lastKey) { lastKey = key; send(s); }
    }
    function ev(kind, text, board) { send({ type: 'event', kind, text, ...(board ? { board } : {}) }); }
    function end(result, now) {
      W.phase = result;
      if (W.spell.length) W.spells.push({ board: W.ghost, text: W.spell.join(' ') });
      send({ type: 'end', result, path: W.path, spells: W.spells, seconds: Math.round((now - W.startedAt) / 1000) });
      pushState(now, true);
      clearInterval(timer); timer = null;
    }
    // scripted ghost: follows tonight's open jumps down to the host, pounces when a legal next board is green
    function plan(now) {
      const nexts = legalNext(W.history, W.lv.routes).filter((b) => !W.dark.has(b));
      const n = W.spell.length;
      const g = green();
      if (n >= R.minSpell && nexts.length && (nexts.includes(g) || n >= W.jumpAt)) {
        W.queue.push('JUMP', 'G' + (nexts.includes(g) ? g : nexts[rnd(nexts.length)])); return;
      }
      if (Math.random() < 0.02) { W.silentUntil = now + 10500; return; }   // sometimes it stalls and gets dragged back
      const k = 3 + rnd(5);
      for (let i = 0; i < k; i++) {
        const r = Math.random();
        W.queue.push(r < 0.18 ? 'WAIT' : r < 0.27 ? 'G' + (1 + rnd(N)) : FILL[rnd(FILL.length)]);
      }
    }
    function word(w, now) {
      const m = /^G([1-7])$/.exec(w);
      W.spell.push(w);
      W.lastWordAt = now; W.nextAt = now + R.tokenMs;
      send({ type: 'tick', at: now });
      if (playerSees().includes(W.ghost)) send({ type: 'flicker', board: W.ghost, color: m ? FALLBACK_COLORS[+m[1]] : '#e8f0ff', level: m ? 1 : 0.6, at: now });
      const n = W.spell.length;
      if (m && n >= 2 && W.spell[n - 2] === 'JUMP') tryJump(+m[1], now);
    }
    function tryJump(t, now) {
      if (W.spell.length < R.minSpell || !legalNext(W.history, W.lv.routes).includes(t) || W.dark.has(t)) return;
      W.spells.push({ board: W.ghost, text: W.spell.join(' ') });
      W.spell = []; W.queue = []; W.jumpAt = R.minSpell + rnd(16);
      const caught = t === green();
      W.ghost = t; W.path.push(t);
      if (caught) return end('caught', now);
      if (t === HOST) return end('lost', now);
      W.history.push(t);
      ev('moved', 'Something moved.');
    }
    function dragBack(now) {
      W.lastWordAt = now; W.spell = []; W.queue = [];
      if (W.history.length > 1) { W.history.pop(); W.ghost = W.history[W.history.length - 1]; W.path.push(W.ghost); }
      ev('drag', 'Silence. Something was dragged back.');
    }
    function step() {
      const now = Date.now();
      if (!W || W.phase !== 'night') return;
      for (const [b, at] of W.dark) if (now >= at) { W.dark.delete(b); ev('boot', `G${b} is back up.`); }
      if (W.switching && now >= W.switching.at) { W.cam = W.switching.to; W.switching = null; }
      if (now >= W.silentUntil) {
        if (!W.queue.length) plan(now);
        if (W.queue.length && now >= W.nextAt) {
          const w = W.queue.shift();
          if (w === 'WAIT') W.nextAt = now + R.waitMs; else word(w, now);
        }
      }
      if (W.phase === 'night' && now - W.lastWordAt >= R.silenceMs) dragBack(now);
      if (W.phase === 'night' && now - W.startedAt > 15 * 60 * 1000) return end('dawn', now);
      if (W.phase === 'night') pushState(now);
    }
    return {
      hello() { send({ type: 'hello', boards, maxGames: 1 }); },
      receive(m) {
        const now = Date.now();
        if (m.type === 'start') {
          const level = clamp(+m.level || 1, 1, MAXL);
          const lv = LEVELS[level - 1];
          const ghost = lv.routes[rnd(lv.routes.length)][0];
          const ok = (w) => SEATS.includes(w) && w !== ghost;
          const hidden = SEATS.filter((w) => ok(w) && !seesOf(w).includes(ghost) && !seesOf(ghost).includes(w));
          const pool = hidden.length ? hidden : SEATS.filter(ok);
          const cam = pool[rnd(pool.length)];
          W = { phase: 'night', level, lv, cam, switching: null, dark: new Map(), gunAt: null, ghost, history: [ghost], path: [ghost],
            spell: [], spells: [], queue: [], lastWordAt: now, nextAt: now + 1200, startedAt: now, silentUntil: 0, jumpAt: R.minSpell + rnd(16) };
          lastKey = '';
          pushState(now, true);
          if (timer) clearInterval(timer);
          timer = setInterval(step, 50);
        } else if (!W || W.phase !== 'night') {
          /* ignore */
        } else if (m.type === 'switch') {
          const b = +m.board;
          if (b < 1 || b > N || LOCKED.includes(b) || (b === W.cam && !W.switching)) return;
          W.switching = { to: b, at: now + R.switchMs };
          pushState(now);
        } else if (m.type === 'shoot') {
          const b = +m.board;
          if (gunCharge(now) < 1 || b < 1 || b > N) return;
          W.gunAt = now;
          ev('shot', `You fire. G${b} goes down.`, b);
          if (b === W.ghost) return end('won', now);
          W.dark.set(b, now + R.rebootMs);
          ev('miss', `Nothing on G${b}. It is dark for a minute. Your gun is empty.`, b);
          pushState(now);
        }
      },
      devReveal() { if (W) ev('sys', `[mock] ghost on G${W.ghost}, ${W.spell.length} words, next ${legalNext(W.history, W.lv.routes).map((b) => 'G' + b).join('/')}`); },
      devEnd() { if (W && W.phase === 'night') end('dawn', Date.now()); },
    };
  }

  /* ---------------- boot ---------------- */
  function boot() {
    buildBars();
    Map7.init();
    bind();
    paintGrain();
    Cam.init();
    if (MOCK) { $('#mockBadge').hidden = false; window.__daemon = { inject: onMessage, G }; }
    renderAll();
    Net.connect();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
