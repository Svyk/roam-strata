export const RECENT_MAX = 8;
export const PINNED_MAX = 10;
export const SEEN_MAX = 50;
export const SAVED_SETTING = "saved-searches";

export function recentKey(graphName) {
  return `strata:recent:${graphName}`;
}

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function cleanQuery(value) {
  return typeof value === "string" ? value.trim() : "";
}

function cleanUids(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const uid of value) {
    if (typeof uid !== "string" || uid.length === 0 || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
    if (out.length >= SEEN_MAX) break;
  }
  return out;
}

export function loadRecent(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    const seen = new Set();
    for (const item of parsed) {
      const query = cleanQuery(item?.query);
      if (!query || seen.has(query)) continue;
      seen.add(query);
      out.push({ query, total: finiteNumber(item.total, null), at: finiteNumber(item.at, 0) });
      if (out.length >= RECENT_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

// Newest first, distinct by query, at most RECENT_MAX. Saves best effort and returns the new list.
export function recordRecent(storage, key, { query, total, at }) {
  const clean = cleanQuery(query);
  const current = loadRecent(storage, key);
  if (!clean) return current;
  const next = [
    { query: clean, total: finiteNumber(total, null), at: finiteNumber(at, 0) },
    ...current.filter((item) => item.query !== clean),
  ].slice(0, RECENT_MAX);
  try {
    storage?.setItem?.(key, JSON.stringify(next));
  } catch {
    // Storage can be missing or full; recent searches are a convenience.
  }
  return next;
}

export function canPin(settings) {
  return Boolean(settings) && settings.canSet !== false && typeof settings.set === "function";
}

export function loadPinned(settings) {
  let raw = null;
  try {
    raw = settings?.get?.(SAVED_SETTING);
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const query = cleanQuery(item?.query);
    if (!query || seen.has(query)) continue;
    seen.add(query);
    out.push({
      query,
      pinnedAt: finiteNumber(item.pinnedAt, 0),
      seenUids: cleanUids(item.seenUids),
      total: finiteNumber(item.total, 0),
      lastOpenedAt: finiteNumber(item.lastOpenedAt, 0),
    });
    if (out.length >= PINNED_MAX) break;
  }
  return out;
}

export async function savePinned(settings, list) {
  if (!canPin(settings)) return false;
  try {
    await settings.set(SAVED_SETTING, list);
    return true;
  } catch {
    return false;
  }
}

// status: "pinned" | "exists" | "full". seenUids starts as the current top results, so the pin starts at 0 new.
export function pinSearch(list, { query, uids, total, now }) {
  const clean = cleanQuery(query);
  if (!clean) return { list, status: "exists" };
  if (list.some((item) => item.query === clean)) return { list, status: "exists" };
  if (list.length >= PINNED_MAX) return { list, status: "full" };
  const entry = {
    query: clean,
    pinnedAt: now,
    seenUids: cleanUids(uids),
    total: finiteNumber(total, 0),
    lastOpenedAt: now,
  };
  return { list: [...list, entry], status: "pinned" };
}

export function unpinSearch(list, query) {
  return list.filter((item) => item.query !== query);
}

export function markPinnedOpened(list, query, { uids, total, now }) {
  let changed = false;
  const next = list.map((item) => {
    if (item.query !== query) return item;
    changed = true;
    return { ...item, seenUids: cleanUids(uids), total: finiteNumber(total, item.total), lastOpenedAt: now };
  });
  return changed ? next : list;
}

// Top results the pinned search did not hold when it was last opened.
export function countNew(entry, uids) {
  const seen = new Set(entry?.seenUids || []);
  let count = 0;
  for (const uid of (uids || []).slice(0, SEEN_MAX)) {
    if (!seen.has(uid)) count += 1;
  }
  return count;
}

// Pinned rows first, then recent rows. newCount stays null until a pinned row is refreshed.
export function buildSavedRows(pinned, recent) {
  const rows = [];
  for (const item of pinned) {
    rows.push({
      kind: "pinned",
      query: item.query,
      total: item.total,
      newCount: null,
      seenUids: item.seenUids,
    });
  }
  for (const item of recent) {
    rows.push({ kind: "recent", query: item.query, total: item.total, newCount: null, seenUids: [] });
  }
  return rows;
}

export function formatSavedMeta(row) {
  const parts = [];
  if (Number.isFinite(row.total)) parts.push(`${row.total} ${row.total === 1 ? "result" : "results"}`);
  if (row.kind === "pinned" && Number.isFinite(row.newCount)) parts.push(`${row.newCount} new`);
  return parts.join(" · ");
}
