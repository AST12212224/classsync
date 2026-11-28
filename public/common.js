var $ = function (id) { return document.getElementById(id); };
// On a 401 the access token has expired: get a new one with the refresh cookie once, then retry.
// A 401 always comes before the request does anything, so retrying a POST is safe.
var refreshing = null, sessionGone = false, wasLoggedIn = false;
function refreshOnce() {
  refreshing = refreshing || fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
    .then(function (x) {
      // 409: another tab refreshed a moment ago; its new cookies are already in the browser
      if (x.status === 409) return new Promise(function (ok) { setTimeout(function () { ok(true); }, 300); });
      return x.ok;
    }, function () { return false; })
    .then(function (ok) { refreshing = null; return ok; });
  return refreshing;
}
// The session ended while the page was open: say so once and reload into the logged-out view.
function sessionEnded() {
  if (sessionGone) return;
  sessionGone = true;
  if (typeof teardownStaffNotifications === 'function') teardownStaffNotifications();
  if (!wasLoggedIn) return;
  toast('Your session has ended. Please log in again.');
  setTimeout(function () { location.reload(); }, 2500);
}
function api(path, method, body, retried) {
  var authCall = path.indexOf('/auth/') === 0;
  var headers = body ? { 'Content-Type': 'application/json' } : {};
  var token = null;
  try { token = localStorage.getItem('cs_access_token'); } catch (e) {}
  if (token && !authCall) {
    headers['Authorization'] = 'Bearer ' + token;
  }
  return fetch('/api' + path, {
    method: method || 'GET',
    headers: headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include'
  }).then(function (r) {
    if (r.status === 401 && !authCall && !retried && !sessionGone) {
      return refreshOnce().then(function (ok) {
        if (ok) return api(path, method, body, true);
        sessionEnded();
        var e = new Error('Please log in.'); e.status = 401; throw e;
      });
    }
    if (r.ok && !authCall) wasLoggedIn = true;
    if (r.ok && (path === '/auth/verify-otp' || path === '/auth/complete-registration')) sessionGone = false;
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (d.token) {
        try { localStorage.setItem('cs_access_token', d.token); } catch (e) {}
      }
      if (!r.ok) { var e = new Error(d.error || 'Something went wrong.'); e.status = r.status; throw e; }
      if (path === '/me') {
        if (d && d.user && isStaff(d.user)) initStaffNotifications(d.user);
        else teardownStaffNotifications();
      }
      return d;
    });
  });
}
function toast(m) {
  var t = $('toast'); t.textContent = m; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, 2600);
}
// el('div', 'cls', 'text', [children]): builds elements with textContent, never innerHTML for user data
function el(tag, cls, text, kids) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  (kids || []).forEach(function (k) { if (k) e.appendChild(k); });
  return e;
}
function fillSelect(sel, items, placeholder) {
  sel.innerHTML = '';
  if (placeholder) sel.appendChild(el('option', null, placeholder)).value = '';
  items.forEach(function (it) {
    var o = el('option', null, it.label != null ? it.label : it); o.value = it.value != null ? it.value : it; sel.appendChild(o);
  });
}

// Sample lists until the official ones arrive (see session notes, section 11)
var COURSES = ['MCA', 'Computer Engineering', 'Information Technology', 'Electronics & Telecom', 'Data Science', 'AI & ML'];
var BATCHES = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'];
var SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return { value: i, label: 'Semester ' + i }; });
var DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
var SLOTS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17]; // one-hour timetable slots, 8 AM to 6 PM
var ROLES = { student: 'Student', teacher: 'Teacher', admin: 'Admin', superadmin: 'Super admin' };
var TYPES = { classroom: 'Classroom', lab: 'Lab' };
function hh(h) { return (h < 10 ? '0' : '') + h + ':00'; }
// '14:30' -> '2:30 PM' (all times are India time, sent by the server)
function t12(t) {
  var h = Number(t.slice(0, 2)), m = t.slice(3, 5);
  return (h % 12 || 12) + ':' + m + (h < 12 ? ' AM' : ' PM');
}
function slotLabel(h) { return t12(hh(h)) + '–' + t12(hh(h + 1)); }
// Booking times: 08:00 to 18:00 in 15-minute steps
var TIMES = (function () {
  var out = [], pad = function (n) { return (n < 10 ? '0' : '') + n; };
  for (var m = 8 * 60; m <= 18 * 60; m += 15) out.push(pad(m / 60 | 0) + ':' + pad(m % 60));
  return out;
})();
function isAdmin(u) { return !!u && (u.role === 'admin' || u.role === 'superadmin'); }
function isStaff(u) { return !!u && (u.role === 'teacher' || u.role === 'admin' || u.role === 'superadmin'); }

