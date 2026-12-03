/* Strata v0.7.0 | MIT | generated; edit src/ */

// src/time.js
var FULL_MONTHS = Object.freeze([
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
  "December"
]);
var SHORT_MONTHS = Object.freeze([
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
  "Dec"
]);
var MONTH_INDEX = new Map(FULL_MONTHS.map((name, i) => [name, i + 1]));
var DAILY_TITLE_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December) ([1-9]|[12]\d|3[01])(st|nd|rd|th), (\d{4})$/;
var TIME_PREFIX_RE = /^(after|before|during|last):(.*)$/i;
var ISO_DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
var RELATIVE_RE = /^(\d+)([dwm])$/i;
var MAX_RELATIVE = Object.freeze({ d: 36500, w: 5200, m: 1200 });
function isLeapYear(year) {
  return year % 4 === 0 && year % 100 !== 0 || year % 400 === 0;
}
function daysInMonth(year, month) {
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
function parseDailyPageTitle(title) {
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
function parseTimeToken(raw) {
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
  const hasMonth = dateMatch[2] !== void 0;
  const hasDay = dateMatch[3] !== void 0;
  const month = hasMonth ? Number.parseInt(dateMatch[2], 10) : 1;
  const day = hasDay ? Number.parseInt(dateMatch[3], 10) : 1;
  if (month < 1 || month > 12) return { valid: false, kind, raw };
  if (day < 1 || day > daysInMonth(year, month)) return { valid: false, kind, raw };
  const precision = hasDay ? "day" : hasMonth ? "month" : "year";
  return { valid: true, kind, precision, year, month, day, raw };
}
function pad2(n) {
  return String(n).padStart(2, "0");
}
function pad4(n) {
  return String(n).padStart(4, "0");
}
function formatYmd({ year, month, day }) {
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
    day: dt.getUTCDate()
  };
}
function nextMonthFirst({ year, month }) {
  return month === 12 ? { year: year + 1, month: 1, day: 1 } : { year, month: month + 1, day: 1 };
}
function subtractCalendarMonths({ year, month, day }, months) {
  const total = year * 12 + (month - 1) - months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12 + 12) % 12 + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return { year: targetYear, month: targetMonth, day: targetDay };
}
function localStartOfDayMs(year, month, day, tzOffsetMinutes = void 0) {
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - tzOffsetMinutes * 6e4;
  }
  const dt = /* @__PURE__ */ new Date(0);
  dt.setFullYear(year, month - 1, day);
  dt.setHours(0, 0, 0, 0);
  return dt.getTime();
}
function localYmdFromMs(ms, tzOffsetMinutes = void 0) {
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    const dt2 = new Date(ms + tzOffsetMinutes * 6e4);
    return {
      year: dt2.getUTCFullYear(),
      month: dt2.getUTCMonth() + 1,
      day: dt2.getUTCDate()
    };
  }
  const dt = new Date(ms);
  return {
    year: dt.getFullYear(),
    month: dt.getMonth() + 1,
    day: dt.getDate()
  };
}
function formatDateLabel({ year, month, day }, precision = "day") {
  if (precision === "year") return `${year}`;
  if (precision === "month") return `${SHORT_MONTHS[month - 1]} ${year}`;
  return `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
}
function formatRelativeLabel(amount, unit) {
  const unitName = unit === "d" ? "day" : unit === "w" ? "week" : "month";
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
    if (fromYmd.month === 1 && fromYmd.day === 1 && toYmd.month === 1 && toYmd.day === 1 && toYmd.year === fromYmd.year + 1) {
      return `${fromYmd.year}`;
    }
    const endInclusive = addCalendarDays(toYmd, -1);
    if (fromYmd.year === endInclusive.year) {
      return `${SHORT_MONTHS[fromYmd.month - 1]} ${fromYmd.day} – ${formatDateLabel(endInclusive, "day")}`;
    }
    return `${formatDateLabel(fromYmd, "day")} – ${formatDateLabel(endInclusive, "day")}`;
  }
  if (fromYmd) {
    const precision = fromYmd.month === 1 && fromYmd.day === 1 ? "year" : fromYmd.day === 1 ? "month" : "day";
    return `from ${formatDateLabel(fromYmd, precision)}`;
  }
  if (toYmd) {
    const precision = toYmd.month === 1 && toYmd.day === 1 ? "year" : toYmd.day === 1 ? "month" : "day";
    return `before ${formatDateLabel(toYmd, precision)}`;
  }
  return "";
}
function resolveTimeWindow(filters, { now = () => Date.now(), tzOffsetMinutes = void 0 } = {}) {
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
    label: formatWindowLabel(filters, fromYmd, toYmd, fromMs, toMs)
  };
}
function isTimeInWindow(ms, window) {
  if (!window) return true;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return false;
  if (window.fromMs !== null && ms < window.fromMs) return false;
  if (window.toMs !== null && ms >= window.toMs) return false;
  return true;
}
function isDailyDateInWindow(date, window, tzOffsetMinutes = void 0) {
  if (!window || !date) return false;
  const ms = localStartOfDayMs(date.year, date.month, date.day, tzOffsetMinutes);
  if (window.fromMs !== null && ms < window.fromMs) return false;
  if (window.toMs !== null && ms >= window.toMs) return false;
  return true;
}

// src/query.js
var MAX_INCLUDE_TERMS = 8;
var MAX_EXCLUDE_TERMS = 4;
var MAX_SCOPES = 4;
var STOP_WORDS = /* @__PURE__ */ new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "with"
]);
var TAG_TRAILING = ".,;:!?)";
var PLAIN_WORD = /^[a-z]+$/;
var VOWELS = "aeiou";
function makePatternStem(base) {
  const clean = String(base);
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Object.freeze({ base: clean, pattern: `${escaped}(?:y|ie)` });
}
function isPatternTerm(value) {
  return Boolean(
    value && typeof value === "object" && typeof value.pattern === "string" && value.pattern.length > 0 && typeof value.base === "string"
  );
}
function termKey(term) {
  if (isPatternTerm(term)) return `p:${term.pattern.toLowerCase()}`;
  if (typeof term === "string" && term.length > 0) return `s:${term.toLowerCase()}`;
  return "";
}
function collapseDouble(stem) {
  const n = stem.length;
  if (n - 1 >= 4 && stem[n - 1] === stem[n - 2] && !VOWELS.includes(stem[n - 1])) {
    return stem.slice(0, -1);
  }
  return stem;
}
function stemTerm(word) {
  if (typeof word !== "string" || !PLAIN_WORD.test(word)) return word;
  let stem = word;
  if (word.endsWith("ies")) {
    const baseLen = word.length - 3;
    if (baseLen >= 5) {
      stem = word.slice(0, -3);
    } else if (baseLen === 4 && !VOWELS.includes(word[3])) {
      return makePatternStem(word.slice(0, 4));
    }
  } else if (word.endsWith("ied") && word.length === 7 && !VOWELS.includes(word[3])) {
    return makePatternStem(word.slice(0, 4));
  } else if (word.endsWith("ing")) {
    if (word.length - 3 >= 4) stem = collapseDouble(word.slice(0, -3));
  } else if (word.endsWith("ed")) {
    if (word.length - 2 >= 4) stem = collapseDouble(word.slice(0, -2));
  } else if (/(ch|sh|ss|x|z)es$/.test(word)) {
    if (word.length - 2 >= 4) stem = word.slice(0, -2);
  } else if (/[^sui]s$/.test(word)) {
    if (word.length - 1 >= 4) stem = word.slice(0, -1);
  } else if (word.endsWith("ly")) {
    if (word.length - 2 >= 5) stem = word.slice(0, -2);
  } else if (word.endsWith("y") && word.length >= 5 && !VOWELS.includes(word[word.length - 2])) {
    return makePatternStem(word.slice(0, -1));
  }
  return STOP_WORDS.has(stem) ? word : stem;
}
function isSpace(ch) {
  return /\s/.test(ch);
}
function findClosingBrackets(text, open) {
  let depth = 1;
  let i = open + 2;
  while (i < text.length) {
    if (text.startsWith("[[", i)) {
      depth += 1;
      i += 2;
    } else if (text.startsWith("]]", i)) {
      depth -= 1;
      i += 2;
      if (depth === 0) return i;
    } else {
      i += 1;
    }
  }
  return -1;
}
function readRef(text, at) {
  const length = text.length;
  if (text.startsWith("#[[", at)) {
    const close = findClosingBrackets(text, at + 1);
    if (close < 0) return null;
    const title = text.slice(at + 3, close - 2);
    return title.trim().length === 0 ? null : { title, end: close };
  }
  if (text.startsWith("[[", at)) {
    const close = findClosingBrackets(text, at);
    if (close < 0) return null;
    const title = text.slice(at + 2, close - 2);
    return title.trim().length === 0 ? null : { title, end: close };
  }
  if (text[at] === "#" && at + 1 < length && !isSpace(text[at + 1])) {
    let end = at + 1;
    while (end < length && !isSpace(text[end])) end += 1;
    let tagEnd = end;
    while (tagEnd > at + 1 && TAG_TRAILING.includes(text[tagEnd - 1])) tagEnd -= 1;
    const title = text.slice(at + 1, tagEnd);
    return title.length === 0 ? null : { title, end };
  }
  return null;
}
function tokenize(text) {
  const tokens = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    while (i < length && isSpace(text[i])) i += 1;
    if (i >= length) break;
    const start = i;
    let excluded = false;
    if (text[i] === "-" && i + 1 < length && !isSpace(text[i + 1])) {
      excluded = true;
      i += 1;
    }
    const isScope = !excluded && text.slice(i, i + 3).toLowerCase() === "in:";
    const refAt = isScope ? i + 3 : i;
    const ref = readRef(text, refAt);
    if (ref) {
      tokens.push({
        kind: isScope ? "scope" : "ref",
        title: ref.title,
        term: ref.title.toLowerCase(),
        raw: text.slice(start, ref.end),
        excluded,
        quoted: false,
        start,
        end: ref.end
      });
      i = ref.end;
      continue;
    }
    let quoted = false;
    let raw = "";
    if (text[i] === '"') {
      quoted = true;
      i += 1;
      const phraseStart = i;
      while (i < length && text[i] !== '"') i += 1;
      raw = text.slice(phraseStart, i);
      if (i < length && text[i] === '"') i += 1;
    } else {
      const wordStart = i;
      while (i < length && !isSpace(text[i])) i += 1;
      raw = text.slice(wordStart, i);
    }
    if (raw.trim().length === 0) continue;
    if (!excluded && !quoted) {
      const timeFilter = parseTimeToken(raw);
      if (timeFilter) {
        tokens.push({
          kind: "time",
          timeFilter,
          term: raw.toLowerCase(),
          raw: text.slice(start, i),
          excluded: false,
          quoted: false,
          start,
          end: i
        });
        continue;
      }
    }
    tokens.push({
      kind: "word",
      term: raw.toLowerCase(),
      raw: text.slice(start, i),
      excluded,
      quoted,
      start,
      end: i
    });
  }
  return tokens;
}
function dedupeWords(tokens) {
  const map = /* @__PURE__ */ new Map();
  for (const token of tokens) {
    const existing = map.get(token.term);
    if (existing) {
      if (token.quoted) existing.quoted = true;
    } else {
      map.set(token.term, { term: token.term, quoted: token.quoted, start: token.start, raw: token.raw });
    }
  }
  return [...map.values()];
}
function dedupeRefs(tokens) {
  const map = /* @__PURE__ */ new Map();
  for (const token of tokens) {
    if (!map.has(token.term)) {
      map.set(token.term, { title: token.title, term: token.term, start: token.start, raw: token.raw });
    }
  }
  return [...map.values()];
}
function emptyQuery() {
  return {
    include: [],
    exclude: [],
    refInclude: [],
    refExclude: [],
    scopes: [],
    timeFilters: [],
    stems: [],
    terms: [],
    spans: [],
    ignored: []
  };
}
function parseQuery(text) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return emptyQuery();
  }
  const tokens = tokenize(text);
  const rawInclude = dedupeWords(tokens.filter((t) => t.kind === "word" && !t.excluded));
  const rawExclude = dedupeWords(tokens.filter((t) => t.kind === "word" && t.excluded));
  const rawRefInclude = dedupeRefs(tokens.filter((t) => t.kind === "ref" && !t.excluded));
  const rawRefExclude = dedupeRefs(tokens.filter((t) => t.kind === "ref" && t.excluded));
  const rawScopes = dedupeRefs(tokens.filter((t) => t.kind === "scope"));
  const ignored = [];
  const ignoredSet = /* @__PURE__ */ new Set();
  const addIgnored = (label) => {
    if (!ignoredSet.has(label)) {
      ignoredSet.add(label);
      ignored.push(label);
    }
  };
  const sizedInclude = [];
  for (const item of rawInclude) {
    if (!item.quoted && item.term.length < 2) {
      addIgnored(item.term);
    } else {
      sizedInclude.push(item);
    }
  }
  const hasNonStopInclude = rawRefInclude.length > 0 || sizedInclude.some(
    (item) => item.quoted || !STOP_WORDS.has(item.term)
  );
  const filteredInclude = [];
  for (const item of sizedInclude) {
    if (hasNonStopInclude && !item.quoted && STOP_WORDS.has(item.term)) {
      addIgnored(item.term);
    } else {
      filteredInclude.push({ kind: "word", ...item });
    }
  }
  const combinedInclude = [
    ...filteredInclude,
    ...rawRefInclude.map((item) => ({ kind: "ref", ...item }))
  ].sort((a, b) => a.start - b.start);
  const keptInclude = combinedInclude.slice(0, MAX_INCLUDE_TERMS);
  for (const extra of combinedInclude.slice(MAX_INCLUDE_TERMS)) {
    addIgnored(extra.kind === "word" ? extra.term : extra.raw);
  }
  const filteredExclude = [];
  for (const item of rawExclude) {
    if (!item.quoted && (item.term.length < 2 || STOP_WORDS.has(item.term))) {
      addIgnored(`-${item.term}`);
    } else {
      filteredExclude.push({ kind: "word", ...item });
    }
  }
  const combinedExclude = [
    ...filteredExclude,
    ...rawRefExclude.map((item) => ({ kind: "ref", ...item }))
  ].sort((a, b) => a.start - b.start);
  const keptExclude = combinedExclude.slice(0, MAX_EXCLUDE_TERMS);
  for (const extra of combinedExclude.slice(MAX_EXCLUDE_TERMS)) {
    addIgnored(extra.kind === "word" ? `-${extra.term}` : extra.raw);
  }
  const keptScopes = rawScopes.slice(0, MAX_SCOPES);
  for (const extra of rawScopes.slice(MAX_SCOPES)) {
    addIgnored(extra.raw);
  }
  const timeFilters = [];
  const seenTime = /* @__PURE__ */ new Set();
  for (const token of tokens) {
    if (token.kind !== "time") continue;
    if (!token.timeFilter.valid) {
      addIgnored(token.raw);
      continue;
    }
    if (!seenTime.has(token.term)) {
      seenTime.add(token.term);
      timeFilters.push(token.timeFilter);
    }
  }
  const terms = keptInclude.map((item) => item.kind === "word" ? item.quoted ? { kind: "word", term: item.term, quoted: true } : { kind: "word", term: item.term, quoted: false, stem: stemTerm(item.term) } : { kind: "ref", term: item.title, title: item.title, raw: item.raw });
  const keyOf = (kind, excluded, term) => `${kind}|${excluded ? "-" : "+"}|${term}`;
  const kept = /* @__PURE__ */ new Map();
  keptInclude.forEach((item, index) => {
    kept.set(keyOf(item.kind, false, item.kind === "word" ? item.term : item.title.toLowerCase()), index);
  });
  for (const item of keptExclude) {
    kept.set(keyOf(item.kind, true, item.kind === "word" ? item.term : item.title.toLowerCase()), -1);
  }
  for (const item of keptScopes) {
    kept.set(keyOf("scope", false, item.title.toLowerCase()), -1);
  }
  const spans = tokens.map((token) => {
    if (token.kind === "time") {
      return {
        start: token.start,
        end: token.end,
        kind: "time",
        excluded: false,
        quoted: false,
        term: token.raw,
        index: -1,
        ignored: !token.timeFilter.valid
      };
    }
    const key = keyOf(token.kind, token.excluded, token.term);
    const index = kept.get(key);
    return {
      start: token.start,
      end: token.end,
      kind: token.kind,
      excluded: token.excluded,
      quoted: token.quoted,
      term: token.kind === "word" ? token.term : token.title,
      index: index === void 0 ? -1 : index,
      ignored: index === void 0
    };
  });
  return {
    include: keptInclude.filter((item) => item.kind === "word").map((item) => item.term),
    stems: terms.filter((item) => item.kind === "word").map((item) => item.stem ?? item.term),
    exclude: keptExclude.filter((item) => item.kind === "word").map((item) => item.term),
    refInclude: keptInclude.filter((item) => item.kind === "ref").map((item) => item.title),
    refExclude: keptExclude.filter((item) => item.kind === "ref").map((item) => item.title),
    scopes: keptScopes.map((item) => item.title),
    timeFilters,
    terms,
    spans,
    ignored
  };
}
function refToken(original, title) {
  if (original.startsWith("#[[")) return `#[[${title}]]`;
  if (original.startsWith("#")) {
    return /[\s[\]]/.test(title) || /[.,;:!?)]$/.test(title) ? `#[[${title}]]` : `#${title}`;
  }
  return `[[${title}]]`;
}
function applySuggestions(text, items) {
  const words = /* @__PURE__ */ new Map();
  const refs = /* @__PURE__ */ new Map();
  for (const item of items || []) {
    if (!item || typeof item.term !== "string" || typeof item.suggestion !== "string") continue;
    if (item.kind === "ref") refs.set(item.term.toLowerCase(), item.suggestion);
    else words.set(item.term, item.suggestion);
  }
  const edits = [];
  for (const span of parseQuery(text).spans) {
    if (span.excluded || span.ignored) continue;
    if (span.kind === "word" && !span.quoted && words.has(span.term)) {
      edits.push({ start: span.start, end: span.end, value: words.get(span.term) });
    } else if (span.kind === "ref" && refs.has(String(span.term).toLowerCase())) {
      edits.push({
        start: span.start,
        end: span.end,
        value: refToken(text.slice(span.start, span.end), refs.get(String(span.term).toLowerCase()))
      });
    }
  }
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
  }
  return out;
}
function buildSemanticQuery(parsedOrText) {
  const parsed = typeof parsedOrText === "string" ? parseQuery(parsedOrText) : parsedOrText;
  if (!parsed || typeof parsed !== "object") return "";
  const parts = [];
  if (Array.isArray(parsed.spans) && parsed.spans.length > 0) {
    for (const span of parsed.spans) {
      if (!span || span.excluded) continue;
      if (span.kind !== "word" && span.kind !== "ref") continue;
      const clean = String(span.term ?? "").replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
      if (clean.length > 0) parts.push(clean);
    }
  } else if (Array.isArray(parsed.terms)) {
    for (const term of parsed.terms) {
      if (!term) continue;
      const clean = String(term.term ?? "").replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
      if (clean.length > 0) parts.push(clean);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

// src/engine.js
var UNITS_BY_MARK = [
  1e8,
  1e7,
  1e6,
  1e5,
  1e4,
  1e3,
  100,
  10,
  1
];
var POINTS_DIVISOR = 1e5;
var LINK_FAN_IN = 50;
var NEAR_FIRST_SURPRISE = 10;
function unitsForMark(mark) {
  if (mark >= 0 && mark < UNITS_BY_MARK.length) return UNITS_BY_MARK[mark];
  return Math.max(1, Math.round(10 ** (8 - mark)));
}
var DEFAULT_ORDER = Object.freeze([
  "units",
  "quality",
  "floorSignificance",
  "frecency",
  "significance",
  "recency",
  "id"
]);
function sortValue(item, key) {
  if (key === "floorSignificance") return Math.floor(item.significance ?? 0);
  return item[key] ?? 0;
}
function createComparator(order = DEFAULT_ORDER) {
  const keys = order && order.length > 0 ? [...order] : [...DEFAULT_ORDER];
  return (a, b) => {
    for (let i = 0; i < keys.length; i += 1) {
      const diff = sortValue(b, keys[i]) - sortValue(a, keys[i]);
      if (diff !== 0) return diff;
    }
    return 0;
  };
}
function qualityLookup(source) {
  if (typeof source === "number") return () => source;
  if (source && typeof source.get === "function") return (id) => source.get(id) ?? 1;
  return () => 1;
}
function createDepthCounter(childrenOf, memo) {
  const memos = memo || [];
  const count = (node, levels) => {
    if (levels <= 0 || typeof childrenOf !== "function") return 1;
    let map = memos[levels];
    if (!map) {
      map = /* @__PURE__ */ new Map();
      memos[levels] = map;
    }
    const cached = map.get(node);
    if (cached !== void 0) return cached;
    let total = 1;
    const kids = childrenOf(node);
    if (kids) {
      for (let i = 0; i < kids.length; i += 1) total += count(kids[i], levels - 1);
    }
    map.set(node, total);
    return total;
  };
  return count;
}
function bucketMapOf(bucket) {
  if (!bucket) return null;
  if (bucket instanceof Map) return bucket;
  if (bucket.best instanceof Map) return bucket.best;
  return null;
}
function pairwiseAssociation(bucketA, bucketB, universe) {
  const mapA = bucketMapOf(bucketA);
  const mapB = bucketMapOf(bucketB);
  if (!mapA || !mapB || !(universe > 0)) return 0;
  const [small, large] = mapA.size <= mapB.size ? [mapA, mapB] : [mapB, mapA];
  let overlap = 0;
  for (const key of small.keys()) {
    if (large.has(key)) overlap += 1;
  }
  const expected = mapA.size * mapB.size / universe;
  return Math.log((overlap + 0.5) / (expected + 0.5));
}
var ODD_TIE_EPS = 1e-12;
function findOddWord(buckets, universe) {
  if (!Array.isArray(buckets) || buckets.length < 3 || !(universe > 0)) return null;
  const k = buckets.length;
  const maps = new Array(k);
  for (let i = 0; i < k; i += 1) {
    const raw = buckets[i];
    if (raw && typeof raw.hitCount === "number" && raw.hitCount <= 0) return null;
    const map = bucketMapOf(raw);
    if (!map || map.size === 0) return null;
    maps[i] = map;
  }
  const sums = new Float64Array(k);
  for (let i = 0; i < k; i += 1) {
    for (let j = i + 1; j < k; j += 1) {
      const a = pairwiseAssociation(maps[i], maps[j], universe);
      sums[i] += a;
      sums[j] += a;
    }
  }
  const scores = new Array(k);
  let minIdx = -1;
  let minScore = Number.POSITIVE_INFINITY;
  let secondScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < k; i += 1) {
    const score = sums[i] / (k - 1);
    scores[i] = score;
    if (score < minScore) {
      secondScore = minScore;
      minScore = score;
      minIdx = i;
    } else if (score < secondScore) {
      secondScore = score;
    }
  }
  if (minIdx === -1 || !Number.isFinite(minScore)) return null;
  if (Math.abs(secondScore - minScore) <= ODD_TIE_EPS) return null;
  return { index: minIdx, score: minScore, scores };
}
function rowSurprise({ nodeId, dropIndex = -1, logComplements, count, maxLevels }) {
  if (!Array.isArray(logComplements) || logComplements.length === 0) return 0;
  const n = typeof count === "function" ? Math.max(1, count(nodeId, maxLevels)) : 1;
  let total = 0;
  for (let i = 0; i < logComplements.length; i += 1) {
    if (i === dropIndex) continue;
    const lc = logComplements[i];
    if (lc < 0) {
      const prob = -Math.expm1(n * lc);
      if (prob > 0 && prob < 1) {
        total -= Math.log(prob);
      }
    }
  }
  return total;
}
function buildBucket(hits, parentsOf, maxLevels, qualityOf, pageLinkParentsOf = null) {
  const best = /* @__PURE__ */ new Map();
  const source = /* @__PURE__ */ new Map();
  const hasPageLinks = typeof pageLinkParentsOf === "function";
  const usedLink = hasPageLinks ? /* @__PURE__ */ new Map() : null;
  const ordered = [...hits].sort((a, b) => qualityOf(b) - qualityOf(a) || b - a);
  let hitCount = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const hit = ordered[i];
    if (i > 0 && hit === ordered[i - 1]) continue;
    hitCount += 1;
    const existingHit = best.get(hit);
    if (existingHit !== void 0 && existingHit <= 0) continue;
    best.set(hit, 0);
    source.set(hit, hit);
    if (hasPageLinks) usedLink.set(hit, false);
    if (maxLevels <= 0) continue;
    if (!hasPageLinks) {
      const queue2 = [hit, 0];
      let head2 = 0;
      while (head2 < queue2.length) {
        const node = queue2[head2++];
        const nextMark = queue2[head2++] + 1;
        const parents = parentsOf(node);
        if (!parents || parents.length === 0) continue;
        for (let p = 0; p < parents.length; p += 1) {
          const parent = parents[p];
          if (parent === void 0) continue;
          const existing = best.get(parent);
          if (existing !== void 0 && existing <= nextMark) continue;
          best.set(parent, nextMark);
          source.set(parent, hit);
          if (nextMark < maxLevels) {
            queue2.push(parent, nextMark);
          }
        }
      }
      continue;
    }
    const queue = [hit, 0, false];
    let head = 0;
    const relax = (parent, nextMark, nextUsedLink) => {
      if (parent === void 0) return;
      const existing = best.get(parent);
      if (existing !== void 0) {
        if (existing < nextMark) return;
        if (existing === nextMark) {
          if (source.get(parent) === hit && usedLink.get(parent) === true && !nextUsedLink) {
            usedLink.set(parent, false);
            if (nextMark < maxLevels) queue.push(parent, nextMark, false);
          }
          return;
        }
      }
      best.set(parent, nextMark);
      source.set(parent, hit);
      usedLink.set(parent, nextUsedLink);
      if (nextMark < maxLevels) queue.push(parent, nextMark, nextUsedLink);
    };
    while (head < queue.length) {
      const node = queue[head++];
      const nextMark = queue[head++] + 1;
      const nodeUsedLink = queue[head++];
      const parents = parentsOf(node);
      if (parents && parents.length > 0) {
        for (let p = 0; p < parents.length; p += 1) {
          relax(parents[p], nextMark, nodeUsedLink);
        }
      }
      const linkParents = pageLinkParentsOf(node);
      if (linkParents && linkParents.length > 0) {
        for (let p = 0; p < linkParents.length; p += 1) {
          relax(linkParents[p], nextMark, true);
        }
      }
    }
  }
  return { best, source, usedLink, hitCount };
}
function isViaRef(resultId, evidenceId, mark, parentOf) {
  let current = evidenceId;
  for (let step = 0; step < mark; step += 1) {
    current = parentOf(current);
    if (current === void 0) return true;
  }
  return current !== resultId;
}
function rank({
  includeHits,
  excludeHits = [],
  parentsOf,
  parentOf,
  pageLinkParentsOf = null,
  maxLevels = 4,
  skip = null,
  excludedNodes = null,
  scopeNodes = null,
  includeQuality = null,
  nodeCount = 0,
  childrenOf = null,
  countMemo = null,
  timeOf = null,
  frecencyById = null,
  order = DEFAULT_ORDER,
  returnBuckets = false
}) {
  if (!includeHits || includeHits.length === 0) {
    return { results: [], total: 0, missing: [] };
  }
  const realParentOf = typeof parentOf === "function" ? parentOf : () => void 0;
  const resolveParents = typeof parentsOf === "function" ? parentsOf : (id) => {
    const parent = realParentOf(id);
    return parent === void 0 ? [] : [parent];
  };
  const hasPageLinks = typeof pageLinkParentsOf === "function";
  const allParentsOf = hasPageLinks ? (id) => {
    const base = resolveParents(id);
    const links = pageLinkParentsOf(id);
    if (!links || links.length === 0) return base;
    if (!base || base.length === 0) return links;
    return [...base, ...links];
  } : resolveParents;
  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;
  const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
  const hasScope = Boolean(scopeNodes);
  const dropHit = (id) => hasSkip && skip.has(id) || hasExcludedNodes && excludedNodes.has(id) || hasScope && !scopeNodes.has(id);
  const hasDrop = hasSkip || hasExcludedNodes || hasScope;
  const cleanedInclude = [];
  const missing = [];
  for (let i = 0; i < termCount; i += 1) {
    const raw = includeHits[i] || [];
    const kept = hasDrop ? raw.filter((id) => !dropHit(id)) : [...raw];
    cleanedInclude.push(kept);
    if (kept.length === 0) missing.push(i);
  }
  if (missing.length > 0) {
    return { results: [], total: 0, missing };
  }
  const qualityOfTerm = [];
  for (let i = 0; i < termCount; i += 1) {
    qualityOfTerm.push(qualityLookup(includeQuality?.[i]));
  }
  const buckets = new Array(termCount);
  let smallestIndex = 0;
  for (let i = 0; i < termCount; i += 1) {
    buckets[i] = buildBucket(
      cleanedInclude[i],
      resolveParents,
      maxLevels,
      qualityOfTerm[i],
      hasPageLinks ? pageLinkParentsOf : null
    );
    if (buckets[i].best.size < buckets[smallestIndex].best.size) {
      smallestIndex = i;
    }
  }
  const excludeBuckets = [];
  for (const raw of excludeHits) {
    if (!raw || raw.length === 0) continue;
    const kept = hasDrop ? raw.filter((id) => !dropHit(id)) : [...raw];
    if (kept.length > 0) {
      excludeBuckets.push(buildBucket(kept, allParentsOf, maxLevels, () => 0).best);
    }
  }
  const universe = hasScope ? scopeNodes.size : nodeCount;
  const logComplement = buckets.map((bucket) => {
    if (!(universe > 0)) return 0;
    const p = bucket.hitCount / universe;
    return p > 0 && p < 1 ? Math.log1p(-p) : 0;
  });
  const count = createDepthCounter(childrenOf, countMemo);
  const candidates = [];
  for (const [nodeId] of buckets[smallestIndex].best) {
    if (hasExcludedNodes && excludedNodes.has(nodeId)) continue;
    if (hasScope && !scopeNodes.has(nodeId)) continue;
    let matchedAll = true;
    for (let i = 0; i < termCount; i += 1) {
      if (i === smallestIndex) continue;
      if (!buckets[i].best.has(nodeId)) {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;
    let excluded = false;
    for (let j = 0; j < excludeBuckets.length; j += 1) {
      if (excludeBuckets[j].has(nodeId)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;
    const marks = new Array(termCount);
    const evidence = new Array(termCount);
    const qualities = new Array(termCount);
    let units = 0;
    let quality = 0;
    let significance = 0;
    let recency = 0;
    for (let i = 0; i < termCount; i += 1) {
      const m = buckets[i].best.get(nodeId);
      const evidenceId = buckets[i].source.get(nodeId);
      marks[i] = m;
      evidence[i] = evidenceId;
      units += unitsForMark(m);
      qualities[i] = qualityOfTerm[i](evidenceId);
      quality += qualities[i];
      if (logComplement[i] !== 0) {
        significance -= Math.log(-Math.expm1(count(nodeId, m) * logComplement[i]));
      }
      if (typeof timeOf === "function") {
        const time = timeOf(evidenceId) || 0;
        if (time > recency) recency = time;
      }
    }
    candidates.push({
      id: nodeId,
      units,
      points: units / POINTS_DIVISOR,
      marks,
      evidence,
      qualities,
      quality,
      significance,
      recency,
      frecency: frecencyById?.get(nodeId) ?? 0
    });
  }
  const byUnits = [...candidates].sort((a, b) => b.units - a.units || b.id - a.id);
  const maxBelow = /* @__PURE__ */ new Map();
  for (let i = 0; i < byUnits.length; i += 1) {
    const { id, units } = byUnits[i];
    const parents = allParentsOf(id);
    if (!parents || parents.length === 0) continue;
    const stack = [];
    for (let p = 0; p < parents.length; p += 1) {
      const parent = parents[p];
      if (parent === void 0 || maxBelow.has(parent)) continue;
      maxBelow.set(parent, units);
      stack.push(parent);
    }
    while (stack.length > 0) {
      const cur = stack.pop();
      const curParents = allParentsOf(cur);
      if (!curParents || curParents.length === 0) continue;
      for (let p = 0; p < curParents.length; p += 1) {
        const parent = curParents[p];
        if (parent === void 0 || maxBelow.has(parent)) continue;
        maxBelow.set(parent, units);
        stack.push(parent);
      }
    }
  }
  const compare = createComparator(order);
  candidates.sort(compare);
  const results = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const bestBelow = maxBelow.get(candidate.id);
    if (bestBelow !== void 0 && bestBelow > candidate.units) continue;
    const viaRef = new Array(termCount);
    const viaPageLink = hasPageLinks ? new Array(termCount) : null;
    for (let t = 0; t < termCount; t += 1) {
      const viaNonTree = isViaRef(candidate.id, candidate.evidence[t], candidate.marks[t], realParentOf);
      if (!viaNonTree) {
        viaRef[t] = false;
        if (viaPageLink) viaPageLink[t] = false;
      } else if (hasPageLinks && buckets[t].usedLink.get(candidate.id)) {
        viaRef[t] = false;
        viaPageLink[t] = true;
      } else {
        viaRef[t] = true;
        if (viaPageLink) viaPageLink[t] = false;
      }
    }
    results.push({
      ...candidate,
      viaRef,
      ...viaPageLink ? { viaPageLink } : {}
    });
  }
  return returnBuckets ? { results, total: results.length, missing: [], buckets } : { results, total: results.length, missing: [] };
}

// src/suggest.js
var SUGGEST_CHUNK_SIZE = 5e3;
var URL_PATTERN = /(?:https?:\/\/|www\.)\S+/giu;
var BLOCK_REF_PATTERN = /\(\([^()]*\)\)/gu;
var WORD_PATTERN = /\p{L}{3,}/gu;
var SUGGESTIBLE_PATTERN = /^\p{L}{4,}$/u;
function isSuggestibleWord(term) {
  return typeof term === "string" && SUGGESTIBLE_PATTERN.test(term);
}
function maxDistanceFor(length) {
  if (length < 4) return 0;
  return length <= 5 ? 1 : 2;
}
function osaDistance(a, b, max) {
  const n = a.length;
  const m = b.length;
  const over = max + 1;
  if (Math.abs(n - m) > max) return over;
  if (n === 0) return m <= max ? m : over;
  if (m === 0) return n <= max ? n : over;
  let prev2 = new Array(m + 1).fill(over);
  let prev = new Array(m + 1).fill(over);
  for (let j = 0; j <= m && j <= max; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    const cur = new Array(m + 1).fill(over);
    cur[0] = i <= max ? i : over;
    let rowMin = cur[0];
    const lo = Math.max(1, i - max);
    const hi = Math.min(m, i + max);
    for (let j = lo; j <= hi; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      if (value > over) value = over;
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return over;
    prev2 = prev;
    prev = cur;
  }
  return Math.min(prev[m], over);
}
function tokenizeWords(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const cleaned = text.replace(BLOCK_REF_PATTERN, " ").replace(URL_PATTERN, " ");
  const matches = cleaned.match(WORD_PATTERN);
  if (!matches) return [];
  const out = [];
  for (let i = 0; i < matches.length; i += 1) {
    const word = matches[i].toLowerCase();
    if (!STOP_WORDS.has(word)) out.push(word);
  }
  return out;
}
function countWordsInto(counts, texts, from = 0, to = texts.length) {
  const end = Math.min(to, texts.length);
  for (let i = from; i < end; i += 1) {
    const words = tokenizeWords(texts[i]);
    for (let w = 0; w < words.length; w += 1) {
      counts.set(words[w], (counts.get(words[w]) || 0) + 1);
    }
  }
}
async function buildWordCounts(textLists, { yieldTurn, isCancelled = () => false, chunkSize = SUGGEST_CHUNK_SIZE } = {}) {
  const counts = /* @__PURE__ */ new Map();
  for (const texts of textLists) {
    for (let from = 0; from < texts.length; from += chunkSize) {
      if (isCancelled()) return null;
      countWordsInto(counts, texts, from, from + chunkSize);
      if (typeof yieldTurn === "function") await yieldTurn();
    }
  }
  if (isCancelled()) return null;
  return counts;
}
function bestSuggestion(word, counts) {
  if (!isSuggestibleWord(word) || !counts) return null;
  const target = word.toLowerCase();
  const max = maxDistanceFor(target.length);
  let best = null;
  for (const [candidate, count] of counts) {
    if (candidate === target) continue;
    if (Math.abs(candidate.length - target.length) > max) continue;
    const distance = osaDistance(target, candidate, max);
    if (distance > max) continue;
    if (best === null || distance < best.distance || distance === best.distance && count > best.count || distance === best.distance && count === best.count && candidate < best.word) {
      best = { word: candidate, distance, count };
    }
  }
  return best;
}
function bestTitleSuggestion(typed, titles) {
  if (typeof typed !== "string" || !titles) return null;
  const target = typed.toLowerCase();
  const max = maxDistanceFor(target.length);
  let best = null;
  for (const title of titles) {
    if (title === typed) continue;
    const lower = title.toLowerCase();
    if (Math.abs(lower.length - target.length) > max) continue;
    const distance = osaDistance(target, lower, max);
    if (distance > max) continue;
    if (best === null || distance < best.distance || distance === best.distance && title.length < best.title.length || distance === best.distance && title.length === best.title.length && title < best.title) {
      best = { title, distance };
    }
  }
  return best;
}

// src/score.js
var POINTS_DIVISOR2 = 1e5;
function pointsForMark(mark) {
  return unitsForMark(mark) / POINTS_DIVISOR2;
}
function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function formatPoints(points) {
  if (typeof points !== "number" || !Number.isFinite(points) || points <= 0) return "0";
  const rounded = points.toFixed(3);
  if (rounded === "0.000") return "<0.001";
  return rounded.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}
function glyphMetrics(levels) {
  const num = Number(levels);
  const clamped = Number.isFinite(num) ? Math.max(2, Math.min(8, Math.round(num))) : 4;
  const bandPitch = clamped <= 5 ? 4 : clamped <= 7 ? 3 : 2;
  const chipHeight = clamped <= 5 ? 3 : 2;
  const bands = clamped + 1;
  return {
    levels: clamped,
    bands,
    bandPitch,
    chipHeight,
    height: bands * bandPitch
  };
}
function buildScoreModel(item, labels) {
  if (!item || typeof item.points !== "number" || !Number.isFinite(item.points)) {
    return null;
  }
  const termLabels = Array.isArray(labels) ? labels : Array.isArray(item.fullTerms) ? item.fullTerms : Array.isArray(item.terms) ? item.terms : [];
  const marks = Array.isArray(item.marks) ? item.marks : [];
  const hasDrop = Number.isInteger(item.dropIndex) && item.dropIndex >= 0 && item.dropIndex < termLabels.length && marks.length === termLabels.length - 1;
  const terms = [];
  let wholeWords = 0;
  let termCount = 0;
  for (let i = 0; i < termLabels.length; i += 1) {
    const label = String(termLabels[i] ?? "");
    if (hasDrop && i === item.dropIndex) {
      terms.push({
        index: i,
        label,
        mark: null,
        points: 0,
        quality: null,
        via: null
      });
      continue;
    }
    const sub = hasDrop && i > item.dropIndex ? i - 1 : i;
    const rawMark = marks[sub];
    const mark = typeof rawMark === "number" && Number.isFinite(rawMark) ? rawMark : null;
    if (mark === null) {
      terms.push({
        index: i,
        label,
        mark: null,
        points: 0,
        quality: null,
        via: null
      });
      continue;
    }
    const rawQuality = item.qualities?.[sub];
    const quality = typeof rawQuality === "number" && Number.isFinite(rawQuality) ? rawQuality : null;
    const via = item.viaPageLink?.[sub] ? "link" : item.viaRef?.[sub] ? "ref" : null;
    termCount += 1;
    if (quality === 3) wholeWords += 1;
    terms.push({
      index: i,
      label,
      mark,
      points: pointsForMark(mark),
      quality,
      via
    });
  }
  return {
    points: item.points,
    terms,
    ties: {
      wholeWords,
      termCount,
      significance: finiteNumber(item.significance),
      frecency: finiteNumber(item.frecency),
      recency: finiteNumber(item.recency)
    },
    wordForm: Boolean(item.wordForm)
  };
}
function viaPhrase(via) {
  if (via === "ref") return " through a block reference";
  if (via === "link") return " through a page link";
  return "";
}
function levelPhrase(mark, { isPage = false, withIn = false } = {}) {
  if (mark === 0) {
    if (withIn) return isPage ? "in the page title" : "in this block";
    return isPage ? "page title" : "this block";
  }
  if (mark === 1) return "1 level down";
  return `${mark} levels down`;
}
function formatScoreSummary(score, { isPage = false } = {}) {
  if (!score) return "";
  const ptsText = formatPoints(score.points);
  const unit = ptsText === "1" ? "point" : "points";
  const parts = (score.terms || []).map((term) => {
    if (term.mark === null) return `${term.label} not in this result`;
    const where = `${levelPhrase(term.mark, { isPage, withIn: false })}${viaPhrase(term.via)}`;
    return `${term.label} ${formatPoints(term.points)} (${where})`;
  });
  return `${ptsText} ${unit}: ${parts.join(", ")}`;
}
function formatScoreDetail(score, { isPage = false } = {}) {
  if (!score) return { header: "", rows: [], tiesLine: "" };
  const ptsText = formatPoints(score.points);
  const unit = ptsText === "1" ? "point" : "points";
  const header = `${ptsText} ${unit} · 1000 per word, ÷10 for each level down${score.wordForm ? " · found by another word form" : ""}`;
  const rows = (score.terms || []).map((term) => {
    if (term.mark === null) {
      return {
        index: term.index,
        label: term.label,
        pointsText: "—",
        where: "not in this result"
      };
    }
    let where = `${levelPhrase(term.mark, { isPage, withIn: true })}${viaPhrase(term.via)}`;
    if (term.quality === 2) where += " · start of a word";
    else if (term.quality === 1) where += " · inside a word";
    return {
      index: term.index,
      label: term.label,
      pointsText: formatPoints(term.points),
      where
    };
  });
  const ties = score.ties || {};
  const tieParts = [];
  if (ties.termCount > 0) {
    tieParts.push(`${ties.wholeWords} of ${ties.termCount} whole words`);
  }
  if (ties.significance > 0) {
    const rarity = ties.significance.toFixed(1);
    if (Number(rarity) > 0) tieParts.push(`rarity ${rarity}`);
  }
  if (ties.frecency > 0) {
    tieParts.push("opened recently");
  }
  if (ties.recency > 0) {
    const date = new Date(ties.recency).toLocaleDateString(void 0, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
    tieParts.push(`edited ${date}`);
  }
  return {
    header,
    rows,
    tiesLine: tieParts.length > 0 ? `Among equal points: ${tieParts.join(" · ")}` : ""
  };
}

// src/view.js
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function cleanDisplayText(text) {
  return normalizeLine(stripEmphasis(text));
}
function findAllMatchRanges(source, needle) {
  const ranges = [];
  const re = isPatternTerm(needle) ? new RegExp(needle.pattern, "gi") : new RegExp(escapeRegExp(needle), "gi");
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    ranges.push([match.index, match.index + match[0].length]);
    re.lastIndex = match.index + 1;
  }
  return ranges;
}
function highlightSegments(text, terms) {
  const source = String(text ?? "");
  if (!source) return [];
  const needles = [];
  const seen = /* @__PURE__ */ new Set();
  const rawTerms = terms || [];
  for (let i = 0; i < rawTerms.length; i += 1) {
    const raw = rawTerms[i];
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    needles.push({ raw, term: i, isPattern });
  }
  if (needles.length === 0) return [{ text: source, match: false }];
  const ranges = [];
  for (const { raw, term, isPattern } of needles) {
    let termRanges = findAllMatchRanges(source, raw);
    if (termRanges.length === 0 && !isPattern) {
      const cleaned = cleanDisplayText(raw);
      if (cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase()) {
        termRanges = findAllMatchRanges(source, cleaned);
      }
    }
    for (const [start, end] of termRanges) {
      ranges.push([start, end, term]);
    }
  }
  if (ranges.length === 0) return [{ text: source, match: false }];
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1] || a[2] - b[2]);
  const chosen = [];
  let lastEnd = -1;
  for (let i = 0; i < ranges.length; i += 1) {
    const curr = ranges[i];
    if (curr[0] < lastEnd) continue;
    chosen.push(curr);
    lastEnd = curr[1];
  }
  const segments = [];
  let cursor = 0;
  for (const [start, end, term] of chosen) {
    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), match: false });
    }
    segments.push({ text: source.slice(start, end), match: true, term });
    cursor = end;
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }
  return segments;
}
var MAX_PREVIEW_RANGES_PER_TERM = 400;
function findTextMatches(texts, terms, maxPerTerm = MAX_PREVIEW_RANGES_PER_TERM) {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  const rawTerms = terms || [];
  const needles = [];
  const seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < rawTerms.length; i += 1) {
    const raw = rawTerms[i];
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    let fallback = null;
    if (!isPattern) {
      const cleaned = cleanDisplayText(raw);
      fallback = cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase() ? cleaned : null;
    }
    needles.push({ raw, fallback, term: i });
  }
  if (needles.length === 0) return [];
  const counts = /* @__PURE__ */ new Map();
  const out = [];
  for (let nodeIdx = 0; nodeIdx < texts.length; nodeIdx += 1) {
    const source = String(texts[nodeIdx] ?? "");
    if (!source) continue;
    const nodeRanges = [];
    for (let t = 0; t < needles.length; t += 1) {
      const { raw, fallback, term } = needles[t];
      if ((counts.get(term) || 0) >= maxPerTerm) continue;
      let termRanges = findAllMatchRanges(source, raw);
      if (termRanges.length === 0 && fallback) {
        termRanges = findAllMatchRanges(source, fallback);
      }
      for (let r = 0; r < termRanges.length; r += 1) {
        nodeRanges.push([termRanges[r][0], termRanges[r][1], term]);
      }
    }
    if (nodeRanges.length === 0) continue;
    nodeRanges.sort((a, b) => a[0] - b[0] || b[1] - a[1] || a[2] - b[2]);
    let lastEnd = -1;
    for (let r = 0; r < nodeRanges.length; r += 1) {
      const [start, end, term] = nodeRanges[r];
      if (start < lastEnd) continue;
      const used = counts.get(term) || 0;
      if (used >= maxPerTerm) continue;
      counts.set(term, used + 1);
      out.push({ node: nodeIdx, start, end, term });
      lastEnd = end;
    }
  }
  return out;
}
var SNIPPET_SEP = " … ";
var SNAP_LIMIT = 12;
function stripEmphasis(text) {
  return String(text ?? "").replace(/\*\*|__|\^\^|~~/g, "");
}
function normalizeLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}
function findFirstMatch(text, needle) {
  const re = isPatternTerm(needle) ? new RegExp(needle.pattern, "i") : new RegExp(escapeRegExp(needle), "i");
  const match = re.exec(text);
  if (match && match[0].length > 0) {
    return { start: match.index, end: match.index + match[0].length };
  }
  return null;
}
function findFirstMatchRanges(text, terms) {
  const seen = /* @__PURE__ */ new Set();
  const matches = [];
  for (const raw of terms || []) {
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    let found = findFirstMatch(text, raw);
    if (!found && !isPattern) {
      const cleaned = cleanDisplayText(raw);
      if (cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase()) {
        found = findFirstMatch(text, cleaned);
      }
    }
    if (found) matches.push(found);
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  return matches;
}
function snapWindowStart(flat, start, minStart) {
  if (start <= 0) return 0;
  if (flat[start] === " ") {
    return start < minStart ? start + 1 : start;
  }
  if (flat[start - 1] === " ") return start;
  let outS = null;
  let outDist = Infinity;
  const maxOut = Math.min(SNAP_LIMIT, start);
  for (let d = 1; d <= maxOut; d += 1) {
    const cand = start - d;
    if (cand === 0 || flat[cand - 1] === " ") {
      outS = cand;
      outDist = d;
      break;
    }
  }
  let inS = null;
  let inDist = Infinity;
  const maxIn = Math.min(SNAP_LIMIT, Math.max(0, minStart - start - 1));
  for (let d = 1; d <= maxIn; d += 1) {
    const spaceIdx = start + d;
    if (flat[spaceIdx] === " ") {
      inS = spaceIdx + 1;
      inDist = d;
      break;
    }
  }
  if (outS === null && inS === null) return start;
  if (inS === null) return outS;
  if (outS === null) return inS;
  if (outDist < inDist) return outS;
  if (inDist < outDist) return inS;
  return outS === 0 ? outS : inS;
}
function snapWindowEnd(flat, end, maxEnd) {
  if (end >= flat.length) return flat.length;
  if (flat[end - 1] === " ") {
    return end > maxEnd ? end - 1 : end;
  }
  if (flat[end] === " ") return end;
  let outE = null;
  let outDist = Infinity;
  const maxOut = Math.min(SNAP_LIMIT, flat.length - end);
  for (let d = 1; d <= maxOut; d += 1) {
    const cand = end + d;
    if (cand === flat.length || flat[cand] === " ") {
      outE = cand;
      outDist = d;
      break;
    }
  }
  let inE = null;
  let inDist = Infinity;
  const maxIn = Math.min(SNAP_LIMIT, Math.max(0, end - maxEnd - 1));
  for (let d = 1; d <= maxIn; d += 1) {
    const spaceIdx = end - d - 1;
    if (flat[spaceIdx] === " ") {
      inE = spaceIdx;
      inDist = d;
      break;
    }
  }
  if (outE === null && inE === null) return end;
  if (inE === null) return outE;
  if (outE === null) return inE;
  if (outDist < inDist) return outE;
  if (inDist < outDist) return inE;
  return outE === flat.length ? outE : inE;
}
function mergeWindowList(windows) {
  const merged = [{ ...windows[0] }];
  for (let i = 1; i < windows.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = windows[i];
    if (curr.start <= prev.end + SNIPPET_SEP.length) {
      if (curr.start < prev.start) prev.start = curr.start;
      if (curr.end > prev.end) prev.end = curr.end;
      if (curr.minStart < prev.minStart) prev.minStart = curr.minStart;
      if (curr.maxEnd > prev.maxEnd) prev.maxEnd = curr.maxEnd;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}
function buildMergedWindows(flat, matches, pad, snap = true) {
  const raw = matches.map((m) => ({
    start: Math.max(0, m.start - pad),
    end: Math.min(flat.length, m.end + pad),
    minStart: m.start,
    maxEnd: m.end
  }));
  let merged = mergeWindowList(raw);
  if (snap) {
    const snapped = merged.map((w) => ({
      start: snapWindowStart(flat, w.start, w.minStart),
      end: snapWindowEnd(flat, w.end, w.maxEnd),
      minStart: w.minStart,
      maxEnd: w.maxEnd
    }));
    merged = mergeWindowList(snapped);
  } else {
    if (merged[0].start === 1) merged[0].start = 0;
    const last = merged[merged.length - 1];
    if (last.end === flat.length - 1) last.end = flat.length;
  }
  return merged;
}
function clipToWordBoundary(text, maxChars) {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text.trimEnd();
  const raw = text.slice(0, maxChars);
  if (text[maxChars] === " " || raw[raw.length - 1] === " ") {
    return raw.trimEnd();
  }
  const searchStart = Math.max(0, maxChars - SNAP_LIMIT);
  const spaceIdx = raw.lastIndexOf(" ");
  if (spaceIdx > 0 && spaceIdx >= searchStart) {
    return raw.slice(0, spaceIdx).trimEnd();
  }
  return raw.trimEnd();
}
function renderMergedWindows(flat, windows) {
  const parts = windows.map((w, i) => {
    let s = w.start;
    let e = w.end;
    if (i > 0 || s > 0) {
      while (s < w.minStart && flat[s] === " ") s += 1;
    }
    if (i < windows.length - 1 || e < flat.length) {
      while (e > w.maxEnd && flat[e - 1] === " ") e -= 1;
    }
    return flat.slice(s, e);
  });
  const prefix = windows[0].start > 0 ? "…" : "";
  const suffix = windows[windows.length - 1].end < flat.length ? "…" : "";
  return `${prefix}${parts.join(SNIPPET_SEP)}${suffix}`;
}
function snippetWindow(text, terms, maxLen = 280) {
  const flat = cleanDisplayText(text);
  if (maxLen <= 0) return "";
  if (flat.length <= maxLen) return flat;
  if (maxLen === 1) return "…";
  const matches = findFirstMatchRanges(flat, terms);
  if (matches.length === 0) {
    return `${clipToWordBoundary(flat, maxLen - 1)}…`;
  }
  const unsnappedZero = buildMergedWindows(flat, matches, 0, false);
  const unsnappedZeroRendered = renderMergedWindows(flat, unsnappedZero);
  if (unsnappedZeroRendered.length > maxLen) {
    let out = unsnappedZero[0].start > 0 ? "…" : "";
    for (let i = 0; i < unsnappedZero.length; i += 1) {
      const w = unsnappedZero[i];
      const sep = i === 0 ? "" : SNIPPET_SEP;
      const part = flat.slice(w.start, w.end);
      const needsTrail = i < unsnappedZero.length - 1 || w.end < flat.length;
      const reserve = needsTrail ? 1 : 0;
      if (out.length + sep.length + part.length + reserve <= maxLen) {
        out += sep + part;
      } else {
        const remaining = maxLen - out.length - sep.length - 1;
        if (remaining > 0) {
          const clipped = clipToWordBoundary(part, remaining);
          if (clipped.length > 0) {
            out += sep + clipped;
          }
        }
        if (!out.endsWith("…") && out.length < maxLen) out += "…";
        return out.slice(0, maxLen);
      }
    }
    if (unsnappedZero[unsnappedZero.length - 1].end < flat.length && out.length < maxLen) {
      out += "…";
    }
    return out;
  }
  const snappedZero = buildMergedWindows(flat, matches, 0, true);
  const snappedZeroRendered = renderMergedWindows(flat, snappedZero);
  const useSnap = snappedZeroRendered.length <= maxLen;
  let lo = 0;
  let hi = maxLen;
  let best = useSnap ? snappedZeroRendered : unsnappedZeroRendered;
  while (lo <= hi) {
    const mid = lo + hi >> 1;
    const candidate = renderMergedWindows(flat, buildMergedWindows(flat, matches, mid, useSnap));
    if (candidate.length <= maxLen) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}
function buildPath(id, parentOf, nodeById) {
  const chain = [];
  const seen = /* @__PURE__ */ new Set([id]);
  let current = parentOf(id);
  while (current !== void 0 && !seen.has(current)) {
    seen.add(current);
    const node = nodeById.get(current);
    if (node && node.uid) {
      chain.push({ uid: node.uid, text: node.text });
    }
    current = parentOf(current);
  }
  chain.reverse();
  return chain;
}
function clipSegment(text, maxChars) {
  const flat = normalizeLine(text);
  if (flat.length <= maxChars) return flat;
  if (maxChars <= 1) return "…";
  return `${flat.slice(0, maxChars - 1).trimEnd()}…`;
}
function truncatePath(path, maxChars = 76) {
  if (!path || path.length === 0) return "";
  const sep = " › ";
  const rawParts = path.map((item) => normalizeLine(stripEmphasis(typeof item === "string" ? item : item?.text)));
  if (rawParts.length === 1) {
    return clipSegment(rawParts[0], maxChars);
  }
  const full = rawParts.join(sep);
  if (full.length <= maxChars && rawParts.length <= 4) {
    return full;
  }
  const first = rawParts[0];
  const last = rawParts[rawParts.length - 1];
  if (rawParts.length > 2) {
    const middleTemplate = `${first}${sep}…${sep}${last}`;
    if (middleTemplate.length <= maxChars) return middleTemplate;
    const overhead = sep.length * 2 + 1;
    const available2 = Math.max(4, maxChars - overhead);
    const firstCap2 = Math.max(2, Math.floor(available2 * 0.45));
    const lastCap2 = Math.max(2, available2 - firstCap2);
    return `${clipSegment(first, firstCap2)}${sep}…${sep}${clipSegment(last, lastCap2)}`;
  }
  const available = Math.max(4, maxChars - sep.length);
  const firstCap = Math.max(2, Math.floor(available * 0.45));
  const lastCap = Math.max(2, available - firstCap);
  return `${clipSegment(first, firstCap)}${sep}${clipSegment(last, lastCap)}`;
}
function mergeEvidence(rankedResult, terms, nodeById) {
  const byHitId = /* @__PURE__ */ new Map();
  const { marks, evidence, viaRef, viaPageLink, qualities } = rankedResult;
  const hasPageLinkField = Array.isArray(viaPageLink);
  for (let i = 0; i < terms.length; i += 1) {
    const mark = marks[i];
    if (mark === 0) continue;
    const hitId = evidence[i];
    const isRef = Boolean(viaRef?.[i]);
    const isPageLink = Boolean(viaPageLink?.[i]);
    const existing = byHitId.get(hitId);
    const quality = qualities ? qualities[i] : void 0;
    if (existing) {
      existing.terms.push(terms[i]);
      if (mark < existing.mark) existing.mark = mark;
      if (isRef) existing.viaRef = true;
      if (isPageLink) existing.viaPageLink = true;
      if (quality !== void 0 && !(existing.quality >= quality)) existing.quality = quality;
    } else {
      const node = nodeById.get(hitId);
      if (!node || !node.uid) continue;
      byHitId.set(hitId, {
        uid: node.uid,
        text: node.text,
        mark,
        terms: [terms[i]],
        viaRef: isRef,
        viaPageLink: isPageLink,
        quality,
        firstIndex: i
      });
    }
  }
  const merged = [...byHitId.values()];
  merged.sort((a, b) => a.mark - b.mark || a.firstIndex - b.firstIndex);
  return merged.map(({ uid, text, mark, terms: matchedTerms, viaRef: isRef, viaPageLink: isPageLink, quality }) => ({
    uid,
    text,
    mark,
    terms: matchedTerms,
    viaRef: isRef,
    ...hasPageLinkField ? { viaPageLink: isPageLink } : {},
    ...quality === void 0 ? {} : { quality }
  }));
}

// src/search.js
var DEFAULT_INDEX_TTL_MS = 6e4;
var DEFAULT_TERM_TTL_MS = 3e4;
var DEFAULT_WORD_COUNTS_TTL_MS = 6e4;
var DEFAULT_PAGE_SIZE = 50;
var DEFAULT_ROW_BUDGET = 15e4;
var WEAK_POINTS = 50;
var LEAD_LIMIT = 3;
var GROUP_LIMIT = 5;
var SINGLE_MISSING_GROUP_LIMIT = 25;
var MEANING_K = 25;
var MEANING_TOP_STRATA = 10;
var MEANING_WEAK_TOP_NEAR = 5;
function isWeakForMeaning(response) {
  if (!response || response.closest) return true;
  if (!Array.isArray(response.results) || response.results.length === 0) return true;
  if (typeof response.bestPoints === "number") return response.bestPoints < WEAK_POINTS;
  if (response.weak) return true;
  let best = 0;
  for (let i = 0; i < response.results.length; i += 1) {
    const pts = response.results[i]?.points;
    if (typeof pts === "number" && pts > best) best = pts;
  }
  return best < WEAK_POINTS;
}
var WORD_START = /^[\p{L}\p{N}]/u;
var WORD_END = /[\p{L}\p{N}]$/u;
function escapeRegExp2(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function matchQuality(text, term) {
  const source = String(text ?? "");
  const isPattern = isPatternTerm(term);
  const needle = isPattern ? term.pattern : String(term ?? "");
  if (needle.length === 0 || source.length === 0) return 1;
  const startsWithWord = isPattern ? true : WORD_START.test(needle);
  const endsWithWord = isPattern ? true : WORD_END.test(needle);
  const re = new RegExp(isPattern ? needle : escapeRegExp2(needle), "giu");
  let best = 1;
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const end = match.index + match[0].length;
    const insideBefore = startsWithWord && WORD_END.test(source.slice(Math.max(0, match.index - 2), match.index));
    const insideAfter = endsWithWord && WORD_START.test(source.slice(end, end + 2));
    const quality = insideBefore ? 1 : insideAfter ? 2 : 3;
    if (quality > best) best = quality;
    if (best === 3) break;
    re.lastIndex = match.index + 1;
  }
  return best;
}
function defaultYield() {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}
function collectIdsForSlice(slice, parents) {
  const ids = /* @__PURE__ */ new Set();
  for (const item of slice) {
    ids.add(item.id);
    for (let i = 0; i < item.evidence.length; i += 1) {
      if (item.marks[i] > 0) ids.add(item.evidence[i]);
    }
    const seen = /* @__PURE__ */ new Set([item.id]);
    let parent = parents.get(item.id);
    while (parent !== void 0 && !seen.has(parent)) {
      seen.add(parent);
      ids.add(parent);
      parent = parents.get(parent);
    }
  }
  return [...ids];
}
function mergeNearMissRuns(runs, order = DEFAULT_ORDER) {
  const compare = createComparator(order);
  const mergedById = /* @__PURE__ */ new Map();
  for (const { dropIndex, without, terms, results } of runs) {
    for (const item of results) {
      const prev = mergedById.get(item.id);
      if (!prev) {
        mergedById.set(item.id, { ...item, without, dropIndex, terms });
        continue;
      }
      const diff = compare(item, prev);
      if (diff < 0 || diff === 0 && dropIndex < prev.dropIndex) {
        mergedById.set(item.id, { ...item, without, dropIndex, terms });
      }
    }
  }
  return [...mergedById.values()].sort(compare);
}
function buildViewModels(slice, terms, parents, nodeById, labels = terms) {
  const parentOf = (id) => parents.get(id);
  const models = [];
  for (const item of slice) {
    const node = nodeById.get(item.id);
    if (!node || !node.uid) continue;
    const path = buildPath(item.id, parentOf, nodeById);
    const evTerms = item.subTerms || item.terms || terms;
    const evidence = mergeEvidence(item, evTerms, nodeById);
    const model = {
      uid: node.uid,
      isPage: Boolean(node.isPage),
      pageTitle: node.pageTitle || (path[0]?.text ?? ""),
      pageUid: node.pageUid || (path[0]?.uid ?? ""),
      text: node.text,
      path,
      points: item.points,
      marks: item.marks,
      evidence,
      without: item.without ?? null,
      score: buildScoreModel(item, labels)
    };
    if (item.likely) model.likely = true;
    if (item.wordForm) model.wordForm = true;
    if (item.linkOnly) model.viaPageLink = true;
    if (item.fullTerms) model.terms = item.fullTerms;
    else if (item.wordForm) model.terms = item.terms;
    models.push(model);
  }
  return models;
}
function emptyEntry() {
  return {
    blocks: [],
    blockTexts: [],
    blockTimes: [],
    pages: [],
    pageTexts: [],
    pageTimes: [],
    hasTexts: true
  };
}
function entryRows(entry) {
  return entry.blocks.length + entry.pages.length;
}
function matcherFor(term) {
  if (isPatternTerm(term)) {
    const re = new RegExp(term.pattern, "i");
    return (text) => re.test(String(text ?? ""));
  }
  const lower = String(term).toLowerCase();
  return (text) => String(text ?? "").toLowerCase().includes(lower);
}
function filterEntry(source, term) {
  const test = matcherFor(term);
  const out = emptyEntry();
  for (let i = 0; i < source.blocks.length; i += 1) {
    if (!test(source.blockTexts[i])) continue;
    out.blocks.push(source.blocks[i]);
    out.blockTexts.push(source.blockTexts[i]);
    out.blockTimes.push(source.blockTimes[i]);
  }
  for (let i = 0; i < source.pages.length; i += 1) {
    if (!test(source.pageTexts[i])) continue;
    out.pages.push(source.pages[i]);
    out.pageTexts.push(source.pageTexts[i]);
    out.pageTimes.push(source.pageTimes[i]);
  }
  return out;
}
function normalizeScan(scanned) {
  const blocks = scanned.blocks || [];
  const pages = scanned.pages || [];
  const hasTexts = Array.isArray(scanned.blockTexts) && Array.isArray(scanned.pageTexts) && scanned.blockTexts.length === blocks.length && scanned.pageTexts.length === pages.length;
  const hasTimes = Array.isArray(scanned.blockTimes) && Array.isArray(scanned.pageTimes) && scanned.blockTimes.length === blocks.length && scanned.pageTimes.length === pages.length;
  return {
    blocks,
    blockTexts: hasTexts ? scanned.blockTexts : [],
    blockTimes: hasTimes ? scanned.blockTimes : new Array(blocks.length).fill(0),
    pages,
    pageTexts: hasTexts ? scanned.pageTexts : [],
    pageTimes: hasTimes ? scanned.pageTimes : new Array(pages.length).fill(0),
    hasTexts
  };
}
function qualityMapFor(entry, term) {
  if (!entry.hasTexts) return null;
  const key = termKey(term);
  if (entry.quality && entry.qualityKey === key) return entry.quality;
  const map = /* @__PURE__ */ new Map();
  for (let i = 0; i < entry.blocks.length; i += 1) {
    map.set(entry.blocks[i], matchQuality(entry.blockTexts[i], term));
  }
  for (let i = 0; i < entry.pages.length; i += 1) {
    map.set(entry.pages[i], matchQuality(entry.pageTexts[i], term));
  }
  entry.quality = map;
  entry.qualityKey = key;
  return map;
}
function timeMapFor(entry) {
  if (entry.timeMap) return entry.timeMap;
  const map = /* @__PURE__ */ new Map();
  for (let i = 0; i < entry.blocks.length; i += 1) map.set(entry.blocks[i], entry.blockTimes[i]);
  for (let i = 0; i < entry.pages.length; i += 1) map.set(entry.pages[i], entry.pageTimes[i]);
  entry.timeMap = map;
  return map;
}
function resolveTitle(titles, title) {
  if (!titles) return null;
  const exact = titles.exact.get(title);
  if (exact !== void 0) return exact;
  const lower = titles.lower.get(String(title).toLowerCase());
  return lower === void 0 ? null : lower;
}
function canonicalTitle(titles, id) {
  if (!titles) return null;
  if (!titles.byId) {
    const byId = /* @__PURE__ */ new Map();
    for (const [title, titleId] of titles.exact) byId.set(titleId, title);
    titles.byId = byId;
  }
  return titles.byId.get(id) ?? null;
}
function getChildren(index) {
  if (!index.children) {
    const children = /* @__PURE__ */ new Map();
    for (const [child, parent] of index.parents) {
      let list = children.get(parent);
      if (!list) {
        list = [];
        children.set(parent, list);
      }
      list.push(child);
    }
    index.children = children;
  }
  return index.children;
}
function branchSetFor(pageId, refEntry, index) {
  if (refEntry.branch && refEntry.branchIndex === index) return refEntry.branch;
  const children = getChildren(index);
  const set = /* @__PURE__ */ new Set();
  const stack = [pageId, ...refEntry.blocks];
  while (stack.length > 0) {
    const id = stack.pop();
    if (set.has(id)) continue;
    set.add(id);
    const kids = children.get(id);
    if (kids) {
      for (let i = 0; i < kids.length; i += 1) stack.push(kids[i]);
    }
  }
  refEntry.branch = set;
  refEntry.branchIndex = index;
  return set;
}
function anyInSet(hitLists, set, scopeNodes, skip) {
  for (const hits of hitLists) {
    for (let i = 0; i < hits.length; i += 1) {
      if (skip && skip.has(hits[i])) continue;
      if (set.has(hits[i]) && (!scopeNodes || scopeNodes.has(hits[i]))) return true;
    }
  }
  return false;
}
function getDailyPageDates(index, titles) {
  if (index.dailyPageDates && index.dailyPageTitles === titles) return index.dailyPageDates;
  const map = /* @__PURE__ */ new Map();
  if (titles?.exact) {
    for (const [title, id] of titles.exact) {
      const date = parseDailyPageTitle(title);
      if (date) map.set(id, date);
    }
  }
  index.dailyPageDates = map;
  index.dailyPageTitles = titles;
  return map;
}
function getLinkablePageReferrers(index, titles) {
  if (index.linkablePageReferrers && index.linkablePageTitles === titles) {
    return index.linkablePageReferrers;
  }
  const children = getChildren(index);
  const dailyDates = getDailyPageDates(index, titles);
  const out = /* @__PURE__ */ new Map();
  for (const [pageId, refs] of index.pageReferrers) {
    if (dailyDates.has(pageId)) continue;
    const kids = children.get(pageId);
    if (!kids || kids.length === 0) continue;
    const unique = [];
    const seen = /* @__PURE__ */ new Set();
    for (let i = 0; i < refs.length; i += 1) {
      const r = refs[i];
      if (r === pageId || seen.has(r)) continue;
      seen.add(r);
      unique.push(r);
      if (unique.length > LINK_FAN_IN) break;
    }
    if (unique.length > 0 && unique.length <= LINK_FAN_IN) {
      out.set(pageId, unique);
    }
  }
  index.linkablePageReferrers = out;
  index.linkablePageTitles = titles;
  return out;
}
function rootPageOf(id, parents) {
  let cur = id;
  const seen = /* @__PURE__ */ new Set([cur]);
  while (parents.has(cur)) {
    const p = parents.get(cur);
    if (p === void 0 || seen.has(p)) break;
    seen.add(p);
    cur = p;
  }
  return cur;
}
function extractSemanticHitUids(hits) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  if (!Array.isArray(hits)) return out;
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    if (!hit || typeof hit !== "object") continue;
    let uid = null;
    if (Array.isArray(hit.topUids) && hit.topUids.length > 0) {
      if (typeof hit.topUids[0] === "string" && hit.topUids[0].length > 0) {
        uid = hit.topUids[0];
      }
    }
    if (!uid && typeof hit.uid === "string" && hit.uid.length > 0) {
      uid = hit.uid;
    }
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
  }
  return out;
}
function buildWordExcludedNodes(excludeHits, parentsOf, pageLinkParentsOf, maxLevels, { skip, excludedNodes, scopeNodes }) {
  const out = /* @__PURE__ */ new Set();
  if (!Array.isArray(excludeHits) || excludeHits.length === 0) return out;
  const hasSkip = skip && skip.size > 0;
  const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
  const hasScope = Boolean(scopeNodes);
  const dropHit = (id) => hasSkip && skip.has(id) || hasExcludedNodes && excludedNodes.has(id) || hasScope && !scopeNodes.has(id);
  const hasPageLinks = typeof pageLinkParentsOf === "function";
  for (let i = 0; i < excludeHits.length; i += 1) {
    const raw = excludeHits[i];
    if (!raw || raw.length === 0) continue;
    const best = /* @__PURE__ */ new Map();
    const queue = [];
    for (let h = 0; h < raw.length; h += 1) {
      const hit = raw[h];
      if (dropHit(hit) || best.has(hit)) continue;
      best.set(hit, 0);
      out.add(hit);
      if (maxLevels > 0) queue.push(hit, 0);
    }
    let head = 0;
    while (head < queue.length) {
      const node = queue[head++];
      const nextMark = queue[head++] + 1;
      const parents = parentsOf(node);
      if (parents && parents.length > 0) {
        for (let p = 0; p < parents.length; p += 1) {
          const parent = parents[p];
          if (parent === void 0) continue;
          const prev = best.get(parent);
          if (prev !== void 0 && prev <= nextMark) continue;
          best.set(parent, nextMark);
          out.add(parent);
          if (nextMark < maxLevels) queue.push(parent, nextMark);
        }
      }
      if (hasPageLinks) {
        const linkParents = pageLinkParentsOf(node);
        if (linkParents && linkParents.length > 0) {
          for (let p = 0; p < linkParents.length; p += 1) {
            const parent = linkParents[p];
            if (parent === void 0) continue;
            const prev = best.get(parent);
            if (prev !== void 0 && prev <= nextMark) continue;
            best.set(parent, nextMark);
            out.add(parent);
            if (nextMark < maxLevels) queue.push(parent, nextMark);
          }
        }
      }
    }
  }
  return out;
}
function createSearchSession({
  adapter,
  now = () => Date.now(),
  tzOffsetMinutes = void 0,
  yieldTurn = defaultYield,
  indexTtlMs = DEFAULT_INDEX_TTL_MS,
  termTtlMs = DEFAULT_TERM_TTL_MS,
  wordCountsTtlMs = DEFAULT_WORD_COUNTS_TTL_MS,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  pageSize = DEFAULT_PAGE_SIZE,
  rowBudget = DEFAULT_ROW_BUDGET,
  isWindowOpen = () => false,
  getFrecency = () => null
}) {
  if (!adapter) throw new TypeError("A search data adapter is required");
  let indexCache = null;
  const termCache = /* @__PURE__ */ new Map();
  const refCache = /* @__PURE__ */ new Map();
  let titlesCache = null;
  let wordCounts = null;
  let wordBuild = null;
  let wordCountsTimer = null;
  let wordCountsExpiresAt = null;
  let suggestTargets = /* @__PURE__ */ new WeakMap();
  let activeRunId = 0;
  let cacheEpoch = 0;
  let activeStandalone = 0;
  let standaloneUsedWordCounts = false;
  let useTick = 0;
  function touch(entry) {
    useTick += 1;
    entry.lastUsed = useTick;
  }
  function enforceBudget(keep) {
    let total = 0;
    for (const entry of termCache.values()) total += entryRows(entry);
    for (const entry of refCache.values()) total += entryRows(entry);
    while (total > rowBudget) {
      let oldest = null;
      let oldestMap = null;
      let oldestKey = null;
      for (const [key, entry] of termCache) {
        if (entry === keep) continue;
        if (!oldest || entry.lastUsed < oldest.lastUsed) {
          oldest = entry;
          oldestMap = termCache;
          oldestKey = key;
        }
      }
      for (const [key, entry] of refCache) {
        if (entry === keep) continue;
        if (!oldest || entry.lastUsed < oldest.lastUsed) {
          oldest = entry;
          oldestMap = refCache;
          oldestKey = key;
        }
      }
      if (!oldest) break;
      total -= entryRows(oldest);
      oldestMap.delete(oldestKey);
    }
  }
  function resetSearchCaches() {
    cacheEpoch += 1;
    termCache.clear();
    refCache.clear();
    indexCache = null;
  }
  function clearWordCountsTimer() {
    if (wordCountsTimer !== null) {
      clearTimer(wordCountsTimer);
      wordCountsTimer = null;
    }
  }
  function dropWordCounts() {
    clearWordCountsTimer();
    wordBuild = null;
    wordCounts = null;
    wordCountsExpiresAt = null;
  }
  function scheduleWordCountsEviction(delay = wordCountsTtlMs) {
    clearWordCountsTimer();
    if (!wordCounts || isWindowOpen() || activeStandalone > 0) return;
    const ms = Math.max(0, delay);
    wordCountsExpiresAt = now() + ms;
    const id = setTimer(() => {
      if (wordCountsTimer !== id) return;
      wordCountsTimer = null;
      if (!isWindowOpen() && activeStandalone === 0) {
        wordBuild = null;
        wordCounts = null;
        wordCountsExpiresAt = null;
      }
    }, ms);
    if (id && typeof id.unref === "function") id.unref();
    wordCountsTimer = id;
  }
  function finishStandaloneWordCounts() {
    const used = standaloneUsedWordCounts;
    standaloneUsedWordCounts = false;
    if (used) {
      scheduleWordCountsEviction();
    } else if (wordCounts && wordCountsTimer === null) {
      if (wordCountsExpiresAt !== null && now() >= wordCountsExpiresAt) {
        dropWordCounts();
      } else {
        scheduleWordCountsEviction(
          wordCountsExpiresAt === null ? wordCountsTtlMs : wordCountsExpiresAt - now()
        );
      }
    }
  }
  function resetSuggestCaches() {
    dropWordCounts();
    standaloneUsedWordCounts = false;
    titlesCache = null;
  }
  async function loadIndex(forceRebuild) {
    if (!forceRebuild && indexCache && now() - indexCache.builtAt < indexTtlMs) {
      return { index: indexCache, rebuilt: false };
    }
    const buildEpoch = cacheEpoch;
    const built = await adapter.buildIndex();
    const builtIndex = {
      parents: built.parents,
      referrers: built.referrers || /* @__PURE__ */ new Map(),
      pageReferrers: built.pageReferrers || /* @__PURE__ */ new Map(),
      codeBlocks: built.codeBlocks,
      knownRoots: /* @__PURE__ */ new Set(),
      children: null,
      dailyPageDates: null,
      dailyPageTitles: null,
      linkablePageReferrers: null,
      linkablePageTitles: null,
      countMemo: [],
      uidIds: /* @__PURE__ */ new Map(),
      pageCount: null,
      builtAt: now()
    };
    if (buildEpoch === cacheEpoch) {
      indexCache = builtIndex;
    }
    return { index: builtIndex, rebuilt: true };
  }
  async function loadTitles(index) {
    if (titlesCache && (index === null || titlesCache.index === index)) {
      return titlesCache.value;
    }
    if (typeof adapter.pageTitles !== "function") return null;
    const epoch = cacheEpoch;
    const value = await adapter.pageTitles();
    if (epoch === cacheEpoch) titlesCache = { index, value };
    return value;
  }
  async function loadPageCount(index) {
    if (index.pageCount !== null) return index.pageCount;
    let count = 0;
    if (typeof adapter.pageCount === "function") {
      count = Number(await adapter.pageCount()) || 0;
    } else if (titlesCache?.value) {
      count = titlesCache.value.exact.size;
    }
    index.pageCount = count;
    return count;
  }
  function canDeriveFrom(cachedTerm, targetTerm) {
    const cachedIsPat = isPatternTerm(cachedTerm);
    const targetIsPat = isPatternTerm(targetTerm);
    if (!cachedIsPat && !targetIsPat) {
      return String(targetTerm).includes(String(cachedTerm));
    }
    if (!cachedIsPat && targetIsPat) {
      return targetTerm.base.includes(String(cachedTerm));
    }
    if (cachedIsPat && !targetIsPat) {
      return new RegExp(cachedTerm.pattern, "i").test(String(targetTerm));
    }
    return targetTerm.base.endsWith(cachedTerm.base);
  }
  function deriveEntry(term) {
    const key = termKey(term);
    let source = null;
    for (const [cachedKey, entry] of termCache) {
      if (cachedKey === key || !canDeriveFrom(entry.term, term)) continue;
      if (!entry.hasTexts || now() - entry.fetchedAt >= termTtlMs) continue;
      if (!source || entryRows(entry) < entryRows(source)) source = entry;
    }
    if (!source) return null;
    const derived = { ...filterEntry(source, term), term, fetchedAt: source.fetchedAt, hasTexts: true };
    return derived;
  }
  async function scanWithCache(term, isCancelled) {
    const key = termKey(term);
    const cached = termCache.get(key);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return cached;
    }
    const derived = deriveEntry(term);
    if (derived) {
      touch(derived);
      termCache.set(key, derived);
      enforceBudget(derived);
      return derived;
    }
    const scanEpoch = cacheEpoch;
    const scanned = await adapter.scanTerm(term);
    if (isCancelled()) return null;
    const entry = { ...normalizeScan(scanned), term, fetchedAt: now() };
    touch(entry);
    if (scanEpoch === cacheEpoch) {
      termCache.set(key, entry);
      enforceBudget(entry);
    }
    await yieldTurn();
    return entry;
  }
  async function scanWithStem(word, stem, isCancelled) {
    const epoch = cacheEpoch;
    const stemScan = await scanWithCache(stem, isCancelled);
    if (!stemScan || isCancelled()) return null;
    const wordKey = termKey(word);
    const cached = termCache.get(wordKey);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return { exact: cached, stem: stemScan };
    }
    if (!stemScan.hasTexts) {
      const exact2 = await scanWithCache(word, isCancelled);
      return exact2 ? { exact: exact2, stem: stemScan } : null;
    }
    const exact = { ...filterEntry(stemScan, word), term: word, fetchedAt: stemScan.fetchedAt, hasTexts: true };
    touch(exact);
    if (epoch === cacheEpoch) {
      termCache.set(wordKey, exact);
      enforceBudget(exact);
    }
    return { exact, stem: stemScan };
  }
  async function scanRefsWithCache(pageId, isCancelled) {
    const cached = refCache.get(pageId);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return cached;
    }
    if (typeof adapter.scanRefs !== "function") {
      return { ...emptyEntry(), fetchedAt: now(), hasTexts: false };
    }
    const scanEpoch = cacheEpoch;
    const scanned = await adapter.scanRefs(pageId);
    if (isCancelled()) return null;
    const blocks = scanned.blocks || [];
    const pages = scanned.pages || [];
    const entry = {
      blocks,
      blockTexts: [],
      blockTimes: scanned.blockTimes || new Array(blocks.length).fill(0),
      pages,
      pageTexts: [],
      pageTimes: scanned.pageTimes || new Array(pages.length).fill(0),
      hasTexts: false,
      fetchedAt: now()
    };
    touch(entry);
    if (scanEpoch === cacheEpoch) {
      refCache.set(pageId, entry);
      enforceBudget(entry);
    }
    await yieldTurn();
    return entry;
  }
  function findUnknownMissingParents(scans, index) {
    const missing = [];
    for (const scan of scans) {
      for (let i = 0; i < scan.blocks.length; i += 1) {
        const id = scan.blocks[i];
        if (!index.parents.has(id) && !index.knownRoots.has(id)) {
          missing.push(id);
        }
      }
    }
    return missing;
  }
  async function frecencyMapFor(index, isCancelled) {
    let scores = null;
    try {
      scores = getFrecency();
    } catch {
      scores = null;
    }
    if (!scores) return null;
    const uids = Object.keys(scores);
    if (uids.length === 0) return null;
    const unresolved = uids.filter((uid) => !index.uidIds.has(uid));
    if (unresolved.length > 0) {
      let found = /* @__PURE__ */ new Map();
      if (typeof adapter.uidsToIds === "function") {
        found = await adapter.uidsToIds(unresolved);
      }
      if (isCancelled()) return null;
      for (const uid of unresolved) index.uidIds.set(uid, found.get(uid) ?? null);
    }
    const out = /* @__PURE__ */ new Map();
    for (const uid of uids) {
      const id = index.uidIds.get(uid);
      if (id !== null && id !== void 0) out.set(id, scores[uid]);
    }
    return out;
  }
  function emptyResponse(parsed, maxLevels, extra = {}) {
    return {
      cancelled: false,
      query: parsed,
      levels: maxLevels,
      total: 0,
      exactTotal: 0,
      formTotal: 0,
      linkTotal: 0,
      window: null,
      bestPoints: 0,
      closest: false,
      weak: false,
      oddWord: null,
      likely: [],
      searchSurprise: 0,
      nearFirst: false,
      groups: [],
      corrected: {},
      missing: [],
      missingTerms: [],
      missingScopes: [],
      missingFiltered: [],
      unresolvedRefs: [],
      scopes: [],
      hidden: [],
      terms: [],
      results: [],
      hasMore: false,
      loadMore: async () => ({
        cancelled: false,
        results: [],
        hasMore: false,
        total: 0,
        exactTotal: 0,
        formTotal: 0,
        linkTotal: 0
      }),
      searchMeaning: async () => ({
        cancelled: false,
        available: true,
        results: [],
        total: 0
      }),
      ...extra
    };
  }
  async function ensureWordCounts(isCancelled) {
    if (isWindowOpen()) {
      clearWordCountsTimer();
      wordCountsExpiresAt = null;
    } else if (wordCounts && wordCountsExpiresAt !== null && now() >= wordCountsExpiresAt) {
      dropWordCounts();
    }
    const epoch = cacheEpoch;
    for (; ; ) {
      if (epoch !== cacheEpoch) return null;
      if (wordCounts) return wordCounts;
      if (!wordBuild) {
        const build = (async () => {
          const buildEpoch = cacheEpoch;
          const stale = () => isCancelled() || buildEpoch !== cacheEpoch;
          const blockTexts = typeof adapter.allBlockStrings === "function" ? await adapter.allBlockStrings() : [];
          if (stale()) return null;
          const titles = await loadTitles(null);
          if (stale()) return null;
          const pageTexts = titles ? [...titles.exact.keys()] : [];
          const counts = await buildWordCounts([blockTexts, pageTexts], { yieldTurn, isCancelled: stale });
          if (!counts || buildEpoch !== cacheEpoch) return null;
          return counts;
        })();
        wordBuild = build;
        build.then((counts) => {
          if (wordBuild === build) {
            wordBuild = null;
            if (counts) wordCounts = counts;
          }
        }, () => {
          if (wordBuild === build) wordBuild = null;
        });
      }
      const result = await wordBuild;
      if (result) return result;
      if (isCancelled() || epoch !== cacheEpoch) return null;
    }
  }
  return {
    cancel() {
      activeRunId += 1;
    },
    clearAllCaches() {
      activeRunId += 1;
      resetSearchCaches();
      resetSuggestCaches();
      suggestTargets = /* @__PURE__ */ new WeakMap();
    },
    uidsToIds(uids) {
      if (typeof adapter.uidsToIds !== "function") return Promise.resolve(/* @__PURE__ */ new Map());
      return adapter.uidsToIds(uids);
    },
    // Collapsed ancestors that hide the findings of a result: real parents from each
    // non-reference evidence block up to, and not including, the result. Needs the index of the last search.
    async revealPlan(resultUid, evidence = [], { isCancelled = () => false } = {}) {
      const plan = { ancestors: [], toExpand: [] };
      const index = indexCache;
      if (!index || typeof adapter.uidsToIds !== "function" || typeof adapter.pullOpenState !== "function") {
        return plan;
      }
      const real = (evidence || []).filter((item) => item && item.uid && !item.viaRef && !item.viaPageLink);
      if (!resultUid || real.length === 0) return plan;
      const found = await adapter.uidsToIds([resultUid, ...real.map((item) => item.uid)]);
      if (isCancelled()) return plan;
      const resultId = found.get(resultUid);
      if (resultId === void 0) return plan;
      const ancestorIds = /* @__PURE__ */ new Set();
      for (const item of real) {
        const start = found.get(item.uid);
        if (start === void 0 || start === resultId) continue;
        const chain = [];
        const seen = /* @__PURE__ */ new Set([start]);
        let current = index.parents.get(start);
        let reached = false;
        while (current !== void 0 && !seen.has(current)) {
          if (current === resultId) {
            reached = true;
            break;
          }
          chain.push(current);
          seen.add(current);
          current = index.parents.get(current);
        }
        if (reached) for (const id of chain) ancestorIds.add(id);
      }
      if (ancestorIds.size === 0) return plan;
      const states = await adapter.pullOpenState([...ancestorIds]);
      if (isCancelled()) return plan;
      for (const id of ancestorIds) {
        const state = states.get(id);
        if (!state || !state.uid || state.isPage) continue;
        plan.ancestors.push(state.uid);
        if (state.open === false) plan.toExpand.push(state.uid);
      }
      return plan;
    },
    async expandBlocks(uids) {
      if (typeof adapter.expandBlock !== "function") return 0;
      let expanded = 0;
      for (const uid of uids || []) {
        if (await adapter.expandBlock(uid)) expanded += 1;
      }
      return expanded;
    },
    async search(queryText, options = {}) {
      const {
        maxLevels = 4,
        searchCode = false,
        followRefs = true,
        followPageLinks = true,
        limit = pageSize,
        standalone = false,
        hiddenBranches = [],
        wordForms = true,
        autocorrect = true,
        frecency = true,
        uidsOnly = false,
        byMeaning = false,
        meaningK = MEANING_K,
        order = DEFAULT_ORDER,
        tzOffsetMinutes: callTzOffset = tzOffsetMinutes,
        isCancelled: externalCancelled = null
      } = options;
      let ownTargets = null;
      let myRunId = null;
      if (!standalone) {
        activeRunId += 1;
        myRunId = activeRunId;
      }
      const isCancelled = () => myRunId !== null && myRunId !== activeRunId || typeof externalCancelled === "function" && Boolean(externalCancelled());
      if (standalone) activeStandalone += 1;
      async function runPass(passQueryText) {
        const parsed = parseQuery(passQueryText);
        const window = resolveTimeWindow(parsed.timeFilters, { now, tzOffsetMinutes: callTzOffset });
        if (parsed.terms.length === 0) {
          return emptyResponse(parsed, maxLevels, { window });
        }
        const terms = parsed.terms;
        const hiddenTitles = Array.isArray(hiddenBranches) ? hiddenBranches : [];
        const baseNeedsTitles = parsed.refInclude.length > 0 || parsed.refExclude.length > 0 || parsed.scopes.length > 0 || hiddenTitles.length > 0 || Boolean(window);
        let rebuiltInCall = false;
        let index;
        let titles = null;
        let termIds;
        let includeScans;
        let stemScans;
        let excludeScans;
        let refExcludeEntries;
        let scopeEntries;
        let hiddenEntries;
        let missingScopes;
        let ignoredExtra;
        let scopeIds;
        let refExcludeIds;
        while (true) {
          const loaded = await loadIndex(rebuiltInCall);
          index = loaded.index;
          if (loaded.rebuilt) rebuiltInCall = true;
          if (isCancelled()) return { cancelled: true };
          if (loaded.rebuilt) {
            await yieldTurn();
            if (isCancelled()) return { cancelled: true };
          }
          const needsTitles = baseNeedsTitles || followPageLinks && index.pageReferrers.size > 0;
          titles = needsTitles ? await loadTitles(index) : null;
          if (isCancelled()) return { cancelled: true };
          termIds = terms.map((t) => t.kind === "ref" ? resolveTitle(titles, t.title) : null);
          scopeIds = parsed.scopes.map((title) => resolveTitle(titles, title));
          missingScopes = parsed.scopes.filter((_, i) => scopeIds[i] === null);
          if (missingScopes.length > 0) {
            return emptyResponse(parsed, maxLevels, {
              missingScopes,
              scopes: [...parsed.scopes],
              terms: terms.map((t) => t.term),
              window
            });
          }
          refExcludeIds = [];
          ignoredExtra = [];
          for (const title of parsed.refExclude) {
            const id = resolveTitle(titles, title);
            if (id === null) ignoredExtra.push(`-[[${title}]]`);
            else refExcludeIds.push(id);
          }
          includeScans = [];
          stemScans = [];
          for (let i = 0; i < terms.length; i += 1) {
            let scan;
            let stemScan = null;
            if (terms[i].kind === "ref") {
              scan = termIds[i] === null ? { ...emptyEntry(), hasTexts: false } : await scanRefsWithCache(termIds[i], isCancelled);
            } else if (wordForms && !terms[i].quoted && terms[i].stem && terms[i].stem !== terms[i].term) {
              const both = await scanWithStem(terms[i].term, terms[i].stem, isCancelled);
              if (both) {
                scan = both.exact;
                stemScan = both.stem;
              }
            } else {
              scan = await scanWithCache(terms[i].term, isCancelled);
            }
            if (isCancelled() || !scan) return { cancelled: true };
            includeScans.push(scan);
            stemScans.push(stemScan);
          }
          excludeScans = [];
          for (const term of parsed.exclude) {
            const scan = await scanWithCache(term, isCancelled);
            if (isCancelled() || !scan) return { cancelled: true };
            excludeScans.push(scan);
          }
          const includedRefIds = /* @__PURE__ */ new Set([...termIds.filter((id) => id !== null), ...scopeIds]);
          refExcludeEntries = [];
          for (const id of refExcludeIds) {
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            refExcludeEntries.push({ id, entry });
          }
          scopeEntries = [];
          for (const id of scopeIds) {
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            scopeEntries.push({ id, entry });
          }
          hiddenEntries = [];
          const seenHidden = /* @__PURE__ */ new Set();
          for (const title of hiddenTitles) {
            const id = resolveTitle(titles, title);
            if (id === null || includedRefIds.has(id) || seenHidden.has(id)) continue;
            seenHidden.add(id);
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            hiddenEntries.push({ id, title, entry });
          }
          const allScans = [...includeScans, ...excludeScans, ...stemScans.filter(Boolean)];
          const unknownMissing = findUnknownMissingParents(allScans, index);
          if (unknownMissing.length > 0) {
            if (!rebuiltInCall) {
              rebuiltInCall = true;
              cacheEpoch += 1;
              termCache.clear();
              refCache.clear();
              await yieldTurn();
              if (isCancelled()) return { cancelled: true };
              continue;
            }
            for (const id of unknownMissing) {
              index.knownRoots.add(id);
            }
          }
          break;
        }
        const needles = terms.map((t, i) => t.kind === "ref" && termIds[i] !== null ? canonicalTitle(titles, termIds[i]) ?? t.term : t.term);
        const legendLabels = terms.map((t) => t.kind === "ref" ? t.raw : t.term);
        const parentOf = (id) => index.parents.get(id);
        const referrers = followRefs ? index.referrers : null;
        const parentsOf = (id) => {
          const real = index.parents.get(id);
          const refs = referrers?.get(id);
          if (real === void 0) return refs && refs.length > 0 ? refs : [];
          if (!refs || refs.length === 0) return [real];
          return [real, ...refs];
        };
        const children = getChildren(index);
        const childrenOf = (id) => children.get(id);
        const formsRan = stemScans.some(Boolean);
        const formNeedles = needles.map((needle, i) => stemScans[i] ? terms[i].stem : needle);
        const includeHits = includeScans.map((s) => [...s.blocks, ...s.pages]);
        const formHits = formsRan ? includeHits.map((hits, i) => stemScans[i] ? [...stemScans[i].blocks, ...stemScans[i].pages] : hits) : includeHits;
        const excludeHits = excludeScans.map((s) => [...s.blocks, ...s.pages]);
        const skip = searchCode ? null : index.codeBlocks;
        let scopeNodes = null;
        if (scopeEntries.length > 0) {
          scopeNodes = /* @__PURE__ */ new Set();
          for (const { id, entry } of scopeEntries) {
            for (const node of branchSetFor(id, entry, index)) scopeNodes.add(node);
          }
        }
        const excludedNodes = /* @__PURE__ */ new Set();
        for (const { id, entry } of refExcludeEntries) {
          for (const node of branchSetFor(id, entry, index)) excludedNodes.add(node);
        }
        const hiddenUsed = [];
        for (const { id, title, entry } of hiddenEntries) {
          const set = branchSetFor(id, entry, index);
          if (anyInSet(includeHits, set, scopeNodes, skip) || formsRan && anyInSet(formHits, set, scopeNodes, skip)) {
            hiddenUsed.push(title);
          }
          for (const node of set) excludedNodes.add(node);
        }
        const includeQuality = includeScans.map((scan, i) => terms[i].kind === "ref" ? 3 : qualityMapFor(scan, terms[i].term));
        const timeMaps = includeScans.map((scan) => timeMapFor(scan));
        const timeOf = (id) => {
          let best = 0;
          for (let i = 0; i < timeMaps.length; i += 1) {
            const t = timeMaps[i].get(id);
            if (t !== void 0 && t > best) best = t;
          }
          return best;
        };
        const formQuality = formsRan ? includeQuality.map((quality, i) => stemScans[i] ? qualityMapFor(stemScans[i], terms[i].stem) : quality) : includeQuality;
        const formTimeMaps = formsRan ? includeScans.map((scan, i) => timeMapFor(stemScans[i] || scan)) : timeMaps;
        const formTimeOf = (id) => {
          let best = 0;
          for (let i = 0; i < formTimeMaps.length; i += 1) {
            const t = formTimeMaps[i].get(id);
            if (t !== void 0 && t > best) best = t;
          }
          return best;
        };
        const pageCount = await loadPageCount(index);
        if (isCancelled()) return { cancelled: true };
        const nodeCount = index.parents.size + pageCount;
        const frecencyById = frecency ? await frecencyMapFor(index, isCancelled) : null;
        if (isCancelled()) return { cancelled: true };
        const rankArgs = {
          excludeHits,
          parentsOf,
          parentOf,
          maxLevels,
          skip,
          excludedNodes,
          scopeNodes,
          nodeCount,
          childrenOf,
          countMemo: index.countMemo,
          timeOf,
          frecencyById,
          order
        };
        const dailyPageDates = window ? getDailyPageDates(index, titles) : null;
        const applyWindow = window ? (list) => list.filter((item) => {
          if (isTimeInWindow(item.recency, window)) return true;
          const dailyDate = dailyPageDates.get(rootPageOf(item.id, index.parents));
          return dailyDate ? isDailyDateInWindow(dailyDate, window, callTzOffset) : false;
        }) : (list) => list;
        const ranked = rank({ ...rankArgs, includeHits, includeQuality, returnBuckets: true });
        const exactResults = applyWindow(ranked.results);
        let formOnly = [];
        let formRankedBuckets = null;
        let effectiveMissing = ranked.missing;
        if (formsRan) {
          const formRanked = rank({
            ...rankArgs,
            includeHits: formHits,
            includeQuality: formQuality,
            timeOf: formTimeOf,
            returnBuckets: true
          });
          formRankedBuckets = formRanked.buckets || null;
          const exactIds = new Set(exactResults.map((item) => item.id));
          formOnly = applyWindow(formRanked.results).filter((item) => !exactIds.has(item.id)).map((item) => ({ ...item, wordForm: true, terms: formNeedles }));
          effectiveMissing = ranked.missing.filter((i) => formRanked.missing.includes(i));
        }
        const linkableRefs = followPageLinks && index.pageReferrers.size > 0 ? getLinkablePageReferrers(index, titles) : null;
        const pageLinkParentsOf = linkableRefs && linkableRefs.size > 0 ? (id) => linkableRefs.get(id) : null;
        let linkOnly = [];
        if (pageLinkParentsOf) {
          const linkRanked = rank({
            ...rankArgs,
            includeHits,
            includeQuality,
            pageLinkParentsOf
          });
          const listedIds = /* @__PURE__ */ new Set([
            ...exactResults.map((item) => item.id),
            ...formOnly.map((item) => item.id)
          ]);
          linkOnly = applyWindow(linkRanked.results).filter((item) => !listedIds.has(item.id)).map((item) => ({ ...item, linkOnly: true }));
        }
        let activeResults = [...exactResults, ...formOnly, ...linkOnly];
        let exactRaw = exactResults.length;
        let formRaw = formOnly.length;
        let linkRaw = linkOnly.length;
        let isClosest = false;
        let isWeak = false;
        const bestStrataPoints = activeResults.reduce((best, item) => item.points > best ? item.points : best, 0);
        const isWeakSearch = activeResults.length === 0 || bestStrataPoints < WEAK_POINTS;
        const universe = scopeNodes ? scopeNodes.size : nodeCount;
        let oddWord = null;
        if (!uidsOnly && isWeakSearch && terms.length >= 3 && effectiveMissing.length === 0) {
          const rawBuckets = ranked.buckets || formRankedBuckets;
          const filtered = scopeNodes || excludedNodes.size > 0;
          const oddBuckets = filtered && Array.isArray(rawBuckets) ? rawBuckets.map((bucket) => {
            const best = /* @__PURE__ */ new Map();
            for (const [id, mark] of bucket.best) {
              if (scopeNodes && !scopeNodes.has(id)) continue;
              if (excludedNodes.has(id)) continue;
              best.set(id, mark);
            }
            return { ...bucket, best };
          }) : rawBuckets;
          const foundOdd = findOddWord(oddBuckets, universe);
          if (foundOdd) {
            oddWord = { index: foundOdd.index, term: needles[foundOdd.index] };
          }
        }
        function runDropOne(dropIdx) {
          const keep = (_, idx) => idx !== dropIdx;
          const subExact = applyWindow(rank({
            ...rankArgs,
            includeHits: includeHits.filter(keep),
            includeQuality: includeQuality.filter(keep)
          }).results);
          const subExactIds = new Set(subExact.map((item) => item.id));
          const subHasForms = stemScans.some((scan, idx) => idx !== dropIdx && Boolean(scan));
          let subFormOnly = [];
          if (subHasForms) {
            const subForm = rank({
              ...rankArgs,
              includeHits: formHits.filter(keep),
              includeQuality: formQuality.filter(keep),
              timeOf: formTimeOf
            });
            subFormOnly = applyWindow(subForm.results).filter((item) => !subExactIds.has(item.id)).map((item) => ({ ...item, wordForm: true }));
          }
          let subLinkOnly = [];
          if (pageLinkParentsOf) {
            const subLink = rank({
              ...rankArgs,
              includeHits: includeHits.filter(keep),
              includeQuality: includeQuality.filter(keep),
              pageLinkParentsOf
            });
            const subListedIds = /* @__PURE__ */ new Set([...subExactIds, ...subFormOnly.map((item) => item.id)]);
            subLinkOnly = applyWindow(subLink.results).filter((item) => !subListedIds.has(item.id)).map((item) => ({ ...item, linkOnly: true }));
          }
          return {
            dropIndex: dropIdx,
            without: needles[dropIdx],
            subExactTerms: needles.filter(keep),
            subFormTerms: formNeedles.filter(keep),
            combined: [...subExact, ...subFormOnly, ...subLinkOnly]
          };
        }
        let leadItems = [];
        if (activeResults.length === 0) {
          if (terms.length >= 3 && effectiveMissing.length <= 1) {
            const dropIndexes = effectiveMissing.length === 1 ? [effectiveMissing[0]] : terms.map((_, idx) => idx);
            const dropRuns = dropIndexes.map((dropIdx) => runDropOne(dropIdx));
            const leadIdSet = /* @__PURE__ */ new Set();
            if (!uidsOnly && oddWord !== null) {
              const oddRun = dropRuns.find((r) => r.dropIndex === oddWord.index);
              if (oddRun && oddRun.combined.length > 0) {
                leadItems = oddRun.combined.slice(0, LEAD_LIMIT).map((item) => ({
                  ...item,
                  dropIndex: oddWord.index,
                  without: oddWord.term,
                  likely: true,
                  subTerms: item.wordForm ? oddRun.subFormTerms : oddRun.subExactTerms,
                  fullTerms: item.wordForm ? formNeedles : needles
                }));
                for (const item of leadItems) leadIdSet.add(item.id);
              }
            }
            const runs = dropRuns.map((run) => ({
              dropIndex: run.dropIndex,
              without: run.without,
              terms: run.subExactTerms,
              results: run.combined.map((item) => item.wordForm ? { ...item, subTerms: run.subFormTerms, fullTerms: formNeedles } : { ...item, subTerms: run.subExactTerms })
            }));
            const merged = mergeNearMissRuns(runs, order);
            const remainingMerged = leadIdSet.size > 0 ? merged.filter((item) => !leadIdSet.has(item.id)) : merged;
            if (remainingMerged.length > 0) {
              activeResults = remainingMerged;
              exactRaw = remainingMerged.length;
              formRaw = 0;
              linkRaw = 0;
              isClosest = true;
            }
          }
        } else if (terms.length >= 3) {
          isWeak = bestStrataPoints < WEAK_POINTS;
        }
        const activeRawTotal = activeResults.length;
        let cursor = 0;
        let droppedExact = 0;
        let droppedForm = 0;
        let droppedLink = 0;
        const countDropped = (slice, models) => {
          if (isClosest) {
            droppedExact += slice.length - models.length;
            return;
          }
          const sliceForms = slice.filter((item) => item.wordForm).length;
          const sliceLinks = slice.filter((item) => item.linkOnly).length;
          const modelForms = models.filter((model) => model.wordForm).length;
          const modelLinks = models.filter((model) => model.viaPageLink).length;
          droppedForm += sliceForms - modelForms;
          droppedLink += sliceLinks - modelLinks;
          droppedExact += slice.length - sliceForms - sliceLinks - (models.length - modelForms - modelLinks);
        };
        const totals = () => ({
          total: activeRawTotal - droppedExact - droppedForm - droppedLink,
          exactTotal: exactRaw - droppedExact,
          formTotal: formRaw - droppedForm,
          linkTotal: linkRaw - droppedLink
        });
        let loadingMore = false;
        const parentsSnapshot = index.parents;
        async function pullBatch(targetCount) {
          const collected = [];
          const pulledItems = [];
          while (collected.length < targetCount && cursor < activeResults.length) {
            const needed = targetCount - collected.length;
            const nextEnd = Math.min(activeResults.length, cursor + needed);
            const slice = activeResults.slice(cursor, nextEnd);
            const idsToPull = collectIdsForSlice(slice, parentsSnapshot);
            const nodeById = await adapter.pullNodes(idsToPull);
            if (isCancelled()) return { cancelled: true, results: [], items: [] };
            const models = buildViewModels(slice, needles, parentsSnapshot, nodeById, legendLabels);
            countDropped(slice, models);
            cursor = nextEnd;
            for (const m of models) collected.push(m);
            for (const item of slice) {
              const node = nodeById.get(item.id);
              if (node && node.uid) pulledItems.push(item);
            }
          }
          return { cancelled: false, results: collected, items: pulledItems };
        }
        let firstBatch = { cancelled: false, results: [], items: [] };
        let topUids = null;
        if (uidsOnly) {
          const topItems = activeResults.slice(0, limit);
          const topIds = topItems.map((item) => item.id);
          const uidById = typeof adapter.pullUids === "function" ? await adapter.pullUids(topIds) : /* @__PURE__ */ new Map();
          if (isCancelled()) return { cancelled: true };
          topUids = topIds.map((id) => uidById.get(id)).filter((uid) => typeof uid === "string" && uid.length > 0);
          for (const item of topItems) {
            if (typeof uidById.get(item.id) === "string" && uidById.get(item.id).length > 0) continue;
            if (isClosest) droppedExact += 1;
            else if (item.wordForm) droppedForm += 1;
            else if (item.linkOnly) droppedLink += 1;
            else droppedExact += 1;
          }
        } else {
          firstBatch = await pullBatch(limit);
          if (firstBatch.cancelled || isCancelled()) return { cancelled: true };
        }
        let likely = [];
        let leadPulledItems = [];
        let groups = [];
        let groupPulledItems = [];
        if (!uidsOnly && isWeak && effectiveMissing.length <= 1) {
          const dropIndexes = effectiveMissing.length === 1 ? [effectiveMissing[0]] : terms.map((_, idx) => idx);
          const perGroupLimit = effectiveMissing.length === 1 ? SINGLE_MISSING_GROUP_LIMIT : GROUP_LIMIT;
          const exactIds = new Set(activeResults.map((item) => item.id));
          const compare = createComparator(order);
          const rawGroups = [];
          for (const dropIdx of dropIndexes) {
            const run = runDropOne(dropIdx);
            const candidates = run.combined.filter((item) => !exactIds.has(item.id));
            if (candidates.length === 0) continue;
            rawGroups.push({
              dropIndex: dropIdx,
              without: run.without,
              subExactTerms: run.subExactTerms,
              subFormTerms: run.subFormTerms,
              candidates
            });
          }
          const seenIds = new Set(exactIds);
          if (oddWord !== null) {
            const oddGroup = rawGroups.find((g) => g.dropIndex === oddWord.index);
            if (oddGroup && oddGroup.candidates.length > 0) {
              leadItems = oddGroup.candidates.slice(0, LEAD_LIMIT).map((item) => ({
                ...item,
                dropIndex: oddWord.index,
                without: oddWord.term,
                likely: true,
                subTerms: item.wordForm ? oddGroup.subFormTerms : oddGroup.subExactTerms,
                fullTerms: item.wordForm ? formNeedles : needles
              }));
              for (const item of leadItems) seenIds.add(item.id);
            }
          }
          const remaining = [...rawGroups];
          const selectedGroups = [];
          while (remaining.length > 0) {
            for (let i = remaining.length - 1; i >= 0; i -= 1) {
              const avail = remaining[i].candidates.filter((item) => !seenIds.has(item.id));
              if (avail.length === 0) {
                remaining.splice(i, 1);
              } else {
                remaining[i].avail = avail;
              }
            }
            if (remaining.length === 0) break;
            let bestIdx = 0;
            for (let i = 1; i < remaining.length; i += 1) {
              const aTop = remaining[bestIdx].avail[0];
              const bTop = remaining[i].avail[0];
              if (bTop.points > aTop.points || bTop.points === aTop.points && compare(bTop, aTop) < 0 || bTop.points === aTop.points && compare(bTop, aTop) === 0 && remaining[i].dropIndex < remaining[bestIdx].dropIndex) {
                bestIdx = i;
              }
            }
            const chosen = remaining.splice(bestIdx, 1)[0];
            const slice = chosen.avail.slice(0, perGroupLimit);
            for (const item of slice) seenIds.add(item.id);
            selectedGroups.push({
              dropIndex: chosen.dropIndex,
              without: chosen.without,
              items: slice.map((item) => ({
                ...item,
                dropIndex: chosen.dropIndex,
                without: chosen.without,
                subTerms: item.wordForm ? chosen.subFormTerms : chosen.subExactTerms,
                fullTerms: item.wordForm ? formNeedles : needles
              }))
            });
          }
          const allExtraItems = [...leadItems, ...selectedGroups.flatMap((g) => g.items)];
          if (allExtraItems.length > 0) {
            const extraIds = collectIdsForSlice(allExtraItems, parentsSnapshot);
            const extraNodes = await adapter.pullNodes(extraIds);
            if (isCancelled()) return { cancelled: true };
            if (leadItems.length > 0) {
              likely = buildViewModels(leadItems, needles, parentsSnapshot, extraNodes, legendLabels);
              leadPulledItems = leadItems.filter((item) => {
                const node = extraNodes.get(item.id);
                return Boolean(node && node.uid);
              });
            }
            groups = selectedGroups.map((g) => ({
              without: g.without,
              termIndex: g.dropIndex,
              results: buildViewModels(g.items, needles, parentsSnapshot, extraNodes, legendLabels)
            })).filter((g) => g.results.length > 0);
            for (const g of selectedGroups) {
              for (const item of g.items) {
                const node = extraNodes.get(item.id);
                if (node && node.uid) groupPulledItems.push(item);
              }
            }
          }
        } else if (!uidsOnly && leadItems.length > 0) {
          const leadIds = collectIdsForSlice(leadItems, parentsSnapshot);
          const leadNodes = await adapter.pullNodes(leadIds);
          if (isCancelled()) return { cancelled: true };
          likely = buildViewModels(leadItems, needles, parentsSnapshot, leadNodes, legendLabels);
          leadPulledItems = leadItems.filter((item) => {
            const node = leadNodes.get(item.id);
            return Boolean(node && node.uid);
          });
        }
        let searchSurprise = 0;
        let nearFirst = false;
        let nearSideTopUids = [];
        if (!uidsOnly && isWeakSearch) {
          const nearSideItems = [...leadPulledItems, ...firstBatch.items, ...groupPulledItems];
          const topThree = nearSideItems.slice(0, 3);
          if (topThree.length > 0 && universe > 0) {
            const hasSkip = skip && skip.size > 0;
            const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
            const hasScope = Boolean(scopeNodes);
            const dropHit = (id) => hasSkip && skip.has(id) || hasExcludedNodes && excludedNodes.has(id) || hasScope && !scopeNodes.has(id);
            const hasDrop = hasSkip || hasExcludedNodes || hasScope;
            const hitCountOf = (rawHits, bucket) => {
              if (bucket && typeof bucket.hitCount === "number") return bucket.hitCount;
              if (!rawHits || rawHits.length === 0) return 0;
              const unique = /* @__PURE__ */ new Set();
              for (let h = 0; h < rawHits.length; h += 1) {
                const id = rawHits[h];
                if (!hasDrop || !dropHit(id)) unique.add(id);
              }
              return unique.size;
            };
            const makeLogComplements = (hitLists, bucketList) => hitLists.map((hits, i) => {
              const p = hitCountOf(hits, bucketList?.[i]) / universe;
              return p > 0 && p < 1 ? Math.log1p(-p) : 0;
            });
            const exactLogComplements = makeLogComplements(includeHits, ranked.buckets);
            const formLogComplements = formsRan ? makeLogComplements(formHits, formRankedBuckets) : exactLogComplements;
            const count = createDepthCounter(childrenOf, index.countMemo);
            for (let i = 0; i < topThree.length; i += 1) {
              const item = topThree[i];
              const s = rowSurprise({
                nodeId: item.id,
                dropIndex: typeof item.dropIndex === "number" ? item.dropIndex : -1,
                logComplements: item.wordForm ? formLogComplements : exactLogComplements,
                count,
                maxLevels
              });
              if (s > searchSurprise) searchSurprise = s;
            }
            nearFirst = searchSurprise >= NEAR_FIRST_SURPRISE;
          }
          if (nearFirst) {
            const nearModels = [
              ...likely,
              ...firstBatch.results,
              ...groups.flatMap((g) => g.results)
            ];
            nearSideTopUids = nearModels.slice(0, MEANING_WEAK_TOP_NEAR).map((m) => m.uid);
          }
        }
        const loadMore = async (count = pageSize) => {
          if (isCancelled()) {
            return { cancelled: true, results: [], hasMore: false, ...totals() };
          }
          if (loadingMore) {
            return {
              cancelled: false,
              busy: true,
              results: [],
              hasMore: cursor < activeResults.length,
              ...totals()
            };
          }
          if (cursor >= activeResults.length) {
            return { cancelled: false, results: [], hasMore: false, ...totals() };
          }
          loadingMore = true;
          try {
            const batch = await pullBatch(count);
            if (batch.cancelled || isCancelled()) {
              return { cancelled: true, results: [], hasMore: false, ...totals() };
            }
            return {
              cancelled: false,
              results: batch.results,
              hasMore: cursor < activeResults.length,
              ...totals()
            };
          } finally {
            loadingMore = false;
          }
        };
        const resolved = totals();
        const resolvedTotal = resolved.total;
        const bestPoints = resolvedTotal === 0 || isClosest ? 0 : bestStrataPoints;
        const query = ignoredExtra.length > 0 ? { ...parsed, ignored: [...parsed.ignored, ...ignoredExtra] } : parsed;
        const hasAnyRawHit = (i) => includeHits[i].length > 0 || formHits[i].length > 0;
        ownTargets = effectiveMissing.filter((i) => terms[i].kind === "ref" ? termIds[i] === null : !hasAnyRawHit(i)).map((i) => ({
          index: i,
          kind: terms[i].kind,
          term: terms[i].term,
          quoted: Boolean(terms[i].quoted),
          unresolved: terms[i].kind === "ref" && termIds[i] === null
        }));
        suggestTargets.set(query, { targets: ownTargets });
        const hasRawHit = (i) => {
          const hits = formHits[i];
          if (!skip) return hits.length > 0;
          for (let h = 0; h < hits.length; h += 1) if (!skip.has(hits[h])) return true;
          return false;
        };
        const missingFiltered = effectiveMissing.filter(hasRawHit);
        const unresolvedRefs = terms.filter((t, i) => t.kind === "ref" && termIds[i] === null).map((t) => t.title);
        let wordExcludedCache = null;
        const searchMeaning = async ({
          k = MEANING_K,
          skipUids = void 0,
          isCancelled: callCancelled = null
        } = {}) => {
          const stopped = () => isCancelled() || typeof callCancelled === "function" && Boolean(callCancelled());
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };
          if (uidsOnly) return { cancelled: false, available: true, results: [], total: 0 };
          const semanticStr = buildSemanticQuery(parsed);
          if (semanticStr.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }
          if (typeof adapter.semanticSearch !== "function") {
            return { cancelled: false, available: false, results: [], total: 0 };
          }
          if (typeof adapter.semanticSearchEnabled === "function" && !adapter.semanticSearchEnabled()) {
            return { cancelled: false, available: false, results: [], total: 0 };
          }
          let raw;
          try {
            raw = await adapter.semanticSearch(semanticStr, { k });
          } catch {
            return { cancelled: false, available: false, results: [], total: 0 };
          }
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };
          const available = Array.isArray(raw) ? true : raw?.available !== false;
          if (!available) return { cancelled: false, available: false, results: [], total: 0 };
          const hits = Array.isArray(raw) ? raw : Array.isArray(raw?.hits) ? raw.hits : [];
          const hitUids = extractSemanticHitUids(hits);
          if (hitUids.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }
          const skipUidSet = skipUids === void 0 ? new Set(
            bestPoints < WEAK_POINTS || isClosest || resolvedTotal === 0 ? nearFirst ? nearSideTopUids : [] : firstBatch.results.slice(0, MEANING_TOP_STRATA).map((item) => item.uid)
          ) : new Set(skipUids || []);
          const candidateUids = hitUids.filter((uid) => !skipUidSet.has(uid));
          if (candidateUids.length === 0 || typeof adapter.uidsToIds !== "function") {
            return { cancelled: false, available: true, results: [], total: 0 };
          }
          const uidToId = await adapter.uidsToIds(candidateUids);
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };
          if (excludeHits.length > 0 && wordExcludedCache === null) {
            wordExcludedCache = buildWordExcludedNodes(
              excludeHits,
              parentsOf,
              pageLinkParentsOf,
              maxLevels,
              { skip, excludedNodes, scopeNodes }
            );
          }
          const keptIds = [];
          const seenIds = /* @__PURE__ */ new Set();
          for (let i = 0; i < candidateUids.length; i += 1) {
            const id = uidToId.get(candidateUids[i]);
            if (id === void 0 || id === null || seenIds.has(id)) continue;
            if (skip && skip.has(id)) continue;
            if (scopeNodes && !scopeNodes.has(id)) continue;
            if (excludedNodes.has(id)) continue;
            if (wordExcludedCache && wordExcludedCache.has(id)) continue;
            seenIds.add(id);
            keptIds.push(id);
          }
          if (keptIds.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }
          const idsToPull = collectIdsForSlice(
            keptIds.map((id) => ({ id, evidence: [], marks: [] })),
            parentsSnapshot
          );
          const nodeById = await adapter.pullNodes(idsToPull);
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };
          const models = [];
          for (let i = 0; i < keptIds.length; i += 1) {
            const id = keptIds[i];
            const node = nodeById.get(id);
            if (!node || !node.uid || skipUidSet.has(node.uid)) continue;
            if (window) {
              const nodeTime = Number(node.time) || 0;
              const inTime = isTimeInWindow(nodeTime, window);
              const dailyDate = dailyPageDates?.get(rootPageOf(id, parentsSnapshot));
              const inDaily = dailyDate ? isDailyDateInWindow(dailyDate, window, callTzOffset) : false;
              if (!inTime && !inDaily) continue;
            }
            const path = buildPath(id, parentOf, nodeById);
            models.push({
              uid: node.uid,
              isPage: Boolean(node.isPage),
              pageTitle: node.pageTitle || (path[0]?.text ?? ""),
              pageUid: node.pageUid || (path[0]?.uid ?? ""),
              text: node.text,
              path,
              points: null,
              marks: [],
              evidence: [],
              without: null,
              byMeaning: true,
              score: null
            });
          }
          return { cancelled: false, available: true, results: models, total: models.length };
        };
        return {
          cancelled: false,
          query,
          levels: maxLevels,
          total: resolvedTotal,
          exactTotal: resolved.exactTotal,
          formTotal: resolved.formTotal,
          linkTotal: resolved.linkTotal,
          window,
          bestPoints,
          closest: isClosest && resolvedTotal > 0,
          weak: isWeak,
          oddWord,
          likely,
          searchSurprise,
          nearFirst,
          groups,
          corrected: {},
          missing: effectiveMissing,
          missingTerms: effectiveMissing.map((i) => needles[i]),
          missingScopes: [],
          missingFiltered,
          unresolvedRefs,
          scopes: [...parsed.scopes],
          hidden: hiddenUsed,
          terms: needles,
          results: firstBatch.results,
          ...topUids ? { topUids } : {},
          hasMore: !uidsOnly && cursor < activeResults.length,
          loadMore,
          searchMeaning
        };
      }
      try {
        const first = await runPass(queryText);
        if (!first || first.cancelled) return { cancelled: true };
        let finalResponse = first;
        if (autocorrect && !uidsOnly && ownTargets && ownTargets.length > 0) {
          const wordTargets = ownTargets.filter(
            (t) => t.kind === "word" && !t.quoted && isSuggestibleWord(t.term)
          );
          if (wordTargets.length > 0) {
            if (standalone) standaloneUsedWordCounts = true;
            const counts = await ensureWordCounts(isCancelled);
            if (isCancelled()) return { cancelled: true };
            if (counts) {
              const autoItems = [];
              const corrected = {};
              for (const target of wordTargets) {
                const best = bestSuggestion(target.term, counts);
                if (best && best.distance === 1) {
                  corrected[target.term] = best.word;
                  autoItems.push({
                    term: target.term,
                    suggestion: best.word,
                    kind: "word",
                    distance: 1,
                    index: target.index
                  });
                }
              }
              if (autoItems.length > 0) {
                const correctedQuery = applySuggestions(queryText, autoItems);
                if (correctedQuery !== queryText) {
                  ownTargets = null;
                  const fixed = await runPass(correctedQuery);
                  if (!fixed || fixed.cancelled) return { cancelled: true };
                  finalResponse = { ...fixed, corrected };
                }
              }
            }
          }
        }
        if (byMeaning && !uidsOnly && typeof finalResponse.searchMeaning === "function") {
          const skipUids = finalResponse.closest ? [] : finalResponse.results.map((item) => item.uid);
          const meaningOut = await finalResponse.searchMeaning({ k: meaningK, skipUids });
          if (meaningOut.cancelled || isCancelled()) return { cancelled: true };
          return {
            ...finalResponse,
            meaning: meaningOut.results,
            meaningTotal: meaningOut.total,
            meaningAvailable: meaningOut.available
          };
        }
        return finalResponse;
      } finally {
        if (standalone) {
          activeStandalone -= 1;
          if (activeStandalone === 0 && !isWindowOpen()) {
            resetSearchCaches();
            const hasRemainingRefTarget = ownTargets?.some((t) => t.unresolved);
            if (!hasRemainingRefTarget) titlesCache = null;
            finishStandaloneWordCounts();
          }
        }
      }
    },
    // Did-you-mean for the terms the last search of `parsed` found nothing for.
    async suggest(parsed, options = {}) {
      const { isCancelled = () => false, standalone = false } = options;
      if (standalone) activeStandalone += 1;
      try {
        const last = parsed && typeof parsed === "object" ? suggestTargets.get(parsed) : null;
        const suggestions = {};
        const items = [];
        if (!last) return { cancelled: false, suggestions, items };
        const wordTargets = last.targets.filter(
          (t) => t.kind === "word" && !t.quoted && isSuggestibleWord(t.term)
        );
        const refTargets = last.targets.filter((t) => t.kind === "ref" && t.unresolved);
        if (refTargets.length > 0) {
          const titles = await loadTitles(null);
          if (isCancelled()) return { cancelled: true };
          if (titles) {
            for (const target of refTargets) {
              const best = bestTitleSuggestion(target.term, titles.exact.keys());
              if (best) {
                suggestions[target.term] = best.title;
                items.push({
                  term: target.term,
                  suggestion: best.title,
                  kind: "ref",
                  distance: best.distance,
                  index: target.index
                });
              }
            }
          }
        }
        if (wordTargets.length > 0) {
          if (standalone) standaloneUsedWordCounts = true;
          const counts = await ensureWordCounts(isCancelled);
          if (!counts || isCancelled()) return { cancelled: true };
          for (const target of wordTargets) {
            const best = bestSuggestion(target.term, counts);
            if (best) {
              suggestions[target.term] = best.word;
              items.push({
                term: target.term,
                suggestion: best.word,
                kind: "word",
                distance: best.distance,
                index: target.index
              });
            }
          }
        }
        return { cancelled: false, suggestions, items };
      } finally {
        if (standalone) {
          activeStandalone -= 1;
          if (activeStandalone === 0 && !isWindowOpen()) {
            titlesCache = null;
            finishStandaloneWordCounts();
          }
        }
      }
    }
  };
}

