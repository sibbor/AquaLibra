/* ==========================================================================
   AquaLibra — Shared Handbook Behavior:
   1. Smooth scrolling to modules
   2. Floating left-edge current module indicator + "Till toppen"
   3. Animated fullscreen lightbox for all SVG illustrations
   ========================================================================== */

(function () {
  'use strict';

  function initSmoothModuleLinks() {
    var links = document.querySelectorAll('.aipool-module-link[href^="#"]');
    for (var i = 0; i < links.length; i++) {
      links[i].addEventListener('click', function (e) {
        var targetId = this.getAttribute('href').slice(1);
        var target = document.getElementById(targetId);
        if (!target) return;
        e.preventDefault();
        var topY = target.getBoundingClientRect().top + window.scrollY - 78;
        window.scrollTo({ top: Math.max(0, topY), behavior: 'smooth' });
      });
    }
  }

  function initFloatingModuleBox() {
    var sections = Array.prototype.slice.call(
      document.querySelectorAll('section[id^="steg-"], section[id^="modul-"], [data-floating-section]')
    );
    if (sections.length === 0) return;

    var box = document.createElement('aside');
    box.id = 'aqualibra-floating-module';
    box.className = 'aqualibra-floating-module';
    box.setAttribute('aria-label', 'Aktivt avsnitt');
    box.innerHTML =
      '<div class="aqualibra-floating-kicker" id="aqualibra-fm-kicker">Steg 1</div>' +
      '<div class="aqualibra-floating-title" id="aqualibra-fm-title"></div>' +
      '<button type="button" id="aqualibra-fm-top" class="aqualibra-floating-top">↑ Till toppen</button>';
    document.body.appendChild(box);

    var isScrollingToTop = false;
    var scrollTopTimer = null;

    document.getElementById('aqualibra-fm-top').addEventListener('click', function () {
      isScrollingToTop = true;
      box.classList.remove('is-visible');
      if (scrollTopTimer) clearTimeout(scrollTopTimer);
      scrollTopTimer = setTimeout(function () {
        isScrollingToTop = false;
      }, 950);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    function updateActiveModule() {
      var scrollY = window.scrollY;
      if (scrollY <= 20) {
        isScrollingToTop = false;
        if (scrollTopTimer) { clearTimeout(scrollTopTimer); scrollTopTimer = null; }
      }
      if (isScrollingToTop || scrollY < 260) {
        box.classList.remove('is-visible');
        return;
      }
      box.classList.add('is-visible');

      var activeIdx = -1;
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].offsetParent === null) continue;
        var rect = sections[i].getBoundingClientRect();
        if (activeIdx === -1 || rect.top <= 180) activeIdx = i;
      }
      if (activeIdx === -1) {
        box.classList.remove('is-visible');
        return;
      }

      var sec = sections[activeIdx];
      var num = activeIdx + 1;
      var h2 = sec.querySelector('h2');
      var kickerText = sec.getAttribute('data-floating-kicker') || ('Steg ' + num);
      var titleText = sec.getAttribute('data-floating-title') || (h2 ? h2.textContent.trim() : ('Steg ' + num));
      document.getElementById('aqualibra-fm-kicker').textContent = kickerText;
      document.getElementById('aqualibra-fm-title').textContent = titleText;
    }

    window.addEventListener('scroll', updateActiveModule, { passive: true });
    updateActiveModule();
  }

  function initIllustrationLightbox() {
    var overlay = document.createElement('div');
    overlay.id = 'aqualibra-lightbox';
    overlay.className = 'aqualibra-lightbox';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML =
      '<div class="aqualibra-lightbox-card">' +
        '<div class="aqualibra-lightbox-head">' +
          '<span id="aqualibra-lb-title" class="font-bold text-sm text-[#162e51]">Illustration</span>' +
          '<button type="button" id="aqualibra-lb-close" aria-label="Stäng" class="aipool-close-btn px-3 py-1.5 text-xs font-bold border border-slate-800 bg-white rounded hover:bg-slate-100"><span class="aipool-close-label">Stäng</span> <span aria-hidden="true">✕</span></button>' +
        '</div>' +
        '<div id="aqualibra-lb-stage" class="aqualibra-lightbox-stage"></div>' +
      '</div>';
    document.body.appendChild(overlay);

    var stage = document.getElementById('aqualibra-lb-stage');
    var titleEl = document.getElementById('aqualibra-lb-title');

    function closeLb() {
      overlay.classList.remove('is-open');
      setTimeout(function () {
        if (!overlay.classList.contains('is-open')) stage.innerHTML = '';
      }, 220);
    }

    function openLb(svgNode, title) {
      stage.innerHTML = '';
      var clone = svgNode.cloneNode(true);
      clone.removeAttribute('width');
      clone.removeAttribute('height');
      clone.style.width = '100%';
      clone.style.height = 'auto';
      clone.style.maxWidth = '100%';
      clone.style.maxHeight = '72vh';
      stage.appendChild(clone);
      titleEl.textContent = title || 'Teknisk illustration';
      overlay.classList.add('is-open');
    }

    document.getElementById('aqualibra-lb-close').addEventListener('click', closeLb);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeLb();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay.classList.contains('is-open')) closeLb();
    });

    // Attach to all large SVGs inside handbooks
    var svgs = document.querySelectorAll('.module-section svg');
    for (var i = 0; i < svgs.length; i++) {
      (function (svg) {
        if (svg.closest('.schematic-zoom-trigger') || svg.closest('button') || svg.hasAttribute('data-no-auto-lightbox') || svg.getAttribute('aria-hidden') === 'true') return; // Handled separately or UI icon
        var vb = svg.getAttribute('viewBox');
        if (!vb) return;
        svg.style.cursor = 'zoom-in';
        svg.title = 'Klicka för att förstora till helskärm';
        svg.addEventListener('click', function () {
          var label = svg.getAttribute('aria-label') || 'Teknisk illustration';
          openLb(svg, label);
        });
      })(svgs[i]);
    }

    // Override/enhance existing .schematic-zoom-trigger buttons to use smooth animated lightbox
    var triggers = document.querySelectorAll('.schematic-zoom-trigger');
    for (var t = 0; t < triggers.length; t++) {
      triggers[t].addEventListener('click', function (e) {
        var svg = this.querySelector('svg');
        if (!svg) return;
        e.stopImmediatePropagation();
        var title = this.getAttribute('data-lb-title') || svg.getAttribute('aria-label') || 'Illustration';
        openLb(svg, title);
      }, true);
    }
  }

  function initHeaderQuizProgress() {
    var widgets = document.querySelectorAll('.aqualibra-header-quiz[data-handbook]');
    if (!widgets.length || !window.AIPoolCookies || !window.AIPOOL_QUIZ_DATA) return;
    var stats = window.AIPoolCookies.computeStats(window.AIPOOL_QUIZ_DATA);
    for (var i = 0; i < widgets.length; i++) {
      var w = widgets[i];
      var hb = w.getAttribute('data-handbook');
      var bucket = stats.byHandbook && stats.byHandbook[hb];
      if (!bucket) continue;
      var pct = bucket.total > 0 ? Math.round((bucket.correct / bucket.total) * 100) : 0;
      var pctEl = w.querySelector('.aqualibra-header-quiz-pct');
      var fillEl = w.querySelector('.aqualibra-header-quiz-fill');
      if (pctEl) pctEl.textContent = pct + '%';
      if (fillEl) fillEl.style.width = pct + '%';
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initSmoothModuleLinks();
    initFloatingModuleBox();
    initIllustrationLightbox();
    initHeaderQuizProgress();
  });
})();
