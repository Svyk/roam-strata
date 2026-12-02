import assert from "node:assert/strict";
import test from "node:test";

import {
  isDailyDateInWindow,
  isDailyPageTitle,
  isTimeInWindow,
  localMonthForMs,
  localStartOfDayMs,
  parseDailyPageTitle,
  parseTimeToken,
  resolveTimeWindow,
} from "../src/time.js";

test("v0.5: parseDailyPageTitle matches full Roam daily titles strictly with ordinals and leap years", () => {
  assert.deepEqual(parseDailyPageTitle("December 1st, 2026"), { year: 2026, month: 12, day: 1 });
  assert.deepEqual(parseDailyPageTitle("January 2nd, 2026"), { year: 2026, month: 1, day: 2 });
  assert.deepEqual(parseDailyPageTitle("March 3rd, 2026"), { year: 2026, month: 3, day: 3 });
  assert.deepEqual(parseDailyPageTitle("April 4th, 2026"), { year: 2026, month: 4, day: 4 });
  assert.deepEqual(parseDailyPageTitle("May 11th, 2026"), { year: 2026, month: 5, day: 11 });
  assert.deepEqual(parseDailyPageTitle("June 12th, 2026"), { year: 2026, month: 6, day: 12 });
  assert.deepEqual(parseDailyPageTitle("July 13th, 2026"), { year: 2026, month: 7, day: 13 });
  assert.deepEqual(parseDailyPageTitle("August 21st, 2026"), { year: 2026, month: 8, day: 21 });
  assert.deepEqual(parseDailyPageTitle("September 22nd, 2026"), { year: 2026, month: 9, day: 22 });
  assert.deepEqual(parseDailyPageTitle("October 23rd, 2026"), { year: 2026, month: 10, day: 23 });
  assert.deepEqual(parseDailyPageTitle("November 30th, 2026"), { year: 2026, month: 11, day: 30 });
  assert.deepEqual(parseDailyPageTitle("February 29th, 2024"), { year: 2024, month: 2, day: 29 });
  assert.equal(isDailyPageTitle("December 1st, 2026"), true);

  const nonDaily = [
    "",
    null,
    "December 1st, 2026 notes",
    "Notes for December 1st, 2026",
    "December 1th, 2026",
    "December 2st, 2026",
    "May 11st, 2026",
    "May 12nd, 2026",
    "May 13rd, 2026",
    "December 01st, 2026",
    "February 29th, 2026",
    "April 31st, 2026",
    "december 1st, 2026",
    "Dec 1st, 2026",
    "2026-12-01",
  ];
  for (const title of nonDaily) {
    assert.equal(parseDailyPageTitle(title), null, `expected non-daily: ${String(title)}`);
    assert.equal(isDailyPageTitle(title), false, `expected non-daily: ${String(title)}`);
  }
});

