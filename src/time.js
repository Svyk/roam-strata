const FULL_MONTHS = Object.freeze([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);

const SHORT_MONTHS = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]);

const MONTH_INDEX = new Map(FULL_MONTHS.map((name, i) => [name, i + 1]));

const DAILY_TITLE_RE =
  /^(January|February|March|April|May|June|July|August|September|October|November|December) ([1-9]|[12]\d|3[01])(st|nd|rd|th), (\d{4})$/;

const TIME_PREFIX_RE = /^(after|before|during|last):(.*)$/i;
const ISO_DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const RELATIVE_RE = /^(\d+)([dwm])$/i;

const MAX_RELATIVE = Object.freeze({ d: 36500, w: 5200, m: 1200 });

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function expectedOrdinal(day) {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  const mod10 = day % 10;
  if (mod10 === 1) return "st";
  if (mod10 === 2) return "nd";
  if (mod10 === 3) return "rd";
  return "th";
}

// Matches Roam daily note page titles like "December 1st, 2026" across the full title.
export function parseDailyPageTitle(title) {
  if (typeof title !== "string") return null;
  const match = DAILY_TITLE_RE.exec(title);
  if (!match) return null;
  const month = MONTH_INDEX.get(match[1]);
  const day = Number.parseInt(match[2], 10);
  const suffix = match[3];
  const year = Number.parseInt(match[4], 10);
  if (!month || year < 1) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (suffix !== expectedOrdinal(day)) return null;
  return { year, month, day };
}

export function isDailyPageTitle(title) {
  return parseDailyPageTitle(title) !== null;
}

