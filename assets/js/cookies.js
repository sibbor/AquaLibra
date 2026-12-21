/* ==========================================================================
   AIPool — Lokal lagring (localStorage) för quiz, inställningar, historik & ritning
   All data sparas i webbläsarens localStorage så att framsteg, inställningar,
   ritningar och kunskapsutveckling över tid bevaras lokalt.
   Eventuella äldre cookies migreras automatiskt till localStorage vid första läsning.
   ========================================================================== */

(function (global) {
  'use strict';

  var COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 365 dagar

  var KEYS = {
    SETTINGS: 'aipool_settings',
    QUIZ_POOL: 'aipool_quiz_pool',
    QUIZ_TEK: 'aipool_quiz_tek',
    QUIZ_LINER: 'aipool_quiz_liner',
    QUIZ_POOLTAK: 'aipool_quiz_pooltak',
    POOL_STATE: 'aipool_pool_state',
    TEK_STATE: 'aipool_tek_state',
    HISTORY: 'aipool_history',
    KC_FILTERS: 'aipool_kc_filters',
    DESIGNER_2D: 'aipool_designer2d',
    SAVED_POOLS: 'aipool_saved_pools',
    POOL_ARMATURES: 'aipool_pool_armatures'
  };

  function setRawCookie(name, value, maxAgeSeconds) {
    var age = typeof maxAgeSeconds === 'number' ? maxAgeSeconds : COOKIE_MAX_AGE;
    var encoded = encodeURIComponent(value);
    document.cookie = name + '=' + encoded + '; max-age=' + age + '; path=/; SameSite=Lax';
  }

  function getRawCookie(name) {
    var prefix = name + '=';
    var parts = document.cookie ? document.cookie.split('; ') : [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf(prefix) === 0) {
        try {
          return decodeURIComponent(parts[i].substring(prefix.length));
        } catch (e) {
          return null;
        }
      }
    }
    return null;
  }

  function deleteCookie(name) {
    document.cookie = name + '=; max-age=0; path=/; SameSite=Lax';
  }

  function readJSON(name, fallback) {
    var raw = getRawCookie(name);
    if (!raw) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(name, obj) {
    try {
      var str = JSON.stringify(obj);
      setRawCookie(name, str);
      return true;
    } catch (e) {
      return false;
    }
  }

  function readLocalJSON(name, fallback) {
    try {
      if (global.localStorage) {
        var raw = global.localStorage.getItem(name);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
        // Migrate legacy cookie data to localStorage once if present
        var legacy = readJSON(name, null);
        if (legacy && typeof legacy === 'object') {
          global.localStorage.setItem(name, JSON.stringify(legacy));
          deleteCookie(name);
          return legacy;
        }
        return fallback;
      }
    } catch (e) {
      /* fallback to cookie */
    }
    return readJSON(name, fallback);
  }

  function writeLocalJSON(name, obj) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(name, JSON.stringify(obj));
        deleteCookie(name);
        return true;
      }
    } catch (e) {
      /* fallback to cookie */
    }
    return writeJSON(name, obj);
  }

  function removeLocalKey(name) {
    try {
      if (global.localStorage) global.localStorage.removeItem(name);
    } catch (e) {
      /* ignore */
    }
    deleteCookie(name);
  }

  function cookiesAvailable() {
    try {
      if (global.localStorage) {
        var lsKey = 'aipool_ls_test';
        global.localStorage.setItem(lsKey, '1');
        var lsOk = global.localStorage.getItem(lsKey) === '1';
        global.localStorage.removeItem(lsKey);
        if (lsOk) return true;
      }
    } catch (e) {
      /* fallback to cookie check */
    }
    if (typeof document === 'undefined') return false;
    var testKey = 'aipool_ck_test';
    setRawCookie(testKey, '1', 60);
    var ok = getRawCookie(testKey) === '1';
    deleteCookie(testKey);
    return ok;
  }

  /* ---------- Settings ---------- */
  function getSettings() {
    var def = {
      installerName: '',
      targetPct: 80,
      showExplanations: true,
      defaultHandbook: 'all'
    };
    var saved = readLocalJSON(KEYS.SETTINGS, {});
    return {
      installerName: typeof saved.installerName === 'string' ? saved.installerName : def.installerName,
      targetPct: typeof saved.targetPct === 'number' ? saved.targetPct : def.targetPct,
      showExplanations: typeof saved.showExplanations === 'boolean' ? saved.showExplanations : def.showExplanations,
      defaultHandbook: typeof saved.defaultHandbook === 'string' ? saved.defaultHandbook : def.defaultHandbook
    };
  }

  function saveSettings(settings) {
    return writeLocalJSON(KEYS.SETTINGS, settings);
  }

  /* ---------- Quiz-svar (Pool & Teknikrum) ---------- */
  function getPoolQuiz() {
    return readLocalJSON(KEYS.QUIZ_POOL, {
      category: 'all',
      subcategory: 'all',
      currentIndex: 0,
      answers: {}
    });
  }

  function savePoolQuiz(quizObj) {
    return writeLocalJSON(KEYS.QUIZ_POOL, {
      category: quizObj.category || 'all',
      subcategory: quizObj.subcategory || 'all',
      currentIndex: Number(quizObj.currentIndex) || 0,
      answers: quizObj.answers || {}
    });
  }

  function getTekQuiz() {
    return readLocalJSON(KEYS.QUIZ_TEK, {
      quizCategory: 'all',
      quizDifficulty: 'all',
      quizIndex: 0,
      quizAnswers: {}
    });
  }

  function saveTekQuiz(quizObj) {
    return writeLocalJSON(KEYS.QUIZ_TEK, {
      quizCategory: quizObj.quizCategory || 'all',
      quizDifficulty: quizObj.quizDifficulty || 'all',
      quizIndex: Number(quizObj.quizIndex) || 0,
      quizAnswers: quizObj.quizAnswers || {}
    });
  }

  function getLinerQuiz() {
    return readLocalJSON(KEYS.QUIZ_LINER, { answers: {} });
  }

  function saveLinerQuiz(quizObj) {
    return writeLocalJSON(KEYS.QUIZ_LINER, {
      answers: (quizObj && quizObj.answers) || {}
    });
  }

  function getPooltakQuiz() {
    return readLocalJSON(KEYS.QUIZ_POOLTAK, { answers: {} });
  }

  function savePooltakQuiz(quizObj) {
    return writeLocalJSON(KEYS.QUIZ_POOLTAK, {
      answers: (quizObj && quizObj.answers) || {}
    });
  }

  /* ---------- Handbook-specific states (checklist, calculator) ---------- */
  function getPoolState() {
    return readLocalJSON(KEYS.POOL_STATE, null);
  }

  function savePoolState(state) {
    if (!state) return false;
    savePoolQuiz(state.quiz || {});
    return writeLocalJSON(KEYS.POOL_STATE, {
      completedSteps: Array.isArray(state.completedSteps) ? state.completedSteps : [],
      calc: state.calc || { length: 8, width: 4, height: 1.5 }
    });
  }

  function getPoolArmatures() {
    var saved = readLocalJSON(KEYS.POOL_ARMATURES, null);
    if (!saved || typeof saved !== 'object') return null;
    return {
      activeCategory: typeof saved.activeCategory === 'string' ? saved.activeCategory : 'skimmer',
      models: saved.models && typeof saved.models === 'object' ? saved.models : {},
      markedComponents: Array.isArray(saved.markedComponents) ? saved.markedComponents : null
    };
  }

  function savePoolArmatures(data) {
    if (!data || typeof data !== 'object') return false;
    return writeLocalJSON(KEYS.POOL_ARMATURES, {
      activeCategory: typeof data.activeCategory === 'string' ? data.activeCategory : 'skimmer',
      models: data.models && typeof data.models === 'object' ? data.models : {},
      markedComponents: Array.isArray(data.markedComponents) ? data.markedComponents : ['skimmer']
    });
  }

  function getTekState() {
    return readLocalJSON(KEYS.TEK_STATE, null);
  }

  function saveTekState(state) {
    if (!state) return false;
    saveTekQuiz({
      quizCategory: state.quizCategory,
      quizDifficulty: state.quizDifficulty,
      quizIndex: state.quizIndex,
      quizAnswers: state.quizAnswers
    });
    return writeLocalJSON(KEYS.TEK_STATE, {
      selectedNode: state.selectedNode || 'pump',
      bypassPct: typeof state.bypassPct === 'number' ? state.bypassPct : 50,
      valveMode: state.valveMode || 'filter',
      equipTab: state.equipTab || 'pump',
      poolLength: state.poolLength || 8,
      poolWidth: state.poolWidth || 4,
      poolDepth: state.poolDepth || 1.4,
      checklistDone: Array.isArray(state.checklistDone) ? state.checklistDone : []
    });
  }

  /* ---------- Aggregated statistics & knowledge levels ---------- */
  function computeStats(questions) {
    var poolQuiz = getPoolQuiz();
    var tekQuiz = getTekQuiz();
    var linerQuiz = getLinerQuiz();
    var pooltakQuiz = getPooltakQuiz();
    var poolAns = poolQuiz.answers || {};
    var tekAns = tekQuiz.quizAnswers || {};
    var linerAns = linerQuiz.answers || {};
    var pooltakAns = pooltakQuiz.answers || {};

    var total = 0;
    var answered = 0;
    var correct = 0;
    var byHandbook = {
      pool: { label: 'Pool (Thermopool)', total: 0, answered: 0, correct: 0 },
      teknikrum: { label: 'Teknikrum & VVS', total: 0, answered: 0, correct: 0 },
      liner: { label: 'Liner', total: 0, answered: 0, correct: 0 },
      pooltak: { label: 'Pooltak', total: 0, answered: 0, correct: 0 }
    };
    var byCategory = {};

    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      total++;
      var hb = byHandbook[q.handbook];
      if (hb) hb.total++;

      if (!byCategory[q.category]) {
        byCategory[q.category] = { category: q.category, handbook: q.handbook, total: 0, answered: 0, correct: 0 };
      }
      byCategory[q.category].total++;

      var userAns;
      if (q.handbook === 'pool') userAns = poolAns[q.rawId];
      else if (q.handbook === 'teknikrum') userAns = tekAns[q.rawId];
      else if (q.handbook === 'liner') userAns = linerAns[q.rawId];
      else if (q.handbook === 'pooltak') userAns = pooltakAns[q.rawId];

      if (userAns !== undefined && userAns !== null) {
        answered++;
        if (hb) hb.answered++;
        byCategory[q.category].answered++;
        if (Number(userAns) === q.correct) {
          correct++;
          if (hb) hb.correct++;
          byCategory[q.category].correct++;
        }
      }
    }

    var pctTotal = total > 0 ? Math.round((correct / total) * 100) : 0;
    var pctAnswered = answered > 0 ? Math.round((correct / answered) * 100) : 0;

    return {
      total: total,
      answered: answered,
      correct: correct,
      pctTotal: pctTotal,
      pctAnswered: pctAnswered,
      byHandbook: byHandbook,
      byCategory: byCategory,
      poolAnswers: poolAns,
      tekAnswers: tekAns,
      linerAnswers: linerAns,
      pooltakAnswers: pooltakAns
    };
  }

  function getKnowledgeLevel(pct, answered) {
    if (answered === 0) return { label: 'Ej påbörjad', badgeClass: 'aipool-tag' };
    if (pct >= 85) return { label: 'Certifierad nivå', badgeClass: 'aipool-tag aipool-tag--green' };
    if (pct >= 65) return { label: 'Godkänd montör', badgeClass: 'aipool-tag' };
    if (pct >= 40) return { label: 'Under träning', badgeClass: 'aipool-tag aipool-tag--amber' };
    return { label: 'Behöver repetition', badgeClass: 'aipool-tag aipool-tag--red' };
  }

  /* ---------- History over time (stored in localStorage: aipool_history) ---------- */
  function getHistory() {
    var list = readLocalJSON(KEYS.HISTORY, []);
    return Array.isArray(list) ? list : [];
  }

  function buildSnapshotEntry(stats, note) {
    return {
      t: Date.now(),
      c: stats.correct,
      a: stats.answered,
      tot: stats.total,
      p: stats.byHandbook.pool.correct,
      ptot: stats.byHandbook.pool.total,
      k: stats.byHandbook.teknikrum.correct,
      ktot: stats.byHandbook.teknikrum.total,
      l: stats.byHandbook.liner.correct,
      ltot: stats.byHandbook.liner.total,
      pt: stats.byHandbook.pooltak.correct,
      pttot: stats.byHandbook.pooltak.total,
      n: note ? String(note).slice(0, 32) : ''
    };
  }

  function recordHistorySnapshot(questions, note) {
    if (!Array.isArray(questions) || questions.length === 0) return getHistory();
    var stats = computeStats(questions);
    var history = getHistory();
    history.push(buildSnapshotEntry(stats, note));
    if (history.length > 100) {
      history = history.slice(history.length - 100);
    }
    writeLocalJSON(KEYS.HISTORY, history);
    return history;
  }

  function upsertAutoHistorySnapshot(questions) {
    if (!Array.isArray(questions) || questions.length === 0) return getHistory();
    var stats = computeStats(questions);
    var history = getHistory();
    var entry = buildSnapshotEntry(stats, 'Auto');
    var last = history.length > 0 ? history[history.length - 1] : null;
    if (last && last.n === 'Auto' && (entry.t - last.t) < 15 * 60 * 1000) {
      history[history.length - 1] = entry;
    } else {
      history.push(entry);
      if (history.length > 100) {
        history = history.slice(history.length - 100);
      }
    }
    writeLocalJSON(KEYS.HISTORY, history);
    return history;
  }

  function clearHistory() {
    removeLocalKey(KEYS.HISTORY);
  }

  function resetAllQuizzes() {
    removeLocalKey(KEYS.QUIZ_POOL);
    removeLocalKey(KEYS.QUIZ_TEK);
    removeLocalKey(KEYS.QUIZ_LINER);
    removeLocalKey(KEYS.QUIZ_POOLTAK);
  }

  function clearPoolSketches() {
    removeLocalKey(KEYS.DESIGNER_2D);
    removeLocalKey(KEYS.SAVED_POOLS);
    removeLocalKey(KEYS.POOL_ARMATURES);
    try { localStorage.removeItem('aipool_last_tool'); } catch (e) { }
  }

  function resetAllData() {
    removeLocalKey(KEYS.SETTINGS);
    removeLocalKey(KEYS.QUIZ_POOL);
    removeLocalKey(KEYS.QUIZ_TEK);
    removeLocalKey(KEYS.QUIZ_LINER);
    removeLocalKey(KEYS.QUIZ_POOLTAK);
    removeLocalKey(KEYS.POOL_STATE);
    removeLocalKey(KEYS.TEK_STATE);
    removeLocalKey(KEYS.HISTORY);
    removeLocalKey(KEYS.KC_FILTERS);
    removeLocalKey(KEYS.DESIGNER_2D);
    removeLocalKey(KEYS.SAVED_POOLS);
    removeLocalKey(KEYS.POOL_ARMATURES);
  }

  function getKnowledgeFilters() {
    var saved = readLocalJSON(KEYS.KC_FILTERS, null);
    if (!saved || typeof saved !== 'object') return null;
    return {
      query: typeof saved.query === 'string' ? saved.query : '',
      handbook: typeof saved.handbook === 'string' ? saved.handbook : 'all',
      category: typeof saved.category === 'string' ? saved.category : 'all',
      difficulty: typeof saved.difficulty === 'string' ? saved.difficulty : 'all',
      status: typeof saved.status === 'string' ? saved.status : 'all'
    };
  }

  function saveKnowledgeFilters(filters) {
    if (!filters || typeof filters !== 'object') return false;
    return writeLocalJSON(KEYS.KC_FILTERS, {
      query: String(filters.query || ''),
      handbook: String(filters.handbook || 'all'),
      category: String(filters.category || 'all'),
      difficulty: String(filters.difficulty || 'all'),
      status: String(filters.status || 'all')
    });
  }

  function getDesigner2D() {
    return readLocalJSON(KEYS.DESIGNER_2D, null);
  }

  function saveDesigner2D(data) {
    return writeLocalJSON(KEYS.DESIGNER_2D, data);
  }

  function getSavedPools() {
    var list = readLocalJSON(KEYS.SAVED_POOLS, []);
    return Array.isArray(list) ? list : [];
  }

  function saveNamedPool(name, data) {
    var list = getSavedPools();
    var cleanName = String(name || '').trim();
    if (!cleanName) return list;
    var found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === cleanName) {
        list[i].data = data;
        list[i].updatedAt = Date.now();
        found = true;
        break;
      }
    }
    if (!found) {
      list.push({ name: cleanName, data: data, updatedAt: Date.now() });
    }
    writeLocalJSON(KEYS.SAVED_POOLS, list);
    return list;
  }

  function deleteNamedPool(name) {
    var list = getSavedPools().filter(function (p) { return p.name !== name; });
    writeLocalJSON(KEYS.SAVED_POOLS, list);
    return list;
  }

  function renameNamedPool(oldName, newName) {
    var cleanNew = String(newName || '').trim();
    if (!cleanNew) return { ok: false, reason: 'empty' };
    var list = getSavedPools();
    var target = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === cleanNew && list[i].name !== oldName) {
        return { ok: false, reason: 'duplicate' };
      }
      if (list[i].name === oldName) {
        target = list[i];
      }
    }
    if (!target) return { ok: false, reason: 'not_found' };
    target.name = cleanNew;
    if (target.data && typeof target.data === 'object') target.data.n = cleanNew;
    target.updatedAt = Date.now();
    writeLocalJSON(KEYS.SAVED_POOLS, list);
    return { ok: true, name: cleanNew };
  }

  global.AIPoolCookies = {
    KEYS: KEYS,
    cookiesAvailable: cookiesAvailable,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getPoolQuiz: getPoolQuiz,
    savePoolQuiz: savePoolQuiz,
    getTekQuiz: getTekQuiz,
    saveTekQuiz: saveTekQuiz,
    getLinerQuiz: getLinerQuiz,
    saveLinerQuiz: saveLinerQuiz,
    getPooltakQuiz: getPooltakQuiz,
    savePooltakQuiz: savePooltakQuiz,
    getPoolState: getPoolState,
    savePoolState: savePoolState,
    getPoolArmatures: getPoolArmatures,
    savePoolArmatures: savePoolArmatures,
    getTekState: getTekState,
    saveTekState: saveTekState,
    computeStats: computeStats,
    getKnowledgeLevel: getKnowledgeLevel,
    getHistory: getHistory,
    recordHistorySnapshot: recordHistorySnapshot,
    upsertAutoHistorySnapshot: upsertAutoHistorySnapshot,
    clearHistory: clearHistory,
    clearPoolSketches: clearPoolSketches,
    getKnowledgeFilters: getKnowledgeFilters,
    saveKnowledgeFilters: saveKnowledgeFilters,
    resetAllQuizzes: resetAllQuizzes,
    resetAllData: resetAllData,
    getDesigner2D: getDesigner2D,
    saveDesigner2D: saveDesigner2D,
    getSavedPools: getSavedPools,
    saveNamedPool: saveNamedPool,
    deleteNamedPool: deleteNamedPool,
    renameNamedPool: renameNamedPool
  };
})(window);
