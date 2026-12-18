/* Aegis Stream loader gate: play on first open and on refresh only.
   In-site navigation (same tab session, not a reload) skips it. */
(function () {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || null;
    var type = nav ? nav.type : (performance.navigation && performance.navigation.type === 1 ? 'reload' : 'navigate');
    var seen = false;
    try { seen = sessionStorage.getItem('aegisLoaderSeen') === '1'; } catch (e) {}
    if (type !== 'reload' && seen) return;
    try { sessionStorage.setItem('aegisLoaderSeen', '1'); } catch (e) {}
    document.documentElement.classList.add('aegis-loading');
    var done = function () {
      document.documentElement.classList.remove('aegis-loading');
      var el = document.getElementById('aegisLoader');
      if (el && el.parentNode) el.parentNode.removeChild(el);
    };
    /* Slow-mo sequence ends ~3.7s, fade .7s; remove just after. */
    setTimeout(done, 4500);
    /* bfcache restore must never replay or strand the overlay. */
    window.addEventListener('pageshow', function (ev) { if (ev.persisted) done(); });
  } catch (e) { /* loader is decorative; never block the page */ }
})();
