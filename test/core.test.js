'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('generateSlots returns 24 hourly slots in ascending order', () => {
  const slots = core.generateSlots('2026-12-30T03:12:00.000Z', 24);
  assert.equal(slots.length, 24);
  assert.equal(slots[0].startISO, '2026-12-30T04:00:00.000Z');
  for (let i = 1; i < slots.length; i++) {
    assert.equal(slots[i].startMs - slots[i - 1].startMs, 60 * 60 * 1000);
  }
});

test('generateSlots starts strictly after an exact hour boundary', () => {
  const slots = core.generateSlots('2026-12-30T04:00:00.000Z', 24);
  assert.equal(slots[0].startISO, '2026-12-30T05:00:00.000Z');
});

test('timezone conversion: 2026-12-30T03:30Z is 09:00 in Asia/Kolkata', () => {
  const local = core.localParts('2026-12-30T03:30:00.000Z', 'Asia/Kolkata');
  assert.equal(local.timeLabel, '09:00');
  assert.equal(local.hour, 9);
  assert.equal(local.dayOffset, 0);
  assert.equal(core.formatInZone('2026-12-30T03:30:00.000Z', 'Asia/Kolkata'),
    'Wed 30 Dec, 09:00');
});

test('timezone conversion: same instant is previous evening in New York', () => {
  const local = core.localParts('2026-12-30T03:30:00.000Z', 'America/New_York');
  assert.equal(local.timeLabel, '22:30'); // EST, UTC-5 in December
  assert.equal(local.dayOffset, -1);
});

test('humaneScore known case: Kolkata 09:00, London 03:30, New York 22:30', () => {
  // Points: Kolkata 1.0 (core), London 0 (night), New York 0.7 (shoulder)
  // mean = 1.7 / 3 = 0.5667 -> 57
  const score = core.humaneScore('2026-12-30T03:30:00.000Z',
    ['Asia/Kolkata', 'Europe/London', 'America/New_York']);
  assert.equal(score, 57);
});

test('humaneScore stays within 0-100 and handles empty/duplicate zones', () => {
  assert.equal(core.humaneScore('2026-12-30T03:30:00.000Z', []), 0);
  const single = core.humaneScore('2026-12-30T03:30:00.000Z', ['Asia/Kolkata']);
  const dup = core.humaneScore('2026-12-30T03:30:00.000Z',
    ['Asia/Kolkata', 'Asia/Kolkata']);
  assert.equal(single, 100);
  assert.equal(dup, single);
  for (let h = 0; h < 24; h++) {
    const iso = new Date(Date.UTC(2026, 11, 30, h)).toISOString();
    const s = core.humaneScore(iso, core.COHORT_CITIES.map((c) => c.zone));
    assert.ok(s >= 0 && s <= 100, 'score out of bounds at hour ' + h);
  }
});

test('humanePoints bands match the documented formula', () => {
  assert.equal(core.humanePoints(9), 1);
  assert.equal(core.humanePoints(7.5), 0.7);
  assert.equal(core.humanePoints(22.5), 0.7);
  assert.equal(core.humanePoints(6.5), 0.3);
  assert.equal(core.humanePoints(23.5), 0.3);
  assert.equal(core.humanePoints(3), 0);
});

test('rankSlots puts the higher humane score first and breaks ties early', () => {
  const slots = core.generateSlots('2026-12-30T00:00:00.000Z', 24);
  const ranked = core.rankSlots(slots, ['Asia/Kolkata', 'Europe/London'], {
    homeZone: 'Asia/Kolkata',
    preferredWindow: { startHour: 9, endHour: 21 },
    durationMinutes: 50
  });
  assert.equal(ranked.length, 24);
  for (let i = 1; i < ranked.length; i++) {
    assert.ok(ranked[i - 1].rankingScore >= ranked[i].rankingScore);
  }
  // Best slot must be humane for both cities, not a 03:30 London start.
  assert.ok(ranked[0].humaneScore >= 85);
  assert.equal(ranked[0].locals.length, 2);
  assert.ok(ranked[0].homeLocal);
});

