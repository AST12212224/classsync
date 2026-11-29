var user = null, profile = {}, building = { floors: [], now: null }, teachers = [];
var expandedFloors = {}, selRoom = null, sched = null;
var filterMode = 'all', searchQuery = '', didInitFloor = false;
var studentEditing = false, teacherEditing = false, studentExplorerOpen = false;
var studentSchedTab = 'today', studentRows = [];
var istBaselineSec = null, istFetchedAtMs = 0, lastCountdownBlock = null, liveSyncPending = false;

fillSelect($('sCourse'), COURSES, 'Select');
fillSelect($('sSem'), SEMESTERS, 'Select');
fillSelect($('sBatch'), BATCHES, 'Select');

function hasStudentProfile() {
  return !!(profile.course && profile.semester && profile.batch);
}
function hasTeacherProfile() {
  return !!(user && user.name && (profile.courses || profile.free_place || profile.free_location));
}
function currentIstSec() {
  if (istBaselineSec == null) return 0;
  return istBaselineSec + Math.floor((Date.now() - istFetchedAtMs) / 1000);
}
function currentIstHHMM() {
  var sec = currentIstSec();
  var h = Math.floor(sec / 3600) % 24;
  var m = Math.floor((sec % 3600) / 60);
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}
function hasExpiredOccupiedRoom(hhmm) {
  var floors = building.floors || [];
  return floors.some(function (f) {
    return f.rooms.some(function (r) {
      return (r.busy && r.busy.to <= hhmm) || (!r.busy && r.next_at && r.next_at <= hhmm);
    });
  });
}
function fmtCountdown(sec) {
  sec = Math.max(0, Math.floor(sec));
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return h > 0 ? h + 'h ' + pad(m) + 'm ' + pad(s) + 's' : m + 'm ' + pad(s) + 's';
}

function init() {
  return api('/me').then(function (d) {
    user = d.user; profile = d.profile || {};
    studentEditing = !hasStudentProfile();
    teacherEditing = !hasTeacherProfile();
  })
    .catch(function () { user = null; })
    .then(function () {
      if (!user) return;
      return Promise.all([loadBuilding(), loadTeachers()]).catch(function (e) { toast(e.message); });
    })
    .then(function () { renderAuth(); if (user && user.role === 'student') loadMyDay(); });
}

function loadBuilding() {
  return api('/building').then(function (d) {
    building = d;
    if (d.now && d.now.time) {
      istBaselineSec = Number(d.now.time.slice(0, 2)) * 3600 + Number(d.now.time.slice(3, 5)) * 60 + (Number(d.now.seconds) || 0);
      istFetchedAtMs = Date.now();
      lastCountdownBlock = Math.floor(istBaselineSec / 900);
    }
    if (!didInitFloor && d.floors && d.floors.length) {
      expandedFloors[d.floors[0].id] = true;
      didInitFloor = true;
    }
    var stamp = DAYS[d.now.day] + ', ' + t12(d.now.time) + ' IST';
    $('updated').textContent = stamp;
    if ($('kpiUpdated')) $('kpiUpdated').textContent = 'Updated ' + t12(d.now.time) + ' IST';
  });
}

function loadTeachers() { return api('/teachers').then(function (rows) { teachers = rows; renderDir(); }); }

function renderProfileBars() {
  if (!user) return;
  if (user.role === 'student') {
    var saved = hasStudentProfile();
    var showForm = studentEditing || !saved;
    $('studentSummaryBar').hidden = showForm;
    $('studentFormWrap').hidden = !showForm;
    $('cancelStudentEdit').hidden = !saved;
    if (saved) {
      $('studentSummaryTitle').textContent = profile.course + ' · Semester ' + profile.semester + ' · Batch ' + profile.batch;
      $('studentSummarySub').textContent = 'Saved class profile';
    }
  } else if (user.role === 'teacher') {
    var tSaved = hasTeacherProfile();
    var tShowForm = teacherEditing || !tSaved;
    $('teacherSummaryBar').hidden = tShowForm;
    $('teacherFormWrap').hidden = !tShowForm;
    $('cancelTeacherEdit').hidden = !tSaved;
    if (tSaved) {
      $('teacherSummaryTitle').textContent = user.name;
      var loc = profile.free_place ? (profile.free_place === 'office_desk' ? 'Office desk' : 'Classroom') + (profile.free_location ? ' (' + profile.free_location + ')' : '') : '';
      $('teacherSummarySub').textContent = [profile.courses, loc && 'When free: ' + loc].filter(Boolean).join(' · ') || 'Availability details saved';
    }
  }
}

function renderCampusVisibility() {
  if (!user) {
    $('campusExplorerBar').hidden = true;
    $('campusSection').hidden = true;
    return;
  }
  var isStudent = user.role === 'student';
  $('campusExplorerBar').hidden = !isStudent;
  $('campusSection').hidden = isStudent && !studentExplorerOpen;
  if (isStudent && $('toggleCampusExplorer')) {
    $('toggleCampusExplorer').setAttribute('aria-expanded', String(studentExplorerOpen));
    $('toggleCampusExplorer').textContent = studentExplorerOpen ? 'Hide rooms & faculty' : 'Explore rooms & faculty';
  }
}