// src/settings.js
var SETTING_IDS = Object.freeze({
  levels: "levels",
  searchCode: "search-code",
  preview: "preview",
  followRefs: "follow-refs",
  hiddenBranches: "hidden-branches",
  reveal: "reveal",
  wordForms: "word-forms",
  searchLog: "search-log",
  followPageLinks: "follow-page-links",
  searchByMeaning: "search-by-meaning",
  showScores: "show-scores"
});
var SETTING_DEFAULTS = Object.freeze({
  levels: 4,
  searchCode: false,
  preview: true,
  followRefs: true,
  hiddenBranches: "",
  reveal: true,
  wordForms: true,
  searchLog: false,
  followPageLinks: true,
  searchByMeaning: true,
  showScores: true
});
var LEVEL_MIN = 2;
var LEVEL_MAX = 8;
var LEVEL_ITEMS = Object.freeze(["2", "3", "4", "5", "6", "7", "8"]);
function parseLevels(raw, fallback = SETTING_DEFAULTS.levels) {
  if (raw == null || raw === "") return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, parsed));
}
function parseHiddenBranches(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  const titles = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (title) => {
    const clean = title.trim();
    if (clean.length === 0 || seen.has(clean)) return;
    seen.add(clean);
    titles.push(clean);
  };
  let i = 0;
  const length = raw.length;
  while (i < length) {
    while (i < length && (raw[i] === "," || /\s/.test(raw[i]))) i += 1;
    if (i >= length) break;
    if (raw.startsWith("[[", i)) {
      let depth = 1;
      let j2 = i + 2;
      while (j2 < length && depth > 0) {
        if (raw.startsWith("[[", j2)) {
          depth += 1;
          j2 += 2;
        } else if (raw.startsWith("]]", j2)) {
          depth -= 1;
          j2 += 2;
        } else {
          j2 += 1;
        }
      }
      if (depth === 0) {
        add(raw.slice(i + 2, j2 - 2));
        i = j2;
        continue;
      }
    }
    let j = i;
    while (j < length && raw[j] !== ",") j += 1;
    add(raw.slice(i, j));
    i = j;
  }
  return titles;
}
function readSettings(extensionAPI) {
  const get = (id) => extensionAPI?.settings?.get?.(id) ?? null;
  const rawLevels = get(SETTING_IDS.levels);
  const rawSearchCode = get(SETTING_IDS.searchCode);
  const rawPreview = get(SETTING_IDS.preview);
  const rawFollowRefs = get(SETTING_IDS.followRefs);
  const rawHiddenBranches = get(SETTING_IDS.hiddenBranches);
  const rawReveal = get(SETTING_IDS.reveal);
  const rawWordForms = get(SETTING_IDS.wordForms);
  const rawSearchLog = get(SETTING_IDS.searchLog);
  const rawFollowPageLinks = get(SETTING_IDS.followPageLinks);
  const rawSearchByMeaning = get(SETTING_IDS.searchByMeaning);
  const rawShowScores = get(SETTING_IDS.showScores);
  return {
    levels: parseLevels(rawLevels, SETTING_DEFAULTS.levels),
    searchCode: rawSearchCode == null ? SETTING_DEFAULTS.searchCode : Boolean(rawSearchCode),
    preview: rawPreview == null ? SETTING_DEFAULTS.preview : Boolean(rawPreview),
    followRefs: rawFollowRefs == null ? SETTING_DEFAULTS.followRefs : Boolean(rawFollowRefs),
    hiddenBranches: parseHiddenBranches(rawHiddenBranches),
    reveal: rawReveal == null ? SETTING_DEFAULTS.reveal : Boolean(rawReveal),
    wordForms: rawWordForms == null ? SETTING_DEFAULTS.wordForms : Boolean(rawWordForms),
    searchLog: rawSearchLog == null ? SETTING_DEFAULTS.searchLog : Boolean(rawSearchLog),
    followPageLinks: rawFollowPageLinks == null ? SETTING_DEFAULTS.followPageLinks : Boolean(rawFollowPageLinks),
    searchByMeaning: rawSearchByMeaning == null ? SETTING_DEFAULTS.searchByMeaning : Boolean(rawSearchByMeaning),
    showScores: rawShowScores == null ? SETTING_DEFAULTS.showScores : Boolean(rawShowScores)
  };
}
async function initializeSettings(extensionAPI) {
  if (extensionAPI.settings.canSet === false) return;
  if (extensionAPI.settings.get(SETTING_IDS.levels) == null) {
    await extensionAPI.settings.set(SETTING_IDS.levels, String(SETTING_DEFAULTS.levels));
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchCode) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchCode, SETTING_DEFAULTS.searchCode);
  }
  if (extensionAPI.settings.get(SETTING_IDS.preview) == null) {
    await extensionAPI.settings.set(SETTING_IDS.preview, SETTING_DEFAULTS.preview);
  }
  if (extensionAPI.settings.get(SETTING_IDS.followRefs) == null) {
    await extensionAPI.settings.set(SETTING_IDS.followRefs, SETTING_DEFAULTS.followRefs);
  }
  if (extensionAPI.settings.get(SETTING_IDS.hiddenBranches) == null) {
    await extensionAPI.settings.set(SETTING_IDS.hiddenBranches, SETTING_DEFAULTS.hiddenBranches);
  }
  if (extensionAPI.settings.get(SETTING_IDS.reveal) == null) {
    await extensionAPI.settings.set(SETTING_IDS.reveal, SETTING_DEFAULTS.reveal);
  }
  if (extensionAPI.settings.get(SETTING_IDS.wordForms) == null) {
    await extensionAPI.settings.set(SETTING_IDS.wordForms, SETTING_DEFAULTS.wordForms);
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchLog) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchLog, SETTING_DEFAULTS.searchLog);
  }
  if (extensionAPI.settings.get(SETTING_IDS.followPageLinks) == null) {
    await extensionAPI.settings.set(SETTING_IDS.followPageLinks, SETTING_DEFAULTS.followPageLinks);
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchByMeaning) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchByMeaning, SETTING_DEFAULTS.searchByMeaning);
  }
  if (extensionAPI.settings.get(SETTING_IDS.showScores) == null) {
    await extensionAPI.settings.set(SETTING_IDS.showScores, SETTING_DEFAULTS.showScores);
  }
}
function createSettingsPanel() {
  return {
    tabTitle: "Strata",
    settings: [
      {
        id: SETTING_IDS.levels,
        name: "Levels",
        description: "Maximum depth below a result where search terms can meet (2 to 8).",
        action: {
          type: "select",
          items: [...LEVEL_ITEMS]
        }
      },
      {
        id: SETTING_IDS.searchCode,
        name: "Search code blocks",
        description: "Include fenced code blocks in search results.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.preview,
        name: "Preview",
        description: "Show a read-only preview of the selected result.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.followRefs,
        name: "Follow block references",
        description: "Count a referenced block as one level below the block that references it.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.hiddenBranches,
        name: "Hidden branches",
        description: "Page titles whose blocks and the blocks that reference them stay out of results, separated by commas. Use [[Title, with comma]] for a comma in a title.",
        action: {
          type: "input",
          placeholder: "Private, [[Journal, old]]"
        }
      },
      {
        id: SETTING_IDS.reveal,
        name: "Unfold to show findings",
        description: "When you open a result, unfold the blocks that hold the findings and flash each word.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.wordForms,
        name: "Match other word forms",
        description: "When a word is typed in another form, also show results with its stem, after the exact ones.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.searchLog,
        name: "Keep a private search log",
        description: "Record anonymous search counts and open ranks in this browser only. No query text, block ids or titles are stored.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.followPageLinks,
        name: "Follow page links",
        description: "Also find words across non-daily pages linked with [[Page]] (up to 50 links), after exact and word-form results.",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.searchByMeaning,
        name: "Search by meaning",
        description: "After typing settles, show Roam semantic search hits in a By meaning section (at the top on weak or empty searches, otherwise below the first 10 results).",
        action: {
          type: "switch"
        }
      },
      {
        id: SETTING_IDS.showScores,
        name: "Show scores",
        description: "Show each result's score glyph and points, and allow opening the score breakdown with Alt+S or a click.",
        action: {
          type: "switch"
        }
      }
    ]
  };
}

