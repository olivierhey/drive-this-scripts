/**
 * Drive This – Saved events on the account
 * Version: 1.1.2 (2026-12-14)
 *
 * v1.1.2: the chip of a logged-in visitor reads "Logged in" instead of
 *         "Account". The one-time hint is set in the light weight of the
 *         search field and has more room around the text.
 * v1.1.1: the open menu and the hint close as soon as the map is touched
 *         or dragged. On phones the title and the buttons hide while the
 *         map is dragged, and the menu used to stay behind on its own.
 *         On phones the menu always opens to the right of the title card;
 *         before, a short address let it open across the card.
 * v1.1.0: brings its own account control, so nothing has to be built in
 *         Webflow. On the map a chip sits in the filter row next to
 *         "Saved": "Log in", or "Account" with a small menu (address,
 *         My spots, My cards, Log out). On any page, the first event
 *         saved without a login shows a one-time hint.
 *         Pages that carry their own [data-dt-account] elements keep
 *         those and get no chip.
 *
 * Keeps the saved events (localStorage key dt_favorites) in step with the
 * account of the Cards app (/cards/login), so they are the same on every
 * device. Without a login nothing changes: the list stays in the browser.
 *
 * Does not touch the existing scripts. It reads and writes the same
 * storage key and speaks the same event:
 *  - listens to dt:favorite-toggled and reports each change to the account
 *  - when the account's list differs from this browser's, it writes the
 *    list and fires dt:favorite-toggled per changed event, with
 *    detail.synced = true, so pins, list bookmarks, the Saved filter and
 *    the calendar export refresh. dt-track.js (v1.0.1) ignores those.
 *
 * Rules:
 *  - First time this browser meets an account: its own saved events and
 *    the account's are joined.
 *  - After that the account wins. Otherwise an event removed on the phone
 *    would come back from the laptop.
 *  - Logged out (here or in the Cards app): this browser forgets the list.
 *    It stays on the account.
 *
 * Own account elements, built and styled in Webflow, all optional. Use
 * them only if the built-in chip is not wanted on a page:
 *  [data-dt-account="out"]     shown when the visitor can log in but has not.
 *                              The element, or the first link inside it,
 *                              gets the login address.
 *  [data-dt-account="in"]      shown when logged in.
 *  [data-dt-account="hint"]    shown when not logged in and at least one
 *                              event is saved ("log in to keep them").
 *                              Links inside get the login address too.
 *  [data-dt-account-email]     gets the address as text.
 *  [data-dt-account-logout]    a click logs out.
 * The script hides all [data-dt-account] elements until it knows which
 * to show. To avoid a flash before it loads, add this to the site head:
 *   <style>[data-dt-account]:not(.dt-on){display:none!important}</style>
 *
 * While the login is in preview only, the server answers "open: false"
 * for everyone else and the script does nothing at all.
 *
 * Load on the map page, the event template and any page with account
 * elements. Order relative to the other scripts does not matter.
 */