function renderAuth() {
  var on = !!user, role = on ? user.role : '';
  if (on && isStaff(user)) initStaffNotifications(user);
  else teardownStaffNotifications();
  $('loginBtn').hidden = on; $('logoutBtn').hidden = !on;
  $('mapLink').hidden = !on; $('adminLink').hidden = !isAdmin(user); $('ttLink').hidden = !isAdmin(user);
  $('whoami').textContent = on ? ROLES[role] + ' · ' + user.email : '';
  $('gate').hidden = on;
  $('studentPanel').hidden = role !== 'student';
  $('teacherPanel').hidden = role !== 'teacher';
  if (role === 'student') {
    $('sSem').value = profile.semester || ''; $('sCourse').value = profile.course || ''; $('sBatch').value = profile.batch || '';
  } else if (role === 'teacher') {
    $('tName').value = user.name || ''; $('tCourses').value = profile.courses || '';
    $('tPlace').value = profile.free_place || ''; $('tWhere').value = profile.free_location || '';
  }
  renderProfileBars();
  renderCampusVisibility();
  renderKpis();
  renderTower();
  renderInspector();
}

function renderKpis() {
  if (!user) return;
  var total = 0, occ = 0, labs = 0, floors = building.floors || [];
  floors.forEach(function (f) {
    f.rooms.forEach(function (r) {
      total += 1;
      if (r.busy) occ += 1;
      if (r.type === 'lab') labs += 1;
    });
  });
  var free = total - occ;
  $('kpiTotal').textContent = String(total);
  $('kpiFree').textContent = String(free);
  $('kpiOcc').textContent = String(occ);
  $('kpiFloors').textContent = String(floors.length);
  $('kpiFreeSub').textContent = total ? Math.round((free / total) * 100) + '% open across campus' : 'No rooms configured';
  $('kpiLabsSub').textContent = labs + ' lab' + (labs === 1 ? '' : 's') + ' · ' + (total - labs) + ' classroom' + ((total - labs) === 1 ? '' : 's');
  if ($('campusSummarySub')) {
    $('campusSummarySub').textContent = total
      ? free + ' free · ' + occ + ' occupied across ' + floors.length + ' floor' + (floors.length === 1 ? '' : 's')
      : 'No rooms configured yet';
  }
}

// ---- filtering & search ----
function matchesRoom(r, f, q) {
  if (filterMode === 'free' && r.busy) return false;
  if (filterMode === 'occ' && !r.busy) return false;
  if (filterMode === 'lab' && r.type !== 'lab') return false;
  if (!q) return true;
  var hay = [
    f.name,
    'floor ' + f.level,
    r.name,
    TYPES[r.type] || r.type,
    r.busy ? r.busy.subject : '',
    r.busy ? r.busy.faculty : '',
    r.busy ? r.busy.batch : ''
  ].filter(Boolean).join(' ').toLowerCase();
  return hay.indexOf(q) >= 0;
}

// ---- building: floors stacked top to bottom, rooms green (free) or red (occupied) ----
function renderTower() {
  var t = $('tower'); t.innerHTML = '';
  if (!user) return;
  if (!building.floors.length) {
    t.appendChild(el('div', 'empty', isAdmin(user) ? 'No floors yet. Add floors and rooms from the Admin page.' : 'No rooms have been set up yet.'));
    t.firstChild.style.padding = '18px';
    return;
  }

  var q = searchQuery.trim().toLowerCase();
  var filtering = filterMode !== 'all' || q.length > 0;
  var visibleFloors = 0;
  var allOpen = true;

  building.floors.forEach(function (f) {
    var filteredRooms = f.rooms.filter(function (r) { return matchesRoom(r, f, q); });
    var floorNameMatch = q && f.name.toLowerCase().indexOf(q) >= 0 && filterMode === 'all';
    if (filtering && !filteredRooms.length && !floorNameMatch) return;

    visibleFloors += 1;
    var showList = filtering ? filteredRooms : f.rooms;
    var isOpen = filtering ? true : !!expandedFloors[f.id];
    if (!isOpen) allOpen = false;

    var used = f.rooms.filter(function (r) { return r.busy; }).length;
    var total = f.rooms.length;
    var d = el('div', 'floor' + (isOpen ? ' open' : ''));

    var countKids = [
      el('span', 'nf', (total - used) + ' free'),
      document.createTextNode(' · '),
      el('span', used ? 'no' : 'zero', used + ' occupied')
    ];
    if (filtering) {
      countKids.push(document.createTextNode(' · ' + showList.length + ' shown'));
    }
    var counts = el('span', 'num', null, countKids);
    var bar = el('span', 'bar', null, [el('div')]);
    bar.firstChild.style.width = (total ? used / total * 100 : 0) + '%';

    var b = el('button', 'fbtn', null, [
      el('span', 'fnum', f.level === 0 ? 'G' : String(f.level)),
      el('span', 'fname', null, [el('b', null, f.name), counts]),
      total ? bar : null,
      el('span', 'chev', '▸')
    ]);
    b.type = 'button';
    b.setAttribute('aria-expanded', String(isOpen));
    b.onclick = function () {
      expandedFloors[f.id] = !isOpen;
      renderTower();
    };
    d.appendChild(b);

    if (isOpen) {
      var w = el('div', 'rooms'), g = el('div', 'grid');
      if (!showList.length) {
        w.appendChild(el('div', 'empty', total ? 'No rooms match the active filter on this floor.' : 'No rooms on this floor yet.'));
      } else {
        showList.forEach(function (r) {
          var x = el('button', 'rsel', null, [
            el('span', 'rn', null, [
              el('b', null, r.name),
              r.type === 'lab' ? el('span', 'rtype', 'Lab') : null
            ]),
            el('small', null, r.busy ? 'Busy till ' + t12(r.busy.to) : (r.next_at ? 'Free till ' + t12(r.next_at) : 'Free now'))
          ]);
          x.type = 'button';
          x.setAttribute('aria-label', r.name + (r.type === 'lab' ? ' lab' : '') + (r.busy ? ', occupied' : ', free') + ': inspect schedule');
          x.onclick = function () { selectRoom(r.id); };
          g.appendChild(el('div', 'room' + (r.busy ? ' occ' : '') + (selRoom === r.id ? ' sel' : ''), null, [x, tileAction(r)]));
        });
        w.appendChild(g);
      }
      d.appendChild(w);
    }
    t.appendChild(d);
  });

  if (!visibleFloors) {
    var emptyWrap = el('div', 'empty');
    emptyWrap.style.padding = '20px';
    emptyWrap.appendChild(el('p', null, 'No floors or rooms match your current filter.'));
    var resetBtn = el('button', 'small mt-sm', 'Reset filters');
    resetBtn.type = 'button';
    resetBtn.onclick = resetFilters;
    emptyWrap.appendChild(resetBtn);
    t.appendChild(emptyWrap);
  }

  var toggleBtn = $('toggleAllFloors');
  if (toggleBtn) {
    toggleBtn.disabled = filtering;
    toggleBtn.textContent = allOpen && visibleFloors ? 'Collapse all' : 'Expand all';
  }
}