// src/ai-tools.js
var EXTENSION_TOOLS_KEY = "roam-strata";
var MAX_TEXT_LENGTH = 300;
var DEFAULT_TOOL_LIMIT = 10;
var MIN_TOOL_LIMIT = 1;
var MAX_TOOL_LIMIT = 25;
var DESCRIPTION = "Find where search words meet across a block and the blocks under it, when no single block holds them all.";
var TOOL_DESCRIPTION = "Search a block and the blocks under it for words spread across the outline, ranked by outline distance.";
var GUIDE = 'Strata finds where words meet across a block and the blocks under it (block refs count 1 level down), ranked by distance: 1000 pts at mark 0, 100 at 1, 10 at 2, mark 3 = 1 point. Syntax: "phrase", -word, [[Page]]/#tag, -[[Page]], in:[[Page]], and local time filters after:/before:/during:YYYY[-MM[-DD]] or last:Nd/Nw/Nm (window: {from,to}). Results list exact, then word_form (form_total), then via_page_link across non-daily [[Page]] links (link_total). Evidence carries levels_down, via_reference, via_page_link, quality (3 whole, 2 start, 1 inside). Weak searches (0 or <50 pts) return odd_word, likely (<=3), then closest (0 total) or groups (3+ words). 1-edit typos auto-fix (corrected; autocorrect: false disables); suggestions lists other fixes. by_meaning: true adds Roam semantic hits in meaning. levels 2-8; limit 1-25 (10).';
var ALLOWED_PARAMS = /* @__PURE__ */ new Set(["query", "levels", "limit", "autocorrect", "by_meaning"]);
function clipText(value, maxLen = MAX_TEXT_LENGTH) {
  const text = String(value ?? "");
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}
function validateArgs(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Arguments must be an object." };
  }
  for (const key of Object.keys(args)) {
    if (!ALLOWED_PARAMS.has(key)) {
      return { ok: false, error: `Unknown parameter: ${key}` };
    }
  }
  if (typeof args.query !== "string" || args.query.trim().length === 0) {
    return { ok: false, error: "query must be a non-empty string." };
  }
  let levels = null;
  if (args.levels !== void 0) {
    if (typeof args.levels !== "number" || !Number.isInteger(args.levels) || args.levels < LEVEL_MIN || args.levels > LEVEL_MAX) {
      return {
        ok: false,
        error: `levels must be an integer from ${LEVEL_MIN} to ${LEVEL_MAX}.`
      };
    }
    levels = args.levels;
  }
  let limit = DEFAULT_TOOL_LIMIT;
  if (args.limit !== void 0) {
    if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < MIN_TOOL_LIMIT || args.limit > MAX_TOOL_LIMIT) {
      return {
        ok: false,
        error: `limit must be an integer from ${MIN_TOOL_LIMIT} to ${MAX_TOOL_LIMIT}.`
      };
    }
    limit = args.limit;
  }
  let autocorrect = true;
  if (args.autocorrect !== void 0) {
    if (typeof args.autocorrect !== "boolean") {
      return { ok: false, error: "autocorrect must be a boolean." };
    }
    autocorrect = args.autocorrect;
  }
  let byMeaning = false;
  if (args.by_meaning !== void 0) {
    if (typeof args.by_meaning !== "boolean") {
      return { ok: false, error: "by_meaning must be a boolean." };
    }
    byMeaning = args.by_meaning;
  }
  return { ok: true, query: args.query, levels, limit, autocorrect, byMeaning };
}
function formatMeaningResult(item) {
  return {
    uid: item.uid,
    type: item.isPage ? "page" : "block",
    page: clipText(item.pageTitle),
    path: (item.path || []).map((step) => clipText(step.text)),
    text: clipText(item.text)
  };
}
function formatResult(item) {
  return {
    ...item.wordForm ? { word_form: true } : {},
    ...item.viaPageLink ? { via_page_link: true } : {},
    uid: item.uid,
    type: item.isPage ? "page" : "block",
    page: clipText(item.pageTitle),
    path: (item.path || []).map((step) => clipText(step.text)),
    text: clipText(item.text),
    points: item.points,
    evidence: (item.evidence || []).map((ev) => ({
      uid: ev.uid,
      text: clipText(ev.text),
      levels_down: ev.mark,
      terms: (ev.terms || []).map((t) => isPatternTerm(t) ? t.pattern : t),
      via_reference: Boolean(ev.viaRef),
      ...ev.viaPageLink ? { via_page_link: true } : {},
      quality: ev.quality ?? null
    }))
  };
}
function createSearchTool(runtime) {
  return {
    name: "strata_search",
    description: TOOL_DESCRIPTION,
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'Search words, "exact phrases", -excluded terms, [[Page]] or #tag links, -[[Page]] to leave out a page and what it references, in:[[Page]] to scope to a page, and time filters after:/before:/during:/last:.'
        },
        levels: {
          type: "integer",
          minimum: LEVEL_MIN,
          maximum: LEVEL_MAX,
          description: "Maximum levels below a result to search (2 to 8). Defaults to the Levels setting."
        },
        limit: {
          type: "integer",
          minimum: MIN_TOOL_LIMIT,
          maximum: MAX_TOOL_LIMIT,
          default: DEFAULT_TOOL_LIMIT,
          description: "Maximum number of results to return (1 to 25, default 10)."
        },
        autocorrect: {
          type: "boolean",
          default: true,
          description: "Auto-apply 1-edit typo fixes for missing words (default true)."
        },
        by_meaning: {
          type: "boolean",
          default: false,
          description: "Also query Roam semantic search (costs one network call) and return filtered hits in meaning."
        }
      },
      required: ["query"],
      additionalProperties: false
    },
    async execute(args) {
      const checked = validateArgs(args);
      if (!checked.ok) return checked;
      if (!runtime || typeof runtime.getSession !== "function") {
        return { ok: false, error: "Strata is not running." };
      }
      try {
        const settings = typeof runtime.getSettings === "function" ? runtime.getSettings() : {
          levels: 4,
          searchCode: false,
          followRefs: true,
          followPageLinks: true,
          hiddenBranches: [],
          wordForms: true
        };
        const levels = checked.levels ?? settings.levels;
        const session = runtime.getSession();
        const response = await session.search(checked.query, {
          maxLevels: levels,
          searchCode: settings.searchCode,
          followRefs: settings.followRefs ?? true,
          followPageLinks: settings.followPageLinks ?? true,
          hiddenBranches: settings.hiddenBranches ?? [],
          wordForms: settings.wordForms ?? true,
          autocorrect: checked.autocorrect,
          byMeaning: checked.byMeaning,
          frecency: false,
          limit: checked.limit,
          standalone: true
        });
        let suggestions = {};
        if (typeof session.suggest === "function" && !response.cancelled && (response.missing || []).length > 0) {
          const suggested = await session.suggest(response.query, { standalone: true });
          if (suggested && !suggested.cancelled) suggestions = { ...suggested.suggestions };
        }
        const isClosest = Boolean(response.closest);
        const total = isClosest ? 0 : response.total;
        const payload = {
          ok: true,
          query: {
            include: [...response.query.include],
            exclude: [...response.query.exclude],
            ignored: [...response.query.ignored]
          },
          levels,
          total,
          form_total: isClosest ? 0 : response.formTotal ?? 0,
          link_total: isClosest ? 0 : response.linkTotal ?? 0,
          missing: [...response.missingTerms || []],
          scopes: [...response.scopes || []],
          hidden: [...response.hidden || []],
          corrected: { ...response.corrected || {} },
          suggestions,
          results: isClosest ? [] : response.results.map(formatResult)
        };
        if (response.window) {
          payload.window = { from: response.window.from, to: response.window.to };
        }
        if (response.query.refInclude?.length > 0) payload.query.refs = [...response.query.refInclude];
        if (response.query.refExclude?.length > 0) payload.query.exclude_refs = [...response.query.refExclude];
        if (response.missingScopes?.length > 0) {
          payload.missing_scopes = [...response.missingScopes];
        }
        const isWeak = total === 0 || Boolean(response.weak) || isWeakForMeaning(response);
        if (isWeak) {
          payload.odd_word = response.oddWord?.term ?? null;
          payload.likely = (response.likely || []).slice(0, LEAD_LIMIT).map((item) => ({
            ...formatResult(item),
            ...item.without ? { without: item.without } : {}
          }));
        }
        if (total === 0) {
          payload.closest = isClosest ? response.results.map((item) => ({ ...formatResult(item), without: item.without })) : [];
        } else if (response.weak) {
          payload.groups = (response.groups || []).map((group) => ({
            without: group.without,
            results: group.results.map(formatResult)
          }));
        }
        if (checked.byMeaning) {
          payload.meaning = Array.isArray(response.meaning) ? response.meaning.map(formatMeaningResult) : [];
        }
        return payload;
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    }
  };
}
function createStrataExtensionTools({ runtime, version }) {
  return {
    name: "Strata",
    version,
    description: DESCRIPTION,
    group: "Search",
    guide: GUIDE,
    tools: [createSearchTool(runtime)]
  };
}
function installStrataExtensionTools(win, registration) {
  if (!win) return () => {
  };
  const registry = win.RoamExtensionTools = win.RoamExtensionTools || {};
  registry[EXTENSION_TOOLS_KEY] = registration;
  return () => {
    if (win.RoamExtensionTools?.[EXTENSION_TOOLS_KEY] === registration) {
      delete win.RoamExtensionTools[EXTENSION_TOOLS_KEY];
    }
  };
}