function logoutTo(url) {
  teardownStaffNotifications();
  try { localStorage.removeItem('cs_access_token'); } catch (e) {}
  api('/auth/logout', 'POST').catch(function () {}).then(function () { location.href = url || '/'; });
}

// ---------- Staff Live Room Notifications (SSE + Bell Feed) ----------
var notifState = {
  userId: null,
  items: [],
  unread: 0,
  lastReadId: 0,
  open: false,
  abort: null,
  timer: null,
  retryMs: 1500,
  wired: false,
};

function bellSvg() {
  var ns = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  var p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9');
  var p2 = document.createElementNS(ns, 'path');
  p2.setAttribute('d', 'M10.3 21a1.94 1.94 0 0 0 3.4 0');
  svg.appendChild(p1);
  svg.appendChild(p2);
  return svg;
}

function fmtNotifAgo(iso) {
  if (!iso) return 'Just now';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return 'Today';
  var diff = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diff < 45) return 'Just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  return d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
}

function notifToastText(n) {
  var verb = n.action === 'freed' ? 'freed' : (n.source === 'class' ? 're-held' : 'blocked');
  var span = (n.from_time && n.to_time) ? (' (' + t12(n.from_time) + '–' + t12(n.to_time) + ')') : '';
  return n.room_name + ' ' + verb + span + ' · ' + n.actor_name;
}

function ensureNotifDom() {
  var wrap = $('notifWrap');
  var btn = $('notifBtn');
  var markBtn = $('notifMarkRead');
  if (!wrap) {
    var who = document.querySelector('.who');
    if (!who) return null;

    var badge = el('span', 'notif-badge', '');
    badge.id = 'notifBadge';
    badge.hidden = true;

    btn = el('button', 'notif-btn', null, [bellSvg(), badge]);
    btn.id = 'notifBtn';
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Room notifications');
    btn.setAttribute('title', 'Room notifications');

    markBtn = el('button', 'small', 'Mark all read');
    markBtn.id = 'notifMarkRead';
    markBtn.type = 'button';

    var head = el('div', 'notif-head', null, [
      el('div', null, null, [el('b', null, 'Room updates'), el('span', 'hint', ' · Today')]),
      markBtn,
    ]);
    var list = el('div', 'notif-list');
    list.id = 'notifList';
    var pop = el('div', 'notif-pop', null, [head, list]);
    pop.id = 'notifPop';
    pop.hidden = true;
    pop.setAttribute('role', 'region');
    pop.setAttribute('aria-label', "Today's room updates");

    wrap = el('div', 'notif-wrap', null, [btn, pop]);
    wrap.id = 'notifWrap';

    var themeBtn = $('themeToggle');
    if (themeBtn && themeBtn.parentNode === who) who.insertBefore(wrap, themeBtn);
    else who.appendChild(wrap);
  }

  if (btn && !btn.dataset.wired) {
    btn.dataset.wired = '1';
    btn.onclick = function (e) {
      e.stopPropagation();
      setNotifOpen(!notifState.open);
    };
  }
  if (markBtn && !markBtn.dataset.wired) {
    markBtn.dataset.wired = '1';
    markBtn.onclick = function (e) {
      e.stopPropagation();
      markAllNotificationsRead();
    };
  }

  if (!notifState.wired) {
    notifState.wired = true;
    document.addEventListener('click', function (e) {
      if (!notifState.open) return;
      var w = $('notifWrap');
      if (w && !w.contains(e.target)) setNotifOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && notifState.open) setNotifOpen(false);
    });
  }
  return wrap;
}

function setNotifOpen(open) {
  notifState.open = !!open;
  var pop = $('notifPop'), btn = $('notifBtn');
  if (pop) pop.hidden = !notifState.open;
  if (btn) btn.setAttribute('aria-expanded', String(notifState.open));
  if (notifState.open) renderNotifPanel();
}