function resetFilters() {
  filterMode = 'all';
  searchQuery = '';
  $('roomSearch').value = '';
  Array.prototype.forEach.call($('filterSeg').querySelectorAll('button'), function (b) {
    b.setAttribute('aria-pressed', b.dataset.filter === 'all' ? 'true' : 'false');
  });
  renderTower();
}

Array.prototype.forEach.call($('filterSeg').querySelectorAll('button'), function (b) {
  b.onclick = function () {
    filterMode = b.dataset.filter;
    Array.prototype.forEach.call($('filterSeg').querySelectorAll('button'), function (other) {
      other.setAttribute('aria-pressed', other === b ? 'true' : 'false');
    });
    renderTower();
  };
});

$('roomSearch').oninput = function () {
  searchQuery = this.value;
  renderTower();
};

$('toggleAllFloors').onclick = function () {
  var floors = building.floors || [];
  var allOpen = floors.length && floors.every(function (f) { return !!expandedFloors[f.id]; });
  floors.forEach(function (f) { expandedFloors[f.id] = !allOpen; });
  renderTower();
};

// ---- hold / free straight from a room tile (teachers and admins) ----
function holdStart() {
  var n = building.now ? building.now.time : '00:00';
  return TIMES.filter(function (t) { return t <= n; }).pop() || TIMES[0];
}
function holdTimes() { var start = holdStart(); return TIMES.filter(function (t) { return t >= start; }); }
function clampEndTime(fromVal, ends, nextFrom) {
  var limit = nextFrom && fromVal < nextFrom ? ends.filter(function (t) { return t <= nextFrom; }) : ends;
  var pool = limit.length ? limit : ends;
  return pool[Math.min(3, pool.length - 1)];
}
function openHold(r) {
  var times = holdTimes(), from = $('hFrom'), to = $('hTo');
  if (times.length < 2) {
    toast('Booking hours (8:00 AM–6:00 PM IST) have ended for today.');
    return;
  }
  var opts = function (list) { return list.map(function (t) { return { value: t, label: t12(t) }; }); };
  var fillTo = function () {
    var ends = times.filter(function (t) { return t > from.value; }), keep = to.value;
    fillSelect(to, opts(ends));
    to.value = ends.indexOf(keep) >= 0 ? keep : clampEndTime(from.value, ends, r.next_at);
  };
  $('hTitle').textContent = 'Hold ' + r.name; $('hErr').textContent = '';
  var hHint = $('hdlg').querySelector('.hint');
  if (hHint) {
    hHint.textContent = r.next_at
      ? 'Free until ' + t12(r.next_at) + ' today. Pick when you will use the room (15-minute steps).'
      : 'Pick when you will use the room today, in 15-minute steps.';
  }
  fillSelect(from, opts(times.slice(0, -1)));
  from.value = times[0]; to.value = ''; fillTo();
  from.onchange = function () {
    var ends = times.filter(function (t) { return t > from.value; });
    fillSelect(to, opts(ends));
    to.value = clampEndTime(from.value, ends, r.next_at);
  };
  $('hOk').disabled = false;
  $('hOk').onclick = function () {
    $('hOk').disabled = true; $('hErr').textContent = '';
    api('/rooms/' + r.id + '/bookings', 'POST', { faculty: user.name, from: from.value, to: to.value })
      .then(function () { $('hdlg').close(); return refreshAfterChange(); })
      .then(function () { toast(r.name + ' held ' + t12(from.value) + ' to ' + t12(to.value)); })
      .catch(function (e) {
        $('hErr').textContent = e.message;
        $('hOk').disabled = false;
        if (e.status === 409) refreshAfterChange().catch(function () {});
      });
  };
  $('hdlg').showModal(); from.focus();
}
$('hCancel').onclick = function () { $('hdlg').close(); };

