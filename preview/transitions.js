/* Aegis Stream — INSTANT page switches (Home / Stream / Escrow / Vault).
   Why it used to lag seconds: a normal navigation re-downloaded and
   re-parsed the 787KB app bundle on every page, and cross-document
   View Transitions hold the old page on screen until the new page
   renders — so a tap appeared to do nothing, then jumped.
   Now: all four pages are fetched into memory up front, and a tap
   swaps the page content in place (same document, bundle stays
   loaded, live figures and form entries are preserved in snapshots).
   The glide still plays, over content that is already there.
   Falls back to a real navigation if anything is unavailable.
   Never intercepts external, new-tab, modified, or anchor clicks. */
(function () {
  try {
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var ORDER = { 'index.html': 0, '': 0, 'stream.html': 1, 'escrow.html': 2, 'vault.html': 3 };
    var pageOf = function (path) { return (path || '').split('/').pop(); };
    var current = pageOf(location.pathname) || 'index.html';
    var root = document.documentElement;
    var cache = {};   /* page -> {title, wrapHTML} ready to swap in */
    var pending = {}; /* page -> Promise */
    var scrolls = {};

    var load = function (page) {
      if (cache[page]) return Promise.resolve(cache[page]);
      if (pending[page]) return pending[page];
      pending[page] = fetch(new URL(page, location.href).href, { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(function (html) {
          var doc = new DOMParser().parseFromString(html, 'text/html');
          var wrap = doc.querySelector('.wrap');
          if (!wrap) throw new Error('no wrap');
          cache[page] = { title: doc.title, wrapHTML: wrap.innerHTML };
          return cache[page];
        })
        .catch(function (e) { delete pending[page]; throw e; });
      return pending[page];
    };
    /* Fetch the other three pages immediately (each ~10KB): by the
       time a finger reaches the nav, every switch is already local. */
    Object.keys(ORDER).forEach(function (page) {
      if (page && page !== current) load(page).catch(function () {});
    });

    var internalPage = function (a) {
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return null;
      var href = a.getAttribute('href');
      if (!href || href.charAt(0) === '#') return null;
      var url;
      try { url = new URL(href, location.href); } catch (e) { return null; }
      if (url.origin !== location.origin) return null;
      var dest = pageOf(url.pathname) || 'index.html';
      if (!(dest in ORDER) || dest === current) return null;
      return { url: url, dest: dest };
    };

    var reinit = function () {
      if (window.__aegisBind) window.__aegisBind();
      if (window.__aegisMotion2) window.__aegisMotion2();
      if (window.__aegisMotion3) window.__aegisMotion3();
    };

    var swap = function (dest, entry, push, url) {
      /* Snapshot the page we are leaving, live figures and all,
         so coming back is instant too and nothing resets. */
      var wrap = document.querySelector('.wrap');
      if (!wrap) return false;
      /* innerHTML does not carry live form values; bake them into
         attributes so the snapshot restores exactly what was typed. */
      wrap.querySelectorAll('input,select,textarea').forEach(function (el) {
        if (el.type === 'checkbox' || el.type === 'radio') {
          if (el.checked) el.setAttribute('checked', ''); else el.removeAttribute('checked');
        } else if (el.tagName === 'SELECT') {
          el.querySelectorAll('option').forEach(function (o) {
            if (o.selected) o.setAttribute('selected', ''); else o.removeAttribute('selected');
          });
        } else { el.setAttribute('value', el.value); }
      });
      cache[current] = { title: document.title, wrapHTML: wrap.innerHTML };
      scrolls[current] = window.scrollY;
      var dir = ORDER[dest] > ORDER[current] ? 'forward' : 'back';
      root.setAttribute('data-aegis-dir', dir);
      var apply = function () {
        /* Preserve the live header/nav node across swaps: recreating it
           repainted its backdrop blur and made the nav vanish for a
           split second on every page switch. */
        var oldHeader = wrap.querySelector('.topbar');
        wrap.innerHTML = entry.wrapHTML;
        var newHeader = wrap.querySelector('.topbar');
        if (oldHeader && newHeader) {
          newHeader.replaceWith(oldHeader);
          oldHeader.className = newHeader.className;
          oldHeader.querySelectorAll('.navlink').forEach(function (a) {
            a.classList.toggle('active', pageOf(new URL(a.href).pathname) === dest);
          });
        }
        document.title = entry.title;
        current = dest;
        if (push) history.pushState({ aegisPage: dest }, '', url.href);
        window.scrollTo(0, push ? 0 : (scrolls[dest] || 0));
        reinit();
      };
      /* Synchronous swap: even same-document View Transitions defer
         the DOM change by 50-200ms while capturing snapshots, which
         is exactly the lag being removed. The new page is on screen
         in the same frame as the tap; the glide plays over it. */
      apply();
      if (!reduced) {
        root.classList.remove('aegis-entering');
        void wrap.offsetWidth; /* restart the enter glide */
        root.classList.add('aegis-entering');
        setTimeout(function () { root.classList.remove('aegis-entering'); }, 400);
      }
      return true;
    };

    var go = function (hit, push) {
      if (cache[hit.dest]) { swap(hit.dest, cache[hit.dest], push, hit.url); return; }
      /* Not cached yet (tapped within the first moments): fetch, then
         swap; if that stalls, fall back to a real navigation. */
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; location.href = hit.url.href; }
      }, 1500);
      load(hit.dest).then(function (entry) {
        if (done) return; done = true; clearTimeout(timer);
        swap(hit.dest, entry, push, hit.url);
      }).catch(function () {
        if (!done) { done = true; clearTimeout(timer); location.href = hit.url.href; }
      });
    };

    document.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var hit = internalPage(ev.target.closest && ev.target.closest('a[href]'));
      if (!hit) return;
      ev.preventDefault();
      go(hit, true);
    });

    window.addEventListener('popstate', function () {
      var dest = pageOf(location.pathname) || 'index.html';
      if (!(dest in ORDER) || dest === current) return;
      go({ dest: dest, url: new URL(location.href) }, false);
    });

    /* bfcache restore must never strand the page mid-transition. */
    window.addEventListener('pageshow', function (ev) {
      if (ev.persisted) root.classList.remove('aegis-entering');
    });
  } catch (e) { /* router is an enhancement; plain links still work */ }
})();