(function () {
  'use strict';

  var API = '/cards/api/saved';
  var LOGIN_API = '/cards/api/login';
  var LOGIN_PAGE = '/cards/login';
  var KEY = 'dt_favorites';
  var FLAG = 'dt_saved_account';

  var state = { ready: false, open: false, loggedIn: false, email: null, account: null };
  var pending = [];   // changes made before the first answer arrived

  /* ── Storage ── */
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(v) ? v.filter(function (s) { return typeof s === 'string' && s; }) : [];
    } catch (e) { return []; }
  }
  function getFlag() { try { return localStorage.getItem(FLAG); } catch (e) { return null; } }
  function setFlag(v) {
    try { if (v) localStorage.setItem(FLAG, v); else localStorage.removeItem(FLAG); } catch (e) { /* private mode */ }
  }

  // Make this browser's list equal to `next` and tell the other scripts
  // what changed.
  function apply(next) {
    var prev = read();
    var added = next.filter(function (s) { return prev.indexOf(s) < 0; });
    var removed = prev.filter(function (s) { return next.indexOf(s) < 0; });
    if (!added.length && !removed.length) return;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { return; }
    added.forEach(function (s) { announce(s, true); });
    removed.forEach(function (s) { announce(s, false); });
    refreshEventButton();
  }
  function announce(slug, isFavorited) {
    try {
      window.dispatchEvent(new CustomEvent('dt:favorite-toggled', {
        detail: { slug: slug, isFavorited: isFavorited, synced: true }
      }));
    } catch (e) { /* a listener in another script failed */ }
  }
  // The button on the event page only updates on click (event-page.js).
  function refreshEventButton() {
    var dt = window.DriveThis;
    var btn = document.getElementById('dt-event-favorite');
    if (!btn || !dt || !dt.DT || !dt.DT.slug || !dt.Favorites) return;
    try { dt.Favorites.updateButton(btn, read().indexOf(dt.DT.slug) >= 0); } catch (e) { /* ignore */ }
  }

  /* ── Server ── */
  function call(method, url, body) {
    var opts = { method: method, credentials: 'same-origin', headers: { 'content-type': 'application/json' } };
    if (body !== undefined) { opts.body = JSON.stringify(body); opts.keepalive = true; }
    return fetch(url, opts).then(function (r) { return r.json(); }).catch(function () { return null; });
  }
  function report(slug, saved) { return call('PUT', API, { slug: slug, saved: saved }); }

  // A change the visitor made here
  window.addEventListener('dt:favorite-toggled', function (e) {
    var d = (e && e.detail) || {};
    if (d.synced || !d.slug) return;
    if (!state.ready) { pending.push({ slug: d.slug, saved: !!d.isFavorited }); return; }
    if (state.loggedIn) report(d.slug, !!d.isFavorited);
    else if (d.isFavorited) hint();
    showAccount();
  });

  function start() {
    call('GET', API).then(function (d) {
      // No answer or login not available for this visitor: leave everything alone
      if (!d || !d.open) { state.ready = true; pending = []; showAccount(); return; }
      state.open = true;
      state.loggedIn = !!d.loggedIn;
      state.email = d.email || null;
      state.account = d.account || null;

      if (!state.loggedIn) {
        // Was logged in on this browser, is not any more: forget the list
        if (getFlag()) { setFlag(null); apply([]); }
        finish();
        return;
      }
      if (getFlag() === state.account) {
        // Known account: the account wins, plus whatever was clicked meanwhile
        var next = Array.isArray(d.slugs) ? d.slugs.slice() : [];
        pending.forEach(function (p) {
          var i = next.indexOf(p.slug);
          if (p.saved && i < 0) next.push(p.slug);
          if (!p.saved && i >= 0) next.splice(i, 1);
          report(p.slug, p.saved);
        });
        apply(next);
        finish();
        return;
      }
      // First meeting: join this browser's list with the account's
      call('POST', API, { slugs: read() }).then(function (r) {
        if (r && r.ok && Array.isArray(r.slugs)) {
          var joined = r.slugs.slice();
          // Removed while waiting: take it out again
          pending.forEach(function (p) {
            var i = joined.indexOf(p.slug);
            if (!p.saved && i >= 0) { joined.splice(i, 1); report(p.slug, false); }
            if (p.saved && i < 0) { joined.push(p.slug); report(p.slug, true); }
          });
          setFlag(state.account);
          apply(joined);
        }
        finish();
      });
    });
  }
  function finish() { state.ready = true; pending = []; showAccount(); }


  /* ── Built-in account control ── */
  var HINT_FLAG = 'dt_login_hint';
  var ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="2"/><path d="M4 21c0-4.2 3.6-7 8-7s8 2.8 8 7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  // Same measures as the "Saved" chip (map-extras.js) and the calendar button
  var UI_CSS =
    '.dt-account{position:relative;display:flex}' +
    '.dt-account-chip{display:flex;align-items:center;gap:8px;height:44px;padding:8px 16px;border:0;border-radius:4px;' +
      'background:rgba(255,255,255,.1);color:#fff;font:500 14px/18px Sonnygothic,Arial,sans-serif;white-space:nowrap;' +
      'cursor:pointer;text-decoration:none;transition:background-color .3s}' +
    '.dt-account-chip:hover,.dt-account-chip[aria-expanded="true"]{background:rgba(255,255,255,.2)}' +
    // Menu and hint sit at the end of <body>, above everything, and are placed
    // under the chip by place(). Inside the filter row they would end up
    // behind the title card on phones.
    '.dt-account-menu{position:fixed;z-index:9999;min-width:200px;max-width:calc(100vw - 16px);padding:8px;' +
      'border-radius:4px;background:#17171b;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 12px 32px rgba(0,0,0,.5);' +
      'font:500 14px/18px Sonnygothic,Arial,sans-serif;color:#fff}' +
    '.dt-account-menu[hidden]{display:none}' +
    '.dt-account-mail{padding:8px 10px 10px;color:rgba(255,255,255,.6);font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.dt-account-menu a,.dt-account-menu button{display:block;width:100%;padding:10px;border:0;border-radius:3px;background:none;' +
      'color:#fff;font:inherit;text-align:left;text-decoration:none;cursor:pointer}' +
    '.dt-account-menu a:hover,.dt-account-menu button:hover{background:rgba(255,255,255,.1)}' +
    '.dt-account-menu hr{height:1px;margin:6px 0;border:0;background:rgba(255,255,255,.12)}' +
    // The hint: under the chip on the map (place()), at the bottom of the screen elsewhere
    '.dt-account-hint{position:fixed;left:50%;bottom:24px;z-index:9999;transform:translateX(-50%);width:max-content;max-width:min(320px,calc(100vw - 32px));box-sizing:border-box;' +
      'padding:16px 20px;border-radius:4px;background:#fff;color:#111;box-shadow:0 12px 32px rgba(0,0,0,.4);' +
      'font:300 14px/20px Sonnygothic,Arial,sans-serif;text-decoration:none;text-wrap:balance;opacity:0;transition:opacity .3s}' +
    '.dt-account-hint.dt-placed{bottom:auto;transform:none}' +
    '.dt-account-hint.dt-on{opacity:1}' +
    '.dt-account-hint u{font-weight:500;text-underline-offset:3px}' +
    '@media (max-width:479px){.dt-account-chip{padding:8px 13px}.dt-account-label{display:none}}';

  function ownElements() { return document.querySelectorAll('[data-dt-account]').length > 0; }

  // The chip in the filter row of the map. Returns null on pages without that row.
  function chip() {
    if (!state.open || ownElements()) {
      var old = document.getElementById('dt-account'), oldMenu = document.getElementById('dt-account-menu');
      if (old) old.remove();
      if (oldMenu) oldMenu.remove();
      return null;
    }
    var row = document.querySelector('.ncf-filter-options-wrapper');
    if (!row) return null;
    var box = document.getElementById('dt-account');
    if (!box) {
      box = document.createElement('div');
      box.id = 'dt-account';
      box.className = 'dt-account';
      box.innerHTML = '<a class="dt-account-chip" href="' + LOGIN_PAGE + '">' + ICON + '<span class="dt-account-label"></span></a>';
    }
    if (box.parentNode !== row) row.appendChild(box);
    if (!document.getElementById('dt-account-menu')) {
      var menu = document.createElement('div');
      menu.id = 'dt-account-menu';
      menu.className = 'dt-account-menu';
      menu.hidden = true;
      menu.innerHTML =
        '<div class="dt-account-mail"></div>' +
        '<a href="/cards/spots">My spots</a>' +
        '<a href="/cards/collection">My cards</a>' +
        '<hr><button type="button" data-dt-account-logout>Log out</button>';
      document.body.appendChild(menu);
    }
    return box;
  }
  // Put a fixed element under the chip: right edges aligned where there is
  // room, otherwise left edges, and always inside the screen.
  function place(el) {
    var a = document.querySelector('.dt-account-chip');
    if (!a) return false;
    el.style.maxWidth = '';
    var r = a.getBoundingClientRect(), w = el.offsetWidth, vw = document.documentElement.clientWidth, m = 8;
    var left = r.right - w;
    if (left < m || vw < 480) {
      // Phone: the title card sits to the left of the chip. Start at the
      // chip's left edge and take only the width that is free to the right,
      // whatever the length of the address in the menu.
      el.style.maxWidth = Math.max(180, vw - r.left - m) + 'px';
      w = el.offsetWidth;
      left = Math.min(r.left, vw - w - m);
    }
    if (left < m) left = m;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(r.bottom + 8) + 'px';
    return true;
  }
  function closeMenu() {
    var menu = document.getElementById('dt-account-menu'), a = document.querySelector('.dt-account-chip');
    if (menu) menu.hidden = true;
    if (a && a.hasAttribute('aria-expanded')) a.setAttribute('aria-expanded', 'false');
  }
  function showChip() {
    var box = chip();
    if (!box) return;
    var a = box.querySelector('.dt-account-chip');
    var label = box.querySelector('.dt-account-label');
    if (state.loggedIn) {
      label.textContent = 'Logged in';
      a.setAttribute('href', '/cards/spots');
      a.setAttribute('aria-haspopup', 'true');
      a.setAttribute('aria-label', 'Logged in, account menu');
      if (!a.hasAttribute('aria-expanded')) a.setAttribute('aria-expanded', 'false');
      document.querySelector('#dt-account-menu .dt-account-mail').textContent = state.email || '';
    } else {
      label.textContent = 'Log in';
      a.setAttribute('href', loginUrl());
      a.setAttribute('aria-label', 'Log in');
      a.removeAttribute('aria-haspopup');
      a.removeAttribute('aria-expanded');
      closeMenu();
    }
  }
  // Logged in: the chip opens the menu. Logged out: it is a plain link.
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target : null;
    var onChip = t ? t.closest('.dt-account-chip') : null;
    if (onChip && state.loggedIn) {
      e.preventDefault();
      var menu = document.getElementById('dt-account-menu');
      if (!menu) return;
      menu.hidden = !menu.hidden;
      if (!menu.hidden) place(menu);
      onChip.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
      return;
    }
    if (!t || !t.closest('.dt-account-menu')) closeMenu();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('resize', closeMenu);
  // A touch or press anywhere else closes menu and hint at once, before a
  // drag of the map begins. In the capture phase, so the map cannot swallow it.
  function pressedOutside(e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (t && (t.closest('.dt-account-menu') || t.closest('.dt-account-chip') || t.closest('.dt-account-hint'))) return;
    closeMenu();
    var h = document.querySelector('.dt-account-hint');
    if (h) h.remove();
  }
  document.addEventListener('pointerdown', pressedOutside, true);
  document.addEventListener('touchstart', pressedOutside, { capture: true, passive: true });

  // Once per browser: the first event saved without a login
  function hint() {
    if (!state.ready || !state.open || state.loggedIn || ownElements()) return;
    try { if (localStorage.getItem(HINT_FLAG)) return; localStorage.setItem(HINT_FLAG, '1'); } catch (e) { return; }
    var h = document.createElement('a');
    h.className = 'dt-account-hint';
    h.href = loginUrl();
    h.innerHTML = 'Saved on this device only. <u>Log in</u> to have your saved events on every device.';
    document.body.appendChild(h);
    if (place(h)) h.classList.add('dt-placed');
    setTimeout(function () { h.classList.add('dt-on'); }, 30);
    setTimeout(function () { h.classList.remove('dt-on'); setTimeout(function () { h.remove(); }, 400); }, 8000);
  }

  /* ── Own account elements ([data-dt-account]) ── */
  function loginUrl() {
    return LOGIN_PAGE + '?back=' + encodeURIComponent(window.location.pathname + window.location.search);
  }
  function showAccount() {
    var saved = read().length;
    var els = document.querySelectorAll('[data-dt-account]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], kind = el.getAttribute('data-dt-account'), on = false;
      if (kind === 'out') on = state.open && !state.loggedIn;
      else if (kind === 'in') on = state.open && state.loggedIn;
      else if (kind === 'hint') on = state.open && !state.loggedIn && saved > 0;
      el.classList.toggle('dt-on', on);
      if (on && (kind === 'out' || kind === 'hint')) {
        var links = el.tagName === 'A' ? [el] : el.querySelectorAll('a');
        for (var j = 0; j < links.length; j++) links[j].setAttribute('href', loginUrl());
      }
    }
    var mails = document.querySelectorAll('[data-dt-account-email]');
    for (var k = 0; k < mails.length; k++) mails[k].textContent = state.email || '';
    showChip();
  }
  function logout() {
    call('DELETE', LOGIN_API, {}).then(function (r) {
      if (!r || !r.ok) return;
      setFlag(null);
      state.loggedIn = false; state.email = null; state.account = null;
      closeMenu();
      apply([]);
      showAccount();
    });
  }
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-dt-account-logout]') : null;
    if (!t) return;
    e.preventDefault();
    logout();
  });

  // Hidden until the script knows which to show
  try {
    var style = document.createElement('style');
    style.textContent = '[data-dt-account]:not(.dt-on){display:none!important}' + UI_CSS;
    (document.head || document.documentElement).appendChild(style);
  } catch (e) { /* ignore */ }

  // Elements that Webflow or the map add later
  function init() { showAccount(); refreshEventButton(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.addEventListener('load', init);

  // The filter row of the map is built late and can be rebuilt: keep the chip in it
  var tries = 0;
  var keep = setInterval(function () {
    if (state.ready && state.open) showChip();
    if (++tries > 40) clearInterval(keep);
  }, 500);

  start();

  // For debugging in the console
  window.DriveThisAccount = { state: state, refresh: start };
})();
