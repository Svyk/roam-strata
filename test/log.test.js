import assert from "node:assert/strict";
import test from "node:test";

import {
  clearLog,
  createSearchLogger,
  loadLog,
  LOG_IDLE_MS,
  LOG_MAX_ENTRIES,
  LOG_REPHRASE_WINDOW_MS,
  logKey,
  summarizeLog,
} from "../src/log.js";
import { parseQuery } from "../src/query.js";

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function makeFakeTimers() {
  let seq = 0;
  const active = new Map();
  return {
    setTimer(fn, ms) {
      const id = ++seq;
      active.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      active.delete(id);
    },
    fireAll() {
      for (const [id, item] of [...active.entries()]) {
        active.delete(id);
        item.fn();
      }
    },
    get pendingCount() {
      return active.size;
    },
  };
}

test("v0.4 log: records counts and booleans only with zero query text, uids or titles, and respects setting off", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 10_000;
  let enabled = false;

  const logger = createSearchLogger({
    storage,
    key: logKey("MyGraph"),
    isEnabled: () => enabled,
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  // Setting off -> logs nothing
  const parsedOff = parseQuery('secretword "secret phrase" [[Secret Page]] in:[[Private]] -secretExcl');
  logger.noteSearch({
    query: parsedOff,
    total: 5,
    exactTotal: 3,
    formTotal: 2,
    weak: false,
    corrected: false,
  });
  logger.flush();
  assert.deepEqual(loadLog(storage, logKey("MyGraph")), []);

  // Turn setting on
  enabled = true;
  const parsed = parseQuery('secretword another "secret phrase" [[Secret Page]] in:[[Private]] -secretExcl -[[SecretRef]]');
  logger.noteSearch({
    query: parsed,
    total: 5,
    exactTotal: 3,
    formTotal: 2,
    weak: false,
    corrected: true,
  });
  assert.equal(timers.pendingCount, 1);
  timers.fireAll();

  const rawJson = storage.getItem("strata:log:MyGraph");
  assert.ok(rawJson);
  for (const forbidden of ["secretword", "another", "secret phrase", "Secret Page", "Private", "secretExcl", "SecretRef"]) {
    assert.equal(rawJson.includes(forbidden), false, `log must never store "${forbidden}"`);
  }

  const entries = loadLog(storage, "strata:log:MyGraph");
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], {
    at: 10_000,
    words: 2,
    phrases: 1,
    refs: 1,
    scopes: 1,
    excludes: 2,
    total: 5,
    exactTotal: 3,
    formTotal: 2,
    meaningCount: 0,
    weak: false,
    nearFirst: false,
    corrected: true,
    opened: false,
    openedRank: null,
    openedFromGroup: false,
    openedFromLikely: false,
    openedFromMeaning: false,
    sidebar: false,
    copied: false,
    rephrased: false,
  });

  // Turning setting off stops further logging and does NOT delete the log
  enabled = false;
  clock += 5_000;
  logger.noteSearch({ query: parseQuery("second"), total: 1, exactTotal: 1, formTotal: 0, weak: false, corrected: false });
  logger.flush();
  assert.equal(loadLog(storage, "strata:log:MyGraph").length, 1);

  // clearLog empties it
  clearLog(storage, "strata:log:MyGraph");
  assert.deepEqual(loadLog(storage, "strata:log:MyGraph"), []);
});

test("v0.4 log: debounces rapid searches until open, copy, close or 3 s idle", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 1_000;

  const logger = createSearchLogger({
    storage,
    key: logKey("G"),
    isEnabled: () => true,
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  // Rapid typing: first search superseded before 3s
  logger.noteSearch({ query: parseQuery("pepp"), total: 10, exactTotal: 10, formTotal: 0, weak: false, corrected: false });
  clock += 400;
  logger.noteSearch({ query: parseQuery("pepper steak"), total: 2, exactTotal: 2, formTotal: 0, weak: false, corrected: false });
  assert.equal(loadLog(storage, logKey("G")).length, 0, "not flushed yet");

  // User opens result at rank 2 in sidebar -> flushes immediately as 1 entry
  logger.noteOpen({ rank: 2, sidebar: true, fromGroup: false });
  let entries = loadLog(storage, logKey("G"));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].words, 2);
  assert.equal(entries[0].opened, true);
  assert.equal(entries[0].openedRank, 2);
  assert.equal(entries[0].sidebar, true);
  assert.equal(entries[0].openedFromGroup, false);

  // Closing after open does not duplicate the entry
  logger.flush();
  assert.equal(loadLog(storage, logKey("G")).length, 1);

  // Copy flushes immediately with copied: true
  clock += 5_000;
  logger.noteSearch({ query: parseQuery("salt"), total: 1, exactTotal: 1, formTotal: 0, weak: false, corrected: false });
  logger.noteCopy();
  entries = loadLog(storage, logKey("G"));
  assert.equal(entries.length, 2);
  assert.equal(entries[1].copied, true);
  assert.equal(entries[1].opened, false);
  assert.equal(LOG_IDLE_MS, 3000);
});

