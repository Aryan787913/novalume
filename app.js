'use strict';
/* Novalume UI. All scheduling/scoring math lives in core.js (window.NovalumeCore). */
(function () {
  var core = window.NovalumeCore;
  var HISTORY_KEY = 'novalume_history_v1';

  function $(id) { return document.getElementById(id); }
  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var toastTimer = null;
  function toast(message) {
    var el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  /* ---------- state ---------- */
  var detectedZone = 'Asia/Kolkata';
  try {
    detectedZone = Intl.DateTimeFormat().resolvedOptions().timeZone || detectedZone;
  } catch (e) { /* keep fallback */ }

  var state = {
    durationMinutes: 50,
    cohort: new Set(['Asia/Kolkata', 'Europe/London', 'America/New_York']),
    ranked: [],
    selectedSlot: null,
    session: null
  };

  /* ---------- world clock ---------- */
  function renderWorldClock() {
    var nowISO = new Date().toISOString();
    $('worldClock').innerHTML = core.COHORT_CITIES.slice(0, 6).map(function (c) {
      var local = core.localParts(nowISO, c.zone);
      var awake = local.hour >= 7 && local.hour < 23;
      return '<div><p class="clock-city">' + esc(c.city) + '</p>' +
        '<p class="clock-time mono">' + local.timeLabel + '</p>' +
        '<p class="clock-state ' + (awake ? 'is-awake' : 'is-night') + '">' +
        (awake ? 'awake hours' : 'night hours') + '</p></div>';
    }).join('');
  }

  /* ---------- planner setup ---------- */
  function fillZoneSelect() {
    var zones = [];
    try {
      if (typeof Intl.supportedValuesOf === 'function') zones = Intl.supportedValuesOf('timeZone');
    } catch (e) { zones = []; }
    if (!zones.length) zones = core.COHORT_CITIES.map(function (c) { return c.zone; });
    if (zones.indexOf(detectedZone) === -1) zones.unshift(detectedZone);
    $('homeZoneSelect').innerHTML = zones.map(function (z) {
      return '<option value="' + esc(z) + '"' + (z === detectedZone ? ' selected' : '') + '>' +
        esc(z.replace(/_/g, ' ')) + '</option>';
    }).join('');
    $('detectedZoneHint').textContent = 'Detected from your browser: ' + detectedZone.replace(/_/g, ' ');
  }

  function fillWindowSelects() {
    function options(selected) {
      var out = '';
      for (var h = 0; h < 24; h++) {
        var label = String(h).padStart(2, '0') + ':00';
        out += '<option value="' + h + '"' + (h === selected ? ' selected' : '') + '>' + label + '</option>';
      }
      return out;
    }
    $('windowStart').innerHTML = options(9);
    $('windowEnd').innerHTML = options(21);
  }

  function renderChips() {
    $('cohortChips').innerHTML = core.COHORT_CITIES.map(function (c) {
      var active = state.cohort.has(c.zone);
      return '<button type="button" class="chip' + (active ? ' is-active' : '') + '" ' +
        'data-zone="' + esc(c.zone) + '" aria-pressed="' + active + '">' +
        esc(c.city) + '</button>';
    }).join('');
    Array.prototype.forEach.call($('cohortChips').children, function (chip) {
      chip.addEventListener('click', function () {
        var zone = chip.getAttribute('data-zone');
        if (state.cohort.has(zone)) state.cohort.delete(zone);
        else state.cohort.add(zone);
        renderChips();
        computeSlots(false);
      });
    });
  }

  function plannerInputs() {
    return {
      goal: $('goalInput').value.trim() || 'Focus session',
      homeZone: $('homeZoneSelect').value,
      durationMinutes: state.durationMinutes,
      preferredWindow: {
        startHour: parseInt($('windowStart').value, 10),
        endHour: parseInt($('windowEnd').value, 10)
      },
      zones: Array.from(state.cohort)
    };
  }

  /* ---------- slot ranking + rendering ---------- */
  function computeSlots(announce) {
    var input = plannerInputs();
    var zones = input.zones.slice();
    if (zones.indexOf(input.homeZone) === -1) zones.unshift(input.homeZone);

    if (input.zones.length === 0) {
      state.ranked = [];
      state.selectedSlot = null;
      $('slotList').innerHTML = '';
      $('slotEmpty').hidden = false;
      return;
    }
    $('slotEmpty').hidden = true;

    var slots = core.generateSlots(new Date(), 24);
    state.ranked = core.rankSlots(slots, zones, {
      homeZone: input.homeZone,
      preferredWindow: input.preferredWindow,
      durationMinutes: input.durationMinutes
    });
    state.selectedSlot = state.ranked[0];
    renderSlots(input);
    if (announce) {
      toast('Best slot: ' + state.ranked[0].homeLocal.label + ' your time, ' +
        state.ranked[0].humaneScore + '/100 humane-hours');
    }
  }

  function dayOffsetTag(offset) {
    if (offset === 1) return ' <span class="day-offset">+1 day</span>';
    if (offset === -1) return ' <span class="day-offset">−1 day</span>';
    return '';
  }

  function renderSlots(input) {
    var top = state.ranked.slice(0, 6);
    $('resultsTitle').textContent = 'Best times in the next 24 hours';
    $('resultsNote').textContent = 'Scanned 24 hourly starts for ' +
      input.zones.length + ' cohort ' + (input.zones.length === 1 ? 'city' : 'cities') +
      ' plus you. Showing the top 6 by ranking score (85% humane-hours + preferred-window fit).';

    $('slotList').innerHTML = top.map(function (slot, i) {
      var locals = slot.locals.map(function (local) {
        return '<div class="slot-local"><span class="city">' +
          esc(core.zoneCityLabel(local.zone)) + '</span>' +
          '<span class="when">' + esc(local.label) + dayOffsetTag(local.dayOffset) + '</span></div>';
      }).join('');
      return '<article class="slot-card' + (i === 0 ? ' is-best' : '') + '">' +
        '<div class="slot-top"><span class="slot-rank">#' + (i + 1) + '</span>' +
        (i === 0 ? '<span class="slot-best-tag">Best for everyone</span>' : '') +
        (slot.inPreferredWindow ? '<span class="slot-window-tag">In your preferred window</span>' : '') +
        '</div>' +
        '<p class="slot-home">' + esc(slot.homeLocal.label) + ' <span class="slot-home-sub">your time · ' +
        input.durationMinutes + ' min</span></p>' +
        '<div class="score-bar-row"><div class="score-bar" role="img" aria-label="Humane-hours score ' +
        slot.humaneScore + ' out of 100"><div class="score-bar-fill" style="width:' +
        slot.humaneScore + '%"></div></div>' +
        '<span class="score-bar-label">Humane-hours <strong>' + slot.humaneScore + '/100</strong></span></div>' +
        '<div class="slot-locals">' + locals + '</div>' +
        '<div class="slot-actions">' +
        '<button type="button" class="btn btn-primary btn-small" data-action="join" data-index="' + i + '">Join this slot</button>' +
        '<button type="button" class="btn btn-ghost btn-small" data-action="ics" data-index="' + i + '">Add to calendar (.ics)</button>' +
        '<button type="button" class="btn btn-ghost btn-small" data-action="invite" data-index="' + i + '">Copy invite</button>' +
        '</div></article>';
    }).join('');

    Array.prototype.forEach.call($('slotList').querySelectorAll('button[data-action]'), function (btn) {
      btn.addEventListener('click', function () {
        var slot = top[parseInt(btn.getAttribute('data-index'), 10)];
        var action = btn.getAttribute('data-action');
        if (action === 'join') joinSlot(slot);
        else if (action === 'ics') downloadICS(slot);
        else copyInvite(slot);
      });
    });
  }

  function slotZones(slot) {
    return slot.locals.map(function (l) { return l.zone; });
  }

  function downloadICS(slot) {
    var input = plannerInputs();
    var ics = core.generateICS({
      title: 'Novalume focus: ' + input.goal,
      startISO: slot.startISO,
      durationMinutes: input.durationMinutes,
      description: core.inviteText({
        title: 'Novalume focus session', goal: input.goal,
        startISO: slot.startISO, durationMinutes: input.durationMinutes,
        zones: slotZones(slot)
      }),
      location: 'Novalume focus room'
    });
    var blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'novalume-focus-session.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Calendar file downloaded — opens in Google/Apple/Outlook Calendar.');
  }

  function copyText(text, successMessage) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(successMessage); }
      catch (e) { toast('Copy failed — your browser blocked it.'); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(successMessage); }, fallback);
    } else {
      fallback();
    }
  }

  function copyInvite(slot) {
    var input = plannerInputs();
    copyText(core.inviteText({
      title: 'Novalume focus session', goal: input.goal,
      startISO: slot.startISO, durationMinutes: input.durationMinutes,
      zones: slotZones(slot)
    }), 'Invite copied — paste it to your cohort.');
  }

  /* ---------- sample rooms ---------- */
  var SAMPLE_ROOMS = [
    { name: 'Algorithms sprint', goal: 'LeetCode + notes, cameras optional',
      zones: ['Asia/Kolkata', 'Europe/London', 'America/New_York'], minutes: 50 },
    { name: 'Thesis writing block', goal: 'Silent writing, ledger shared at the end',
      zones: ['Europe/Berlin', 'Africa/Lagos', 'Asia/Singapore'], minutes: 90 },
    { name: 'Language exchange focus', goal: 'Vocabulary drills in pairs',
      zones: ['Asia/Tokyo', 'Australia/Sydney', 'America/Los_Angeles'], minutes: 25 },
    { name: 'Design crit prep', goal: 'Portfolio polish before reviews',
      zones: ['America/Sao_Paulo', 'Europe/London', 'Asia/Dubai'], minutes: 50 }
  ];

  function renderSampleRooms() {
    var slots = core.generateSlots(new Date(), 24);
    $('sampleRooms').innerHTML = SAMPLE_ROOMS.map(function (room, i) {
      var ranked = core.rankSlots(slots, room.zones, { durationMinutes: room.minutes });
      var best = ranked[0];
      var cities = room.zones.map(function (z) { return core.zoneCityLabel(z); }).join(' · ');
      var times = best.locals.map(function (l) {
        return core.zoneCityLabel(l.zone) + ' ' + l.timeLabel;
      }).join(' · ');
      return '<article class="card sample-card">' +
        '<span class="sample-tag">Sample room</span>' +
        '<h3>' + esc(room.name) + '</h3>' +
        '<p>' + esc(room.goal) + '</p>' +
        '<p>' + esc(cities) + ' · ' + room.minutes + ' min</p>' +
        '<p class="sample-next">Next humane start: ' + esc(times) +
        ' (' + best.humaneScore + '/100)</p>' +
        '<button type="button" class="btn btn-ghost btn-small" data-sample="' + i + '">Use this cohort</button>' +
        '</article>';
    }).join('');
    Array.prototype.forEach.call($('sampleRooms').querySelectorAll('button[data-sample]'), function (btn) {
      btn.addEventListener('click', function () {
        var room = SAMPLE_ROOMS[parseInt(btn.getAttribute('data-sample'), 10)];
        state.cohort = new Set(room.zones);
        setDuration(room.minutes);
        $('goalInput').value = room.goal;
        renderChips();
        computeSlots(true);
        document.getElementById('planner').scrollIntoView({ behavior: 'smooth' });
      });
    });
  }

  /* ---------- live room ---------- */
  var RING_CIRCUMFERENCE = 2 * Math.PI * 88;

  function fmtClock(totalSeconds) {
    var s = Math.max(0, Math.round(totalSeconds));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + String(r).padStart(2, '0');
  }

  function joinSlot(slot) {
    state.selectedSlot = slot;
    var input = plannerInputs();
    var startsInMin = Math.round((slot.startMs - Date.now()) / 60000);
    startSession({
      goal: input.goal,
      plannedMinutes: input.durationMinutes,
      meta: 'Slot ' + slot.homeLocal.label + ' your time' +
        (startsInMin > 0 ? ' (starts in ~' + startsInMin + ' min — demo timer runs now)' : '') +
        ' · cohort: ' + slotZones(slot).map(core.zoneCityLabel).join(', ')
    });
  }

  function startSession(config) {
    stopTimer();
    state.session = {
      goal: config.goal,
      meta: config.meta,
      plannedMinutes: config.plannedMinutes,
      elapsedSeconds: 0,
      paused: false,
      distractions: [],
      startedAt: new Date().toISOString(),
      timerId: null
    };
    $('roomIdle').hidden = true;
    $('summaryCard').hidden = true;
    $('roomLive').hidden = false;
    $('roomGoal').textContent = config.goal;
    $('roomMeta').textContent = config.meta;
    $('pauseBtn').textContent = 'Pause';
    renderDistractionButtons();
    renderLedger();
    updateRoom();
    state.session.timerId = setInterval(tick, 1000);
    document.getElementById('room').scrollIntoView({ behavior: 'smooth' });
    toast('Session started. Log distractions honestly — that is the point.');
  }

  function stopTimer() {
    if (state.session && state.session.timerId) clearInterval(state.session.timerId);
  }

  function tick() {
    var s = state.session;
    if (!s || s.paused) return;
    s.elapsedSeconds += 1;
    if (s.elapsedSeconds >= s.plannedMinutes * 60) {
      s.elapsedSeconds = s.plannedMinutes * 60;
      updateRoom();
      endSession(true);
      return;
    }
    updateRoom();
  }

  function liveScore() {
    var s = state.session;
    var elapsedMin = s.elapsedSeconds / 60;
    // Live score assumes you finish the planned length (see core.js formula note).
    return core.focusScore({
      plannedMinutes: Math.max(elapsedMin, 0.01),
      elapsedMinutes: Math.max(elapsedMin, 0.01),
      distractions: s.distractions
    });
  }

  function updateRoom() {
    var s = state.session;
    if (!s) return;
    var total = s.plannedMinutes * 60;
    var remaining = total - s.elapsedSeconds;
    $('timerTime').textContent = fmtClock(remaining);
    $('timerLabel').textContent = s.paused ? 'paused' : 'remaining';
    $('ringProgress').style.strokeDashoffset =
      String(RING_CIRCUMFERENCE * (1 - s.elapsedSeconds / total));
    $('elapsedLabel').textContent = fmtClock(s.elapsedSeconds);
    $('distractionTotal').textContent = String(s.distractions.length);
    $('liveScore').textContent = String(liveScore());
  }

  function renderDistractionButtons() {
    var counts = core.distractionCounts(state.session ? state.session.distractions : []);
    $('distractionGrid').innerHTML = core.DISTRACTION_TYPES.map(function (type) {
      return '<button type="button" class="distraction-btn" data-type="' + type + '">' +
        type + (counts[type] ? ' <span class="count">×' + counts[type] + '</span>' : '') +
        '</button>';
    }).join('');
    Array.prototype.forEach.call($('distractionGrid').children, function (btn) {
      btn.addEventListener('click', function () { logDistraction(btn.getAttribute('data-type')); });
    });
    renderChart(counts);
  }

  function renderChart(counts) {
    var max = Math.max(1, Math.max.apply(null, core.DISTRACTION_TYPES.map(function (t) { return counts[t]; })));
    $('distractionChart').innerHTML = core.DISTRACTION_TYPES.map(function (type) {
      return '<div class="chart-row"><span class="name">' + type + '</span>' +
        '<div class="chart-bar"><div class="chart-bar-fill" style="width:' +
        Math.round((counts[type] / max) * 100) + '%"></div></div>' +
        '<span class="n">' + counts[type] + '</span></div>';
    }).join('');
  }

  function logDistraction(type) {
    var s = state.session;
    if (!s) return;
    s.distractions.push({ type: type, atSeconds: s.elapsedSeconds });
    renderDistractionButtons();
    renderLedger();
    updateRoom();
    toast('Logged: ' + type + ' at ' + fmtClock(s.elapsedSeconds) + '. Back to it.');
  }

  function renderLedger() {
    var s = state.session;
    var items = s ? s.distractions : [];
    $('ledgerEmpty').hidden = items.length > 0;
    $('ledgerList').innerHTML = items.slice().reverse().map(function (d) {
      return '<li><span class="type">' + esc(d.type) + '</span>' +
        '<span class="at mono">at ' + fmtClock(d.atSeconds) + '</span></li>';
    }).join('');
  }

  function endSession(completed) {
    var s = state.session;
    if (!s) return;
    stopTimer();
    var elapsedMin = s.elapsedSeconds / 60;
    var finalScore = core.focusScore({
      plannedMinutes: s.plannedMinutes,
      elapsedMinutes: elapsedMin,
      distractions: s.distractions
    });
    var record = {
      dateISO: new Date().toISOString(),
      goal: s.goal,
      plannedMinutes: s.plannedMinutes,
      minutes: Math.round(elapsedMin * 10) / 10,
      distractions: s.distractions.length,
      score: finalScore,
      completed: !!completed
    };
    saveHistory(record);

    $('roomLive').hidden = true;
    $('summaryCard').hidden = false;
    $('summaryScore').textContent = String(finalScore);
    $('summaryMinutes').textContent = String(Math.round(elapsedMin));
    $('summaryDistractions').textContent = String(s.distractions.length);
    var counts = core.distractionCounts(s.distractions);
    var worst = core.DISTRACTION_TYPES.slice().sort(function (a, b) { return counts[b] - counts[a]; })[0];
    $('summaryLine').textContent = s.distractions.length === 0
      ? 'Clean ledger — no distractions logged. Saved to your history on this device.'
      : 'Most frequent distraction: ' + worst + ' (' + counts[worst] + '×). ' +
        'That is your lever for next time. Saved to your history on this device.';
    state.lastSummary = record;
    state.session = null;
    renderHistory();
    toast(completed ? 'Session complete. Nice work.' : 'Session ended and saved.');
  }

  /* ---------- history + streak ---------- */
  function loadHistory() {
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }

  function saveHistory(record) {
    var history = loadHistory();
    history.unshift(record);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 100))); }
    catch (e) { /* storage full/blocked: session still shown in summary */ }
  }

  function computeStreak(history) {
    if (!history.length) return 0;
    var days = new Set(history.map(function (r) {
      var d = new Date(r.dateISO);
      return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    }));
    var streak = 0;
    var cursor = new Date();
    function key(d) { return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
    if (!days.has(key(cursor))) cursor.setDate(cursor.getDate() - 1); // streak can end yesterday
    while (days.has(key(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function renderHistory() {
    var history = loadHistory();
    $('streakValue').textContent = String(computeStreak(history));
    $('historyCount').textContent = String(history.length);
    $('historyMinutes').textContent = String(Math.round(
      history.reduce(function (sum, r) { return sum + (r.minutes || 0); }, 0)));
    $('historyEmpty').hidden = history.length > 0;
    $('historyList').innerHTML = history.slice(0, 8).map(function (r) {
      var when = new Date(r.dateISO).toLocaleDateString(undefined,
        { weekday: 'short', day: 'numeric', month: 'short' });
      return '<li><span class="goal">' + esc(r.goal) + '</span>' +
        '<span class="meta">' + esc(when) + ' · ' + Math.round(r.minutes) + ' min · ' +
        r.distractions + ' distractions · score ' + r.score + '</span></li>';
    }).join('');
  }

  /* ---------- wiring ---------- */
  function setDuration(minutes) {
    state.durationMinutes = minutes;
    Array.prototype.forEach.call(document.querySelectorAll('.seg'), function (seg) {
      var active = parseInt(seg.getAttribute('data-minutes'), 10) === minutes;
      seg.classList.toggle('is-active', active);
      seg.setAttribute('aria-checked', String(active));
    });
  }

  function startNow() {
    var input = plannerInputs();
    startSession({
      goal: input.goal,
      plannedMinutes: input.durationMinutes,
      meta: 'Demo room started now · ' + input.durationMinutes + ' min · your timezone ' +
        input.homeZone.replace(/_/g, ' ')
    });
  }

  function init() {
    fillZoneSelect();
    fillWindowSelects();
    renderChips();
    renderWorldClock();
    setInterval(renderWorldClock, 30000);
    renderSampleRooms();
    renderHistory();
    computeSlots(false);

    $('plannerForm').addEventListener('submit', function (event) {
      event.preventDefault();
      computeSlots(true);
    });
    ['homeZoneSelect', 'windowStart', 'windowEnd'].forEach(function (id) {
      $(id).addEventListener('change', function () { computeSlots(false); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.seg'), function (seg) {
      seg.addEventListener('click', function () {
        setDuration(parseInt(seg.getAttribute('data-minutes'), 10));
        computeSlots(false);
      });
    });

    $('tryDemoBtn').addEventListener('click', function () {
      $('goalInput').value = 'Finish problem set 3';
      state.cohort = new Set(['Asia/Kolkata', 'Europe/London', 'America/New_York',
        'Asia/Singapore', 'Australia/Sydney']);
      setDuration(50);
      renderChips();
      computeSlots(true);
      document.getElementById('planner').scrollIntoView({ behavior: 'smooth' });
    });
    $('startNowHeroBtn').addEventListener('click', startNow);
    $('startNowBtn').addEventListener('click', startNow);
    $('joinBestBtn').addEventListener('click', function () {
      if (state.selectedSlot) joinSlot(state.selectedSlot);
      else toast('Pick a cohort city first, then join the best slot.');
    });
    $('pauseBtn').addEventListener('click', function () {
      var s = state.session;
      if (!s) return;
      s.paused = !s.paused;
      $('pauseBtn').textContent = s.paused ? 'Resume' : 'Pause';
      updateRoom();
    });
    $('endBtn').addEventListener('click', function () { endSession(false); });
    $('againBtn').addEventListener('click', function () {
      $('summaryCard').hidden = true;
      $('roomIdle').hidden = false;
    });
    $('copyShareBtn').addEventListener('click', function () {
      var r = state.lastSummary;
      if (!r) return;
      copyText('Novalume focus session: "' + r.goal + '" — ' + Math.round(r.minutes) +
        ' min, ' + r.distractions + ' distractions logged, focus score ' + r.score + '/100.',
        'Share text copied.');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
