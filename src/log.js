export const LOG_MAX_ENTRIES = 2000;
export const LOG_IDLE_MS = 3000;
export const LOG_REPHRASE_WINDOW_MS = 60_000;

export function logKey(graphName) {
  return `strata:log:${graphName}`;
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!Number.isFinite(raw.at)) return null;
  const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0);
  const rank = Number.isFinite(raw.openedRank) && raw.openedRank >= 1 ? Math.trunc(raw.openedRank) : null;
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
    openedRank: rank,
    openedFromGroup: Boolean(raw.openedFromGroup),
    openedFromLikely: Boolean(raw.openedFromLikely),
    openedFromMeaning: Boolean(raw.openedFromMeaning),
    sidebar: Boolean(raw.sidebar),
    copied: Boolean(raw.copied),
    rephrased: Boolean(raw.rephrased),
  };
}

export function loadLog(storage, key) {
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

export function saveLog(storage, key, entries) {
  if (typeof storage?.setItem !== "function") return false;
  try {
    const trimmed = entries.length > LOG_MAX_ENTRIES
      ? entries.slice(entries.length - LOG_MAX_ENTRIES)
      : entries;
    storage.setItem(key, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

export function clearLog(storage, key) {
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
  const excludes = (Array.isArray(query?.exclude) ? query.exclude.length : 0)
    + (Array.isArray(query?.refExclude) ? query.refExclude.length : 0);
  return { words, phrases, refs, scopes, excludes };
}

function extractMemoryWords(query) {
  const set = new Set();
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

export function summarizeLog(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const n = list.length;
  const share = (count) => (n === 0 ? 0 : Number((count / n).toFixed(4)));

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
      shareOpenedFromMeaning: share(openedFromMeaning),
    },
    entries: list,
  };
}

export function createSearchLogger({
  storage = null,
  getStorage = null,
  key = null,
  getKey = null,
  isEnabled = () => false,
  now = () => Date.now(),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  let pending = null;
  let timerId = null;
  let lastUnopened = null;

  const resolveStorage = () => (typeof getStorage === "function" ? getStorage() : storage);
  const resolveKey = () => (typeof getKey === "function" ? getKey() : key);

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
    if (
      lastUnopened
      && current.entry.at - lastUnopened.at <= LOG_REPHRASE_WINDOW_MS
      && sharesWord(current.words, lastUnopened.words)
    ) {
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
    corrected = false,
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
    const resolvedExact = exactTotal === null || exactTotal === undefined
      ? Math.max(0, total - formTotal)
      : exactTotal;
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
        rephrased: false,
      },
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

  function noteOpen({ rank = null, sidebar = false, fromGroup = false, fromLikely = false, fromMeaning = false } = {}) {
    if (!isEnabled() || !pending) return;
    pending.entry.opened = true;
    pending.entry.openedRank = typeof rank === "number" && rank >= 1 ? Math.trunc(rank) : null;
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
