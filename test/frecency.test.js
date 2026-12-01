import assert from "node:assert/strict";
import test from "node:test";

import {
  currentScore,
  FRECENCY_HALF_LIFE_MS,
  FRECENCY_MAX_ENTRIES,
  frecencyKey,
  frecencyScores,
  loadFrecency,
  recordOpen,
  saveFrecency,
} from "../src/frecency.js";

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, value); },
  };
}

test("key is per graph", () => {
  assert.equal(frecencyKey("Readwisenotes"), "strata:opens:Readwisenotes");
});

test("score halves every 14 days and never grows when the clock goes backwards", () => {
  const entry = { s: 4, last: 1_000_000 };
  assert.equal(currentScore(entry, 1_000_000), 4);
  assert.equal(currentScore(entry, 1_000_000 + FRECENCY_HALF_LIFE_MS), 2);
  assert.equal(currentScore(entry, 1_000_000 + 2 * FRECENCY_HALF_LIFE_MS), 1);
  assert.equal(currentScore(entry, 500_000), 4);
  assert.equal(currentScore(null, 1), 0);
});

test("recording an open adds one to the decayed score and stamps the time", () => {
  let entries = recordOpen({}, "abc", 0);
  assert.deepEqual(entries, { abc: { s: 1, last: 0 } });
  entries = recordOpen(entries, "abc", FRECENCY_HALF_LIFE_MS);
  assert.equal(entries.abc.s, 1.5);
  assert.equal(entries.abc.last, FRECENCY_HALF_LIFE_MS);
  assert.deepEqual(recordOpen(entries, "", 5), entries);
});

test("eviction keeps 500 entries and drops the lowest current score", () => {
  let entries = {};
  for (let i = 0; i < FRECENCY_MAX_ENTRIES; i += 1) entries = recordOpen(entries, `u${i}`, 1000 + i);
  // u0 is the oldest and has decayed the most by the time of the next open.
  entries = recordOpen(entries, "fresh", 1000 + FRECENCY_MAX_ENTRIES + 7 * 24 * 3600 * 1000);
  assert.equal(Object.keys(entries).length, FRECENCY_MAX_ENTRIES);
  assert.equal("u0" in entries, false);
  assert.equal("fresh" in entries, true);
  assert.equal("u499" in entries, true);
});

test("a heavily opened entry survives eviction pressure", () => {
  let entries = {};
  for (let i = 0; i < 10; i += 1) entries = recordOpen(entries, "favourite", 5000);
  for (let i = 0; i < FRECENCY_MAX_ENTRIES + 20; i += 1) entries = recordOpen(entries, `x${i}`, 5000);
  assert.equal("favourite" in entries, true);
  assert.equal(Object.keys(entries).length, FRECENCY_MAX_ENTRIES);
});

test("scores map is uid to current score and skips dead entries", () => {
  const now = 3 * FRECENCY_HALF_LIFE_MS;
  const scores = frecencyScores({ a: { s: 8, last: 0 }, b: { s: 2, last: now }, c: { s: 0, last: now } }, now);
  assert.deepEqual(scores, { a: 1, b: 2 });
});

test("load and save are failure tolerant", () => {
  const key = frecencyKey("g");
  const storage = memoryStorage();
  assert.deepEqual(loadFrecency(storage, key), {});
  assert.equal(saveFrecency(storage, key, { a: { s: 1, last: 5 } }), true);
  assert.deepEqual(loadFrecency(storage, key), { a: { s: 1, last: 5 } });

  storage.data.set(key, "{not json");
  assert.deepEqual(loadFrecency(storage, key), {});
  storage.data.set(key, JSON.stringify({ ok: { s: 2, last: 1 }, bad: { s: "x" }, neg: { s: -1, last: 1 }, arr: 5 }));
  assert.deepEqual(loadFrecency(storage, key), { ok: { s: 2, last: 1 } });
  storage.data.set(key, "[1,2]");
  assert.deepEqual(loadFrecency(storage, key), {});

  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.deepEqual(loadFrecency(throwing, key), {});
  assert.equal(saveFrecency(throwing, key, {}), false);
  assert.deepEqual(loadFrecency(undefined, key), {});
  assert.equal(saveFrecency(undefined, key, {}), false);
});
