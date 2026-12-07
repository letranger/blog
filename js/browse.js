/* 瀏覽頁（browse.html）：同一批文章卡片的三種看法
   — 堆疊：時間軸由上往下，一年（或一個月）一列，那段時間的文章疊成一排；點左邊的標籤就走進那一疊
   — 攤平：全部變成一面縮圖牆；剩下的篇數少時卡片自動變大
   — 左邊的分類與關鍵字會跟著目前看到的文章變動，點了就是篩選；上面可以搜尋
   卡片本身由 build.el 產生，這裡只負責排列與篩選。 */
(function () {
  'use strict';
  var stage = document.getElementById('br-stage');
  if (!stage) return;
  var side = document.getElementById('br-side');
  var crumbs = document.getElementById('br-crumbs');
  var pop = document.getElementById('br-pop');
  var input = document.getElementById('br-q');
  var viewButtons = document.querySelectorAll('.br-views button');
  var narrow = window.matchMedia('(max-width: 820px)');
  var canHover = window.matchMedia('(hover: hover)').matches;

  var TAG_LIMIT = 22;      // 關鍵字先列這麼多個，其餘按「更多」才展開
  var FEW = 40, SOME = 130; // 攤平時：40 篇以下用大卡片，130 篇以下用中卡片

  var cards = Array.prototype.map.call(stage.querySelectorAll('.pc'), function (el, i) {
    var d = el.dataset.d || '';
    var ok = /^\d{4}-\d{2}/.test(d);
    var tags = el.dataset.t ? el.dataset.t.split('|') : [];
    var title = el.querySelector('.pc-cap b').textContent;
    return {
      el: el, i: i, date: d, title: title,
      y: ok ? d.slice(0, 4) : '日期不明',
      m: ok ? d.slice(0, 7) : '',
      cat: el.dataset.c || '', tags: tags,
      hay: (title + ' ' + (el.dataset.c || '') + ' ' + tags.join(' ') + ' ' + d).toLowerCase()
    };
  });

  var state = { q: '', cat: '', tags: [], y: '', m: '', view: 'stacks', more: false };

  /* ---------- 網址 # 後面記住目前的篩選，方便分享與從文章頁的標籤連過來 ---------- */
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    state.q = ''; state.cat = ''; state.tags = []; state.y = ''; state.m = '';
    h.split('&').forEach(function (part) {
      var k = part.split('=')[0], v = part.slice(k.length + 1);
      try { v = decodeURIComponent(v); } catch (e) { return; }
      if (!v) return;
      if (k === 'tag') state.tags.push(v);
      else if (k === 'cat') state.cat = v;
      else if (k === 'q') state.q = v;
      else if (k === 'y' && /^\d{4}$/.test(v)) state.y = v;
      else if (k === 'm' && /^\d{4}-\d{2}$/.test(v)) { state.m = v; state.y = v.slice(0, 4); }
      else if (k === 'view' && (v === 'wall' || v === 'stacks')) state.view = v;
    });
    input.value = state.q;
  }
  function writeHash() {
    var parts = [];
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.cat) parts.push('cat=' + encodeURIComponent(state.cat));
    state.tags.forEach(function (t) { parts.push('tag=' + encodeURIComponent(t)); });
    if (state.m) parts.push('m=' + state.m);
    else if (state.y) parts.push('y=' + state.y);
    if (state.view === 'wall') parts.push('view=wall');
    var url = location.pathname + location.search + (parts.length ? '#' + parts.join('&') : '');
    try { history.replaceState(null, '', url); } catch (e) { /* file:// 有些瀏覽器不給改，沒關係 */ }
  }

  /* ---------- 篩選 ---------- */
  function words() {
    return state.q.toLowerCase().split(/\s+/).filter(Boolean);
  }
  function matches(c, ws) {
    if (state.cat && c.cat !== state.cat) return false;
    if (state.m ? c.m !== state.m : (state.y && c.y !== state.y)) return false;
    for (var i = 0; i < state.tags.length; i++) if (c.tags.indexOf(state.tags[i]) < 0) return false;
    if (ws.length) {
      var text = window.BLOG_TEXT && window.BLOG_TEXT[c.i];
      if (text && !c.full) c.full = c.hay + ' ' + text.toLowerCase();
      var hay = c.full || c.hay;
      for (var j = 0; j < ws.length; j++) if (hay.indexOf(ws[j]) < 0) return false;
    }
    return true;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function monthLabel(m) { return parseInt(m.slice(5), 10) + ' 月'; }

  /* ---------- 畫面 ---------- */
  function render() {
    hidePop();
    var ws = words();
    var list = cards.filter(function (c) { return matches(c, ws); });
    // 走進某個月、或剩下沒幾篇時，堆疊沒有意義，直接攤平
    var view = (narrow.matches || state.view === 'wall' || state.m || list.length <= 12) ? 'wall' : 'stacks';

    stage.textContent = '';
    stage.style.removeProperty('--cw');
    if (!list.length) {
      stage.className = 'br-stage empty';
      stage.appendChild(el('p', 'br-none', '沒有符合的文章。'));
    } else if (view === 'stacks') {
      renderStacks(list);
    } else {
      stage.className = 'br-stage wall ' + (list.length <= FEW ? 'few' : list.length <= SOME ? 'some' : 'many');
      list.forEach(function (c) { c.el.style.removeProperty('--i'); stage.appendChild(c.el); });
    }
    viewButtons.forEach(function (b) {
      b.classList.toggle('on', b.dataset.v === view);
      b.setAttribute('aria-pressed', b.dataset.v === view ? 'true' : 'false');
    });
    renderSide(list);
    renderCrumbs(list);
    writeHash();
  }

  function renderStacks(list) {
    var byMonth = !!state.y;
    var groups = {}, keys = [];
    list.forEach(function (c) {
      var k = byMonth ? c.m : c.y;
      if (!groups[k]) { groups[k] = []; keys.push(k); }
      groups[k].push(c);
    });
    keys.sort().reverse();                         // 時間軸是直的：由上到下，新 → 舊
    var cw = 104, labelW = 78;                     // 卡片寬、左邊時間標籤那一欄的寬（和 blog.css 對應）
    var room = (stage.clientWidth || 900) - labelW - cw;
    stage.className = 'br-stage stacks';
    stage.style.setProperty('--cw', cw + 'px');
    keys.forEach(function (k) {
      var stack = el('div', 'stack');
      var pile = el('div', 'stack-cards');
      groups[k].forEach(function (c, i) {          // 每疊最前面是那段時間最新的一篇
        c.el.style.setProperty('--i', i);
        pile.appendChild(c.el);
      });
      var label = el('button', 'stack-label');
      label.type = 'button';
      label.appendChild(el('b', null, byMonth ? monthLabel(k) : k));
      label.appendChild(el('span', null, groups[k].length + ' 篇'));
      label.title = '只看' + (byMonth ? k.slice(0, 4) + ' 年 ' + monthLabel(k) : k + ' 年') + '的文章';
      label.addEventListener('click', function () {
        if (byMonth) state.m = k; else if (/^\d{4}$/.test(k)) state.y = k;
        render();
      });
      // 一疊往右攤開：篇數少就鬆一點，多就疊緊一點，剛好排滿一列
      var n = groups[k].length;
      pile.style.setProperty('--dx', (n > 1 ? Math.max(6, Math.min(cw * 0.58, room / (n - 1))) : 0) + 'px');
      stack.appendChild(label);
      stack.appendChild(pile);
      stage.appendChild(stack);
    });
  }

  function count(list, pick) {
    var n = {};
    list.forEach(function (c) {
      [].concat(pick(c)).forEach(function (k) { if (k) n[k] = (n[k] || 0) + 1; });
    });
    return Object.keys(n).map(function (k) { return [k, n[k]]; })
      .sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'); });
  }

  function sideItem(name, n, on, toggle) {
    var b = el('button', on ? 'on' : null);
    b.type = 'button';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.appendChild(el('span', 'k', name));
    b.appendChild(el('span', 'n', n));
    b.addEventListener('click', function () { toggle(); render(); });
    return b;
  }

  function renderSide(list) {
    side.textContent = '';
    side.appendChild(el('h3', null, '分類'));
    count(list, function (c) { return c.cat; }).forEach(function (x) {
      side.appendChild(sideItem(x[0], x[1], state.cat === x[0], function () {
        state.cat = state.cat === x[0] ? '' : x[0];
      }));
    });
    var tags = count(list, function (c) { return c.tags; });
    if (!tags.length) return;
    side.appendChild(el('h3', null, '關鍵字'));
    // 已經選的排最前面，其餘依目前這批文章裡出現的次數
    tags.sort(function (a, b) {
      return (state.tags.indexOf(b[0]) >= 0) - (state.tags.indexOf(a[0]) >= 0);
    });
    var shown = state.more ? tags : tags.slice(0, Math.max(TAG_LIMIT, state.tags.length));
    shown.forEach(function (x) {
      var on = state.tags.indexOf(x[0]) >= 0;
      side.appendChild(sideItem(x[0], x[1], on, function () {
        if (on) state.tags = state.tags.filter(function (t) { return t !== x[0]; });
        else state.tags.push(x[0]);
      }));
    });
    if (tags.length > shown.length || state.more) {
      var more = el('button', 'more', state.more ? '收起' : '更多（' + (tags.length - shown.length) + '）');
      more.type = 'button';
      more.addEventListener('click', function () { state.more = !state.more; renderSide(list); });
      side.appendChild(more);
    }
  }

  function chip(text, clear) {
    var b = el('button', 'chip', text + ' ×');
    b.type = 'button';
    b.title = '取消這個條件';
    b.addEventListener('click', function () { clear(); render(); });
    return b;
  }

  function renderCrumbs(list) {
    crumbs.textContent = '';
    var filtered = state.q || state.cat || state.tags.length || state.y;
    crumbs.appendChild(el('span', 'br-count',
      filtered ? list.length + ' / ' + cards.length + ' 篇' : '全部 ' + cards.length + ' 篇'));
    if (state.y) crumbs.appendChild(chip(state.y + ' 年', function () { state.y = ''; state.m = ''; }));
    if (state.m) crumbs.appendChild(chip(monthLabel(state.m), function () { state.m = ''; }));
    if (state.cat) crumbs.appendChild(chip(state.cat, function () { state.cat = ''; }));
    state.tags.forEach(function (t) {
      crumbs.appendChild(chip('#' + t, function () {
        state.tags = state.tags.filter(function (x) { return x !== t; });
      }));
    });
    if (state.q) crumbs.appendChild(chip('「' + state.q + '」', function () { state.q = ''; input.value = ''; }));
    if (filtered) {
      var all = el('button', 'br-all', '看全部');
      all.type = 'button';
      all.addEventListener('click', function () {
        state.q = ''; state.cat = ''; state.tags = []; state.y = ''; state.m = ''; input.value = '';
        render();
      });
      crumbs.appendChild(all);
    }
  }

  /* ---------- 滑過卡片：放大預覽 ---------- */
  function hidePop() { pop.hidden = true; }
  function showPop(c) {
    pop.textContent = '';
    var img = c.el.querySelector('img');
    if (img) {
      var big = el('img');
      big.src = img.currentSrc || img.src;
      big.alt = '';
      pop.appendChild(big);
    }
    pop.appendChild(el('b', null, c.title));
    pop.appendChild(el('i', null, c.date + ' · ' + c.cat));
    if (c.el.dataset.x) pop.appendChild(el('span', null, c.el.dataset.x));
    pop.hidden = false;
    var r = c.el.getBoundingClientRect();
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var x = Math.min(Math.max(r.left + r.width / 2 - pw / 2, 76), window.innerWidth - pw - 8);
    var y = r.top - ph - 10;
    if (y < 8) y = Math.min(r.bottom + 10, window.innerHeight - ph - 8);
    pop.style.left = Math.max(8, x) + 'px';
    pop.style.top = Math.max(8, y) + 'px';
  }
  function cardOf(node) {
    var a = node && node.closest ? node.closest('.pc') : null;
    if (!a) return null;
    for (var i = 0; i < cards.length; i++) if (cards[i].el === a) return cards[i];
    return null;
  }
  if (canHover) {
    stage.addEventListener('mouseover', function (e) {
      var c = cardOf(e.target);
      if (c) showPop(c); else hidePop();
    });
    stage.addEventListener('mouseleave', hidePop);
    window.addEventListener('scroll', hidePop, { passive: true });
  }
  /* 單張卡片的立體效果：滑鼠在卡片上移動時，卡片浮起來並朝游標的方向傾斜 */
  var tilted = null;
  function untilt() {
    if (tilted) { tilted.classList.remove('tilt'); tilted = null; }
  }
  if (canHover && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stage.addEventListener('mousemove', function (e) {
      var a = e.target.closest ? e.target.closest('.pc') : null;
      if (a !== tilted) { untilt(); tilted = a; if (a) a.classList.add('tilt'); }
      if (!a) return;
      var r = a.getBoundingClientRect();
      var px = Math.max(-1, Math.min(1, (e.clientX - r.left) / r.width * 2 - 1));
      var py = Math.max(-1, Math.min(1, (e.clientY - r.top) / r.height * 2 - 1));
      a.style.setProperty('--ry', (px * 16).toFixed(1) + 'deg');
      a.style.setProperty('--rx', (-py * 14).toFixed(1) + 'deg');
      a.style.setProperty('--gx', ((px + 1) * 50).toFixed(0) + '%');   // 反光跟著游標走
      a.style.setProperty('--gy', ((py + 1) * 50).toFixed(0) + '%');
    });
    stage.addEventListener('mouseleave', untilt);
  }

  stage.addEventListener('focusin', function (e) { var c = cardOf(e.target); if (c) showPop(c); });
  stage.addEventListener('focusout', hidePop);

  /* ---------- 事件 ---------- */
  var timer;
  input.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { state.q = input.value.trim(); render(); }, 120);
  });
  viewButtons.forEach(function (b) {
    b.addEventListener('click', function () {
      state.view = b.dataset.v;
      if (state.view === 'stacks' && state.m) state.m = '';   // 從某個月退回那一年的堆疊
      render();
    });
  });
  window.addEventListener('hashchange', function () { readHash(); render(); });
  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 150);
  });

  document.documentElement.classList.add('br-js');
  readHash();
  render();
})();
