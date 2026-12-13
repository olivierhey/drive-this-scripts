/**
 * Drive This – Saved events on the account
 * Version: 1.0.0 (2026-12-14)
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
 * Account elements, built and styled in Webflow, all optional:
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

  /* ── Account elements ── */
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
  }
  function logout() {
    call('DELETE', LOGIN_API, {}).then(function (r) {
      if (!r || !r.ok) return;
      setFlag(null);
      state.loggedIn = false; state.email = null; state.account = null;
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
    style.textContent = '[data-dt-account]:not(.dt-on){display:none!important}';
    (document.head || document.documentElement).appendChild(style);
  } catch (e) { /* ignore */ }

  // Elements that Webflow or the map add later
  function init() { showAccount(); refreshEventButton(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.addEventListener('load', init);

  start();

  // For debugging in the console
  window.DriveThisAccount = { state: state, refresh: start };
})();
