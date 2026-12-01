/* DAEMON browser client. Plain JS, no build. Wire protocol: ../PROTOCOL.md
   ?mock=1 runs a fake in-browser server (&seat=N picks your camera, e.g. seat=6 sees the host G1). */
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const MOCK = params.get('mock') === '1';
  const N = 7, LEDS = 21;
  const FALLBACK_COLORS = { 1: '#ff3b3b', 2: '#ff9f1c', 3: '#ffe14d', 4: '#3dff8a', 5: '#2ec4ff', 6: '#8b5cff', 7: '#ff4fd8' };
  const BOARD_RE = /\b(G[1-7])\b/;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wrap = (i) => ((i - 1 + N * 10) % N) + 1;
  const seesOf = (seat) => [wrap(seat + 1), wrap(seat + 2)];
  function hexRgb(hex) {
    const h = String(hex || '#ffffff').replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, 'f');
    return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
  }
  const rgba = (hex, a) => { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; };

  /* ---------------- client state ---------------- */
  const G = {
    me: null,          // hello
    st: null,          // last state
    end: null,         // end message
    showEnd: false,
    offset: 0,         // server clock - local clock
    name: '',
    joined: false,
    myVote: 0,
    level: 1,
    nightStart: 0,     // server ms
    myNotes: [],
    log: [],
    conn: 'down',
  };
  const serverNow = () => Date.now() + G.offset;
  const boardColor = (id) => {
    const b = G.me && G.me.boards && G.me.boards.find((x) => x.id === id);
    return (b && b.color) || FALLBACK_COLORS[id] || '#ffffff';
  };
  const hostId = () => (G.st && G.st.host) || (G.me && G.me.host) || 1;
  const mySees = () => (G.me && G.me.sees) || [];
  const darkSet = () => new Set((G.st && G.st.dark) || []);
  const phase = () => (G.st ? G.st.phase : 'lobby');
  function clockStr(ms) { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
  function nightClock() {
    if (!G.nightStart) return '00:00';
    const s = Math.max(0, Math.floor((serverNow() - G.nightStart) / 1000));
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }

  /* ---------------- audio ---------------- */
  const Snd = {
    ctx: null, master: null, drone: null, noiseBuf: null, muted: false, droneLevel: 0,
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
      this.buildDrone();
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
      // room air / fan hiss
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
    tick() {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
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
      if (!this.ctx || this.muted) return;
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
    tone(freqs, dur = 0.35, vol = 0.12) {
      if (!this.ctx || this.muted) return;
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
    setMuted(m) {
      this.muted = m;
      if (this.ctx) this.setDrone(this.droneLevel);
    },
  };

  /* ---------------- camera renderer ---------------- */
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
      if (!mySees().includes(id)) return;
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
      return L.level * Math.exp(-a / 85);   // ~250 ms to near-dark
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
    buildBase(sees, host) {
      const W = this.W, H = this.H;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      // wall to floor
      let g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#060807'); g.addColorStop(0.62, '#0c0f0d'); g.addColorStop(0.68, '#0a0c0b'); g.addColorStop(1, '#040504');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // aisle depth: darker hole toward vanishing point
      const vx = W * 0.56, vy = H * 0.34;
      g = x.createRadialGradient(vx, vy, 0, vx, vy, W * 0.35);
      g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // floor perspective lines
      x.strokeStyle = 'rgba(150,170,155,0.035)'; x.lineWidth = Math.max(1, W / 900);
      for (let i = -6; i <= 6; i++) { x.beginPath(); x.moveTo(vx + i * W * 0.22, H); x.lineTo(vx, vy); x.stroke(); }
      // far exit sign
      g = x.createRadialGradient(vx - W * 0.02, vy - H * 0.06, 0, vx - W * 0.02, vy - H * 0.06, W * 0.05);
      g.addColorStop(0, 'rgba(70,160,110,0.10)'); g.addColorStop(1, 'rgba(70,160,110,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.fillStyle = 'rgba(120,200,150,0.18)'; x.fillRect(vx - W * 0.032, vy - H * 0.072, W * 0.024, H * 0.016);
      // shelving uprights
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
        // shelf beam
        const by = cy + len * 0.36;
        x.fillStyle = '#0f1311'; x.fillRect(i === 0 ? W * 0.035 : W * 0.51, by, i === 0 ? W * 0.49 : W * 0.46, len * 0.05);
        x.fillStyle = 'rgba(90,105,95,0.10)'; x.fillRect(i === 0 ? W * 0.035 : W * 0.51, by, i === 0 ? W * 0.49 : W * 0.46, Math.max(1, len * 0.006));
        // PCB
        const px = cx - len * 0.36, py = cy + len * 0.055, pw = len * 0.72, ph = len * 0.305;
        x.fillStyle = '#111915'; x.fillRect(px, py, pw, ph);
        x.strokeStyle = 'rgba(130,150,138,0.18)'; x.lineWidth = Math.max(1, s * W / 1200); x.strokeRect(px, py, pw, ph);
        x.fillStyle = '#141a17';
        x.fillRect(px + pw * 0.06, py + ph * 0.1, pw * 0.5, ph * 0.06);            // header row
        x.fillRect(px + pw * 0.06, py + ph * 0.84, pw * 0.44, ph * 0.06);
        x.fillRect(px + pw * 0.62, py + ph * 0.3, pw * 0.2, pw * 0.2);              // SoC
        x.fillRect(px + pw * 0.86, py + ph * 0.22, pw * 0.14, ph * 0.3);            // ethernet
        x.fillRect(px + pw * 0.86, py + ph * 0.62, pw * 0.1, ph * 0.16);            // usb
        x.fillStyle = 'rgba(160,175,165,0.07)';
        for (let k = 0; k < 14; k++) x.fillRect(px + pw * (0.07 + k * 0.034), py + ph * 0.11, Math.max(1, pw * 0.01), ph * 0.04);
        // strip rail
        x.fillStyle = '#121513'; x.fillRect(x0 - step * 0.3, cy - step * 0.38, len + step * 0.6, step * 0.76);
        x.strokeStyle = 'rgba(120,135,125,0.08)'; x.strokeRect(x0 - step * 0.3, cy - step * 0.38, len + step * 0.6, step * 0.76);
        for (let k = 0; k < LEDS; k++) {
          const lx = x0 + step * (k + 0.5);
          x.fillStyle = '#181c1a'; x.fillRect(lx - step * 0.2, cy - step * 0.2, step * 0.4, step * 0.4);
          x.fillStyle = 'rgba(200,215,205,0.06)'; x.fillRect(lx - step * 0.2, cy - step * 0.2, step * 0.4, Math.max(1, step * 0.06));
        }
        // label tape above strip
        const fs = Math.round(len * 0.07);
        const tw = fs * 1.9, th = fs * 1.15, tx = x0, ty = cy - step * 0.6 - th - len * 0.02;
        x.fillStyle = 'rgba(170,180,172,0.34)'; x.fillRect(tx, ty, tw, th);
        x.fillStyle = 'rgba(6,8,7,0.92)'; x.font = `600 ${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
        x.textBaseline = 'middle'; x.fillText('G' + id, tx + fs * 0.25, ty + th * 0.54);
        // little colour dot on the tape: each board has a colour
        x.fillStyle = rgba(boardColor(id), 0.35); x.fillRect(tx + tw - fs * 0.38, ty + th * 0.3, fs * 0.22, th * 0.4);
        if (id === host) {
          const hs = Math.round(fs * 0.62);
          x.font = `600 ${hs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
          x.fillStyle = 'rgba(200,60,50,0.28)'; x.fillRect(tx + tw + fs * 0.3, ty + th * 0.15, hs * 3.4, th * 0.72);
          x.fillStyle = 'rgba(8,10,9,0.85)'; x.fillText('HOST', tx + tw + fs * 0.42, ty + th * 0.54);
        }
      });
      this.base = c;
      // vignette
      const v = document.createElement('canvas'); v.width = W; v.height = H;
      const vx2 = v.getContext('2d');
      g = vx2.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, W * 0.66);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.82)');
      vx2.fillStyle = g; vx2.fillRect(0, 0, W, H);
      this.vig = v;
    },
    drawStatic(now) {
      const x = this.ctx, W = this.W, H = this.H;
      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.imageSmoothingEnabled = false;
      const n = this.coarse[(Math.random() * this.coarse.length) | 0];
      x.drawImage(n, -Math.random() * 20, -Math.random() * 12, W + 40, H + 24);
      x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, 0, W, H);
      const ry = ((now / 9) % (H * 1.4)) - H * 0.2;
      const g = x.createLinearGradient(0, ry, 0, ry + H * 0.18);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, ry, W, H * 0.18);
      x.imageSmoothingEnabled = true;
      if (this.vig) x.drawImage(this.vig, 0, 0);
    },
    frame(now) {
      if (!this.W) { this.resize(); if (!this.W) return; }
      if (now - this.lastDraw < 1000 / 30) return;   // CCTV frame rate
      this.lastDraw = now;
      const x = this.ctx, W = this.W, H = this.H;
      const sees = mySees(), host = hostId(), dark = darkSet();
      const key = `${W}x${H}:${sees.join(',')}:${host}`;
      if (!this.base || this.baseKey !== key) { this.buildBase(sees, host); this.baseKey = key; }
      const ownDark = G.me && dark.has(G.me.seat);
      if (ownDark || G.conn !== 'up') { this.drawStatic(now); return; }

      x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.drawImage(this.base, 0, 0);
      const slots = this.slots();
      let total = 0;
      const gun = (G.st && G.st.gun) || { charge: 0, ready: false };
      sees.forEach((id, i) => {
        const sl = slots[i]; if (!sl) return;
        const { cx, cy, len, s } = sl;
        const step = len / LEDS, x0 = cx - len / 2;
        const isDark = dark.has(id);
        if (isDark) {
          x.globalCompositeOperation = 'source-over';
          x.fillStyle = 'rgba(0,0,0,0.72)'; x.fillRect(cx - len * 0.56, cy - len * 0.2, len * 1.12, len * 0.62);
          if (Math.floor(now / 700) % 2 === 0) {
            const fs = Math.round(len * 0.045);
            x.font = `${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
            x.fillStyle = 'rgba(210,70,60,0.55)'; x.textBaseline = 'middle';
            x.fillText(`G${id} · NO POWER`, x0, cy);
          }
          return;
        }
        const L = this.leds[id];
        const I = this.intensity(L, now);
        total += I;
        x.globalCompositeOperation = 'lighter';
        // host strip shows the gun charge as steady low light
        if (id === host && G.st) {
          const lit = Math.round(clamp(gun.charge, 0, 1) * LEDS);
          const a = gun.ready ? 0.22 + 0.12 * Math.sin(now / 380) : 0.14;
          const hs = this.sprite(boardColor(host));
          const sz = step * 2.0;
          x.globalAlpha = a;
          for (let k = 0; k < lit; k++) { const lx = x0 + step * (k + 0.5); x.drawImage(hs, lx - sz / 2, cy - sz / 2, sz, sz); }
          x.globalAlpha = 1;
          const fs = Math.max(9, Math.round(len * 0.036));
          x.globalCompositeOperation = 'source-over';
          x.font = `${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
          x.textBaseline = 'top';
          x.fillStyle = gun.ready ? 'rgba(230,90,80,0.55)' : 'rgba(170,180,172,0.38)';
          x.fillText(gun.ready ? 'GUN READY' : `GUN ${Math.round(gun.charge * 100)}%`, x0, cy + step * 0.55);
          x.globalCompositeOperation = 'lighter';
        }
        if (I > 0.004) {
          const col = L.color;
          // light spilling into the room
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
      // auto-gain: bright frames wash slightly, dark frames get noisier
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
      // tracking tear now and then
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

  /* ---------------- networking ---------------- */
  const Net = {
    ws: null, mock: null, backoff: 500, timer: null, retryAt: 0,
    connect() {
      if (MOCK) {
        if (!this.mock) this.mock = createMock(onMessage);
        setConn('up'); this.onOpen(); return;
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
    onOpen() {
      if (G.name) { this.send({ type: 'join', name: G.name, token: G.token }); }
      sysLog('link up');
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
    if (was === 'up' && s !== 'up') { sysLog('link lost, reconnecting'); }
    renderFeedOverlays();
  }

  /* ---------------- message handling ---------------- */
  function onMessage(m) {
    switch (m.type) {
      case 'hello': {
        const first = !G.me;
        G.me = m; G.joined = true;
        if (m.token) G.token = m.token;
        if (m.level) G.level = m.level;
        if (first) sysLog(`seat ${m.seat} assigned · camera sees G${(m.sees || [])[0]} and G${(m.sees || [])[1]}`);
        renderAll();
        break;
      }
      case 'state': onState(m); break;
      case 'flicker': Cam.flicker(m); break;
      case 'tick': onTick(); break;
      case 'event': onEvent(m); break;
      case 'end':
        G.end = m; G.showEnd = true;
        Snd.setDrone(0);
        if (m.result === 'lost') Snd.tone([196, 185, 174.6, 164.8], 0.5, 0.1); else Snd.tone([220, 330], 0.4, 0.1);
        renderEnd(); renderScreen();
        break;
      default: break;
    }
  }

  function onState(m) {
    const prev = G.st;
    const pph = prev ? prev.phase : null;
    if (typeof m.now === 'number') G.offset = m.now - Date.now();
    G.st = m;
    if (m.level && (m.phase === 'lobby' && pph !== 'lobby')) G.level = m.level;
    if (m.phase === 'night' && pph !== 'night' && pph !== 'meeting') {
      // a new night
      G.nightStart = m.now || serverNow();
      G.end = null; G.showEnd = false; G.myVote = 0; G.myNotes = []; Cam.reset(); ticks.length = 0;
      logLine({ kind: 'sep', text: `NIGHT · LEVEL ${m.level || G.level}` });
      renderMyNotes();
    }
    if ((m.phase === 'night' || m.phase === 'meeting') && !G.nightStart) G.nightStart = m.nightStartedAt || m.now || serverNow();
    if ((m.phase === 'won' || m.phase === 'lost') && pph !== m.phase) G.showEnd = true;
    if (m.phase === 'lobby' && pph && pph !== 'lobby') G.nightStart = 0;
    if (G.myVote && !((m.votes || {})[G.myVote] > 0)) G.myVote = 0;   // shot fired or votes cleared
    if (m.phase === 'meeting' && pph !== 'meeting') Snd.tone([392, 311], 0.28, 0.09);
    if (prev && prev.gun && m.gun && !prev.gun.ready && m.gun.ready) Snd.tone([880], 0.12, 0.05);
    renderAll();
  }

  const ticks = [];
  let lastTick = 0;
  function onTick() {
    const t = performance.now();
    ticks.push(t); lastTick = t;
    if (ticks.length > 400) ticks.splice(0, ticks.length - 400);
    Snd.tick();
  }

  function onEvent(m) {
    logLine(m);
    if (m.kind === 'shot') Snd.thump(62, 1.6, 1);
    else if (m.kind === 'hit') Snd.thump(40, 2.4, 0.8);
    else if (m.kind === 'drag') Snd.tone([140], 0.4, 0.06);
  }

  function sysLog(text) { logLine({ kind: 'sys', text }); }
  function logLine(m) {
    const at = serverNow();
    G.log.push({ kind: m.kind || 'info', text: m.text || '', at, board: m.board });
    if (G.log.length > 300) G.log.shift();
    const ol = $('#log');
    const li = document.createElement('li');
    li.className = 'k-' + (m.kind || 'info');
    li.innerHTML = m.kind === 'sep' ? `── ${esc(m.text)} ──` : `<time>${clockStr(at)}</time>${esc(m.text)}`;
    ol.insertBefore(li, ol.firstChild);
    while (ol.children.length > 300) ol.removeChild(ol.lastChild);
    $('#logCount').textContent = G.log.length ? String(G.log.length) : '';
  }

  /* ---------------- rendering ---------------- */
  function renderScreen() {
    let scr;
    const ph = phase();
    if (!G.joined) scr = 'join';
    else if (G.showEnd && (G.end || ph === 'won' || ph === 'lost')) scr = 'end';
    else if (ph === 'night' || ph === 'meeting') scr = 'night';
    else scr = 'lobby';
    const b = document.body;
    if (b.dataset.screen !== scr) {
      b.dataset.screen = scr;
      if (scr === 'night') requestAnimationFrame(() => Cam.resize());
    }
    b.dataset.phase = ph;
    $('#meeting').hidden = !(scr === 'night' && ph === 'meeting');
    Snd.setDrone(scr === 'night' ? (ph === 'meeting' ? 0.05 : 0.09) : scr === 'lobby' ? 0.025 : 0);
    // header
    const parts = [];
    if (G.me) parts.push(`SEAT ${G.me.seat}`, `CAM ${G.me.seat} → G${G.me.sees[0]} G${G.me.sees[1]}`);
    if (G.st) parts.push(`LV ${pad(G.st.level || G.level)}`, `HOST G${hostId()}`);
    if (G.name) parts.push(G.name.toUpperCase());
    $('#hdrInfo').textContent = parts.join('  ·  ');
  }

  function renderAll() {
    renderScreen();
    renderLobby();
    renderNightStatic();
    renderVotes($('#votes'));
    renderVotes($('#meetVotes'));
    renderGun();
    renderMeeting();
    renderFeedOverlays();
    if (G.showEnd) renderEnd();
  }

  function renderLobby() {
    const seats = (G.st && G.st.seats) || Array.from({ length: N }, (_, i) => ({ seat: i + 1, kind: 'empty', name: '' }));
    const ol = $('#seats');
    ol.innerHTML = seats.map((s) => {
      const me = G.me && G.me.seat === s.seat;
      const sv = seesOf(s.seat);
      const kind = s.kind === 'human' ? 'HUMAN' : s.kind === 'agent' ? 'KIRO AGENT' : 'EMPTY';
      const who = s.kind === 'empty' ? 'vacant' : (s.name || (s.kind === 'agent' ? 'kiro' : 'operator'));
      return `<li class="seat ${esc(s.kind)}${me ? ' me' : ''}">
        <span class="no">${s.seat}</span>
        <span class="who">${esc(who)}${me ? ' <span class="dim">(you)</span>' : ''}</span>
        <span class="cam">CAM ${s.seat} → G${sv[0]} G${sv[1]}</span>
        <span class="kind">${me ? 'YOU' : kind}</span></li>`;
    }).join('');
    const humans = seats.filter((s) => s.kind === 'human').length, agents = seats.filter((s) => s.kind === 'agent').length;
    $('#lobbySub').textContent = `${humans} human · ${agents} agent · ${N - humans - agents} empty`;
    $('#lvOut').textContent = pad(G.level);
    $('#lvTicks').innerHTML = Array.from({ length: 15 }, (_, i) => `<i class="${i < G.level ? 'on' : ''}"></i>`).join('');
    const ph = phase();
    const can = G.conn === 'up' && (ph === 'lobby' || ph === 'won' || ph === 'lost');
    $('#startBtn').disabled = !can;
    $('#startBtn').textContent = ph === 'night' || ph === 'meeting' ? 'NIGHT IN PROGRESS' : 'BEGIN THE NIGHT';
  }

  function renderNightStatic() {
    if (!G.me) return;
    $('#osdCam').textContent = `CAM ${G.me.seat} → G${G.me.sees[0]} G${G.me.sees[1]}`;
    const ph = phase();
    const mb = $('#meetBtn');
    mb.disabled = !(ph === 'night' && G.conn === 'up');
    mb.textContent = ph === 'meeting' ? 'MEETING IN SESSION' : 'CALL MEETING';
    $('#quorumLbl').textContent = G.st ? `QUORUM ${G.st.quorum}` : 'QUORUM -';
    $('#meetQuorum').textContent = G.st ? `${G.st.quorum} votes on one board fires the gun` : '';
  }

  function renderVotes(el) {
    const st = G.st;
    const votes = (st && st.votes) || {};
    const q = (st && st.quorum) || 3;
    const dark = darkSet(), host = hostId(), sees = mySees();
    const ph = phase();
    let html = '';
    for (let id = 1; id <= N; id++) {
      const ct = votes[id] || votes[String(id)] || 0;
      const cls = ['vbtn'];
      if (ct > 0) cls.push('hot');
      if (ct >= q) cls.push('full');
      if (G.myVote === id) cls.push('mine');
      if (dark.has(id)) cls.push('dark');
      if (id === host) cls.push('host');
      if (sees.includes(id)) cls.push('seen');
      let pips = '';
      for (let k = 0; k < q; k++) pips += `<b class="${k < ct ? 'on' : ''}"></b>`;
      const label = `Vote to fire at G${id}: ${ct} of ${q} votes${G.myVote === id ? ', your vote' : ''}${dark.has(id) ? ', rebooting' : ''}`;
      html += `<button type="button" class="${cls.join(' ')}" data-board="${id}" style="--c:${esc(boardColor(id))}" aria-label="${label}" aria-pressed="${G.myVote === id}" ${ph === 'night' || ph === 'meeting' ? '' : 'disabled'}>
        <span class="sw"></span><span class="nm">G${id}</span><span class="ct">${ct}</span><span class="pips">${pips}</span></button>`;
    }
    el.innerHTML = html;
  }

  function vote(id) {
    const ph = phase();
    if (ph !== 'night' && ph !== 'meeting') return;
    const b = G.myVote === id ? 0 : id;
    if (Net.send({ type: 'vote', board: b })) {
      G.myVote = b;
      renderVotes($('#votes')); renderVotes($('#meetVotes'));
    }
  }

  function renderGun() {
    const gun = (G.st && G.st.gun) || { charge: 0, ready: false };
    const card = document.querySelector('.card.gun');
    card.classList.toggle('ready', !!gun.ready);
    card.classList.toggle('charging', !gun.ready);
    $('#gunFill').style.width = `${Math.round(clamp(gun.charge, 0, 1) * 100)}%`;
    $('#gunState').textContent = gun.ready ? 'READY' : `CHARGING ${Math.round(clamp(gun.charge, 0, 1) * 100)}%`;
    const sees = mySees(), host = hostId();
    $('#gunSub').textContent = gun.ready
      ? `Reboots one board. Kills it only if it is mid-spell there.`
      : `Empty. ${sees.includes(host) ? `You can see it on G${host}'s strip.` : `G${host}'s strip shows the charge. So can the ghost, once it sees G${host}.`}`;
  }

  function renderMeeting() {
    const st = G.st;
    if (!st || st.phase !== 'meeting' || !st.meeting) return;
    const notes = st.meeting.notes || [];
    $('#meetNotes').innerHTML = notes.length
      ? notes.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map((n) => {
        const me = G.me && n.seat === G.me.seat;
        const sv = seesOf(n.seat);
        return `<li class="${me ? 'me' : ''}"><div class="who"><time>${n.at ? clockStr(n.at) : '--:--:--'}</time><b>SEAT ${esc(n.seat)}</b> · ${esc(n.name || '')} · CAM → G${sv[0]} G${sv[1]}${me ? ' · you' : ''}</div><div class="txt">${colorBoards(n.text)}</div></li>`;
      }).join('')
      : '<li class="empty">No notes filed yet.</li>';
  }

  function colorBoards(text) {
    return String(text || '').split(/(\bG[1-7]\b)/).map((p) => (BOARD_RE.test(p) && /^G[1-7]$/.test(p)
      ? `<span class="bn" style="--c:${esc(boardColor(+p[1]))};color:${esc(boardColor(+p[1]))}">${p}</span>`
      : esc(p))).join('');
  }

  function renderFeedOverlays() {
    const dark = darkSet();
    const ownDark = !!(G.me && dark.has(G.me.seat));
    $('#noSig').hidden = !ownDark || G.conn !== 'up';
    if (G.me) $('#noSigSub').textContent = `CAM ${G.me.seat} · G${G.me.seat} REBOOTING`;
    $('#linkLost').hidden = G.conn === 'up';
  }

  function renderMyNotes() {
    $('#myNotes').innerHTML = G.myNotes.slice().reverse().map((n) => `<li><time>${esc(n.clock)}</time>${colorBoards(n.text)}</li>`).join('');
  }

  function renderEnd() {
    const e = G.end;
    const ph = phase();
    const result = (e && e.result) || (ph === 'won' || ph === 'lost' ? ph : 'lost');
    document.body.dataset.result = result;
    const host = hostId();
    $('#endSys').textContent = `END OF TAPE · LEVEL ${pad((G.st && G.st.level) || G.level)} · ${nightClock()}`;
    $('#endTitle').textContent = result === 'won' ? 'GHOST DOWN' : 'IT GOT IN';
    $('#endSub').textContent = result === 'won'
      ? 'The shot landed mid-spell. The board went dark and took it with it.'
      : `It finished a spell next to G${host}. The host is its now.`;
    const path = (e && e.path) || [];
    $('#endPath').innerHTML = path.length
      ? path.map((b, i) => `${i ? '<span class="arrow">→</span>' : ''}<span class="node" style="--c:${esc(boardColor(+b))}">G${esc(b)}</span>`).join('')
      : '<span class="dim" style="font-family:var(--mono);font-size:12px">not revealed</span>';
    const spells = (e && e.spells) || [];
    $('#endSpells').innerHTML = spells.length
      ? spells.map((s, i) => {
        const toks = String(s.text || '').split(/\s+/).filter(Boolean).length;
        return `<div class="spell"><div class="sh"><span>SPELL ${i + 1} · ON <b>G${esc(s.board)}</b></span><span>${toks} tokens</span></div><pre>${colorBoards(s.text)}</pre></div>`;
      }).join('')
      : '<p class="dim">Nothing revealed.</p>';
  }

  /* per-frame UI: clocks, countdowns, tick meter */
  const bars = [];
  function buildBars() {
    const el = $('#tickBars');
    for (let i = 0; i < 25; i++) { const b = document.createElement('i'); el.appendChild(b); bars.push(b); }
  }
  let lastUi = 0;
  function uiFrame(now) {
    if (now - lastUi < 100) return;
    lastUi = now;
    const sn = serverNow();
    const d = new Date(sn);
    $('#osdTime').textContent = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clockStr(sn)}`;
    $('#osdNight').textContent = `LV${pad((G.st && G.st.level) || G.level)} · ${nightClock()}`;
    // tick rate over last 5 s, 25 bins of 200 ms
    while (ticks.length && now - ticks[0] > 5000) ticks.shift();
    const rate = ticks.length / 5;
    const bins = new Array(25).fill(0);
    for (const t of ticks) { const k = Math.min(24, Math.floor((now - t) / 200)); bins[24 - k]++; }
    for (let i = 0; i < 25; i++) bars[i].style.height = `${Math.min(100, bins[i] * 45)}%`;
    $('#tickRate').textContent = `${rate.toFixed(1)} tok/s`;
    document.querySelector('.card.rate').classList.toggle('hot', rate >= 2);
    const since = lastTick ? (now - lastTick) / 1000 : Infinity;
    $('#tickSince').textContent = !isFinite(since) ? 'no writing heard yet'
      : since < 0.6 ? 'writing now'
        : `silent ${since.toFixed(1)} s${since > 7 && phase() === 'night' ? ' · it is dragged back at 10 s' : ''}`;
    // meeting countdown
    if (G.st && G.st.phase === 'meeting' && G.st.meeting) {
      const left = Math.max(0, Math.ceil((G.st.meeting.endsAt - sn) / 1000));
      const c = $('#meetCount');
      c.textContent = `${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
      c.classList.toggle('low', left <= 10);
    }
    if (G.conn !== 'up' && Net.retryAt) {
      const s = Math.max(0, Math.ceil((Net.retryAt - Date.now()) / 1000));
      $('#linkSub').textContent = s ? `retry in ${s} s` : 'reconnecting';
    }
  }

  function loop(now) {
    if (document.body.dataset.screen === 'night') Cam.frame(now);
    uiFrame(now);
    requestAnimationFrame(loop);
  }

  /* ---------------- input ---------------- */
  function bind() {
    try { $('#nameIn').value = localStorage.getItem('daemon.name') || ''; } catch (e) { /* ignore */ }
    $('#joinForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = $('#nameIn').value.trim().slice(0, 24);
      if (!name) return;
      G.name = name;
      try { localStorage.setItem('daemon.name', name); } catch (e) { /* ignore */ }
      Snd.init();
      if (!Net.send({ type: 'join', name })) sysLog('not linked yet; will join when the link comes up');
      $('#joinForm button').textContent = 'CLOCKING IN';
    });
    $('#lvMinus').addEventListener('click', () => { G.level = clamp(G.level - 1, 1, 15); renderLobby(); });
    $('#lvPlus').addEventListener('click', () => { G.level = clamp(G.level + 1, 1, 15); renderLobby(); });
    $('#startBtn').addEventListener('click', () => { Snd.init(); Net.send({ type: 'start', level: G.level }); });
    const onVoteClick = (ev) => { const b = ev.target.closest('.vbtn'); if (b && !b.disabled) vote(+b.dataset.board); };
    $('#votes').addEventListener('click', onVoteClick);
    $('#meetVotes').addEventListener('click', onVoteClick);
    $('#meetBtn').addEventListener('click', () => { Net.send({ type: 'meeting' }); });
    const sendNote = () => {
      const ta = $('#noteIn');
      const text = ta.value.trim().slice(0, 280);
      if (!text) return;
      if (Net.send({ type: 'note', text })) {
        G.myNotes.push({ text, clock: nightClock() });
        ta.value = '';
        renderMyNotes();
      }
    };
    $('#noteBtn').addEventListener('click', sendNote);
    $('#noteIn').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); sendNote(); } });
    $('#stampBtn').addEventListener('click', () => {
      const ta = $('#noteIn');
      const st = `[${nightClock()}] `;
      const p = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
      ta.value = ta.value.slice(0, p) + st + ta.value.slice(p);
      ta.focus(); ta.selectionStart = ta.selectionEnd = p + st.length;
    });
    $('#againBtn').addEventListener('click', () => { G.showEnd = false; renderAll(); });
    $('#muteBtn').addEventListener('click', () => {
      Snd.init();
      Snd.setMuted(!Snd.muted);
      const b = $('#muteBtn');
      b.textContent = Snd.muted ? 'SOUND OFF' : 'SOUND ON';
      b.setAttribute('aria-pressed', String(Snd.muted));
    });
    // keys: 1-7 vote, M meeting (not while typing)
    document.addEventListener('keydown', (ev) => {
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.body.dataset.screen !== 'night') return;
      if (/^[1-7]$/.test(ev.key)) vote(+ev.key);
      else if (ev.key === 'm' || ev.key === 'M') { if (phase() === 'night') Net.send({ type: 'meeting' }); }
      else if (MOCK && Net.mock && (ev.key === 'k' || ev.key === 'K')) Net.mock.devKillOwn();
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

  /* ---------------- dev mock server (?mock=1) ---------------- */
  function createMock(emit) {
    const COLORS = FALLBACK_COLORS;
    const boards = Array.from({ length: N }, (_, i) => ({ id: i + 1, name: 'G' + (i + 1), color: COLORS[i + 1] }));
    const seat = clamp(parseInt(params.get('seat'), 10) || 3, 1, N);
    const R = { tokenMs: 400, minSpell: 20, rechargeMs: 20000, rebootMs: 14000, meetingMs: 25000, quorum: 3 };
    const WORDS = ['let', 'x', '=', 'read', 'cam', '(', ')', 'loop', '{', '}', 'if', 'not', 'seen', 'then', 'wait', 'mark', 'jump', 'to', 'light', 'off', 'hold', 'open', 'door', 'quiet', 'count', '+', '1', 'echo', 'me', 'host', 'near', 'far', 'again', 'still', 'here'];
    const AGENT_NAMES = ['kiro-ash', 'kiro-vale', 'kiro-moth', 'kiro-wren', 'kiro-lux', 'kiro-pell', 'kiro-sable'];
    const W = {
      phase: 'lobby', level: 1, host: 1, gun: { charge: 1, ready: true }, dark: {}, quorum: R.quorum,
      seats: Array.from({ length: N }, (_, i) => ({ seat: i + 1, kind: 'empty', name: '' })),
      seatVotes: {}, notes: [], meeting: null, ghost: null, tokenTimer: null, meetTimer: null,
    };
    W.seats[0] = { seat: 1, kind: 'agent', name: AGENT_NAMES[0] };
    W.seats[4] = { seat: 5, kind: 'human', name: 'mara' };
    W.seats[5] = { seat: 6, kind: 'agent', name: AGENT_NAMES[5] };
    const out = (m) => setTimeout(() => emit(JSON.parse(JSON.stringify(m))), 4 + Math.random() * 20);
    const event = (kind, board, text) => out({ type: 'event', kind, board: board || null, text });
    function stateMsg() {
      const votes = {};
      Object.values(W.seatVotes).forEach((b) => { if (b) votes[b] = (votes[b] || 0) + 1; });
      return {
        type: 'state', phase: W.phase, now: Date.now(), level: W.level, host: W.host,
        gun: { charge: +W.gun.charge.toFixed(3), ready: W.gun.ready },
        dark: Object.keys(W.dark).map(Number), seats: W.seats, votes, quorum: W.quorum,
        meeting: W.meeting ? { endsAt: W.meeting.endsAt, notes: W.meeting.notes } : null,
      };
    }
    const push = () => out(stateMsg());
    const visibleTo = (b) => seesOf(seat).includes(b) && !W.dark[seat] && !W.dark[b];

    setInterval(() => {
      const now = Date.now();
      let changed = false;
      if (W.phase === 'night' && !W.gun.ready) {
        W.gun.charge = Math.min(1, W.gun.charge + 1000 / R.rechargeMs);
        if (W.gun.charge >= 1) { W.gun.ready = true; event('recharged', W.host, `The gun is charged. G${W.host} glows full.`); }
        changed = true;
      }
      for (const [b, until] of Object.entries(W.dark)) {
        if (now >= until) { delete W.dark[b]; event('boot', +b, `G${b} is back up. Its camera sees again.`); changed = true; }
      }
      if (W.phase === 'meeting' && W.meeting && now >= W.meeting.endsAt) {
        W.phase = 'night'; W.meeting = null; W.notes = [];
        event('meeting', null, 'Meeting over. The ghost moves again.'); changed = true;
        scheduleToken(600);
      }
      if (W.phase === 'night' && Math.random() < 0.18) agentsVote();
      if (changed || W.phase !== 'lobby') push();
    }, 1000);

    function agentsVote() {
      const g = W.ghost; if (!g) return;
      W.seats.filter((s) => s.kind === 'agent').forEach((s) => {
        if (Math.random() < 0.35) W.seatVotes[s.seat] = Math.random() < 0.45 ? g.at : 1 + ((Math.random() * N) | 0);
      });
      checkFire();
    }
    function checkFire() {
      if (!W.gun.ready || W.phase === 'lobby') return;
      const votes = {};
      Object.values(W.seatVotes).forEach((b) => { if (b) votes[b] = (votes[b] || 0) + 1; });
      const target = Object.keys(votes).map(Number).find((b) => votes[b] >= W.quorum);
      if (target) fire(target);
    }
    function fire(b) {
      W.gun.ready = false; W.gun.charge = 0; W.seatVotes = {};
      event('shot', b, `The gun fires. G${b} goes down for a reboot.`);
      if (W.ghost && W.ghost.at === b && W.ghost.spell.length > 0) {
        event('hit', b, `Hit. Something screamed in G${b}'s fans.`);
        W.dark[b] = Date.now() + R.rebootMs;
        setTimeout(() => endNight('won'), 1400);
      } else {
        W.dark[b] = Date.now() + R.rebootMs;
        event('miss', b, `Miss. G${b} and its camera are dark until it boots.`);
      }
      push();
    }
    function startNight(level) {
      clearTimeout(W.tokenTimer);
      W.phase = 'night'; W.level = level; W.host = 1;
      W.gun = { charge: 1, ready: true }; W.dark = {}; W.seatVotes = {}; W.notes = []; W.meeting = null;
      W.seats = W.seats.map((s, i) => (s.kind === 'empty' ? { seat: s.seat, kind: 'agent', name: AGENT_NAMES[i] } : s));
      const plan = Math.random() < 0.5 ? [6, 4, 2, 1] : [7, 5, 2, 1];
      W.ghost = { plan, idx: 0, at: plan[0], spell: [], spells: [], path: [plan[0]], target: R.minSpell + ((Math.random() * 12) | 0) };
      event('info', null, `Lights out. Something boots on a far board.`);
      push();
      scheduleToken(1500);
    }
    function scheduleToken(d) {
      clearTimeout(W.tokenTimer);
      W.tokenTimer = setTimeout(token, d);
    }
    function token() {
      if (W.phase !== 'night') return;
      const g = W.ghost;
      const next = g.plan[g.idx + 1];
      const r = Math.random();
      const tok = next && r < 0.13 ? 'G' + next : r < 0.22 ? 'G' + (1 + ((Math.random() * N) | 0)) : WORDS[(Math.random() * WORDS.length) | 0];
      g.spell.push(tok);
      out({ type: 'tick', at: Date.now() });
      if (visibleTo(g.at)) {
        const m = /^G([1-7])$/.exec(tok);
        out({ type: 'flicker', board: g.at, color: m ? COLORS[+m[1]] : '#e6ecff', level: 0.55 + Math.random() * 0.45, at: Date.now() });
      }
      if (g.spell.length >= g.target) {
        g.spells.push({ board: g.at, text: g.spell.join(' ') });
        g.spell = [];
        g.target = R.minSpell + ((Math.random() * 12) | 0);
        if (g.at === W.host || !next) { event('info', W.host, `G${W.host} accepted a spell it should not have.`); setTimeout(() => endNight('lost'), 800); return; }
        g.idx++; g.at = next; g.path.push(next);
      }
      const pause = Math.random() < 0.05 ? 1500 + Math.random() * 3500 : 0;
      scheduleToken(R.tokenMs + Math.random() * 350 + pause);
    }
    function endNight(result) {
      if (W.phase === 'won' || W.phase === 'lost') return;
      clearTimeout(W.tokenTimer);
      W.phase = result; W.meeting = null;
      const g = W.ghost;
      const spells = g.spells.slice();
      if (g.spell.length) spells.push({ board: g.at, text: g.spell.join(' ') + ' …' });
      out({ type: 'end', result, path: g.path, spells });
      push();
    }
    function startMeeting(by) {
      W.phase = 'meeting';
      const g = W.ghost;
      const agentNotes = W.seats.filter((s) => s.kind !== 'empty' && s.seat !== seat).slice(0, 4).map((s) => {
        const sv = seesOf(s.seat);
        const saw = g && sv.includes(g.at) && !W.dark[s.seat];
        const lie = s.seat === 6 && Math.random() < 0.6;
        const b = lie ? sv[1] : sv[0];
        const text = saw && !lie
          ? `G${g.at} flickering steady, ${g.plan[g.idx + 1] ? `saw ${g.plan[g.idx + 1] === 1 ? 'red' : 'a colour'} flash a few times` : 'fast'}`
          : lie ? `pretty sure G${b} lit up white twice` : `nothing on G${sv[0]} or G${sv[1]}`;
        return { seat: s.seat, name: s.name, text, at: Date.now() - ((Math.random() * 30000) | 0) };
      });
      W.meeting = { endsAt: Date.now() + R.meetingMs, notes: W.notes.concat(agentNotes) };
      event('meeting', null, `Seat ${by} called a meeting.`);
      push();
    }

    return {
      receive(m) {
        switch (m.type) {
          case 'join':
            W.seats[seat - 1] = { seat, kind: 'human', name: String(m.name || 'you').slice(0, 24) };
            out({ type: 'hello', seat, sees: seesOf(seat), host: W.host, level: W.level, minSpell: R.minSpell, boards });
            push();
            break;
          case 'start':
            if (['lobby', 'won', 'lost'].includes(W.phase)) startNight(clamp(+m.level || 1, 1, 15));
            break;
          case 'note':
            if (W.phase === 'night' || W.phase === 'meeting') W.notes.push({ seat, name: W.seats[seat - 1].name, text: String(m.text || '').slice(0, 280), at: Date.now() });
            break;
          case 'meeting':
            if (W.phase === 'night') startMeeting(seat);
            break;
          case 'vote':
            if (W.phase === 'night' || W.phase === 'meeting') { W.seatVotes[seat] = +m.board || 0; checkFire(); push(); }
            break;
          default: break;
        }
      },
      devKillOwn() {
        if (W.dark[seat]) delete W.dark[seat]; else W.dark[seat] = Date.now() + R.rebootMs;
        event('info', seat, W.dark[seat] ? `(dev) G${seat} forced dark` : `(dev) G${seat} restored`);
        push();
      },
      devEnd() { if (W.phase === 'night' || W.phase === 'meeting') endNight(Math.random() < 0.5 ? 'won' : 'lost'); },
    };
  }

  /* ---------------- boot ---------------- */
  function boot() {
    buildBars();
    bind();
    paintGrain();
    Cam.init();
    if (MOCK) { $('#mockBadge').hidden = false; window.__daemon = { inject: onMessage }; }
    renderAll();
    Net.connect();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