export function parseTimeToken(raw) {
  if (typeof raw !== "string") return null;
  const match = TIME_PREFIX_RE.exec(raw);
  if (!match) return null;
  const kind = match[1].toLowerCase();
  const value = match[2];

  if (kind === "last") {
    const rel = RELATIVE_RE.exec(value);
    if (!rel) return { valid: false, kind, raw };
    const amount = Number.parseInt(rel[1], 10);
    const unit = rel[2].toLowerCase();
    if (!Number.isFinite(amount) || amount < 1 || amount > MAX_RELATIVE[unit]) {
      return { valid: false, kind, raw };
    }
    return { valid: true, kind, amount, unit, raw };
  }

  const dateMatch = ISO_DATE_RE.exec(value);
  if (!dateMatch) return { valid: false, kind, raw };
  const year = Number.parseInt(dateMatch[1], 10);
  if (year < 1) return { valid: false, kind, raw };
  const hasMonth = dateMatch[2] !== undefined;
  const hasDay = dateMatch[3] !== undefined;
  const month = hasMonth ? Number.parseInt(dateMatch[2], 10) : 1;
  const day = hasDay ? Number.parseInt(dateMatch[3], 10) : 1;
  if (month < 1 || month > 12) return { valid: false, kind, raw };
  if (day < 1 || day > daysInMonth(year, month)) return { valid: false, kind, raw };
  const precision = hasDay ? "day" : (hasMonth ? "month" : "year");
  return { valid: true, kind, precision, year, month, day, raw };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function pad4(n) {
  return String(n).padStart(4, "0");
}

export function formatYmd({ year, month, day }) {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

function sameYmd(a, b) {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function addCalendarDays({ year, month, day }, deltaDays) {
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function nextMonthFirst({ year, month }) {
  return month === 12
    ? { year: year + 1, month: 1, day: 1 }
    : { year, month: month + 1, day: 1 };
}

function subtractCalendarMonths({ year, month, day }, months) {
  const total = (year * 12 + (month - 1)) - months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = ((total % 12) + 12) % 12 + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return { year: targetYear, month: targetMonth, day: targetDay };
}

// Local midnight in epoch ms. When tzOffsetMinutes is provided (minutes east of UTC,
// e.g. -480 for UTC-8, +540 for UTC+9), uses that fixed offset instead of host TZ.
export function localStartOfDayMs(year, month, day, tzOffsetMinutes = undefined) {
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - tzOffsetMinutes * 60_000;
  }
  const dt = new Date(0);
  dt.setFullYear(year, month - 1, day);
  dt.setHours(0, 0, 0, 0);
  return dt.getTime();
}

export function localYmdFromMs(ms, tzOffsetMinutes = undefined) {
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    const dt = new Date(ms + tzOffsetMinutes * 60_000);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
  }
  const dt = new Date(ms);
  return {
    year: dt.getFullYear(),
    month: dt.getMonth() + 1,
    day: dt.getDate(),
  };
}

export function localMonthForMs(ms, tzOffsetMinutes = undefined) {
  const { year, month } = localYmdFromMs(ms, tzOffsetMinutes);
  return `${pad4(year)}-${pad2(month)}`;
}

function formatDateLabel({ year, month, day }, precision = "day") {
  if (precision === "year") return `${year}`;
  if (precision === "month") return `${SHORT_MONTHS[month - 1]} ${year}`;
  return `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
}

function formatRelativeLabel(amount, unit) {
  const unitName = unit === "d" ? "day" : (unit === "w" ? "week" : "month");
  return `last ${amount} ${amount === 1 ? unitName : `${unitName}s`}`;
}

function formatWindowLabel(filters, fromYmd, toYmd, fromMs, toMs) {
  if (filters.length === 1) {
    const only = filters[0];
    if (only.kind === "last") return formatRelativeLabel(only.amount, only.unit);
    if (only.kind === "during") return formatDateLabel(only, only.precision);
    if (only.kind === "after") return `from ${formatDateLabel(only, only.precision)}`;
    if (only.kind === "before") return `before ${formatDateLabel(only, only.precision)}`;
  }

  if (fromMs !== null && toMs !== null) {
    if (fromMs >= toMs) return "empty date range";
    if (sameYmd(toYmd, addCalendarDays(fromYmd, 1))) {
      return formatDateLabel(fromYmd, "day");
    }
    if (fromYmd.day === 1 && sameYmd(toYmd, nextMonthFirst(fromYmd))) {
      return formatDateLabel(fromYmd, "month");
    }
    if (
      fromYmd.month === 1
      && fromYmd.day === 1
      && toYmd.month === 1
      && toYmd.day === 1
      && toYmd.year === fromYmd.year + 1
    ) {
      return `${fromYmd.year}`;
    }
    const endInclusive = addCalendarDays(toYmd, -1);
    if (fromYmd.year === endInclusive.year) {
      return `${SHORT_MONTHS[fromYmd.month - 1]} ${fromYmd.day} – ${formatDateLabel(endInclusive, "day")}`;
    }
    return `${formatDateLabel(fromYmd, "day")} – ${formatDateLabel(endInclusive, "day")}`;
  }

  if (fromYmd) {
    const precision = fromYmd.month === 1 && fromYmd.day === 1
      ? "year"
      : (fromYmd.day === 1 ? "month" : "day");
    return `from ${formatDateLabel(fromYmd, precision)}`;
  }
  if (toYmd) {
    const precision = toYmd.month === 1 && toYmd.day === 1
      ? "year"
      : (toYmd.day === 1 ? "month" : "day");
    return `before ${formatDateLabel(toYmd, precision)}`;
  }
  return "";
}

export function resolveTimeWindow(filters, { now = () => Date.now(), tzOffsetMinutes = undefined } = {}) {
  if (!Array.isArray(filters) || filters.length === 0) return null;

  let fromMs = null;
  let fromYmd = null;
  let toMs = null;
  let toYmd = null;
  let cachedToday = null;

  const getToday = () => {
    if (!cachedToday) {
      const nowMs = typeof now === "function" ? now() : Number(now);
      cachedToday = localYmdFromMs(nowMs, tzOffsetMinutes);
    }
    return cachedToday;
  };

  for (let i = 0; i < filters.length; i += 1) {
    const f = filters[i];
    if (!f) continue;

    let itemFromYmd = null;
    let itemToYmd = null;

    if (f.kind === "after") {
      itemFromYmd = { year: f.year, month: f.month, day: f.day };
    } else if (f.kind === "before") {
      itemToYmd = { year: f.year, month: f.month, day: f.day };
    } else if (f.kind === "during") {
      itemFromYmd = { year: f.year, month: f.month, day: f.day };
      if (f.precision === "year") {
        itemToYmd = { year: f.year + 1, month: 1, day: 1 };
      } else if (f.precision === "month") {
        itemToYmd = nextMonthFirst(itemFromYmd);
      } else {
        itemToYmd = addCalendarDays(itemFromYmd, 1);
      }
    } else if (f.kind === "last") {
      const today = getToday();
      if (f.unit === "d") itemFromYmd = addCalendarDays(today, -f.amount);
      else if (f.unit === "w") itemFromYmd = addCalendarDays(today, -f.amount * 7);
      else if (f.unit === "m") itemFromYmd = subtractCalendarMonths(today, f.amount);
      itemToYmd = addCalendarDays(today, 1);
    }

    if (itemFromYmd) {
      const ms = localStartOfDayMs(itemFromYmd.year, itemFromYmd.month, itemFromYmd.day, tzOffsetMinutes);
      if (fromMs === null || ms > fromMs) {
        fromMs = ms;
        fromYmd = itemFromYmd;
      }
    }
    if (itemToYmd) {
      const ms = localStartOfDayMs(itemToYmd.year, itemToYmd.month, itemToYmd.day, tzOffsetMinutes);
      if (toMs === null || ms < toMs) {
        toMs = ms;
        toYmd = itemToYmd;
      }
    }
  }

  return {
    from: fromYmd ? formatYmd(fromYmd) : null,
    to: toYmd ? formatYmd(toYmd) : null,
    fromMs,
    toMs,
    label: formatWindowLabel(filters, fromYmd, toYmd, fromMs, toMs),
  };
}

export function isTimeInWindow(ms, window) {
  if (!window) return true;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return false;
  if (window.fromMs !== null && ms < window.fromMs) return false;
  if (window.toMs !== null && ms >= window.toMs) return false;
  return true;
}

export function isDailyDateInWindow(date, window, tzOffsetMinutes = undefined) {
  if (!window || !date) return false;
  const ms = localStartOfDayMs(date.year, date.month, date.day, tzOffsetMinutes);
  if (window.fromMs !== null && ms < window.fromMs) return false;
  if (window.toMs !== null && ms >= window.toMs) return false;
  return true;
}
