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

  // ---------------- audio ----------------
  const A = { ctx: null, master: null, muted: false };
  function audioInit() {
    if (A.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    A.ctx = new C(); A.master = A.ctx.createGain(); A.master.gain.value = 0.7; A.master.connect(A.ctx.destination);
    // drone: two detuned low sines + filtered wind
    const dr = A.ctx.createGain(); dr.gain.value = 0.0; dr.connect(A.master);
    for (const f of [55, 55.6, 82.4]) { const o = A.ctx.createOscillator(); o.type = f > 80 ? 'triangle' : 'sine'; o.frequency.value = f; const g = A.ctx.createGain(); g.gain.value = f > 80 ? 0.05 : 0.12; o.connect(g).connect(dr); o.start(); }
    const wind = noiseSource(); const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 0.7;
    const wg = A.ctx.createGain(); wg.gain.value = 0.05; wind.connect(bp).connect(wg).connect(dr); wind.start();
    const lfo = A.ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = A.ctx.createGain(); lg.gain.value = 250; lfo.connect(lg).connect(bp.frequency); lfo.start();
    dr.gain.linearRampToValueAtTime(1, A.ctx.currentTime + 4);
  }
  function noiseSource() {
    const b = A.ctx.createBuffer(1, A.ctx.sampleRate * 2, A.ctx.sampleRate); const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = A.ctx.createBufferSource(); s.buffer = b; s.loop = true; return s;
  }
  function whisper(dur = 1.6) {
    if (!A.ctx) return; const t = A.ctx.currentTime; const n = noiseSource(); const f = A.ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(1800 + Math.random() * 1500, t); f.frequency.linearRampToValueAtTime(700 + Math.random() * 600, t + dur);
    const g = A.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.25); g.gain.linearRampToValueAtTime(0, t + dur);
    const p = A.ctx.createStereoPanner ? A.ctx.createStereoPanner() : null; if (p) p.pan.value = Math.random() * 2 - 1;
    n.connect(f).connect(g); (p ? g.connect(p).connect(A.master) : g.connect(A.master)); n.start(t); n.stop(t + dur + 0.1);
  }
  function tremor() { document.body.classList.remove('tremor'); void document.body.offsetWidth; document.body.classList.add('tremor'); }
  function sting() {
    tremor();
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const [f0, f1, type] of [[440, 38, 'sawtooth'], [466, 41, 'square'], [220, 30, 'sawtooth']]) {
      const o = A.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 2.2);
      const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400; o.connect(lp).connect(g).connect(A.master); o.start(t); o.stop(t + 2.5);
    }
    whisper(2.2);
  }
  function chime() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const [f, d] of [[659, 0], [988, 0.09], [523, 0.22]]) { const o = A.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.07, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.6); o.connect(g).connect(A.master); o.start(t + d); o.stop(t + d + 1.7); }
  }
  function heartbeat() {
    if (!A.ctx) return; const t = A.ctx.currentTime;
    for (const d of [0, 0.28]) { const o = A.ctx.createOscillator(); o.frequency.setValueAtTime(70, t + d); o.frequency.exponentialRampToValueAtTime(40, t + d + 0.15); const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.35, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.25); o.connect(g).connect(A.master); o.start(t + d); o.stop(t + d + 0.3); }
  }
  $('#mute').onclick = () => { A.muted = !A.muted; if (A.master) A.master.gain.value = A.muted ? 0 : 0.7; $('#mute').textContent = A.muted ? '×' : '♪'; };

  // ---------------- connection ----------------
  function connect() {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws');
    S.ws = ws;
    ws.onmessage = (e) => onMsg(JSON.parse(e.data));
    ws.onclose = () => { if (S.phase !== 'title' && S.phase !== 'over') { $('#night-whisper').textContent = 'The line went dead. Reload to enter again.'; } };
  }
  const send = (m) => S.ws && S.ws.readyState === 1 && S.ws.send(JSON.stringify(m));
  connect();
  setInterval(() => { if (S.phase === 'morning' && Math.random() < 0.25) { whisper(2.4); if (Math.random() < 0.4) tremor(); } }, 9000);

  function onMsg(m) {
    if (m.type === 'hello') { S.minds = m.minds; S.sees = m.sees; S.hours = m.hours; S.personas = m.personas; S.rules = m.rules; }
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
      ${m.lastWordsLine ? `<div class="d-words">“${shake(m.lastWordsLine)}”</div>` : ''}
      ${m.lastWords ? `<span class="stamp">${name(m.lastWords).toUpperCase()} IS NOT IT</span>` : ''}`;
    $('#voices').innerHTML = '';
    sysVoice(`Night ${m.night}. ${S.alive.length} minds remain. You have ${S.rules.questionsPerMorning} questions before the dark.`);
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
      if (S.marks[m] === 'cleared' && !dead) { const c = el('text', { x: 58, y: 40, class: 'cleared-mark' }, g); c.textContent = 'NOT IT'; }
      if (dead) el('path', { d: 'M18 6 L40 30 L30 38 L60 64', stroke: '#5a2a32', 'stroke-width': 1.5, fill: 'none' }, g);
      if (interactive && !dead) g.addEventListener('click', () => { S.sel = m; renderAll(); whisper(0.6); });
    }
    if (interactive && S.sel) for (const p of svg.querySelectorAll(`.eye-line[data-w="${S.sel}"]`)) p.classList.add('hot');
  }

  // ---------------- ask panel ----------------
  function renderAsk() {
    $('#who-name').innerHTML = S.sel ? `<span style="color:${color(S.sel)}">${name(S.sel)}</span> <span class="persona">— eye watches ${S.sees[S.sel].map(name).join(' & ')}</span>` : 'Choose a mind on the map';
    $('#who-persona').textContent = S.sel ? (S.personas[S.sel] || '').replace(/^[^:]+:\s*/, '') : '';
    const np = $('#night-pick'); np.innerHTML = '';
    for (let n = 1; n <= S.night; n++) { const b = document.createElement('button'); b.className = 'chip' + (S.selNight === n ? ' on' : ''); b.textContent = n; b.onclick = () => { S.selNight = n; renderAsk(); }; np.appendChild(b); }
    const hp = $('#hour-pick'); hp.innerHTML = '';
    const kh = S.deaths.find((d) => d.night === S.selNight)?.hour;
    for (const h of S.hours) { const b = document.createElement('button'); b.className = 'chip' + (h === kh ? ' kill' : '') + (S.selHour === h ? ' on' : ''); b.textContent = h + ' a.m.'; b.title = h === kh ? 'the hour of the killing' : ''; b.onclick = () => { S.selHour = h; renderAsk(); }; hp.appendChild(b); }
    const c = $('#candles'); c.innerHTML = '';
    for (let i = 0; i < (S.rules.questionsPerMorning || 3); i++) { const d = document.createElement('div'); d.className = 'candle' + (i >= S.questionsLeft ? ' out' : ''); c.appendChild(d); }
    $('#ask-btn').disabled = !S.sel || !S.selHour || S.questionsLeft <= 0 || S.pending || S.phase !== 'morning';
    $('#accuse-btn').disabled = S.pending || S.phase !== 'morning';
    $('#sleep-btn').disabled = S.pending || S.phase !== 'morning';
  }
  $('#ask-btn').onclick = () => {
    if (!S.sel || !S.selHour) return;
    S.pending = true; renderAsk();
    const v = voice(S.sel, `night ${S.selNight}, ${S.selHour} a.m.`, '…', true);
    S.waitVoice = v;
    send({ type: 'ask', witness: S.sel, hour: S.selHour, night: S.selNight });
  };
  function answer(m) {
    S.pending = false;
    const v = S.waitVoice; S.waitVoice = null;
    if (v) { v.classList.remove('wait'); v.querySelector('.v-line').textContent = m.line; } else voice(m.witness, `night ${m.night}, ${m.hour} a.m.`, m.line);
    chime(); whisper(1.0);
    renderAll();
  }
  function voice(mind, q, line, wait = false) {
    const d = document.createElement('div'); d.className = 'voice' + (wait ? ' wait' : ''); d.style.setProperty('--c', color(mind));
    d.innerHTML = `<div><span class="v-who">${esc(name(mind))}</span><span class="v-q">${esc(q)}</span></div><div class="v-line">${esc(line)}</div>`;
    $('#voices').prepend(d); return d;
  }
  function sysVoice(t) { const d = document.createElement('div'); d.className = 'voice sys'; d.innerHTML = `<div class="v-line">${esc(t)}</div>`; $('#voices').prepend(d); }

  // ---------------- notebook ----------------
  function cellsFor(n) {
    const cells = {}; // cells[t][h] = [{by, val}]
    const put = (t, h, v) => ((cells[t] ||= {})[h] ||= []).push(v);
    for (const note of S.notes.filter((x) => x.night === n)) {
      if (note.saw === null) put(note.witness, note.hour, { by: note.witness, claim: 'asleep' });
      else for (const [t, v] of Object.entries(note.saw)) put(+t, note.hour, { by: note.witness, val: v });
    }
    return cells;
  }
  function renderBook() {
    const book = $('#book'); book.innerHTML = '';
    if (!S.night) return;
    for (let n = S.night; n >= 1; n--) {
      const d = S.deaths.find((x) => x.night === n); if (!d) continue;
      const cells = cellsFor(n);
      const deadBefore = S.deaths.filter((x) => x.night < n).map((x) => x.victim);
      const wrap = document.createElement('div'); wrap.className = 'nb-night';
      wrap.innerHTML = `<div class="nb-title">Night ${n} — ${esc(name(d.victim))} erased at ${d.hour} a.m.${d.lastWords ? ` · “not ${esc(name(d.lastWords))}”` : ''}</div>`;
      const tb = document.createElement('table'); tb.className = 'nb';
      let html = '<tr><th></th>' + S.hours.map((h) => `<th class="${h === d.hour ? 'killhour' : ''}">${h}</th>`).join('') + '</tr>';
      for (let m = 1; m <= 7; m++) {
        if (deadBefore.includes(m)) continue;
        const mk = S.marks[m];
        html += `<tr><td class="name ${mk === 'struck' || mk === 'cleared' ? 'struck' : ''} ${mk === 'marked' ? 'marked' : ''}" data-m="${m}" style="color:${color(m)}">${esc(name(m))}</td>`;
        for (const h of S.hours) {
          let cls = 'c' + (h === d.hour ? ' killcol' : ''), inner = '';
          const list = (cells[m] || {})[h] || [];
          const vals = list.filter((x) => 'val' in x);
          if (m === d.victim && h > d.hour) cls += ' gone';
          else if (vals.length) {
            const uniq = [...new Set(vals.map((x) => JSON.stringify(x.val)))];
            const v = vals[0].val;
            if (uniq.length > 1) cls += ' clash';
            if (v === null) cls += ' gone';
            else if (!v.length) cls += ' dark';
            else inner = v.map((c) => `<i class="dot" style="--dc:${color(c)}" title="${esc(name(c))}"></i>`).join('');
            if (uniq.length > 1) inner += `<span title="${esc(vals.map((x) => name(x.by) + ': ' + (x.val && x.val.length ? x.val.map(name).join('+') : 'dark')).join(' / '))}">!</span>`;
          } else if (list.some((x) => x.claim === 'asleep')) cls += ' unk zz';
          else cls += ' unk';
          html += `<td class="${cls}">${inner}</td>`;
        }
        html += '</tr>';
      }
      tb.innerHTML = html; wrap.appendChild(tb); book.appendChild(wrap);
    }
    const tip = document.createElement('p'); tip.className = 'nb-tip';
    tip.textContent = 'IT is always dark at the hour it kills. Tap a name to strike it out or mark it. A red box means two minds told you different things — one of them is lying.';
    book.appendChild(tip);
    book.querySelectorAll('td.name').forEach((td) => td.addEventListener('click', () => {
      const m = +td.dataset.m; if (S.marks[m] === 'cleared') return;
      S.marks[m] = S.marks[m] === 'struck' ? 'marked' : S.marks[m] === 'marked' ? undefined : 'struck'; renderBook(); }));
  }

  function renderAll() {
    $('#night-label').textContent = S.night ? 'Night ' + S.night : '';
    $('#alive-label').textContent = S.night ? `${S.alive.length} minds remain` : '';
    if (S.phase === 'morning' || S.phase === 'dusk') { drawMap($('#map'), { interactive: true }); renderAsk(); renderBook(); }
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
  $('#again').onclick = () => { S.notes = []; S.deaths = []; S.marks = {}; S.erased = []; S.night = 0; S.alive = [1, 2, 3, 4, 5, 6, 7]; S.phase = 'starting'; send({ type: 'start' }); };
})();
