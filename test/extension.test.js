import assert from "node:assert/strict";
import test from "node:test";

import extension from "../src/extension.js";
import { createSettingsPanel, parseHiddenBranches, parseLevels, readSettings } from "../src/settings.js";

function fakeExtensionApi() {
  const values = new Map();
  const calls = [];
  return {
    calls,
    settings: {
      canSet: true,
      get: (key) => values.get(key) ?? null,
      set: async (key, value) => { values.set(key, value); calls.push(["setting:set", key, value]); return null; },
      panel: {
        create: async (config) => { calls.push(["panel:create", config.tabTitle]); return null; },
      },
    },
    ui: {
      commandPalette: {
        addCommand: async ({ label }) => { calls.push(["command:add", label]); return null; },
        removeCommand: async ({ label }) => { calls.push(["command:remove", label]); return null; },
      },
    },
    ai: {
      addTool: () => {
        throw new Error("Strata must never call extensionAPI.ai.addTool");
      },
    },
  };
}

test("extension exports the Roam lifecycle contract and survives repeated unload", async () => {
  assert.equal(typeof extension.onload, "function");
  assert.equal(typeof extension.onunload, "function");

  const api = fakeExtensionApi();
  const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "test" } });
  assert.equal(typeof cleanup, "function");
  await cleanup();
  await extension.onunload();
  await extension.onunload();

  assert.equal(api.calls.filter(([name]) => name === "command:add").length, 3);
  assert.equal(api.calls.filter(([name]) => name === "command:remove").length, 3);
  assert.deepEqual(api.calls.slice(0, 15), [
    ["setting:set", "levels", "4"],
    ["setting:set", "search-code", false],
    ["setting:set", "preview", true],
    ["setting:set", "follow-refs", true],
    ["setting:set", "hidden-branches", ""],
    ["setting:set", "reveal", true],
    ["setting:set", "word-forms", true],
    ["setting:set", "search-log", false],
    ["setting:set", "follow-page-links", true],
    ["setting:set", "search-by-meaning", true],
    ["setting:set", "show-scores", true],
    ["panel:create", "Strata"],
    ["command:add", "Strata: Search across blocks"],
    ["command:add", "Strata: Copy search stats"],
    ["command:add", "Strata: Clear search log"],
  ]);
});

test("a second load disposes the previous runtime before registering again", async () => {
  const firstApi = fakeExtensionApi();
  const secondApi = fakeExtensionApi();

  await extension.onload({ extensionAPI: firstApi, extension: { version: "one" } });
  const cleanup = await extension.onload({ extensionAPI: secondApi, extension: { version: "two" } });

  assert.equal(firstApi.calls.filter(([name]) => name === "command:remove").length, 3);
  assert.equal(secondApi.calls.filter(([name]) => name === "command:add").length, 3);
  await cleanup();
});