function tileAction(r) {
  if (!isStaff(user)) return null;
  var b, run;
  if (!r.busy) {
    if (holdTimes().length < 2) return null;
    b = el('button', 'ract hold', 'Hold');
    b.type = 'button';
    b.setAttribute('aria-label', 'Hold ' + r.name);
    b.onclick = function () { openHold(r); };
    return b;
  } else if (r.busy.kind === 'class' || r.busy.created_by === user.id || isAdmin(user)) {
    b = el('button', 'ract free', 'Release');
    b.type = 'button';
    b.setAttribute('aria-label', 'Release ' + r.name);
    run = r.busy.kind === 'class'
      ? function () { return api('/classes/' + r.busy.id + '/free', 'POST').then(function () { return r.name + ' released for today'; }); }
      : function () { return api('/bookings/' + r.busy.id, 'DELETE').then(function () { return r.name + ' released'; }); };
  } else {
    return el('small', 'by', 'Held by ' + r.busy.faculty);
  }
  b.onclick = function () {
    b.disabled = true;
    run().then(function (msg) { return refreshAfterChange().then(function () { toast(msg); }); })
      .catch(function (e) { toast(e.message); b.disabled = false; });
  };
  return b;
}

// ---- Live Room Inspector (sticky right pane) ----
function selectRoom(id) {
  selRoom = selRoom === id ? null : id;
  sched = null;
  renderTower();
  renderInspector();
  if (selRoom) {
    loadSched();
    if (window.innerWidth <= 1020 && $('inspectorPanel')) {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      $('inspectorPanel').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
    }
  }
}

function loadSched() {
  var id = selRoom;
  return api('/rooms/' + id + '/schedule').then(function (d) {
    if (selRoom !== id) return;
    sched = d;
    renderInspector();
  }).catch(function (e) { toast(e.message); });
}

function renderInspector() {
  var host = $('inspectorBody');
  if (!host) return;
  host.innerHTML = '';
  if (!user) return;
  if (!selRoom) {
    host.appendChild(el('div', 'inspector-empty', null, [
      el('b', null, 'Live room inspector'),
      el('span', null, 'Select any room tile from the building directory to inspect today\u2019s schedule, live occupancy, and hold controls.')
    ]));
    return;
  }
  host.appendChild(detail());
}

function detail() {
  var d = el('div', 'detail'); d.id = 'roomDetail';
  if (!sched) { d.appendChild(el('div', 'empty', 'Loading today\u2019s schedule\u2026')); return d; }
  var now = sched.now.time, staff = isStaff(user);
  var current = sched.items.filter(function (i) { return !i.freed_by && i.from <= now && now < i.to; })[0];

  var closeBtn = el('button', 'small', 'Close');
  closeBtn.type = 'button';
  closeBtn.onclick = function () { selectRoom(selRoom); };

  d.appendChild(el('div', 'detail-head', null, [
    el('div', null, null, [
      el('h2', null, sched.room.name),
      el('p', 'detail-meta', sched.room.floor + ' · ' + TYPES[sched.room.type])
    ]),
    closeBtn
  ]));

  var box = el('div', 'status ' + (current ? 'o' : 'f'));
  if (current) {
    box.appendChild(el('div', null, null, [
      el('b', null, 'Occupied till ' + t12(current.to)),
      el('small', null, [current.subject, current.faculty, current.batch].filter(Boolean).join(' · '))
    ]));
    var act = staff && freeAction(current, 'Release room');
    if (act) box.appendChild(act);
    else if (staff) box.appendChild(el('small', null, 'Held by ' + current.faculty + '. Only they or an admin can release it.'));
  } else {
    box.appendChild(el('div', null, null, [
      el('b', null, 'Free now'),
      el('small', null, staff ? 'Available to hold for a class or meeting.' : 'No class or booking active right now.')
    ]));
  }
  d.appendChild(box);
  if (staff && !current) d.appendChild(bookForm());

  d.appendChild(el('hr', 'divider'));
  d.appendChild(el('h3', null, 'Today in this room'));
  var list = el('div', 'list');
  if (!sched.items.length) list.appendChild(el('div', 'empty', 'Nothing scheduled here today.'));
  sched.items.forEach(function (i) {
    var ended = i.to <= now;
    var who = [i.faculty, i.batch].filter(Boolean).join(' · ');
    var note = i.freed_by
      ? ' · released today by ' + i.freed_by + (ended ? ' · Ended' : '')
      : (i.kind === 'class' ? ' · Timetable' : ' · Hold') + (ended ? ' · Ended' : '');
    var row = el('div', 'item' + (i === current ? ' now' : '') + (i.freed_by ? ' freed' : '') + (ended ? ' ended' : ''), null, [
      el('span', 't', t12(i.from) + '–' + t12(i.to)),
      el('div', 'n', null, [
        el('b', null, i.subject || (i.kind === 'class' ? 'Class' : 'Held')),
        el('small', null, (who || 'Room hold') + note)
      ])
    ]);
    if (ended) {
      row.appendChild(el('span', 'state-txt', 'Ended'));
    } else {
      var act = staff && i !== current && freeAction(i, 'Release');
      if (act) row.appendChild(act);
    }
    list.appendChild(row);
  });
  d.appendChild(list);
  if (staff && current) {
    d.appendChild(el('hr', 'divider'));
    d.appendChild(bookForm());
  }
  return d;
}

