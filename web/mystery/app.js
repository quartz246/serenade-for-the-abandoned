// DAEMON — The Listening Station. Client for server/mystery-server.js.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const POS = { 1: [80, 430], 3: [80, 300], 5: [80, 170], 2: [280, 430], 4: [280, 300], 6: [280, 170], 7: [180, 58] };
  const S = {
    minds: {}, sees: {}, hours: [1, 2, 3, 4, 5, 6], personas: {}, rules: {},
    alive: [1, 2, 3, 4, 5, 6, 7], night: 0, notes: [], deaths: [], questionsLeft: 0, phase: 'title',
    sel: null, selHour: null, selNight: null, marks: {}, erased: [], pending: false, ws: null,
  };
  const name = (m) => S.minds[m]?.name || 'G' + m;
  const color = (m) => S.minds[m]?.color || '#888';
  const show = (id) => { document.querySelectorAll('.screen').forEach((e) => e.classList.remove('on')); $(id).classList.add('on'); };
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };

  // ---------------- audio: a room, a choir that is not quite a choir, things in the walls ----------------
  const A = { ctx: null, master: null, verb: null, muted: false };
  function audioInit() {
    if (A.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    A.ctx = new C(); A.master = A.ctx.createGain(); A.master.gain.value = 0.8; A.master.connect(A.ctx.destination);
    // a long dark room: synthetic impulse response (4.5 s, darkened)
    A.verb = A.ctx.createConvolver(); const len = A.ctx.sampleRate * 4.5; const ir = A.ctx.createBuffer(2, len, A.ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    A.verb.buffer = ir; const vlp = A.ctx.createBiquadFilter(); vlp.type = 'lowpass'; vlp.frequency.value = 2200; const vg = A.ctx.createGain(); vg.gain.value = 0.55;
    A.verb.connect(vlp).connect(vg).connect(A.master);
    // the choir: a minor-second cluster of slowly detuning voices through a vowel filter
    const pad = A.ctx.createGain(); pad.gain.value = 0; const vowel = A.ctx.createBiquadFilter(); vowel.type = 'bandpass'; vowel.frequency.value = 700; vowel.Q.value = 1.4;
    pad.connect(vowel); vowel.connect(A.master); vowel.connect(A.verb);
    for (const f of [73.4, 77.8, 110, 116.5, 146.8]) {
      const o = A.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const lfo = A.ctx.createOscillator(); lfo.frequency.value = 0.03 + Math.random() * 0.05; const lg = A.ctx.createGain(); lg.gain.value = f * 0.004; lfo.connect(lg).connect(o.frequency); lfo.start();
      const g = A.ctx.createGain(); g.gain.value = 0.018; o.connect(g).connect(pad); o.start();
    }
    const vl = A.ctx.createOscillator(); vl.frequency.value = 0.045; const vlg = A.ctx.createGain(); vlg.gain.value = 260; vl.connect(vlg).connect(vowel.frequency); vl.start();
    // sub rumble
    const sub = A.ctx.createOscillator(); sub.frequency.value = 36.7; const sg = A.ctx.createGain(); sg.gain.value = 0.16; sub.connect(sg).connect(A.master); sub.start();
    pad.gain.linearRampToValueAtTime(1, A.ctx.currentTime + 6);
    // things in the walls: random distant creaks and drips
    setInterval(() => { if (!A.muted && Math.random() < 0.55) (Math.random() < 0.5 ? creak : drip)(); }, 5200);
  }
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
  // a voice from the static: reversed, formant-filtered breath
  function whisper(dur = 1.8) {
    if (!A.ctx) return; const t = A.ctx.currentTime; const n = A.ctx.createBufferSource(); n.buffer = noiseBuf(dur + 0.2);
    const f1 = A.ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 8; const f2 = A.ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 10;
    const vowels = [[700, 1200], [400, 2000], [300, 900], [600, 1700]];
    let k = 0; for (let x = 0; x < dur; x += 0.22) { const [a, b] = vowels[k++ % vowels.length]; f1.frequency.setValueAtTime(a, t + x); f2.frequency.setValueAtTime(b, t + x); }
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);  // swells, like played backwards
    const mix = A.ctx.createGain(); n.connect(f1).connect(mix); n.connect(f2).connect(mix); mix.connect(g); toRoom(g, 0.35); n.start(t); n.stop(t + dur + 0.1);
  }
  // the erasure: a sub drop, a tearing, a wrong chord swelling in the room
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
  // an answer: a single tone from an old music box, out of tune
  function chime() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const [f, d] of [[523.25 * 0.985, 0], [622.25, 0.18], [392 * 1.01, 0.42]]) { const o = A.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.09, t + d + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.8); o.connect(g); toRoom(g, 0.5); o.start(t + d); o.stop(t + d + 1.9); }
  }
  function heartbeat() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const d of [0, 0.3]) { const o = A.ctx.createOscillator(); o.frequency.setValueAtTime(62, t + d); o.frequency.exponentialRampToValueAtTime(38, t + d + 0.16); const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.45, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.28); o.connect(g).connect(A.master); o.start(t + d); o.stop(t + d + 0.3); }
  }
  const vq = []; let vPlaying = false;
  function playVoice(id) { if (!id || !A.ctx) return; vq.push(id); if (!vPlaying) nextVoice(); }
  async function nextVoice() {
    const id = vq.shift(); if (!id) { vPlaying = false; return; } vPlaying = true;
    try {
      const buf = await (await fetch('/tts/' + id)).arrayBuffer();
      const audio = await A.ctx.decodeAudioData(buf);
      const src = A.ctx.createBufferSource(); src.buffer = audio;
      const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;   // a machine's small speaker
      const hp = A.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 140;
      const g = A.ctx.createGain(); g.gain.value = 1.15;
      src.connect(hp).connect(lp).connect(g); g.connect(A.master); const wet = A.ctx.createGain(); wet.gain.value = 0.35; g.connect(wet).connect(A.verb);
      src.onended = () => setTimeout(nextVoice, 350); src.start();
    } catch { setTimeout(nextVoice, 100); }
  }
  function tremor() { document.body.classList.remove('tremor'); void document.body.offsetWidth; document.body.classList.add('tremor'); }
  $('#mute').onclick = () => { A.muted = !A.muted; if (A.master) A.master.gain.value = A.muted ? 0 : 0.8; $('#mute').textContent = A.muted ? '×' : '♪'; };

  // ---------------- connection ----------------
  function connect() {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws');
    S.ws = ws;
    ws.onmessage = (e) => onMsg(JSON.parse(e.data));
    ws.onclose = () => { if (S.phase !== 'title' && S.phase !== 'over') { $('#night-whisper').textContent = 'The line went dead. Reload to enter again.'; } };
  }
  const send = (m) => S.ws && S.ws.readyState === 1 && S.ws.send(JSON.stringify(m));
  connect();
  setInterval(() => { if (S.phase === 'morning' && Math.random() < 0.2) whisper(2.4); }, 11000);

  function onMsg(m) {
    if (m.type === 'hello') { S.voicesOn = m.voices; S.minds = m.minds; S.sees = m.sees; S.hours = m.hours; S.personas = m.personas; S.rules = m.rules; }
    else if (m.type === 'error') { if (S.phase === 'title') $('#title-err').textContent = m.text; else sysVoice(m.text); S.pending = false; renderAsk(); }
    else if (m.type === 'night') startNight(m.night);
    else if (m.type === 'morning') morning(m);
    else if (m.type === 'state') { Object.assign(S, { alive: m.alive, night: m.night, notes: m.notes, deaths: m.deaths, questionsLeft: m.questionsLeft }); if (m.phase !== 'over') S.phase = m.phase; renderAll(); }
    else if (m.type === 'answer') answer(m);
    else if (m.type === 'accused') accused(m);
    else if (m.type === 'end') end(m);
  }

  // ---------------- title ----------------
  $('#enter').onclick = () => { audioInit(); S.phase = 'starting'; send({ type: 'start' }); };

  // ---------------- night ----------------
  let nightTimer = null, whisperTimer = null;
  const WHISPERS = ['…it counts down…', 'do you hear the static?', 'one of us is wearing one of us', '…not random… never random…', 'the noise has a face', 'shh. it is listening.', 'I can feel it moving in the wire', 'it knows your name now'];
  function startNight(n) {
    S.phase = 'night'; show('#night');
    $('#night-title').textContent = 'Night ' + n;
    const svg = $('#night-map'); drawMap(svg, { interactive: false });
    const lamps = [...svg.querySelectorAll('.lamp')];
    clearInterval(nightTimer); clearInterval(whisperTimer);
    nightTimer = setInterval(() => { for (const l of lamps) l.style.opacity = Math.random() < 0.3 ? 0.05 : 0.4 + Math.random() * 0.6; }, 380);
    let i = Math.floor(Math.random() * WHISPERS.length);
    const w = () => { const p = $('#night-whisper'); p.style.opacity = 0; setTimeout(() => { p.textContent = WHISPERS[i++ % WHISPERS.length]; p.style.opacity = 1; whisper(1.8); }, 600); };
    w(); whisperTimer = setInterval(w, 3200);
    heartbeat(); setTimeout(heartbeat, 1200);
  }
  function morning(m) {
    clearInterval(nightTimer); clearInterval(whisperTimer);
    S.phase = 'morning'; S.night = m.night; S.alive = m.alive; S.pending = false;
    S.selNight = m.night; S.selHour = m.hour; S.sel = null;
    if (m.lastWords) S.marks[m.lastWords] = 'cleared';
    $('#flash').classList.remove('go'); void $('#flash').offsetWidth; $('#flash').classList.add('go'); sting();
    show('#game');
    const d = $('#death');
    d.innerHTML = `<div class="d-head">Night ${m.night}. <span style="color:${color(m.victim)}">${name(m.victim)}</span> was erased at ${m.hour} a.m.</div>
      ${m.lastWords ? `<div class="d-sub">In its last second, ${esc(name(m.victim))} saw the thing up close.</div>` : ''}
      ${m.lastWordsLine ? `<div class="d-words">“${esc(m.lastWordsLine.replace(/^["“]|["”]$/g, ''))}”</div>` : ''}
      ${m.lastWords ? `<span class="stamp">IT WAS NOT ${name(m.lastWords).toUpperCase()}</span>` : ''}`;
    $('#voices').innerHTML = '';
    setTimeout(() => { playVoice(m.narratorVoice); playVoice(m.lastWordsVoice); }, 1800);
    sysVoice(`${name(m.victim)} died at ${m.hour} a.m. Ask who saw what at that moment. Whoever was dark could be IT. You have ${S.rules.questionsPerMorning} questions.`);
    renderAll();
  }
  const shake = (t) => [...t.replace(/^["“]|["”]$/g, '')].map((c) => (c === ' ' ? ' ' : `<span class="ch" style="animation-delay:${(Math.random() * 0.4).toFixed(2)}s">${esc(c)}</span>`)).join('');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------------- map ----------------
  function drawMap(svg, { interactive }) {
    svg.innerHTML = '';
    const defs = el('defs', {}, svg);
    const f = el('filter', { id: svg.id + '-glow', x: '-80%', y: '-80%', width: '260%', height: '260%' }, defs); el('feGaussianBlur', { stdDeviation: '7' }, f);
    // walls of the aisle (dead end at top, door at bottom)
    el('path', { d: 'M20 520 L20 20 L340 20 L340 520', fill: 'none', stroke: '#1d2b28', 'stroke-width': 2 }, svg);
    el('line', { x1: 130, y1: 522, x2: 230, y2: 522, stroke: '#b99a5b', 'stroke-width': 3, 'stroke-dasharray': '8 6' }, svg);
    const door = el('text', { x: 180, y: 538, 'text-anchor': 'middle', class: 'm-id' }, svg); door.textContent = 'DOOR';
    // eye lines
    const lines = el('g', {}, svg);
    for (const [w, ts] of Object.entries(S.sees)) for (const t of ts) {
      const [x1, y1] = POS[w], [x2, y2] = POS[t]; const mx = (x1 + x2) / 2 + (y1 === y2 ? 0 : (x1 < 180 ? 28 : -28)), my = (y1 + y2) / 2 + (y1 === y2 ? -30 : 0);
      el('path', { d: `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`, class: 'eye-line', 'data-w': w, 'data-t': t }, lines);
    }
    for (let m = 1; m <= 7; m++) {
      const [x, y] = POS[m]; const dead = !S.alive.includes(m) && S.night > 0;
      const g = el('g', { class: 'm-box' + (dead ? ' dead' : '') + (S.sel === m ? ' sel' : ''), transform: `translate(${x - 55} ${y - 34})`, 'data-m': m }, svg);
      if (!dead) el('rect', { x: 8, y: 8, width: 94, height: 52, rx: 4, fill: color(m), opacity: 0.35, filter: `url(#${svg.id}-glow)`, class: 'lamp breath' }, g);
      el('rect', { x: 0, y: 0, width: 110, height: 68, rx: 3, class: 'shell' }, g);
      el('rect', { x: 10, y: 50, width: 90, height: 6, rx: 2, fill: dead ? '#2a1a1c' : color(m), opacity: dead ? 1 : 0.9, class: 'lamp' }, g);
      el('circle', { cx: 92, cy: 16, r: 6, fill: '#061010', stroke: dead ? '#3a2226' : '#5fe3b8', 'stroke-width': 1.2 }, g);
      el('circle', { cx: 92, cy: 16, r: 2, fill: dead ? '#3a2226' : '#9ff' }, g);
      const t = el('text', { x: 10, y: 24, class: 'm-name' }, g); t.textContent = name(m);
      const id = el('text', { x: 10, y: 40, class: 'm-id' }, g); id.textContent = 'G' + m + (dead ? ' · ERASED' : '');
      if (S.marks[m] === 'cleared' && !dead) { const c = el('text', { x: 52, y: 40, class: 'cleared-mark' }, g); c.textContent = 'CLEARED'; }
      if (dead) el('path', { d: 'M18 6 L40 30 L30 38 L60 64', stroke: '#5a2a32', 'stroke-width': 1.5, fill: 'none' }, g);
      if (interactive && !dead) g.addEventListener('click', () => { S.sel = m; renderAll(); whisper(0.6); });
    }
    if (interactive && S.sel) for (const p of svg.querySelectorAll(`.eye-line[data-w="${S.sel}"]`)) p.classList.add('hot');
  }

  // ---------------- ask panel ----------------
  function renderAsk() {
    $('#who-name').innerHTML = S.sel ? `<span style="color:${color(S.sel)}">${name(S.sel)}</span> <span class="persona">— its eye watches ${S.sees[S.sel].map(name).join(' and ')}</span>` : 'Tap a machine on the map';
    const list = $('#ask-list'); list.innerHTML = '';
    if (S.sel) for (const d of [...S.deaths].reverse()) {
      const asked = S.notes.some((n) => n.night === d.night && n.witness === S.sel);
      const b = document.createElement('button'); b.className = 'ask-q';
      b.innerHTML = `“What did your eye see when <span style="color:${color(d.victim)}">${esc(name(d.victim))}</span> died?”<span class="when">night ${d.night} · ${d.hour} a.m.${asked ? ' · already asked' : ''}</span>`;
      b.disabled = asked || S.questionsLeft <= 0 || S.pending || S.phase !== 'morning';
      b.onclick = () => ask(S.sel, d.night);
      list.appendChild(b);
    }
    const c = $('#candles'); c.innerHTML = '';
    for (let i = 0; i < (S.rules.questionsPerMorning || 3); i++) { const d = document.createElement('div'); d.className = 'candle' + (i >= S.questionsLeft ? ' out' : ''); c.appendChild(d); }
    $('#accuse-btn').disabled = S.pending || S.phase !== 'morning';
    $('#sleep-btn').disabled = S.pending || S.phase !== 'morning';
  }
  function ask(w, night) {
    const d = S.deaths.find((x) => x.night === night);
    S.pending = true; renderAsk();
    S.waitVoice = voice(w, `about ${name(d.victim)}'s death`, '…', true);
    send({ type: 'ask', witness: w, night });
  }
  function answer(m) {
    S.pending = false;
    const v = S.waitVoice; S.waitVoice = null;
    if (v) { v.classList.remove('wait'); v.querySelector('.v-line').textContent = m.line; } else voice(m.witness, `night ${m.night}`, m.line);
    chime(); playVoice(m.voice);
    renderAll();
  }
  function voice(mind, q, line, wait = false) {
    const d = document.createElement('div'); d.className = 'voice' + (wait ? ' wait' : ''); d.style.setProperty('--c', color(mind));
    d.innerHTML = `<div><span class="v-who">${esc(name(mind))}</span><span class="v-q">${esc(q)}</span></div><div class="v-line">${esc(line)}</div>`;
    $('#voices').prepend(d); return d;
  }
  function sysVoice(t) { const d = document.createElement('div'); d.className = 'voice sys'; d.innerHTML = `<div class="v-line">${esc(t)}</div>`; $('#voices').prepend(d); }

  // ---------------- notebook ----------------
  // what we know about mind m at the moment of each death
  function statusAt(m, d) {
    if (d.lastWords === m) return { k: 'vision', t: `${name(d.victim)}'s vision: not it` };
    const reps = S.notes.filter((n) => n.night === d.night && n.saw && n.saw[m] !== undefined && n.witness !== m);
    const lit = reps.filter((n) => n.saw[m] && n.saw[m].includes(m)), dark = reps.filter((n) => n.saw[m] && !n.saw[m].includes(m));
    const self = S.notes.find((n) => n.night === d.night && n.witness === m && n.me);
    if (lit.length && dark.length) return { k: 'clash', t: `${lit.map((n) => name(n.witness)).join('/')} saw it glowing, ${dark.map((n) => name(n.witness)).join('/')} saw it dark — someone lies` };
    if (dark.length && self && self.me === 'awake') return { k: 'clash', t: `says it was awake, but ${dark.map((n) => name(n.witness)).join('/')} saw its light dark — caught lying` };
    if (lit.length) return { k: 'lit', t: `glowing (${lit.map((n) => name(n.witness)).join(', ')} saw) — it was home` };
    if (dark.length) return { k: 'dark', t: `dark (${dark.map((n) => name(n.witness)).join(', ')} saw) — asleep, or IT${self ? ` · says it was ${self.me}` : ''}` };
    if (self) return { k: 'claim', t: `says it was ${self.me} (only its word)` };
    return { k: 'unk', t: 'no one has told you' };
  }
  function renderBook() {
    const book = $('#book'); book.innerHTML = '';
    if (!S.deaths.length) return;
    const victims = S.deaths.map((d) => d.victim);
    const SHORT = { lit: '☀ home', dark: '☾ dark', claim: '💬', vision: '👁 not it', clash: '⚡ lie', mask: '🎭 mask', unk: '' };
    let html = '<table class="sb"><tr><th></th>' + S.deaths.map((d) => `<th title="night ${d.night}, ${d.hour} a.m.">† <span style="color:${color(d.victim)}">${esc(name(d.victim))}</span><small>${d.hour} a.m.</small></th>`).join('') + '<th></th></tr>';
    const facts = [];
    for (let m = 1; m <= 7; m++) {
      if (victims.includes(m)) continue;
      const gone = !S.alive.includes(m);
      let cleared = false;
      const cells = S.deaths.map((d) => {
        const st = statusAt(m, d);
        const masked = S.notes.some((n) => n.night === d.night && n.saw && (n.saw[d.victim] || []).includes(m));
        if (st.k === 'lit' || st.k === 'vision') cleared = true;
        const parts = [];
        if (st.k !== 'unk') { parts.push(`<span class="mk ${st.k}">${st.k === 'claim' ? '💬 ' + (st.t.includes('awake') ? 'awake?' : 'asleep?') : SHORT[st.k]}</span>`); facts.push(`<b style="color:${color(m)}">${esc(name(m))}</b> at ${esc(name(d.victim))}'s death: ${esc(st.t)}`); }
        if (masked) { parts.push(`<span class="mk mask">🎭 mask</span>`); facts.push(`<b style="color:${color(m)}">${esc(name(m))}</b>'s colour was seen inside ${esc(name(d.victim))}'s machine — IT wearing a mask, or IT framing ${esc(name(m))}?`); }
        return `<td>${parts.join(' ') || '<span class="nil">·</span>'}</td>`;
      }).join('');
      const verdict = gone ? 'ERASED' : cleared ? 'CLEARED' : 'SUSPECT';
      html += `<tr class="${cleared || gone ? 'is-cleared' : ''}"><td class="s-name" style="color:${color(m)}">${esc(name(m))}</td>${cells}<td><span class="s-verdict ${gone || cleared ? 'cleared' : 'suspect'}">${verdict}</span></td></tr>`;
    }
    html += '</table>';
    book.innerHTML = html + (facts.length ? `<ul class="facts">${facts.map((f) => `<li>${f}</li>`).join('')}</ul>` : '<p class="nb-tip">Ask the minds. What they saw fills this in.</p>');
  }

  function renderAll() {
    $('#night-label').textContent = S.night ? 'Night ' + S.night : '';
    $('#alive-label').textContent = S.night ? `${S.alive.length} minds remain` : '';
    if (S.phase === 'morning' || S.phase === 'dusk') { const key = JSON.stringify([S.alive, S.sel, S.marks, S.night]); if (key !== S.mapKey) { S.mapKey = key; drawMap($('#map'), { interactive: true }); } renderAsk(); renderBook(); }
  }

  // ---------------- accuse / sleep ----------------
  $('#accuse-btn').onclick = () => {
    const list = $('#confirm-list'); list.innerHTML = '';
    for (const m of S.alive) { const b = document.createElement('button'); b.className = 'chip'; b.style.color = color(m); b.textContent = name(m); b.onclick = () => { $('#confirm').hidden = true; S.pending = true; renderAsk(); heartbeat(); send({ type: 'accuse', mind: m }); }; list.appendChild(b); }
    $('#confirm').hidden = false;
  };
  $('#confirm-cancel').onclick = () => ($('#confirm').hidden = true);
  function accused(m) {
    S.pending = false;
    if (!m.correct) {
      S.erased.push({ mind: m.mind, night: S.night });
      $('#flash').classList.remove('go'); void $('#flash').offsetWidth; $('#flash').classList.add('go'); sting();
      sysVoice(`You named ${name(m.mind)}. You were wrong. ${name(m.mind)} screams as it is erased, and somewhere in the dark, something laughs.`);
    }
    renderAll();
  }
  $('#sleep-btn').onclick = () => { S.pending = true; renderAsk(); send({ type: 'sleep' }); };

  // ---------------- end ----------------
  function end(m) {
    S.phase = 'over'; clearInterval(nightTimer); clearInterval(whisperTimer);
    setTimeout(() => {
      show('#end');
      const t = $('#end-title'); t.className = m.result; t.textContent = m.result === 'won' ? 'IT IS NAMED' : 'IT WALKS FREE';
      $('#end-sub').innerHTML = m.result === 'won'
        ? `You spoke its name — <b style="color:${color(m.killer)}">${esc(name(m.killer))}</b> — and the thing wearing it unravelled into static.`
        : `It was <b style="color:${color(m.killer)}">${esc(name(m.killer))}</b> all along. The last lights go out. The noise is listening to you now.`;
      if (m.result === 'won') chime(); else sting();
      const rv = $('#reveal'); rv.innerHTML = '';
      const erasedBy = (n) => S.erased.filter((e) => e.night < n).map((e) => e.mind);
      for (const nt of m.nights) {
        const p = nt.plan; const box = document.createElement('div'); box.className = 'rv-night';
        box.innerHTML = `<div class="rv-plan"><b>Night ${nt.night}.</b> ${esc(name(m.killer))} slipped out at ${p.hour} a.m. wearing <span style="color:${color(p.mask)}">${esc(name(p.mask))}'s</span> colour and erased <span style="color:${color(p.victim)}">${esc(name(p.victim))}</span>. ${p.why && !/^fallback/.test(p.why) ? `<span class="why">“${esc(p.why)}”</span>` : ''}</div>`;
        const grids = document.createElement('div'); grids.className = 'rv-grids';
        const deadBefore = m.nights.filter((x) => x.night < nt.night).map((x) => x.plan.victim).concat(erasedBy(nt.night));
        let truth = '<tr><th></th>' + S.hours.map((h) => `<th class="${h === p.hour ? 'killhour' : ''}">${h}</th>`).join('') + '</tr>';
        for (let x = 1; x <= 7; x++) {
          if (deadBefore.includes(x)) continue;
          truth += `<tr><td class="name" style="color:${color(x)}">${esc(name(x))}${x === m.killer ? ' ◆' : ''}</td>`;
          for (const h of S.hours) {
            let cls = 'c' + (h === p.hour ? ' killcol' : ''), inner = '';
            if (x === m.killer) { if (h === p.hour) cls += ' dark'; else inner = `<i class="dot" style="--dc:${color(x)}"></i>`; }
            else if (x === p.victim && h > p.hour) cls += ' gone';
            else if (x === p.victim && h === p.hour) inner = `<i class="dot" style="--dc:${color(x)}"></i><i class="dot" style="--dc:${color(p.mask)}"></i>`;
            else if ((nt.naps[x] || []).includes(h)) cls += ' dark';
            else inner = `<i class="dot" style="--dc:${color(x)}"></i>`;
            truth += `<td class="${cls}">${inner}</td>`;
          }
          truth += '</tr>';
        }
        grids.innerHTML = `<div><p>What really happened</p><table class="nb">${truth}</table></div>`;
        box.appendChild(grids); rv.appendChild(box);
      }
      const lies = document.createElement('p'); lies.className = 'nb-tip'; lies.textContent = `IT lied to you ${m.lies} time${m.lies === 1 ? '' : 's'}.`; rv.appendChild(lies);
    }, m.result === 'won' ? 600 : 1400);
  }
  $('#again').onclick = () => { S.notes = []; S.deaths = []; S.marks = {}; S.erased = []; S.mapKey = null; S.night = 0; S.alive = [1, 2, 3, 4, 5, 6, 7]; S.phase = 'starting'; send({ type: 'start' }); };
})();
