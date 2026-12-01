export const FRECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
export const FRECENCY_MAX_ENTRIES = 500;

export function frecencyKey(graphName) {
  return `strata:opens:${graphName}`;
}

export function currentScore(entry, now) {
  if (!entry || typeof entry.s !== "number" || typeof entry.last !== "number") return 0;
  const age = Math.max(0, now - entry.last);
  return entry.s * 0.5 ** (age / FRECENCY_HALF_LIFE_MS);
}

function sanitize(raw) {
  const entries = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return entries;
  for (const [uid, entry] of Object.entries(raw)) {
    if (
      entry
      && typeof entry === "object"
      && Number.isFinite(entry.s)
      && Number.isFinite(entry.last)
      && entry.s > 0
    ) {
      entries[uid] = { s: entry.s, last: entry.last };
    }
  }
  return entries;
}

export function loadFrecency(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return {};
    return sanitize(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveFrecency(storage, key, entries) {
  if (typeof storage?.setItem !== "function") return false;
  try {
    storage.setItem(key, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

// { uid: score } at time `now`.
export function frecencyScores(entries, now) {
  const scores = {};
  for (const [uid, entry] of Object.entries(entries || {})) {
    const score = currentScore(entry, now);
    if (score > 0) scores[uid] = score;
  }
  return scores;
}

// Returns a new entries object with one more open for `uid`, keeping at most
// FRECENCY_MAX_ENTRIES (the lowest current score goes first).
export function recordOpen(entries, uid, now, maxEntries = FRECENCY_MAX_ENTRIES) {
  if (typeof uid !== "string" || uid.length === 0) return { ...(entries || {}) };
  const next = { ...(entries || {}) };
  next[uid] = { s: currentScore(next[uid], now) + 1, last: now };
  const uids = Object.keys(next);
  if (uids.length > maxEntries) {
    uids.sort((a, b) => (currentScore(next[a], now) - currentScore(next[b], now)) || (a < b ? -1 : 1));
    for (let i = 0; i < uids.length - maxEntries; i += 1) delete next[uids[i]];
  }
  return next;
}