function freeAction(i, label) {
  var call;
  if (i.kind === 'booking') {
    if (i.created_by !== user.id && !isAdmin(user)) return null;
    call = function () { return api('/bookings/' + i.id, 'DELETE').then(function () { return 'Room released'; }); };
  } else if (i.freed_by) {
    label = 'Undo';
    call = function () { return api('/classes/' + i.id + '/free', 'DELETE').then(function () { return 'Class restored'; }); };
  } else {
    call = function () { return api('/classes/' + i.id + '/free', 'POST').then(function () { return 'Room released for today'; }); };
  }
  var b = el('button', 'small ' + (label === 'Undo' ? '' : 'danger'), label);
  b.type = 'button';
  b.onclick = function () {
    b.disabled = true;
    call().then(function (msg) { return refreshAfterChange().then(function () { toast(msg); }); })
      .catch(function (e) { toast(e.message); b.disabled = false; });
  };
  return b;
}

function bookForm() {
  var f = el('div', 'mt'), q = {};
  f.appendChild(el('h3', null, 'Hold this room'));
  var times = holdTimes();
  if (times.length < 2) {
    f.appendChild(el('p', 'hint mt-sm', 'Booking hours (8:00 AM\u20136:00 PM IST) have ended for today. All rooms are automatically free until tomorrow.'));
    return f;
  }
  var opts = function (list) { return list.map(function (t) { return { value: t, label: t12(t) }; }); };
  var fields = el('div', 'fields mt-sm');
  [['faculty', 'Faculty'], ['subject', 'Subject (optional)'], ['from', 'From'], ['to', 'To']].forEach(function (x) {
    var inp;
    if (x[0] === 'from' || x[0] === 'to') {
      inp = el('select');
    } else { inp = el('input'); inp.maxLength = 80; }
    q[x[0]] = inp;
    fields.appendChild(el('label', null, x[1], [inp]));
  });
  q.faculty.value = user.name || '';
  var nextAfter = function (fromVal) {
    var nxt = sched.items.filter(function (i) { return !i.freed_by && i.from > fromVal; })[0];
    return nxt ? nxt.from : null;
  };
  var fillTo = function () {
    var ends = times.filter(function (t) { return t > q.from.value; });
    fillSelect(q.to, opts(ends));
    q.to.value = clampEndTime(q.from.value, ends, nextAfter(q.from.value));
  };
  fillSelect(q.from, opts(times.slice(0, -1)));
  q.from.value = times[0];
  fillTo();
  q.from.onchange = fillTo;
  var err = el('div', 'err'), btn = el('button', 'pri', 'Hold room');
  btn.type = 'button';
  btn.onclick = function () {
    err.textContent = ''; btn.disabled = true;
    api('/rooms/' + selRoom + '/bookings', 'POST', { faculty: q.faculty.value, subject: q.subject.value, from: q.from.value, to: q.to.value })
      .then(refreshAfterChange).then(function () { toast('Room held'); })
      .catch(function (e) {
        err.textContent = e.message;
        if (e.status === 409) refreshAfterChange().catch(function () {});
      }).then(function () { btn.disabled = false; });
  };
  f.appendChild(fields); f.appendChild(el('div', 'row mt-sm', null, [btn])); f.appendChild(err);
  return f;
}

function refreshAfterChange() {
  return Promise.all([loadBuilding(), loadTeachers()]).then(function () {
    renderKpis();
    renderTower();
    return selRoom ? loadSched() : null;
  });
}

// ---- student: today's classes, live countdown & weekly grid ----
function loadMyDay() {
  var box = $('myDay'); box.innerHTML = '';
  var nextWidget = $('nextClassWidget'); nextWidget.innerHTML = '';
  var nextCont = $('nextClassContainer');
  var seg = $('studentSchedSeg');
  if (!hasStudentProfile()) {
    studentRows = [];
    if (seg) seg.hidden = true;
    $('myWeekWrap').hidden = true;
    box.hidden = false;
    $('myDayTitle').textContent = 'Today\u2019s classes';
    $('mySchedHint').textContent = '';
    box.appendChild(el('div', 'empty', 'Save your course, semester and batch to see your daily and weekly timetable.'));
    if (nextCont) nextCont.hidden = true;
    return;
  }
  var qs = '?course=' + encodeURIComponent(profile.course) + '&semester=' + profile.semester + '&batch=' + encodeURIComponent(profile.batch);
  api('/timetable' + qs).then(function (rows) {
    studentRows = rows || [];
    if (seg) seg.hidden = false;
    renderStudentSpotlight();
    renderStudentSchedule();
  }).catch(function (e) {
    if (nextCont) nextCont.hidden = true;
    box.appendChild(el('div', 'err', e.message));
  });
}

function getSpotlightState() {
  var n = building.now;
  if (!n || !studentRows.length) return null;
  var today = studentRows.filter(function (r) { return r.day === n.day && !r.freed_today; });
  if (!today.length) return { mode: 'none' };
  var nowSec = currentIstSec();
  var current = today.filter(function (r) { return nowSec >= r.slot * 3600 && nowSec < (r.slot + 1) * 3600; })[0];
  if (current) return { mode: 'live', item: current, targetSec: (current.slot + 1) * 3600, nowSec: nowSec };
  var upcoming = today.filter(function (r) { return r.slot * 3600 > nowSec; }).sort(function (a, b) { return a.slot - b.slot; })[0];
  if (upcoming) return { mode: 'next', item: upcoming, targetSec: upcoming.slot * 3600, nowSec: nowSec };
  return { mode: 'done' };
}

