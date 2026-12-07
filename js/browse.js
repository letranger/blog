/* 瀏覽頁（browse.html）：同一批文章卡片的三種看法
   — 堆疊：時間軸由上往下，一年（或一個月）一列，那段時間的文章疊成一排；點左邊的標籤就走進那一疊
   — 攤平：全部變成一面縮圖牆；剩下的篇數少時卡片自動變大
   — 左邊的分類與關鍵字會跟著目前看到的文章變動，點了就是篩選；上面可以搜尋
   卡片本身由 build.el 產生，這裡只負責排列與篩選。
   分類頁（categories.html）也用這支程式：固定攤平，點分類按鈕時不符合的卡片褪色消失、留下的重新排列並變大。 */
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
  // 分類頁（categories.html）用同一套卡片與程式，只是固定攤平、上面一排分類按鈕
  var catMode = document.getElementById('br').dataset.mode === 'cat';
  var pills = document.querySelectorAll('#br-cats a');
  var canAnimate = !!stage.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var renderToken = 0;
  // 篩選動畫的長度（毫秒）：不符合的褪色消失、留下的滑到新位置並變大、回來的淡入
  var OUT_MS = 800, MOVE_MS = 1000, IN_MS = 800;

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
    magnified.forEach(function (e) { e.style.transform = ''; e.style.zIndex = ''; });
    magnified = [];
    centers = null;
    var ws = words();
    var list = cards.filter(function (c) { return matches(c, ws); });
    // 走進某個月、或剩下沒幾篇時，堆疊沒有意義，直接攤平
    var view = (catMode || narrow.matches || state.view === 'wall' || state.m || list.length <= 12) ? 'wall' : 'stacks';
    var token = ++renderToken;

    pills.forEach(function (a) { a.classList.toggle('on', (a.dataset.c || '') === state.cat); });
    viewButtons.forEach(function (b) {
      b.classList.toggle('on', b.dataset.v === view);
      b.setAttribute('aria-pressed', b.dataset.v === view ? 'true' : 'false');
    });
    writeHash();

    // 攤平 → 攤平：先讓不符合的卡片褪色、縮小、消失，留下的再滑到新位置並變大
    var flip = canAnimate && view === 'wall' && list.length > 0 && stage.classList.contains('wall') &&
               stage.classList.contains('ready');
    if (flip) {
      var keep = list.map(function (c) { return c.el; });
      var leaving = Array.prototype.filter.call(stage.querySelectorAll('.pc'), function (a) {
        return keep.indexOf(a) < 0;
      });
      if (leaving.length) {
        leaving.forEach(function (a) {
          a.animate([{ opacity: 1, transform: 'scale(1)', filter: 'saturate(1)' },
                     { opacity: .35, transform: 'scale(.92)', filter: 'saturate(0)', offset: .45 },
                     { opacity: 0, transform: 'scale(.5)', filter: 'saturate(0)' }],
                    { duration: OUT_MS, easing: 'ease-in', fill: 'forwards' });
        });
        setTimeout(function () { if (token === renderToken) commit(list, view, true); }, OUT_MS);
        return;
      }
    }
    commit(list, view, flip);
  }

  function commit(list, view, flip) {
    var first = null;
    if (flip) {
      first = new Map();
      stage.querySelectorAll('.pc').forEach(function (a) { first.set(a, a.getBoundingClientRect()); });
    }
    cards.forEach(function (c) {
      if (c.el.getAnimations) c.el.getAnimations().forEach(function (an) { an.cancel(); });
    });

    stage.textContent = '';
    stage.style.removeProperty('--cw');
    if (!list.length) {
      stage.className = 'br-stage empty';
      stage.appendChild(el('p', 'br-none', '沒有符合的文章。'));
    } else if (view === 'stacks') {
      renderStacks(list);
    } else {
      var size = list.length <= FEW ? 'few' : list.length <= SOME ? 'some' : 'many';
      if (catMode && state.cat && size === 'many') size = 'some';   // 分類頁：選了分類，縮圖一定變大
      stage.className = 'br-stage wall ready ' + size;
      list.forEach(function (c) { c.el.style.removeProperty('--i'); stage.appendChild(c.el); });
    }
    renderSide(list);
    renderCrumbs(list);

    if (flip) {
      var vh = window.innerHeight;
      list.forEach(function (c) {
        var r1 = c.el.getBoundingClientRect(), r0 = first.get(c.el);
        if (r1.top > vh + 200 && (!r0 || r0.top > vh + 200)) return;   // 畫面外的不必動
        if (r0) {
          c.el.animate([{ transformOrigin: '0 0', transform: 'translate(' + (r0.left - r1.left) + 'px,' + (r0.top - r1.top) + 'px) scale(' + (r0.width / r1.width) + ')' },
                        { transformOrigin: '0 0', transform: 'none' }],
                       { duration: MOVE_MS, easing: 'cubic-bezier(.3,.7,.2,1)' });
        } else {
          c.el.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }],
                       { duration: IN_MS, easing: 'ease-out' });
        }
      });
    }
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
    var cw = 88, labelW = 78;                     // 卡片寬、左邊時間標籤那一欄的寬（和 blog.css 對應）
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
      pile._dx = n > 1 ? Math.max(6, Math.min(cw * 0.58, room / (n - 1))) : cw;
      pile._cards = groups[k];
      pile.style.setProperty('--dx', pile._dx + 'px');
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

  /* ---------- 滑過卡片：像 macOS Dock 那樣放大 ----------
     游標所在的那張最大，兩旁的依距離遞減；堆疊裡被放大的卡片會把鄰居往兩邊推開。
     堆疊時上方跳出一個小名牌（標題、日期），攤平時跳出含大圖與摘要的預覽。 */
  var DOCK_MAX = 2.1, DOCK_R = 95;     // 堆疊：最大倍率、影響範圍（像素）
  var WALL_R = 85;                     // 攤平：影響範圍
  var active = null;                   // 目前名牌／預覽對應的卡片
  var magnified = [];                  // 目前有被放大的卡片元素
  var centers = null;                  // 攤平時每張卡片的中心（頁面座標），第一次移動時量

  function hidePop() { pop.hidden = true; active = null; }
  function fillPop(c, small) {
    pop.textContent = '';
    pop.className = small ? 'br-pop label' : 'br-pop';
    var img = c.el.querySelector('img');
    if (img && !small) {
      var big = el('img');
      big.src = img.currentSrc || img.src;
      big.alt = '';
      pop.appendChild(big);
    }
    pop.appendChild(el('b', null, c.title));
    pop.appendChild(el('i', null, small ? c.date : c.date + ' · ' + c.cat));
    if (!small && c.el.dataset.x) pop.appendChild(el('span', null, c.el.dataset.x));
    pop.hidden = false;
  }
  function placePop(c) {
    var r = c.el.getBoundingClientRect();
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var x = Math.min(Math.max(r.left + r.width / 2 - pw / 2, 8), window.innerWidth - pw - 8);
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

  function calm() {                    // 游標離開：全部縮回原狀
    magnified.forEach(function (e) { e.style.transform = ''; e.style.zIndex = ''; });
    magnified = [];
    stage.classList.remove('dock');
  }
  function dockPile(pile, clientX) {
    var cs = pile._cards, n = cs.length, dx = pile._dx || 1;
    var x = clientX - pile.getBoundingClientRect().left;
    var s = [], left = [0], i;
    for (i = 0; i < n; i++) {          // 用每張露出來的那一條的位置算距離
      var d = ((i + 0.5) * dx - x) / DOCK_R;
      s[i] = 1 + (DOCK_MAX - 1) * Math.exp(-d * d);
    }
    // 鄰居被推開的距離只算一半倍率，整列才不會往兩邊衝出去太多
    var w = function (k) { return dx * (1 + (s[k] - 1) * 0.5); };
    for (i = 1; i < n; i++) left[i] = left[i - 1] + w(i - 1);
    // 游標底下的那一點放大前後要對在同一個位置，卡片才不會從游標底下跑掉
    var f = Math.max(0, Math.min(n - 1e-6, x / dx)), i0 = Math.floor(f);
    var off = x - (left[i0] + (f - i0) * w(i0));
    for (i = 0; i < n; i++) {
      var e = cs[i].el;
      e.style.transform = 'translateX(' + (left[i] + off - i * dx).toFixed(1) + 'px) scale(' + s[i].toFixed(3) + ')';
      e.style.zIndex = 400 + Math.round(s[i] * 200);
      magnified.push(e);
    }
  }
  function dockWall(e) {
    if (!centers) {
      centers = [];
      stage.querySelectorAll('.pc').forEach(function (a) {
        var r = a.getBoundingClientRect();
        centers.push([a, r.left + r.width / 2 + window.scrollX, r.top + r.height / 2 + window.scrollY, r.width]);
      });
    }
    var mx = e.clientX + window.scrollX, my = e.clientY + window.scrollY;
    centers.forEach(function (c) {
      // 卡片越大放得越少：小縮圖放到約兩倍，大卡片只微微浮起
      var max = c[3] < 80 ? 2.1 : c[3] < 130 ? 1.6 : 1.12;
      var dxp = (c[1] - mx) / WALL_R, dyp = (c[2] - my) / WALL_R;
      var sc = 1 + (max - 1) * Math.exp(-(dxp * dxp + dyp * dyp));
      if (sc > 1.02) {
        c[0].style.transform = 'scale(' + sc.toFixed(3) + ')';
        c[0].style.zIndex = Math.round(sc * 200);
        magnified.push(c[0]);
      }
    });
  }

  if (canHover) {
    var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.addEventListener('mousemove', function (e) {
      var inStacks = stage.classList.contains('stacks');
      var pile = inStacks && e.target.closest ? e.target.closest('.stack-cards') : null;
      var c = cardOf(e.target);
      if (!still) {
        var old = magnified;
        magnified = [];
        if (pile) dockPile(pile, e.clientX);
        else if (!inStacks && stage.classList.contains('wall')) dockWall(e);
        old.forEach(function (x) {        // 這次沒有再被放大的，縮回去
          if (magnified.indexOf(x) < 0) { x.style.transform = ''; x.style.zIndex = ''; }
        });
        stage.classList.toggle('dock', magnified.length > 0);
        // 放大後游標底下可能換了一張，以實際在游標底下的為準
        var under = document.elementFromPoint(e.clientX, e.clientY);
        c = cardOf(under) || c;
      }
      if (!c) { hidePop(); return; }
      if (c !== active) { active = c; fillPop(c, inStacks); }
      placePop(c);
    });
    stage.addEventListener('mouseleave', function () { hidePop(); calm(); });
    window.addEventListener('scroll', function () { hidePop(); calm(); }, { passive: true });
  }

  stage.addEventListener('focusin', function (e) {
    var c = cardOf(e.target);
    if (c) { active = c; fillPop(c, stage.classList.contains('stacks')); placePop(c); }
  });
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
  pills.forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var c = a.dataset.c || '';
      state.cat = state.cat === c ? '' : c;      // 再點一次同一個分類就回到全部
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