test("settings fall back to defaults when unset and clamp levels to 2..8", () => {
  const emptyApi = { settings: { get: () => null } };
  assert.deepEqual(readSettings(emptyApi), {
    levels: 4,
    searchCode: false,
    preview: true,
    followRefs: true,
    hiddenBranches: [],
    reveal: true,
    wordForms: true,
    searchLog: false,
    followPageLinks: true,
    searchByMeaning: true,
    showScores: true,
  });

  const offApi = {
    settings: {
      get: (id) => (id === "follow-refs" ? false : null),
    },
  };
  assert.equal(readSettings(offApi).followRefs, false);

  const v03Api = {
    settings: {
      get: (id) => ({ "hidden-branches": "Private, [[Journal, old]]", reveal: false })[id] ?? null,
    },
  };
  assert.deepEqual(readSettings(v03Api).hiddenBranches, ["Private", "Journal, old"]);
  assert.equal(readSettings(v03Api).reveal, false);

  assert.equal(parseLevels("1"), 2);
  assert.equal(parseLevels("6"), 6);
  assert.equal(parseLevels("99"), 8);
  assert.equal(parseLevels("bad"), 4);

  const panel = createSettingsPanel();
  assert.equal(panel.tabTitle, "Strata");
  assert.deepEqual(panel.settings.map((s) => s.id), [
    "levels",
    "search-code",
    "preview",
    "follow-refs",
    "hidden-branches",
    "reveal",
    "word-forms",
    "search-log",
    "follow-page-links",
    "search-by-meaning",
    "show-scores",
  ]);
  assert.equal(panel.settings[3].name, "Follow block references");
  assert.equal(panel.settings[3].action.type, "switch");
  assert.equal(panel.settings[4].name, "Hidden branches");
  assert.equal(panel.settings[4].action.type, "input");
  assert.equal(panel.settings[5].name, "Unfold to show findings");
  assert.equal(panel.settings[5].action.type, "switch");
  assert.equal(panel.settings[6].name, "Match other word forms");
  assert.equal(panel.settings[6].description, "When a word is typed in another form, also show results with its stem, after the exact ones.");
  assert.equal(panel.settings[6].action.type, "switch");
  assert.equal(panel.settings[7].name, "Keep a private search log");
  assert.equal(panel.settings[7].action.type, "switch");
  assert.equal(panel.settings[8].name, "Follow page links");
  assert.equal(panel.settings[8].action.type, "switch");
  assert.equal(panel.settings[9].name, "Search by meaning");
  assert.equal(panel.settings[9].action.type, "switch");
  assert.equal(panel.settings[10].name, "Show scores");
  assert.equal(panel.settings[10].action.type, "switch");
  assert.deepEqual(panel.settings[0].action.items, ["2", "3", "4", "5", "6", "7", "8"]);
  assert.equal(readSettings({ settings: { get: (id) => (id === "word-forms" ? false : null) } }).wordForms, false);
  assert.equal(readSettings({ settings: { get: (id) => (id === "search-log" ? true : null) } }).searchLog, true);
  assert.equal(readSettings({ settings: { get: (id) => (id === "follow-page-links" ? false : null) } }).followPageLinks, false);
  assert.equal(readSettings({ settings: { get: (id) => (id === "search-by-meaning" ? false : null) } }).searchByMeaning, false);
  assert.equal(readSettings({ settings: { get: (id) => (id === "show-scores" ? false : null) } }).showScores, false);
});

test("hidden branches parse commas, bracketed titles with commas, blanks and repeats", () => {
  assert.deepEqual(parseHiddenBranches(""), []);
  assert.deepEqual(parseHiddenBranches(null), []);
  assert.deepEqual(parseHiddenBranches("Private"), ["Private"]);
  assert.deepEqual(parseHiddenBranches(" Private ,, Taxes , Private "), ["Private", "Taxes"]);
  assert.deepEqual(parseHiddenBranches("[[Notes, 2026]], Taxes"), ["Notes, 2026", "Taxes"]);
  assert.deepEqual(parseHiddenBranches("[[Notes on [[Book]]]], Taxes"), ["Notes on [[Book]]", "Taxes"]);
  assert.deepEqual(parseHiddenBranches("[[Unclosed, Taxes"), ["[[Unclosed", "Taxes"]);
});