function renderNotifPanel() {
  var badge = $('notifBadge'), list = $('notifList'), markBtn = $('notifMarkRead');
  if (badge) {
    badge.hidden = notifState.unread <= 0;
    badge.textContent = notifState.unread > 99 ? '99+' : String(notifState.unread);
  }
  if (markBtn) markBtn.disabled = notifState.unread <= 0;
  if (!list) return;
  list.textContent = '';

  if (!notifState.items.length) {
    list.appendChild(el('div', 'empty notif-empty', 'No room blocks or releases from staff yet today.'));
    return;
  }

  notifState.items.forEach(function (n) {
    var statusLabel = n.action === 'freed'
      ? (n.source === 'class' ? 'Class freed today' : 'Room freed')
      : (n.source === 'class' ? 'Class re-held' : 'Room blocked');
    var slotSpan = (n.from_time && n.to_time) ? (t12(n.from_time) + '–' + t12(n.to_time)) : '';
    var detailParts = [n.floor_name, slotSpan, n.subject, n.batch].filter(Boolean);
    var cls = 'notif-item ' + (n.action === 'freed' ? 'freed' : 'blocked') + (n.read ? '' : ' unread');

    var row = el('a', cls, null, [
      el('div', 'notif-item-top', null, [
        el('strong', null, n.room_name + ' · ' + statusLabel),
        el('span', 'hint num', fmtNotifAgo(n.created_at)),
      ]),
      el('div', 'notif-item-sub', detailParts.join(' · ')),
      el('div', 'notif-item-meta', null, [
        el('span', 'hint', 'By ' + n.actor_name),
        n.room_id ? el('span', 'notif-go', '3D map →') : null,
      ]),
    ]);
    row.href = n.room_id ? ('/map.html?room=' + encodeURIComponent(n.room_id)) : '/';
    row.onclick = function () {
      if (!n.read) markAllNotificationsRead(n.id);
    };
    list.appendChild(row);
  });
}

function syncNotifUnread() {
  notifState.unread = notifState.items.reduce(function (cnt, x) { return cnt + (x.read ? 0 : 1); }, 0);
  renderNotifPanel();
}

function markAllNotificationsRead(upToId) {
  var maxId = upToId || notifState.items.reduce(function (m, x) { return Math.max(m, Number(x.id) || 0); }, 0);
  if (!maxId) return;
  api('/notifications/read', 'POST', { up_to_id: maxId }).then(function (d) {
    var readId = Number(d.last_read_id || maxId);
    notifState.lastReadId = Math.max(notifState.lastReadId, readId);
    notifState.items.forEach(function (x) { if (Number(x.id) <= notifState.lastReadId) x.read = true; });
    syncNotifUnread();
  }).catch(function () {});
}

function fetchNotifications() {
  return api('/notifications').then(function (d) {
    if (!notifState.userId) return;
    notifState.lastReadId = Number(d.last_read_id) || 0;
    notifState.items = Array.isArray(d.items) ? d.items : [];
    syncNotifUnread();
  }).catch(function () {});
}

function handleIncomingNotification(evt) {
  if (!evt || !evt.id || !notifState.userId) return;
  if (evt.actor_id && evt.actor_id === notifState.userId) return;
  if (notifState.items.some(function (x) { return Number(x.id) === Number(evt.id); })) return;
  evt.read = Number(evt.id) <= notifState.lastReadId;
  notifState.items.unshift(evt);
  if (notifState.items.length > 60) notifState.items.length = 60;
  syncNotifUnread();
  toast(notifToastText(evt));
  window.dispatchEvent(new CustomEvent('cs-room-activity', { detail: evt }));
}

function dispatchSseBlock(rawBlock) {
  var eventName = 'message';
  var dataLines = [];
  rawBlock.split(/\r?\n/).forEach(function (line) {
    if (!line || line.charAt(0) === ':') return;
    if (line.indexOf('event:') === 0) eventName = line.slice(6).trim();
    else if (line.indexOf('data:') === 0) dataLines.push(line.slice(5).trim());
  });
  if (!dataLines.length) return;
  if (eventName === 'notification') {
    try { handleIncomingNotification(JSON.parse(dataLines.join('\n'))); } catch (e) {}
  }
}