// src/frecency.js
var FRECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1e3;
var FRECENCY_MAX_ENTRIES = 500;
function frecencyKey(graphName) {
  return `strata:opens:${graphName}`;
}
function currentScore(entry, now) {
  if (!entry || typeof entry.s !== "number" || typeof entry.last !== "number") return 0;
  const age = Math.max(0, now - entry.last);
  return entry.s * 0.5 ** (age / FRECENCY_HALF_LIFE_MS);
}
function sanitize(raw) {
  const entries = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return entries;
  for (const [uid, entry] of Object.entries(raw)) {
    if (entry && typeof entry === "object" && Number.isFinite(entry.s) && Number.isFinite(entry.last) && entry.s > 0) {
      entries[uid] = { s: entry.s, last: entry.last };
    }
  }
  return entries;
}
function loadFrecency(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return {};
    return sanitize(JSON.parse(raw));
  } catch {
    return {};
  }
}
function saveFrecency(storage, key, entries) {
  if (typeof storage?.setItem !== "function") return false;
  try {
    storage.setItem(key, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}
function frecencyScores(entries, now) {
  const scores = {};
  for (const [uid, entry] of Object.entries(entries || {})) {
    const score = currentScore(entry, now);
    if (score > 0) scores[uid] = score;
  }
  return scores;
}
function recordOpen(entries, uid, now, maxEntries = FRECENCY_MAX_ENTRIES) {
  if (typeof uid !== "string" || uid.length === 0) return { ...entries || {} };
  const next = { ...entries || {} };
  next[uid] = { s: currentScore(next[uid], now) + 1, last: now };
  const uids = Object.keys(next);
  if (uids.length > maxEntries) {
    uids.sort((a, b) => currentScore(next[a], now) - currentScore(next[b], now) || (a < b ? -1 : 1));
    for (let i = 0; i < uids.length - maxEntries; i += 1) delete next[uids[i]];
  }
  return next;
}

// src/log.js
var LOG_MAX_ENTRIES = 2e3;
var LOG_IDLE_MS = 3e3;
var LOG_REPHRASE_WINDOW_MS = 6e4;
function logKey(graphName) {
  return `strata:log:${graphName}`;
}
function sanitizeEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!Number.isFinite(raw.at)) return null;
  const num = (v) => Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;
  const rank2 = Number.isFinite(raw.openedRank) && raw.openedRank >= 1 ? Math.trunc(raw.openedRank) : null;
  return {
    at: raw.at,
    words: num(raw.words),
    phrases: num(raw.phrases),
    refs: num(raw.refs),
    scopes: num(raw.scopes),
    excludes: num(raw.excludes),
    total: num(raw.total),
    exactTotal: num(raw.exactTotal),
    formTotal: num(raw.formTotal),
    meaningCount: num(raw.meaningCount),
    weak: Boolean(raw.weak),
    nearFirst: Boolean(raw.nearFirst),
    corrected: Boolean(raw.corrected),
    opened: Boolean(raw.opened),
    openedRank: rank2,
    openedFromGroup: Boolean(raw.openedFromGroup),
    openedFromLikely: Boolean(raw.openedFromLikely),
    openedFromMeaning: Boolean(raw.openedFromMeaning),
    sidebar: Boolean(raw.sidebar),
    copied: Boolean(raw.copied),
    rephrased: Boolean(raw.rephrased)
  };
}
function loadLog(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const clean = sanitizeEntry(parsed[i]);
      if (clean) out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}