function renderStudentSpotlight() {
  var nextWidget = $('nextClassWidget'), nextCont = $('nextClassContainer');
  if (!nextWidget || !nextCont) return;
  nextWidget.innerHTML = '';
  if (!hasStudentProfile() || !building.now) { nextCont.hidden = true; return; }
  var n = building.now;
  var todayAll = studentRows.filter(function (r) { return r.day === n.day; });
  if (!todayAll.length) { nextCont.hidden = true; return; }

  var st = getSpotlightState();
  if (!st) { nextCont.hidden = true; return; }
  nextCont.hidden = false;

  if (st.mode === 'live' || st.mode === 'next') {
    var r = st.item;
    var isLive = st.mode === 'live';
    var mapBtn = el('a', 'btn pri small', 'View on 3D Map');
    mapBtn.href = '/map.html?room=' + r.room_id;

    var clock = el('span', 'countdown-clock');
    clock.id = 'spotlightClock';
    clock.textContent = (isLive ? 'Ends in ' : 'Starts in ') + fmtCountdown(st.targetSec - st.nowSec);

    var card = el('div', 'spotlight' + (isLive ? ' live' : ''), null, [
      el('div', 'spotlight-main', null, [
        el('span', 'spotlight-kicker', isLive ? 'In session now' : 'Next class'),
        el('b', null, r.subject),
        el('span', 'hint', slotLabel(r.slot) + ' · ' + r.room + ' · ' + r.floor + (r.faculty ? ' · ' + r.faculty : ''))
      ]),
      el('div', 'spotlight-side', null, [clock, mapBtn])
    ]);
    nextWidget.appendChild(card);
  } else {
    var allCancelled = todayAll.every(function (r) { return r.freed_today; });
    nextWidget.appendChild(el('div', 'spotlight done', null, [
      el('div', 'spotlight-main', null, [
        el('span', 'spotlight-kicker', 'Today\u2019s classes'),
        el('b', null, allCancelled ? 'All classes cancelled today' : 'All classes completed for today'),
        el('span', 'hint', 'Switch to Full week below to check tomorrow\u2019s timetable.')
      ])
    ]));
  }
}

function renderStudentSchedule() {
  var box = $('myDay'), weekWrap = $('myWeekWrap'), weekTable = $('myWeek');
  if (!box || !weekWrap || !weekTable || !building.now) return;
  var n = building.now;
  var hour = Math.floor(currentIstSec() / 3600);

  if (studentSchedTab === 'week') {
    box.hidden = true;
    weekWrap.hidden = false;
    $('myDayTitle').textContent = 'Weekly schedule';
    $('mySchedHint').textContent = studentRows.length
      ? studentRows.length + ' class' + (studentRows.length === 1 ? '' : 'es') + ' scheduled across the week (Monday\u2013Saturday).'
      : 'No classes entered on the weekly timetable yet for this batch.';
    weekTable.innerHTML = '';
    var WEEK = [1, 2, 3, 4, 5, 6];
    var head = el('tr', null, null, [el('th', null, 'Time')]);
    WEEK.forEach(function (d) {
      var th = el('th', d === n.day ? 'today-col' : null, DAYS[d] + (d === n.day ? ' (Today)' : ''));
      head.appendChild(th);
    });
    weekTable.appendChild(el('thead', null, null, [head]));
    var tbody = el('tbody');
    SLOTS.forEach(function (s) {
      var tr = el('tr', null, null, [el('th', null, slotLabel(s))]);
      WEEK.forEach(function (d) {
        var e = studentRows.filter(function (x) { return x.day === d && x.slot === s; })[0];
        var isToday = d === n.day;
        var isNow = isToday && e && !e.freed_today && s === hour;
        var cellCls = 'tt-cell' + (e ? ' has' : '') + (isNow ? ' now' : '') + (isToday && e && e.freed_today ? ' freed' : '');
        var kids = e
          ? [
              el('b', null, e.subject),
              el('small', null, e.room + ' · ' + e.floor),
              e.faculty ? el('small', null, e.faculty) : null,
              isToday && e.freed_today ? el('small', 'state-txt', 'Cancelled today') : null
            ]
          : [el('small', null, '\u2014')];
        tr.appendChild(el('td', null, null, [el('div', cellCls, null, kids)]));
      });
      tbody.appendChild(tr);
    });
    weekTable.appendChild(tbody);
    return;
  }

  weekWrap.hidden = true;
  box.hidden = false;
  box.innerHTML = '';
  var today = studentRows.filter(function (r) { return r.day === n.day; });
  $('myDayTitle').textContent = 'Today\u2019s classes (' + DAYS[n.day] + ')';
  $('mySchedHint').textContent = today.length ? today.length + ' scheduled today.' : '';
  if (!today.length) {
    box.appendChild(el('div', 'empty', 'No classes on the timetable for today.'));
    return;
  }
  today.forEach(function (r) {
    var tag = r.freed_today ? 'Cancelled today' : r.slot === hour ? 'Now' : r.slot > hour ? 'Upcoming' : 'Done';
    var cls = 'state-txt' + (r.slot === hour && !r.freed_today ? ' occ' : '');
    box.appendChild(el('div', 'item' + (r.freed_today ? ' freed' : r.slot === hour ? ' now' : ''), null, [
      el('span', 't', slotLabel(r.slot)),
      el('div', 'n', null, [el('b', null, r.subject), el('small', null, [r.room, r.floor, r.faculty].filter(Boolean).join(' · '))]),
      el('span', cls, tag)
    ]));
  });
}