test("v0.4 log: rephrased marks prior unopened search within 60 s sharing a word, not across opens or > 60 s", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 100_000;

  const logger = createSearchLogger({
    storage,
    key: logKey("G"),
    isEnabled: () => true,
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  // Search 1: unopened, flushed after 3 s
  logger.noteSearch({ query: parseQuery("pepper sauna"), total: 0, exactTotal: 0, formTotal: 0, weak: false, corrected: false });
  timers.fireAll();

  // Search 2 within 60 s shares "pepper" -> marks Search 1 rephrased: true
  clock += 20_000;
  logger.noteSearch({ query: parseQuery("pepper steak"), total: 3, exactTotal: 3, formTotal: 0, weak: false, corrected: false });
  logger.noteOpen({ rank: 1, sidebar: false, fromGroup: false });

  // Search 3 within 60 s shares "pepper", but Search 2 WAS opened -> Search 2 stays rephrased: false
  clock += 10_000;
  logger.noteSearch({ query: parseQuery("pepper garlic"), total: 0, exactTotal: 0, formTotal: 0, weak: false, corrected: false });
  timers.fireAll();

  // Search 4 after 61 s shares "pepper" -> too late (> 60 s), Search 3 stays rephrased: false
  clock += LOG_REPHRASE_WINDOW_MS + 1000;
  logger.noteSearch({ query: parseQuery("pepper salt"), total: 1, exactTotal: 1, formTotal: 0, weak: false, corrected: false });
  timers.fireAll();

  const entries = loadLog(storage, logKey("G"));
  assert.equal(entries.length, 4);
  assert.equal(entries[0].rephrased, true, "Search 1 was rephrased within 60 s");
  assert.equal(entries[1].rephrased, false, "Search 2 had an open");
  assert.equal(entries[2].rephrased, false, "Search 4 was > 60 s later");
  assert.equal(entries[3].rephrased, false);
});

test("v0.4 log: caps at 2000 entries dropping oldest, survives storage errors, and summarizes stats", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 1;
  const logger = createSearchLogger({
    storage,
    key: logKey("G"),
    isEnabled: () => true,
    now: () => (clock += 100_000),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  // Pre-seed 2000 entries
  const seed = Array.from({ length: LOG_MAX_ENTRIES }, (_, i) => ({
    at: i + 1,
    words: 1,
    phrases: 0,
    refs: 0,
    scopes: 0,
    excludes: 0,
    total: 1,
    exactTotal: 1,
    formTotal: 0,
    weak: false,
    corrected: false,
    opened: false,
    openedRank: null,
    openedFromGroup: false,
    sidebar: false,
    copied: false,
    rephrased: false,
  }));
  storage.setItem(logKey("G"), JSON.stringify(seed));

  logger.noteSearch({ query: parseQuery("alpha"), total: 2, exactTotal: 2, formTotal: 0, weak: false, corrected: false });
  logger.flush();
  const after = loadLog(storage, logKey("G"));
  assert.equal(after.length, LOG_MAX_ENTRIES);
  assert.equal(after[0].at, 2, "oldest entry dropped");
  assert.equal(after.at(-1).total, 2);

  // Storage throwing errors never throws
  const brokenStorage = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("quota"); },
    removeItem() { throw new Error("denied"); },
  };
  assert.deepEqual(loadLog(brokenStorage, logKey("G")), []);
  assert.doesNotThrow(() => clearLog(brokenStorage, logKey("G")));

  // Summary calculation
  const report = summarizeLog([
    { total: 5, opened: true, openedRank: 1, openedFromGroup: false, rephrased: false, corrected: true, weak: false },
    { total: 0, opened: true, openedRank: 3, openedFromGroup: true, rephrased: false, corrected: false, weak: true },
    { total: 2, opened: true, openedRank: 7, openedFromGroup: false, rephrased: false, corrected: false, weak: false },
    { total: 0, opened: false, openedRank: null, openedFromGroup: false, rephrased: true, corrected: false, weak: true },
    { total: 12, opened: true, openedRank: 12, openedFromGroup: false, rephrased: false, corrected: false, weak: false },
  ]);
  assert.equal(report.summary.entries, 5);
  assert.equal(report.summary.shareWithResult, 0.6);
  assert.equal(report.summary.shareOpened, 0.8);
  assert.deepEqual(report.summary.openedRankHistogram, { "1": 1, "2-3": 1, "4-10": 1, "11+": 1 });
  assert.equal(report.summary.shareRephrased, 0.2);
  assert.equal(report.summary.shareCorrected, 0.2);
  assert.equal(report.summary.shareWeak, 0.4);
  assert.equal(report.summary.shareOpenedFromGroup, 0.2);
  assert.equal(report.summary.shareOpenedFromMeaning, 0);
  assert.equal(report.entries.length, 5);
});