test('rankSlots preferred window lifts an in-window slot', () => {
  const slots = [
    { startISO: '2026-12-30T03:30:00.000Z' }, // 09:00 Kolkata
    { startISO: '2026-12-30T16:30:00.000Z' }  // 22:00 Kolkata
  ];
  const ranked = core.rankSlots(slots, ['Asia/Kolkata'], {
    homeZone: 'Asia/Kolkata',
    preferredWindow: { startHour: 9, endHour: 21 },
    durationMinutes: 25
  });
  assert.equal(ranked[0].startISO, '2026-12-30T03:30:00.000Z');
  assert.equal(ranked[0].inPreferredWindow, true);
  assert.equal(ranked[1].inPreferredWindow, false);
});

test('focusScore: full session, zero distractions scores 100', () => {
  assert.equal(core.focusScore({
    plannedMinutes: 50, elapsedMinutes: 50, distractions: []
  }), 100);
});

test('focusScore: half completion with zero distractions scores 85', () => {
  // 0.7 * 100 + 0.3 * 50 = 85
  assert.equal(core.focusScore({
    plannedMinutes: 50, elapsedMinutes: 25, distractions: []
  }), 85);
});

test('focusScore: one phone distraction in a full session scores 94', () => {
  // distractionScore = 92, completion = 100 -> 0.7*92 + 0.3*100 = 94.4 -> 94
  assert.equal(core.focusScore({
    plannedMinutes: 25, elapsedMinutes: 25,
    distractions: [{ type: 'phone' }]
  }), 94);
});

test('focusScore clamps at 0 and counts unknown types as other', () => {
  const many = Array.from({ length: 30 }, () => ({ type: 'phone' }));
  assert.equal(core.focusScore({
    plannedMinutes: 50, elapsedMinutes: 50, distractions: many
  }), 30); // distractionScore clamps to 0, completion still earns 30
  const counts = core.distractionCounts([{ type: 'phone' }, { type: 'mystery' }, {}]);
  assert.equal(counts.phone, 1);
  assert.equal(counts.other, 2);
  assert.equal(counts.social, 0);
});

test('generateICS contains DTSTART, DTEND, SUMMARY with correct duration', () => {
  const ics = core.generateICS({
    title: 'Novalume focus: revise, chapter 4',
    startISO: '2026-12-30T03:30:00.000Z',
    durationMinutes: 50,
    dtstampISO: '2026-12-30T03:00:00.000Z',
    uid: 'test-1@novalume'
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('DTSTART:20261230T033000Z'));
  assert.ok(ics.includes('DTEND:20261230T042000Z'));
  assert.ok(ics.includes('SUMMARY:Novalume focus: revise\\, chapter 4'));
  assert.ok(ics.includes('UID:test-1@novalume'));
  assert.ok(ics.endsWith('\r\n'));
});

test('inviteText lists each cohort city in its own local time', () => {
  const text = core.inviteText({
    title: 'Novalume focus session',
    goal: 'Finish problem set 3',
    startISO: '2026-12-30T03:30:00.000Z',
    durationMinutes: 50,
    zones: ['Asia/Kolkata', 'America/New_York']
  });
  assert.ok(text.includes('Mumbai (Asia/Kolkata): Wed 30 Dec, 09:00'));
  assert.ok(text.includes('New York (America/New_York): Tue 29 Dec, 22:30 (-1 day)'));
  assert.ok(text.includes('Finish problem set 3'));
});

test('isValidTimeZone accepts IANA zones and rejects junk', () => {
  assert.equal(core.isValidTimeZone('Asia/Kolkata'), true);
  assert.equal(core.isValidTimeZone('Not/AZone'), false);
  assert.equal(core.isValidTimeZone(''), false);
});
