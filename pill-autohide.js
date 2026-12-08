/* Drive This – Car Event Map
   Pill auto-hide v1.3 – hides the title pill on mobile while the user is
   actually moving the map or swiping the event cards.

   v1.3 (2026-12-08)
   - A tap no longer hides the pill. Only a real gesture does: a finger
     that moves (touchmove), a wheel, or a scroll the user caused.
   - Scrolls the page causes on its own are ignored. Before, the "Saved"
     filter emptied the card list, the list jumped back to the start, that
     scroll counted as interaction and the pill (with the filter button)
     vanished for 3.5 s.
   - Comes back 1.2 s after the gesture ends instead of 3.5 s.
   Ignores the event drawer, filters and the pill itself. */
(function () {
  if (window.matchMedia('(min-width: 768px)').matches) return;

  var TRIGGERS = '.mapboxgl-canvas-container, .cru-ncf-map-item-list';
  var IGNORE = '.map-title-pill, .ncf-filter-options-wrapper, .cru-ncf-map-filter';
  var SHOW_AFTER = 1200;   // ms after the last movement
  var MOMENTUM = 800;      // ms after the finger lifts, scrolls still count

  function init() {
    var pill = document.querySelector('.map-title-pill');
    if (!pill) { console.warn('[DT] Pill auto-hide: .map-title-pill not found'); return; }
    console.log('[DT] Pill auto-hide v1.3 active');

    var timer, touching = false, liftedAt = 0, startX = 0, startY = 0;

    function inTrigger(t) {
      return t && t.closest && t.closest(TRIGGERS) && !t.closest(IGNORE);
    }
    function hide() {
      pill.classList.add('is-hidden');
      clearTimeout(timer);
      timer = setTimeout(show, SHOW_AFTER);
    }
    function show() {
      if (touching) { timer = setTimeout(show, SHOW_AFTER); return; }
      pill.classList.remove('is-hidden');
    }

    document.addEventListener('touchstart', function (e) {
      if (!inTrigger(e.target)) return;
      touching = true;
      var p = e.touches[0];
      startX = p.clientX; startY = p.clientY;
    }, { capture: true, passive: true });

    document.addEventListener('touchmove', function (e) {
      if (!touching) return;
      var p = e.touches[0];
      // A few pixels of jitter on a tap are not a pan
      if (Math.abs(p.clientX - startX) + Math.abs(p.clientY - startY) < 10) return;
      hide();
    }, { capture: true, passive: true });

    function lift() {
      if (!touching) return;
      touching = false;
      liftedAt = Date.now();
      if (pill.classList.contains('is-hidden')) {
        clearTimeout(timer);
        timer = setTimeout(show, SHOW_AFTER);
      }
    }
    document.addEventListener('touchend', lift, { capture: true, passive: true });
    document.addEventListener('touchcancel', lift, { capture: true, passive: true });

    // Card list: only scrolls during or right after a swipe count
    document.addEventListener('scroll', function (e) {
      if (!inTrigger(e.target)) return;
      if (touching || Date.now() - liftedAt < MOMENTUM) hide();
    }, { capture: true, passive: true });

    document.addEventListener('wheel', function (e) {
      if (inTrigger(e.target)) hide();
    }, { capture: true, passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