test("load publishes the registry entry and version flag, and unload removes both", async () => {
  const previousWindow = globalThis.window;
  const fakeWindow = {};
  globalThis.window = fakeWindow;

  try {
    const api = fakeExtensionApi();
    const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "0.1.0" } });

    assert.equal(fakeWindow.__ROAM_STRATA_VERSION, "0.1.0");
    assert.ok(fakeWindow.RoamExtensionTools);
    assert.equal(fakeWindow.RoamExtensionTools["roam-strata"]?.name, "Strata");
    assert.equal(fakeWindow.RoamExtensionTools["roam-strata"]?.group, "Search");
    assert.equal(fakeWindow.RoamExtensionTools["roam-strata"]?.tools?.[0]?.name, "strata_search");

    await cleanup();
    await extension.onunload();

    assert.equal("__ROAM_STRATA_VERSION" in fakeWindow, false);
    assert.equal("roam-strata" in fakeWindow.RoamExtensionTools, false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("v0.4 commands: Copy search stats copies JSON summary + entries and Clear search log empties it", async () => {
  const previousWindow = globalThis.window;
  const store = new Map();
  let copiedText = null;
  const fakeWindow = {
    roamAlphaAPI: { graph: { name: "TestGraph" } },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    navigator: {
      clipboard: {
        writeText: async (text) => { copiedText = text; },
      },
    },
  };
  globalThis.window = fakeWindow;

  const commands = new Map();
  const api = fakeExtensionApi();
  api.ui.commandPalette.addCommand = async ({ label, callback }) => {
    commands.set(label, callback);
    api.calls.push(["command:add", label]);
    return null;
  };

  store.set("strata:log:TestGraph", JSON.stringify([
    {
      at: 100,
      words: 2,
      phrases: 0,
      refs: 0,
      scopes: 0,
      excludes: 0,
      total: 3,
      exactTotal: 3,
      formTotal: 0,
      weak: false,
      corrected: false,
      opened: true,
      openedRank: 1,
      openedFromGroup: false,
      sidebar: false,
      copied: false,
      rephrased: false,
    },
  ]));

  try {
    const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "0.4.0" } });
    await commands.get("Strata: Copy search stats")();
    const parsed = JSON.parse(copiedText);
    assert.equal(parsed.summary.entries, 1);
    assert.equal(parsed.summary.shareOpened, 1);
    assert.equal(parsed.entries.length, 1);

    await commands.get("Strata: Clear search log")();
    assert.equal(store.has("strata:log:TestGraph"), false);
    await cleanup();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("v0.4.1 unload clears the pending standalone word-count eviction timer", async () => {
  const previousWindow = globalThis.window;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  const liveLongTimers = new Set();
  const clearedLongTimers = new Set();

  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = previousSetTimeout(fn, ms, ...args);
    if (ms === 60_000) liveLongTimers.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (liveLongTimers.delete(id)) clearedLongTimers.add(id);
    return previousClearTimeout(id);
  };

  const fakeRoamApi = {
    graph: { name: "TestGraph" },
    data: {
      fast: {
        q(query, pat) {
          if (query.includes(":block/children")) return [[2, 1]];
          if (query.includes(":block/refs")) return [];
          if (query.includes(":node/title ?title")) return [[1, "Drugs"]];
          if (query.includes("(count ?p)")) return [[1]];
          if (query.includes(":block/string ?s") && !pat) return [[2, "ezetimibe lowers cholesterol"]];
          if (typeof pat === "string" && new RegExp(pat.replace(/^\(\?i\)/, ""), "i").test("ezetimibe lowers cholesterol")) {
            return query.includes(":node/title") ? [] : [[2, "ezetimibe lowers cholesterol", 0]];
          }
          return [];
        },
      },
      pull_many(_pattern, ids) {
        return ids.map((id) => (id === 1
          ? { ":db/id": 1, ":block/uid": "pg1", ":node/title": "Drugs" }
          : { ":db/id": 2, ":block/uid": "b2", ":block/string": "ezetimibe lowers cholesterol", ":block/page": { ":node/title": "Drugs", ":block/uid": "pg1" } }));
      },
    },
  };
  const fakeWindow = { roamAlphaAPI: fakeRoamApi };
  globalThis.window = fakeWindow;

  try {
    const api = fakeExtensionApi();
    const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "0.4.0" } });
    const [tool] = fakeWindow.RoamExtensionTools["roam-strata"].tools;
    const out = await tool.execute({ query: "ezetimbe" });
    assert.equal(out.ok, true);
    assert.deepEqual(out.corrected, { ezetimbe: "ezetimibe" });
    assert.equal(liveLongTimers.size, 1, "standalone typo call scheduled one 60 s eviction timer");

    await cleanup();
    await extension.onunload();
    assert.equal(liveLongTimers.size, 0, "unload cleared the standalone word-count timer");
    assert.equal(clearedLongTimers.size, 1);
  } finally {
    for (const id of liveLongTimers) previousClearTimeout(id);
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("v0.6 test hook: window.__STRATA_TEST__ is set only when extensionAPI.__test === true and cleaned up on unload", async () => {
  const previousWindow = globalThis.window;
  const fakeWindow = {};
  globalThis.window = fakeWindow;

  try {
    // Normal load: no __STRATA_TEST__
    const normalApi = fakeExtensionApi();
    const cleanup1 = await extension.onload({ extensionAPI: normalApi, extension: { version: "0.5.0" } });
    assert.equal("__STRATA_TEST__" in fakeWindow, false);
    await cleanup1();

    // Test load: __test: true exposes __STRATA_TEST__ and removes it on unload
    const testApi = { ...fakeExtensionApi(), __test: true };
    const cleanup2 = await extension.onload({ extensionAPI: testApi, extension: { version: "0.5.0" } });
    assert.equal(typeof fakeWindow.__STRATA_TEST__?.getSession, "function");
    assert.equal(typeof fakeWindow.__STRATA_TEST__?.getSettings, "function");
    assert.equal(typeof fakeWindow.__STRATA_TEST__?.openWindow, "function");
    assert.equal(typeof fakeWindow.__STRATA_TEST__?.closeWindow, "function");

    await cleanup2();
    await extension.onunload();
    assert.equal("__STRATA_TEST__" in fakeWindow, false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});