Array.prototype.forEach.call($('studentSchedSeg').querySelectorAll('button'), function (b) {
  b.onclick = function () {
    studentSchedTab = b.dataset.view;
    Array.prototype.forEach.call($('studentSchedSeg').querySelectorAll('button'), function (other) {
      other.setAttribute('aria-pressed', other === b ? 'true' : 'false');
    });
    renderStudentSchedule();
  };
});

// ---- teacher directory ----
function renderDir() {
  var box = $('dir'), q = $('dirSearch').value.trim().toLowerCase(); box.innerHTML = '';
  var rows = teachers.filter(function (t) { return !q || (t.name + ' ' + (t.courses || '')).toLowerCase().indexOf(q) >= 0; });
  if (!rows.length) { box.appendChild(el('div', 'empty', teachers.length ? 'No teacher matches that search.' : 'No teachers added yet.')); return; }
  rows.forEach(function (t) {
    var where = t.teaching_room
      ? el('span', 'state-txt occ', 'Teaching in ' + t.teaching_room + ' · ' + t.teaching_floor)
      : el('span', 'state-txt free', t.free_place ? (t.free_place === 'office_desk' ? 'Office desk' : 'Classroom') + (t.free_location ? ' · ' + t.free_location : '') : 'Location not shared');
    box.appendChild(el('div', 'item', null, [
      el('div', 'n', null, [el('b', null, t.name), el('small', null, t.courses || t.email)]),
      where
    ]));
  });
}
$('dirSearch').oninput = renderDir;

// ---- login & student registration ----
var authMode = 'login', step = 1;
var STEP1_LOGIN = 'Use your registered SPIT email. New students can switch to Register, and staff accounts are added by an admin.';
var STEP1_REG = 'Enter your full name and @spit.ac.in email. We will email you a 15-minute link to verify and activate your student account.';

function setAuthMode(mode) {
  authMode = mode === 'register' ? 'register' : 'login';
  step = 1;
  Array.prototype.forEach.call($('authModeSeg').querySelectorAll('button'), function (b) {
    b.setAttribute('aria-pressed', b.dataset.mode === authMode ? 'true' : 'false');
  });
  $('authTitle').textContent = authMode === 'register' ? 'Student registration' : 'Log in';
  $('rNameWrap').hidden = authMode !== 'register';
  $('lEmailWrap').hidden = false;
  $('otpWrap').hidden = true;
  $('rName').disabled = false;
  $('lEmail').disabled = false;
  $('lOtp').value = '';
  $('lErr').textContent = '';
  $('doLogin').hidden = false;
  $('doLogin').textContent = authMode === 'register' ? 'Send registration link' : 'Send code';
  $('cancelLogin').textContent = 'Cancel';
  $('lStep').textContent = authMode === 'register' ? STEP1_REG : STEP1_LOGIN;
}
function openAuthDialog(mode) {
  setAuthMode(mode || 'login');
  $('dlg').showModal();
  if (authMode === 'register') $('rName').focus();
  else $('lEmail').focus();
}
Array.prototype.forEach.call($('authModeSeg').querySelectorAll('button'), function (b) {
  b.onclick = function () {
    setAuthMode(b.dataset.mode);
    if (authMode === 'register') $('rName').focus();
    else $('lEmail').focus();
  };
});
$('loginBtn').onclick = function () { openAuthDialog('login'); };
if ($('gateLoginBtn')) $('gateLoginBtn').onclick = function () { openAuthDialog('login'); };
if ($('gateRegisterBtn')) $('gateRegisterBtn').onclick = function () { openAuthDialog('register'); };
$('cancelLogin').onclick = function () { $('dlg').close(); };
$('dlg').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !$('doLogin').hidden) { e.preventDefault(); $('doLogin').click(); } });
$('doLogin').onclick = function () {
  var btn = $('doLogin'), er = $('lErr'), email = $('lEmail').value.trim().toLowerCase(), name = $('rName').value.trim();
  er.textContent = '';
  if (authMode === 'register') {
    if (!name) { er.textContent = 'Enter your full name.'; return; }
    if (!/^[^\s@]+@spit\.ac\.in$/i.test(email)) { er.textContent = 'Only @spit.ac.in email addresses can self-register.'; return; }
    btn.disabled = true;
    api('/auth/request-registration', 'POST', { name: name, email: email }).then(function () {
      step = 2;
      $('rNameWrap').hidden = true;
      $('lEmailWrap').hidden = true;
      btn.hidden = true;
      $('cancelLogin').textContent = 'Close';
      $('lStep').textContent = 'Check ' + email + ' for your verification link. Open it within 15 minutes to finish creating your student account.';
    }).catch(function (e) { er.textContent = e.message; }).then(function () { btn.disabled = false; });
    return;
  }
  btn.disabled = true;
  var p = step === 1
    ? api('/auth/request-otp', 'POST', { email: email }).then(function () {
        step = 2; $('otpWrap').hidden = false; $('lEmail').disabled = true; btn.textContent = 'Log in';
        $('lStep').textContent = 'A 6-digit code has been sent to your email. It lasts 5 minutes.'; $('lOtp').focus();
      })
    : api('/auth/verify-otp', 'POST', { email: email, otp: $('lOtp').value.trim() }).then(function () {
        $('dlg').close(); return init().then(function () { toast('Logged in'); });
      });
  p.catch(function (e) { er.textContent = e.message; }).then(function () { btn.disabled = false; });
};
$('logoutBtn').onclick = function () {
  if (typeof teardownStaffNotifications === 'function') teardownStaffNotifications();
  try { localStorage.removeItem('cs_access_token'); } catch (e) {}
  api('/auth/logout', 'POST').catch(function () {}).then(function () {
    user = null; selRoom = null; expandedFloors = {}; didInitFloor = false;
    studentRows = []; studentEditing = false; teacherEditing = false; studentExplorerOpen = false;
    studentSchedTab = 'today'; istBaselineSec = null; lastCountdownBlock = null; liveSyncPending = false;
    renderAuth(); toast('Logged out');
  });
};

