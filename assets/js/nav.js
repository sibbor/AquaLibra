/* ==========================================================================
   AquaLibra — Shared Top Navigation Bar with Global Search & Progress Bar
   ========================================================================== */

(function () {
  'use strict';

  function getBasePrefix() {
    var p = (window.location.pathname || '').replace(/\\/g, '/').toLowerCase();
    if (p.indexOf('/handbooks/') !== -1 || p.indexOf('/tools/') !== -1) {
      return '../';
    }
    return '';
  }

  function getRouteKey() {
    var p = (window.location.pathname || '').replace(/\\/g, '/').toLowerCase();
    if (p.indexOf('/handbooks/pool.html') !== -1) return 'handbook-pool';
    if (p.indexOf('/handbooks/technical-room.html') !== -1) return 'handbook-tech';
    if (p.indexOf('/handbooks/liner.html') !== -1) return 'handbook-liner';
    if (p.indexOf('/handbooks/pool-cover.html') !== -1) return 'handbook-cover';
    if (p.indexOf('/tools/pool-designer.html') !== -1) return 'tool-designer';
    if (p.indexOf('/tools/chemistry-room.html') !== -1) return 'tool-chemistry';
    if (p.indexOf('/knowledge-check.html') !== -1) return 'knowledge-check';
    if (p.indexOf('/knowledge-base.html') !== -1) return 'knowledge-base';
    if (p.indexOf('/settings.html') !== -1) return 'settings';
    return 'index';
  }

  // Zero-GC pooled ripple effect (reuses pre-allocated DOM spans)
  var ripplePool = [];
  var rippleCursor = 0;
  function getPooledRipple() {
    if (ripplePool.length < 6) {
      var sp = document.createElement('span');
      sp.className = 'aipool-ripple-circle';
      ripplePool.push(sp);
      return sp;
    }
    var reused = ripplePool[rippleCursor];
    rippleCursor = (rippleCursor + 1) % ripplePool.length;
    return reused;
  }

  function triggerCircleRipple(el, evt) {
    var rect = el.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height, 44);
    var circle = getPooledRipple();
    circle.style.width = size + 'px';
    circle.style.height = size + 'px';

    var cx = evt && typeof evt.clientX === 'number' && evt.clientX > 0 ? evt.clientX - rect.left : rect.width / 2;
    var cy = evt && typeof evt.clientY === 'number' && evt.clientY > 0 ? evt.clientY - rect.top : rect.height / 2;
    circle.style.left = (cx - size / 2) + 'px';
    circle.style.top = (cy - size / 2) + 'px';

    circle.style.animation = 'none';
    el.appendChild(circle);
    void circle.offsetWidth;
    circle.style.animation = '';
  }

  function attachRippleAll() {
    document.addEventListener('pointerenter', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('.aipool-ripple') : null;
      if (target) triggerCircleRipple(target, e);
    }, true);

    document.addEventListener('pointerdown', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('.aipool-ripple') : null;
      if (target) triggerCircleRipple(target, e);
    }, true);
  }

  function buildSearchResults(query, base) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    var results = [];
    var idx = window.AQUALIBRA_SEARCH_INDEX || [];
    for (var i = 0; i < idx.length; i++) {
      var item = idx[i];
      var hay = (item.title + ' ' + item.section + ' ' + item.keywords).toLowerCase();
      if (hay.indexOf(q) !== -1) {
        results.push({ title: item.title, sub: item.section, url: base + item.url });
      }
    }
    var qData = window.AIPOOL_QUIZ_DATA || [];
    var qTerms = q.split(/\s+/);
    var quizHits = 0;
    for (var j = 0; j < qData.length; j++) {
      var qItem = qData[j];
      var qHay = [
        qItem.question,
        qItem.category,
        qItem.subcategory || '',
        qItem.handbookLabel || '',
        qItem.difficulty || '',
        (qItem.options || []).join(' '),
        qItem.explanation || ''
      ].join(' ').toLowerCase();
      var allMatch = true;
      for (var t = 0; t < qTerms.length; t++) {
        if (qTerms[t] && qHay.indexOf(qTerms[t]) === -1) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        quizHits++;
        if (results.length < 9) {
          results.push({
            title: qItem.question.slice(0, 72) + (qItem.question.length > 72 ? '…' : ''),
            sub: 'Quiz · ' + qItem.category + ' (' + qItem.difficulty + ')',
            url: base + 'knowledge-check.html?q=' + encodeURIComponent(query.trim())
          });
        }
      }
    }
    if (quizHits > 0) {
      results.push({
        title: 'Visa alla ' + quizHits + ' träffar i Quiz →',
        sub: 'Sökning: "' + query.trim() + '"',
        url: base + 'knowledge-check.html?q=' + encodeURIComponent(query.trim())
      });
    }
    return results.slice(0, 10);
  }

  function renderTopNav() {
    if (document.getElementById('aipool-topnav')) return;

    var base = getBasePrefix();
    var route = getRouteKey();

    var isOverview = route === 'index';
    var isHandbook = route === 'handbook-pool' || route === 'handbook-tech' || route === 'handbook-liner' || route === 'handbook-cover';
    var isTools = route === 'tool-designer' || route === 'tool-chemistry';
    var isKnowledge = route === 'knowledge-check';
    var isKnowledgeBase = route === 'knowledge-base';
    var isSettings = route === 'settings';

    var nav = document.createElement('nav');
    nav.id = 'aipool-topnav';
    nav.className = 'sticky top-0 z-50 bg-[#162e51] text-white border-b-[3px] border-[#0f62fe] shadow-md font-sans';
    nav.setAttribute('aria-label', 'Huvudmeny');

    var linkCls = function (active, category) {
      var activeCls = active ? ('aipool-nav-active' + (category ? ' aipool-nav-active--' + category : '')) : 'text-slate-200 hover:bg-white/10 hover:text-white';
      return 'aipool-ripple inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-sm font-semibold transition-colors whitespace-nowrap no-underline ' + activeCls;
    };

    var subLinkCls = function (active, category) {
      var activeCls = active ? ('aipool-sub-active' + (category ? ' aipool-sub-active--' + category : '')) : 'text-[#0b0c0c] hover:bg-slate-100';
      return 'aipool-ripple aipool-ripple--dark block px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap no-underline ' + activeCls;
    };

    nav.innerHTML =
      '<div class="max-w-7xl mx-auto px-4 min-h-[58px] flex items-center justify-between gap-3 relative">' +
        '<a href="' + base + 'index.html" class="group aipool-ripple inline-flex items-center gap-2.5 text-white no-underline px-2.5 py-1.5 rounded-lg hover:bg-white/10 transition-all whitespace-nowrap shrink-0">' +
          '<span class="inline-flex items-center justify-center w-8 h-8 rounded-md bg-gradient-to-br from-sky-400 to-[#0f62fe] ring-1 ring-white/35 shadow-[0_0_14px_rgba(56,189,248,0.45)] transition-transform duration-200 group-hover:scale-105" aria-hidden="true">' +
            '<svg class="w-4 h-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M2 15c2.2-1.8 4.4-1.8 6.6 0s4.4 1.8 6.6 0 4.4-1.8 6.8 0"/>' +
              '<path d="M2 19.5c2.2-1.6 4.4-1.6 6.6 0s4.4 1.6 6.6 0 4.4-1.6 6.8 0" opacity="0.7"/>' +
              '<path d="M12 3.5c-2.6 3.3-4 5.5-4 7.5a4 4 0 0 0 8 0c0-2-1.4-4.2-4-7.5z" fill="currentColor" fill-opacity="0.22"/>' +
            '</svg>' +
          '</span>' +
          '<span class="text-lg sm:text-xl font-black tracking-tight leading-none drop-shadow-sm">' +
            '<span class="text-white">Aqua</span><span class="text-sky-300">Libra</span>' +
          '</span>' +
        '</a>' +

        '<button type="button" id="aipool-nav-toggle" class="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 border border-white/35 rounded text-sm font-bold text-white" aria-expanded="false" aria-controls="aipool-nav-list">' +
          'Meny ☰' +
        '</button>' +

        '<ul id="aipool-nav-list" class="hidden lg:flex lg:items-center lg:gap-1 list-none m-0 p-0 absolute lg:static top-full left-0 right-0 bg-[#162e51] lg:bg-transparent border-b-[3px] border-[#0f62fe] lg:border-0 px-4 py-3 lg:p-0 shadow-xl lg:shadow-none flex-col lg:flex-row gap-1.5">' +
          '<li><a href="' + base + 'index.html" class="' + linkCls(isOverview, 'overview') + '"' + (isOverview ? ' aria-current="page"' : '') + '>Översikt</a></li>' +

          '<li class="aipool-dropdown relative">' +
            '<button type="button" class="aipool-dropdown-trigger ' + linkCls(isHandbook, 'handbook') + ' w-full lg:w-auto justify-between" aria-expanded="false">' +
              '<span>Handböcker</span><span class="text-xs opacity-80">▾</span>' +
            '</button>' +
            '<div class="aipool-dropdown-panel lg:absolute lg:left-0 lg:top-full lg:pt-1.5 lg:min-w-[220px] z-50">' +
              '<div class="bg-white border border-slate-300 rounded shadow-lg overflow-hidden">' +
                '<a href="' + base + 'handbooks/pool.html" class="' + subLinkCls(route === 'handbook-pool', 'handbook') + '"' + (route === 'handbook-pool' ? ' aria-current="page"' : '') + '>Handbok: Pool</a>' +
                '<a href="' + base + 'handbooks/technical-room.html" class="' + subLinkCls(route === 'handbook-tech', 'handbook') + ' border-t border-slate-100"' + (route === 'handbook-tech' ? ' aria-current="page"' : '') + '>Handbok: Poolteknik</a>' +
                '<a href="' + base + 'handbooks/liner.html" class="' + subLinkCls(route === 'handbook-liner', 'handbook') + ' border-t border-slate-100"' + (route === 'handbook-liner' ? ' aria-current="page"' : '') + '>Handbok: Liner</a>' +
                '<a href="' + base + 'handbooks/pool-cover.html" class="' + subLinkCls(route === 'handbook-cover', 'handbook') + ' border-t border-slate-100"' + (route === 'handbook-cover' ? ' aria-current="page"' : '') + '>Handbok: Pooltak</a>' +
              '</div>' +
            '</div>' +
          '</li>' +

          '<li class="aipool-dropdown relative">' +
            '<button type="button" class="aipool-dropdown-trigger ' + linkCls(isTools, 'tools') + ' w-full lg:w-auto justify-between" aria-expanded="false">' +
              '<span>Verktyg</span><span class="text-xs opacity-80">▾</span>' +
            '</button>' +
            '<div class="aipool-dropdown-panel lg:absolute lg:left-0 lg:top-full lg:pt-1.5 lg:min-w-[220px] z-50">' +
              '<div class="bg-white border border-slate-300 rounded shadow-lg overflow-hidden">' +
                '<a href="' + base + 'tools/pool-designer.html" class="' + subLinkCls(route === 'tool-designer', 'tools') + '"' + (route === 'tool-designer' ? ' aria-current="page"' : '') + '>Poolbyggare</a>' +
                '<a href="' + base + 'tools/chemistry-room.html" class="' + subLinkCls(route === 'tool-chemistry', 'tools') + ' border-t border-slate-100"' + (route === 'tool-chemistry' ? ' aria-current="page"' : '') + '>Kemrummet</a>' +
              '</div>' +
            '</div>' +
          '</li>' +

          '<li class="aipool-dropdown relative">' +
            '<button type="button" class="aipool-dropdown-trigger ' + linkCls(isKnowledge || isKnowledgeBase, 'knowledge') + ' w-full lg:w-auto justify-between relative pb-2.5" aria-expanded="false">' +
              '<span>Kunskap</span><span class="text-xs opacity-80">▾</span>' +
              '<span class="absolute left-2 right-2 bottom-1 h-1 bg-white/25 rounded-full overflow-hidden" aria-hidden="true">' +
                '<span id="aipool-kc-bar" class="block h-full bg-emerald-400 transition-all duration-300" style="width:0%"></span>' +
              '</span>' +
            '</button>' +
            '<div class="aipool-dropdown-panel lg:absolute lg:left-0 lg:top-full lg:pt-1.5 lg:min-w-[230px] z-50">' +
              '<div class="bg-white border border-slate-300 rounded shadow-lg overflow-hidden">' +
                '<a href="' + base + 'knowledge-base.html" class="' + subLinkCls(isKnowledgeBase, 'knowledge') + '"' + (isKnowledgeBase ? ' aria-current="page"' : '') + '>Fakta &amp; FAQ</a>' +
                '<a href="' + base + 'knowledge-check.html" class="' + subLinkCls(isKnowledge, 'knowledge') + ' border-t border-slate-100"' + (isKnowledge ? ' aria-current="page"' : '') + '><span id="aipool-kc-label">Quiz (0%)</span></a>' +
              '</div>' +
            '</div>' +
          '</li>' +
        '</ul>' +

        '<div class="flex items-center gap-2 shrink-0">' +
          '<a href="' + base + 'settings.html" title="Inställningar" aria-label="Inställningar"' + (isSettings ? ' aria-current="page"' : '') + ' class="aipool-ripple inline-flex items-center justify-center w-9 h-9 rounded transition-colors ' + (isSettings ? 'bg-[#0f62fe] text-white' : 'text-slate-200 hover:bg-white/10 hover:text-white') + '">' +
            '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<circle cx="12" cy="12" r="3"/>' +
              '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
            '</svg>' +
          '</a>' +
          '<span class="hidden md:inline-block h-6 w-px bg-white/25" aria-hidden="true"></span>' +
          '<div class="hidden md:block relative w-44 lg:w-52">' +
            '<input type="search" id="aipool-global-search" placeholder="Sök t.ex. b-järn, pH, klorinator…" ' +
              'class="w-full px-3 py-1.5 text-xs sm:text-sm rounded bg-white/10 text-white placeholder-slate-300 border border-white/25 focus:bg-white focus:text-[#0b0c0c] focus:placeholder-slate-500 focus:outline-none">' +
            '<div id="aipool-global-results" class="hidden absolute right-0 top-full mt-1.5 w-80 bg-white text-[#0b0c0c] border border-slate-300 rounded shadow-xl overflow-hidden z-50"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.body.insertBefore(nav, document.body.firstChild);

    var toggle = document.getElementById('aipool-nav-toggle');
    var list = document.getElementById('aipool-nav-list');
    toggle.addEventListener('click', function () {
      var isHidden = list.classList.contains('hidden');
      if (isHidden) {
        list.classList.remove('hidden');
        list.classList.add('flex');
      } else {
        list.classList.add('hidden');
        list.classList.remove('flex');
      }
      toggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
    });

    var dropdowns = nav.querySelectorAll('.aipool-dropdown');
    for (var d = 0; d < dropdowns.length; d++) {
      (function (dd) {
        var closeTimer = null;
        dd.addEventListener('pointerenter', function () {
          if (window.innerWidth < 1024) return;
          if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
          for (var j = 0; j < dropdowns.length; j++) {
            if (dropdowns[j] !== dd) dropdowns[j].classList.remove('is-open');
          }
          dd.classList.add('is-open');
        });
        dd.addEventListener('pointerleave', function () {
          if (window.innerWidth < 1024) return;
          closeTimer = setTimeout(function () {
            dd.classList.remove('is-open');
          }, 260);
        });
      })(dropdowns[d]);
    }

    var triggers = nav.querySelectorAll('.aipool-dropdown-trigger');
    for (var i = 0; i < triggers.length; i++) {
      triggers[i].addEventListener('click', function (e) {
        e.stopPropagation();
        var parent = this.closest('.aipool-dropdown');
        var wasOpen = parent.classList.contains('is-open');
        var all = nav.querySelectorAll('.aipool-dropdown');
        for (var j = 0; j < all.length; j++) all[j].classList.remove('is-open');
        if (!wasOpen) parent.classList.add('is-open');
      });
    }

    var searchInput = document.getElementById('aipool-global-search');
    var searchResults = document.getElementById('aipool-global-results');
    if (searchInput && searchResults) {
      searchInput.addEventListener('input', function () {
        var hits = buildSearchResults(this.value, base);
        if (hits.length === 0) {
          searchResults.classList.add('hidden');
          searchResults.innerHTML = '';
          return;
        }
        searchResults.innerHTML = hits.map(function (h) {
          return '<a href="' + h.url + '" class="block px-3.5 py-2.5 border-b border-slate-100 hover:bg-slate-100 no-underline text-[#0b0c0c]">' +
            '<div class="text-xs font-bold">' + h.title + '</div>' +
            '<div class="font-mono text-[10px] text-[#0f62fe] mt-0.5">' + h.sub + '</div>' +
          '</a>';
        }).join('');
        searchResults.classList.remove('hidden');
      });
    }

    document.addEventListener('click', function (e) {
      var all = nav.querySelectorAll('.aipool-dropdown');
      for (var j = 0; j < all.length; j++) all[j].classList.remove('is-open');
      if (searchResults && e.target !== searchInput && !searchResults.contains(e.target)) {
        searchResults.classList.add('hidden');
      }
    });

    attachRippleAll();
    updateNavStatus();
  }

  function updateNavStatus() {
    var labelEl = document.getElementById('aipool-kc-label');
    var barEl = document.getElementById('aipool-kc-bar');
    if (!labelEl || !barEl) return;

    var pct = 0;
    if (window.AIPoolCookies && Array.isArray(window.AIPOOL_QUIZ_DATA)) {
      var stats = window.AIPoolCookies.computeStats(window.AIPOOL_QUIZ_DATA);
      pct = stats.pctTotal;
    } else if (window.AIPoolCookies) {
      var poolQ = window.AIPoolCookies.getPoolQuiz();
      var tekQ = window.AIPoolCookies.getTekQuiz();
      var linerQ = window.AIPoolCookies.getLinerQuiz ? window.AIPoolCookies.getLinerQuiz() : { answers: {} };
      var pooltakQ = window.AIPoolCookies.getPooltakQuiz ? window.AIPoolCookies.getPooltakQuiz() : { answers: {} };
      var answered = Object.keys(poolQ.answers || {}).length +
        Object.keys(tekQ.quizAnswers || {}).length +
        Object.keys(linerQ.answers || {}).length +
        Object.keys(pooltakQ.answers || {}).length;
      pct = Math.round((answered / 76) * 100);
    }
    labelEl.textContent = 'Quiz (' + pct + '%)';
    barEl.style.width = pct + '%';
  }

  window.AIPoolNav = {
    updateStatus: updateNavStatus,
    triggerRipple: triggerCircleRipple
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderTopNav);
  } else {
    renderTopNav();
  }
})();