function saveLog(storage, key, entries) {
  if (typeof storage?.setItem !== "function") return false;
  try {
    const trimmed = entries.length > LOG_MAX_ENTRIES ? entries.slice(entries.length - LOG_MAX_ENTRIES) : entries;
    storage.setItem(key, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}
function clearLog(storage, key) {
  try {
    storage?.removeItem?.(key);
    return true;
  } catch {
    return false;
  }
}
function extractQueryCounts(query) {
  const terms = Array.isArray(query?.terms) ? query.terms : [];
  let words = 0;
  let phrases = 0;
  let refs = 0;
  for (let i = 0; i < terms.length; i += 1) {
    const t = terms[i];
    if (!t) continue;
    if (t.kind === "ref") refs += 1;
    else if (t.quoted) phrases += 1;
    else words += 1;
  }
  const scopes = Array.isArray(query?.scopes) ? query.scopes.length : 0;
  const excludes = (Array.isArray(query?.exclude) ? query.exclude.length : 0) + (Array.isArray(query?.refExclude) ? query.refExclude.length : 0);
  return { words, phrases, refs, scopes, excludes };
}
function extractMemoryWords(query) {
  const set = /* @__PURE__ */ new Set();
  for (const term of query?.terms || []) {
    if (term?.kind === "word" && typeof term.term === "string" && term.term.length > 0) {
      set.add(term.term.toLowerCase());
    }
  }
  return set;
}
function sharesWord(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return false;
  for (const word of a) {
    if (b.has(word)) return true;
  }
  return false;
}
function summarizeLog(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const n = list.length;
  const share = (count) => n === 0 ? 0 : Number((count / n).toFixed(4));
  let withResult = 0;
  let opened = 0;
  let rephrased = 0;
  let corrected = 0;
  let weak = 0;
  let nearFirst = 0;
  let openedFromGroup = 0;
  let openedFromLikely = 0;
  let openedFromMeaning = 0;
  const openedRankHistogram = { "1": 0, "2-3": 0, "4-10": 0, "11+": 0 };
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if ((entry.total || 0) >= 1) withResult += 1;
    if (entry.opened) {
      opened += 1;
      const r = entry.openedRank;
      if (typeof r === "number" && r >= 1) {
        if (r === 1) openedRankHistogram["1"] += 1;
        else if (r <= 3) openedRankHistogram["2-3"] += 1;
        else if (r <= 10) openedRankHistogram["4-10"] += 1;
        else openedRankHistogram["11+"] += 1;
      }
      if (entry.openedFromGroup) openedFromGroup += 1;
      if (entry.openedFromLikely) openedFromLikely += 1;
      if (entry.openedFromMeaning) openedFromMeaning += 1;
    }
    if (entry.rephrased) rephrased += 1;
    if (entry.corrected) corrected += 1;
    if (entry.weak) weak += 1;
    if (entry.nearFirst) nearFirst += 1;
  }
  return {
    summary: {
      entries: n,
      shareWithResult: share(withResult),
      shareOpened: share(opened),
      openedRankHistogram,
      shareRephrased: share(rephrased),
      shareCorrected: share(corrected),
      shareWeak: share(weak),
      shareNearFirst: share(nearFirst),
      shareOpenedFromGroup: share(openedFromGroup),
      shareOpenedFromLikely: share(openedFromLikely),
      shareOpenedFromMeaning: share(openedFromMeaning)
    },
    entries: list
  };
}
function createSearchLogger({
  storage = null,
  getStorage = null,
  key = null,
  getKey = null,
  isEnabled = () => false,
  now = () => Date.now(),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id)
} = {}) {
  let pending = null;
  let timerId = null;
  let lastUnopened = null;
  const resolveStorage = () => typeof getStorage === "function" ? getStorage() : storage;
  const resolveKey = () => typeof getKey === "function" ? getKey() : key;
  function cancelTimer() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }
  function flush() {
    cancelTimer();
    const current = pending;
    pending = null;
    if (!current || !isEnabled()) return;
    const store = resolveStorage();
    const storageKey = resolveKey();
    if (!store || !storageKey) return;
    const entries = loadLog(store, storageKey);
    if (lastUnopened && current.entry.at - lastUnopened.at <= LOG_REPHRASE_WINDOW_MS && sharesWord(current.words, lastUnopened.words)) {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (entries[i].at === lastUnopened.at) {
          entries[i].rephrased = true;
          break;
        }
      }
    }
    entries.push(current.entry);
    saveLog(store, storageKey, entries);
    if (current.entry.opened) {
      lastUnopened = null;
    } else {
      lastUnopened = { at: current.entry.at, words: current.words };
    }
  }
  function noteSearch({
    query,
    total = 0,
    exactTotal = null,
    formTotal = 0,
    weak = false,
    nearFirst = false,
    corrected = false
  } = {}) {
    cancelTimer();
    if (!isEnabled()) {
      pending = null;
      return;
    }
    const counts = extractQueryCounts(query);
    if (counts.words + counts.phrases + counts.refs === 0) {
      pending = null;
      return;
    }
    const resolvedExact = exactTotal === null || exactTotal === void 0 ? Math.max(0, total - formTotal) : exactTotal;
    pending = {
      words: extractMemoryWords(query),
      entry: {
        at: now(),
        words: counts.words,
        phrases: counts.phrases,
        refs: counts.refs,
        scopes: counts.scopes,
        excludes: counts.excludes,
        total: Math.max(0, Number(total) || 0),
        exactTotal: Math.max(0, Number(resolvedExact) || 0),
        formTotal: Math.max(0, Number(formTotal) || 0),
        meaningCount: 0,
        weak: Boolean(weak),
        nearFirst: Boolean(nearFirst),
        corrected: Boolean(corrected),
        opened: false,
        openedRank: null,
        openedFromGroup: false,
        openedFromLikely: false,
        openedFromMeaning: false,
        sidebar: false,
        copied: false,
        rephrased: false
      }
    };
    timerId = setTimer(() => {
      timerId = null;
      flush();
    }, LOG_IDLE_MS);
  }
  function noteMeaning(count = 0) {
    if (!isEnabled() || !pending) return;
    pending.entry.meaningCount = Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0;
  }
  function noteOpen({ rank: rank2 = null, sidebar = false, fromGroup = false, fromLikely = false, fromMeaning = false } = {}) {
    if (!isEnabled() || !pending) return;
    pending.entry.opened = true;
    pending.entry.openedRank = typeof rank2 === "number" && rank2 >= 1 ? Math.trunc(rank2) : null;
    pending.entry.openedFromGroup = Boolean(fromGroup);
    pending.entry.openedFromLikely = Boolean(fromLikely);
    pending.entry.openedFromMeaning = Boolean(fromMeaning);
    pending.entry.sidebar = Boolean(sidebar);
    flush();
  }
  function noteCopy() {
    if (!isEnabled() || !pending) return;
    pending.entry.copied = true;
    flush();
  }
  function reset() {
    cancelTimer();
    pending = null;
    lastUnopened = null;
  }
  return { noteSearch, noteMeaning, noteOpen, noteCopy, flush, reset };
}