test("v0.5: resolveTimeWindow uses pinned local timezone with inclusive after and exclusive before", () => {
  // Pin UTC-8 (Pacific Standard Time: -480 minutes east of UTC)
  const pst = -480;
  // Pin UTC+9 (Tokyo: +540 minutes east of UTC)
  const jst = 540;

  const novPst = resolveTimeWindow([parseTimeToken("during:2026-11")], { tzOffsetMinutes: pst });
  assert.equal(novPst.from, "2026-11-01");
  assert.equal(novPst.to, "2026-12-01");
  assert.equal(novPst.label, "Nov 2026");
  assert.equal(novPst.fromMs, Date.parse("2026-11-01T08:00:00.000Z"));
  assert.equal(novPst.toMs, Date.parse("2026-12-01T08:00:00.000Z"));

  // 2026-11-01T07:59:59.999Z is 2026-10-31 23:59:59.999 PST -> outside Nov 2026 in PST
  assert.equal(isTimeInWindow(Date.parse("2026-11-01T07:59:59.999Z"), novPst), false);
  // 2026-11-01T08:00:00.000Z is 2026-11-01 00:00:00.000 PST -> inclusive start
  assert.equal(isTimeInWindow(Date.parse("2026-11-01T08:00:00.000Z"), novPst), true);
  // 2026-12-01T07:59:59.999Z is 2026-11-30 23:59:59.999 PST -> inside Nov 2026
  assert.equal(isTimeInWindow(Date.parse("2026-12-01T07:59:59.999Z"), novPst), true);
  // 2026-12-01T08:00:00.000Z is 2026-12-01 00:00:00.000 PST -> exclusive end
  assert.equal(isTimeInWindow(Date.parse("2026-12-01T08:00:00.000Z"), novPst), false);
  // Missing timestamp (0) never passes even open-lower windows.
  const beforeDec = resolveTimeWindow([parseTimeToken("before:2026-12")], { tzOffsetMinutes: pst });
  assert.equal(beforeDec.from, null);
  assert.equal(beforeDec.to, "2026-12-01");
  assert.equal(beforeDec.label, "before Dec 2026");
  assert.equal(isTimeInWindow(0, beforeDec), false);

  // Same UTC instant 2026-10-31T16:00:00Z is Nov 1 01:00 JST (in Nov) vs Oct 31 08:00 PST (in Oct).
  const novJst = resolveTimeWindow([parseTimeToken("during:2026-11")], { tzOffsetMinutes: jst });
  assert.equal(novJst.fromMs, Date.parse("2026-10-31T15:00:00.000Z"));
  assert.equal(isTimeInWindow(Date.parse("2026-10-31T16:00:00.000Z"), novJst), true);
  assert.equal(isTimeInWindow(Date.parse("2026-10-31T16:00:00.000Z"), novPst), false);
  assert.equal(localMonthForMs(Date.parse("2026-10-31T16:00:00.000Z"), jst), "2026-11");
  assert.equal(localMonthForMs(Date.parse("2026-10-31T16:00:00.000Z"), pst), "2026-10");
});

test("v0.5: relative last:Nd/Nw/Nm, during:YYYY, combined windows, and daily date matching", () => {
  const pst = -480;
  // Clock pinned to 2026-12-01 12:00:00 PST (2026-12-01T20:00:00Z)
  const clock = () => Date.parse("2026-12-01T20:00:00.000Z");

  const last30 = resolveTimeWindow([parseTimeToken("last:30d")], { now: clock, tzOffsetMinutes: pst });
  assert.equal(last30.from, "2026-11-01");
  assert.equal(last30.to, "2026-12-02");
  assert.equal(last30.label, "last 30 days");
  assert.equal(isDailyDateInWindow({ year: 2026, month: 10, day: 31 }, last30, pst), false);
  assert.equal(isDailyDateInWindow({ year: 2026, month: 11, day: 1 }, last30, pst), true);
  assert.equal(isDailyDateInWindow({ year: 2026, month: 12, day: 1 }, last30, pst), true);
  assert.equal(isDailyDateInWindow({ year: 2026, month: 12, day: 2 }, last30, pst), false);

  const last8w = resolveTimeWindow([parseTimeToken("last:8w")], { now: clock, tzOffsetMinutes: pst });
  assert.equal(last8w.from, "2026-10-06");
  assert.equal(last8w.to, "2026-12-02");
  assert.equal(last8w.label, "last 8 weeks");

  const last6m = resolveTimeWindow([parseTimeToken("last:6m")], { now: clock, tzOffsetMinutes: pst });
  assert.equal(last6m.from, "2026-06-01");
  assert.equal(last6m.to, "2026-12-02");
  assert.equal(last6m.label, "last 6 months");

  // Month clamping: 2026-03-31 minus 1 month -> 2026-02-28 (not March 3).
  const marchClock = () => localStartOfDayMs(2026, 3, 31, pst) + 3600_000;
  const last1m = resolveTimeWindow([parseTimeToken("last:1m")], { now: marchClock, tzOffsetMinutes: pst });
  assert.equal(last1m.from, "2026-02-28");
  assert.equal(last1m.label, "last 1 month");

  const year2026 = resolveTimeWindow([parseTimeToken("during:2026")], { tzOffsetMinutes: pst });
  assert.equal(year2026.from, "2026-01-01");
  assert.equal(year2026.to, "2027-01-01");
  assert.equal(year2026.label, "2026");

  // Combined after: + before: collapses cleanly to Nov 2026 label.
  const combined = resolveTimeWindow(
    [parseTimeToken("after:2026-11-01"), parseTimeToken("before:2026-12")],
    { tzOffsetMinutes: pst },
  );
  assert.equal(combined.from, "2026-11-01");
  assert.equal(combined.to, "2026-12-01");
  assert.equal(combined.label, "Nov 2026");
});