$('editStudentBtn').onclick = function () { studentEditing = true; renderProfileBars(); $('sCourse').focus(); };
$('cancelStudentEdit').onclick = function () {
  studentEditing = false;
  $('sSem').value = profile.semester || ''; $('sCourse').value = profile.course || ''; $('sBatch').value = profile.batch || '';
  renderProfileBars();
};
$('saveStudent').onclick = function () {
  api('/me/profile', 'PUT', { semester: $('sSem').value, course: $('sCourse').value, batch: $('sBatch').value })
    .then(function () {
      profile = { semester: Number($('sSem').value), course: $('sCourse').value, batch: $('sBatch').value };
      studentEditing = false;
      renderProfileBars();
      toast('Class details saved');
      loadMyDay();
    }).catch(function (e) { toast(e.message); });
};

$('editTeacherBtn').onclick = function () { teacherEditing = true; renderProfileBars(); $('tName').focus(); };
$('cancelTeacherEdit').onclick = function () {
  teacherEditing = false;
  $('tName').value = user.name || ''; $('tCourses').value = profile.courses || '';
  $('tPlace').value = profile.free_place || ''; $('tWhere').value = profile.free_location || '';
  renderProfileBars();
};
$('saveTeacher').onclick = function () {
  api('/me/profile', 'PUT', { name: $('tName').value, courses: $('tCourses').value, free_place: $('tPlace').value, free_location: $('tWhere').value })
    .then(function () {
      user.name = $('tName').value.trim();
      profile = { courses: $('tCourses').value.trim(), free_place: $('tPlace').value, free_location: $('tWhere').value.trim() };
      teacherEditing = false;
      renderProfileBars();
      toast('Details saved');
      return loadTeachers();
    })
    .catch(function (e) { toast(e.message); });
};

$('toggleCampusExplorer').onclick = function () {
  studentExplorerOpen = !studentExplorerOpen;
  renderCampusVisibility();
};

function syncLiveView() {
  if (!user || liveSyncPending) return;
  liveSyncPending = true;
  loadBuilding().then(function () {
    renderKpis();
    renderTower();
    if (selRoom) loadSched();
    if (user.role === 'student') loadMyDay();
  }).catch(function () {}).then(function () {
    liveSyncPending = false;
  });
}

setInterval(function () {
  if (!user || document.hidden || istBaselineSec == null) return;
  var nowSec = currentIstSec();
  var nowBlock = Math.floor(nowSec / 900);
  var hhmm = currentIstHHMM();
  if ((lastCountdownBlock !== null && nowBlock !== lastCountdownBlock) || hasExpiredOccupiedRoom(hhmm)) {
    lastCountdownBlock = nowBlock;
    syncLiveView();
    return;
  }
  if (user.role !== 'student' || !hasStudentProfile()) return;
  var clk = $('spotlightClock');
  var st = getSpotlightState();
  if (st && (st.mode === 'live' || st.mode === 'next') && clk) {
    clk.textContent = (st.mode === 'live' ? 'Ends in ' : 'Starts in ') + fmtCountdown(st.targetSec - st.nowSec);
  } else if (st && st.mode === 'done' && clk) {
    renderStudentSpotlight();
    renderStudentSchedule();
  }
}, 1000);

setInterval(function () {
  if (user && !document.hidden) syncLiveView();
}, 15000);

document.addEventListener('visibilitychange', function () {
  if (!document.hidden && user) syncLiveView();
});
window.addEventListener('focus', function () {
  if (user) syncLiveView();
});
window.addEventListener('cs-room-activity', function () {
  if (user) syncLiveView();
});

(function startApp() {
  var params = new URLSearchParams(window.location.search);
  var regToken = params.get('register_token');
  if (!regToken) { init(); return; }
  if (window.history && window.history.replaceState) {
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  }
  api('/auth/complete-registration', 'POST', { token: regToken })
    .then(function () { return init().then(function () { toast('Registration complete — welcome!'); }); })
    .catch(function (e) {
      return init().then(function () {
        openAuthDialog('register');
        $('lErr').textContent = e.message;
      });
    });
})();
