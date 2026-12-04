// The live parts of the front door (spec .kiro/specs/front-door/, R10 to R15).
// A classic script: no import, no export, no require, no dependencies, no external requests.
// The rules are plain functions on one global, FrontLive, that run without a DOM.
// mount(env) is the only part that touches the page; it takes fetch, the timers and the clock from env.
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;

  var STATE_URL = '/heart/api/state';
  var JOB_URL = '/ears/api/job/boards';
  var STATE_EVERY = 3000;      // R12
  var JOB_EVERY = 5000;        // R11
  var CLOSED_EVERY = 60000;    // R11: after a 401 or 403, once a minute
  var FRESH_FOR = 30000;       // R11: a state answer counts for the truth while it is no older than 30 s

  var TRUTHS = ['real', 'sim', 'not answering', 'not known'];
  var ENDED = { stopped: 'last job stopped', ended: 'last job ended', failed: 'last job failed' };
  var COLOR = /^#[0-9a-fA-F]{6}$/;

  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function str(x) { return typeof x === 'string' ? x : ''; }
  function color(x) { return typeof x === 'string' && COLOR.test(x) ? x : null; }

  // A state answer as the hub gives it; anything else counts as no answer.
  function goodState(x) {
    return isObj(x) && Array.isArray(x.organs) && x.organs.length === 7 &&
      Array.isArray(x.chain) && Array.isArray(x.log) &&
      typeof x.spring === 'number' && isFinite(x.spring);
  }

  // A job route answer ({boards: [...]}) or its boards array: seven boards, each an object.
  function goodRow(x) {
    var row = Array.isArray(x) ? x : (isObj(x) ? x.boards : null);
    if (!Array.isArray(row) || row.length !== 7) return false;
    for (var i = 0; i < 7; i++) if (!isObj(row[i])) return false;
    return true;
  }

  function byBoard(list, n) {
    if (!Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) if (isObj(list[i]) && list[i].board === n) return list[i];
    return null;
  }

  // R11, truth. jobBoard: this board's entry in a good job row (or {} when the row lacks it), else null.
  // hubOrgan: this board's entry in a fresh state answer's organs, else null.
  function truthOf(jobBoard, hubOrgan) {
    if (isObj(jobBoard)) return TRUTHS.indexOf(jobBoard.truth) >= 0 ? jobBoard.truth : 'not known';
    if (isObj(hubOrgan)) {
      if (hubOrgan.real === true) return 'real';
      if (hubOrgan.sim === true) return 'sim';
      return 'not answering';
    }
    return 'not known';
  }

  // R11, job.
  function jobWords(jobBoard) {
    if (!isObj(jobBoard)) return 'job not known';
    if (jobBoard.building === true) return 'Kiro is building its job';
    if (typeof jobBoard.concert === 'string' && jobBoard.concert) return 'in the concert: ' + jobBoard.concert;
    var job = jobBoard.job;
    if (job === null) return 'no job';   // a missing job field is not "no job": nobody said so
    if (isObj(job)) {
      if (job.state === 'running') return 'job running';
      if (Object.prototype.hasOwnProperty.call(ENDED, job.state)) return ENDED[job.state];
    }
    return 'job not known';
  }

  // Seven tiles, boards 1 to 7 in order. jobRow: the boards array of a good answer, or null.
  // hubState: a good, fresh state answer, or null.
  function tiles(jobRow, hubState) {
    var row = goodRow(jobRow) ? (Array.isArray(jobRow) ? jobRow : jobRow.boards) : null;
    var organs = goodState(hubState) ? hubState.organs : null;
    var out = [];
    for (var n = 1; n <= 7; n++) {
      var jb = row ? (byBoard(row, n) || {}) : null;
      var ho = organs ? byBoard(organs, n) : null;
      out.push({
        board: n,
        label: 'G' + n,
        organ: str(jb && jb.organ) || str(ho && ho.organ),
        color: color(jb && jb.color) || color(ho && ho.color),
        truth: row ? truthOf(jb, null) : truthOf(null, ho),
        job: jobWords(jb),
        lamp: jb ? jb.lamp !== false : null
      });
    }
    return out;
  }

  // ---- R12: the boards' work ----
  function whole(x) { return typeof x === 'number' && isFinite(x) && x >= 0 && Math.floor(x) === x; }

  // How long ago, in plain words. Not a finite number, or below 0: "" (no age is shown).
  function ageWords(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return '';
    if (ms < 10000) return 'just now';
    if (ms < 60000) return Math.floor(ms / 1000) + ' s ago';
    if (ms < 3600000) return Math.floor(ms / 60000) + ' min ago';
    return Math.floor(ms / 3600000) + ' h ago';
  }

  function organNamed(organs, name) {
    if (!Array.isArray(organs) || typeof name !== 'string') return null;
    for (var i = 0; i < organs.length; i++) if (isObj(organs[i]) && organs[i].organ === name) return organs[i];
    return null;
  }

  // "G2 heart" for an organ the state names; any other name as it is.
  function organLabel(organs, name) {
    var o = organNamed(organs, name);
    return o && typeof o.board === 'number' ? 'G' + o.board + ' ' + o.organ : name;
  }

  // R12: an entry's kind in plain words, from kind only. The page never says who wrote one entry:
  // the hub's log does not say it (a note is Kiro's, Claude's when a Kiro call fails, or a built-in line).
  var KIND_WORDS = {
    note: 'note',
    sleep: 'fixed line', low: 'fixed line', zero: 'fixed line', full: 'fixed line',
    anyone: 'fixed line', kill: 'fixed line', revive: 'fixed line',
    talk: 'spoken'
  };
  function kindWords(kind) {
    return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(KIND_WORDS, kind) ? KIND_WORDS[kind] : '';
  }

  // The entries of log, newest first (by at), at most max (14, as many as the hub keeps):
  // [{who, to, text, age, kind, tag, color}].
  function journal(hubState, max) {
    if (!goodState(hubState)) return [];
    var cap = whole(max) ? max : 14;
    var organs = hubState.organs, chain = hubState.chain, now = hubState.serverNow;
    var list = [];
    for (var i = 0; i < hubState.log.length; i++) {
      var e = hubState.log[i];
      if (isObj(e) && typeof e.text === 'string') list.push({ e: e, i: i });
    }
    // newest first; the same at (or none): the later in the log first, as the hub appends
    list.sort(function (a, b) {
      var x = typeof a.e.at === 'number' && isFinite(a.e.at) ? a.e.at : -Infinity;
      var y = typeof b.e.at === 'number' && isFinite(b.e.at) ? b.e.at : -Infinity;
      return x !== y ? (y > x ? 1 : -1) : b.i - a.i;
    });
    var out = [];
    for (var k = 0; k < list.length && out.length < cap; k++) {
      var en = list[k].e;
      var from = en.from;
      var kind = str(en.kind);
      var o = organNamed(organs, from);
      var who = o ? organLabel(organs, from) : (from === null || from === undefined || from === '') ? 'the box' : String(from);
      var to = '';
      var at = chain.indexOf(from);
      if (kind === 'note' && typeof from === 'string' && at >= 0 && at < chain.length - 1 && typeof chain[at + 1] === 'string') {
        to = organLabel(organs, chain[at + 1]);
      }
      var age = typeof now === 'number' && typeof en.at === 'number' ? ageWords(now - en.at) : '';
      out.push({ who: who, to: to, text: en.text, age: age, kind: kind, tag: kindWords(kind), color: o ? color(o.color) : null });
    }
    return out;
  }

  // {pct, words}: the spring as a whole percent, 0 to 100. Not a good state: null.
  function spring(hubState) {
    if (!goodState(hubState)) return null;
    var pct = Math.round(hubState.spring * 100);
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    return { pct: pct, words: hubState.spring <= 0 ? 'The spring is still.' : 'Spring ' + pct + '%' };
  }

  function played(hubState) {
    if (!goodState(hubState) || !whole(hubState.plays)) return '';
    var n = hubState.plays;
    return 'Played ' + n + (n === 1 ? ' time' : ' times') + ' since the hub last started.';
  }

  // The organs with alive === true, in chain order: {names, words, none}. Not a good state: null.
  function awake(hubState) {
    if (!goodState(hubState)) return null;
    var names = [];
    var seen = {};
    function add(name) {
      var o = organNamed(hubState.organs, name);
      if (o && o.alive === true && !seen['k' + name]) { seen['k' + name] = true; names.push(name); }
    }
    for (var i = 0; i < hubState.chain.length; i++) add(hubState.chain[i]);
    // an awake organ the chain does not name still counts, after the others
    for (var j = 0; j < hubState.organs.length; j++) if (isObj(hubState.organs[j])) add(hubState.organs[j].organ);
    if (!names.length) return { names: names, words: 'All seven are asleep.', none: true };
    return { names: names, words: 'Awake now: ' + names.join(', ') + ' (' + names.length + ' of ' + hubState.organs.length + ')', none: false };
  }

  // One {who, doing, plan} for each board that is building, has a concert part or has a running job.
  // jobRow: a good job answer or its boards array; anything else gives null.
  function jobLines(jobRow) {
    if (!goodRow(jobRow)) return null;
    var row = Array.isArray(jobRow) ? jobRow : jobRow.boards;
    var out = [];
    for (var n = 1; n <= 7; n++) {
      var jb = byBoard(row, n);
      if (!jb) continue;
      var job = isObj(jb.job) ? jb.job : null;
      var busy = jb.building === true || (typeof jb.concert === 'string' && jb.concert !== '') || (job && job.state === 'running');
      if (!busy) continue;
      var organ = str(jb.organ);
      out.push({ who: 'G' + n + (organ ? ' ' + organ : ''), doing: jobWords(jb), plan: job && typeof job.plan === 'string' ? job.plan : '' });
    }
    return out;
  }

  // ---- R13: board 7's camera ----
  var FRAME_URL = '/ears/api/job/frame';   // the wizard's own camera route, and no other
  var FRONT_URL = '/front.json';           // the switch: "camera": false keeps the block hidden
  var CAM_FOR = 120000;     // the camera runs for 2 minutes after a press
  var CAM_NEXT = 1000;      // the next picture is asked 1 s after each answer
  var CAM_RETRY = 2000;     // after a failure that is not 401 or 403
  var CAM_STILL = 5000;     // the same picture for 5 s or more is called still

  function isBytes(x) { return Object.prototype.toString.call(x) === '[object Uint8Array]'; }

  // True when a and b are Uint8Arrays of the same length with the same bytes.
  function sameBytes(a, b) {
    if (!isBytes(a) || !isBytes(b) || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // The camera's words, from {state, stillMs}.
  function camWords(c) {
    var state = isObj(c) ? c.state : null;
    if (state === 'first') return "The camera's latest picture.";
    if (state === 'live') return 'Live.';
    if (state === 'still') {
      var ms = c.stillMs;
      if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return '';
      return 'No new picture for ' + Math.floor(ms / 1000) + ' s.';
    }
    if (state === 'closed') return 'The camera is not open to visitors.';
    if (state === 'none') return 'No camera frame right now.';
    if (state === 'stopped') return 'The camera stopped after 2 minutes.';
    return '';
  }

  function mount(env) {
    var doc = env && env.document;
    if (!doc || typeof doc.getElementById !== 'function') return null;
    var now = env.now;
    var boardsEl = doc.getElementById('boards');
    var wiz = doc.getElementById('wiz');
    var wizBox = wiz && wiz.parentNode && typeof wiz.parentNode.replaceChildren === 'function' ? wiz.parentNode : null;
    var el = {};
    var ids = ['hubmsg', 'spring', 'springbar', 'played', 'awake', 'journal', 'jobs'];
    for (var d = 0; d < ids.length; d++) el[ids[d]] = doc.getElementById(ids[d]);

    var st = {
      state: null, stateAt: 0, stateBusy: false, stateSeen: false,
      row: null, job: 'unknown', closedAt: 0, jobBusy: false,
      wizShown: 'link', awakeShown: null
    };

    function hidden() { return !!doc.hidden; }

    function get(url) {
      try { return Promise.resolve(env.fetch(url, { cache: 'no-store' })); }
      catch (e) { return Promise.reject(e); }
    }

    function freshState() {
      return st.state && now() - st.stateAt <= FRESH_FOR ? st.state : null;
    }

    function span(cls, text) {
      var s = doc.createElement('span');
      s.className = cls;
      s.textContent = text;
      return s;
    }

    function drawBoards() {
      if (!boardsEl) return;
      var list = tiles(st.row, freshState());
      var els = [];
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        var d = doc.createElement('div');
        d.className = 'tile';
        if (t.color) d.style.borderTopColor = t.color;
        var kids = [span('lab', t.label), span('org', t.organ),
          span(t.truth === 'real' ? 'truth real' : 'truth', t.truth), span('job', t.job)];
        if (t.lamp === false) kids.push(span('nolamp', 'no lamp'));
        d.replaceChildren.apply(d, kids);
        els.push(d);
      }
      boardsEl.replaceChildren.apply(boardsEl, els);
    }

    // The link stays the same element, so it keeps its focus while the route keeps answering.
    function drawWiz() {
      if (!wizBox) return;
      var want = st.job === 'closed' ? 'closed' : st.job === 'down' ? 'down' : 'link';
      if (want === st.wizShown) return;
      st.wizShown = want;
      if (want === 'link') { wizBox.replaceChildren(wiz); return; }
      var p = doc.createElement('span');
      p.className = 'wizmsg';
      p.textContent = want === 'closed' ? 'The wizard is closed to visitors right now.' : 'The wizard is not answering right now.';
      wizBox.replaceChildren(p);
    }

    function setText(e, text) { if (e) e.textContent = text; }

    // R12. Everything here comes from the last state answer (no older than 30 s) and the last job answer.
    function drawWork() {
      var s = freshState();
      var down = st.stateSeen && !s;
      if (el.hubmsg) {
        el.hubmsg.textContent = down ? 'The hub is not answering right now.' : '';
        el.hubmsg.hidden = !down;
      }
      var sp = s ? spring(s) : null;
      setText(el.spring, sp ? sp.words : '');
      if (el.springbar) el.springbar.style.width = (sp ? sp.pct : 0) + '%';
      setText(el.played, s ? played(s) : '');
      drawAwake(s ? awake(s) : null);
      drawJournal(s);
      drawJobs();
    }

    // Rebuilt only when its words change, so the link keeps its focus.
    function drawAwake(a) {
      if (!el.awake) return;
      var key = a ? a.words : '';
      if (key === st.awakeShown) return;
      st.awakeShown = key;
      if (!a) { el.awake.replaceChildren(); return; }
      if (!a.none) { el.awake.textContent = a.words; return; }
      var link = doc.createElement('a');
      link.setAttribute('href', '/serenade/');
      link.textContent = 'Wind the box';
      el.awake.replaceChildren(span('', a.words + ' '), link, span('', ' to wake them.'));
    }

    function drawJournal(s) {
      if (!el.journal) return;
      if (!s) { el.journal.replaceChildren(); return; }
      // everything the hub keeps (14), shown oldest first, as /serenade/ shows it
      var list = journal(s, 14).slice().reverse();
      if (!list.length) {
        var none = doc.createElement('li');
        none.className = 'empty';
        none.textContent = 'Nothing written since the hub last started.';
        el.journal.replaceChildren(none);
        return;
      }
      var items = [];
      for (var i = 0; i < list.length; i++) {
        var en = list[i];
        var li = doc.createElement('li');
        if (en.tag === 'fixed line') li.className = 'dim';
        var head = doc.createElement('span');
        head.className = 'head';
        var who = span('who', en.who);
        if (en.color && COLOR.test(en.color)) who.style.color = en.color;
        var parts = [who];
        if (en.to) parts.push(span('to', ' \u2192 ' + en.to));
        if (en.tag) parts.push(span('kind', ' \u00b7 ' + en.tag));
        if (en.age) parts.push(span('age', ' \u00b7 ' + en.age));
        head.replaceChildren.apply(head, parts);
        li.replaceChildren(head, span('text', en.text));
        items.push(li);
      }
      el.journal.replaceChildren.apply(el.journal, items);
    }

    function drawJobs() {
      if (!el.jobs) return;
      if (st.job === 'unknown') return;
      var lines = st.job === 'ok' ? jobLines(st.row) : null;
      var items = [];
      if (!lines) {
        var li = doc.createElement('li');
        li.textContent = 'Jobs are not known right now.';
        items.push(li);
      } else if (!lines.length) {
        var nl = doc.createElement('li');
        nl.textContent = 'No board has a job right now.';
        items.push(nl);
      } else {
        for (var i = 0; i < lines.length; i++) {
          var it = doc.createElement('li');
          var kids = [span('doing', lines[i].who + ': ' + lines[i].doing + '.')];
          if (lines[i].plan) kids.push(span('plan', lines[i].plan));
          it.replaceChildren.apply(it, kids);
          items.push(it);
        }
      }
      el.jobs.replaceChildren.apply(el.jobs, items);
    }

    function draw() { drawBoards(); drawWiz(); drawWork(); }

    function pollState() {
      if (hidden() || st.stateBusy) return;
      st.stateBusy = true;
      get(STATE_URL).then(function (r) {
        if (!r || !r.ok) throw new Error('state ' + (r && r.status));
        return r.json();
      }).then(function (s) {
        if (goodState(s)) { st.state = s; st.stateAt = now(); } else st.state = null;
      }, function () { st.state = null; }).then(function () {
        st.stateBusy = false;
        st.stateSeen = true;
        draw();
      });
    }

    function pollJob() {
      if (hidden() || st.jobBusy) return;
      if (st.job === 'closed' && now() - st.closedAt < CLOSED_EVERY) return;
      st.jobBusy = true;
      get(JOB_URL).then(function (r) {
        if (r && (r.status === 401 || r.status === 403)) { st.job = 'closed'; st.closedAt = now(); st.row = null; return; }
        if (!r || !r.ok) throw new Error('jobs ' + (r && r.status));
        return r.json().then(function (j) {
          if (goodRow(j)) { st.row = j.boards; st.job = 'ok'; } else { st.row = null; st.job = 'down'; }
        });
      }).then(null, function () { st.row = null; st.job = 'down'; }).then(function () {
        st.jobBusy = false;
        draw();
      });
    }

    // ---- R13: the camera. Nothing is asked from the camera route before a press. ----
    var cam = {
      btn: doc.getElementById('camBtn'), hide: doc.getElementById('camHide'), box: doc.getElementById('camBox'),
      el: doc.getElementById('cam'), msg: doc.getElementById('camMsg'),
      allowed: false, switchAsked: false,
      on: false, gen: 0, until: 0, busy: false, again: false, waiting: false,
      timer: null, endTimer: null, img: null, url: null, last: null, lastNewAt: 0
    };
    var camReady = !!(cam.btn && cam.box && typeof cam.btn.addEventListener === 'function');

    function camSay(state, stillMs) { setText(cam.msg, camWords({ state: state, stillMs: stillMs })); }

    function camClear(t) {
      if (t !== null && t !== undefined && typeof env.clearTimeout === 'function') env.clearTimeout(t);
      return null;
    }

    // One picture at a time: remove it and give its object URL back.
    function camDrop() {
      if (cam.el && typeof cam.el.replaceChildren === 'function') cam.el.replaceChildren();
      cam.img = null;
      if (cam.url !== null && env.URL && typeof env.URL.revokeObjectURL === 'function') env.URL.revokeObjectURL(cam.url);
      cam.url = null;
      cam.last = null;
    }

    function camStop(state) {
      cam.gen++;
      cam.on = false;
      cam.waiting = false;
      cam.again = false;
      cam.timer = camClear(cam.timer);
      cam.endTimer = camClear(cam.endTimer);
      camDrop();
      if (cam.hide) cam.hide.hidden = true;
      cam.btn.hidden = false;
      if (state === 'stopped') cam.btn.textContent = 'Show it again';
      camSay(state);
    }

    function camLater(ms) {
      cam.timer = camClear(cam.timer);
      cam.timer = env.setTimeout(function () { cam.timer = null; camAsk(); }, ms);
    }

    function camShow(bytes) {
      var t = now();
      if (cam.last && sameBytes(cam.last, bytes)) {
        if (t - cam.lastNewAt >= CAM_STILL) camSay('still', t - cam.lastNewAt);
        return;
      }
      var first = !cam.last;
      var url = env.URL.createObjectURL(new env.Blob([bytes], { type: 'image/jpeg' }));
      if (!cam.img) {
        cam.img = doc.createElement('img');
        cam.img.alt = "Board 7's camera";
        if (cam.el) cam.el.replaceChildren(cam.img);
      }
      cam.img.src = url;
      if (cam.url !== null) env.URL.revokeObjectURL(cam.url);
      cam.url = url;
      cam.last = bytes;
      cam.lastNewAt = t;
      camSay(first ? 'first' : 'live');
    }

    function camAsk() {
      if (!cam.on) return;
      if (now() >= cam.until) { camStop('stopped'); return; }
      if (hidden()) { cam.waiting = true; return; }
      if (cam.busy) { cam.again = true; return; }   // never two at once
      cam.busy = true;
      var g = cam.gen;
      var closed = false;
      get(FRAME_URL).then(function (r) {
        if (g !== cam.gen) return;
        if (r && (r.status === 401 || r.status === 403)) { closed = true; return; }
        if (!r || !r.ok || typeof r.arrayBuffer !== 'function') throw new Error('frame ' + (r && r.status));
        return r.arrayBuffer().then(function (buf) {
          if (g !== cam.gen) return;
          var bytes = new Uint8Array(buf);
          if (!bytes.length) throw new Error('empty frame');
          camShow(bytes);
        });
      }).then(function () {
        cam.busy = false;
        if (g !== cam.gen) { if (cam.again) { cam.again = false; camAsk(); } return; }
        if (closed) { camStop('closed'); return; }
        camLater(CAM_NEXT);
      }, function () {
        cam.busy = false;
        if (g !== cam.gen) { if (cam.again) { cam.again = false; camAsk(); } return; }
        camDrop();
        camSay('none');
        camLater(CAM_RETRY);
      });
    }

    function camStart() {
      if (!cam.allowed || cam.on) return;
      cam.gen++;
      cam.on = true;
      cam.until = now() + CAM_FOR;
      cam.again = false;
      cam.waiting = false;
      camDrop();
      setText(cam.msg, '');
      cam.btn.hidden = true;
      if (cam.hide) cam.hide.hidden = false;
      cam.endTimer = env.setTimeout(function () { cam.endTimer = null; if (cam.on) camStop('stopped'); }, CAM_FOR);
      camAsk();
    }

    // The switch without code: the block shows only when /front.json answers and does not say "camera": false.
    function camSwitch() {
      if (!camReady || cam.switchAsked || hidden()) return;
      cam.switchAsked = true;
      get(FRONT_URL).then(function (r) {
        if (!r || !r.ok) throw new Error('front.json ' + (r && r.status));
        return r.json();
      }).then(function (c) {
        if (isObj(c) && c.camera !== false) { cam.allowed = true; cam.box.hidden = false; }
      }, function () {});
    }

    if (camReady) {
      cam.btn.addEventListener('click', camStart);
      if (cam.hide && typeof cam.hide.addEventListener === 'function') {
        cam.hide.addEventListener('click', function () { if (cam.on) camStop(''); });
      }
    }

    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', function () {
        if (!hidden()) {
          pollState(); pollJob(); camSwitch();
          if (cam.on && cam.waiting) { cam.waiting = false; camAsk(); }
        }
      });
    }
    env.setInterval(pollState, STATE_EVERY);
    env.setInterval(pollJob, JOB_EVERY);
    pollState();
    pollJob();
    camSwitch();
    return { draw: draw };
  }

  root.FrontLive = {
    goodState: goodState, goodRow: goodRow, truthOf: truthOf, jobWords: jobWords, tiles: tiles,
    ageWords: ageWords, kindWords: kindWords, journal: journal, spring: spring, played: played, awake: awake, jobLines: jobLines,
    sameBytes: sameBytes, camWords: camWords,
    mount: mount
  };

  if (typeof document !== 'undefined' && document) {
    mount({
      document: document,
      fetch: function (u, o) { return root.fetch(u, o); },
      setTimeout: function (f, ms) { return root.setTimeout(f, ms); },
      clearTimeout: function (id) { return root.clearTimeout(id); },
      setInterval: function (f, ms) { return root.setInterval(f, ms); },
      URL: root.URL,
      Blob: root.Blob,
      now: function () { return Date.now(); }
    });
  }
})();
