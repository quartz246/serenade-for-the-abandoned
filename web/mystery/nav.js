// Floating "Serenade" home pill with the six front-door links. Fixed position: never shifts a page's layout.
(function () {
  'use strict';
  if (/[?&](film|kiosk)=1(&|$)/.test(location.search)) return;
  if (document.getElementById('serenade-nav')) return;
  var links = [
    ['Wind the box', '/serenade/'], ['Old boards, new jobs', '/kit/'], ['Build one', '/build/'],
    ['Hear them', '/play/'], ['How Kiro runs it', '/kiro/'], ['Source code', 'https://github.com/quartz246/serenade-for-the-abandoned']
  ];
  var css = '@font-face{font-family:"VT323";src:url(/fonts/vt323.woff2) format("woff2");font-display:swap}' +
    '#serenade-nav{position:fixed;left:10px;bottom:10px;z-index:2147483000;font:16px/1.3 system-ui,sans-serif;color:#efe6d8;margin:0;padding:0}' +
    '#serenade-nav *{box-sizing:border-box}' +
    '#serenade-nav button{font:20px/1 "VT323",ui-monospace,monospace;color:#e8c27a;background:#13110d;border:1px solid #e8c27a;padding:6px 12px;cursor:pointer;margin:0;border-radius:0}' +
    '#serenade-nav ul{position:absolute;left:0;bottom:calc(100% + 6px);margin:0;padding:6px;list-style:none;background:#13110d;border:1px solid #2a231b;width:240px;max-width:calc(100vw - 20px)}' +
    '#serenade-nav ul[hidden]{display:none}' +
    '#serenade-nav li{margin:0;padding:0}' +
    '#serenade-nav a,#serenade-nav span{display:block;padding:9px 10px;color:#efe6d8;text-decoration:none;font-size:15px}' +
    '#serenade-nav span{color:#9c8f7c}' +
    '#serenade-nav a:hover{color:#e8c27a;background:#1b1812}' +
    '#serenade-nav button:focus-visible,#serenade-nav a:focus-visible{outline:3px solid #e8c27a;outline-offset:2px}';
  var style = document.createElement('style'); style.textContent = css;
  var box = document.createElement('div'); box.id = 'serenade-nav';
  var btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Second Shift';
  btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'serenade-nav-menu');
  var ul = document.createElement('ul'); ul.id = 'serenade-nav-menu'; ul.hidden = true;
  var items = links.map(function (l) {
    var li = document.createElement('li'), el;
    if (l[1]) { el = document.createElement('a'); el.href = l[1]; } else el = document.createElement('span');
    el.textContent = l[0]; li.appendChild(el); ul.appendChild(li); return el;
  });
  var home = document.createElement('li'), ha = document.createElement('a'); ha.href = '/'; ha.textContent = 'Front door'; home.appendChild(ha); ul.insertBefore(home, ul.firstChild);
  function set(open) { ul.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  btn.addEventListener('click', function () { set(ul.hidden); });
  document.addEventListener('click', function (e) { if (!box.contains(e.target)) set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !ul.hidden) { set(false); btn.focus(); } });
  box.appendChild(ul); box.appendChild(btn);
  function mount() {
    document.head.appendChild(style); document.body.appendChild(box);
    fetch('/front.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (c) {
      if (!c || typeof c.repo !== 'string' || !/^https?:\/\//.test(c.repo)) return;
      var old = items[items.length - 1], a = document.createElement('a');
      a.href = c.repo; a.textContent = 'Source code'; old.parentNode.replaceChild(a, old);
    }).catch(function () {});
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