function connectNotificationStream(userId, syncFirst) {
  if (notifState.userId !== userId) return;
  if (notifState.abort) { try { notifState.abort.abort(); } catch (e) {} }
  clearTimeout(notifState.timer);

  var ctrl = new AbortController();
  notifState.abort = ctrl;

  var headers = {};
  try {
    var tok = localStorage.getItem('cs_access_token');
    if (tok) headers['Authorization'] = 'Bearer ' + tok;
  } catch (e) {}

  fetch('/api/notifications/stream', {
    method: 'GET',
    headers: headers,
    credentials: 'include',
    signal: ctrl.signal,
  }).then(function (r) {
    if (r.status === 401 && !sessionGone) {
      return refreshOnce().then(function (ok) {
        if (ok && notifState.userId === userId) {
          scheduleStreamReconnect(userId, true, 300);
        }
      });
    }
    if (r.status === 403 || !r.ok || !r.body) {
      if (r.status === 403) teardownStaffNotifications();
      else scheduleStreamReconnect(userId, true);
      return;
    }

    notifState.retryMs = 1500;
    if (syncFirst) fetchNotifications();

    var reader = r.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';

    function pump() {
      return reader.read().then(function (res) {
        if (notifState.userId !== userId || ctrl.signal.aborted) return;
        if (res.done) {
          scheduleStreamReconnect(userId, true);
          return;
        }
        buf += decoder.decode(res.value, { stream: true });
        var parts = buf.split(/\r?\n\r?\n/);
        buf = parts.pop() || '';
        parts.forEach(dispatchSseBlock);
        return pump();
      });
    }
    return pump();
  }).catch(function () {
    if (notifState.userId === userId && !ctrl.signal.aborted) {
      scheduleStreamReconnect(userId, true);
    }
  });
}

function scheduleStreamReconnect(userId, syncFirst, forcedMs) {
  if (notifState.userId !== userId) return;
  clearTimeout(notifState.timer);
  var delay = forcedMs != null ? forcedMs : notifState.retryMs;
  if (forcedMs == null) notifState.retryMs = Math.min(notifState.retryMs * 2, 15000);
  notifState.timer = setTimeout(function () {
    connectNotificationStream(userId, syncFirst);
  }, delay);
}

function initStaffNotifications(u) {
  if (!u || !isStaff(u)) { teardownStaffNotifications(); return; }
  ensureNotifDom();
  var wrap = $('notifWrap');
  if (wrap) wrap.hidden = false;
  if (notifState.userId === u.id) return;
  teardownStaffNotifications(true);
  notifState.userId = u.id;
  notifState.retryMs = 1500;
  if (wrap) wrap.hidden = false;
  fetchNotifications().then(function () {
    connectNotificationStream(u.id, false);
  });
}

function teardownStaffNotifications(keepDom) {
  notifState.userId = null;
  notifState.items = [];
  notifState.unread = 0;
  notifState.lastReadId = 0;
  clearTimeout(notifState.timer);
  if (notifState.abort) { try { notifState.abort.abort(); } catch (e) {} notifState.abort = null; }
  setNotifOpen(false);
  var wrap = $('notifWrap');
  if (wrap) {
    if (keepDom) wrap.hidden = false;
    else wrap.hidden = true;
  }
}

function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('cs_theme', theme); } catch (e) {}
  var btn = $('themeToggle');
  if (btn) {
    var dark = theme === 'dark';
    var label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    btn.setAttribute('aria-pressed', String(dark));
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    var sun = btn.querySelector('.ico-sun'), moon = btn.querySelector('.ico-moon');
    if (sun && moon) { sun.style.display = dark ? 'inline-block' : 'none'; moon.style.display = dark ? 'none' : 'inline-block'; }
  }
  window.dispatchEvent(new CustomEvent('cs-theme-change', { detail: { theme: theme } }));
}
(function initThemeToggle() {
  var btn = $('themeToggle');
  applyTheme(getTheme());
  if (btn) btn.onclick = function () { applyTheme(getTheme() === 'dark' ? 'light' : 'dark'); };
})();

