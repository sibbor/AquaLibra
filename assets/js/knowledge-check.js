/* ==========================================================================
   AIPool — Quiz-applikation med Tailwind CSS, cookie-lagring & historik
   ========================================================================== */

(function () {
  'use strict';

  var LETTERS = ['A', 'B', 'C', 'D'];
  var HB_SHORT_LABELS = {
    pool: 'Pool',
    teknikrum: 'Teknikrum',
    liner: 'Liner',
    pooltak: 'Pooltak'
  };
  var state = {
    query: '',
    handbook: 'all',
    category: 'all',
    difficulty: 'all',
    status: 'all'
  };
  var shuffledOrders = {};
  var expandedAnswered = {};
  var sessionKeepTop = {};
  var justAnsweredUid = null;
  var animExpandUid = null;
  var LAST_UID_KEY = 'aqualibra_quiz_last_uid';

  function saveLastQuestionUid(uid) {
    try { localStorage.setItem(LAST_UID_KEY, String(uid || '')); } catch (e) { }
  }
  function getLastQuestionUid() {
    try { return localStorage.getItem(LAST_UID_KEY) || ''; } catch (e) { return ''; }
  }

  function getAnswersMap() {
    var poolQ = window.AIPoolCookies.getPoolQuiz();
    var tekQ = window.AIPoolCookies.getTekQuiz();
    var linerQ = window.AIPoolCookies.getLinerQuiz();
    var pooltakQ = window.AIPoolCookies.getPooltakQuiz();
    return {
      pool: poolQ.answers || {},
      teknikrum: tekQ.quizAnswers || {},
      liner: linerQ.answers || {},
      pooltak: pooltakQ.answers || {}
    };
  }

  function getUserAnswer(q, answersMap) {
    var map = answersMap[q.handbook] || {};
    return map[q.rawId];
  }

  function updateAutoSaveStatus(msg) {
    var el = document.getElementById('qc-autosave-status');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      return;
    }
    var now = new Date();
    var hhmm = now.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
    el.textContent = '✓ Sparad automatiskt kl. ' + hhmm;
  }

  function saveUserAnswer(q, optIdx) {
    if (q.handbook === 'pool') {
      var pq = window.AIPoolCookies.getPoolQuiz();
      pq.answers = pq.answers || {};
      pq.answers[q.rawId] = optIdx;
      window.AIPoolCookies.savePoolQuiz(pq);
    } else if (q.handbook === 'liner') {
      var lq = window.AIPoolCookies.getLinerQuiz();
      lq.answers = lq.answers || {};
      lq.answers[q.rawId] = optIdx;
      window.AIPoolCookies.saveLinerQuiz(lq);
    } else if (q.handbook === 'pooltak') {
      var ptq = window.AIPoolCookies.getPooltakQuiz();
      ptq.answers = ptq.answers || {};
      ptq.answers[q.rawId] = optIdx;
      window.AIPoolCookies.savePooltakQuiz(ptq);
    } else {
      var tq = window.AIPoolCookies.getTekQuiz();
      tq.quizAnswers = tq.quizAnswers || {};
      tq.quizAnswers[q.rawId] = optIdx;
      window.AIPoolCookies.saveTekQuiz(tq);
    }
    window.AIPoolCookies.upsertAutoHistorySnapshot(window.AIPOOL_QUIZ_DATA);
    updateAutoSaveStatus();
    if (window.AIPoolNav) window.AIPoolNav.updateStatus();
  }

  function clearSingleAnswer(q) {
    if (q.handbook === 'pool') {
      var pq = window.AIPoolCookies.getPoolQuiz();
      if (pq.answers) delete pq.answers[q.rawId];
      window.AIPoolCookies.savePoolQuiz(pq);
    } else if (q.handbook === 'liner') {
      var lq = window.AIPoolCookies.getLinerQuiz();
      if (lq.answers) delete lq.answers[q.rawId];
      window.AIPoolCookies.saveLinerQuiz(lq);
    } else if (q.handbook === 'pooltak') {
      var ptq = window.AIPoolCookies.getPooltakQuiz();
      if (ptq.answers) delete ptq.answers[q.rawId];
      window.AIPoolCookies.savePooltakQuiz(ptq);
    } else {
      var tq = window.AIPoolCookies.getTekQuiz();
      if (tq.quizAnswers) delete tq.quizAnswers[q.rawId];
      window.AIPoolCookies.saveTekQuiz(tq);
    }
    window.AIPoolCookies.upsertAutoHistorySnapshot(window.AIPOOL_QUIZ_DATA);
    updateAutoSaveStatus();
    if (window.AIPoolNav) window.AIPoolNav.updateStatus();
  }

  function populateCategories() {
    var select = document.getElementById('filter-category');
    var current = select.value;
    var seen = {};
    var cats = [];
    var data = window.AIPOOL_QUIZ_DATA || [];

    for (var i = 0; i < data.length; i++) {
      var q = data[i];
      if (state.handbook !== 'all' && q.handbook !== state.handbook) continue;
      if (!seen[q.category]) {
        seen[q.category] = true;
        cats.push(q.category);
      }
    }

    select.innerHTML = '<option value="all">Alla kategorier</option>';
    for (var j = 0; j < cats.length; j++) {
      var opt = document.createElement('option');
      opt.value = cats[j];
      opt.textContent = cats[j];
      select.appendChild(opt);
    }
    select.value = seen[current] ? current : 'all';
    state.category = select.value;
  }

  function matchesFilters(q, userAns) {
    if (state.handbook !== 'all' && q.handbook !== state.handbook) return false;
    if (state.category !== 'all' && q.category !== state.category) return false;
    if (state.difficulty !== 'all' && q.difficulty !== state.difficulty) return false;

    var answered = userAns !== undefined && userAns !== null;
    if (state.status === 'unanswered' && answered) return false;
    if (state.status === 'correct' && (!answered || Number(userAns) !== q.correct)) return false;
    if (state.status === 'wrong' && (!answered || Number(userAns) === q.correct)) return false;

    if (state.query) {
      var hay = [
        q.question,
        q.category,
        q.subcategory,
        q.handbookLabel,
        q.difficulty,
        q.explanation,
        q.options.join(' ')
      ].join(' ').toLowerCase();
      var terms = state.query.toLowerCase().split(/\s+/);
      for (var i = 0; i < terms.length; i++) {
        if (terms[i] && hay.indexOf(terms[i]) === -1) return false;
      }
    }
    return true;
  }

  function levelBadgeTw(pct, answered) {
    var ico = function (path) {
      return '<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
    };
    if (answered === 0) {
      return {
        label: 'Ej påbörjad',
        cls: 'bg-[#e5effd] text-[#162e51]',
        icon: ico('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>')
      };
    }
    if (pct >= 85) {
      return {
        label: 'Certifierad nivå',
        cls: 'bg-emerald-100 text-emerald-900',
        icon: ico('<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>')
      };
    }
    if (pct >= 65) {
      return {
        label: 'Godkänd montör',
        cls: 'bg-[#e5effd] text-[#162e51]',
        icon: ico('<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>')
      };
    }
    if (pct >= 40) {
      return {
        label: 'Under träning',
        cls: 'bg-amber-100 text-amber-900',
        icon: ico('<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>')
      };
    }
    return {
      label: 'Behöver repetition',
      cls: 'bg-red-100 text-red-900',
      icon: ico('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')
    };
  }

  function renderStatsAndTables() {
    var data = window.AIPOOL_QUIZ_DATA || [];
    var settings = window.AIPoolCookies.getSettings();
    var stats = window.AIPoolCookies.computeStats(data);
    var level = levelBadgeTw(stats.pctTotal, stats.answered);

    document.getElementById('q-kpi-score').textContent = stats.correct + ' / ' + stats.total;
    document.getElementById('q-kpi-bar').style.width = stats.pctTotal + '%';
    document.getElementById('q-kpi-acc').textContent = stats.pctAnswered + ' %';
    document.getElementById('q-kpi-answered').textContent = stats.answered + ' av ' + stats.total + ' besvarade';
    document.getElementById('q-kpi-target').textContent = 'Målnivå: ' + settings.targetPct + ' %';

    var lvlEl = document.getElementById('q-kpi-level');
    lvlEl.className = 'inline-flex items-center gap-1.5 font-sans text-xs font-semibold px-2.5 py-0.5 rounded-full ' + level.cls;
    lvlEl.innerHTML = level.icon + '<span>' + escapeHtml(level.label) + '</span>';

    var focusLbl = document.getElementById('q-kpi-focus-label');
    var focusVal = document.getElementById('q-kpi-focus-val');
    var focusDesc = document.getElementById('q-kpi-focus-desc');
    if (focusLbl && focusVal && focusDesc) {
      var wrongCount = stats.answered - stats.correct;
      var unansweredCount = stats.total - stats.answered;
      if (stats.answered === 0) {
        focusLbl.textContent = 'Nästa steg';
        focusVal.textContent = stats.total + ' obesvarade';
        focusDesc.textContent = 'Börja med valfri handbok eller filtrera ovan.';
      } else if (wrongCount > 0) {
        var weakest = null;
        var weakestWrong = 0;
        var wKeys = Object.keys(stats.byCategory);
        for (var wi = 0; wi < wKeys.length; wi++) {
          var wc = stats.byCategory[wKeys[wi]];
          var wWrong = wc.answered - wc.correct;
          if (wWrong > weakestWrong) {
            weakestWrong = wWrong;
            weakest = wc;
          }
        }
        focusLbl.textContent = 'Att repetera';
        focusVal.textContent = wrongCount + ' felsvar';
        focusDesc.innerHTML =
          (weakest ? 'Flest fel i <strong>' + escapeHtml(weakest.category) + '</strong> (' + weakestWrong + ' st). ' : '') +
          '<button type="button" id="q-kpi-quick-filter" data-status="wrong" class="font-bold text-[#0f62fe] hover:underline">Visa felsvarade →</button>';
      } else if (unansweredCount > 0) {
        focusLbl.textContent = 'Kvar att besvara';
        focusVal.textContent = unansweredCount + (unansweredCount === 1 ? ' fråga' : ' frågor');
        focusDesc.innerHTML =
          'Inga felsvar ännu! ' +
          '<button type="button" id="q-kpi-quick-filter" data-status="unanswered" class="font-bold text-[#0f62fe] hover:underline">Visa obesvarade →</button>';
      } else {
        focusLbl.textContent = 'Resultat';
        focusVal.textContent = '100 % full pott';
        focusDesc.textContent = 'Alla ' + stats.total + ' frågor är rätt besvarade!';
      }

      var quickBtn = document.getElementById('q-kpi-quick-filter');
      if (quickBtn) {
        quickBtn.addEventListener('click', function () {
          var nextStatus = this.getAttribute('data-status') || 'all';
          state.status = nextStatus;
          var statusSel = document.getElementById('filter-status');
          if (statusSel) statusSel.value = nextStatus;
          saveFilters();
          renderQuestions();
        });
      }
    }

    var catBody = document.getElementById('category-mastery-body');
    catBody.innerHTML = '';
    var catKeys = Object.keys(stats.byCategory);
    for (var i = 0; i < catKeys.length; i++) {
      var c = stats.byCategory[catKeys[i]];
      var pct = c.total > 0 ? Math.round((c.correct / c.total) * 100) : 0;
      var cLvl = levelBadgeTw(pct, c.answered);
      var hbShort = HB_SHORT_LABELS[c.handbook] || c.handbook;
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td class="px-3.5 py-2.5 border-b border-slate-200"><strong>' + escapeHtml(c.category) + '</strong></td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200">' + escapeHtml(hbShort) + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + c.correct + ' / ' + c.total + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + pct + ' %</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200"><span class="inline-flex items-center gap-1.5 font-sans text-xs font-semibold px-2.5 py-0.5 rounded-full ' + cLvl.cls + '">' + cLvl.icon + '<span>' + escapeHtml(cLvl.label) + '</span></span></td>';
      catBody.appendChild(tr);
    }

    var histBody = document.getElementById('history-table-body');
    var history = window.AIPoolCookies.getHistory();
    histBody.innerHTML = '';
    if (history.length === 0) {
      histBody.innerHTML = '<tr><td colspan="8" class="px-3.5 py-3 text-slate-500">Ingen sparad historik ännu. Dina svar sparas automatiskt när du svarar på frågor.</td></tr>';
      return;
    }

    for (var h = history.length - 1; h >= 0; h--) {
      var item = history[h];
      var pctH = item.tot > 0 ? Math.round((item.c / item.tot) * 100) : 0;
      var deltaStr = '—';
      if (h > 0) {
        var prev = history[h - 1];
        var prevPct = prev.tot > 0 ? Math.round((prev.c / prev.tot) * 100) : 0;
        var diff = pctH - prevPct;
        deltaStr = (diff > 0 ? '+' : '') + diff + ' %';
      }
      var dt = new Date(item.t);
      var dateStr = dt.toLocaleDateString('sv-SE') + ' ' + dt.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
      var pTot = item.ptot || 21;
      var kTot = item.ktot || 28;
      var lCell = typeof item.l === 'number' ? (item.l + ' / ' + (item.ltot || 11)) : '—';
      var ptCell = typeof item.pt === 'number' ? (item.pt + ' / ' + (item.pttot || 10)) : '—';
      var row = document.createElement('tr');
      row.innerHTML =
        '<td class="px-3.5 py-2.5 border-b border-slate-200">' + dateStr + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col"><strong>' + item.c + ' / ' + item.tot + '</strong> (' + item.a + ' besv.)</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + item.p + ' / ' + pTot + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + item.k + ' / ' + kTot + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + lCell + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + ptCell + '</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + pctH + ' %</td>' +
        '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col"><strong>' + deltaStr + '</strong></td>';
      histBody.appendChild(row);
    }
  }

  function renderQuestions() {
    var data = window.AIPOOL_QUIZ_DATA || [];
    var answersMap = getAnswersMap();
    var settings = window.AIPoolCookies.getSettings();
    var container = document.getElementById('quiz-list');
    var filtered = [];

    for (var i = 0; i < data.length; i++) {
      var q = data[i];
      var ua = getUserAnswer(q, answersMap);
      if (matchesFilters(q, ua)) {
        filtered.push({ q: q, ua: ua });
      }
    }

    document.getElementById('search-result-count').textContent = 'Visar ' + filtered.length + ' av ' + data.length + ' frågor';
    container.innerHTML = '';

    var resumeBtn = document.getElementById('btn-resume-quiz');
    if (resumeBtn) {
      var statsRes = window.AIPoolCookies.computeStats(data);
      resumeBtn.classList.toggle('hidden', !(statsRes.answered > 0 && statsRes.answered < statsRes.total));
    }

    if (filtered.length === 0) {
      container.innerHTML = '<div class="bg-white border border-slate-300 p-5 text-sm text-slate-600">Inga frågor matchar din sökning eller dina filter. Prova att rensa sökfältet.</div>';
      return;
    }

    // Sort: unanswered (and questions just answered in this session) first, then wrong, then correct
    filtered.sort(function (a, b) {
      var aAns = a.ua !== undefined && a.ua !== null;
      var bAns = b.ua !== undefined && b.ua !== null;
      var aRank = (!aAns || sessionKeepTop[a.q.uid]) ? 0 : (Number(a.ua) !== a.q.correct ? 1 : 2);
      var bRank = (!bAns || sessionKeepTop[b.q.uid]) ? 0 : (Number(b.ua) !== b.q.correct ? 1 : 2);
      return aRank - bRank;
    });

    var shownAnsweredDivider = false;
    var compactPref = settings.compactAnswered !== false;
    for (var j = 0; j < filtered.length; j++) {
      (function (entry) {
        var q = entry.q;
        var userAns = entry.ua;
        var answered = userAns !== undefined && userAns !== null;
        var isCorrect = answered && Number(userAns) === q.correct;

        if (answered && !sessionKeepTop[q.uid] && !shownAnsweredDivider && state.status === 'all') {
          shownAnsweredDivider = true;
          var divEl = document.createElement('div');
          divEl.className = 'flex items-center justify-between gap-3 pt-4 pb-1 border-t border-slate-300 text-xs font-mono font-bold uppercase tracking-wider text-slate-500';
          divEl.innerHTML = '<span>Besvarade frågor (klicka på en fråga för att visa/dölja)</span>';
          container.appendChild(divEl);
        }

        var isExpanded = !answered || !compactPref || expandedAnswered[q.uid] || justAnsweredUid === q.uid || sessionKeepTop[q.uid];
        var card = document.createElement('article');
        card.setAttribute('data-quiz-uid', q.uid || '');

        if (answered && !isExpanded) {
          card.className = 'bg-white border border-slate-300 px-4 py-2.5 flex items-center justify-between gap-3 border-l-4 cursor-pointer hover:bg-slate-50 transition-colors ' +
            (isCorrect ? 'border-l-emerald-600' : 'border-l-red-600');
          card.setAttribute('role', 'button');
          card.setAttribute('tabindex', '0');
          card.setAttribute('aria-expanded', 'false');
          var left = document.createElement('div');
          left.className = 'min-w-0 flex-1 flex flex-wrap items-center gap-2';
          left.innerHTML =
            '<span class="font-sans text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0 ' +
            (isCorrect ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900') + '">' +
            (isCorrect ? '✓ Rätt' : '✕ Fel') + '</span>' +
            '<span class="text-sm font-semibold text-[#162e51] truncate">' + escapeHtml(q.question) + '</span>' +
            '<span class="text-xs text-slate-500 shrink-0">(' + escapeHtml(q.handbookLabel) + ' · ' + escapeHtml(q.category) + ')</span>';

          var chevron = document.createElement('span');
          chevron.className = 'text-slate-400 text-xs font-bold shrink-0 select-none';
          chevron.setAttribute('aria-hidden', 'true');
          chevron.textContent = '▾';

          function openCard() {
            animExpandUid = q.uid;
            expandedAnswered[q.uid] = true;
            renderQuestions();
          }
          card.addEventListener('click', openCard);
          card.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              openCard();
            }
          });
          card.appendChild(left);
          card.appendChild(chevron);
          container.appendChild(card);
          return;
        }

        card.className = 'bg-white border border-slate-300 p-5 aipool-card-anim ' +
          (answered ? ('cursor-pointer ' + (isCorrect ? 'border-l-[5px] border-l-emerald-700' : 'border-l-[5px] border-l-red-600')) : '');

        var meta = document.createElement('div');
        meta.className = 'flex flex-wrap items-center justify-between gap-2 mb-2.5';

        var tags = document.createElement('div');
        tags.className = 'flex flex-wrap items-center gap-2 text-xs text-slate-600';
        tags.innerHTML =
          '<span class="font-semibold px-2 py-0.5 bg-[#e5effd] text-[#162e51] rounded-full">' + escapeHtml(q.handbookLabel) + '</span>' +
          '<span>' + escapeHtml(q.category) + (q.subcategory ? ' · ' + escapeHtml(q.subcategory) : '') + '</span>' +
          '<span class="font-mono text-[11px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded">' + escapeHtml(q.difficulty) + '</span>';

        meta.appendChild(tags);

        var shouldAnimIn = answered && animExpandUid === q.uid;
        if (shouldAnimIn) animExpandUid = null;
        var retryBtn = null;
        if (answered) {
          retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'aipool-ripple aipool-ripple--dark px-2.5 py-1 text-xs font-bold border border-slate-800 bg-white rounded hover:bg-slate-100 qc-retry-fade' + (shouldAnimIn ? '' : ' is-visible');
          retryBtn.textContent = isCorrect ? 'Besvara igen' : 'Försök igen';
          retryBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            clearSingleAnswer(q);
            delete shuffledOrders[q.uid];
            delete expandedAnswered[q.uid];
            if (justAnsweredUid === q.uid) justAnsweredUid = null;
            renderAll();
          });
          meta.appendChild(retryBtn);
        }

        var title = document.createElement('h3');
        title.className = 'text-base sm:text-lg font-bold mb-3 leading-snug';
        title.textContent = q.question;

        var optsWrap = document.createElement('div');
        optsWrap.className = 'flex flex-col gap-2';

        var order = getDisplayOrder(q);
        for (var o = 0; o < order.length; o++) {
          (function (visIdx, origIdx) {
            var isSelected = answered && origIdx === Number(userAns);
            var el = document.createElement(answered ? 'div' : 'button');
            if (!answered) el.type = 'button';
            var stateCls = 'bg-slate-50 border-slate-300 hover:bg-[#e5effd] hover:border-[#0f62fe]';
            if (answered) {
              if (isSelected && isCorrect) stateCls = 'bg-emerald-50 border-emerald-700 text-emerald-950';
              else if (isSelected && !isCorrect) stateCls = 'bg-red-50 border-red-600 text-red-950';
              else stateCls = 'bg-slate-50 border-slate-200 opacity-75';
            }
            el.className = (answered ? '' : 'aipool-ripple aipool-ripple--dark ') +
              'flex items-start gap-3 text-left w-full px-3.5 py-2.5 border rounded text-sm transition-colors ' + stateCls;

            var bodyHtml = '<div class="flex-1 min-w-0"><div class="' + (isSelected ? 'font-semibold' : '') + '">' + escapeHtml(q.options[origIdx]) + '</div>';
            if (isSelected) {
              var showExp = !isCorrect || settings.showExplanations !== false;
              bodyHtml += '<div class="mt-2 pt-2 border-t text-xs sm:text-sm leading-relaxed ' +
                (isCorrect ? 'border-emerald-200 text-emerald-950' : 'border-red-200 text-red-950') + '">' +
                '<strong class="uppercase tracking-wide">' + (isCorrect ? 'RÄTT!' : 'FEL') + '</strong> ' +
                (showExp ? escapeHtml(q.explanation) : '') +
                ' <a href="' + q.handbookFile + '" class="ml-1 font-bold text-[#0f62fe] underline js-qc-handbook-link">Läs mer i handboken →</a>' +
                '</div>';
            }
            bodyHtml += '</div>';

            el.innerHTML = '<span class="font-mono font-bold w-6 h-6 inline-flex items-center justify-center bg-white border border-slate-300 text-xs shrink-0 rounded-sm">' + LETTERS[visIdx] + '</span>' + bodyHtml;
            if (!answered) {
              el.addEventListener('click', function () {
                justAnsweredUid = q.uid;
                expandedAnswered[q.uid] = true;
                sessionKeepTop[q.uid] = true;
                saveLastQuestionUid(q.uid);
                saveUserAnswer(q, origIdx);
                renderAll();
              });
            } else {
              var hbLink = el.querySelector('.js-qc-handbook-link');
              if (hbLink) {
                hbLink.addEventListener('click', function (ev) { ev.stopPropagation(); });
              }
            }
            optsWrap.appendChild(el);
          })(o, order[o]);
        }

        card.appendChild(meta);
        if (answered) {
          var expandWrap = document.createElement('div');
          expandWrap.className = 'qc-expand-wrap' + (shouldAnimIn ? '' : ' is-open');
          var expandInner = document.createElement('div');
          expandInner.className = 'qc-expand-inner';
          expandInner.appendChild(title);
          expandInner.appendChild(optsWrap);
          expandWrap.appendChild(expandInner);
          card.appendChild(expandWrap);
          if (shouldAnimIn) {
            requestAnimationFrame(function () {
              requestAnimationFrame(function () {
                expandWrap.classList.add('is-open');
                if (retryBtn) retryBtn.classList.add('is-visible');
              });
            });
          }
          if (compactPref) {
            card.addEventListener('click', function (ev) {
              if (ev.target && ev.target.closest && ev.target.closest('button, a')) return;
              if (card.dataset.collapsing) return;
              card.dataset.collapsing = '1';
              expandWrap.classList.remove('is-open');
              if (retryBtn) retryBtn.classList.remove('is-visible');
              setTimeout(function () {
                delete expandedAnswered[q.uid];
                delete sessionKeepTop[q.uid];
                if (justAnsweredUid === q.uid) justAnsweredUid = null;
                renderQuestions();
              }, 205);
            });
          }
        } else {
          card.appendChild(title);
          card.appendChild(optsWrap);
        }

        container.appendChild(card);
      })(filtered[j]);
    }
  }

  function getDisplayOrder(q) {
    var key = q.uid || q.rawId;
    if (shuffledOrders[key] && shuffledOrders[key].length === q.options.length) {
      return shuffledOrders[key];
    }
    var order = [];
    for (var i = 0; i < q.options.length; i++) order.push(i);
    for (var k = order.length - 1; k > 0; k--) {
      var j = Math.floor(Math.random() * (k + 1));
      var tmp = order[k];
      order[k] = order[j];
      order[j] = tmp;
    }
    shuffledOrders[key] = order;
    return order;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function saveFilters() {
    if (window.AIPoolCookies && window.AIPoolCookies.saveKnowledgeFilters) {
      window.AIPoolCookies.saveKnowledgeFilters(state);
    }
  }

  function renderAll() {
    renderStatsAndTables();
    renderQuestions();
  }

  function init() {
    var settings = window.AIPoolCookies.getSettings();
    var savedFilters = window.AIPoolCookies.getKnowledgeFilters ? window.AIPoolCookies.getKnowledgeFilters() : null;
    var params = new URLSearchParams(window.location.search || '');
    var urlHb = params.get('handbook');
    var urlQuery = params.get('q');

    var hbSelect = document.getElementById('filter-handbook');
    var catSelect = document.getElementById('filter-category');
    var statusSelect = document.getElementById('filter-status');
    var searchEl = document.getElementById('quiz-search-input');

    if (savedFilters) {
      state.query = savedFilters.query || '';
      state.handbook = savedFilters.handbook || 'all';
      state.category = savedFilters.category || 'all';
      state.difficulty = savedFilters.difficulty || 'all';
      state.status = savedFilters.status || 'all';
    }

    if (urlHb === 'pool') {
      state.handbook = 'pool';
      state.category = 'all';
    } else if (urlHb === 'technical-room' || urlHb === 'teknikrum') {
      state.handbook = 'teknikrum';
      state.category = 'all';
    } else if (urlHb === 'liner') {
      state.handbook = 'liner';
      state.category = 'all';
    } else if (urlHb === 'pool-cover' || urlHb === 'pooltak') {
      state.handbook = 'pooltak';
      state.category = 'all';
    } else if (!savedFilters && settings.defaultHandbook && settings.defaultHandbook !== 'all') {
      state.handbook = settings.defaultHandbook;
    }

    if (urlQuery !== null) {
      state.query = urlQuery.trim();
    }

    if (hbSelect) hbSelect.value = state.handbook;
    if (statusSelect) statusSelect.value = state.status;
    if (searchEl) searchEl.value = state.query;

    populateCategories();
    if (!urlHb && savedFilters && savedFilters.category && catSelect) {
      for (var ci = 0; ci < catSelect.options.length; ci++) {
        if (catSelect.options[ci].value === savedFilters.category) {
          catSelect.value = savedFilters.category;
          state.category = savedFilters.category;
          break;
        }
      }
    }

    if (searchEl) {
      searchEl.addEventListener('input', function (e) {
        state.query = e.target.value.trim();
        saveFilters();
        renderQuestions();
      });
    }

    if (hbSelect) {
      hbSelect.addEventListener('change', function (e) {
        state.handbook = e.target.value;
        populateCategories();
        saveFilters();
        renderQuestions();
      });
    }

    if (catSelect) {
      catSelect.addEventListener('change', function (e) {
        state.category = e.target.value;
        saveFilters();
        renderQuestions();
      });
    }

    if (statusSelect) {
      statusSelect.addEventListener('change', function (e) {
        state.status = e.target.value;
        saveFilters();
        renderQuestions();
      });
    }

    var slider = document.getElementById('difficulty-slider');
    var fill = document.getElementById('difficulty-fill');
    var stops = document.querySelectorAll('#difficulty-slider .diff-stop');
    var DIFF_ORDER = ['all', 'Grund', 'Montör', 'Mästare'];
    var DIFF_STYLES = [
      {
        grad: 'linear-gradient(90deg, #0f62fe 0%, #0f62fe 100%)',
        dotActive: 'border-[#0f62fe] bg-[#0f62fe] ring-4 ring-[#0f62fe]/25',
        dotPassed: 'border-[#0f62fe] bg-[#0f62fe]',
        labelActive: 'font-bold text-[#0f62fe]'
      },
      {
        grad: 'linear-gradient(90deg, #0f62fe 0%, #10b981 100%)',
        dotActive: 'border-[#059669] bg-[#10b981] ring-4 ring-emerald-500/25',
        dotPassed: 'border-[#059669] bg-[#10b981]',
        labelActive: 'font-bold text-emerald-700'
      },
      {
        grad: 'linear-gradient(90deg, #0f62fe 0%, #10b981 45%, #f59e0b 100%)',
        dotActive: 'border-[#d97706] bg-[#f59e0b] ring-4 ring-amber-500/25',
        dotPassed: 'border-[#d97706] bg-[#f59e0b]',
        labelActive: 'font-bold text-amber-700'
      },
      {
        grad: 'linear-gradient(90deg, #0f62fe 0%, #10b981 33%, #f59e0b 66%, #ef4444 100%)',
        dotActive: 'border-[#dc2626] bg-[#ef4444] ring-4 ring-red-500/25',
        dotPassed: 'border-[#dc2626] bg-[#ef4444]',
        labelActive: 'font-bold text-red-700'
      }
    ];

    function setDifficultyIndex(idx, initOnly) {
      var clamped = Math.max(0, Math.min(DIFF_ORDER.length - 1, idx));
      var diffVal = DIFF_ORDER[clamped];
      var styleCfg = DIFF_STYLES[clamped];
      if (fill) {
        fill.style.width = ((clamped / (DIFF_ORDER.length - 1)) * 100) + '%';
        fill.style.background = styleCfg.grad;
      }
      if (slider) {
        slider.setAttribute('aria-valuenow', String(clamped));
        slider.setAttribute('aria-valuetext', diffVal === 'all' ? 'Alla nivåer' : diffVal);
      }
      for (var s = 0; s < stops.length; s++) {
        var stopIdx = Number(stops[s].getAttribute('data-idx'));
        var dot = stops[s].querySelector('.diff-dot');
        var lbl = stops[s].querySelector('.diff-label');
        var active = stopIdx === clamped;
        var passed = stopIdx < clamped;
        if (dot) {
          if (active) {
            dot.className = 'diff-dot w-4 h-4 rounded-full border-2 transition-all duration-150 ' + styleCfg.dotActive;
          } else if (passed) {
            dot.className = 'diff-dot w-3.5 h-3.5 rounded-full border-2 transition-all duration-150 ' + DIFF_STYLES[stopIdx].dotPassed;
          } else {
            dot.className = 'diff-dot w-3.5 h-3.5 rounded-full border-2 border-slate-400 bg-white group-hover:border-slate-600 transition-all duration-150';
          }
        }
        if (lbl) {
          lbl.className = 'diff-label text-xs transition-colors ' +
            (active ? styleCfg.labelActive : 'font-semibold text-slate-600 hover:text-[#0b0c0c]');
        }
      }
      if (!initOnly && state.difficulty !== diffVal) {
        state.difficulty = diffVal;
        saveFilters();
        renderQuestions();
      }
    }

    var initDiffIdx = DIFF_ORDER.indexOf(state.difficulty);
    setDifficultyIndex(initDiffIdx >= 0 ? initDiffIdx : 0, true);
    renderAll();

    function scrollToResumeQuestion(preferUnanswered) {
      var listEl = document.getElementById('quiz-list');
      if (!listEl) return;
      var lastUid = getLastQuestionUid();
      var targetCard = null;
      if (!preferUnanswered && lastUid) {
        targetCard = listEl.querySelector('[data-quiz-uid="' + lastUid + '"]');
      }
      if (!targetCard) {
        var cards = listEl.querySelectorAll('[data-quiz-uid]');
        for (var ci = 0; ci < cards.length; ci++) {
          if (!cards[ci].classList.contains('border-l-4')) {
            targetCard = cards[ci];
            break;
          }
        }
      }
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetCard.classList.add('ring-2', 'ring-[#0f62fe]');
        setTimeout(function () { targetCard.classList.remove('ring-2', 'ring-[#0f62fe]'); }, 1600);
      }
    }

    var resumeQuizBtn = document.getElementById('btn-resume-quiz');
    if (resumeQuizBtn) {
      resumeQuizBtn.addEventListener('click', function () {
        if (state.status !== 'all' && state.status !== 'unanswered') {
          state.status = 'all';
          var stSel = document.getElementById('filter-status');
          if (stSel) stSel.value = 'all';
          saveFilters();
          renderQuestions();
        }
        scrollToResumeQuestion(true);
      });
    }

    // Auto-scroll to where the user left off when returning to an in-progress quiz
    var autoResumePref = window.AIPoolCookies.getSettings().autoResumeQuiz !== false;
    if (autoResumePref && !window.location.hash && !state.query) {
      var initStats = window.AIPoolCookies.computeStats(window.AIPOOL_QUIZ_DATA || []);
      if (initStats.answered > 0 && initStats.answered < initStats.total) {
        setTimeout(function () { scrollToResumeQuestion(true); }, 180);
      }
    }

    if (slider) {
      var dragging = false;
      function idxFromPointer(clientX) {
        var rect = slider.getBoundingClientRect();
        var startX = rect.left + rect.width * 0.125;
        var usable = Math.max(1, rect.width * 0.75);
        var ratio = Math.max(0, Math.min(1, (clientX - startX) / usable));
        return Math.round(ratio * (DIFF_ORDER.length - 1));
      }

      for (var st = 0; st < stops.length; st++) {
        stops[st].addEventListener('click', function () {
          setDifficultyIndex(Number(this.getAttribute('data-idx')));
        });
      }

      slider.addEventListener('pointerdown', function (e) {
        var stopBtn = e.target && e.target.closest ? e.target.closest('.diff-stop') : null;
        if (stopBtn) {
          setDifficultyIndex(Number(stopBtn.getAttribute('data-idx')));
        } else {
          setDifficultyIndex(idxFromPointer(e.clientX));
        }
        dragging = true;
      });

      window.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        setDifficultyIndex(idxFromPointer(e.clientX));
      });

      window.addEventListener('pointerup', function () {
        dragging = false;
      });

      window.addEventListener('pointercancel', function () {
        dragging = false;
      });

      slider.addEventListener('keydown', function (e) {
        var curIdx = DIFF_ORDER.indexOf(state.difficulty);
        if (curIdx < 0) curIdx = 0;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          setDifficultyIndex(curIdx + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          setDifficultyIndex(curIdx - 1);
        }
      });
    }

    var resetModal = document.getElementById('qc-reset-modal');
    var resetCancel = document.getElementById('qc-reset-cancel');
    var resetConfirm = document.getElementById('qc-reset-confirm');

    function closeResetModal() {
      if (resetModal) resetModal.classList.add('hidden');
    }

    document.getElementById('btn-reset-quiz').addEventListener('click', function () {
      if (resetModal) resetModal.classList.remove('hidden');
    });

    if (resetCancel) resetCancel.addEventListener('click', closeResetModal);
    if (resetModal) {
      resetModal.addEventListener('click', function (e) {
        if (e.target === resetModal) closeResetModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && resetModal && !resetModal.classList.contains('hidden')) {
        closeResetModal();
      }
    });

    if (resetConfirm) {
      resetConfirm.addEventListener('click', function () {
        window.AIPoolCookies.resetAllQuizzes();
        shuffledOrders = {};
        if (window.AIPoolNav) window.AIPoolNav.updateStatus();
        updateAutoSaveStatus('✓ Sparas automatiskt');
        closeResetModal();
        renderAll();
      });
    }

    document.getElementById('btn-clear-history').addEventListener('click', function () {
      window.AIPoolCookies.clearHistory();
      renderStatsAndTables();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