test("v0.6 log: records meaningCount and openedFromMeaning without storing any text", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 50_000;

  const logger = createSearchLogger({
    storage,
    key: logKey("MeaningGraph"),
    isEnabled: () => true,
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  logger.noteSearch({ query: parseQuery("paraphrase secret query"), total: 0, exactTotal: 0, formTotal: 0 });
  logger.noteMeaning(6);
  logger.noteOpen({ rank: 1, sidebar: false, fromGroup: false, fromMeaning: true });

  clock += 5_000;
  logger.noteSearch({ query: parseQuery("second secret"), total: 3, exactTotal: 3, formTotal: 0 });
  logger.noteMeaning(4);
  timers.fireAll();

  const raw = storage.getItem("strata:log:MeaningGraph");
  assert.equal(raw.includes("paraphrase"), false);
  assert.equal(raw.includes("secret"), false);

  const entries = loadLog(storage, "strata:log:MeaningGraph");
  assert.equal(entries.length, 2);
  assert.equal(entries[0].total, 0);
  assert.equal(entries[0].meaningCount, 6);
  assert.equal(entries[0].opened, true);
  assert.equal(entries[0].openedFromMeaning, true);
  assert.equal(entries[0].openedFromGroup, false);

  assert.equal(entries[1].total, 3);
  assert.equal(entries[1].meaningCount, 4);
  assert.equal(entries[1].opened, false);
  assert.equal(entries[1].openedFromMeaning, false);

  const summary = summarizeLog(entries).summary;
  assert.equal(summary.shareWithResult, 0.5);
  assert.equal(summary.shareOpenedFromMeaning, 0.5);
});

test("v0.6.1 §5 log: records openedFromLikely and nearFirst booleans with zero text", () => {
  const storage = fakeStorage();
  const timers = makeFakeTimers();
  let clock = 70_000;

  const logger = createSearchLogger({
    storage,
    key: logKey("LikelyGraph"),
    isEnabled: () => true,
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  logger.noteSearch({
    query: parseQuery("alpha beta sauna"),
    total: 0,
    exactTotal: 0,
    formTotal: 0,
    weak: true,
    nearFirst: true,
  });
  logger.noteMeaning(5);
  logger.noteOpen({ rank: 1, sidebar: false, fromGroup: false, fromLikely: true, fromMeaning: false });

  clock += 5_000;
  logger.noteSearch({
    query: parseQuery("gamma delta omega"),
    total: 0,
    exactTotal: 0,
    formTotal: 0,
    weak: true,
    nearFirst: false,
  });
  timers.fireAll();

  const raw = storage.getItem("strata:log:LikelyGraph");
  for (const forbidden of ["alpha", "beta", "sauna", "gamma", "delta", "omega"]) {
    assert.equal(raw.includes(forbidden), false, `log must never store "${forbidden}"`);
  }

  const entries = loadLog(storage, "strata:log:LikelyGraph");
  assert.equal(entries.length, 2);
  assert.equal(entries[0].nearFirst, true);
  assert.equal(entries[0].openedFromLikely, true);
  assert.equal(entries[0].openedFromGroup, false);
  assert.equal(entries[0].openedFromMeaning, false);

  assert.equal(entries[1].nearFirst, false);
  assert.equal(entries[1].openedFromLikely, false);

  const summary = summarizeLog(entries).summary;
  assert.equal(summary.shareNearFirst, 0.5);
  assert.equal(summary.shareOpenedFromLikely, 0.5);
});
