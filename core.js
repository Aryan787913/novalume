/*
 * Novalume core — pure, testable logic. No DOM, no network.
 * Loaded in the browser as window.NovalumeCore and in Node via require().
 *
 * Formulas (also documented in README.md, "How we calculate"):
 *
 * Humane-hours score (0-100) for a slot start, across cohort zones:
 *   Each zone earns points from its LOCAL start hour h (fractional):
 *     08:00-20:59 -> 1.0   (core waking/working hours)
 *     07:00-07:59 or 21:00-22:59 -> 0.7   (shoulder hours)
 *     06:00-06:59 or 23:00-23:59 -> 0.3   (early / late)
 *     00:00-05:59 -> 0     (night)
 *   humaneScore = round(100 * mean(points across zones))
 *   (equal weight per zone; duplicate zones are de-duplicated)
 *
 * Ranking score (0-100):
 *   rankingScore = round(0.85 * humaneScore + 15 * preferredFit)
 *   preferredFit = 1 if the home-zone local start hour is inside the
 *   user's preferred window [startHour, endHour), else 0.
 *   Ties break toward the earlier slot.
 *
 * Focus score (0-100) from the distraction ledger:
 *   distractionScore = clamp(100 - sum(weights), 0, 100)
 *     weights: phone 8, social 8, chat 5, noise 4, hunger 3, other 4
 *   completionScore  = 100 * min(elapsedMinutes / plannedMinutes, 1)
 *   focusScore = round(0.7 * distractionScore + 0.3 * completionScore)
 *   While a session is still running the UI passes
 *   plannedMinutes = elapsedMinutes, i.e. the live score assumes you
 *   finish; the final score uses your real completion.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NovalumeCore = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COHORT_CITIES = [
    { city: 'Mumbai', country: 'India', zone: 'Asia/Kolkata' },
    { city: 'Singapore', country: 'Singapore', zone: 'Asia/Singapore' },
    { city: 'Tokyo', country: 'Japan', zone: 'Asia/Tokyo' },
    { city: 'Sydney', country: 'Australia', zone: 'Australia/Sydney' },
    { city: 'Dubai', country: 'UAE', zone: 'Asia/Dubai' },
    { city: 'London', country: 'United Kingdom', zone: 'Europe/London' },
    { city: 'Berlin', country: 'Germany', zone: 'Europe/Berlin' },
    { city: 'Lagos', country: 'Nigeria', zone: 'Africa/Lagos' },
    { city: 'São Paulo', country: 'Brazil', zone: 'America/Sao_Paulo' },
    { city: 'New York', country: 'United States', zone: 'America/New_York' },
    { city: 'Chicago', country: 'United States', zone: 'America/Chicago' },
    { city: 'Los Angeles', country: 'United States', zone: 'America/Los_Angeles' }
  ];

  var DISTRACTION_TYPES = ['phone', 'social', 'chat', 'noise', 'hunger', 'other'];
  var DISTRACTION_WEIGHTS = { phone: 8, social: 8, chat: 5, noise: 4, hunger: 3, other: 4 };

  function toMs(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value;
    return new Date(value).getTime();
  }

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function isValidTimeZone(zone) {
    if (!zone || typeof zone !== 'string') return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      return true;
    } catch (e) {
      return false;
    }
  }

  /*
   * Hourly slots over the next `hours` hours, starting at the first
   * whole-hour boundary strictly after `from`. Returns
   * [{ startISO, startMs }] in ascending order.
   */
  function generateSlots(from, hours, stepMinutes) {
    var count = typeof hours === 'number' && hours > 0 ? Math.floor(hours) : 24;
    var step = typeof stepMinutes === 'number' && stepMinutes > 0 ? stepMinutes : 60;
    var fromMs = toMs(from);
    if (!isFinite(fromMs)) throw new Error('generateSlots: invalid start time');
    var stepMs = step * 60 * 1000;
    var first = Math.floor(fromMs / stepMs) * stepMs + stepMs;
    var slots = [];
    var total = Math.floor((count * 60) / step);
    for (var i = 0; i < total; i++) {
      var ms = first + i * stepMs;
      slots.push({ startISO: new Date(ms).toISOString(), startMs: ms });
    }
    return slots;
  }

  /*
   * Local wall-clock parts of an instant in an IANA zone.
   * dayOffset is the local calendar date minus the UTC calendar date
   * (-1, 0 or +1 in practice), so a cohort member can see at a glance
   * whether the slot falls on their previous or next day.
   */
  function localParts(iso, zone) {
    var ms = toMs(iso);
    if (!isFinite(ms)) throw new Error('localParts: invalid time');
    if (!isValidTimeZone(zone)) throw new Error('localParts: invalid time zone "' + zone + '"');
    var parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(ms));
    var bag = {};
    parts.forEach(function (p) { bag[p.type] = p.value; });
    var hour = parseInt(bag.hour, 10) % 24;
    var minute = parseInt(bag.minute, 10);

    // Calendar-date difference: build a UTC midnight for the local date
    // and for the UTC date, then diff in whole days.
    var monthIndex = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(bag.month);
    var localMidnight = Date.UTC(parseInt(bag.year, 10), monthIndex, parseInt(bag.day, 10));
    var d = new Date(ms);
    var utcMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    var dayOffset = Math.round((localMidnight - utcMidnight) / 86400000);

    var hh = String(hour).padStart(2, '0');
    var mm = String(minute).padStart(2, '0');
    return {
      zone: zone,
      weekday: bag.weekday,
      day: bag.day,
      month: bag.month,
      year: bag.year,
      hour: hour,
      minute: minute,
      hourFraction: hour + minute / 60,
      timeLabel: hh + ':' + mm,
      dateLabel: bag.weekday + ' ' + bag.day + ' ' + bag.month,
      label: bag.weekday + ' ' + bag.day + ' ' + bag.month + ', ' + hh + ':' + mm,
      dayOffset: dayOffset
    };
  }

  function formatInZone(iso, zone) {
    return localParts(iso, zone).label;
  }

  function humanePoints(hourFraction) {
    var h = hourFraction;
    if (h >= 8 && h < 21) return 1;
    if ((h >= 7 && h < 8) || (h >= 21 && h < 23)) return 0.7;
    if ((h >= 6 && h < 7) || (h >= 23 && h < 24)) return 0.3;
    return 0;
  }

  function uniqueZones(zones) {
    var seen = {};
    var out = [];
    (zones || []).forEach(function (z) {
      if (z && !seen[z] && isValidTimeZone(z)) {
        seen[z] = true;
        out.push(z);
      }
    });
    return out;
  }

  function humaneScore(iso, zones) {
    var zs = uniqueZones(zones);
    if (zs.length === 0) return 0;
    var total = 0;
    zs.forEach(function (z) {
      total += humanePoints(localParts(iso, z).hourFraction);
    });
    return Math.round((100 * total) / zs.length);
  }

  function inPreferredWindow(hourFraction, window) {
    if (!window) return false;
    var start = window.startHour;
    var end = window.endHour;
    if (typeof start !== 'number' || typeof end !== 'number') return false;
    if (start === end) return true; // whole day
    if (start < end) return hourFraction >= start && hourFraction < end;
    return hourFraction >= start || hourFraction < end; // wraps midnight
  }

  /*
   * Rank slots for a cohort. options:
   *   homeZone, preferredWindow {startHour, endHour}, durationMinutes
   * Returns a new array, best first; each entry carries per-zone local
   * times so the UI never has to recompute them.
   */
  function rankSlots(slots, zones, options) {
    var opts = options || {};
    var zs = uniqueZones(zones);
    var ranked = (slots || []).map(function (slot) {
      var startISO = slot.startISO || new Date(slot.startMs).toISOString();
      var locals = zs.map(function (z) { return localParts(startISO, z); });
      var humane = humaneScore(startISO, zs);
      var homeLocal = null;
      if (opts.homeZone && isValidTimeZone(opts.homeZone)) {
        homeLocal = localParts(startISO, opts.homeZone);
      }
      var preferredFit = homeLocal && inPreferredWindow(homeLocal.hourFraction, opts.preferredWindow) ? 1 : 0;
      var ranking = Math.round(0.85 * humane + 15 * preferredFit);
      return {
        startISO: startISO,
        startMs: toMs(startISO),
        durationMinutes: opts.durationMinutes || 50,
        humaneScore: humane,
        rankingScore: clamp(ranking, 0, 100),
        inPreferredWindow: preferredFit === 1,
        homeLocal: homeLocal,
        locals: locals
      };
    });
    ranked.sort(function (a, b) {
      if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
      if (b.humaneScore !== a.humaneScore) return b.humaneScore - a.humaneScore;
      return a.startMs - b.startMs;
    });
    return ranked;
  }

  function distractionCounts(distractions) {
    var counts = {};
    DISTRACTION_TYPES.forEach(function (t) { counts[t] = 0; });
    (distractions || []).forEach(function (d) {
      var type = d && DISTRACTION_TYPES.indexOf(d.type) !== -1 ? d.type : 'other';
      counts[type] += 1;
    });
    return counts;
  }

  function focusScore(input) {
    var opts = input || {};
    var planned = typeof opts.plannedMinutes === 'number' && opts.plannedMinutes > 0
      ? opts.plannedMinutes : 0;
    var elapsed = typeof opts.elapsedMinutes === 'number' && opts.elapsedMinutes > 0
      ? opts.elapsedMinutes : 0;
    var penalty = 0;
    (opts.distractions || []).forEach(function (d) {
      var type = d && DISTRACTION_WEIGHTS[d.type] ? d.type : 'other';
      penalty += DISTRACTION_WEIGHTS[type];
    });
    var distractionScore = clamp(100 - penalty, 0, 100);
    var completionScore = planned > 0 ? 100 * Math.min(elapsed / planned, 1) : 0;
    return clamp(Math.round(0.7 * distractionScore + 0.3 * completionScore), 0, 100);
  }

  function icsEscape(text) {
    return String(text == null ? '' : text)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function icsStamp(ms) {
    var d = new Date(ms);
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
      'T' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  }

  function generateICS(input) {
    var opts = input || {};
    var startMs = toMs(opts.startISO);
    if (!isFinite(startMs)) throw new Error('generateICS: invalid start time');
    var duration = typeof opts.durationMinutes === 'number' && opts.durationMinutes > 0
      ? opts.durationMinutes : 50;
    var endMs = startMs + duration * 60 * 1000;
    var stampMs = opts.dtstampISO ? toMs(opts.dtstampISO) : Date.now();
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Novalume//Focus Rooms//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:' + (opts.uid || 'novalume-' + startMs + '@novalume'),
      'DTSTAMP:' + icsStamp(stampMs),
      'DTSTART:' + icsStamp(startMs),
      'DTEND:' + icsStamp(endMs),
      'SUMMARY:' + icsEscape(opts.title || 'Novalume focus session')
    ];
    if (opts.description) lines.push('DESCRIPTION:' + icsEscape(opts.description));
    if (opts.location) lines.push('LOCATION:' + icsEscape(opts.location));
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  function zoneCityLabel(zone) {
    for (var i = 0; i < COHORT_CITIES.length; i++) {
      if (COHORT_CITIES[i].zone === zone) return COHORT_CITIES[i].city;
    }
    return zone.replace(/_/g, ' ');
  }

  function inviteText(input) {
    var opts = input || {};
    var startISO = opts.startISO;
    var duration = opts.durationMinutes || 50;
    var zones = uniqueZones(opts.zones);
    var title = opts.title || 'Novalume focus session';
    var lines = [title + ' — ' + duration + ' min focus room'];
    if (opts.goal) lines.push('Goal: ' + opts.goal);
    lines.push('Starts (local time for each of us):');
    zones.forEach(function (z) {
      var local = localParts(startISO, z);
      var offset = local.dayOffset === 1 ? ' (+1 day)' :
        local.dayOffset === -1 ? ' (-1 day)' : '';
      lines.push('• ' + zoneCityLabel(z) + ' (' + z + '): ' + local.label + offset);
    });
    lines.push('Cameras optional. Log distractions honestly in the ledger — that is the point.');
    return lines.join('\n');
  }

  return {
    COHORT_CITIES: COHORT_CITIES,
    DISTRACTION_TYPES: DISTRACTION_TYPES,
    DISTRACTION_WEIGHTS: DISTRACTION_WEIGHTS,
    isValidTimeZone: isValidTimeZone,
    generateSlots: generateSlots,
    localParts: localParts,
    formatInZone: formatInZone,
    humanePoints: humanePoints,
    humaneScore: humaneScore,
    inPreferredWindow: inPreferredWindow,
    rankSlots: rankSlots,
    distractionCounts: distractionCounts,
    focusScore: focusScore,
    generateICS: generateICS,
    inviteText: inviteText,
    zoneCityLabel: zoneCityLabel
  };
});
