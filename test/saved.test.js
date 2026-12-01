import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSavedRows,
  canPin,
  countNew,
  formatSavedMeta,
  loadPinned,
  loadRecent,
  markPinnedOpened,
  PINNED_MAX,
  pinSearch,
  RECENT_MAX,
  recentKey,
  recordRecent,
  SAVED_SETTING,
  SEEN_MAX,
  savePinned,
  unpinSearch,
} from "../src/saved.js";

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function fakeSettings({ canSet = true, value = null } = {}) {
  const store = new Map();
  if (value !== null) store.set(SAVED_SETTING, value);
  return {
    canSet,
    store,
    get: (key) => store.get(key) ?? null,
    set: async (key, next) => {
      store.set(key, next);
    },
  };
}

test("recent keeps the last 8 distinct queries, newest first, per graph key", () => {
  const storage = fakeStorage();
  const key = recentKey("Svy");
  assert.equal(key, "strata:recent:Svy");
  for (let i = 0; i < 10; i += 1) recordRecent(storage, key, { query: `q${i}`, total: i, at: i });
  recordRecent(storage, key, { query: "  q5  ", total: 99, at: 100 });
  const list = loadRecent(storage, key);
  assert.equal(list.length, RECENT_MAX);
  assert.deepEqual(list.map((item) => item.query), ["q5", "q9", "q8", "q7", "q6", "q4", "q3", "q2"]);
  assert.deepEqual(list[0], { query: "q5", total: 99, at: 100 });
  assert.deepEqual(recordRecent(storage, key, { query: "   ", total: 1, at: 1 }).map((item) => item.query), list.map((item) => item.query));
});

test("recent survives broken or missing storage", () => {
  assert.deepEqual(loadRecent(null, "k"), []);
  assert.deepEqual(loadRecent(fakeStorage({ k: "{nope" }), "k"), []);
  assert.deepEqual(loadRecent(fakeStorage({ k: "{}" }), "k"), []);
  const throwing = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(loadRecent(throwing, "k"), []);
  assert.deepEqual(recordRecent(throwing, "k", { query: "a", total: 1, at: 1 }), [{ query: "a", total: 1, at: 1 }]);
});

test("pinning seeds the top uids, caps at 10, and refuses duplicates", () => {
  const uids = Array.from({ length: 60 }, (_, i) => `u${i}`);
  const first = pinSearch([], { query: " pepper salt ", uids, total: 80, now: 5 });
  assert.equal(first.status, "pinned");
  assert.equal(first.list[0].query, "pepper salt");
  assert.equal(first.list[0].seenUids.length, SEEN_MAX);
  assert.equal(first.list[0].total, 80);
  assert.equal(first.list[0].lastOpenedAt, 5);
  assert.equal(countNew(first.list[0], uids), 0, "a fresh pin starts at 0 new");

  assert.equal(pinSearch(first.list, { query: "pepper salt", uids, total: 1, now: 9 }).status, "exists");

  let list = [];
  for (let i = 0; i < PINNED_MAX; i += 1) list = pinSearch(list, { query: `q${i}`, uids: [], total: 0, now: i }).list;
  assert.equal(list.length, PINNED_MAX);
  const full = pinSearch(list, { query: "one more", uids: [], total: 0, now: 1 });
  assert.equal(full.status, "full");
  assert.equal(full.list.length, PINNED_MAX);

  assert.deepEqual(unpinSearch(list, "q3").map((item) => item.query).includes("q3"), false);
});

test("countNew counts only top-50 uids the pin has not seen", () => {
  const entry = { seenUids: ["a", "b", "c"] };
  assert.equal(countNew(entry, ["a", "x", "b", "y"]), 2);
  assert.equal(countNew(entry, []), 0);
  assert.equal(countNew(null, ["a"]), 1);
  const long = Array.from({ length: 70 }, (_, i) => `n${i}`);
  assert.equal(countNew({ seenUids: [] }, long), SEEN_MAX, "only the top 50 count");
});

test("opening a pinned search updates seenUids, total and lastOpenedAt", () => {
  const list = pinSearch([], { query: "a b", uids: ["u1"], total: 1, now: 1 }).list;
  const next = markPinnedOpened(list, "a b", { uids: ["u1", "u2"], total: 2, now: 50 });
  assert.deepEqual(next[0].seenUids, ["u1", "u2"]);
  assert.equal(next[0].total, 2);
  assert.equal(next[0].lastOpenedAt, 50);
  assert.equal(next[0].pinnedAt, 1);
  assert.equal(markPinnedOpened(list, "zz", { uids: [], total: 0, now: 2 }), list);
});

test("pinned list round-trips through the settings store and drops junk", async () => {
  const settings = fakeSettings();
  assert.equal(canPin(settings), true);
  assert.equal(await savePinned(settings, [{ query: "a", pinnedAt: 1, seenUids: ["x", "x", 3], total: 2, lastOpenedAt: 1 }]), true);
  const loaded = loadPinned(settings);
  assert.deepEqual(loaded, [{ query: "a", pinnedAt: 1, seenUids: ["x"], total: 2, lastOpenedAt: 1 }]);

  assert.deepEqual(loadPinned(fakeSettings({ value: "text" })), []);
  assert.deepEqual(loadPinned(fakeSettings({ value: [{ query: "" }, null, { query: "ok" }] })).map((item) => item.query), ["ok"]);
  assert.deepEqual(loadPinned(null), []);
});

test("canSet false disables pinning and saving", async () => {
  const settings = fakeSettings({ canSet: false });
  assert.equal(canPin(settings), false);
  assert.equal(await savePinned(settings, []), false);
  assert.equal(settings.store.has(SAVED_SETTING), false);
  assert.equal(canPin(null), false);
});

test("saved rows list pinned first, then recent, and meta shows counts and new", () => {
  const pinned = [{ query: "p", total: 4, seenUids: ["a"] }];
  const recent = [{ query: "r", total: 1, at: 1 }, { query: "z", total: null, at: 0 }];
  const rows = buildSavedRows(pinned, recent);
  assert.deepEqual(rows.map((row) => [row.kind, row.query]), [["pinned", "p"], ["recent", "r"], ["recent", "z"]]);
  assert.equal(formatSavedMeta(rows[0]), "4 results");
  rows[0].newCount = 3;
  assert.equal(formatSavedMeta(rows[0]), "4 results · 3 new");
  rows[0].newCount = 0;
  assert.equal(formatSavedMeta(rows[0]), "4 results · 0 new");
  assert.equal(formatSavedMeta(rows[1]), "1 result");
  assert.equal(formatSavedMeta(rows[2]), "");
});