// src/reveal.js
var REVEAL_WAIT_MS = 1500;
var FLASH_MS = 3e3;
var FLASH_HOST_CLASS = "strata-flash-host";
var FLASH_PREFIX = "strata-flash-";
var SKIP_CLASSES = ["rm-reference-main", "rm-block-children"];
function blockSelector(uid) {
  const safe = String(uid).replace(/["\\]/g, "\\$&");
  return `.rm-block[data-block-uid="${safe}"]`;
}
function textOf(node) {
  return typeof node.data === "string" ? node.data : String(node.textContent ?? "");
}
function collectBlockText(root, out = []) {
  if (!root) return out;
  if (root.nodeType === 3) {
    if (textOf(root).length > 0) out.push(root);
    return out;
  }
  const kids = root.childNodes || root.children;
  if (!kids) return out;
  for (let i = 0; i < kids.length; i += 1) {
    const kid = kids[i];
    if (kid && kid.nodeType !== 3 && SKIP_CLASSES.some((name) => kid.classList?.contains?.(name))) continue;
    collectBlockText(kid, out);
  }
  return out;
}
function scrollableParent(el, win) {
  let node = el.parentElement || el.parent || null;
  while (node) {
    let overflowY = "";
    try {
      overflowY = win?.getComputedStyle?.(node)?.overflowY ?? "";
    } catch {
      overflowY = "";
    }
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement || node.parent || null;
  }
  return null;
}
function scrollToThird(el, doc, win) {
  const container = scrollableParent(el, win);
  if (container && typeof el.getBoundingClientRect === "function" && typeof container.getBoundingClientRect === "function") {
    const elRect = el.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const view = Number(container.clientHeight) || Number(boxRect.height) || 0;
    container.scrollTop = Math.max(0, Math.round((Number(container.scrollTop) || 0) + elRect.top - boxRect.top - view / 3));
    return;
  }
  el.scrollIntoView?.({ block: "center" });
}
function createRevealController({
  doc = null,
  win = null,
  MutationObserverCtor = null,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id)
} = {}) {
  let generation = 0;
  let waitTimer = null;
  let flashTimer = null;
  let observer = null;
  let host = null;
  let setNames = [];
  const resolveDoc = () => doc || globalThis.document || null;
  const resolveWin = () => win || globalThis.window || null;
  const registry = () => {
    const w = resolveWin();
    return (w?.CSS ?? globalThis.CSS)?.highlights ?? null;
  };
  const highlightCtor = () => {
    const ctor = resolveWin()?.Highlight ?? globalThis.Highlight;
    return typeof ctor === "function" ? ctor : null;
  };
  function stopWaiting() {
    if (waitTimer !== null) {
      clearTimer(waitTimer);
      waitTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }
  function clearFlash() {
    if (flashTimer !== null) {
      clearTimer(flashTimer);
      flashTimer = null;
    }
    if (host) {
      host.classList?.remove?.(FLASH_HOST_CLASS);
      host = null;
    }
    const highlights = registry();
    if (highlights && typeof highlights.delete === "function") {
      for (const name of setNames) highlights.delete(name);
      if (typeof highlights.keys === "function") {
        for (const name of [...highlights.keys()]) {
          if (typeof name === "string" && name.startsWith(FLASH_PREFIX)) highlights.delete(name);
        }
      }
    }
    setNames = [];
  }
  function clear() {
    generation += 1;
    stopWaiting();
    clearFlash();
  }
  function flash(article, plan, firstEl) {
    const ownerDoc = resolveDoc();
    const highlights = registry();
    const Ctor = highlightCtor();
    if (!ownerDoc || !highlights || !Ctor || typeof ownerDoc.createRange !== "function") return;
    scrollToThird(firstEl, ownerDoc, resolveWin());
    const nodes = [];
    const seenUids = /* @__PURE__ */ new Set();
    for (const uid of plan.evidenceUids) {
      if (seenUids.has(uid)) continue;
      seenUids.add(uid);
      const blockEl = article.querySelector(blockSelector(uid));
      if (blockEl) collectBlockText(blockEl, nodes);
    }
    const matches = findTextMatches(nodes.map(textOf), plan.terms);
    const rangesByColor = /* @__PURE__ */ new Map();
    for (const match of matches) {
      const textNode = nodes[match.node];
      if (!textNode) continue;
      try {
        const range = ownerDoc.createRange();
        range.setStart(textNode, match.start);
        range.setEnd(textNode, match.end);
        const color = match.term % 8;
        if (!rangesByColor.has(color)) rangesByColor.set(color, []);
        rangesByColor.get(color).push(range);
      } catch {
      }
    }
    if (rangesByColor.size === 0) return;
    host = article;
    host.classList?.add?.(FLASH_HOST_CLASS);
    for (const [color, ranges] of rangesByColor) {
      const name = `${FLASH_PREFIX}t${color}`;
      highlights.set(name, new Ctor(...ranges));
      setNames.push(name);
    }
    const myGen = generation;
    flashTimer = setTimer(() => {
      flashTimer = null;
      if (myGen === generation) clearFlash();
    }, FLASH_MS);
  }
  function start(plan) {
    clear();
    const ownerDoc = resolveDoc();
    const highlights = registry();
    if (!ownerDoc || !highlights || !highlightCtor()) return;
    const uids = (plan?.evidenceUids || []).filter((uid) => typeof uid === "string" && uid.length > 0);
    const terms = (plan?.terms || []).filter((term) => typeof term === "string" || isPatternTerm(term));
    if (uids.length === 0 || terms.length === 0) return;
    const normalized = { resultUid: plan.resultUid, evidenceUids: uids, terms };
    const myGen = generation;
    const attempt = () => {
      if (myGen !== generation) return true;
      const article = ownerDoc.querySelector(".roam-article");
      if (!article) return false;
      let firstEl = null;
      for (const uid of uids) {
        firstEl = article.querySelector(blockSelector(uid));
        if (firstEl) break;
      }
      if (!firstEl) return false;
      stopWaiting();
      flash(article, normalized, firstEl);
      return true;
    };
    if (attempt()) return;
    const Observer = MutationObserverCtor || resolveWin()?.MutationObserver || globalThis.MutationObserver;
    if (typeof Observer === "function") {
      const target = ownerDoc.querySelector(".roam-article") || ownerDoc.body;
      if (target) {
        observer = new Observer(() => {
          attempt();
        });
        observer.observe(target, { childList: true, subtree: true });
      }
    }
    waitTimer = setTimer(() => {
      waitTimer = null;
      if (myGen === generation) stopWaiting();
    }, REVEAL_WAIT_MS);
  }
  return {
    start,
    clear,
    get active() {
      return waitTimer !== null || flashTimer !== null;
    }
  };
}

// src/roam-data.js
var EDGES_QUERY = "[:find ?c ?p :where [?p :block/children ?c]]";
var REFS_QUERY = "[:find ?r ?x :where [?r :block/refs ?x] [?x :block/string]]";
var PAGE_REFS_QUERY = "[:find ?r ?p :where [?r :block/refs ?p] [?p :node/title]]";
var BLOCK_TERM_QUERY = "[:find ?b :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]";
var BLOCK_TERM_TEXT_QUERY = "[:find ?b ?s ?t :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)] [(get-else $ ?b :edit/time 0) ?t]]";
var PAGE_TERM_TEXT_QUERY = "[:find ?p ?s ?t :in $ ?pat :where [?p :node/title ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)] [(get-else $ ?p :edit/time 0) ?e] [(get-else $ ?p :create/time 0) ?c] [(max ?e ?c) ?t]]";
var PAGE_TITLES_QUERY = "[:find ?p ?title :where [?p :node/title ?title]]";
var PAGE_COUNT_QUERY = "[:find (count ?p) :where [?p :node/title]]";
var REF_BLOCKS_QUERY = "[:find ?b ?t :in $ ?p :where [?b :block/refs ?p] [(get-else $ ?b :edit/time 0) ?t]]";
var UIDS_TO_IDS_QUERY = "[:find ?u ?e :in $ [?u ...] :where [?e :block/uid ?u]]";
var ALL_BLOCK_STRINGS_QUERY = "[:find ?b ?s :where [?b :block/string ?s]]";
var PAGE_TIME_PATTERN = "[:db/id :edit/time :create/time]";
var UID_PATTERN = "[:db/id :block/uid]";
var OPEN_STATE_PATTERN = "[:db/id :block/uid :block/open :node/title]";
var CODE_BLOCKS_PATTERN = "^\\s*```";
var PULL_PATTERN = "[:db/id :block/uid :block/string :node/title :edit/time :create/time {:block/page [:node/title :block/uid]}]";
function isSemanticSearchEnabled(roamApi) {
  const data = roamApi?.data;
  if (!data || typeof data.async?.semanticSearch !== "function") return false;
  const flag = data.semanticSearchEnabled;
  if (typeof flag === "function") {
    try {
      return Boolean(flag.call(data));
    } catch {
      return false;
    }
  }
  return Boolean(flag);
}
function escapeTermPattern(term) {
  if (isPatternTerm(term)) {
    return `(?i)${term.pattern}`;
  }
  return `(?i)${String(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
}
function resolveQueryFn(roamApi) {
  const asyncFastQ = roamApi?.data?.async?.fast?.q;
  if (typeof asyncFastQ === "function") {
    return (query, ...inputs) => asyncFastQ.call(roamApi.data.async.fast, query, ...inputs);
  }
  const syncFastQ = roamApi?.data?.fast?.q;
  if (typeof syncFastQ === "function") {
    return (query, ...inputs) => Promise.resolve(syncFastQ.call(roamApi.data.fast, query, ...inputs));
  }
  throw new Error("Roam fast.q API is unavailable");
}
function resolvePullManyFn(roamApi) {
  const asyncPull = roamApi?.data?.async?.pull_many;
  if (typeof asyncPull === "function") {
    return (pattern, ids) => asyncPull.call(roamApi.data.async, pattern, ids);
  }
  const syncPull = roamApi?.data?.pull_many;
  if (typeof syncPull === "function") {
    return (pattern, ids) => Promise.resolve(syncPull.call(roamApi.data, pattern, ids));
  }
  throw new Error("Roam pull_many API is unavailable");
}
function copyColumnZero(rows) {
  const out = [];
  if (!rows) return out;
  for (let i = 0; i < rows.length; i += 1) {
    out.push(rows[i][0]);
  }
  return out;
}
function splitRows(rows) {
  const ids = [];
  const texts = [];
  const times = [];
  if (rows) {
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      ids.push(row[0]);
      texts.push(row[1]);
      times.push(Number(row[2]) || 0);
    }
  }
  return { ids, texts, times };
}
function createRoamDataAdapter(roamApi, { yieldTurn } = {}) {
  if (!roamApi?.data) {
    throw new TypeError("A roamAlphaAPI object with data methods is required");
  }
  const runQuery = resolveQueryFn(roamApi);
  const runPullMany = resolvePullManyFn(roamApi);
  const pause = yieldTurn || (() => new Promise((resolve) => globalThis.setTimeout(resolve, 0)));
  return {
    async buildIndex() {
      const edgeRows = await runQuery(EDGES_QUERY);
      const parents = /* @__PURE__ */ new Map();
      const hasChild = /* @__PURE__ */ new Set();
      if (edgeRows) {
        for (let i = 0; i < edgeRows.length; i += 1) {
          const row = edgeRows[i];
          parents.set(row[0], row[1]);
          hasChild.add(row[1]);
        }
      }
      await pause();
      const refRows = await runQuery(REFS_QUERY);
      const referrers = /* @__PURE__ */ new Map();
      if (refRows) {
        for (let i = 0; i < refRows.length; i += 1) {
          const row = refRows[i];
          const referrer = row[0];
          const target = row[1];
          let list = referrers.get(target);
          if (!list) {
            list = [];
            referrers.set(target, list);
          }
          list.push(referrer);
        }
      }
      await pause();
      const pageRefRows = await runQuery(PAGE_REFS_QUERY);
      const pageReferrers = /* @__PURE__ */ new Map();
      const overCapPages = /* @__PURE__ */ new Set();
      if (pageRefRows) {
        for (let i = 0; i < pageRefRows.length; i += 1) {
          const row = pageRefRows[i];
          const referrer = row[0];
          const pageId = row[1];
          if (!hasChild.has(pageId) || overCapPages.has(pageId)) continue;
          let list = pageReferrers.get(pageId);
          if (!list) {
            list = [referrer];
            pageReferrers.set(pageId, list);
          } else if (list.length >= LINK_FAN_IN) {
            overCapPages.add(pageId);
            pageReferrers.delete(pageId);
          } else {
            list.push(referrer);
          }
        }
      }
      await pause();
      const codeRows = await runQuery(BLOCK_TERM_QUERY, CODE_BLOCKS_PATTERN);
      const codeBlocks = new Set(copyColumnZero(codeRows));
      return { parents, referrers, pageReferrers, codeBlocks };
    },
    async scanTerm(term) {
      const pattern = escapeTermPattern(term);
      const blockRows = await runQuery(BLOCK_TERM_TEXT_QUERY, pattern);
      const blockCols = splitRows(blockRows);
      const pageRows = await runQuery(PAGE_TERM_TEXT_QUERY, pattern);
      const pageCols = splitRows(pageRows);
      return {
        blocks: blockCols.ids,
        blockTexts: blockCols.texts,
        blockTimes: blockCols.times,
        pages: pageCols.ids,
        pageTexts: pageCols.texts,
        pageTimes: pageCols.times
      };
    },
    // Blocks that reference page `pageId`, plus the page itself as a page hit.
    async scanRefs(pageId) {
      const rows = await runQuery(REF_BLOCKS_QUERY, pageId);
      const blocks = [];
      const blockTimes = [];
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          blocks.push(rows[i][0]);
          blockTimes.push(Number(rows[i][1]) || 0);
        }
      }
      let pageTime = 0;
      const pulled = await runPullMany(PAGE_TIME_PATTERN, [pageId]);
      const raw = pulled?.[0];
      if (raw) {
        pageTime = Math.max(Number(raw[":edit/time"]) || 0, Number(raw[":create/time"]) || 0);
      }
      return { blocks, blockTimes, pages: [pageId], pageTimes: [pageTime] };
    },
    async pageTitles() {
      const rows = await runQuery(PAGE_TITLES_QUERY);
      const exact = /* @__PURE__ */ new Map();
      const seenLower = /* @__PURE__ */ new Map();
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          const id = rows[i][0];
          const title = rows[i][1];
          if (typeof title !== "string") continue;
          exact.set(title, id);
          const lower2 = title.toLowerCase();
          seenLower.set(lower2, seenLower.has(lower2) ? null : id);
        }
      }
      const lower = /* @__PURE__ */ new Map();
      for (const [key, id] of seenLower) {
        if (id !== null) lower.set(key, id);
      }
      return { exact, lower };
    },
    async pageCount() {
      const rows = await runQuery(PAGE_COUNT_QUERY);
      return Number(rows?.[0]?.[0]) || 0;
    },
    async allBlockStrings() {
      const rows = await runQuery(ALL_BLOCK_STRINGS_QUERY);
      const out = [];
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          if (typeof rows[i][1] === "string") out.push(rows[i][1]);
        }
      }
      return out;
    },
    async uidsToIds(uids) {
      const map = /* @__PURE__ */ new Map();
      const unique = [...new Set((uids || []).filter((u) => typeof u === "string" && u.length > 0))];
      if (unique.length === 0) return map;
      const rows = await runQuery(UIDS_TO_IDS_QUERY, unique);
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) map.set(rows[i][0], rows[i][1]);
      }
      return map;
    },
    async pullOpenState(ids) {
      const map = /* @__PURE__ */ new Map();
      const unique = [...new Set(ids || [])];
      if (unique.length === 0) return map;
      const pulled = await runPullMany(OPEN_STATE_PATTERN, unique);
      if (!pulled) return map;
      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        if (!raw) continue;
        const id = raw[":db/id"] ?? unique[i];
        map.set(id, {
          id,
          uid: raw[":block/uid"],
          open: raw[":block/open"],
          isPage: typeof raw[":node/title"] === "string"
        });
      }
      return map;
    },
    // Map of node id to uid for the given ids (saved-search refresh pulls nothing else).
    async pullUids(ids) {
      const map = /* @__PURE__ */ new Map();
      const unique = [...new Set(ids || [])];
      if (unique.length === 0) return map;
      const pulled = await runPullMany(UID_PATTERN, unique);
      if (!pulled) return map;
      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        const uid = raw?.[":block/uid"];
        if (typeof uid !== "string" || uid.length === 0) continue;
        map.set(raw[":db/id"] ?? unique[i], uid);
      }
      return map;
    },
    async expandBlock(uid) {
      const block = roamApi.data?.block;
      if (typeof block?.update !== "function") return false;
      try {
        await block.update({ block: { uid, open: true } });
        return true;
      } catch {
        return false;
      }
    },
    async pullNodes(ids) {
      const unique = [...new Set(ids)];
      const map = /* @__PURE__ */ new Map();
      if (unique.length === 0) return map;
      const pulled = await runPullMany(PULL_PATTERN, unique);
      if (!pulled) return map;
      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        if (!raw) continue;
        const rawUid = raw[":block/uid"];
        if (typeof rawUid !== "string" || rawUid.trim().length === 0) continue;
        const title = raw[":node/title"];
        const str = raw[":block/string"];
        const hasTitle = typeof title === "string";
        const hasString = typeof str === "string";
        if (!hasTitle && !hasString) continue;
        const id = raw[":db/id"] ?? unique[i];
        const isPage = hasTitle;
        const pageObj = raw[":block/page"];
        const time = Math.max(Number(raw[":edit/time"]) || 0, Number(raw[":create/time"]) || 0);
        map.set(id, {
          id,
          uid: rawUid,
          isPage,
          text: isPage ? title : str,
          pageTitle: isPage ? title : String(pageObj?.[":node/title"] ?? ""),
          pageUid: isPage ? rawUid : String(pageObj?.[":block/uid"] ?? ""),
          time
        });
      }
      return map;
    },
    semanticSearchEnabled() {
      return isSemanticSearchEnabled(roamApi);
    },
    async semanticSearch(searchStr, { k = 25 } = {}) {
      if (!isSemanticSearchEnabled(roamApi)) {
        return { available: false, hits: [] };
      }
      const query = String(searchStr ?? "").trim();
      if (query.length === 0) {
        return { available: true, hits: [] };
      }
      try {
        const raw = await roamApi.data.async.semanticSearch({ "search-str": query, k });
        return { available: true, hits: Array.isArray(raw) ? raw : [] };
      } catch {
        return { available: false, hits: [] };
      }
    }
  };
}

// src/preview.js
var PREVIEW_DELAY_MS = 150;
var MAX_EXTRA_MOUNTS = 2;
var PREVIEW_HIGHLIGHT_NAME = /^strata-(?:t\d+|current)$/;
function clearChildren(el) {
  if (!el) return;
  if (typeof el.replaceChildren === "function") {
    el.replaceChildren();
    return;
  }
  while (el.firstChild) el.firstChild.remove();
}
function appendChild(parent, child) {
  if (typeof parent.append === "function") {
    parent.append(child);
  } else if (typeof parent.appendChild === "function") {
    parent.appendChild(child);
  }
}
function collectTextNodes(root, out = []) {
  if (!root) return out;
  if (root.nodeType === 3) {
    const text = typeof root.data === "string" ? root.data : String(root.textContent ?? "");
    if (text.length > 0) out.push(root);
    return out;
  }
  const kids = root.childNodes || root.children;
  if (!kids) return out;
  for (let i = 0; i < kids.length; i += 1) {
    collectTextNodes(kids[i], out);
  }
  return out;
}
function getNodeText(node) {
  return typeof node.data === "string" ? node.data : String(node.textContent ?? "");
}
function buildMatchedTermKeys(matches, terms) {
  const keys = /* @__PURE__ */ new Set();
  for (let i = 0; i < matches.length; i += 1) {
    const key = termKey(terms[matches[i].term]);
    if (key) keys.add(key);
  }
  return keys;
}
function isTermPresentIn(term, texts, matchedKeys) {
  const key = termKey(term);
  if (!key) return true;
  if (matchedKeys.has(key)) return true;
  return findTextMatches(texts, [term], 1).length > 0;
}
function scrollRangeIntoView(scrollEl, range) {
  if (!scrollEl || !range) return;
  if (typeof range.getBoundingClientRect !== "function") return;
  if (typeof scrollEl.getBoundingClientRect !== "function") return;
  const rangeRect = range.getBoundingClientRect();
  const wrapRect = scrollEl.getBoundingClientRect();
  if (!rangeRect || !wrapRect) return;
  const currentTop = Number(scrollEl.scrollTop) || 0;
  const viewHeight = Number(scrollEl.clientHeight) || Number(wrapRect.height) || 0;
  const rangeOffset = rangeRect.top - wrapRect.top + currentTop;
  scrollEl.scrollTop = Math.max(0, Math.round(rangeOffset - viewHeight / 3));
}
function createPreviewController({
  roamApi,
  mountEl,
  scrollEl = null,
  counterEl = null,
  previewEl = null,
  delayMs = PREVIEW_DELAY_MS,
  doc = null,
  win = null
}) {
  let timerId = null;
  let mountedUid = null;
  let mountedTermsKey = "";
  let mountedHost = null;
  let mountedResult = null;
  let mountedTerms = [];
  let mainRenderSettled = false;
  let didInitialScroll = false;
  let extraHosts = [];
  let mountedExtraUids = /* @__PURE__ */ new Set();
  let pendingUid = null;
  let pendingTermsKey = "";
  let generation = 0;
  let destroyed = false;
  let observer = null;
  let rafId = null;
  let rafUsesTimeout = false;
  let findings = [];
  let currentIndex = -1;
  if (mountEl) {
    mountEl.inert = true;
    mountEl.setAttribute?.("inert", "");
  }
  function resolveDoc() {
    return doc || mountEl?.ownerDocument || globalThis.document || null;
  }
  function resolveWin() {
    return win || globalThis.window || globalThis;
  }
  function getHighlightsRegistry() {
    const w = resolveWin();
    const cssObj = w?.CSS ?? globalThis.CSS;
    return cssObj?.highlights ?? null;
  }
  function getHighlightCtor() {
    const w = resolveWin();
    const ctor = w?.Highlight ?? globalThis.Highlight;
    return typeof ctor === "function" ? ctor : null;
  }
  function createElement(tag) {
    const ownerDoc = resolveDoc();
    if (!ownerDoc || typeof ownerDoc.createElement !== "function") return null;
    return ownerDoc.createElement(tag);
  }
  function updateCounter() {
    if (!counterEl) return;
    if (findings.length === 0 || currentIndex < 0) {
      counterEl.textContent = "";
      counterEl.className = "strata-preview-counter strata-preview-counter-hidden";
      return;
    }
    counterEl.className = "strata-preview-counter";
    counterEl.textContent = `${currentIndex + 1} / ${findings.length}`;
  }
  function deleteStrataHighlights() {
    const highlights = getHighlightsRegistry();
    if (!highlights || typeof highlights.keys !== "function" || typeof highlights.delete !== "function") {
      return;
    }
    const toDelete = [];
    for (const name of highlights.keys()) {
      if (typeof name === "string" && PREVIEW_HIGHLIGHT_NAME.test(name)) {
        toDelete.push(name);
      }
    }
    for (const name of toDelete) {
      highlights.delete(name);
    }
  }
  function clearHighlights() {
    findings = [];
    currentIndex = -1;
    updateCounter();
    deleteStrataHighlights();
  }
  function cancelScheduledRefresh() {
    if (rafId === null) return;
    const id = rafId;
    rafId = null;
    if (rafUsesTimeout) {
      globalThis.clearTimeout(id);
    } else {
      const w = resolveWin();
      const cancelFn = w?.cancelAnimationFrame ?? globalThis.cancelAnimationFrame;
      if (typeof cancelFn === "function") cancelFn.call(w, id);
    }
  }
  function disconnectObserver() {
    if (!observer) return;
    try {
      observer.disconnect();
    } catch {
    }
    observer = null;
  }
  function unmountHost(host) {
    if (!host) return;
    try {
      const res = roamApi?.ui?.components?.unmountNode?.({ el: host });
      if (res && typeof res.catch === "function") res.catch(() => {
      });
    } catch {
    }
    try {
      host.remove?.();
    } catch {
    }
  }
  function unmountCurrent() {
    cancelScheduledRefresh();
    disconnectObserver();
    clearHighlights();
    const host = mountedHost;
    mountedHost = null;
    mountedUid = null;
    mountedTermsKey = "";
    mountedResult = null;
    mountedTerms = [];
    mainRenderSettled = false;
    didInitialScroll = false;
    const extras = extraHosts;
    extraHosts = [];
    mountedExtraUids = /* @__PURE__ */ new Set();
    if (host) unmountHost(host);
    for (const entry of extras) {
      entry.dropped = true;
      unmountHost(entry.host);
      try {
        entry.wrapper?.remove?.();
      } catch {
      }
    }
    clearChildren(mountEl);
    if (scrollEl) {
      scrollEl.scrollTop = 0;
    }
  }
  function cancelTimer() {
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
      timerId = null;
    }
    pendingUid = null;
    pendingTermsKey = "";
  }
  function applyCurrentHighlight({ scroll }) {
    const highlights = getHighlightsRegistry();
    const HighlightCtor = getHighlightCtor();
    if (!highlights || !HighlightCtor || currentIndex < 0 || currentIndex >= findings.length) {
      highlights?.delete?.("strata-current");
      updateCounter();
      return;
    }
    const active = findings[currentIndex];
    const currentHl = new HighlightCtor(active.range);
    try {
      currentHl.priority = 1;
    } catch {
    }
    highlights.set("strata-current", currentHl);
    const highlightTarget = previewEl || scrollEl;
    highlightTarget?.style?.setProperty?.("--strata-current-bg", `var(--strata-cur-${active.term % 8})`);
    updateCounter();
    if (scroll) {
      scrollRangeIntoView(scrollEl, active.range);
    }
  }
  function dropExtraEntry(entry) {
    entry.dropped = true;
    const idx = extraHosts.indexOf(entry);
    if (idx !== -1) extraHosts.splice(idx, 1);
    mountedExtraUids.delete(entry.uid);
    unmountHost(entry.host);
    try {
      entry.wrapper?.remove?.();
    } catch {
    }
  }
  function mountExtraEvidence(ev, myGen) {
    const components = roamApi?.ui?.components;
    if (!components || typeof components.renderBlock !== "function") return false;
    const wrapper = createElement("div");
    const label = createElement("div");
    const extraHost = createElement("div");
    if (!wrapper || !label || !extraHost) return false;
    wrapper.className = "strata-preview-extra";
    label.className = "strata-preview-extra-label";
    label.textContent = ev.viaPageLink ? "on a linked page" : ev.viaRef ? "in a referenced block" : "also under it";
    extraHost.className = "strata-preview-extra-host";
    appendChild(wrapper, label);
    appendChild(wrapper, extraHost);
    appendChild(mountEl, wrapper);
    const entry = {
      uid: ev.uid,
      host: extraHost,
      wrapper,
      terms: Array.isArray(ev.terms) ? [...ev.terms] : [],
      dropped: false
    };
    mountedExtraUids.add(ev.uid);
    extraHosts.push(entry);
    let syncSettled = false;
    try {
      const renderPromise = components.renderBlock({
        uid: ev.uid,
        el: extraHost,
        "open?": true,
        "zoom-path?": true
      });
      if (renderPromise && typeof renderPromise.then === "function") {
        renderPromise.then(() => {
          if (destroyed || myGen !== generation || entry.dropped) {
            unmountHost(extraHost);
            wrapper.remove?.();
            return;
          }
          refreshHighlights(myGen, { checkExtras: false });
        }, () => {
          if (!entry.dropped) dropExtraEntry(entry);
        }).catch(() => {
        });
      } else {
        syncSettled = true;
      }
    } catch {
      if (!entry.dropped) dropExtraEntry(entry);
    }
    return syncSettled;
  }
  function maybeMountMissingEvidence(texts, matches, myGen) {
    if (!mountedResult || mountedResult.isPage) return false;
    if (mountedTerms.length === 0 || extraHosts.length >= MAX_EXTRA_MOUNTS) return false;
    const evidenceList = mountedResult.evidence;
    if (!Array.isArray(evidenceList) || evidenceList.length === 0) return false;
    const matchedTermIndices = /* @__PURE__ */ new Set();
    for (let i = 0; i < matches.length; i += 1) {
      matchedTermIndices.add(matches[i].term);
    }
    let mountedSync = false;
    for (let i = 0; i < mountedTerms.length; i += 1) {
      if (extraHosts.length >= MAX_EXTRA_MOUNTS) break;
      if (matchedTermIndices.has(i)) continue;
      const term = mountedTerms[i];
      const key = termKey(term);
      if (!key) continue;
      if (findTextMatches(texts, [term], 1).length > 0) continue;
      const ev = evidenceList.find(
        (item) => item?.uid && item.uid !== mountedResult.uid && !mountedExtraUids.has(item.uid) && Array.isArray(item.terms) && item.terms.some((t) => termKey(t) === key)
      );
      if (!ev) continue;
      if (mountExtraEvidence(ev, myGen)) {
        mountedSync = true;
      }
    }
    return mountedSync;
  }
  function refreshHighlights(myGen, { checkExtras = false } = {}) {
    if (destroyed || myGen !== generation || !mountedHost) return;
    const mainNodes = [];
    collectTextNodes(mountedHost, mainNodes);
    const mainTexts = mainNodes.map(getNodeText);
    const mainMatches = findTextMatches(mainTexts, mountedTerms);
    if (extraHosts.length > 0) {
      const mainMatchedKeys = buildMatchedTermKeys(mainMatches, mountedTerms);
      for (let i = extraHosts.length - 1; i >= 0; i -= 1) {
        const entry = extraHosts[i];
        if (entry.terms.length > 0 && entry.terms.every((term) => isTermPresentIn(term, mainTexts, mainMatchedKeys))) {
          dropExtraEntry(entry);
        }
      }
    }
    const collectAll = () => {
      if (extraHosts.length === 0) {
        return { nodes: mainNodes, texts: mainTexts, matches: mainMatches };
      }
      const nodes2 = [...mainNodes];
      for (let i = 0; i < extraHosts.length; i += 1) {
        collectTextNodes(extraHosts[i].host, nodes2);
      }
      const texts2 = nodes2.map(getNodeText);
      const matches2 = findTextMatches(texts2, mountedTerms);
      return { nodes: nodes2, texts: texts2, matches: matches2 };
    };
    let { nodes, texts, matches } = collectAll();
    if (checkExtras && maybeMountMissingEvidence(texts, matches, myGen)) {
      ({ nodes, texts, matches } = collectAll());
    }
    deleteStrataHighlights();
    const highlights = getHighlightsRegistry();
    const HighlightCtor = getHighlightCtor();
    const ownerDoc = resolveDoc();
    if (!highlights || !HighlightCtor || !ownerDoc || typeof ownerDoc.createRange !== "function") {
      findings = [];
      currentIndex = -1;
      updateCounter();
      return;
    }
    const rangesByTerm = /* @__PURE__ */ new Map();
    const nextFindings = [];
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      const textNode = nodes[m.node];
      if (!textNode) continue;
      try {
        const range = ownerDoc.createRange();
        range.setStart(textNode, m.start);
        range.setEnd(textNode, m.end);
        const bucketIdx = m.term % 8;
        let list = rangesByTerm.get(bucketIdx);
        if (!list) {
          list = [];
          rangesByTerm.set(bucketIdx, list);
        }
        list.push(range);
        nextFindings.push({ range, term: m.term });
      } catch {
      }
    }
    for (const [termIdx, ranges] of rangesByTerm) {
      if (ranges.length > 0) {
        highlights.set(`strata-t${termIdx}`, new HighlightCtor(...ranges));
      }
    }
    findings = nextFindings;
    if (findings.length === 0) {
      currentIndex = -1;
      updateCounter();
      return;
    }
    if (!didInitialScroll) {
      didInitialScroll = true;
      currentIndex = 0;
      applyCurrentHighlight({ scroll: true });
    } else {
      currentIndex = Math.max(0, Math.min(findings.length - 1, currentIndex < 0 ? 0 : currentIndex));
      applyCurrentHighlight({ scroll: false });
    }
  }
  function scheduleRefresh(myGen) {
    if (destroyed || myGen !== generation || rafId !== null) return;
    const w = resolveWin();
    const rafFn = w?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
    const run = () => {
      rafId = null;
      refreshHighlights(myGen, { checkExtras: mainRenderSettled });
    };
    if (typeof rafFn === "function") {
      rafUsesTimeout = false;
      rafId = rafFn.call(w, run);
    } else {
      rafUsesTimeout = true;
      rafId = globalThis.setTimeout(run, 0);
    }
  }
  function startObserver(myGen) {
    disconnectObserver();
    const w = resolveWin();
    const ObserverCtor = w?.MutationObserver ?? globalThis.MutationObserver;
    if (typeof ObserverCtor !== "function" || !mountEl) return;
    observer = new ObserverCtor(() => {
      scheduleRefresh(myGen);
    });
    observer.observe(mountEl, { childList: true, subtree: true, characterData: true });
  }
  function clear() {
    generation += 1;
    cancelTimer();
    unmountCurrent();
  }
  function show(result, terms = []) {
    if (destroyed || !mountEl) return;
    if (!result || !result.uid) {
      clear();
      return;
    }
    const nextTerms = Array.isArray(terms) ? [...terms] : [];
    const nextTermsKey = nextTerms.map(termKey).join("\0");
    if (result.uid === mountedUid && nextTermsKey === mountedTermsKey && timerId === null) return;
    if (result.uid === pendingUid && nextTermsKey === pendingTermsKey) return;
    cancelTimer();
    pendingUid = result.uid;
    pendingTermsKey = nextTermsKey;
    const myGen = ++generation;
    timerId = globalThis.setTimeout(() => {
      timerId = null;
      pendingUid = null;
      pendingTermsKey = "";
      if (destroyed || myGen !== generation) return;
      unmountCurrent();
      const components = roamApi?.ui?.components;
      if (!components) return;
      const host = createElement("div");
      if (!host) return;
      appendChild(mountEl, host);
      mountedUid = result.uid;
      mountedTermsKey = nextTermsKey;
      mountedHost = host;
      mountedResult = result;
      mountedTerms = nextTerms;
      mainRenderSettled = false;
      didInitialScroll = false;
      startObserver(myGen);
      try {
        const renderPromise = result.isPage ? components.renderPage({ uid: result.uid, el: host, "hide-mentions?": true }) : components.renderBlock({
          uid: result.uid,
          el: host,
          "open?": true,
          "zoom-path?": true
        });
        if (renderPromise && typeof renderPromise.then === "function") {
          renderPromise.then(() => {
            if (destroyed || myGen !== generation) {
              if (mountedHost === host) {
                unmountCurrent();
              } else {
                unmountHost(host);
              }
              return;
            }
            mainRenderSettled = true;
            refreshHighlights(myGen, { checkExtras: true });
          }, () => {
            if (mountedHost === host) {
              unmountCurrent();
            } else {
              unmountHost(host);
            }
          }).catch(() => {
          });
        } else {
          mainRenderSettled = true;
          refreshHighlights(myGen, { checkExtras: true });
        }
      } catch {
        if (mountedHost === host) {
          unmountCurrent();
        } else {
          unmountHost(host);
        }
      }
    }, delayMs);
  }
  function stepFinding(delta) {
    if (destroyed || findings.length === 0) return false;
    didInitialScroll = true;
    currentIndex = (currentIndex + delta + findings.length) % findings.length;
    applyCurrentHighlight({ scroll: true });
    return true;
  }
  function nextFinding() {
    return stepFinding(1);
  }
  function prevFinding() {
    return stepFinding(-1);
  }
  function destroy() {
    destroyed = true;
    clear();
  }
  return { show, clear, nextFinding, prevFinding, destroy };
}

// src/saved.js
var RECENT_MAX = 8;
var PINNED_MAX = 10;
var SEEN_MAX = 50;
var SAVED_SETTING = "saved-searches";
function recentKey(graphName) {
  return `strata:recent:${graphName}`;
}
function finiteNumber2(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}
function cleanQuery(value) {
  return typeof value === "string" ? value.trim() : "";
}
function cleanUids(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const uid of value) {
    if (typeof uid !== "string" || uid.length === 0 || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
    if (out.length >= SEEN_MAX) break;
  }
  return out;
}
function loadRecent(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of parsed) {
      const query = cleanQuery(item?.query);
      if (!query || seen.has(query)) continue;
      seen.add(query);
      out.push({ query, total: finiteNumber2(item.total, null), at: finiteNumber2(item.at, 0) });
      if (out.length >= RECENT_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}
function recordRecent(storage, key, { query, total, at }) {
  const clean = cleanQuery(query);
  const current = loadRecent(storage, key);
  if (!clean) return current;
  const next = [
    { query: clean, total: finiteNumber2(total, null), at: finiteNumber2(at, 0) },
    ...current.filter((item) => item.query !== clean)
  ].slice(0, RECENT_MAX);
  try {
    storage?.setItem?.(key, JSON.stringify(next));
  } catch {
  }
  return next;
}
function canPin(settings) {
  return Boolean(settings) && settings.canSet !== false && typeof settings.set === "function";
}
function loadPinned(settings) {
  let raw = null;
  try {
    raw = settings?.get?.(SAVED_SETTING);
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    const query = cleanQuery(item?.query);
    if (!query || seen.has(query)) continue;
    seen.add(query);
    out.push({
      query,
      pinnedAt: finiteNumber2(item.pinnedAt, 0),
      seenUids: cleanUids(item.seenUids),
      total: finiteNumber2(item.total, 0),
      lastOpenedAt: finiteNumber2(item.lastOpenedAt, 0)
    });
    if (out.length >= PINNED_MAX) break;
  }
  return out;
}
async function savePinned(settings, list) {
  if (!canPin(settings)) return false;
  try {
    await settings.set(SAVED_SETTING, list);
    return true;
  } catch {
    return false;
  }
}
function pinSearch(list, { query, uids, total, now }) {
  const clean = cleanQuery(query);
  if (!clean) return { list, status: "exists" };
  if (list.some((item) => item.query === clean)) return { list, status: "exists" };
  if (list.length >= PINNED_MAX) return { list, status: "full" };
  const entry = {
    query: clean,
    pinnedAt: now,
    seenUids: cleanUids(uids),
    total: finiteNumber2(total, 0),
    lastOpenedAt: now
  };
  return { list: [...list, entry], status: "pinned" };
}
function unpinSearch(list, query) {
  return list.filter((item) => item.query !== query);
}
function markPinnedOpened(list, query, { uids, total, now }) {
  let changed = false;
  const next = list.map((item) => {
    if (item.query !== query) return item;
    changed = true;
    return { ...item, seenUids: cleanUids(uids), total: finiteNumber2(total, item.total), lastOpenedAt: now };
  });
  return changed ? next : list;
}
function countNew(entry, uids) {
  const seen = new Set(entry?.seenUids || []);
  let count = 0;
  for (const uid of (uids || []).slice(0, SEEN_MAX)) {
    if (!seen.has(uid)) count += 1;
  }
  return count;
}
function buildSavedRows(pinned, recent) {
  const rows = [];
  for (const item of pinned) {
    rows.push({
      kind: "pinned",
      query: item.query,
      total: item.total,
      newCount: null,
      seenUids: item.seenUids
    });
  }
  for (const item of recent) {
    rows.push({ kind: "recent", query: item.query, total: item.total, newCount: null, seenUids: [] });
  }
  return rows;
}
function formatSavedMeta(row) {
  const parts = [];
  if (Number.isFinite(row.total)) parts.push(`${row.total} ${row.total === 1 ? "result" : "results"}`);
  if (row.kind === "pinned" && Number.isFinite(row.newCount)) parts.push(`${row.newCount} new`);
  return parts.join(" · ");
}

// src/ui.js
var DEBOUNCE_MS = 200;
var MEANING_DELAY_MS = 600;
var REFRESH_DELAY_MS = 450;
var FLASH_STATUS_MS = 1500;
var PAGE_JUMP = 8;
var MAX_EVIDENCE_LINES = 3;
var TOP_STRATA_LIMIT = 10;
var MEANING_INITIAL_LIMIT = 10;
var NEAR_FIRST_TOP_LIMIT = 5;
var MEANING_WEAK_INITIAL_LIMIT = 5;
var MEANING_K2 = 25;
var PLACEHOLDER = "Words in a block or in the blocks under it";
var HINT_TEXT = '"phrase"  ·  -exclude  ·  [[page]]  ·  in:[[page]]  ·  ↵ open  ·  ⇧↵ sidebar  ·  ⌥↵ copy ref  ·  ⌥↓ next match  ·  ⌥P pin';
function insertAfter(parent, node, refEl) {
  if (refEl && typeof refEl.after === "function") {
    refEl.after(node);
    return;
  }
  if (refEl && typeof parent.insertBefore === "function") {
    parent.insertBefore(node, refEl.nextSibling ?? null);
    return;
  }
  if (refEl && Array.isArray(parent.children)) {
    const idx = parent.children.indexOf(refEl);
    if (idx !== -1) {
      node.parent = parent;
      parent.children.splice(idx + 1, 0, node);
      return;
    }
  }
  parent.append(node);
}
function insertBeforeNode(parent, node, refEl) {
  if (refEl && typeof parent.insertBefore === "function") {
    parent.insertBefore(node, refEl);
    return;
  }
  if (refEl && Array.isArray(parent.children)) {
    const idx = parent.children.indexOf(refEl);
    if (idx !== -1) {
      node.parent = parent;
      parent.children.splice(idx, 0, node);
      return;
    }
  }
  parent.append(node);
}
function isTransparent(color) {
  return !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";
}
function sampleHostColors(doc, win) {
  let bg = "";
  let fg = "";
  try {
    const bodyStyle = win.getComputedStyle(doc.body);
    bg = bodyStyle.backgroundColor;
    fg = bodyStyle.color;
    if (isTransparent(bg) && doc.documentElement) {
      bg = win.getComputedStyle(doc.documentElement).backgroundColor;
    }
  } catch {
  }
  return {
    bg: isTransparent(bg) ? "#ffffff" : bg,
    fg: isTransparent(fg) ? "#182026" : fg
  };
}
function appendHighlighted(doc, container, text, terms) {
  const segments = highlightSegments(text, terms);
  for (const seg of segments) {
    if (seg.match) {
      const span = doc.createElement("span");
      span.className = `strata-mark strata-t${seg.term % 8}`;
      span.textContent = seg.text;
      container.append(span);
    } else {
      container.append(doc.createTextNode(seg.text));
    }
  }
}
async function copyText(doc, win, text, isClosed) {
  if (win?.navigator?.clipboard?.writeText) {
    try {
      await win.navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }
  if (isClosed?.()) return false;
  let area = null;
  try {
    area = doc.createElement("textarea");
    area.value = text;
    area.className = "strata-clipboard";
    doc.body.append(area);
    area.select();
    return typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    area?.remove();
  }
}
function openTarget(roamApi, target, sidebar) {
  if (!roamApi?.ui || !target?.uid) return;
  if (sidebar) {
    const type = target.isPage ? "outline" : "block";
    Promise.resolve(
      roamApi.ui.rightSidebar?.addWindow?.({
        window: { type, "block-uid": target.uid }
      })
    ).catch(() => {
    });
    return;
  }
  if (target.isPage) {
    Promise.resolve(
      roamApi.ui.mainWindow?.openPage?.({ page: { uid: target.uid } })
    ).catch(() => {
    });
  } else {
    Promise.resolve(
      roamApi.ui.mainWindow?.openBlock?.({ block: { uid: target.uid } })
    ).catch(() => {
    });
  }
}
function createSearchWindow({
  doc = globalThis.document,
  win = globalThis.window,
  roamApi,
  searchSession,
  getSettings,
  onClose,
  storage = null,
  settingsApi = null,
  graphName = "",
  reveal = null,
  searchLogger = null,
  meaningDelayMs = MEANING_DELAY_MS
}) {
  const settings = getSettings();
  const recentStorageKey = recentKey(graphName);
  const opensStorageKey = frecencyKey(graphName);
  const logger = searchLogger || createSearchLogger({
    storage,
    key: logKey(graphName),
    isEnabled: () => Boolean(getSettings().searchLog)
  });
  const dialog = doc.createElement("dialog");
  dialog.className = "strata-root";
  dialog.setAttribute("aria-label", "Strata search");
  const { bg, fg } = sampleHostColors(doc, win);
  dialog.style.setProperty("--strata-bg", bg);
  dialog.style.setProperty("--strata-fg", fg);
  const shell = doc.createElement("div");
  shell.className = "strata-shell";
  const header = doc.createElement("div");
  header.className = "strata-header";
  const input = doc.createElement("input");
  input.type = "search";
  input.className = "strata-input";
  input.placeholder = PLACEHOLDER;
  input.autocomplete = "off";
  input.spellcheck = false;
  const statusEl = doc.createElement("div");
  statusEl.className = "strata-hint";
  statusEl.textContent = HINT_TEXT;
  header.append(input, statusEl);
  const body = doc.createElement("div");
  body.className = settings.preview ? "strata-body" : "strata-body-no-preview";
  const listEl = doc.createElement("div");
  listEl.className = "strata-list";
  listEl.setAttribute("role", "listbox");
  const previewWrap = doc.createElement("div");
  previewWrap.className = settings.preview ? "strata-preview" : "strata-preview-hidden";
  const previewCounter = doc.createElement("div");
  previewCounter.className = "strata-preview-counter strata-preview-counter-hidden";
  const previewScroll = doc.createElement("div");
  previewScroll.className = "strata-preview-scroll";
  const previewMount = doc.createElement("div");
  previewMount.className = "strata-preview-mount";
  previewMount.inert = true;
  previewMount.setAttribute("inert", "");
  previewScroll.append(previewMount);
  previewWrap.append(previewCounter, previewScroll);
  body.append(listEl, previewWrap);
  shell.append(header, body);
  dialog.append(shell);
  const preview = settings.preview ? createPreviewController({
    roamApi,
    mountEl: previewMount,
    scrollEl: previewScroll,
    counterEl: previewCounter,
    previewEl: previewWrap,
    doc,
    win
  }) : null;
  let closed = false;
  let debounceTimer = null;
  let copyTimer = null;
  let inFlight = false;
  let searchRunId = 0;
  let loadingMore = false;
  let likelyResults = [];
  let likelyRowElements = [];
  let results = [];
  let rowElements = [];
  let groupResults = [];
  let groupRowElements = [];
  let firstGroupEl = null;
  let meaningAll = [];
  let meaningResults = [];
  let meaningRowElements = [];
  let meaningSectionEl = null;
  let meaningMoreRowEl = null;
  let isWeakSearch = false;
  let nearFirst = false;
  let selectableItems = [];
  let selectableByEl = /* @__PURE__ */ new Map();
  let meaningTimer = null;
  let meaningToken = 0;
  let meaningOffNoted = false;
  let lastInputAt = 0;
  let emptyMessageEl = null;
  let activeTerms = [];
  let activeLevels = settings.levels ?? 4;
  let scoreDetailOpen = false;
  let scoreDetailEl = null;
  let scoreDetailRowEl = null;
  let hasMore = false;
  let loadMoreFn = null;
  let moreRowEl = null;
  let formsHeadingShown = false;
  let linksHeadingShown = false;
  let selectedIndex = -1;
  let statusState = { kind: "hint", text: HINT_TEXT };
  let mode = "results";
  let savedRows = [];
  let lastRendered = null;
  let pendingPinnedOpen = null;
  let suggestionItems = [];
  let autoApplied = null;
  let suppressAutoFix = false;
  let refreshTimer = null;
  let refreshToken = 0;
  let opening = false;
  function clearDebounce() {
    if (debounceTimer !== null) {
      globalThis.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }
  function clearCopyTimer() {
    if (copyTimer !== null) {
      globalThis.clearTimeout(copyTimer);
      copyTimer = null;
    }
  }
  function cancelRefresh() {
    if (refreshTimer !== null) {
      globalThis.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    refreshToken += 1;
  }
  function cancelMeaning() {
    if (meaningTimer !== null) {
      globalThis.clearTimeout(meaningTimer);
      meaningTimer = null;
    }
    meaningToken += 1;
  }
  function clearMeaningState() {
    cancelMeaning();
    if (meaningSectionEl) {
      meaningSectionEl.remove();
      meaningSectionEl = null;
    }
    meaningAll = [];
    meaningResults = [];
    meaningRowElements = [];
    meaningMoreRowEl = null;
  }
  function renderStatus() {
    statusEl.replaceChildren();
    if (statusState.kind === "hint") {
      statusEl.className = "strata-hint";
      statusEl.textContent = statusState.text;
      return;
    }
    if (statusState.kind === "text") {
      statusEl.className = "strata-status";
      statusEl.textContent = statusState.text;
      return;
    }
    statusEl.className = "strata-status";
    statusEl.textContent = "";
    const {
      legend,
      exclude,
      scopes,
      windowLabel,
      hidden,
      ignored,
      total,
      formTotal,
      linkTotal,
      meaningTotal,
      meaningOff,
      closest,
      groupCount,
      suggestions,
      autoApplied: applied
    } = statusState;
    let hasLead = false;
    if (applied && applied.items.length > 0) {
      hasLead = true;
      statusEl.append(doc.createTextNode("Showing results for "));
      for (let i = 0; i < applied.items.length; i += 1) {
        if (i > 0) statusEl.append(doc.createTextNode(" "));
        const item = applied.items[i];
        const span = doc.createElement("span");
        const colorIdx = typeof item.index === "number" && item.index >= 0 ? item.index : i;
        span.className = `strata-mark strata-t${colorIdx % 8}`;
        span.textContent = item.suggestion;
        statusEl.append(span);
      }
      statusEl.append(doc.createTextNode(" · "));
      const revert = doc.createElement("span");
      revert.className = "strata-revert";
      revert.setAttribute("title", "Shift+Tab or click to search as typed");
      const typedWords = applied.items.map((item) => item.term).join(" ");
      revert.textContent = `search "${typedWords}" as typed`;
      revert.addEventListener("click", (event) => {
        event.stopPropagation?.();
        revertAutoFix();
      });
      statusEl.append(revert);
    } else {
      for (let i = 0; i < legend.length; i += 1) {
        hasLead = true;
        if (i > 0) statusEl.append(doc.createTextNode(" "));
        const span = doc.createElement("span");
        span.className = `strata-mark strata-t${i % 8}`;
        span.textContent = legend[i];
        statusEl.append(span);
      }
    }
    const prefix = hasLead ? " · " : "";
    const exactTotal = total - formTotal - linkTotal;
    let countText = closest ? `${prefix}0 results · ${total} close` : `${prefix}${exactTotal} ${exactTotal === 1 ? "result" : "results"}`;
    if (!closest && formTotal > 0) countText += ` · ${formTotal} by word form`;
    if (!closest && linkTotal > 0) countText += ` · ${linkTotal} via page ${linkTotal === 1 ? "link" : "links"}`;
    if (!closest && groupCount > 0) countText += ` · ${groupCount} ${groupCount === 1 ? "group" : "groups"}`;
    if (meaningTotal > 0) countText += ` · ${meaningTotal} by meaning`;
    else if (meaningOff) countText += " · by meaning: off";
    statusEl.append(doc.createTextNode(countText));
    if (suggestions.length > 0) {
      const missing = suggestions.map((item) => item.kind === "ref" ? `[[${item.term}]]` : `"${item.term}"`);
      const wanted = suggestions.map((item) => item.kind === "ref" ? `[[${item.suggestion}]]` : item.suggestion);
      statusEl.append(doc.createTextNode(` · no ${missing.join(", ")} · `));
      const link = doc.createElement("span");
      link.className = "strata-suggest";
      link.setAttribute("title", "Tab or click to use");
      link.textContent = `did you mean ${wanted.join(", ")}?`;
      link.addEventListener("click", (event) => {
        event.stopPropagation?.();
        acceptSuggestions();
      });
      statusEl.append(link);
    }
    if (windowLabel) {
      statusEl.append(doc.createTextNode(` · ${windowLabel}`));
    }
    if (scopes.length > 0) {
      statusEl.append(doc.createTextNode(` · in ${scopes.map((title) => `[[${title}]]`).join(" ")}`));
    }
    if (exclude.length > 0) {
      statusEl.append(doc.createTextNode(` · ${exclude.join(" ")}`));
    }
    if (hidden.length > 0) {
      statusEl.append(doc.createTextNode(` · hidden: ${hidden.join(", ")}`));
    }
    if (ignored.length > 0) {
      statusEl.append(doc.createTextNode(` · ignored: ${ignored.join(", ")}`));
    }
  }
  function setStatus(text, isHint = false) {
    clearCopyTimer();
    statusState = { kind: isHint ? "hint" : "text", text };
    renderStatus();
  }
  function setQueryStatus({
    legend,
    exclude,
    scopes = [],
    windowLabel = "",
    hidden = [],
    ignored,
    total,
    formTotal = 0,
    linkTotal = 0,
    meaningTotal = 0,
    meaningOff = false,
    closest = false,
    groupCount = 0,
    autoApplied: applied = null
  }) {
    clearCopyTimer();
    statusState = {
      kind: "query",
      legend: [...legend],
      exclude: [...exclude],
      scopes: [...scopes],
      windowLabel: String(windowLabel || ""),
      hidden: [...hidden],
      ignored: [...ignored],
      total,
      formTotal,
      linkTotal,
      meaningTotal,
      meaningOff: Boolean(meaningOff),
      closest: Boolean(closest),
      groupCount,
      autoApplied: applied,
      suggestions: []
    };
    renderStatus();
  }
  function flashMessage(text) {
    clearCopyTimer();
    statusEl.className = "strata-status";
    statusEl.replaceChildren();
    statusEl.textContent = text;
    copyTimer = globalThis.setTimeout(() => {
      copyTimer = null;
      if (!closed) renderStatus();
    }, FLASH_STATUS_MS);
  }
  function noteOpen(uid) {
    if (!storage || typeof uid !== "string" || uid.length === 0) return;
    saveFrecency(storage, opensStorageKey, recordOpen(loadFrecency(storage, opensStorageKey), uid, Date.now()));
  }
  function noteRecent() {
    if (!storage || !lastRendered) return;
    recordRecent(storage, recentStorageKey, {
      query: lastRendered.text,
      total: lastRendered.total,
      at: Date.now()
    });
  }
  function hasMoreMeaning() {
    return meaningResults.length > 0 && meaningResults.length < meaningAll.length;
  }
  function rebuildSelectableItems() {
    selectableItems = [];
    selectableByEl = /* @__PURE__ */ new Map();
    if (mode === "saved") {
      for (let i = 0; i < savedRows.length; i += 1) {
        const item = { kind: "saved", el: rowElements[i], row: savedRows[i] };
        selectableItems.push(item);
        if (item.el) selectableByEl.set(item.el, { index: i, item });
      }
      return;
    }
    const base = [];
    for (let i = 0; i < likelyResults.length; i += 1) {
      base.push({
        kind: "result",
        el: likelyRowElements[i],
        result: likelyResults[i],
        fromLikely: true,
        fromGroup: false,
        fromMeaning: false
      });
    }
    for (let i = 0; i < results.length; i += 1) {
      base.push({
        kind: "result",
        el: rowElements[i],
        result: results[i],
        fromLikely: false,
        fromGroup: false,
        fromMeaning: false
      });
    }
    if (hasMore && moreRowEl) {
      base.push({ kind: "more", el: moreRowEl });
    }
    for (let i = 0; i < groupResults.length; i += 1) {
      base.push({
        kind: "result",
        el: groupRowElements[i],
        result: groupResults[i],
        fromLikely: false,
        fromGroup: true,
        fromMeaning: false
      });
    }
    const meaningItems = [];
    if (meaningSectionEl && meaningResults.length > 0) {
      for (let i = 0; i < meaningResults.length; i += 1) {
        meaningItems.push({
          kind: "result",
          el: meaningRowElements[i],
          result: meaningResults[i],
          fromLikely: false,
          fromGroup: false,
          fromMeaning: true
        });
      }
      if (hasMoreMeaning() && meaningMoreRowEl) {
        meaningItems.push({ kind: "more-meaning", el: meaningMoreRowEl });
      }
    }
    let ordered;
    if (meaningItems.length === 0) {
      ordered = base;
    } else if (isWeakSearch && !nearFirst) {
      ordered = [...meaningItems, ...base];
    } else {
      const targetBefore = isWeakSearch ? NEAR_FIRST_TOP_LIMIT : TOP_STRATA_LIMIT;
      let insertAt = 0;
      let seenResults = 0;
      for (let i = 0; i < base.length; i += 1) {
        if (base[i].kind === "result") {
          seenResults += 1;
          insertAt = i + 1;
          if (seenResults >= targetBefore) break;
        }
      }
      if (seenResults === 0) insertAt = 0;
      ordered = [...base.slice(0, insertAt), ...meaningItems, ...base.slice(insertAt)];
    }
    let resultRank = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i];
      if (item.kind === "result") {
        resultRank += 1;
        item.rank = resultRank;
      }
      selectableItems.push(item);
      if (item.el) selectableByEl.set(item.el, { index: i, item });
    }
  }
  function totalSelectableRows() {
    return selectableItems.length;
  }
  function selectableAt(index) {
    if (index < 0 || index >= selectableItems.length) return null;
    return selectableItems[index];
  }
  function showScoresEnabled() {
    return getSettings().showScores !== false;
  }
  function clearScoreDetailEl() {
    if (scoreDetailEl) {
      scoreDetailEl.remove();
      scoreDetailEl = null;
    }
    scoreDetailRowEl = null;
  }
  function createScoreDetailElement(result) {
    const detail = formatScoreDetail(result.score, { isPage: result.isPage });
    const box = doc.createElement("div");
    box.className = "strata-score-detail";
    const head = doc.createElement("div");
    head.className = "strata-score-detail-head";
    head.textContent = detail.header;
    box.append(head);
    const termsWrap = doc.createElement("div");
    termsWrap.className = "strata-score-detail-terms";
    for (const item of detail.rows) {
      const line = doc.createElement("div");
      line.className = "strata-score-detail-row";
      const chip = doc.createElement("span");
      chip.className = `strata-score-detail-chip strata-chip-t${item.index % 8}`;
      chip.setAttribute("aria-hidden", "true");
      const label = doc.createElement("span");
      label.className = "strata-score-detail-label";
      label.textContent = item.label;
      label.setAttribute("title", item.label);
      const pts = doc.createElement("span");
      pts.className = "strata-score-detail-pts";
      pts.textContent = item.pointsText;
      const where = doc.createElement("span");
      where.className = "strata-score-detail-where";
      where.textContent = item.where;
      line.append(chip, label, pts, where);
      termsWrap.append(line);
    }
    box.append(termsWrap);
    if (detail.tiesLine) {
      const ties = doc.createElement("div");
      ties.className = "strata-score-detail-ties";
      ties.textContent = detail.tiesLine;
      box.append(ties);
    }
    box.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    return box;
  }
  function syncScoreDetail({ scroll = false } = {}) {
    if (!scoreDetailOpen || !showScoresEnabled() || mode !== "results") {
      clearScoreDetailEl();
      return;
    }
    const current = selectableAt(selectedIndex);
    const result = current?.kind === "result" ? current.result : null;
    const rowEl = current?.el || null;
    if (!rowEl || !result || result.byMeaning || !result.score) {
      clearScoreDetailEl();
      return;
    }
    if (scoreDetailRowEl === rowEl && scoreDetailEl) return;
    clearScoreDetailEl();
    scoreDetailEl = createScoreDetailElement(result);
    scoreDetailRowEl = rowEl;
    rowEl.append(scoreDetailEl);
    if (scroll && typeof rowEl.scrollIntoView === "function") {
      rowEl.scrollIntoView({ block: "nearest" });
    }
  }
  function createScoreElement(result, row) {
    const score = result.score;
    const scoreEl = doc.createElement("div");
    scoreEl.className = "strata-score";
    const summary = formatScoreSummary(score, { isPage: result.isPage });
    scoreEl.setAttribute("title", summary);
    scoreEl.setAttribute("aria-label", summary);
    const glyphEl = doc.createElement("span");
    glyphEl.className = "strata-score-glyph";
    glyphEl.setAttribute("aria-hidden", "true");
    const terms = (score.terms || []).slice(0, 8);
    const { levels, bandPitch, chipHeight, height } = glyphMetrics(activeLevels);
    glyphEl.style.setProperty("width", `${terms.length * 7}px`);
    glyphEl.style.setProperty("height", `${height}px`);
    glyphEl.style.setProperty("--strata-band-pitch", `${bandPitch}px`);
    glyphEl.style.setProperty("--strata-chip-height", `${chipHeight}px`);
    for (let col = 0; col < terms.length; col += 1) {
      const term = terms[col];
      if (term.mark === null || term.mark === void 0) continue;
      const band = Math.min(levels, Math.max(0, term.mark));
      const chip = doc.createElement("span");
      chip.className = `strata-score-chip strata-chip-t${term.index % 8}`;
      chip.setAttribute("data-band", String(band));
      chip.setAttribute("data-term", String(term.index));
      chip.style.setProperty("left", `${col * 7 + 1}px`);
      chip.style.setProperty("top", `${band * bandPitch}px`);
      chip.style.setProperty("height", `${chipHeight}px`);
      glyphEl.append(chip);
    }
    const ptsEl = doc.createElement("span");
    ptsEl.className = "strata-score-points";
    ptsEl.textContent = formatPoints(score.points);
    scoreEl.append(glyphEl, ptsEl);
    scoreEl.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!showScoresEnabled()) return;
      scoreDetailOpen = !scoreDetailOpen;
      const entry = selectableByEl.get(row);
      if (entry && entry.index !== selectedIndex) {
        updateSelection(entry.index, { scroll: scoreDetailOpen });
      } else {
        syncScoreDetail({ scroll: scoreDetailOpen });
      }
    });
    return scoreEl;
  }
  function updateSelection(nextIndex, { scroll = false } = {}) {
    const count = totalSelectableRows();
    if (count === 0) {
      selectedIndex = -1;
      clearScoreDetailEl();
      preview?.clear();
      return;
    }
    const clamped = Math.max(0, Math.min(count - 1, nextIndex));
    if (clamped === selectedIndex) return;
    cancelRefresh();
    const prev = selectableAt(selectedIndex);
    if (prev?.el) {
      prev.el.classList.remove("strata-row-selected");
      prev.el.setAttribute("aria-selected", "false");
    }
    selectedIndex = clamped;
    const next = selectableAt(selectedIndex);
    if (next?.el) {
      next.el.classList.add("strata-row-selected");
      next.el.setAttribute("aria-selected", "true");
    }
    syncScoreDetail();
    if (scroll && next?.el && typeof next.el.scrollIntoView === "function") {
      next.el.scrollIntoView({ block: "nearest" });
    }
    if (next?.kind === "result") {
      preview?.show(next.result, next.result.terms || activeTerms);
    } else {
      preview?.clear();
    }
  }
  function revealEnabled() {
    return Boolean(reveal) && getSettings().reveal !== false;
  }
  function evidenceUidsOf(result) {
    const uids = [];
    if (!result.isPage && (result.byMeaning || Array.isArray(result.marks) && result.marks.includes(0))) {
      uids.push(result.uid);
    }
    const real = (result.evidence || []).filter((ev) => ev?.uid && !ev.viaRef && !ev.viaPageLink);
    real.sort((a, b) => (a.mark ?? 0) - (b.mark ?? 0));
    for (const ev of real) uids.push(ev.uid);
    return uids;
  }
  function openEvidence(ev, sidebar, rowTerms = activeTerms, meta = {}) {
    noteOpen(ev.uid);
    noteRecent();
    logger.noteOpen({
      rank: meta.rank ?? null,
      sidebar: Boolean(sidebar),
      fromGroup: Boolean(meta.fromGroup),
      fromLikely: Boolean(meta.fromLikely),
      fromMeaning: Boolean(meta.fromMeaning)
    });
    const terms = [...rowTerms];
    openTarget(roamApi, { uid: ev.uid, isPage: false }, sidebar);
    const flash = !sidebar && revealEnabled();
    close();
    if (flash) reveal.start({ resultUid: ev.uid, evidenceUids: [ev.uid], terms });
  }
  async function openResult(result, sidebar, meta = {}) {
    if (opening) return;
    noteOpen(result.uid);
    noteRecent();
    logger.noteOpen({
      rank: meta.rank ?? null,
      sidebar: Boolean(sidebar),
      fromGroup: Boolean(meta.fromGroup),
      fromLikely: Boolean(meta.fromLikely),
      fromMeaning: Boolean(meta.fromMeaning)
    });
    const plan = !sidebar && revealEnabled() ? { resultUid: result.uid, evidenceUids: evidenceUidsOf(result), terms: [...result.terms || activeTerms] } : null;
    const needsUnfold = Boolean(plan) && typeof searchSession.revealPlan === "function" && (result.evidence || []).some((ev) => ev?.uid && !ev.viaRef && !ev.viaPageLink);
    if (needsUnfold) {
      opening = true;
      try {
        const path = await searchSession.revealPlan(result.uid, result.evidence, { isCancelled: () => closed });
        if (!closed && path.toExpand.length > 0) await searchSession.expandBlocks(path.toExpand);
      } catch {
      } finally {
        opening = false;
      }
      if (closed) return;
    }
    openTarget(roamApi, result, sidebar);
    close();
    if (plan) reveal.start(plan);
  }
  function createRowElement(result, { fromGroup = false, fromLikely = false, fromMeaning = false } = {}) {
    const row = doc.createElement("div");
    row.className = "strata-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");
    const resolveMeta = () => {
      const entry = selectableByEl.get(row);
      return {
        rank: entry?.item?.rank ?? null,
        fromGroup,
        fromLikely,
        fromMeaning
      };
    };
    const hasScore = showScoresEnabled() && !result.byMeaning && Boolean(result.score);
    let headTarget = row;
    if (hasScore) {
      const headEl = doc.createElement("div");
      headEl.className = "strata-row-head";
      const mainEl = doc.createElement("div");
      mainEl.className = "strata-row-main";
      headEl.append(mainEl, createScoreElement(result, row));
      row.append(headEl);
      headTarget = mainEl;
    }
    const pathMax = result.without ? Math.max(24, 76 - result.without.length - 11) : 76;
    const pathText = result.path && result.path.length > 0 ? truncatePath(result.path, pathMax) : "";
    if (pathText || result.without) {
      const pathEl = doc.createElement("div");
      pathEl.className = "strata-path";
      if (pathText) {
        pathEl.append(doc.createTextNode(pathText));
      }
      if (result.without) {
        const withoutEl = doc.createElement("span");
        withoutEl.className = "strata-without";
        withoutEl.textContent = pathText ? ` · without ${result.without}` : `without ${result.without}`;
        pathEl.append(withoutEl);
      }
      headTarget.append(pathEl);
    }
    const rowTerms = result.terms || activeTerms;
    const lineMaxLen = settings.preview ? 156 : 280;
    const evMaxLen = settings.preview ? 72 : 120;
    const lineEl = doc.createElement("div");
    lineEl.className = "strata-line";
    if (result.byMeaning) {
      const marker = doc.createElement("span");
      marker.className = "strata-meaning-mark";
      marker.textContent = "≈";
      lineEl.append(marker);
    }
    const snippet = snippetWindow(result.text, rowTerms, lineMaxLen);
    appendHighlighted(doc, lineEl, snippet, rowTerms);
    headTarget.append(lineEl);
    if (result.evidence && result.evidence.length > 0) {
      const shown = result.evidence.slice(0, MAX_EVIDENCE_LINES);
      for (const ev of shown) {
        const depth = Math.min(4, Math.max(1, ev.mark));
        const evEl = doc.createElement("div");
        evEl.className = `strata-evidence strata-evidence-d${depth}`;
        const arrow = doc.createElement("span");
        arrow.className = "strata-evidence-arrow";
        arrow.textContent = ev.viaPageLink ? "⇢" : ev.viaRef ? "↗" : "↳";
        const evText = doc.createElement("span");
        evText.className = "strata-evidence-text";
        const evSnippet = snippetWindow(ev.text, ev.terms, evMaxLen);
        appendHighlighted(doc, evText, evSnippet, rowTerms);
        evEl.append(arrow, evText);
        evEl.addEventListener("click", (event) => {
          event.stopPropagation();
          if (!ev?.uid) return;
          openEvidence(ev, event.shiftKey, rowTerms, resolveMeta());
        });
        row.append(evEl);
      }
      if (result.evidence.length > MAX_EVIDENCE_LINES) {
        const more = doc.createElement("div");
        more.className = "strata-evidence-more";
        more.textContent = `+${result.evidence.length - MAX_EVIDENCE_LINES} more`;
        row.append(more);
      }
    }
    row.addEventListener("mouseenter", () => {
      const entry = selectableByEl.get(row);
      if (entry) updateSelection(entry.index, { scroll: false });
    });
    row.addEventListener("click", (event) => {
      if (!result?.uid) return;
      void openResult(result, event.shiftKey, resolveMeta());
    });
    return row;
  }
  function createFormsHeading() {
    const heading = doc.createElement("div");
    heading.className = "strata-forms-heading";
    heading.textContent = "Other word forms:";
    return heading;
  }
  function createLinksHeading() {
    const heading = doc.createElement("div");
    heading.className = "strata-links-heading";
    heading.textContent = "Through page links:";
    return heading;
  }
  function createMeaningRowElement(item) {
    return createRowElement(item, { fromMeaning: true });
  }
  function createMeaningSection(items) {
    meaningAll = [...items];
    const initialLimit = isWeakSearch ? MEANING_WEAK_INITIAL_LIMIT : MEANING_INITIAL_LIMIT;
    const initial = meaningAll.slice(0, initialLimit);
    meaningResults = [...initial];
    meaningRowElements = [];
    meaningMoreRowEl = null;
    const section = doc.createElement("div");
    section.className = "strata-meaning-section";
    const heading = doc.createElement("div");
    heading.className = "strata-meaning-heading";
    heading.textContent = "By meaning:";
    section.append(heading);
    for (let i = 0; i < meaningResults.length; i += 1) {
      const rowEl = createMeaningRowElement(meaningResults[i]);
      meaningRowElements.push(rowEl);
      section.append(rowEl);
    }
    if (meaningAll.length > meaningResults.length) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "strata-more-row";
      btn.textContent = "Show more by meaning";
      btn.addEventListener("mouseenter", () => {
        const entry = selectableByEl.get(btn);
        if (entry) updateSelection(entry.index, { scroll: false });
      });
      btn.addEventListener("click", () => {
        handleLoadMoreMeaning();
      });
      meaningMoreRowEl = btn;
      section.append(btn);
    }
    return section;
  }
  function handleLoadMoreMeaning() {
    if (closed || !meaningSectionEl || !hasMoreMeaning()) return;
    const prevCount = meaningResults.length;
    const prevMoreIdx = meaningMoreRowEl ? selectableByEl.get(meaningMoreRowEl)?.index ?? -1 : -1;
    const onMoreMeaning = prevMoreIdx >= 0 && selectedIndex === prevMoreIdx;
    const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
    const remaining = meaningAll.slice(prevCount);
    if (remaining.length === 0) return;
    if (meaningMoreRowEl) {
      meaningMoreRowEl.remove();
      meaningMoreRowEl = null;
    }
    const fragment = doc.createDocumentFragment();
    for (let i = 0; i < remaining.length; i += 1) {
      meaningResults.push(remaining[i]);
      const rowEl = createMeaningRowElement(remaining[i]);
      meaningRowElements.push(rowEl);
      fragment.append(rowEl);
    }
    meaningSectionEl.append(fragment);
    rebuildSelectableItems();
    if (onMoreMeaning) {
      selectedIndex = -1;
      updateSelection(prevMoreIdx, { scroll: true });
    } else if (prevSelectedEl) {
      const found = selectableByEl.get(prevSelectedEl);
      if (found) selectedIndex = found.index;
    }
    if (!closed) input.focus();
  }
  function renderMoreRow() {
    if (moreRowEl) {
      moreRowEl.remove();
      moreRowEl = null;
    }
    if (!hasMore) return;
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "strata-more-row";
    btn.textContent = "Show 50 more";
    btn.addEventListener("mouseenter", () => {
      const entry = selectableByEl.get(btn);
      if (entry) updateSelection(entry.index, { scroll: false });
    });
    btn.addEventListener("click", () => {
      void handleLoadMore();
    });
    moreRowEl = btn;
    if (firstGroupEl) {
      insertBeforeNode(listEl, btn, firstGroupEl);
    } else {
      listEl.append(btn);
    }
  }
  async function handleLoadMore() {
    if (!loadMoreFn || !hasMore || closed || loadingMore) return;
    loadingMore = true;
    const myRunId = searchRunId;
    const prevCount = results.length;
    try {
      const next = await loadMoreFn();
      if (closed || myRunId !== searchRunId || next.cancelled || next.busy) return;
      const prevMoreIdx = moreRowEl ? selectableByEl.get(moreRowEl)?.index ?? -1 : -1;
      const onMore = prevMoreIdx >= 0 && selectedIndex === prevMoreIdx;
      const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
      if (moreRowEl) {
        moreRowEl.remove();
        moreRowEl = null;
      }
      const tailNodes = [];
      for (const item of next.results) {
        const idx = results.length;
        results.push(item);
        const rowEl = createRowElement(item);
        rowElements.push(rowEl);
        if (!isWeakSearch && meaningSectionEl && idx < TOP_STRATA_LIMIT) {
          if (item.wordForm && !formsHeadingShown) {
            formsHeadingShown = true;
            insertBeforeNode(listEl, createFormsHeading(), meaningSectionEl);
          }
          if (item.viaPageLink && !linksHeadingShown) {
            linksHeadingShown = true;
            insertBeforeNode(listEl, createLinksHeading(), meaningSectionEl);
          }
          insertBeforeNode(listEl, rowEl, meaningSectionEl);
        } else {
          if (item.wordForm && !formsHeadingShown) {
            formsHeadingShown = true;
            tailNodes.push(createFormsHeading());
          }
          if (item.viaPageLink && !linksHeadingShown) {
            linksHeadingShown = true;
            tailNodes.push(createLinksHeading());
          }
          tailNodes.push(rowEl);
        }
      }
      if (tailNodes.length > 0) {
        if (firstGroupEl) {
          for (let i = 0; i < tailNodes.length; i += 1) {
            insertBeforeNode(listEl, tailNodes[i], firstGroupEl);
          }
        } else {
          const fragment = doc.createDocumentFragment();
          for (let i = 0; i < tailNodes.length; i += 1) fragment.append(tailNodes[i]);
          listEl.append(fragment);
        }
      }
      hasMore = next.hasMore;
      if (typeof next.total === "number" && statusState.kind === "query") {
        statusState.total = statusState.closest ? next.total + likelyResults.length : next.total;
        if (typeof next.formTotal === "number") statusState.formTotal = next.formTotal;
        if (typeof next.linkTotal === "number") statusState.linkTotal = next.linkTotal;
        if (lastRendered) lastRendered.total = next.total;
        renderStatus();
      }
      renderMoreRow();
      rebuildSelectableItems();
      if (onMore) {
        const firstNewEl = rowElements[prevCount];
        const firstNewIdx = firstNewEl ? selectableByEl.get(firstNewEl)?.index ?? -1 : -1;
        if (firstNewIdx >= 0) {
          selectedIndex = -1;
          updateSelection(firstNewIdx, { scroll: true });
        }
      } else if (prevSelectedEl) {
        const found = selectableByEl.get(prevSelectedEl);
        if (found) selectedIndex = found.index;
      } else if (selectedIndex >= totalSelectableRows() && totalSelectableRows() > 0) {
        selectedIndex = -1;
        updateSelection(totalSelectableRows() - 1, { scroll: true });
      }
    } catch (error) {
      if (!closed && myRunId === searchRunId) {
        setStatus(`Load failed: ${String(error?.message || error)}`);
      }
    } finally {
      if (myRunId === searchRunId) {
        loadingMore = false;
      }
      if (!closed) input.focus();
    }
  }
  function renderEmptyMessage(message) {
    clearScoreDetailEl();
    listEl.replaceChildren();
    likelyResults = [];
    likelyRowElements = [];
    rowElements = [];
    groupResults = [];
    groupRowElements = [];
    firstGroupEl = null;
    moreRowEl = null;
    emptyMessageEl = null;
    selectableItems = [];
    selectableByEl = /* @__PURE__ */ new Map();
    selectedIndex = -1;
    preview?.clear();
    if (message) {
      const emptyEl = doc.createElement("div");
      emptyEl.className = "strata-empty";
      emptyEl.textContent = message;
      emptyMessageEl = emptyEl;
      listEl.append(emptyEl);
    }
  }
  function queryStatusFor(response, total, { closest = false, groupCount = 0 } = {}) {
    const query = response.query;
    return {
      legend: (query.terms || []).map((term) => term.kind === "ref" ? term.raw : term.term),
      exclude: [
        ...(query.exclude || []).map((word) => `-${word}`),
        ...(query.refExclude || []).map((title) => `-[[${title}]]`)
      ],
      scopes: query.scopes || [],
      windowLabel: response.window?.label || "",
      hidden: response.hidden || [],
      ignored: query.ignored || [],
      total,
      closest,
      groupCount
    };
  }
  function createLikelyHeading(oddWord, fallbackTerm) {
    const heading = doc.createElement("div");
    heading.className = "strata-group-heading strata-likely-heading";
    heading.append(doc.createTextNode('Likely without "'));
    const dropped = doc.createElement("span");
    const idx = oddWord && typeof oddWord.index === "number" && oddWord.index >= 0 ? oddWord.index : -1;
    dropped.className = idx >= 0 ? `strata-mark strata-t${idx % 8} strata-dropped` : "strata-dropped";
    dropped.textContent = oddWord?.term || fallbackTerm || "";
    heading.append(dropped, doc.createTextNode('":'));
    return heading;
  }
  function appendGroupsToFragment(fragment, response, groups) {
    const intro = doc.createElement("div");
    intro.className = "strata-groups-heading";
    intro.textContent = (response.missingTerms || []).length === 1 ? `${missingReason(response)} Without it:` : "One word may be off. Each without one word:";
    firstGroupEl = intro;
    fragment.append(intro);
    for (const group of groups) {
      const heading = doc.createElement("div");
      heading.className = "strata-group-heading";
      heading.append(doc.createTextNode('Without "'));
      const dropped = doc.createElement("span");
      dropped.className = typeof group.termIndex === "number" && group.termIndex >= 0 ? `strata-mark strata-t${group.termIndex % 8} strata-dropped` : "strata-dropped";
      dropped.textContent = group.without;
      heading.append(dropped, doc.createTextNode('":'));
      fragment.append(heading);
      for (const item of group.results || []) {
        groupResults.push(item);
        const rowEl = createRowElement(item, { fromGroup: true });
        groupRowElements.push(rowEl);
        fragment.append(rowEl);
      }
    }
  }
  function missingReason(response) {
    const first = (response.missing || [])[0];
    const term = first === void 0 ? void 0 : response.query.terms?.[first];
    if (term?.kind === "ref" && (response.unresolvedRefs || []).includes(term.title)) {
      return `No page named "${term.title}".`;
    }
    const word = (response.missingTerms || [])[0];
    if (first !== void 0 && word !== void 0 && (response.missingFiltered || []).includes(first)) {
      return (response.scopes || []).length > 0 ? `No "${word}" inside the scope.` : `No "${word}" outside the excluded branches.`;
    }
    if ((response.missingTerms || []).length > 0) return `No block or page has "${response.missingTerms[0]}".`;
    if (response.window?.label) return `No results in ${response.window.label}.`;
    return `These words never meet within ${response.levels} levels.`;
  }
  function insertMeaningResults(items, total) {
    if (closed || mode !== "results") return;
    if (statusState.kind === "query") {
      statusState.meaningTotal = total;
      renderStatus();
    }
    if (!Array.isArray(items) || items.length === 0) return;
    const prevIndex = selectedIndex;
    const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
    const beforeTop = typeof prevSelectedEl?.getBoundingClientRect === "function" ? prevSelectedEl.getBoundingClientRect().top : null;
    const section = createMeaningSection(items);
    meaningSectionEl = section;
    const nearRowEls = [...likelyRowElements, ...rowElements, ...groupRowElements];
    if (nearRowEls.length === 0) {
      if (emptyMessageEl) {
        emptyMessageEl.remove();
        emptyMessageEl = null;
      }
      listEl.append(section);
    } else if (isWeakSearch && !nearFirst) {
      const firstChild = listEl.firstChild ?? listEl.children?.[0] ?? null;
      if (firstChild) {
        insertBeforeNode(listEl, section, firstChild);
      } else {
        listEl.append(section);
      }
    } else if (isWeakSearch && nearFirst) {
      const anchor = nearRowEls[Math.min(nearRowEls.length, NEAR_FIRST_TOP_LIMIT) - 1];
      insertAfter(listEl, section, anchor);
    } else {
      const anchor = rowElements[Math.min(rowElements.length, TOP_STRATA_LIMIT) - 1];
      insertAfter(listEl, section, anchor);
    }
    rebuildSelectableItems();
    if (prevSelectedEl) {
      const found = selectableByEl.get(prevSelectedEl);
      if (found) {
        selectedIndex = found.index;
        if (found.index > prevIndex && beforeTop !== null && typeof prevSelectedEl.getBoundingClientRect === "function") {
          const afterTop = prevSelectedEl.getBoundingClientRect().top;
          if (Number.isFinite(afterTop) && afterTop !== beforeTop) {
            listEl.scrollTop = (Number(listEl.scrollTop) || 0) + (afterTop - beforeTop);
          }
        }
      }
    } else if (selectedIndex < 0 && meaningResults.length > 0) {
      updateSelection(0, { scroll: false });
    }
  }
  async function runMeaning(response, myRunId, myToken) {
    if (closed || myRunId !== searchRunId || myToken !== meaningToken) return;
    if (getSettings().searchByMeaning === false) return;
    if (typeof response?.searchMeaning !== "function") return;
    try {
      let skipUids;
      if (!isWeakSearch) {
        skipUids = results.slice(0, TOP_STRATA_LIMIT).map((item) => item.uid);
      } else if (nearFirst) {
        skipUids = [...likelyResults, ...results, ...groupResults].slice(0, NEAR_FIRST_TOP_LIMIT).map((item) => item.uid);
      } else {
        skipUids = [];
      }
      const out = await response.searchMeaning({
        k: MEANING_K2,
        skipUids,
        isCancelled: () => closed || myRunId !== searchRunId || myToken !== meaningToken
      });
      if (closed || myRunId !== searchRunId || myToken !== meaningToken || !out || out.cancelled) return;
      if (!out.available) {
        if (!meaningOffNoted) {
          meaningOffNoted = true;
          if (statusState.kind === "query") {
            statusState.meaningOff = true;
            renderStatus();
          }
        }
        return;
      }
      logger.noteMeaning(out.total);
      insertMeaningResults(out.results, out.total);
    } catch {
      if (closed || myRunId !== searchRunId || myToken !== meaningToken) return;
      if (!meaningOffNoted) {
        meaningOffNoted = true;
        if (statusState.kind === "query") {
          statusState.meaningOff = true;
          renderStatus();
        }
      }
    }
  }
  function scheduleMeaning(response, myRunId) {
    clearMeaningState();
    if (closed || getSettings().searchByMeaning === false) return;
    if (typeof response?.searchMeaning !== "function") return;
    const myToken = meaningToken;
    const elapsed = lastInputAt > 0 ? Date.now() - lastInputAt : 0;
    const delay = Math.max(0, meaningDelayMs - elapsed);
    meaningTimer = globalThis.setTimeout(() => {
      meaningTimer = null;
      void runMeaning(response, myRunId, myToken);
    }, delay);
  }
  function renderResults(response, queryText, { autoApplied: applied = null, runId = searchRunId } = {}) {
    mode = "results";
    cancelRefresh();
    clearMeaningState();
    isWeakSearch = isWeakForMeaning(response);
    nearFirst = Boolean(isWeakSearch && response.nearFirst);
    const responseLikely = Array.isArray(response.likely) ? response.likely : [];
    const responseGroups = (response.groups || []).filter((g) => g && (g.results || []).length > 0);
    likelyResults = [];
    likelyRowElements = [];
    results = [...response.results];
    groupResults = [];
    groupRowElements = [];
    firstGroupEl = null;
    activeTerms = (response.query.terms || []).map((term) => term.term);
    activeLevels = typeof response.levels === "number" ? response.levels : getSettings().levels ?? 4;
    hasMore = response.hasMore;
    loadMoreFn = response.loadMore;
    suggestionItems = [];
    autoApplied = applied;
    lastRendered = { text: queryText, total: response.total, uids: results.slice(0, SEEN_MAX).map((item) => item.uid) };
    if ((response.missingScopes || []).length > 0) {
      lastRendered = null;
      setStatus(response.missingScopes.map((title) => `No page named "${title}"`).join(" · "));
      renderEmptyMessage("");
      return;
    }
    const ignoredSuffix = response.query.ignored.length > 0 ? `ignored: ${response.query.ignored.join(", ")}` : "";
    if (activeTerms.length === 0) {
      lastRendered = null;
      if (response.query.exclude.length > 0 || (response.query.refExclude || []).length > 0 || (response.query.scopes || []).length > 0 || Boolean(response.window)) {
        setQueryStatus(queryStatusFor(response, 0));
      } else {
        setStatus(ignoredSuffix || HINT_TEXT, !ignoredSuffix);
      }
      renderEmptyMessage("");
      return;
    }
    if (response.total === 0 && responseGroups.length === 0 && responseLikely.length === 0) {
      logger.noteSearch({
        query: response.query,
        total: 0,
        exactTotal: 0,
        formTotal: 0,
        weak: Boolean(response.weak),
        nearFirst: false,
        corrected: Boolean(applied)
      });
      setQueryStatus({ ...queryStatusFor(response, 0), autoApplied: applied });
      renderEmptyMessage(missingReason(response));
      scheduleMeaning(response, runId);
      return;
    }
    const isClosest = Boolean(response.closest);
    const isCloseOnly = isClosest || response.total === 0 && responseLikely.length > 0;
    logger.noteSearch({
      query: response.query,
      total: isCloseOnly ? 0 : response.total,
      exactTotal: isCloseOnly ? 0 : response.exactTotal,
      formTotal: isCloseOnly ? 0 : response.formTotal || 0,
      weak: Boolean(response.weak),
      nearFirst,
      corrected: Boolean(applied)
    });
    setQueryStatus({
      ...queryStatusFor(response, isCloseOnly ? response.total + responseLikely.length : response.total, {
        closest: isCloseOnly,
        groupCount: isCloseOnly ? 0 : responseGroups.length
      }),
      formTotal: isCloseOnly ? 0 : response.formTotal || 0,
      linkTotal: isCloseOnly ? 0 : response.linkTotal || 0,
      autoApplied: applied
    });
    clearScoreDetailEl();
    listEl.replaceChildren();
    rowElements = [];
    moreRowEl = null;
    emptyMessageEl = null;
    formsHeadingShown = false;
    linksHeadingShown = false;
    selectedIndex = -1;
    const fragment = doc.createDocumentFragment();
    if (responseLikely.length > 0) {
      fragment.append(createLikelyHeading(response.oddWord, responseLikely[0]?.without));
      for (let i = 0; i < responseLikely.length; i += 1) {
        likelyResults.push(responseLikely[i]);
        const rowEl = createRowElement(responseLikely[i], { fromLikely: true });
        likelyRowElements.push(rowEl);
        fragment.append(rowEl);
      }
    }
    if (isClosest) {
      const heading = doc.createElement("div");
      heading.className = "strata-closest-heading";
      heading.textContent = (response.missingTerms || []).length === 1 ? `${missingReason(response)} Without it:` : `No block gathers all ${activeTerms.length} words. Closest, each missing one:`;
      fragment.append(heading);
    }
    for (let i = 0; i < results.length; i += 1) {
      if (results[i].wordForm && !formsHeadingShown) {
        formsHeadingShown = true;
        fragment.append(createFormsHeading());
      }
      if (results[i].viaPageLink && !linksHeadingShown) {
        linksHeadingShown = true;
        fragment.append(createLinksHeading());
      }
      const rowEl = createRowElement(results[i]);
      rowElements.push(rowEl);
      fragment.append(rowEl);
    }
    listEl.append(fragment);
    renderMoreRow();
    if (!isClosest && responseGroups.length > 0) {
      const groupFrag = doc.createDocumentFragment();
      appendGroupsToFragment(groupFrag, response, responseGroups);
      listEl.append(groupFrag);
    }
    rebuildSelectableItems();
    updateSelection(0, { scroll: false });
    scheduleMeaning(response, runId);
  }
  function searchOptions(currentSettings) {
    return {
      maxLevels: currentSettings.levels,
      searchCode: currentSettings.searchCode,
      followRefs: currentSettings.followRefs,
      followPageLinks: currentSettings.followPageLinks ?? true,
      hiddenBranches: currentSettings.hiddenBranches ?? [],
      wordForms: currentSettings.wordForms ?? true,
      autocorrect: false
    };
  }
  async function loadSuggestions(response, myRunId, queryText, { allowAutoApply = true } = {}) {
    if (typeof searchSession.suggest !== "function") return;
    try {
      const out = await searchSession.suggest(response.query, {
        isCancelled: () => closed || myRunId !== searchRunId
      });
      if (closed || myRunId !== searchRunId || !out || out.cancelled) return;
      const items = (out.items || []).filter((item) => item && item.suggestion);
      if (items.length === 0 || statusState.kind !== "query") return;
      const autoItems = allowAutoApply && !suppressAutoFix ? items.filter((item) => item.kind === "word" && item.distance === 1) : [];
      if (autoItems.length > 0) {
        const correctedQuery = applySuggestions(queryText, autoItems);
        if (correctedQuery !== queryText) {
          const currentSettings = getSettings();
          const fixed = await searchSession.search(correctedQuery, searchOptions(currentSettings));
          if (closed || myRunId !== searchRunId || !fixed || fixed.cancelled) return;
          const applied = { items: autoItems, typedText: queryText.trim(), correctedQuery };
          renderResults(fixed, queryText.trim(), { autoApplied: applied, runId: myRunId });
          if ((fixed.missing || []).length > 0) {
            void loadSuggestions(fixed, myRunId, correctedQuery, { allowAutoApply: false });
          }
          return;
        }
      }
      suggestionItems = items;
      statusState.suggestions = items;
      renderStatus();
    } catch {
    }
  }
  function acceptSuggestions() {
    const combined = [...autoApplied?.items || [], ...suggestionItems];
    if (combined.length === 0) return false;
    const next = applySuggestions(input.value, combined);
    suggestionItems = [];
    autoApplied = null;
    suppressAutoFix = false;
    if (next === input.value) return true;
    lastInputAt = Date.now();
    input.value = next;
    void runSearch(next);
    input.focus();
    return true;
  }
  function revertAutoFix() {
    if (!autoApplied) return false;
    autoApplied = null;
    suppressAutoFix = true;
    lastInputAt = Date.now();
    void runSearch(input.value);
    input.focus();
    return true;
  }
  async function topUidsWithoutFrecency(text) {
    try {
      const out = await searchSession.search(text, {
        ...searchOptions(getSettings()),
        limit: SEEN_MAX,
        uidsOnly: true,
        frecency: false,
        standalone: true,
        isCancelled: () => closed
      });
      if (!out || out.cancelled || !Array.isArray(out.topUids)) return null;
      return out.topUids;
    } catch {
      return null;
    }
  }
  async function completePinnedOpen(text, response) {
    if (pendingPinnedOpen === null || pendingPinnedOpen !== text) return;
    pendingPinnedOpen = null;
    if (!canPin(settingsApi)) return;
    const uids = await topUidsWithoutFrecency(text);
    if (closed || uids === null) return;
    const next = markPinnedOpened(loadPinned(settingsApi), text, {
      uids,
      total: response.total,
      now: Date.now()
    });
    void savePinned(settingsApi, next);
  }
  async function runSearch(queryText) {
    clearDebounce();
    cancelRefresh();
    cancelMeaning();
    const myRunId = ++searchRunId;
    loadingMore = false;
    suggestionItems = [];
    autoApplied = null;
    const trimmed = queryText.trim();
    if (!trimmed) {
      searchSession.cancel();
      inFlight = false;
      showSaved();
      return;
    }
    inFlight = true;
    const currentSettings = getSettings();
    try {
      const response = await searchSession.search(queryText, searchOptions(currentSettings));
      if (closed || myRunId !== searchRunId || response.cancelled) return;
      inFlight = false;
      renderResults(response, trimmed, { runId: myRunId });
      void completePinnedOpen(trimmed, response);
      if ((response.missing || []).length > 0) void loadSuggestions(response, myRunId, queryText);
    } catch (error) {
      if (closed || myRunId !== searchRunId) return;
      inFlight = false;
      setStatus("Search failed");
      renderEmptyMessage(String(error?.message || error));
    }
  }
  function createSavedRow(row, index) {
    const el = doc.createElement("div");
    el.className = "strata-row strata-saved-row";
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", "false");
    const queryEl = doc.createElement("span");
    queryEl.className = "strata-saved-query";
    queryEl.textContent = row.query;
    const metaEl = doc.createElement("span");
    metaEl.className = "strata-saved-meta";
    metaEl.textContent = formatSavedMeta(row);
    row.metaEl = metaEl;
    el.append(queryEl, metaEl);
    el.addEventListener("mouseenter", () => {
      updateSelection(index, { scroll: false });
    });
    el.addEventListener("click", () => {
      runSavedRow(index);
    });
    return el;
  }
  function appendSavedHeading(fragment, text) {
    const heading = doc.createElement("div");
    heading.className = "strata-saved-heading";
    heading.textContent = text;
    fragment.append(heading);
  }
  function showSaved(keepIndex = 0) {
    cancelRefresh();
    clearMeaningState();
    isWeakSearch = false;
    nearFirst = false;
    mode = "saved";
    likelyResults = [];
    likelyRowElements = [];
    results = [];
    hasMore = false;
    loadMoreFn = null;
    activeTerms = [];
    lastRendered = null;
    suggestionItems = [];
    autoApplied = null;
    suppressAutoFix = false;
    savedRows = buildSavedRows(
      settingsApi ? loadPinned(settingsApi) : [],
      storage ? loadRecent(storage, recentStorageKey) : []
    );
    setStatus(HINT_TEXT, true);
    renderEmptyMessage("");
    if (savedRows.length === 0) return;
    const fragment = doc.createDocumentFragment();
    let lastKind = null;
    savedRows.forEach((row, index) => {
      if (row.kind !== lastKind) {
        appendSavedHeading(fragment, row.kind === "pinned" ? "Pinned" : "Recent");
        lastKind = row.kind;
      }
      const el = createSavedRow(row, index);
      rowElements.push(el);
      fragment.append(el);
    });
    listEl.append(fragment);
    rebuildSelectableItems();
    updateSelection(Math.min(keepIndex, savedRows.length - 1), { scroll: false });
    scheduleRefresh();
  }
  function scheduleRefresh() {
    cancelRefresh();
    if (mode !== "saved" || !savedRows.some((row) => row.kind === "pinned")) return;
    const token = refreshToken;
    refreshTimer = globalThis.setTimeout(() => {
      refreshTimer = null;
      void runRefresh(token);
    }, REFRESH_DELAY_MS);
  }
  async function runRefresh(token) {
    const currentSettings = getSettings();
    for (const row of savedRows) {
      if (row.kind !== "pinned") continue;
      if (closed || token !== refreshToken) return;
      let response;
      try {
        response = await searchSession.search(row.query, {
          ...searchOptions(currentSettings),
          limit: SEEN_MAX,
          uidsOnly: true,
          frecency: false,
          isCancelled: () => closed || token !== refreshToken
        });
      } catch {
        return;
      }
      if (closed || token !== refreshToken || !response || response.cancelled) return;
      row.total = response.total;
      row.newCount = countNew(row, response.topUids);
      if (row.metaEl) row.metaEl.textContent = formatSavedMeta(row);
    }
  }
  function runSavedRow(index) {
    const row = savedRows[index];
    if (!row) return;
    pendingPinnedOpen = row.kind === "pinned" ? row.query : null;
    suppressAutoFix = false;
    lastInputAt = Date.now();
    input.value = row.query;
    void runSearch(row.query);
    input.focus();
  }
  async function handlePinKey() {
    if (!canPin(settingsApi)) {
      flashMessage("Pinning is off for this graph");
      return;
    }
    const text = input.value.trim();
    if (!text) {
      const row = mode === "saved" ? savedRows[selectedIndex] : null;
      if (!row || row.kind !== "pinned") return;
      const index = selectedIndex;
      const removed = await savePinned(settingsApi, unpinSearch(loadPinned(settingsApi), row.query));
      if (closed) return;
      if (!input.value.trim()) showSaved(index);
      flashMessage(removed ? "Unpinned" : "Could not save");
      return;
    }
    if (mode !== "results" || !lastRendered || lastRendered.text !== text) {
      flashMessage("Search first, then pin");
      return;
    }
    const pinArgs = { query: text, uids: lastRendered.uids, total: lastRendered.total, now: Date.now() };
    const first = pinSearch(loadPinned(settingsApi), pinArgs);
    if (first.status === "full") {
      flashMessage(`Pinned searches are full (${PINNED_MAX})`);
      return;
    }
    if (first.status === "exists") {
      flashMessage("Already pinned");
      return;
    }
    const seeded = await topUidsWithoutFrecency(text);
    if (closed) return;
    const outcome = pinSearch(loadPinned(settingsApi), seeded === null ? pinArgs : { ...pinArgs, uids: seeded });
    if (outcome.status !== "pinned") {
      flashMessage(outcome.status === "full" ? `Pinned searches are full (${PINNED_MAX})` : "Already pinned");
      return;
    }
    const saved = await savePinned(settingsApi, outcome.list);
    if (!closed) flashMessage(saved ? "Pinned" : "Could not save the pin");
  }
  function scheduleSearch() {
    clearDebounce();
    cancelRefresh();
    cancelMeaning();
    lastInputAt = Date.now();
    pendingPinnedOpen = null;
    suppressAutoFix = false;
    const text = input.value;
    if (!text.trim()) {
      void runSearch("");
      return;
    }
    debounceTimer = globalThis.setTimeout(() => {
      debounceTimer = null;
      void runSearch(input.value);
    }, DEBOUNCE_MS);
  }
  function handleKeydown(event) {
    cancelRefresh();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.altKey && event.code === "KeyP" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      void handlePinKey();
      return;
    }
    if (event.altKey && event.code === "KeyS" && !event.ctrlKey && !event.metaKey) {
      if (!showScoresEnabled()) return;
      event.preventDefault();
      scoreDetailOpen = !scoreDetailOpen;
      syncScoreDetail({ scroll: scoreDetailOpen });
      return;
    }
    if (event.key === "Tab" && event.shiftKey && autoApplied) {
      event.preventDefault();
      revertAutoFix();
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && (autoApplied || suggestionItems.length > 0)) {
      event.preventDefault();
      acceptSuggestions();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (event.altKey) {
        preview?.nextFinding();
      } else {
        updateSelection(selectedIndex + 1, { scroll: true });
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (event.altKey) {
        preview?.prevFinding();
      } else {
        updateSelection(selectedIndex - 1, { scroll: true });
      }
      return;
    }
    if (event.key === "PageDown") {
      event.preventDefault();
      updateSelection(selectedIndex + PAGE_JUMP, { scroll: true });
      return;
    }
    if (event.key === "PageUp") {
      event.preventDefault();
      updateSelection(selectedIndex - PAGE_JUMP, { scroll: true });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (debounceTimer !== null) {
        void runSearch(input.value);
        return;
      }
      if (inFlight) return;
      if (mode === "saved") {
        if (!event.shiftKey && !event.altKey) runSavedRow(selectedIndex);
        return;
      }
      const chosen = selectableAt(selectedIndex);
      if (chosen?.kind === "more") {
        void handleLoadMore();
        return;
      }
      if (chosen?.kind === "more-meaning") {
        handleLoadMoreMeaning();
        return;
      }
      const selected = chosen?.kind === "result" ? chosen.result : null;
      if (!selected || !selected.uid) return;
      if (event.altKey) {
        const ref = selected.isPage ? `[[${selected.text}]]` : `((${selected.uid}))`;
        noteOpen(selected.uid);
        noteRecent();
        logger.noteCopy();
        void copyText(doc, win, ref, () => closed).then((ok) => {
          if (ok && !closed) flashMessage("Copied");
        });
        return;
      }
      void openResult(selected, event.shiftKey, {
        rank: chosen.rank,
        fromGroup: chosen.fromGroup,
        fromLikely: chosen.fromLikely,
        fromMeaning: chosen.fromMeaning
      });
    }
  }
  function cleanupAfterClose() {
    if (closed) return;
    closed = true;
    searchRunId += 1;
    clearDebounce();
    clearCopyTimer();
    cancelRefresh();
    cancelMeaning();
    clearScoreDetailEl();
    logger.flush();
    searchSession.clearAllCaches();
    preview?.destroy();
    dialog.remove();
    onClose?.();
  }
  function close() {
    if (closed) return;
    if (dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
    cleanupAfterClose();
  }
  input.addEventListener("input", scheduleSearch);
  dialog.addEventListener("keydown", handleKeydown);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener("close", cleanupAfterClose);
  doc.body.append(dialog);
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
  showSaved();
  input.focus();
  return {
    dialog,
    focus() {
      if (!closed) {
        input.focus();
        input.select?.();
      }
    },
    close
  };
}

// src/feature.js
var SEARCH_COMMAND_LABEL = "Strata: Search across blocks";
var COPY_STATS_COMMAND_LABEL = "Strata: Copy search stats";
var CLEAR_LOG_COMMAND_LABEL = "Strata: Clear search log";
async function copyStatsText(text) {
  const win = globalThis.window;
  if (win?.navigator?.clipboard?.writeText) {
    try {
      await win.navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }
  const doc = globalThis.document;
  if (!doc?.createElement || !doc.body) return false;
  let area = null;
  try {
    area = doc.createElement("textarea");
    area.value = text;
    area.className = "strata-clipboard";
    doc.body.append(area);
    area.select();
    return typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    area?.remove();
  }
}
async function installStrataFeature({ extensionAPI, lifecycle, roamAlphaAPI } = {}) {
  let activeWindow = null;
  let session = null;
  const reveal = createRevealController();
  function resolveRoamApi() {
    return roamAlphaAPI ?? globalThis.window?.roamAlphaAPI ?? globalThis.roamAlphaAPI ?? null;
  }
  function graphName() {
    try {
      return String(resolveRoamApi()?.graph?.name ?? "");
    } catch {
      return "";
    }
  }
  function getStorage() {
    try {
      return globalThis.window?.localStorage ?? globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }
  const searchLogger = createSearchLogger({
    getStorage,
    getKey: () => logKey(graphName()),
    isEnabled: () => Boolean(readSettings(extensionAPI).searchLog)
  });
  function getFrecency() {
    const storage = getStorage();
    if (!storage) return null;
    return frecencyScores(loadFrecency(storage, frecencyKey(graphName())), Date.now());
  }
  function getSession() {
    if (session) return session;
    const api = resolveRoamApi();
    if (!api?.data) {
      throw new Error("Roam data API is unavailable");
    }
    session = createSearchSession({
      adapter: createRoamDataAdapter(api),
      isWindowOpen: () => activeWindow !== null,
      getFrecency
    });
    return session;
  }
  function closeWindow() {
    if (!activeWindow) return;
    const current = activeWindow;
    activeWindow = null;
    current.close();
  }
  function openWindow() {
    if (activeWindow) {
      activeWindow.focus();
      return activeWindow;
    }
    const api = resolveRoamApi();
    const searchSession = getSession();
    reveal.clear();
    activeWindow = createSearchWindow({
      roamApi: api,
      searchSession,
      getSettings: () => readSettings(extensionAPI),
      storage: getStorage(),
      settingsApi: extensionAPI.settings,
      graphName: graphName(),
      reveal,
      searchLogger,
      onClose: () => {
        activeWindow = null;
      }
    });
    return activeWindow;
  }
  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: SEARCH_COMMAND_LABEL,
    callback: () => {
      openWindow();
    }
  });
  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: COPY_STATS_COMMAND_LABEL,
    callback: async () => {
      searchLogger.flush();
      const entries = loadLog(getStorage(), logKey(graphName()));
      await copyStatsText(JSON.stringify(summarizeLog(entries), null, 2));
    }
  });
  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: CLEAR_LOG_COMMAND_LABEL,
    callback: () => {
      searchLogger.reset();
      clearLog(getStorage(), logKey(graphName()));
    }
  });
  lifecycle.add(() => {
    closeWindow();
    searchLogger.reset();
    reveal.clear();
    if (session) {
      session.clearAllCaches();
      session = null;
    }
  });
  return {
    openWindow,
    closeWindow,
    getSession,
    getSettings: () => readSettings(extensionAPI)
  };
}

// src/lifecycle.js
function isPromiseLike(value) {
  return value != null && typeof value.then === "function";
}
async function callSafely(disposer) {
  const result = disposer();
  if (isPromiseLike(result)) await result;
}
function createLifecycle() {
  let disposed = false;
  const disposers = [];
  const add = (disposer) => {
    if (typeof disposer !== "function") throw new TypeError("A disposer must be a function");
    if (disposed) {
      void callSafely(disposer).catch((error) => console.error("[strata] Late cleanup failed", error));
      return disposer;
    }
    disposers.push(disposer);
    return disposer;
  };
  return {
    get disposed() {
      return disposed;
    },
    add,
    async command(commandApi, config) {
      if (!commandApi?.addCommand || !commandApi?.removeCommand) {
        throw new TypeError("A command API with addCommand/removeCommand is required");
      }
      await commandApi.addCommand(config);
      add(() => commandApi.removeCommand({ label: config.label }));
    },
    event(target, type, listener, options) {
      target.addEventListener(type, listener, options);
      add(() => target.removeEventListener(type, listener, options));
      return listener;
    },
    interval(callback, delay, ...args) {
      const id = globalThis.setInterval(callback, delay, ...args);
      add(() => globalThis.clearInterval(id));
      return id;
    },
    timeout(callback, delay, ...args) {
      const id = globalThis.setTimeout(callback, delay, ...args);
      add(() => globalThis.clearTimeout(id));
      return id;
    },
    observer(observer, target, options) {
      observer.observe(target, options);
      add(() => observer.disconnect());
      return observer;
    },
    node(node, parent = globalThis.document?.body) {
      if (!parent) throw new Error("A parent node is required outside the browser");
      parent.append(node);
      add(() => node.remove());
      return node;
    },
    pullWatch(dataApi, pattern, entity, callback) {
      if (!dataApi?.addPullWatch || !dataApi?.removePullWatch) {
        throw new TypeError("A Roam data API with addPullWatch/removePullWatch is required");
      }
      dataApi.addPullWatch(pattern, entity, callback);
      add(() => dataApi.removePullWatch(pattern, entity, callback));
      return callback;
    },
    async settingsPanel(extensionAPI, config) {
      await extensionAPI.settings.panel.create(config);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      const errors = [];
      for (const disposer of disposers.splice(0).reverse()) {
        try {
          await callSafely(disposer);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, "One or more extension cleanups failed");
    }
  };
}

// src/extension.js
var BUILD_VERSION = true ? "0.7.0" : null;
var activeLifecycle = null;
function resolveVersion(extension) {
  return BUILD_VERSION || extension?.version || "development";
}
function installVersionFlag(win, version) {
  if (!win) return () => {
  };
  win.__ROAM_STRATA_VERSION = version;
  return () => {
    if (win.__ROAM_STRATA_VERSION === version) {
      delete win.__ROAM_STRATA_VERSION;
    }
  };
}
function installTestHook(win, runtime) {
  if (!win) return () => {
  };
  const hook = {
    getSession: () => runtime.getSession(),
    getSettings: () => runtime.getSettings(),
    openWindow: () => runtime.openWindow(),
    closeWindow: () => runtime.closeWindow()
  };
  win.__STRATA_TEST__ = hook;
  return () => {
    if (win.__STRATA_TEST__ === hook) {
      delete win.__STRATA_TEST__;
    }
  };
}
async function onload({ extensionAPI, extension }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();
  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  const version = resolveVersion(extension);
  try {
    await initializeSettings(extensionAPI);
    await lifecycle.settingsPanel(extensionAPI, createSettingsPanel());
    const runtime = await installStrataFeature({ extensionAPI, lifecycle });
    const win = globalThis.window;
    const registration = createStrataExtensionTools({ runtime, version });
    lifecycle.add(installStrataExtensionTools(win, registration));
    lifecycle.add(installVersionFlag(win, version));
    if (extensionAPI.__test === true) {
      lifecycle.add(installTestHook(win, runtime));
    }
    console.info(`[strata] Loaded v${version}`);
  } catch (error) {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }
  return async () => {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose();
  };
}
async function onunload() {
  const lifecycle = activeLifecycle;
  activeLifecycle = null;
  if (lifecycle) await lifecycle.dispose();
  console.info("[strata] Unloaded");
}
var extension_default = { onload, onunload };
export {
  extension_default as default,
  onload,
  onunload
};
