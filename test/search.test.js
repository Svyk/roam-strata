import assert from "node:assert/strict";
import test from "node:test";

import { isPatternTerm, makePatternStem } from "../src/query.js";
import { createRoamDataAdapter, escapeTermPattern, isSemanticSearchEnabled } from "../src/roam-data.js";
import {
  createSearchSession,
  DEFAULT_WORD_COUNTS_TTL_MS,
  isWeakForMeaning,
  LEAD_LIMIT,
  LINK_FAN_IN,
  matchQuality,
  mergeNearMissRuns,
  NEAR_FIRST_SURPRISE,
  WEAK_POINTS,
} from "../src/search.js";

function createFakeOutline(initialNodes, initialRefs = []) {
  const nodes = new Map();
  const parents = new Map();
  const referrers = new Map();
  const codeBlocks = new Set();

  function addNode({ id, uid, text, isPage = false, parentId = undefined, isCode = false, time = 0, refs = [], open }) {
    nodes.set(id, { id, uid, text, isPage, time, refs, open });
    if (parentId !== undefined) parents.set(id, parentId);
    if (isCode) codeBlocks.add(id);
  }

  function addRef(referrerId, targetId) {
    if (!referrers.has(targetId)) referrers.set(targetId, []);
    referrers.get(targetId).push(referrerId);
  }

  for (const n of initialNodes) addNode(n);
  for (const [r, x] of initialRefs) addRef(r, x);

  function pageOf(id) {
    let cur = id;
    while (parents.has(cur)) cur = parents.get(cur);
    return nodes.get(cur);
  }

  const stats = {
    buildIndexCalls: 0,
    scanCalls: [],
    refScanCalls: [],
    pullCalls: [],
    titleCalls: 0,
    wordFetchCalls: 0,
    uidPulls: [],
    openPulls: [],
    expanded: [],
  };

  let scanHook = null;

  const adapter = {
    async buildIndex() {
      stats.buildIndexCalls += 1;
      const clonedRefs = new Map();
      for (const [k, v] of referrers) clonedRefs.set(k, [...v]);
      const pageReferrers = new Map();
      for (const node of nodes.values()) {
        if (node.isPage || !Array.isArray(node.refs)) continue;
        for (const targetId of node.refs) {
          if (!nodes.get(targetId)?.isPage) continue;
          if (!pageReferrers.has(targetId)) pageReferrers.set(targetId, []);
          pageReferrers.get(targetId).push(node.id);
        }
      }
      return {
        parents: new Map(parents),
        referrers: clonedRefs,
        pageReferrers,
        codeBlocks: new Set(codeBlocks),
      };
    },

    async scanTerm(term) {
      stats.scanCalls.push(term);
      if (scanHook) await scanHook(term);
      const isPattern = isPatternTerm(term);
      const re = isPattern ? new RegExp(term.pattern, "i") : null;
      const needle = isPattern ? "" : term.toLowerCase();
      const out = { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
      for (const node of nodes.values()) {
        if (isPattern ? re.test(node.text) : node.text.toLowerCase().includes(needle)) {
          const side = node.isPage ? "page" : "block";
          out[`${side}s`].push(node.id);
          out[`${side}Texts`].push(node.text);
          out[`${side}Times`].push(node.time);
        }
      }
      return out;
    },

    async scanRefs(pageId) {
      stats.refScanCalls.push(pageId);
      const blocks = [];
      const blockTimes = [];
      for (const node of nodes.values()) {
        if (node.refs.includes(pageId)) {
          blocks.push(node.id);
          blockTimes.push(node.time);
        }
      }
      return { blocks, blockTimes, pages: [pageId], pageTimes: [nodes.get(pageId)?.time ?? 0] };
    },

    async pageTitles() {
      stats.titleCalls += 1;
      const exact = new Map();
      const seen = new Map();
      for (const node of nodes.values()) {
        if (!node.isPage) continue;
        exact.set(node.text, node.id);
        const key = node.text.toLowerCase();
        seen.set(key, seen.has(key) ? null : node.id);
      }
      const lower = new Map();
      for (const [key, id] of seen) if (id !== null) lower.set(key, id);
      return { exact, lower };
    },

    async pageCount() {
      return [...nodes.values()].filter((node) => node.isPage).length;
    },

    async allBlockStrings() {
      stats.wordFetchCalls += 1;
      return [...nodes.values()].filter((node) => !node.isPage).map((node) => node.text);
    },

    async uidsToIds(uids) {
      const out = new Map();
      for (const node of nodes.values()) if (uids.includes(node.uid)) out.set(node.uid, node.id);
      return out;
    },

    async pullUids(ids) {
      stats.uidPulls.push([...ids]);
      const out = new Map();
      for (const id of ids) if (nodes.has(id)) out.set(id, nodes.get(id).uid);
      return out;
    },

    async pullOpenState(ids) {
      stats.openPulls.push([...ids]);
      const out = new Map();
      for (const id of ids) {
        const node = nodes.get(id);
        if (node) out.set(id, { id, uid: node.uid, open: node.open, isPage: node.isPage });
      }
      return out;
    },

    async expandBlock(uid) {
      stats.expanded.push(uid);
      for (const node of nodes.values()) if (node.uid === uid) node.open = true;
      return true;
    },

    async pullNodes(ids) {
      stats.pullCalls.push([...ids]);
      const out = new Map();
      for (const id of ids) {
        const node = nodes.get(id);
        if (!node) continue;
        const page = pageOf(id);
        out.set(id, {
          id: node.id,
          uid: node.uid,
          isPage: node.isPage,
          text: node.text,
          pageTitle: page ? page.text : "",
          pageUid: page ? page.uid : "",
          time: node.time,
        });
      }
      return out;
    },
  };

  return {
    adapter,
    stats,
    addNode,
    addRef,
    setScanHook(fn) { scanHook = fn; },
  };
}

test("search returns the spec view model shape, page-first path, and merged evidence", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "Dinner", parentId: 1 },
    { id: 3, uid: "b3", text: "Chili and Lime salad", parentId: 2 },
    { id: 4, uid: "b4", text: "Salt and pepper the dressing", parentId: 3 },
    { id: 5, uid: "b5", text: "Tastes good with:", parentId: 3 },
    { id: 6, uid: "b6", text: "Steak", parentId: 5 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const res = await session.search("pepper salt steak", { maxLevels: 4 });
  assert.equal(res.cancelled, false);
  assert.equal(res.total, 1);
  assert.equal(res.closest, false);
  assert.equal(res.weak, false);
  assert.deepEqual(res.groups, []);
  assert.deepEqual(res.missing, []);
  assert.equal(outline.stats.pullCalls.length, 1);

  const { score, ...rest } = res.results[0];
  assert.deepEqual(rest, {
    uid: "b3",
    isPage: false,
    pageTitle: "Recipes",
    pageUid: "pg1",
    text: "Chili and Lime salad",
    path: [
      { uid: "pg1", text: "Recipes" },
      { uid: "b2", text: "Dinner" },
    ],
    points: 210,
    marks: [1, 1, 2],
    evidence: [
      { uid: "b4", text: "Salt and pepper the dressing", mark: 1, terms: ["pepper", "salt"], viaRef: false, quality: 3 },
      { uid: "b6", text: "Steak", mark: 2, terms: ["steak"], viaRef: false, quality: 3 },
    ],
    without: null,
  });
  assert.equal(score.points, 210);
  assert.deepEqual(score.terms, [
    { index: 0, label: "pepper", mark: 1, points: 100, quality: 3, via: null },
    { index: 1, label: "salt", mark: 1, points: 100, quality: 3, via: null },
    { index: 2, label: "steak", mark: 2, points: 10, quality: 3, via: null },
  ]);
  assert.equal(score.ties.wholeWords, 3);
  assert.equal(score.ties.termCount, 3);
  assert.equal(score.wordForm, false);
});

test("paging pulls only the active page size in one pullNodes call, then loads the rest on demand", async () => {
  const items = [{ id: 1, uid: "pg1", text: "Notes", isPage: true }];
  for (let i = 2; i <= 62; i += 1) {
    items.push({ id: i, uid: `b${i}`, text: `pepper item ${i}`, parentId: 1 });
  }
  const outline = createFakeOutline(items);
  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
    pageSize: 50,
  });

  const res = await session.search("pepper");
  assert.equal(res.total, 61);
  assert.equal(res.results.length, 50);
  assert.equal(res.hasMore, true);
  assert.equal(outline.stats.pullCalls.length, 1);
  // 50 blocks + page 1 = 51 pulled nodes (not all 61)
  assert.equal(outline.stats.pullCalls[0].length, 51);
  assert.equal(res.results[0].uid, "b62");

  const next = await res.loadMore();
  assert.equal(next.cancelled, false);
  assert.equal(next.results.length, 11);
  assert.equal(next.hasMore, false);
  assert.equal(outline.stats.pullCalls.length, 2);
  assert.equal(next.results[next.results.length - 1].uid, "b2");
});

test("term cache reuses scanned terms within TTL and clears on window close", async () => {
  let clock = 1_000;
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "Pepper Steak", parentId: 1 },
    { id: 3, uid: "b3", text: "Add Salt", parentId: 2 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    now: () => clock,
    yieldTurn: () => Promise.resolve(),
  });

  await session.search("pepper");
  assert.deepEqual(outline.stats.scanCalls, ["pepper"]);
  assert.equal(outline.stats.buildIndexCalls, 1);

  clock += 5_000;
  await session.search("pepper salt");
  // "pepper" is cached; only "salt" is scanned
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "salt"]);
  assert.equal(outline.stats.buildIndexCalls, 1);

  // Closing the window clears both the term cache and the outline index
  assert.equal("clearTermCache" in session, false);
  session.clearAllCaches();
  await session.search("pepper");
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "salt", "pepper"]);
  assert.equal(outline.stats.buildIndexCalls, 2);
});

test("stale index rebuilds once when a block hit has no parent in the cached map", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "Pepper Steak", parentId: 1 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const first = await session.search("pepper");
  assert.equal(first.total, 1);
  assert.equal(outline.stats.buildIndexCalls, 1);

  // Add a brand-new child block after the index was cached
  outline.addNode({ id: 3, uid: "b3", text: "Fresh rosemary", parentId: 2 });

  const second = await session.search("pepper rosemary");
  assert.equal(outline.stats.buildIndexCalls, 2);
  assert.equal(second.total, 1);
  assert.equal(second.results[0].uid, "b2");
  assert.equal(second.results[0].evidence[0].uid, "b3");
});

test("code blocks are skipped when searchCode is off and included when searchCode is on", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Dev", isPage: true },
    { id: 2, uid: "b2", text: "```js\nconst pepper = 1;\n```", parentId: 1, isCode: true },
  ]);
  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const off = await session.search("pepper", { searchCode: false });
  assert.equal(off.total, 0);
  assert.deepEqual(off.missingTerms, ["pepper"]);

  const on = await session.search("pepper", { searchCode: true });
  assert.equal(on.total, 1);
  assert.equal(on.results[0].uid, "b2");
});

test("a newer search cancels an older in-flight search at its next await", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper salt steak", parentId: 1 },
  ]);

  let releaseFirstScan;
  let blockFirst = true;
  outline.setScanHook(async (term) => {
    if (blockFirst && term === "pepper") {
      blockFirst = false;
      await new Promise((resolve) => { releaseFirstScan = resolve; });
    }
  });

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const firstPromise = session.search("pepper salt");
  // Wait a microtask so first search enters scanTerm("pepper")
  await new Promise((resolve) => setTimeout(resolve, 5));

  const secondPromise = session.search("steak");
  releaseFirstScan();

  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  assert.equal(first.cancelled, true);
  assert.equal(second.cancelled, false);
  assert.equal(second.total, 1);
  assert.equal(second.results[0].uid, "b2");
  // "salt" from the cancelled first search should never have been scanned
  assert.ok(!outline.stats.scanCalls.includes("salt"));
});

test("roam-data adapter escapes special terms, passes patterns as inputs, and copies proxy rows", async () => {
  assert.equal(escapeTermPattern("tri-o"), "(?i)tri-o");
  assert.equal(escapeTermPattern("c++"), "(?i)c\\+\\+");
  assert.equal(escapeTermPattern("(b)"), "(?i)\\(b\\)");
  assert.equal(escapeTermPattern("50%"), "(?i)50%");
  assert.equal(escapeTermPattern('a"b'), '(?i)a"b');

  const queryCalls = [];
  const makeReadOnlyProxy = (arr) => new Proxy(arr, {
    set() { throw new Error("read-only proxy"); },
  });

  const fakeRoamApi = {
    data: {
      async: {
        fast: {
          async q(query, ...inputs) {
            queryCalls.push({ query, inputs });
            if (query.includes(":block/children")) {
              return makeReadOnlyProxy([makeReadOnlyProxy([2, 1])]);
            }
            if (query.includes(":block/refs")) {
              return makeReadOnlyProxy([makeReadOnlyProxy([3, 2]), makeReadOnlyProxy([4, 2])]);
            }
            if (query.includes(":block/string") && inputs[0] === "^\\s*```") {
              return makeReadOnlyProxy([makeReadOnlyProxy([99])]);
            }
            if (query.includes(":block/string")) {
              return makeReadOnlyProxy([makeReadOnlyProxy([2, "c++ note", 7])]);
            }
            if (query.includes(":node/title")) {
              return makeReadOnlyProxy([makeReadOnlyProxy([1, "C++ Page", 9])]);
            }
            return makeReadOnlyProxy([]);
          },
        },
        async pull_many(pattern, ids) {
          assert.match(pattern, /:block\/page/);
          return ids.map((id) => (
            id === 1
              ? { ":db/id": 1, ":block/uid": "pg1", ":node/title": "Recipes" }
              : {
                ":db/id": 2,
                ":block/uid": "b2",
                ":block/string": "c++ note",
                ":block/page": { ":node/title": "Recipes", ":block/uid": "pg1" },
              }
          ));
        },
      },
    },
  };

  const adapter = createRoamDataAdapter(fakeRoamApi, { yieldTurn: () => Promise.resolve() });
  const index = await adapter.buildIndex();
  assert.equal(index.parents.get(2), 1);
  assert.deepEqual(index.referrers.get(2), [3, 4]);
  assert.equal(index.codeBlocks.has(99), true);

  const scan = await adapter.scanTerm("c++");
  assert.deepEqual(scan, {
    blocks: [2],
    blockTexts: ["c++ note"],
    blockTimes: [7],
    pages: [1],
    pageTexts: ["C++ Page"],
    pageTimes: [9],
  });
  // Ensure the pattern was passed as an input, never spliced into query text
  for (const call of queryCalls) {
    assert.ok(!call.query.includes("c++"));
  }

  const pulled = await adapter.pullNodes([1, 2]);
  assert.equal(pulled.get(1).isPage, true);
  assert.equal(pulled.get(1).text, "Recipes");
  assert.equal(pulled.get(2).isPage, false);
  assert.equal(pulled.get(2).pageTitle, "Recipes");
  assert.equal(pulled.get(2).pageUid, "pg1");
});

test("parentless block hits stay as root results and buildIndex runs once across two searches", async () => {
  // Entity 10 has a :block/string (so scanTerm returns it in blocks) but has no parent edge.
  const outline = createFakeOutline([
    { id: 10, uid: "root10", text: "Parentless pepper salt entity", isPage: false },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const first = await session.search("pepper");
  assert.equal(first.total, 1);
  assert.equal(first.results[0].uid, "root10");
  assert.deepEqual(first.results[0].path, []);
  assert.equal(outline.stats.buildIndexCalls, 1);

  const second = await session.search("pepper salt");
  assert.equal(second.total, 1);
  assert.equal(second.results[0].uid, "root10");
  assert.deepEqual(second.results[0].path, []);
  assert.equal(outline.stats.buildIndexCalls, 1);
});

test("roam-data adapter skips ghost rows without uid or text, and search keeps paging counts accurate", async () => {
  const fakeRoamApi = {
    data: {
      async: {
        fast: {
          async q() { return []; },
        },
        async pull_many(_pattern, ids) {
          return ids.map((id) => {
            if (id === 1) return { ":db/id": 1, ":block/uid": "ok1", ":block/string": "valid" };
            if (id === 2) return { ":db/id": 2 }; // deleted entity
            if (id === 3) return { ":db/id": 3, ":block/uid": "   ", ":block/string": "blank uid" };
            if (id === 4) return { ":db/id": 4, ":block/uid": "no-text" }; // neither title nor string
            if (id === 5) return { ":db/id": 5, ":block/uid": "empty-str", ":block/string": "" }; // valid empty block
            return null;
          });
        },
      },
    },
  };

  const adapter = createRoamDataAdapter(fakeRoamApi, { yieldTurn: () => Promise.resolve() });
  const pulled = await adapter.pullNodes([1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...pulled.keys()], [1, 5]);
  assert.equal(pulled.get(1).text, "valid");
  assert.equal(pulled.get(5).text, "");

  // Session-level ghost test: ghost result, ghost path ancestor, and ghost evidence
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "Ghost parent", parentId: 1 },
    { id: 3, uid: "b3", text: "pepper note 3", parentId: 2 },
    { id: 4, uid: "b4", text: "pepper note 4 (ghost)", parentId: 1 },
    { id: 5, uid: "b5", text: "pepper note 5", parentId: 1 },
    { id: 6, uid: "b6", text: "pepper note 6 (ghost)", parentId: 1 },
    { id: 7, uid: "b7", text: "pepper note 7", parentId: 1 },
  ]);

  const ghostIds = new Set([2, 4, 6]);
  const ghostAdapter = {
    ...outline.adapter,
    async pullNodes(ids) {
      const map = await outline.adapter.pullNodes(ids);
      for (const gid of ghostIds) map.delete(gid);
      return map;
    },
  };

  const session = createSearchSession({
    adapter: ghostAdapter,
    yieldTurn: () => Promise.resolve(),
    pageSize: 2,
  });

  // Ranked order (newest first): 7, 6 (ghost), 5, 4 (ghost), 3
  const page1 = await session.search("pepper", { limit: 2 });
  assert.deepEqual(page1.results.map((r) => r.uid), ["b7", "b5"]);
  assert.equal(page1.total, 4); // 5 ranked - 1 discovered ghost (id 6)
  assert.equal(page1.hasMore, true);

  const page2 = await page1.loadMore(2);
  assert.deepEqual(page2.results.map((r) => r.uid), ["b3"]);
  assert.equal(page2.total, 3); // 5 ranked - 2 discovered ghosts (ids 6 and 4)
  assert.equal(page2.hasMore, false);
  // Ghost ancestor id 2 was dropped from b3's path, leaving page 1
  assert.deepEqual(page2.results[0].path, [{ uid: "pg1", text: "Recipes" }]);
});

test("overlapping loadMore calls do not duplicate rows", async () => {
  const items = [{ id: 1, uid: "pg1", text: "Notes", isPage: true }];
  for (let i = 2; i <= 11; i += 1) {
    items.push({ id: i, uid: `b${i}`, text: `pepper item ${i}`, parentId: 1 });
  }
  const outline = createFakeOutline(items);

  let releasePull = null;
  let blockPull = false;
  const gatedAdapter = {
    ...outline.adapter,
    async pullNodes(ids) {
      if (blockPull) {
        blockPull = false;
        await new Promise((resolve) => { releasePull = resolve; });
      }
      return outline.adapter.pullNodes(ids);
    },
  };

  const session = createSearchSession({
    adapter: gatedAdapter,
    yieldTurn: () => Promise.resolve(),
    pageSize: 4,
  });

  const first = await session.search("pepper", { limit: 4 });
  assert.equal(first.results.length, 4);
  assert.equal(first.hasMore, true);

  blockPull = true;
  const p1 = first.loadMore(4);
  const p2 = first.loadMore(4);
  await new Promise((resolve) => setTimeout(resolve, 5));
  releasePull();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.results.length, 4);
  assert.equal(r2.results.length, 0);
  assert.equal(r2.busy, true);

  const combined = [...first.results, ...r1.results, ...r2.results].map((r) => r.uid);
  assert.equal(combined.length, 8);
  assert.equal(new Set(combined).size, 8);

  // Subsequent loadMore after completion fetches the remaining 2 items
  const r3 = await first.loadMore(4);
  assert.equal(r3.results.length, 2);
  assert.equal(r3.hasMore, false);
});

test("clearAllCaches epoch guard prevents an in-flight buildIndex from populating the cache", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper", parentId: 1 },
  ]);

  let releaseBuild = null;
  let blockFirstBuild = true;
  const delayedAdapter = {
    ...outline.adapter,
    async buildIndex() {
      const built = await outline.adapter.buildIndex();
      if (blockFirstBuild) {
        blockFirstBuild = false;
        await new Promise((resolve) => { releaseBuild = resolve; });
      }
      return built;
    },
  };

  const session = createSearchSession({
    adapter: delayedAdapter,
    yieldTurn: () => Promise.resolve(),
  });

  const firstSearch = session.search("pepper");
  await new Promise((resolve) => setTimeout(resolve, 5));

  // Clear caches while buildIndex is still running
  session.clearAllCaches();
  releaseBuild();
  const firstResult = await firstSearch;
  assert.equal(firstResult.cancelled, true);
  assert.equal(outline.stats.buildIndexCalls, 1);

  // The finished buildIndex from before clearAllCaches must NOT have been cached
  const secondResult = await session.search("pepper");
  assert.equal(secondResult.cancelled, false);
  assert.equal(secondResult.total, 1);
  assert.equal(outline.stats.buildIndexCalls, 2);
});

test("standalone search clears caches on finish when no window is open, and preserves them while open", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper", parentId: 1 },
  ]);

  let windowOpen = false;
  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
    isWindowOpen: () => windowOpen,
  });

  await session.search("pepper", { standalone: true });
  assert.equal(outline.stats.buildIndexCalls, 1);
  assert.deepEqual(outline.stats.scanCalls, ["pepper"]);

  // Window was closed, so standalone cleared its caches; a second standalone rebuilds and rescans
  await session.search("pepper", { standalone: true });
  assert.equal(outline.stats.buildIndexCalls, 2);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper"]);

  // When a window is open, caches stay alive across standalone calls
  windowOpen = true;
  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 3);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper", "pepper"]);

  await session.search("pepper", { standalone: true });
  assert.equal(outline.stats.buildIndexCalls, 3);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper", "pepper"]);

  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 3);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper", "pepper"]);
});

test("index expires after 60 s and term cache expires after 30 s with an injected clock", async () => {
  let clock = 10_000;
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper salt", parentId: 1 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    now: () => clock,
    yieldTurn: () => Promise.resolve(),
  });

  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 1);
  assert.deepEqual(outline.stats.scanCalls, ["pepper"]);

  // 29.999 s later: both index and term are still cached
  clock += 29_999;
  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 1);
  assert.deepEqual(outline.stats.scanCalls, ["pepper"]);

  // At 30 s: term expired, index still valid
  clock += 1;
  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 1);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper"]);

  // At 59.999 s since build: index still valid
  clock += 29_999;
  await session.search("salt");
  assert.equal(outline.stats.buildIndexCalls, 1);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper", "salt"]);

  // At 60 s since build: index expires and rebuilds
  clock += 1;
  await session.search("salt");
  assert.equal(outline.stats.buildIndexCalls, 2);
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "pepper", "salt"]);
});

test("roam-data adapter falls back to synchronous fast.q and pull_many when data.async is absent", async () => {
  const syncRoamApi = {
    data: {
      fast: {
        q(query, ...inputs) {
          if (query.includes(":block/children")) return [[2, 1]];
          if (query.includes(":block/refs")) return [[7, 2]];
          if (query.includes(":block/string") && inputs[0] === "^\\s*```") return [[50]];
          if (query.includes(":block/string")) return [[2, "sync pepper", 5]];
          if (query.includes(":node/title")) return [[1, "Sync Page", 8]];
          return [];
        },
      },
      pull_many(_pattern, ids) {
        return ids.map((id) => (
          id === 1
            ? { ":db/id": 1, ":block/uid": "pg1", ":node/title": "Sync Page" }
            : {
              ":db/id": 2,
              ":block/uid": "b2",
              ":block/string": "sync pepper",
              ":block/page": { ":node/title": "Sync Page", ":block/uid": "pg1" },
            }
        ));
      },
    },
  };

  const adapter = createRoamDataAdapter(syncRoamApi, { yieldTurn: () => Promise.resolve() });
  const index = await adapter.buildIndex();
  assert.equal(index.parents.get(2), 1);
  assert.deepEqual(index.referrers.get(2), [7]);
  assert.equal(index.codeBlocks.has(50), true);

  const scan = await adapter.scanTerm("pepper");
  assert.deepEqual(scan, {
    blocks: [2],
    blockTexts: ["sync pepper"],
    blockTimes: [5],
    pages: [1],
    pageTexts: ["Sync Page"],
    pageTimes: [8],
  });

  const pulled = await adapter.pullNodes([1, 2]);
  assert.equal(pulled.get(1).text, "Sync Page");
  assert.equal(pulled.get(2).text, "sync pepper");
});

test("roam-data adapter v0.3 queries: refs, titles, uids, open state, expand", async () => {
  const calls = [];
  const updates = [];
  const pulls = [];
  const api = {
    data: {
      async: {
        fast: {
          async q(query, ...inputs) {
            calls.push({ query, inputs });
            if (query.includes("[?b :block/refs ?p]")) return [[5, 40], [6, 50]];
            if (query.includes(":node/title ?title")) return [[1, "Notes"], [2, "notes"], [3, "Home"], [4, "Plans"]];
            if (query.includes("count ?p")) return [[4]];
            if (query.includes("[?e :block/uid ?u]")) return [["u1", 11], ["u2", 12]];
            if (query.includes("?b ?s :where")) return [[1, "alpha"], [2, "beta"]];
            return [];
          },
        },
        async pull_many(pattern, ids) {
          pulls.push(pattern);
          if (pattern.includes(":create/time")) {
            return [{ ":db/id": ids[0], ":edit/time": 30, ":create/time": 70 }];
          }
          return [
            { ":db/id": 11, ":block/uid": "u1", ":block/open": false },
            { ":db/id": 12, ":block/uid": "u2" },
            { ":db/id": 13, ":block/uid": "pg", ":node/title": "Page", ":block/open": true },
          ];
        },
      },
      block: {
        async update(arg) {
          updates.push(arg);
        },
      },
    },
  };
  const adapter = createRoamDataAdapter(api, { yieldTurn: () => Promise.resolve() });

  const refs = await adapter.scanRefs(9);
  assert.deepEqual(refs, { blocks: [5, 6], blockTimes: [40, 50], pages: [9], pageTimes: [70] });
  assert.deepEqual(calls[0].inputs, [9]);

  const titles = await adapter.pageTitles();
  assert.equal(titles.exact.get("Notes"), 1);
  assert.equal(titles.exact.get("notes"), 2);
  assert.equal(titles.lower.has("notes"), false, "ambiguous lower-case titles are dropped");
  assert.equal(titles.lower.get("home"), 3);

  assert.equal(await adapter.pageCount(), 4);
  assert.deepEqual(await adapter.allBlockStrings(), ["alpha", "beta"]);

  const ids = await adapter.uidsToIds(["u1", "u2", "u1"]);
  assert.deepEqual([...ids], [["u1", 11], ["u2", 12]]);
  assert.deepEqual((await adapter.uidsToIds([])).size, 0);

  const open = await adapter.pullOpenState([11, 12, 13]);
  assert.equal(open.get(11).open, false);
  assert.equal(open.get(12).open, undefined);
  assert.equal(open.get(13).isPage, true);

  pulls.length = 0;
  assert.deepEqual([...(await adapter.pullUids([11, 12, 13]))], [[11, "u1"], [12, "u2"], [13, "pg"]]);
  assert.deepEqual(pulls, ["[:db/id :block/uid]"], "uids only: no strings, titles or page pulls");
  assert.equal((await adapter.pullUids([])).size, 0);

  assert.equal(await adapter.expandBlock("u1"), true);
  assert.deepEqual(updates, [{ block: { uid: "u1", open: true } }]);
  api.data.block.update = async () => {
    throw new Error("nope");
  };
  assert.equal(await adapter.expandBlock("u1"), false);
  delete api.data.block.update;
  assert.equal(await adapter.expandBlock("u1"), false, "no update function means nothing was expanded");
  delete api.data.block;
  assert.equal(await adapter.expandBlock("u1"), false);
});

test("referrers reach the engine when followRefs is on, and are ignored when followRefs is off", async () => {
  const outline = createFakeOutline(
    [
      { id: 1, uid: "pg1", text: "Health Project", isPage: true },
      { id: 2, uid: "b2", text: "Call the dentist", parentId: 1 },
      { id: 10, uid: "pg2", text: "Daily Notes", isPage: true },
      { id: 11, uid: "b11", text: "Friday plan", parentId: 10 },
      { id: 12, uid: "b12", text: "((b2))", parentId: 11 },
    ],
    [[12, 2]],
  );

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const onRes = await session.search("dentist friday", { followRefs: true });
  assert.equal(onRes.total, 1);
  assert.equal(onRes.weak, false);
  assert.deepEqual(onRes.groups, []);
  assert.equal(onRes.results[0].uid, "b11");
  assert.equal(onRes.results[0].points, 1010);
  assert.deepEqual(onRes.results[0].evidence, [
    { uid: "b2", text: "Call the dentist", mark: 2, terms: ["dentist"], viaRef: true, quality: 3 },
  ]);

  const offRes = await session.search("dentist friday", { followRefs: false });
  assert.equal(offRes.total, 0);
  assert.equal(offRes.weak, false);
  assert.deepEqual(offRes.groups, []);
  assert.deepEqual(offRes.results, []);
});

test("near misses: one absent term drops only that term and tags results with without", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "Pepper Steak", parentId: 1 },
    { id: 3, uid: "b3", text: "Add salt", parentId: 2 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const res = await session.search("pepper salt zzq");
  assert.equal(res.closest, true);
  assert.equal(res.weak, false);
  assert.deepEqual(res.groups, []);
  assert.equal(res.total, 1);
  assert.deepEqual(res.missing, [2]);
  assert.deepEqual(res.missingTerms, ["zzq"]);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].uid, "b2");
  assert.equal(res.results[0].without, "zzq");
  assert.deepEqual(res.results[0].evidence, [
    { uid: "b3", text: "Add salt", mark: 1, terms: ["salt"], viaRef: false, quality: 3 },
  ]);
});

test("near misses: zero exact results merges all drop-one runs by points rather than grouping by word", async () => {
  const outline = createFakeOutline([
    // Without alpha: one 2000-pt hit and one 1010-pt hit
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "bgHigh", text: "beta gamma", parentId: 1 },
    { id: 3, uid: "bgLow", text: "beta root", parentId: 1 },
    { id: 4, uid: "bgLowM", text: "middle", parentId: 3 },
    { id: 5, uid: "bgLowC", text: "gamma deep", parentId: 4 },
    // Without beta: one 1100-pt hit (must interleave between bgHigh=2000 and bgLow=1010!)
    { id: 10, uid: "pg2", text: "Page 2", isPage: true },
    { id: 11, uid: "agMid", text: "alpha root", parentId: 10 },
    { id: 12, uid: "agMidC", text: "gamma child", parentId: 11 },
    // Without gamma: one 1001-pt hit
    { id: 20, uid: "pg3", text: "Page 3", isPage: true },
    { id: 21, uid: "abTail", text: "alpha root", parentId: 20 },
    { id: 22, uid: "abTail1", text: "m1", parentId: 21 },
    { id: 23, uid: "abTail2", text: "m2", parentId: 22 },
    { id: 24, uid: "abTail3", text: "beta deep", parentId: 23 },
  ]);

  const session = newSession(outline);
  const res = await session.search("alpha beta gamma");

  assert.equal(res.closest, true);
  assert.equal(res.weak, false);
  assert.deepEqual(res.groups, []);
  assert.equal(res.total, 4);
  assert.deepEqual(
    res.results.map((r) => [r.uid, r.points, r.without]),
    [
      ["bgHigh", 2000, "alpha"],
      ["agMid", 1100, "beta"],
      ["bgLow", 1010, "alpha"],
      ["abTail", 1001, "gamma"],
    ],
    "zero-result search merges across drop-one runs by points (2000 > 1100 > 1010 > 1001), not grouped by word",
  );
  assert.deepEqual(res.results[1].evidence[0].terms, ["gamma"]);
});

test("v0.4 weak groups: best exact result < 50 points triggers groups, skips exact nodes, and >= 50 does not", async () => {
  const outline = createFakeOutline([
    // Weak exact match: all 3 terms at mark 2 -> 30 points < 50
    { id: 1, uid: "pg1", text: "Weak Page", isPage: true },
    { id: 2, uid: "b2", text: "branch a", parentId: 1 },
    { id: 3, uid: "b3", text: "alpha hit", parentId: 2 },
    { id: 4, uid: "b4", text: "branch b", parentId: 1 },
    { id: 5, uid: "b5", text: "beta hit", parentId: 4 },
    { id: 6, uid: "b6", text: "branch c", parentId: 1 },
    { id: 7, uid: "b7", text: "gamma hit", parentId: 6 },
    // Strong 2-term matches on other pages
    // Without alpha: 9 rows at 2000 pts (top 3 promoted to likely, remaining capped at 5 in group)
    { id: 10, uid: "pg2", text: "Pair BG", isPage: true },
    { id: 11, uid: "bg0", text: "beta gamma 0", parentId: 10 },
    { id: 12, uid: "bg1", text: "beta gamma 1", parentId: 10 },
    { id: 13, uid: "bg2", text: "beta gamma 2", parentId: 10 },
    { id: 14, uid: "bg3", text: "beta gamma 3", parentId: 10 },
    { id: 15, uid: "bg4", text: "beta gamma 4", parentId: 10 },
    { id: 16, uid: "bg5", text: "beta gamma 5", parentId: 10 },
    { id: 17, uid: "bg6", text: "beta gamma 6", parentId: 10 },
    { id: 18, uid: "bg7", text: "beta gamma 7", parentId: 10 },
    { id: 19, uid: "bg8", text: "beta gamma 8", parentId: 10 },
    // Without beta: 1100 pts
    { id: 20, uid: "pg3", text: "Pair AG", isPage: true },
    { id: 21, uid: "ag0", text: "alpha root", parentId: 20 },
    { id: 22, uid: "ag0c", text: "gamma child", parentId: 21 },
    // Without gamma: 1010 pts
    { id: 30, uid: "pg4", text: "Pair AB", isPage: true },
    { id: 31, uid: "ab0", text: "alpha root", parentId: 30 },
    { id: 32, uid: "ab0m", text: "mid", parentId: 31 },
    { id: 33, uid: "ab0c", text: "beta deep", parentId: 32 },
  ]);

  const session = newSession(outline);
  const weakRes = await session.search("alpha beta gamma");
  assert.equal(WEAK_POINTS, 50);
  assert.equal(weakRes.closest, false);
  assert.equal(weakRes.weak, true);
  assert.equal(weakRes.total, 1);
  assert.equal(weakRes.results[0].uid, "pg1");
  assert.equal(weakRes.results[0].points, 30);
  assert.deepEqual(weakRes.groups.map((g) => g.without), ["alpha", "beta", "gamma"], "ordered by top points: 2000 > 1100 > 1010");
  assert.deepEqual(weakRes.groups.map((g) => g.results.length), [5, 1, 1], "each group capped at 5");
  assert.deepEqual(weakRes.groups[0].results[0].terms, ["alpha", "beta", "gamma"]);
  assert.equal(weakRes.groups[0].results[0].without, "alpha");
  assert.deepEqual(weakRes.groups[1].results[0].evidence[0].terms, ["gamma"]);
  // Exact result pg1 must be skipped from every group
  for (const g of weakRes.groups) {
    assert.ok(!g.results.some((r) => r.uid === "pg1"), "exact result skipped in groups");
  }

  // Add a strong exact match (>= 50 pts: marks 1, 2, 2 -> 120 pts) -> no longer weak
  outline.addNode({ id: 40, uid: "pg5", text: "Good Page", isPage: true });
  outline.addNode({ id: 41, uid: "b41", text: "alpha beta", parentId: 40 });
  outline.addNode({ id: 42, uid: "b42", text: "gamma child", parentId: 41 });
  session.clearAllCaches();
  const strongRes = await session.search("alpha beta gamma");
  assert.equal(strongRes.closest, false);
  assert.equal(strongRes.weak, false);
  assert.deepEqual(strongRes.groups, []);
});

test("v0.4 weak groups: dedupes across groups, drops empty groups, honors scopes/exclusions/hidden/wordForms, and uidsOnly ignores groups", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Allowed", isPage: true },
    // Weak forms-only match inside Allowed (marks [2, 2, 2] -> 30 pts < 50), separate from excluded block b3
    { id: 40, uid: "wroot", text: "weak container", parentId: 1 },
    { id: 4, uid: "w1", text: "m", parentId: 40 },
    { id: 5, uid: "w2", text: "statin note", parentId: 4 },
    { id: 6, uid: "w3", text: "m", parentId: 40 },
    { id: 7, uid: "w4", text: "therapy note", parentId: 6 },
    { id: 8, uid: "w5", text: "m", parentId: 40 },
    { id: 9, uid: "w6", text: "sauna note", parentId: 8 },
    // Strong 2-term match inside Allowed (matches statins via word form + therapy, without sauna)
    { id: 2, uid: "b2", text: "statin therapy", parentId: 1 },
    // Excluded by -excludedword (also excludes pg1, leaving only wroot as the weak match)
    { id: 3, uid: "b3", text: "therapy sauna excludedword", parentId: 1 },
    // Hidden branch
    { id: 10, uid: "pg2", text: "Private", isPage: true },
    { id: 11, uid: "b11", text: "statin sauna", parentId: 10 },
  ]);
  const session = newSession(outline);
  const res = await session.search("statins therapy sauna -excludedword in:[[Allowed]]", {
    hiddenBranches: ["Private"],
  });
  assert.equal(res.closest, false);
  assert.equal(res.weak, true);
  assert.equal(res.total, 1);
  assert.equal(res.exactTotal, 0);
  assert.equal(res.formTotal, 1);
  assert.equal(res.results[0].uid, "wroot");
  assert.equal(res.groups.length, 1, "groups with no surviving rows are omitted");
  assert.equal(res.groups[0].without, "sauna");
  assert.equal(res.groups[0].results[0].uid, "b2");
  assert.equal(res.groups[0].results[0].wordForm, true);
  assert.deepEqual(res.groups[0].results[0].terms, ["statin", makePatternStem("therap"), "sauna"]);

  // Cross-group dedupe: exact result skipped from all groups and no node repeated across groups
  const dedupeOutline = createFakeOutline([
    // Weak exact match for alpha beta gamma delta (4 terms at mark 2 -> 40 pts < 50)
    { id: 1, uid: "pgWeak", text: "Weak Four", isPage: true },
    { id: 2, uid: "wa", text: "m", parentId: 1 },
    { id: 3, uid: "wa2", text: "alpha", parentId: 2 },
    { id: 4, uid: "wb", text: "m", parentId: 1 },
    { id: 5, uid: "wb2", text: "beta", parentId: 4 },
    { id: 6, uid: "wc", text: "m", parentId: 1 },
    { id: 7, uid: "wc2", text: "gamma", parentId: 6 },
    { id: 8, uid: "wd", text: "m", parentId: 1 },
    { id: 9, uid: "wd2", text: "delta", parentId: 8 },
    { id: 20, uid: "pg2", text: "P2", isPage: true },
    { id: 21, uid: "both", text: "alpha", parentId: 20 },
    { id: 22, uid: "both_b", text: "beta", parentId: 21 },
    { id: 23, uid: "both_d", text: "delta", parentId: 21 },
    { id: 30, uid: "pg3", text: "P3", isPage: true },
    { id: 31, uid: "only_cd", text: "gamma delta beta", parentId: 30 },
  ]);
  const dedupeRes = await newSession(dedupeOutline).search("alpha beta gamma delta");
  assert.equal(dedupeRes.weak, true);
  assert.equal(dedupeRes.results[0].uid, "pgWeak");
  const allGroupUids = dedupeRes.groups.flatMap((g) => g.results.map((r) => r.uid));
  assert.equal(new Set(allGroupUids).size, allGroupUids.length, "no node is repeated across groups");
  assert.ok(!allGroupUids.includes("pgWeak"), "exact result skipped from all groups");
  assert.ok(allGroupUids.includes("both"));
  assert.ok(allGroupUids.includes("only_cd"));

  // uidsOnly (pinned refresh) ignores groups
  const lean = await session.search("statins therapy sauna -excludedword in:[[Allowed]]", {
    hiddenBranches: ["Private"],
    uidsOnly: true,
  });
  assert.deepEqual(lean.groups, []);
  assert.deepEqual(lean.topUids, ["wroot"]);
});

test("near misses and weak groups: two absent terms and 2-term queries produce neither closest nor groups", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "b2", text: "pepper note", parentId: 1 },
    { id: 3, uid: "pg2", text: "Page 2", isPage: true },
    { id: 4, uid: "b4", text: "salt note", parentId: 3 },
  ]);

  const session = newSession(outline);

  const twoMissing = await session.search("pepper zzq1 zzq2");
  assert.equal(twoMissing.closest, false);
  assert.equal(twoMissing.weak, false);
  assert.deepEqual(twoMissing.groups, []);
  assert.equal(twoMissing.total, 0);
  assert.deepEqual(twoMissing.missingTerms, ["zzq1", "zzq2"]);

  const twoTermAbsent = await session.search("pepper zzq1");
  assert.equal(twoTermAbsent.closest, false);
  assert.equal(twoTermAbsent.weak, false);
  assert.deepEqual(twoTermAbsent.groups, []);

  const twoTermSplit = await session.search("pepper salt");
  assert.equal(twoTermSplit.closest, false);
  assert.equal(twoTermSplit.weak, false);
  assert.deepEqual(twoTermSplit.groups, []);
});

test("v0.4 weak groups: loadMore pages weak exact results only; groups are built once and not paged", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Root", isPage: true },
    { id: 2, uid: "pg2", text: "Pair", isPage: true },
    { id: 3, uid: "b3", text: "alpha beta", parentId: 2 },
    { id: 4, uid: "b4", text: "alpha beta 2", parentId: 2 },
    { id: 5, uid: "b5", text: "alpha beta 3", parentId: 2 },
    { id: 6, uid: "b6", text: "alpha beta 4", parentId: 2 },
  ];
  // 4 weak exact results (each at marks [2, 2, 2] -> 30 pts < 50)
  for (let i = 0; i < 4; i += 1) {
    const base = 100 + i * 10;
    nodes.push({ id: base, uid: `w${i}`, text: `weak container ${i}`, parentId: 1 });
    nodes.push({ id: base + 1, uid: `w${i}a1`, text: "m", parentId: base });
    nodes.push({ id: base + 2, uid: `w${i}a2`, text: "alpha", parentId: base + 1 });
    nodes.push({ id: base + 3, uid: `w${i}b1`, text: "m", parentId: base });
    nodes.push({ id: base + 4, uid: `w${i}b2`, text: "beta", parentId: base + 3 });
    nodes.push({ id: base + 5, uid: `w${i}c1`, text: "m", parentId: base });
    nodes.push({ id: base + 6, uid: `w${i}c2`, text: "gamma", parentId: base + 5 });
  }

  const outline = createFakeOutline(nodes);
  const session = newSession(outline, { pageSize: 2 });
  const page1 = await session.search("alpha beta gamma", { limit: 2 });
  assert.equal(page1.weak, true);
  assert.equal(page1.total, 4);
  assert.equal(page1.results.length, 2);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.likely.length, 3);
  assert.equal(page1.groups.length, 1);
  assert.equal(page1.groups[0].without, "gamma");
  assert.deepEqual(page1.groups[0].results.map((r) => r.uid), ["b3"]);

  const page2 = await page1.loadMore(2);
  assert.equal(page2.results.length, 2);
  assert.equal(page2.hasMore, false);
  assert.ok(!page2.results.some((r) => r.uid === "b3"));
});

function newSession(outline, extra = {}) {
  return createSearchSession({ adapter: outline.adapter, yieldTurn: () => Promise.resolve(), ...extra });
}

const uids = (res) => res.results.map((r) => r.uid);

test("v0.3 match quality: whole word 3, word start 2, inside a word 1, best occurrence wins", () => {
  assert.equal(matchQuality("Pepper steak", "pepper"), 3);
  assert.equal(matchQuality("a pepper.", "pepper"), 3);
  assert.equal(matchQuality("peppercorn", "pepper"), 2);
  assert.equal(matchQuality("Black peppercorns, and pepper", "pepper"), 3);
  assert.equal(matchQuality("sweetpepper", "pepper"), 1);
  assert.equal(matchQuality("sweetpeppers", "pepper"), 1);
  assert.equal(matchQuality("sweetpeppers and peppers", "pepper"), 2);
  assert.equal(matchQuality("c++ code", "c++"), 3);
  assert.equal(matchQuality("abc++x", "c++"), 1);
  assert.equal(matchQuality("red wine vinegar", "red wine"), 3);
  assert.equal(matchQuality("bored wine vinegar", "red wine"), 1);
  assert.equal(matchQuality("red wineglass", "red wine"), 2);
  assert.equal(matchQuality("café au lait", "café"), 3);
  assert.equal(matchQuality("cafés", "café"), 2);
  assert.equal(matchQuality("anything", ""), 1);
});

test("v0.3 quality orders results with equal units before id", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 5, uid: "b5", text: "pepper", parentId: 1 },
    { id: 4, uid: "b4", text: "peppercorn", parentId: 1 },
    { id: 3, uid: "b3", text: "sweetpepper", parentId: 1 },
  ]);
  const res = await newSession(outline).search("pepper");
  assert.deepEqual(uids(res), ["b5", "b4", "b3"]);
});

test("v0.3 recency, then id, orders otherwise equal results; frecency outranks recency and is skipped for frecency:false", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 9, uid: "b9", text: "salt note", parentId: 1, time: 100 },
    { id: 8, uid: "b8", text: "salt note", parentId: 1, time: 500 },
    { id: 7, uid: "b7", text: "salt note", parentId: 1, time: 500 },
  ];
  const outline = createFakeOutline(nodes);
  const plain = await newSession(outline).search("salt");
  assert.deepEqual(uids(plain), ["b8", "b7", "b9"]);

  let idCalls = 0;
  const original = outline.adapter.uidsToIds;
  outline.adapter.uidsToIds = async (list) => {
    idCalls += 1;
    return original(list);
  };
  const session = newSession(outline, { getFrecency: () => ({ b9: 2.5, ghost: 9 }) });
  const boosted = await session.search("salt");
  assert.deepEqual(uids(boosted), ["b9", "b8", "b7"]);
  await session.search("salt");
  assert.equal(idCalls, 1, "uids are resolved once per index");
  const off = await session.search("salt", { frecency: false });
  assert.deepEqual(uids(off), ["b8", "b7", "b9"]);
  const standalone = await session.search("salt", { standalone: true, frecency: false });
  assert.deepEqual(uids(standalone), ["b8", "b7", "b9"]);
});

test("v0.3 ref terms: [[Page]] and #tag rank by distance like words and resolve case-insensitively", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "stew pot", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "[[Recipes]] stew tonight", parentId: 10, refs: [1] },
    { id: 12, uid: "b12", text: "side note", parentId: 10 },
  ]);
  const session = newSession(outline);
  const res = await session.search("[[Recipes]] stew");
  assert.deepEqual(uids(res), ["b11", "pg1"]);
  assert.deepEqual(res.terms, ["Recipes", "stew"]);
  assert.deepEqual(res.results[0].marks, [0, 0]);
  assert.deepEqual(res.results[1].marks, [0, 1]);
  assert.deepEqual(res.results[0].evidence, []);

  const lower = await session.search("#recipes stew");
  assert.deepEqual(uids(lower), ["b11", "pg1"]);
  assert.deepEqual(outline.stats.refScanCalls, [1], "the ref scan is cached by page id");
  assert.equal(outline.stats.titleCalls, 1, "titles load once per index");
});

test("v0.3 ref evidence counts as quality 3 and an unresolved ref is a missing term", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "stew pot [[Recipes]]", parentId: 1, refs: [1] },
    { id: 3, uid: "b3", text: "unrelated", parentId: 1 },
  ]);
  const session = newSession(outline);
  const res = await session.search("stew [[Recipes]]");
  assert.deepEqual(res.results[0].evidence.length, 0);
  const missing = await session.search("stew [[Nope]]");
  assert.equal(missing.total, 0);
  assert.deepEqual(missing.missing, [1]);
  assert.deepEqual(missing.missingTerms, ["Nope"]);
});

test("v0.3 -[[Page]] drops the page, blocks that reference it, and everything under them", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Archive", isPage: true },
    { id: 2, uid: "b2", text: "old salt", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "parent [[Archive]]", parentId: 10, refs: [1] },
    { id: 12, uid: "b12", text: "child salt", parentId: 11 },
    { id: 13, uid: "b13", text: "plain salt", parentId: 10 },
  ]);
  const session = newSession(outline);
  assert.deepEqual(uids(await session.search("salt")).sort(), ["b12", "b13", "b2"]);
  const res = await session.search("salt -[[Archive]]");
  assert.deepEqual(uids(res), ["b13"]);

  const unresolved = await session.search("salt -[[Nope]]");
  assert.equal(unresolved.total, 3);
  assert.deepEqual(unresolved.query.ignored, ["-[[Nope]]"]);
});

test("v0.3 in:[[Page]] searches one branch only, including a daily page with two tag blocks", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Garden", isPage: true },
    { id: 2, uid: "b2", text: "salt bed", parentId: 1 },
    { id: 3, uid: "b3", text: "salt soil", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "salt #Garden", parentId: 10, refs: [1] },
    { id: 12, uid: "b12", text: "pepper #Garden", parentId: 10, refs: [1] },
    { id: 13, uid: "b13", text: "salt elsewhere", parentId: 10 },
  ]);
  const session = newSession(outline);
  const res = await session.search("salt in:[[Garden]]");
  assert.deepEqual(uids(res).sort(), ["b11", "b2", "b3"]);
  assert.deepEqual(res.scopes, ["Garden"]);

  const both = await session.search("salt pepper in:[[Garden]]");
  assert.equal(both.exactTotal, 0, "the daily page is outside the scope even though both tag blocks are in it");
  assert.equal(uids(both).includes("pg2"), false, "daily page outside scope is never returned");
  assert.deepEqual(uids(both), ["b12"], "b12 inside scope reaches salt on [[Garden]] via page link");
  assert.equal(both.linkTotal, 1);
  assert.deepEqual(both.missing, []);

  const bothNoLinks = await session.search("salt pepper in:[[Garden]]", { followPageLinks: false });
  assert.equal(bothNoLinks.total, 0);
});

test("v0.3 an unresolved scope returns nothing and names the missing page", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Garden", isPage: true },
    { id: 2, uid: "b2", text: "salt bed", parentId: 1 },
  ]);
  const res = await newSession(outline).search("salt in:[[Nope]]");
  assert.equal(res.total, 0);
  assert.deepEqual(res.missingScopes, ["Nope"]);
  assert.deepEqual(res.results, []);
  assert.deepEqual(outline.stats.scanCalls, [], "no term scan runs for a missing scope");
});

test("v0.3 hidden branches drop their hits, report only the ones that mattered, and yield to ref terms and scopes", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Private", isPage: true },
    { id: 2, uid: "b2", text: "salt secret", parentId: 1 },
    { id: 3, uid: "pg3", text: "Taxes", isPage: true },
    { id: 4, uid: "b4", text: "pepper form", parentId: 3 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "salt on [[Private]]", parentId: 10, refs: [1] },
    { id: 12, uid: "b12", text: "salt open", parentId: 10 },
  ]);
  const session = newSession(outline);
  const hiddenBranches = ["Private", "Taxes", "No such page"];
  const res = await session.search("salt", { hiddenBranches });
  assert.deepEqual(uids(res), ["b12"]);
  assert.deepEqual(res.hidden, ["Private"], "Taxes removed nothing and unresolved titles are ignored");

  const asTerm = await session.search("salt [[Private]]", { hiddenBranches });
  assert.deepEqual(uids(asTerm), ["b11", "pg1"]);
  assert.deepEqual(asTerm.hidden, []);
  const asScope = await session.search("salt in:[[Private]]", { hiddenBranches });
  assert.deepEqual(uids(asScope).sort(), ["b11", "b2"]);
  assert.deepEqual(asScope.hidden, []);

  const none = await session.search("salt");
  assert.equal(none.total, 3);
  assert.deepEqual(none.hidden, []);
});

test("v0.3 hidden branches do not use up exclude slots", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Private", isPage: true },
    { id: 2, uid: "b2", text: "salt secret", parentId: 1 },
    { id: 3, uid: "b3", text: "salt plain", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 12, uid: "b12", text: "salt open", parentId: 10 },
  ]);
  const res = await newSession(outline).search("salt -a1 -b2x -c3 -d4", { hiddenBranches: ["Private"] });
  assert.deepEqual(uids(res), ["b12"]);
  assert.deepEqual(res.query.exclude, ["a1", "b2x", "c3", "d4"]);
});

test("v0.3 narrowing: a longer word filters the cached strings of the shorter one without a scan", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "Pepper", parentId: 1, time: 5 },
    { id: 3, uid: "b3", text: "peppercorn mill", parentId: 1, time: 6 },
    { id: 4, uid: "pg4", text: "Peppercorn Page", isPage: true, time: 7 },
    { id: 5, uid: "b5", text: "PEPPERCORNS", parentId: 4, time: 8 },
  ];
  let clock = 0;
  const outline = createFakeOutline(nodes);
  const session = newSession(outline, { now: () => clock });
  await session.search("pepper");
  clock += 10_000;
  const narrowed = await session.search("peppercorn");
  assert.deepEqual(outline.stats.scanCalls, ["pepper"], "no second scan");

  const fresh = createFakeOutline(nodes);
  const direct = await newSession(fresh).search("peppercorn");
  assert.deepEqual(fresh.stats.scanCalls, ["peppercorn"]);
  assert.deepEqual(narrowed.results, direct.results);
  assert.equal(narrowed.total, direct.total);
});

test("v0.3 narrowing: the derived entry inherits the source's fetch time", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "peppercorn", parentId: 1 },
  ];
  let clock = 0;
  const outline = createFakeOutline(nodes);
  const session = newSession(outline, { now: () => clock });
  await session.search("pepper");
  clock = 20_000;
  await session.search("peppercorn");
  assert.deepEqual(outline.stats.scanCalls, ["pepper"]);
  // 31 s after the first scan both are stale, though the derived entry is only 11 s old.
  clock = 31_000;
  await session.search("peppercorn");
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "peppercorn"]);
});

test("v0.3 narrowing chains through cached words and skips entries without texts", async () => {
  const nodes = [{ id: 1, uid: "pg1", text: "Notes", isPage: true }];
  for (let i = 2; i < 12; i += 1) nodes.push({ id: i, uid: `b${i}`, text: `pepper ${i % 3 === 0 ? "corn" : "x"}`, parentId: 1 });
  for (let i = 20; i < 24; i += 1) nodes.push({ id: i, uid: `b${i}`, text: "pepsi", parentId: 1 });
  const outline = createFakeOutline(nodes);
  const session = newSession(outline);
  await session.search("pep");
  const word = await session.search("pepper");
  const phrase = await session.search('"pepper corn"');
  assert.deepEqual(outline.stats.scanCalls, ["pep"]);
  assert.equal(word.total, 10);
  assert.equal(phrase.total, 3);

  const legacy = createFakeOutline(nodes);
  const bare = legacy.adapter.scanTerm;
  legacy.adapter.scanTerm = async (term) => {
    const { blocks, pages } = await bare(term);
    return { blocks, pages };
  };
  const legacySession = newSession(legacy);
  await legacySession.search("pep");
  await legacySession.search("pepper");
  assert.deepEqual(legacy.stats.scanCalls, ["pep", "pepper"], "a scan without texts cannot be narrowed");
});

test("v0.3 cache budget evicts the oldest-used entries and never the one just used", async () => {
  const nodes = [{ id: 1, uid: "pg1", text: "Notes", isPage: true }];
  for (let i = 2; i < 8; i += 1) nodes.push({ id: i, uid: `b${i}`, text: "alpha beta gamma delta", parentId: 1 });
  const outline = createFakeOutline(nodes);
  const session = newSession(outline, { rowBudget: 14 });
  await session.search("alpha");
  await session.search("beta");
  await session.search("gamma");
  assert.deepEqual(outline.stats.scanCalls, ["alpha", "beta", "gamma"]);
  await session.search("gamma");
  assert.deepEqual(outline.stats.scanCalls, ["alpha", "beta", "gamma"], "the newest entry stays");
  await session.search("alpha");
  assert.deepEqual(outline.stats.scanCalls, ["alpha", "beta", "gamma", "alpha"], "the oldest was evicted");
});

test("v0.3 near misses use the same ordering and report scopes, hidden and terms", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Page one", isPage: true },
    { id: 2, uid: "b2", text: "alpha beta", parentId: 1 },
    { id: 5, uid: "pg5", text: "Page two", isPage: true },
    { id: 3, uid: "b3", text: "alphabet gamma", parentId: 5 },
    { id: 6, uid: "pg6", text: "Page three", isPage: true },
    { id: 4, uid: "b4", text: "beta gamma", parentId: 6 },
  ]);
  const res = await newSession(outline).search("alpha beta gamma");
  assert.equal(res.closest, true);
  assert.equal(res.weak, false);
  assert.deepEqual(res.groups, []);
  assert.deepEqual(res.terms, ["alpha", "beta", "gamma"]);
  assert.deepEqual(res.scopes, []);
  assert.deepEqual(res.hidden, []);
  assert.deepEqual(uids(res), ["b4", "b2", "b3"], "equal units and quality: id breaks the tie; the weaker word quality comes last");
  assert.deepEqual(res.results.map((r) => r.without), ["alpha", "gamma", "beta"]);
});

test("v0.3 mergeNearMissRuns keeps the better key tuple, then the lower drop index, and sorts by the full comparator", () => {
  const base = { points: 0, marks: [], evidence: [], viaRef: [] };
  const runs = [
    { dropIndex: 2, without: "c", terms: ["a", "b"], results: [{ ...base, id: 5, units: 10, quality: 5, significance: 1, recency: 0, frecency: 0 }] },
    { dropIndex: 0, without: "a", terms: ["b", "c"], results: [{ ...base, id: 5, units: 10, quality: 6, significance: 1, recency: 0, frecency: 0 }, { ...base, id: 6, units: 10, quality: 6, significance: 1, recency: 0, frecency: 0 }] },
    { dropIndex: 1, without: "b", terms: ["a", "c"], results: [{ ...base, id: 6, units: 10, quality: 6, significance: 1, recency: 0, frecency: 0 }] },
  ];
  const merged = mergeNearMissRuns(runs);
  assert.deepEqual(merged.map((m) => [m.id, m.without]), [[6, "a"], [5, "a"]]);
});

test("v0.3 suggest: a typo word gets the closest known word, quoted and short words do not", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
    { id: 3, uid: "b3", text: "ezetimibe and statins", parentId: 1 },
    { id: 4, uid: "b4", text: "ezetimide is something else", parentId: 1 },
  ]);
  const session = newSession(outline);
  const res = await session.search("ezetimbe", { autocorrect: false });
  assert.equal(res.total, 0);
  assert.deepEqual(res.missingTerms, ["ezetimbe"]);
  const hint = await session.suggest(res.query);
  assert.deepEqual(hint.suggestions, { ezetimbe: "ezetimibe" });
  assert.deepEqual(hint.items, [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word", distance: 1, index: 0 }]);

  const quoted = await session.search('"ezetimbe"');
  assert.deepEqual((await session.suggest(quoted.query)).suggestions, {});
  const short = await session.search("ezz");
  assert.deepEqual((await session.suggest(short.query)).suggestions, {});
  assert.deepEqual((await session.suggest({ include: [] })).suggestions, {}, "an unknown query object has no targets");
});

test("v0.3 suggest: an unresolved ref include gets the closest page title", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "pg2", text: "Receipts", isPage: true },
    { id: 3, uid: "b3", text: "stew", parentId: 1 },
  ]);
  const session = newSession(outline);
  const res = await session.search("stew [[Recipe]]");
  assert.deepEqual(res.missingTerms, ["Recipe"]);
  const hint = await session.suggest(res.query);
  assert.deepEqual(hint.suggestions, { Recipe: "Recipes" });
  assert.equal(outline.stats.wordFetchCalls, 0, "titles only; no word map");
});

test("v0.3 suggest: the word map is built once per window, cancel drops the partial map, close clears it", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => true });
  const res = await session.search("ezetimbe", { autocorrect: false });

  let polls = 0;
  const cancelled = await session.suggest(res.query, { isCancelled: () => (polls += 1) > 2 });
  assert.equal(cancelled.cancelled, true);

  const first = await session.suggest(res.query);
  assert.deepEqual(first.suggestions, { ezetimbe: "ezetimibe" });
  const fetchesAfterFirst = outline.stats.wordFetchCalls;
  await session.suggest(res.query);
  assert.equal(outline.stats.wordFetchCalls, fetchesAfterFirst, "cached for the window lifetime");

  session.clearAllCaches();
  const again = await session.search("ezetimbe", { autocorrect: false });
  await session.suggest(again.query);
  assert.equal(outline.stats.wordFetchCalls, fetchesAfterFirst + 1, "clearAllCaches drops the word map");
});

function makeFakeClock(start = 10_000) {
  let clock = start;
  let nextId = 1;
  const timers = new Map();
  let setCount = 0;
  let clearCount = 0;
  return {
    now: () => clock,
    setTimer(fn, ms) {
      const id = nextId++;
      setCount += 1;
      timers.set(id, { fn, due: clock + ms, ms });
      return id;
    },
    clearTimer(id) {
      if (timers.delete(id)) clearCount += 1;
    },
    advance(ms) {
      const target = clock + ms;
      for (;;) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers) {
          if (entry.due <= target && (!earliest || entry.due < earliest.due)) {
            earliestId = id;
            earliest = entry;
          }
        }
        if (!earliest) break;
        clock = earliest.due;
        timers.delete(earliestId);
        earliest.fn();
      }
      clock = target;
    },
    get liveCount() {
      return timers.size;
    },
    get setCount() {
      return setCount;
    },
    get clearCount() {
      return clearCount;
    },
    nextDue() {
      let min = null;
      for (const entry of timers.values()) {
        if (min === null || entry.due < min) min = entry.due;
      }
      return min;
    },
  };
}

test("v0.4.1 suggest: standalone word map lives for 60 s after last use, resets on use, clears on clearAllCaches, and keeps window lifetime", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
  ]);
  const fake = makeFakeClock(0);
  let windowOpen = false;
  const session = newSession(outline, {
    isWindowOpen: () => windowOpen,
    now: fake.now,
    setTimer: fake.setTimer,
    clearTimer: fake.clearTimer,
  });

  // First standalone typo call builds the word map and schedules one 60 s timer
  const first = await session.search("ezetimbe", { standalone: true });
  assert.deepEqual(first.corrected, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 1);
  assert.equal(fake.liveCount, 1);
  assert.equal(fake.nextDue(), DEFAULT_WORD_COUNTS_TTL_MS);

  // 10 s later: second standalone typo call reuses the map and resets the single timer
  fake.advance(10_000);
  const second = await session.search("cholestrol", { standalone: true });
  assert.deepEqual(second.corrected, { cholestrol: "cholesterol" });
  assert.equal(outline.stats.wordFetchCalls, 1, "two standalone typo calls 10 s apart build once");
  assert.equal(fake.liveCount, 1, "still only one live timer");
  assert.equal(fake.nextDue(), 70_000, "timer reset to 60 s after the second use");

  // Non-typo standalone call at +20 s does not clear the map or extend the timer
  fake.advance(20_000);
  const plain = await session.search("lowers", { standalone: true });
  assert.equal(plain.total, 1);
  assert.equal(fake.liveCount, 1);
  assert.equal(fake.nextDue(), 70_000, "non-typo call leaves timer unchanged");

  // 35 s later (t = 65 s, 55 s after second use, 65 s after first): still cached because timer reset
  fake.advance(35_000);
  const third = await session.search("ezetimbe", { standalone: true, autocorrect: false });
  const thirdHint = await session.suggest(third.query, { standalone: true });
  assert.deepEqual(thirdHint.suggestions, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 1, "reused across standalone suggest and reset");
  assert.equal(fake.liveCount, 1);
  assert.equal(fake.nextDue(), 125_000);

  // 61 s later (t = 126 s): timer fired at 125 s, map dropped, next call rebuilds
  fake.advance(61_000);
  assert.equal(fake.liveCount, 0, "timer evicted map after 60 s");
  const fourth = await session.search("ezetimbe", { standalone: true });
  assert.deepEqual(fourth.corrected, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 2, "call 61 s later rebuilds");
  assert.equal(fake.liveCount, 1);

  // clearAllCaches clears the timer immediately and drops the map
  session.clearAllCaches();
  assert.equal(fake.liveCount, 0, "clearAllCaches clears the pending timer");
  fake.advance(1_000);
  await session.search("ezetimbe", { standalone: true });
  assert.equal(outline.stats.wordFetchCalls, 3, "rebuilt after clearAllCaches");

  // Window lifetime rule is unchanged: no standalone timer while window is open, lives > 60 s, close clears it
  session.clearAllCaches();
  windowOpen = true;
  const winRes = await session.search("ezetimbe", { autocorrect: false });
  assert.deepEqual((await session.suggest(winRes.query)).suggestions, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 4);
  assert.equal(fake.liveCount, 0, "no eviction timer while window is open");
  fake.advance(120_000);
  assert.deepEqual((await session.suggest(winRes.query)).suggestions, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 4, "window keeps map past 60 s");
  session.clearAllCaches();
  const afterClose = await session.search("ezetimbe", { autocorrect: false });
  await session.suggest(afterClose.query);
  assert.equal(outline.stats.wordFetchCalls, 5, "window close clears the map");
});

test("v0.3 clearAllCaches drops ref scans, titles, the index with its children, count memo and uid ids, and a running word build", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "stew [[Recipes]] ezetimibe", parentId: 1, refs: [1] },
  ]);
  let uidLookups = 0;
  const realUidsToIds = outline.adapter.uidsToIds;
  outline.adapter.uidsToIds = async (list) => {
    uidLookups += 1;
    return realUidsToIds(list);
  };
  const session = newSession(outline, { getFrecency: () => ({ b2: 1 }), isWindowOpen: () => true });
  await session.search("stew [[Recipes]]");
  await session.search("stew [[Recipes]]");
  assert.deepEqual(outline.stats.refScanCalls, [1]);
  assert.equal(outline.stats.titleCalls, 1);
  assert.equal(uidLookups, 1, "uid ids live on the index");
  assert.equal(outline.stats.buildIndexCalls, 1);

  const typo = await session.search("ezetimbe", { autocorrect: false });
  const blocker = {};
  blocker.promise = new Promise((resolve) => { blocker.resolve = resolve; });
  const realStrings = outline.adapter.allBlockStrings;
  outline.adapter.allBlockStrings = async () => {
    await blocker.promise;
    return realStrings();
  };
  const running = session.suggest(typo.query);
  await new Promise((resolve) => setTimeout(resolve, 0));
  session.clearAllCaches();
  outline.adapter.allBlockStrings = realStrings;
  blocker.resolve();
  assert.equal((await running).cancelled, true, "the build that started before the clear is dropped");
  assert.equal(outline.stats.wordFetchCalls, 1, "no second build starts after the clear");

  await session.search("stew [[Recipes]]");
  assert.deepEqual(outline.stats.refScanCalls, [1, 1]);
  assert.equal(outline.stats.titleCalls, 2);
  assert.equal(outline.stats.buildIndexCalls, 2, "the index, with its children and count memo, is rebuilt");
  assert.equal(uidLookups, 2, "uid ids are looked up again on the new index");
  const fresh = await session.search("ezetimbe", { autocorrect: false });
  assert.deepEqual((await session.suggest(fresh.query)).suggestions, { ezetimbe: "ezetimibe" });
  assert.equal(outline.stats.wordFetchCalls, 2, "a new word build starts after the clear");
});

test("v0.3 uidsToIds passes through to the adapter", async () => {
  const outline = createFakeOutline([{ id: 1, uid: "pg1", text: "Recipes", isPage: true }]);
  const session = newSession(outline);
  assert.deepEqual([...(await session.uidsToIds(["pg1", "zz"]))], [["pg1", 1]]);
});

test("v0.3 uidsOnly returns the top uids in rank order and pulls no row data", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "pepper and salt", parentId: 1 },
    { id: 3, uid: "b3", text: "pepper", parentId: 1 },
    { id: 4, uid: "b4", text: "salt", parentId: 3 },
    { id: 5, uid: "b5", text: "pepper salt again", parentId: 1 },
  ]);
  const session = newSession(outline);
  const full = await session.search("pepper salt");
  outline.stats.pullCalls.length = 0;
  const lean = await session.search("pepper salt", { uidsOnly: true, limit: 2 });
  assert.deepEqual(lean.topUids, full.results.slice(0, 2).map((r) => r.uid));
  assert.deepEqual(lean.results, []);
  assert.equal(lean.hasMore, false);
  assert.equal(lean.total, full.total);
  assert.equal(outline.stats.pullCalls.length, 0, "no pullNodes for the lean search");
  assert.equal(outline.stats.uidPulls.length, 1);
  assert.deepEqual(outline.stats.uidPulls[0].length, 2);
});

test("v0.3 revealPlan walks real parents of non-reference evidence up to the result and expands only closed blocks", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "res", text: "Project", parentId: 1, open: true },
    { id: 3, uid: "mid", text: "Middle", parentId: 2, open: false },
    { id: 4, uid: "ev1", text: "alpha here", parentId: 3 },
    { id: 5, uid: "mid2", text: "Other", parentId: 2, open: false },
    { id: 6, uid: "ev2", text: "beta here", parentId: 5 },
    { id: 7, uid: "refd", text: "gamma elsewhere", parentId: 1 },
  ]);
  const session = newSession(outline);
  await session.search("alpha beta");
  const plan = await session.revealPlan("res", [
    { uid: "ev1", viaRef: false },
    { uid: "ev2", viaRef: false },
    { uid: "refd", viaRef: true },
  ]);
  assert.deepEqual(plan.ancestors.sort(), ["mid", "mid2"], "the result, the evidence blocks and the page are not collected");
  assert.deepEqual(plan.toExpand.sort(), ["mid", "mid2"]);
  assert.equal(outline.stats.openPulls.length, 1, "open state pulled once");
  assert.equal(outline.stats.expanded.length, 0, "planning does not expand");

  assert.equal(await session.expandBlocks(plan.toExpand), 2);
  assert.deepEqual(outline.stats.expanded.sort(), ["mid", "mid2"]);
});

test("v0.3 revealPlan skips a page result, reference evidence and unknown uids", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "alpha", parentId: 1, open: false },
    { id: 3, uid: "b3", text: "beta", parentId: 2 },
  ]);
  const session = newSession(outline);
  await session.search("alpha beta");
  assert.deepEqual(await session.revealPlan("pg1", [{ uid: "b3", viaRef: false }]), { ancestors: ["b2"], toExpand: ["b2"] });
  assert.deepEqual(await session.revealPlan("pg1", [{ uid: "b3", viaRef: true }]), { ancestors: [], toExpand: [] });
  assert.deepEqual(await session.revealPlan("nope", [{ uid: "b3", viaRef: false }]), { ancestors: [], toExpand: [] });
  assert.deepEqual(await session.revealPlan("b3", [{ uid: "b2", viaRef: false }]), { ancestors: [], toExpand: [] }, "an evidence block that is not below the result is ignored");
});

test("v0.3 revealPlan returns nothing once the caches are cleared", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "alpha", parentId: 1, open: false },
    { id: 3, uid: "b3", text: "beta", parentId: 2 },
  ]);
  const session = newSession(outline);
  await session.search("alpha beta");
  session.clearAllCaches();
  assert.deepEqual(await session.revealPlan("pg1", [{ uid: "b3", viaRef: false }]), { ancestors: [], toExpand: [] });
});

test("v0.3 a stale-index rebuild advances the cache epoch so scans started before it are not cached", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper salt", parentId: 1 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => true });
  await session.search("pepper", { standalone: true });

  outline.addNode({ id: 3, uid: "b3", text: "rosemary", parentId: 2 });
  let release = null;
  let blockSalt = true;
  outline.setScanHook(async (term) => {
    if (blockSalt && term === "salt") {
      blockSalt = false;
      await new Promise((resolve) => { release = resolve; });
    }
  });
  const slow = session.search("salt", { standalone: true });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const rebuilt = await session.search("rosemary", { standalone: true });
  assert.equal(rebuilt.total, 1);
  assert.equal(outline.stats.buildIndexCalls, 2, "the unknown parent rebuilt the index");
  release();
  assert.equal((await slow).total, 1);

  await session.search("salt", { standalone: true });
  assert.equal(outline.stats.scanCalls.filter((term) => term === "salt").length, 2, "the older scan was not cached");
});

test("v0.3 L2 a word that exists outside the scope or inside excluded branches is reported as filtered, not absent", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Peter Attia", isPage: true },
    { id: 2, uid: "b2", text: "podcast notes", parentId: 1 },
    { id: 3, uid: "pg3", text: "Archive", isPage: true },
    { id: 4, uid: "b4", text: "statin old", parentId: 3 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "statin today", parentId: 10 },
    { id: 12, uid: "b12", text: "see [[Archive]]", parentId: 10, refs: [3] },
    { id: 13, uid: "b13", text: "zebra", parentId: 10 },
  ]);
  const session = newSession(outline);

  const scoped = await session.search("statin in:[[Peter Attia]]");
  assert.equal(scoped.total, 0);
  assert.deepEqual(scoped.missing, [0]);
  assert.deepEqual(scoped.missingTerms, ["statin"]);
  assert.deepEqual(scoped.missingFiltered, [0]);
  assert.deepEqual(scoped.unresolvedRefs, []);

  const absent = await session.search("quark in:[[Peter Attia]]");
  assert.deepEqual(absent.missingFiltered, [], "nothing anywhere has the word");

  const hiddenAll = await session.search("old", { hiddenBranches: ["Archive"] });
  assert.deepEqual(hiddenAll.missingFiltered, [0], "the only hit sits in a hidden branch");
  const excluded = await session.search("old -[[Archive]]");
  assert.deepEqual(excluded.missingFiltered, [0]);

  const unresolved = await session.search("zebra [[Nope]]");
  assert.deepEqual(unresolved.missing, [1]);
  assert.deepEqual(unresolved.missingFiltered, [], "an unresolved page has no hits to filter");
  assert.deepEqual(unresolved.unresolvedRefs, ["Nope"]);

  const refInScope = await session.search("[[Archive]] in:[[Peter Attia]]");
  assert.deepEqual(refInScope.missingFiltered, [0], "a resolved page with no hits in the scope is filtered");
  assert.deepEqual(refInScope.unresolvedRefs, []);
});

test("v0.3 hidden branches ignore hits in code blocks when deciding what was hidden", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Private", isPage: true },
    { id: 2, uid: "b2", text: "```salt```", parentId: 1, isCode: true },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 12, uid: "b12", text: "salt open", parentId: 10 },
  ]);
  const res = await newSession(outline).search("salt", { hiddenBranches: ["Private"] });
  assert.deepEqual(uids(res), ["b12"]);
  assert.deepEqual(res.hidden, []);
  const withCode = await newSession(outline).search("salt", { hiddenBranches: ["Private"], searchCode: true });
  assert.deepEqual(withCode.hidden, ["Private"]);
});

test("v0.3 ref terms use the resolved page title in terms and missingTerms", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "stew", parentId: 1 },
    { id: 3, uid: "pg3", text: "Garden", isPage: true },
    { id: 4, uid: "b4", text: "weeds", parentId: 3 },
  ]);
  const session = newSession(outline);
  const res = await session.search("#recipes stew");
  assert.deepEqual(res.terms, ["Recipes", "stew"]);
  const filtered = await session.search("[[recipes]] in:[[Garden]]");
  assert.deepEqual(filtered.missingTerms, ["Recipes"]);
});

test("v0.3 branch sets belong to the index they were built from", async () => {
  let clock = 0;
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Garden", isPage: true },
    { id: 2, uid: "b2", text: "salt bed", parentId: 1 },
  ]);
  const session = newSession(outline, { now: () => clock });
  await session.search("salt");
  clock = 45_000;
  assert.deepEqual(uids(await session.search("salt in:[[Garden]]")), ["b2"]);

  outline.addNode({ id: 4, uid: "b4", text: "fresh shoots", parentId: 1 });
  clock = 70_000;
  const res = await session.search("shoots in:[[Garden]]");
  assert.equal(outline.stats.buildIndexCalls, 2, "the 60 s index was rebuilt while the 30 s ref scan was still fresh");
  assert.deepEqual(outline.stats.refScanCalls, [1]);
  assert.deepEqual(uids(res), ["b4"], "the scope covers the block added since the first index");
});

test("v0.3 titles loaded without an index are not reused as the titles of an index", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => true });
  const typo = await session.search("ezetimbe", { autocorrect: false });
  await session.suggest(typo.query);
  assert.equal(outline.stats.titleCalls, 1, "the word map loaded the titles for no index");

  outline.addNode({ id: 5, uid: "pg5", text: "Zed", isPage: true });
  outline.addNode({ id: 6, uid: "b6", text: "zed block", parentId: 5 });
  const res = await session.search("[[Zed]]");
  assert.equal(outline.stats.titleCalls, 2, "a search with an index loads its own titles");
  assert.deepEqual(res.unresolvedRefs, []);
  assert.equal(res.total > 0, true);
  await session.suggest(typo.query);
  assert.equal(outline.stats.titleCalls, 2, "a call with no index may reuse any cached titles");
});

test("v0.3 suggest targets belong to the query object each search returned", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
  ]);
  const session = newSession(outline);
  const first = await session.search("ezetimbe", { autocorrect: false });
  const second = await session.search("cholestrol", { autocorrect: false });
  assert.deepEqual((await session.suggest(first.query)).suggestions, { ezetimbe: "ezetimibe" });
  assert.deepEqual((await session.suggest(second.query)).suggestions, { cholestrol: "cholesterol" });
  session.clearAllCaches();
  assert.deepEqual((await session.suggest(first.query)).suggestions, {}, "closing the window forgets the targets");
});

test("v0.3 a standalone search with an unresolved ref keeps its own titles; another search's targets do not decide", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "stew", parentId: 1 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => false });
  const unresolved = await session.search("stew [[Recipe]]", { standalone: true });
  const plain = await session.search("stew", { standalone: true });
  assert.equal(plain.total, 1);
  assert.equal((await session.suggest(unresolved.query, { standalone: true })).suggestions.Recipe, "Recipes");
});

function formsOutline() {
  return createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "she searches daily", parentId: 1, time: 5 },
    { id: 3, uid: "b3", text: "search only here", parentId: 1, time: 20 },
    { id: 4, uid: "b4", text: "searching again", parentId: 1, time: 10 },
    { id: 5, uid: "b5", text: "unrelated", parentId: 1 },
  ]);
}

test("v0.3.1 word forms: exact results first, forms-only after them with their own terms and totals", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  const res = await session.search("searches");
  assert.deepEqual(uids(res), ["b2", "b3", "b4"]);
  assert.equal(res.total, 3);
  assert.equal(res.exactTotal, 1);
  assert.equal(res.formTotal, 2);
  assert.equal("wordForm" in res.results[0], false);
  assert.equal("terms" in res.results[0], false);
  assert.deepEqual(res.results.slice(1).map((r) => [r.wordForm, r.terms]), [[true, ["search"]], [true, ["search"]]]);
  assert.deepEqual(res.terms, ["searches"]);
});

test("v0.3.1 word forms: one scanTerm call per stemmed word, the exact word is filtered out of the stem's hits", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  await session.search("searches daily");
  assert.deepEqual(outline.stats.scanCalls, ["search", "daily"]);
  const again = await session.search("searches daily");
  assert.deepEqual(outline.stats.scanCalls, ["search", "daily"], "both entries are cached");
  assert.equal(again.exactTotal, 1);

  const two = formsOutline();
  const twoSession = newSession(two);
  await twoSession.search("searches planning");
  assert.deepEqual(two.stats.scanCalls, ["search", "plan"]);
});

test("v0.3.1 word forms: the exact entry is derived with the stem's fetch time and cached only in the same epoch", async () => {
  let clock = 0;
  const outline = formsOutline();
  const session = newSession(outline, { now: () => clock, termTtlMs: 100 });
  clock = 10;
  await session.search("search");
  clock = 60;
  await session.search("searches");
  clock = 109;
  await session.search("searches", { wordForms: false });
  assert.deepEqual(outline.stats.scanCalls, ["search"], "the derived entry lives until the stem's fetch time + ttl");
  clock = 111;
  await session.search("searches", { wordForms: false });
  assert.deepEqual(outline.stats.scanCalls, ["search", "searches"], "the derived entry expired with the stem scan");

  const racing = formsOutline();
  const racingSession = newSession(racing, { isWindowOpen: () => true });
  racing.setScanHook(async () => {
    racing.setScanHook(null);
    racingSession.clearAllCaches();
  });
  await racingSession.search("searches", { standalone: true });
  await racingSession.search("searches", { wordForms: false, standalone: true });
  assert.deepEqual(racing.stats.scanCalls, ["search", "searches"], "nothing was cached across the epoch change");
});

test("v0.3.1 word forms: a run cancelled after a cached stem scans nothing more", async () => {
  const outline = formsOutline();
  const bare = {
    ...outline.adapter,
    async scanTerm(term) {
      const full = await outline.adapter.scanTerm(term);
      return { blocks: full.blocks, pages: full.pages };
    },
  };
  const session = createSearchSession({ adapter: bare, yieldTurn: () => Promise.resolve() });
  await session.search("search");
  let checks = 0;
  const res = await session.search("searches", { isCancelled: () => (checks += 1) >= 3 });
  assert.equal(res.cancelled, true);
  assert.deepEqual(outline.stats.scanCalls, ["search"], "no exact scan was started for a cancelled run");
});

test("v0.3.1 word forms: an adapter without texts scans the exact word as well", async () => {
  const outline = formsOutline();
  const bare = {
    ...outline.adapter,
    async scanTerm(term) {
      const full = await outline.adapter.scanTerm(term);
      return { blocks: full.blocks, pages: full.pages };
    },
  };
  const session = createSearchSession({ adapter: bare, yieldTurn: () => Promise.resolve() });
  const res = await session.search("searches");
  assert.deepEqual(outline.stats.scanCalls, ["search", "searches"]);
  assert.deepEqual(uids(res), ["b2", "b4", "b3"], "without texts there is no quality or time, so the id breaks the tie");
  assert.equal(res.exactTotal, 1);
});

test("v0.3.1 word forms: with the setting off the output equals the v0.3.0 output", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  const off = await session.search("searches", { wordForms: false });
  const quoted = await session.search('"searches"');
  for (const key of ["total", "closest", "weak", "groups", "missing", "missingTerms", "missingFiltered", "terms", "hasMore", "hidden", "scopes"]) {
    assert.deepEqual(off[key], quoted[key], key);
  }
  assert.deepEqual(off.results, quoted.results);
  assert.deepEqual(uids(off), ["b2"]);
  assert.equal(off.formTotal, 0);
  assert.equal(off.exactTotal, 1);
  assert.deepEqual(outline.stats.scanCalls, ["searches"]);
  assert.equal(off.results.some((r) => "wordForm" in r || "terms" in r), false);
});

test("v0.3.1 word forms: quoted words and phrases are never stemmed", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  const res = await session.search('"searches"');
  assert.deepEqual(uids(res), ["b2"]);
  assert.equal(res.formTotal, 0);
  assert.deepEqual(outline.stats.scanCalls, ["searches"]);
});

test("v0.3.1 word forms: exact results keep their order and forms-only results are not repeated", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "searches one", parentId: 1, time: 1 },
    { id: 3, uid: "b3", text: "searches two", parentId: 1, time: 9 },
    { id: 4, uid: "b4", text: "search three", parentId: 1, time: 5 },
    { id: 5, uid: "b5", text: "searching four searches", parentId: 1, time: 3 },
  ]);
  const session = newSession(outline);
  const off = await session.search("searches", { wordForms: false });
  const on = await session.search("searches");
  assert.deepEqual(uids(on).slice(0, off.results.length), uids(off));
  assert.deepEqual(uids(on), [...uids(off), "b4"]);
  assert.equal(new Set(uids(on)).size, uids(on).length);
  assert.equal(on.exactTotal, 3);
  assert.equal(on.formTotal, 1);
});

test("v0.3.1 word forms: the forms pass ranks by recency from the stem scans and by quality against the stem", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "search old", parentId: 1, time: 50 },
    { id: 3, uid: "b3", text: "search new", parentId: 1, time: 1 },
    { id: 4, uid: "b4", text: "research", parentId: 1, time: 99 },
    { id: 5, uid: "b5", text: "searching", parentId: 1, time: 1 },
  ]);
  const session = newSession(outline);
  const res = await session.search("searches", { frecency: false });
  assert.deepEqual(uids(res), ["b2", "b3", "b5", "b4"]);
});

test("v0.3.1 word forms: near misses run only when both parts are empty", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "salt and pepper", parentId: 1 },
    { id: 3, uid: "b3", text: "steak house", parentId: 1 },
  ]);
  const session = newSession(outline);
  const formsHit = await session.search("salt pepper steaks");
  assert.equal(formsHit.closest, false, "the stem hits are real results, not near misses");
  assert.equal(formsHit.weak, false, "strong stem hits are real results, not weak");
  assert.deepEqual(formsHit.groups, []);
  assert.deepEqual(uids(formsHit), ["pg1"]);
  assert.equal(formsHit.results[0].wordForm, true);
  assert.equal(formsHit.exactTotal, 0);
  assert.equal(formsHit.formTotal, 1);

  const nothing = await session.search("salt pepper zzzs");
  assert.equal(nothing.closest, true);
  assert.equal(nothing.weak, false);
  assert.deepEqual(nothing.groups, []);
  assert.deepEqual(uids(nothing), ["b2"]);
  assert.equal(nothing.exactTotal, 1);
  assert.equal(nothing.formTotal, 0);
  assert.equal("wordForm" in nothing.results[0], false);
  assert.equal("terms" in nothing.results[0], false, "near-miss models keep the full needle list");
});

test("v0.3.1 word forms: a word with only stem hits is not missing and gets no suggestion", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "statin therapy", parentId: 1 },
  ]);
  const session = newSession(outline);
  const on = await session.search("statins therapy");
  assert.deepEqual(on.missing, []);
  assert.deepEqual(on.missingTerms, []);
  assert.deepEqual(uids(on), ["b2"]);
  assert.equal(on.formTotal, 1);
  assert.deepEqual((await session.suggest(on.query)).suggestions, {});

  const off = await session.search("statins therapy", { wordForms: false, autocorrect: false });
  assert.deepEqual(off.missing, [0]);
  assert.deepEqual(off.missingTerms, ["statins"]);
});

test("v0.3.1 word forms: missing is the intersection of exact and forms misses and drives suggestions and filtered words", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "statin therapy", parentId: 1 },
    { id: 3, uid: "pg2", text: "Garden", isPage: true },
    { id: 4, uid: "b4", text: "tomato", parentId: 3 },
  ]);
  const session = newSession(outline);
  const mixed = await session.search("statins zzqqxx");
  assert.deepEqual(mixed.missing, [1]);
  assert.deepEqual(mixed.missingTerms, ["zzqqxx"]);

  const scoped = await session.search("statins in:[[Garden]]");
  assert.deepEqual(scoped.missing, [0]);
  assert.deepEqual(scoped.missingFiltered, [0], "the stem exists, but outside the scope");

  const nearMiss = await session.search("statins therapy tomato");
  assert.deepEqual(nearMiss.missing, []);
});

test("v0.3.1 word forms: hidden branches are reported when only a stem hit was hidden", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Private", isPage: true },
    { id: 2, uid: "b2", text: "searching secrets", parentId: 1 },
    { id: 3, uid: "pg2", text: "Open", isPage: true },
    { id: 4, uid: "b4", text: "she searches", parentId: 3 },
  ]);
  const session = newSession(outline);
  const res = await session.search("searches", { hiddenBranches: ["Private"] });
  assert.deepEqual(uids(res), ["b4"]);
  assert.deepEqual(res.hidden, ["Private"]);
});

test("v0.3.1 word forms: evidence of a forms-only result names the stems and the legend indices stay aligned", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "Dinner", parentId: 1 },
    { id: 3, uid: "b3", text: "salting the steak", parentId: 2 },
    { id: 4, uid: "b4", text: "grill steak", parentId: 2 },
  ]);
  const session = newSession(outline);
  const res = await session.search("dinner salting steak");
  assert.deepEqual(res.terms, ["dinner", "salting", "steak"]);
  const [exact] = res.results;
  assert.equal(exact.uid, "b2");
  assert.equal("wordForm" in exact, false);
  assert.deepEqual(exact.evidence.map((ev) => ev.terms), [["salting"], ["steak"]]);

  const forms = await session.search("dinner salted steak");
  const [item] = forms.results;
  assert.equal(item.wordForm, true);
  assert.deepEqual(item.terms, ["dinner", "salt", "steak"]);
  assert.deepEqual(forms.terms, ["dinner", "salted", "steak"]);
  assert.deepEqual(item.evidence.map((ev) => ev.terms).flat().sort(), ["salt", "steak"]);
});

test("v0.3.1 word forms: stem scans join the stale-index parent check", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Kitchen", isPage: true },
    { id: 2, uid: "b2", text: "pepper steak", parentId: 1 },
  ]);
  const session = newSession(outline);
  await session.search("pepper");
  assert.equal(outline.stats.buildIndexCalls, 1);
  outline.addNode({ id: 3, uid: "b3", text: "fresh rosemary", parentId: 2 });
  const res = await session.search("pepper rosemarys");
  assert.equal(outline.stats.buildIndexCalls, 2, "a stem hit with an unknown parent rebuilds the index");
  assert.deepEqual(uids(res), ["b2"]);
  assert.equal(res.formTotal, 1);
});

test("v0.3.1 word forms: loadMore counts dropped nodes per part and returns both totals", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "searches a", parentId: 1, time: 9 },
    { id: 3, uid: "b3", text: "searches b", parentId: 1, time: 8 },
    { id: 4, uid: "b4", text: "search c", parentId: 1, time: 7 },
    { id: 5, uid: "b5", text: "search d ghost", parentId: 1, time: 6 },
    { id: 6, uid: "b6", text: "search e", parentId: 1, time: 5 },
  ]);
  const ghosts = new Set([3, 5]);
  const adapter = {
    ...outline.adapter,
    async pullNodes(ids) {
      const map = await outline.adapter.pullNodes(ids);
      for (const id of ghosts) map.delete(id);
      return map;
    },
  };
  const session = createSearchSession({ adapter, yieldTurn: () => Promise.resolve(), pageSize: 2 });
  const first = await session.search("searches", { limit: 2 });
  assert.deepEqual(uids(first), ["b2", "b4"]);
  assert.equal(first.total, 4);
  assert.equal(first.exactTotal, 1);
  assert.equal(first.formTotal, 3);
  const next = await first.loadMore(5);
  assert.deepEqual(next.results.map((r) => r.uid), ["b6"]);
  assert.equal(next.total, 3);
  assert.equal(next.exactTotal, 1);
  assert.equal(next.formTotal, 2);
  assert.equal(next.results[0].wordForm, true);
});

test("v0.3.1 word forms: the empty response and its loadMore carry both totals at 0", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  const empty = await session.search("   ");
  assert.equal(empty.exactTotal, 0);
  assert.equal(empty.formTotal, 0);
  const more = await empty.loadMore();
  assert.equal(more.exactTotal, 0);
  assert.equal(more.formTotal, 0);
  const noScope = await session.search("searches in:[[Nowhere]]");
  assert.equal(noScope.exactTotal, 0);
  assert.equal(noScope.formTotal, 0);
});

test("v0.3.1 word forms: uidsOnly lists the exact uids first, then the forms-only ones", async () => {
  const outline = formsOutline();
  const session = newSession(outline);
  const lean = await session.search("searches", { uidsOnly: true, limit: 10 });
  assert.deepEqual(lean.topUids, ["b2", "b3", "b4"]);
  assert.equal(lean.total, 3);
  assert.equal(lean.formTotal, 2);
});

test("v0.4 pattern stems: escapeTermPattern, matchQuality, single scan, narrowing and literal safety", async () => {
  const stud = makePatternStem("stud");
  assert.equal(escapeTermPattern(stud), "(?i)stud(?:y|ie)");
  assert.equal(escapeTermPattern("stud(?:y|ie)"), "(?i)stud\\(\\?:y\\|ie\\)");

  assert.equal(matchQuality("a study of sleep", stud), 3);
  assert.equal(matchQuality("studies of sleep", stud), 2);
  assert.equal(matchQuality("restudy later", stud), 1);

  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "clinical studies review", parentId: 1, time: 10 },
    { id: 3, uid: "b3", text: "sleep study protocol", parentId: 1, time: 20 },
    { id: 4, uid: "b4", text: "studied yesterday", parentId: 1, time: 15 },
    { id: 5, uid: "b5", text: "student in a studio", parentId: 1, time: 30 },
  ]);
  const session = newSession(outline);

  const res = await session.search("studies");
  assert.deepEqual(uids(res), ["b2", "b3", "b4"], "exact first, then study/studied; student/studio excluded");
  assert.equal(res.exactTotal, 1);
  assert.equal(res.formTotal, 2);
  assert.equal(outline.stats.scanCalls.length, 1, "one scanTerm call for pattern stem");
  assert.equal(isPatternTerm(outline.stats.scanCalls[0]), true);
  assert.equal(res.results[1].wordForm, true);
  assert.equal(isPatternTerm(res.results[1].terms[0]), true);
  assert.equal(res.results[1].terms[0].pattern, "stud(?:y|ie)");

  // Searching 'study' reuses the cached pattern stem entry with zero extra scans
  const res2 = await session.search("study");
  assert.deepEqual(uids(res2), ["b3", "b4", "b2"]);
  assert.equal(res2.exactTotal, 1);
  assert.equal(res2.formTotal, 2);
  assert.equal(outline.stats.scanCalls.length, 1, "reuses cached pattern stem scan");

  // Narrowing: scanning 'stud' first then 'study' derives the pattern stem without a second scan
  const outline2 = createFakeOutline([
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "sleep study protocol", parentId: 1 },
    { id: 3, uid: "b3", text: "clinical studies review", parentId: 1 },
    { id: 4, uid: "b4", text: "student notes", parentId: 1 },
  ]);
  const session2 = newSession(outline2);
  await session2.search("stud");
  assert.deepEqual(outline2.stats.scanCalls, ["stud"]);
  const narrowed = await session2.search("study");
  assert.deepEqual(outline2.stats.scanCalls, ["stud"], "pattern stem derived from cached 'stud'");
  assert.deepEqual(uids(narrowed), ["b2", "b3"]);

  // Literal regex input is never treated as a pattern stem
  const literal = await session2.search("stud(?:y|ie)");
  assert.equal(literal.total, 0);
});

test("v0.4 autocorrect: auto-applies 1-edit missing words (including multiple together), leaves distance 2, quoted, short, refs and autocorrect:false alone", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Drugs", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe lowers cholesterol", parentId: 1 },
    { id: 3, uid: "b3", text: "statin therapy", parentId: 1 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => true });

  // Single 1-edit typo auto-applied by default
  const one = await session.search("ezetimbe lowers");
  assert.deepEqual(one.corrected, { ezetimbe: "ezetimibe" });
  assert.deepEqual(uids(one), ["b2"]);
  assert.equal(one.total, 1);

  // Several 1-edit typos applied together
  const both = await session.search("ezetimbe cholestrol");
  assert.deepEqual(both.corrected, { ezetimbe: "ezetimibe", cholestrol: "cholesterol" });
  assert.deepEqual(uids(both), ["b2"]);

  // Distance 2 is NOT auto-applied (still offered via suggest)
  const dist2 = await session.search("ezetmbe lowers");
  assert.deepEqual(dist2.corrected, {});
  assert.equal(dist2.total, 0);
  assert.deepEqual(dist2.missingTerms, ["ezetmbe"]);
  const offer = await session.suggest(dist2.query);
  assert.deepEqual(offer.suggestions, { ezetmbe: "ezetimibe" });
  assert.equal(offer.items[0].distance, 2);

  // Quoted words, short words, and refs are never auto-applied
  const quoted = await session.search('"ezetimbe"');
  assert.deepEqual(quoted.corrected, {});
  assert.equal(quoted.total, 0);

  const refTypo = await session.search("[[Drug]]");
  assert.deepEqual(refTypo.corrected, {});
  assert.equal(refTypo.total, 0);

  // autocorrect: false turns it off
  const off = await session.search("ezetimbe", { autocorrect: false });
  assert.deepEqual(off.corrected, {});
  assert.equal(off.total, 0);
  assert.deepEqual(off.missingTerms, ["ezetimbe"]);

  // Word matched by word forms is not missing and never autocorrected
  const form = await session.search("statins");
  assert.deepEqual(form.corrected, {});
  assert.deepEqual(uids(form), ["b3"]);
});

test("v0.4.1 autocorrect and suggest: words with raw hits anywhere (filtered by scope, exclusion, hidden branch, code skip, or word form) get no correction or suggestion; unscoped typos still do", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Peter Attia", isPage: true },
    { id: 2, uid: "b2", text: "podcast notes on lipids", parentId: 1 },
    { id: 3, uid: "pg3", text: "Archive", isPage: true },
    { id: 4, uid: "b4", text: "statin dosing history", parentId: 3 },
    { id: 5, uid: "b5", text: "moldy ledger", parentId: 3 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "statins and stain remover", parentId: 10 },
    { id: 12, uid: "b12", text: "ezetimibe lowers cholesterol", parentId: 10 },
    { id: 13, uid: "b13", text: "molds in basement", parentId: 10 },
    { id: 14, uid: "b14", text: "```js\nconst paprika = 1;\n```", parentId: 10, isCode: true },
    { id: 15, uid: "b15", text: "papriko spice jar", parentId: 10 },
    { id: 16, uid: "b16", text: "sleep study protocol and sturdied", parentId: 10 },
  ]);
  const session = newSession(outline, { isWindowOpen: () => true });

  // Scoped miss: "statin" exists outside scope (and "statins"/"stain" are 1 edit away) -> no correction, no suggestion
  const scoped = await session.search("statin in:[[Peter Attia]]");
  assert.equal(scoped.total, 0);
  assert.deepEqual(scoped.corrected, {});
  assert.deepEqual(scoped.missing, [0]);
  assert.deepEqual(scoped.missingTerms, ["statin"]);
  assert.deepEqual(scoped.missingFiltered, [0]);
  assert.deepEqual((await session.suggest(scoped.query)).suggestions, {});
  assert.equal(outline.stats.wordFetchCalls, 0, "scoped miss never builds word map");

  // Excluded branch miss: "moldy" exists only in Archive (and "molds" is 1 edit away) -> no correction, no suggestion
  const excluded = await session.search("moldy -[[Archive]]");
  assert.equal(excluded.total, 0);
  assert.deepEqual(excluded.corrected, {});
  assert.deepEqual(excluded.missingFiltered, [0]);
  assert.deepEqual((await session.suggest(excluded.query)).suggestions, {});

  // Hidden branch miss: "moldy" exists only in hidden Archive -> no correction, no suggestion
  const hidden = await session.search("moldy", { hiddenBranches: ["Archive"] });
  assert.equal(hidden.total, 0);
  assert.deepEqual(hidden.corrected, {});
  assert.deepEqual(hidden.missingFiltered, [0]);
  assert.deepEqual((await session.suggest(hidden.query)).suggestions, {});

  // Code-block-only miss (before code skip): "paprika" only in code block while "papriko" exists outside -> no correction, no suggestion
  const codeOnly = await session.search("paprika", { searchCode: false });
  assert.equal(codeOnly.total, 0);
  assert.deepEqual(codeOnly.corrected, {});
  assert.deepEqual(codeOnly.missingTerms, ["paprika"]);
  assert.deepEqual((await session.suggest(codeOnly.query)).suggestions, {});

  // Word-form hit outside scope: "studied" matches "study" in Daily (and "sturdied" is 1 edit away) -> no correction, no suggestion
  const formScoped = await session.search("studied in:[[Peter Attia]]");
  assert.equal(formScoped.total, 0);
  assert.deepEqual(formScoped.corrected, {});
  assert.deepEqual(formScoped.missingFiltered, [0]);
  assert.deepEqual((await session.suggest(formScoped.query)).suggestions, {});
  assert.equal(outline.stats.wordFetchCalls, 0, "none of the filtered misses built the word map");

  // Mixed query: scoped miss ("statin") stays untouched while genuine typo ("ezetimbe") still corrects
  const mixed = await session.search("statin ezetimbe in:[[Peter Attia]]");
  assert.deepEqual(mixed.corrected, { ezetimbe: "ezetimibe" });
  assert.deepEqual(mixed.missingTerms, ["statin", "ezetimibe"]);
  assert.deepEqual(mixed.missingFiltered, [0, 1]);

  // Unscoped typo: still auto-corrected (distance 1) and still suggested (distance 2)
  const unscoped = await session.search("ezetimbe");
  assert.deepEqual(unscoped.corrected, { ezetimbe: "ezetimibe" });
  assert.deepEqual(uids(unscoped), ["b12"]);

  const dist2 = await session.search("ezetmbe");
  assert.deepEqual(dist2.corrected, {});
  assert.deepEqual((await session.suggest(dist2.query)).suggestions, { ezetmbe: "ezetimibe" });
});

test("v0.5 roam-data buildIndex queries page refs once, skips childless pages, and enforces LINK_FAN_IN = 50", async () => {
  assert.equal(LINK_FAN_IN, 50);
  const queries = [];
  // Page 1 has a child and 50 referrers (linkable).
  // Page 2 has a child and 51 referrers (over cap -> excluded).
  // Page 3 has NO children and 2 referrers (childless -> excluded).
  const pageRefRows = [];
  for (let i = 0; i < 50; i += 1) pageRefRows.push([1000 + i, 1]);
  for (let i = 0; i < 51; i += 1) pageRefRows.push([2000 + i, 2]);
  pageRefRows.push([3000, 3], [3001, 3]);

  const fakeApi = {
    data: {
      async: {
        fast: {
          async q(query) {
            queries.push(query);
            if (query.includes(":block/children")) return [[10, 1], [20, 2]];
            if (query.includes("[?x :block/string]")) return [[99, 10]];
            if (query.includes("[?p :node/title]")) return pageRefRows;
            return [];
          },
        },
        async pull_many() {
          return [];
        },
      },
    },
  };

  const adapter = createRoamDataAdapter(fakeApi, { yieldTurn: () => Promise.resolve() });
  const index = await adapter.buildIndex();
  assert.equal(
    queries.filter((q) => q.includes(":block/refs") && q.includes(":node/title")).length,
    1,
    "page-refs query runs once per buildIndex",
  );
  assert.equal(index.pageReferrers.get(1)?.length, 50);
  assert.equal(index.pageReferrers.has(2), false, "51 linking blocks exceeds LINK_FAN_IN");
  assert.equal(index.pageReferrers.has(3), false, "childless page is excluded");
});

test("v0.5 page links: pass order (exact -> forms -> link-only), linkability rules, filtering, weak/near-miss, and followPageLinks off", async () => {
  const nodes = [
    // Exact + forms page
    { id: 1, uid: "pg-main", text: "Clinic", isPage: true },
    { id: 2, uid: "b-exact", text: "consult statins ezetimibe", parentId: 1 },
    { id: 3, uid: "b-form", text: "consult statin ezetimibe", parentId: 1 },

    // Linkable page (non-daily, has children, <= 50 links)
    { id: 10, uid: "pg-cardio", text: "Cardiology", isPage: true },
    { id: 11, uid: "b-c1", text: "statins reduce apoB", parentId: 10 },
    { id: 12, uid: "b-c2", text: "ezetimibe blocks uptake", parentId: 11 },
    { id: 13, uid: "b-code", text: "```js\nconst rarecode = 1;\n```", parentId: 10, isCode: true },

    // Daily note page (NEVER linkable)
    { id: 20, uid: "pg-daily", text: "December 1st, 2026", isPage: true },
    { id: 21, uid: "b-d1", text: "statins ezetimibe daily", parentId: 20 },

    // Empty page (0 children -> NEVER linkable)
    { id: 30, uid: "pg-empty", text: "EmptyTopic", isPage: true },

    // Over-cap page (51 linking blocks -> NEVER linkable)
    { id: 40, uid: "pg-hub", text: "HubTopic", isPage: true },
    { id: 41, uid: "b-h1", text: "statins hubword", parentId: 40 },

    // Linking blocks on Journal page
    { id: 50, uid: "pg-journal", text: "Journal", isPage: true },
    { id: 51, uid: "b-link-ok", text: "consult [[Cardiology]] today", parentId: 50, refs: [10] },
    { id: 52, uid: "b-link-daily", text: "consult [[December 1st, 2026]]", parentId: 50, refs: [20] },
    { id: 53, uid: "b-link-empty", text: "consult [[EmptyTopic]]", parentId: 50, refs: [30] },
    { id: 54, uid: "b-link-code", text: "consult [[Cardiology]] codecheck", parentId: 50, refs: [10] },
    { id: 55, uid: "b-link-excl", text: "consult [[Cardiology]] banword", parentId: 50, refs: [10] },

    // Hidden branch page linking Cardiology
    { id: 60, uid: "pg-secret", text: "Secret", isPage: true },
    { id: 61, uid: "b-secret-link", text: "consult [[Cardiology]] hidden", parentId: 60, refs: [10] },
  ];
  for (let i = 0; i < 51; i += 1) {
    nodes.push({
      id: 1000 + i,
      uid: `b-hub-${i}`,
      text: i === 0 ? "consult [[HubTopic]] fanout" : `ref [[HubTopic]] ${i}`,
      parentId: 50,
      refs: [40],
    });
  }

  const outline = createFakeOutline(nodes);
  const session = newSession(outline);

  // 1. Exact -> forms -> link-only ordering; daily/empty/over-cap never linked; hidden branch excluded.
  const res = await session.search("consult statins ezetimibe", {
    hiddenBranches: ["Secret"],
    limit: 2,
  });
  assert.equal(res.exactTotal, 1);
  assert.equal(res.formTotal, 1);
  assert.equal(res.linkTotal, 3); // b-link-ok, b-link-code, b-link-excl (b-secret-link hidden, b-link-daily not linked)
  assert.equal(res.total, 5);
  assert.deepEqual(res.results.map((r) => [r.uid, Boolean(r.wordForm), Boolean(r.viaPageLink)]), [
    ["b-exact", false, false],
    ["b-form", true, false],
  ]);

  // Paging via loadMore carries link-only results and linkTotal cleanly.
  const page2 = await res.loadMore(10);
  assert.equal(page2.linkTotal, 3);
  assert.equal(page2.results.length, 3);
  assert.ok(page2.results.every((r) => r.viaPageLink === true && !r.wordForm));
  assert.equal(page2.results.some((r) => r.uid === "b-link-daily"), false, "daily page is never linkable");
  assert.equal(page2.results.some((r) => r.uid === "b-secret-link"), false, "hidden branch excluded from link pass");
  const linkRow = page2.results.find((r) => r.uid === "b-link-ok");
  assert.ok(linkRow.evidence.every((ev) => ev.viaPageLink === true && ev.viaRef === false));

  // revealPlan skips viaPageLink evidence.
  const rev = await session.revealPlan(linkRow.uid, linkRow.evidence);
  assert.deepEqual(rev, { ancestors: [], toExpand: [] });

  // 2. Exact & forms passes are 100% identical with followPageLinks on vs off.
  const off = await session.search("consult statins ezetimibe", {
    hiddenBranches: ["Secret"],
    followPageLinks: false,
  });
  assert.equal(off.exactTotal, 1);
  assert.equal(off.formTotal, 1);
  assert.equal(off.linkTotal, 0);
  assert.deepEqual(uids(off), ["b-exact", "b-form"]);

  // 3. Over-cap page (51 links) is not linkable.
  const overCap = await session.search("fanout hubword");
  assert.equal(overCap.total, 0);
  assert.equal(overCap.linkTotal, 0);

  // 4. Code-block skip applies to link pass.
  const codeSkip = await session.search("codecheck rarecode", { searchCode: false });
  assert.equal(codeSkip.total, 0);
  const codeIncluded = await session.search("codecheck rarecode", { searchCode: true });
  assert.deepEqual(uids(codeIncluded), ["b-link-code"]);
  assert.equal(codeIncluded.linkTotal, 1);

  // 5. Exclusions (-word, -[[Page]]) and scopes (in:[[Page]]) apply to link pass.
  const exclWord = await session.search("consult statins ezetimibe -banword", { hiddenBranches: ["Secret"] });
  assert.equal(uids(exclWord).includes("b-link-excl"), false);
  const scoped = await session.search("consult statins ezetimibe in:[[Journal]]");
  assert.equal(scoped.exactTotal, 0);
  assert.equal(scoped.linkTotal, 0, "evidence on [[Cardiology]] is outside in:[[Journal]] scope");
  const scopedBoth = await session.search("consult statins ezetimibe in:[[Journal]] in:[[Cardiology]]", {
    hiddenBranches: ["Secret"],
  });
  assert.equal(scopedBoth.linkTotal, 3);

  // 6. Weak-match groups & zero-result near misses consider all 3 passes:
  // A link-only hit >= 50 pts (mark 0 + mark 2 + mark 3 = 1011 pts) is NOT weak and NOT zero-result!
  const linkOnlyStrong = await session.search("today statins ezetimibe");
  assert.equal(linkOnlyStrong.exactTotal, 0);
  assert.equal(linkOnlyStrong.formTotal, 0);
  assert.equal(linkOnlyStrong.linkTotal, 1);
  assert.equal(linkOnlyStrong.closest, false);
  assert.equal(linkOnlyStrong.weak, false);
  assert.deepEqual(linkOnlyStrong.groups, []);
  assert.deepEqual(uids(linkOnlyStrong), ["b-link-ok"]);
});

test("v0.5 page links: weak link-only hit (<50 pts) triggers weak groups rather than zero-result near misses", async () => {
  // Deep chain so link-only result has points < 50 (e.g. marks 2, 2, 3 -> 21 pts):
  // Page 1 -> b2 (parent) -> b3 (links [[P10]] and has word1? No: b2 has child b3(word1) and child b4(links [[P10]] -> c11(word2) -> c12(word3)))
  // At b2: word1 mark 1 (100) would be >= 50, so put word1 at mark 2 (b2 -> b3 -> b3a(word1)),
  // and link at b2 -> b4(links [[P10]] -> c11(word2), c12(word3)):
  // marks at b2: word1=2 (10), word2=3 (1), word3=3 (1) -> 12 points (< 50)!
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Root", isPage: true },
    { id: 2, uid: "b2", text: "umbrella", parentId: 1 },
    { id: 3, uid: "b3", text: "mid", parentId: 2 },
    { id: 4, uid: "b4", text: "alpha leaf", parentId: 3 },
    { id: 5, uid: "b5", text: "see [[Topic]]", parentId: 2, refs: [10] },
    { id: 10, uid: "pg10", text: "Topic", isPage: true },
    { id: 11, uid: "b11", text: "beta note", parentId: 10 },
    { id: 12, uid: "b12", text: "gamma note", parentId: 10 },
    { id: 20, uid: "pg20", text: "Other", isPage: true },
    { id: 21, uid: "b21", text: "alpha beta pair", parentId: 20 },
  ]);
  const session = newSession(outline);
  const res = await session.search("alpha beta gamma");
  assert.equal(res.exactTotal, 0);
  assert.equal(res.linkTotal, 1);
  assert.equal(res.results[0].uid, "b2");
  assert.ok(res.results[0].points < WEAK_POINTS);
  assert.equal(res.closest, false);
  assert.equal(res.weak, true);
  assert.ok(res.groups.length >= 1, "weak groups build around a weak link-only hit");
  assert.ok(res.groups.some((g) => g.without === "gamma" && g.results.some((r) => r.uid === "b21")));
});

test("v0.5 time filters: local timezone pinning, newest evidence time, daily note date, all passes, groups, and near misses", async () => {
  const pst = -480;
  const clock = () => Date.parse("2026-12-01T20:00:00.000Z"); // 2026-12-01 12:00 PST
  const oct20 = Date.parse("2026-10-20T20:00:00.000Z");
  const nov01UtcEarly = Date.parse("2026-11-01T07:30:00.000Z"); // Oct 31 23:30 PST!
  const nov15 = Date.parse("2026-11-15T20:00:00.000Z");

  const outline = createFakeOutline([
    // Non-daily page with mixed evidence times (old parent + Nov child -> newest time is Nov 15)
    { id: 1, uid: "pg1", text: "Notes", isPage: true, time: oct20 },
    { id: 2, uid: "b-mixed", text: "pepper old", parentId: 1, time: oct20 },
    { id: 3, uid: "b-mixed-child", text: "salt recent", parentId: 2, time: nov15 },

    // Block edited right before Nov 1 midnight PST (Oct 31 23:30 PST = Nov 1 07:30 UTC)
    { id: 4, uid: "b-tz-edge", text: "pepper salt boundary", parentId: 1, time: nov01UtcEarly },

    // Daily note page inside Nov 2026 whose block has time 0 / old edit time -> STILL passes via daily date!
    { id: 10, uid: "pg-daily-nov", text: "November 10th, 2026", isPage: true, time: oct20 },
    { id: 11, uid: "b-daily-nov", text: "pepper salt daily", parentId: 10, time: oct20 },

    // Daily note page outside Nov 2026 (Oct 5) with old edit time -> fails during:2026-11
    { id: 12, uid: "pg-daily-oct", text: "October 5th, 2026", isPage: true, time: oct20 },
    { id: 13, uid: "b-daily-oct", text: "pepper salt octdaily", parentId: 12, time: oct20 },

    // Word-form hit in Nov vs Oct
    { id: 14, uid: "b-form-nov", text: "peppers salted", parentId: 1, time: nov15 },
    { id: 15, uid: "b-form-oct", text: "peppers salted old", parentId: 1, time: oct20 },

    // Linkable page for link pass time filtering
    { id: 20, uid: "pg-spice", text: "Spices", isPage: true, time: oct20 },
    { id: 21, uid: "b-spice-salt", text: "salt crystal", parentId: 20, time: nov15 },
    { id: 22, uid: "b-link-nov", text: "pepper [[Spices]] link", parentId: 1, refs: [20], time: oct20 },

    // Near-miss / weak-group candidates: one in Nov, one in Oct
    { id: 30, uid: "b-grp-nov", text: "quartz basalt nov", parentId: 1, time: nov15 },
    { id: 31, uid: "b-grp-oct", text: "quartz basalt oct", parentId: 1, time: oct20 },

    // Weak 3-word match (<50 pts: marks 2, 2, 2 -> 30 pts) edited in Nov
    { id: 40, uid: "b-weak-root", text: "geology shelf", parentId: 1, time: oct20 },
    { id: 41, uid: "b-weak-a", text: "branch a", parentId: 40, time: oct20 },
    { id: 42, uid: "b-weak-a1", text: "quartz shard", parentId: 41, time: nov15 },
    { id: 43, uid: "b-weak-b", text: "branch b", parentId: 40, time: oct20 },
    { id: 44, uid: "b-weak-b1", text: "basalt pebble", parentId: 43, time: oct20 },
    { id: 45, uid: "b-weak-c", text: "branch c", parentId: 40, time: oct20 },
    { id: 46, uid: "b-weak-c1", text: "obsidian flake", parentId: 45, time: oct20 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    now: clock,
    tzOffsetMinutes: pst,
    yieldTurn: () => Promise.resolve(),
  });

  // 1. during:2026-11 in PST:
  //    - b-mixed passes (newest evidence b-mixed-child is Nov 15)
  //    - b-daily-nov passes (daily page date Nov 10, 2026)
  //    - b-form-nov passes (forms pass)
  //    - b-link-nov passes (link pass, evidence b-spice-salt edited Nov 15)
  //    - b-tz-edge FAILS in PST (Oct 31 23:30 PST)
  //    - b-daily-oct, b-form-oct FAIL
  const nov = await session.search("pepper salt during:2026-11");
  assert.deepEqual(nov.window, {
    from: "2026-11-01",
    to: "2026-12-01",
    fromMs: Date.parse("2026-11-01T08:00:00.000Z"),
    toMs: Date.parse("2026-12-01T08:00:00.000Z"),
    label: "Nov 2026",
  });
  assert.equal(uids(nov).includes("b-mixed"), true);
  assert.equal(uids(nov).includes("b-daily-nov"), true);
  assert.equal(uids(nov).includes("b-form-nov"), true);
  assert.equal(uids(nov).includes("b-link-nov"), true);
  assert.equal(uids(nov).includes("b-tz-edge"), false, "Oct 31 23:30 PST is outside Nov 2026 in PST");
  assert.equal(uids(nov).includes("b-daily-oct"), false);
  assert.equal(uids(nov).includes("b-form-oct"), false);

  // Same query pinned to UTC (tzOffsetMinutes: 0): b-tz-edge (Nov 1 07:30 UTC) PASSES!
  const novUtc = await session.search("pepper salt during:2026-11", { tzOffsetMinutes: 0 });
  assert.equal(uids(novUtc).includes("b-tz-edge"), true, "Nov 1 07:30 UTC is inside Nov 2026 in UTC");

  // 2. last:30d from 2026-12-01 PST -> [2026-11-01, 2026-12-02)
  const last30 = await session.search("pepper salt last:30d");
  assert.equal(last30.window.from, "2026-11-01");
  assert.equal(last30.window.to, "2026-12-02");
  assert.equal(last30.window.label, "last 30 days");
  assert.equal(uids(last30).includes("b-mixed"), true);
  assert.equal(uids(last30).includes("b-daily-oct"), false);

  // 3. Time filter applies to zero-result near misses (closest) too.
  const closeNov = await session.search("quartz basalt granite during:2026-11", { autocorrect: false });
  assert.equal(closeNov.closest, true);
  assert.deepEqual(uids(closeNov), ["b-grp-nov", "b-weak-root"]);
  assert.equal(uids(closeNov).includes("b-grp-oct"), false);

  // 4. Time filter applies to weak-match lead group and groups too.
  const weakNov = await session.search("quartz basalt obsidian during:2026-11", { autocorrect: false });
  assert.equal(weakNov.weak, true);
  assert.deepEqual(uids(weakNov), ["b-weak-root"]);
  const groupUids = [
    ...weakNov.likely.map((r) => r.uid),
    ...weakNov.groups.flatMap((g) => g.results.map((r) => r.uid)),
  ];
  assert.equal(groupUids.includes("b-grp-nov"), true, "Nov group candidate passes during:2026-11");
  assert.equal(groupUids.includes("b-grp-oct"), false, "Oct group candidate is filtered out of weak groups");

  // 5. Bad date is ignored and listed while valid search still runs.
  const badDate = await session.search("quartz basalt after:2026-13");
  assert.equal(badDate.window, null);
  assert.deepEqual(badDate.query.ignored, ["after:2026-13"]);
  assert.ok(badDate.total >= 2);
});

test("v0.6 roam-data adapter: semanticSearchEnabled handles truthy non-boolean objects, functions, falsy, and throwing calls", async () => {
  const baseData = {
    async: {
      fast: { async q() { return []; } },
      async pull_many(_pat, ids) {
        return ids.map((id) => ({
          ":db/id": id,
          ":block/uid": `u${id}`,
          ":block/string": `block ${id}`,
          ":edit/time": 12345,
          ":block/page": { ":node/title": "P", ":block/uid": "pg" },
        }));
      },
      async semanticSearch(args) {
        return [{ type: "chunk", uid: "u1", topUids: ["u1", "u2"] }];
      },
    },
  };

  // Non-boolean truthy object (observed live in Roam Desktop)
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: { active: 1 } } }), true);
  // Function returning true or non-boolean truthy object
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: () => true } }), true);
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: () => ({ ok: 1 }) } }), true);
  // Falsy values or throwing function -> disabled
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: false } }), false);
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: () => false } }), false);
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: null } }), false);
  assert.equal(isSemanticSearchEnabled({ data: { ...baseData, semanticSearchEnabled: () => { throw new Error("nope"); } } }), false);
  // Missing async.semanticSearch -> disabled
  assert.equal(isSemanticSearchEnabled({ data: { semanticSearchEnabled: true, async: {} } }), false);

  // Successful adapter call passes {"search-str", k} and pullNodes extracts edit/create time
  const received = [];
  const okAdapter = createRoamDataAdapter({
    data: {
      ...baseData,
      semanticSearchEnabled: { nonBooleanTruthy: true },
      async: {
        ...baseData.async,
        async semanticSearch(arg) {
          received.push(arg);
          return [{ type: "chunk", uid: "u1", topUids: ["u1", "u2"] }];
        },
      },
    },
  });
  assert.equal(okAdapter.semanticSearchEnabled(), true);
  const res = await okAdapter.semanticSearch("sleep tips", { k: 25 });
  assert.equal(res.available, true);
  assert.equal(res.hits.length, 1);
  assert.deepEqual(received, [{ "search-str": "sleep tips", k: 25 }]);
  const pulled = await okAdapter.pullNodes([1]);
  assert.equal(pulled.get(1).time, 12345);

  // Throwing semanticSearch is caught and returns available: false
  const throwingAdapter = createRoamDataAdapter({
    data: {
      ...baseData,
      semanticSearchEnabled: {},
      async: {
        ...baseData.async,
        async semanticSearch() {
          throw new Error("Signed out");
        },
      },
    },
  });
  const failed = await throwingAdapter.semanticSearch("sleep tips");
  assert.deepEqual(failed, { available: false, hits: [] });

  // Disabled skips the network call altogether
  let calledWhenOff = false;
  const offAdapter = createRoamDataAdapter({
    data: {
      ...baseData,
      semanticSearchEnabled: false,
      async: {
        ...baseData.async,
        async semanticSearch() {
          calledWhenOff = true;
          return [];
        },
      },
    },
  });
  assert.deepEqual(await offAdapter.semanticSearch("sleep tips"), { available: false, hits: [] });
  assert.equal(calledWhenOff, false);
});

test("v0.6 searchMeaning: chunk first-uid-only, skips top-10 Strata hits, keeps 11+, applies scopes/exclusions/hidden/time/code filters, and supports cancellation", async () => {
  const pst = 480;
  const nov15 = Date.parse("2026-11-15T18:00:00.000Z");
  const oct10 = Date.parse("2026-10-10T18:00:00.000Z");

  // Build 12 Strata hits so rows 1..10 are above By meaning: and rows 11..12 are below it.
  const nodes = [
    { id: 1, uid: "pg-main", text: "Health", isPage: true, time: nov15 },
    { id: 2, uid: "pg-other", text: "Outside", isPage: true, time: nov15 },
    { id: 3, uid: "pg-hidden", text: "Private", isPage: true, time: nov15 },
    { id: 4, uid: "pg-refexcl", text: "Drafts", isPage: true, time: nov15 },
    { id: 5, uid: "pg-daily-nov", text: "November 12th, 2026", isPage: true, time: oct10 },
  ];
  for (let i = 1; i <= 12; i += 1) {
    nodes.push({
      id: 100 + i,
      uid: `b-strata-${i}`,
      text: `sleep note ${i}`,
      parentId: 1,
      time: nov15 + i * 1000,
    });
  }
  nodes.push(
    { id: 201, uid: "b-sem-ok", text: "evening wind-down routine", parentId: 1, time: nov15 },
    { id: 202, uid: "b-sem-chunk-second", text: "second uid in chunk should be skipped", parentId: 1, time: nov15 },
    { id: 203, uid: "b-sem-outside", text: "outside scope circadian", parentId: 2, time: nov15 },
    { id: 204, uid: "b-sem-hidden", text: "hidden circadian", parentId: 3, time: nov15 },
    { id: 205, uid: "b-sem-refexcl", text: "draft circadian", parentId: 4, time: nov15 },
    { id: 206, uid: "b-sem-wordexcl", text: "parent of excluded word", parentId: 1, time: nov15 },
    { id: 207, uid: "b-sem-wordexcl-child", text: "caffeine keeps you awake", parentId: 206, time: nov15 },
    { id: 208, uid: "b-sem-code", text: "```js\nconst rest = 8;\n```", parentId: 1, isCode: true, time: nov15 },
    { id: 209, uid: "b-sem-old", text: "october bedtime note", parentId: 1, time: oct10 },
    { id: 210, uid: "b-sem-daily", text: "daily note bedtime entry", parentId: 5, time: oct10 },
  );

  const outline = createFakeOutline(nodes);
  const semCalls = [];
  let semHits = [];
  let semEnabled = true;

  const adapter = {
    ...outline.adapter,
    semanticSearchEnabled: () => semEnabled,
    async semanticSearch(searchStr, opts) {
      semCalls.push({ searchStr, opts });
      return { available: true, hits: semHits };
    },
  };

  const session = createSearchSession({
    adapter,
    tzOffsetMinutes: pst,
    yieldTurn: () => Promise.resolve(),
  });

  // 1. Default top-10 skip: row 1 (b-strata-12, newest!) is skipped, row 12 (b-strata-1, below top 10) is KEPT!
  //    Chunk hit uses first uid (b-sem-ok) and skips second (b-sem-chunk-second).
  //    Code block, hidden branch, -[[Drafts]], -caffeine (parent of child with caffeine), out-of-scope, old edit time all dropped.
  //    Daily note in Nov passes during:2026-11 even with Oct edit time (when not scoped out).
  semHits = [
    { type: "block", uid: "b-strata-12", topUids: ["b-strata-12"] }, // rank 1 in Strata -> skipped
    { type: "chunk", uid: "b-sem-ok", topUids: ["b-sem-ok", "b-sem-chunk-second"] }, // kept; second uid skipped
    { type: "block", uid: "b-strata-1", topUids: ["b-strata-1"] }, // rank 12 in Strata (below top 10) -> kept
    { type: "block", uid: "b-sem-outside", topUids: ["b-sem-outside"] }, // outside in:[[Health]] -> dropped
    { type: "block", uid: "b-sem-hidden", topUids: ["b-sem-hidden"] }, // hidden Private -> dropped
    { type: "block", uid: "b-sem-refexcl", topUids: ["b-sem-refexcl"] }, // -[[Drafts]] -> dropped
    { type: "block", uid: "b-sem-wordexcl", topUids: ["b-sem-wordexcl"] }, // -caffeine within levels -> dropped
    { type: "block", uid: "b-sem-code", topUids: ["b-sem-code"] }, // code block skipped when searchCode=false -> dropped
    { type: "block", uid: "b-sem-old", topUids: ["b-sem-old"] }, // Oct edit time outside during:2026-11 -> dropped
    { type: "block", uid: "b-sem-ok", topUids: ["b-sem-ok"] }, // duplicate -> skipped
  ];

  const res = await session.search("sleep -caffeine -[[Drafts]] in:[[Health]] during:2026-11", {
    hiddenBranches: ["Private"],
    searchCode: false,
  });
  assert.equal(res.total, 12);
  assert.equal(res.results[0].uid, "b-strata-12");
  assert.equal(res.results[11].uid, "b-strata-1");

  const meaning = await res.searchMeaning();
  assert.equal(meaning.cancelled, false);
  assert.equal(meaning.available, true);
  assert.deepEqual(semCalls, [{ searchStr: "sleep", opts: { k: 25 } }]);
  assert.deepEqual(meaning.results.map((r) => r.uid), ["b-sem-ok", "b-strata-1"]);
  assert.equal(meaning.results[0].points, null);
  assert.equal(meaning.results[0].byMeaning, true);
  assert.deepEqual(meaning.results[0].path.map((p) => p.text), ["Health"]);

  // 2. Daily-note page date passes during:2026-11 and searchCode=true keeps code block.
  semHits = [
    { type: "block", uid: "b-sem-code", topUids: ["b-sem-code"] },
    { type: "block", uid: "b-sem-daily", topUids: ["b-sem-daily"] },
    { type: "block", uid: "b-sem-old", topUids: ["b-sem-old"] },
  ];
  const resCode = await session.search("sleep during:2026-11", { searchCode: true });
  const meaningCode = await resCode.searchMeaning();
  assert.deepEqual(meaningCode.results.map((r) => r.uid), ["b-sem-code", "b-sem-daily"]);

  // 3. uidsOnly never calls semanticSearch even if byMeaning: true is passed.
  const callsBefore = semCalls.length;
  const lean = await session.search("sleep", { uidsOnly: true, byMeaning: true });
  assert.equal(semCalls.length, callsBefore);
  assert.equal(lean.meaning, undefined);

  // 4. Cancellation by a newer search or external callback cancels searchMeaning.
  const resForCancel = await session.search("sleep");
  const cancelledOut = await resForCancel.searchMeaning({ isCancelled: () => true });
  assert.equal(cancelledOut.cancelled, true);

  // 5. Disabled semanticSearch returns available: false without calling adapter.semanticSearch.
  semEnabled = false;
  const callsBeforeOff = semCalls.length;
  const offOut = await resForCancel.searchMeaning();
  assert.equal(offOut.available, false);
  assert.equal(semCalls.length, callsBeforeOff);
});

test("v0.6 §1.1: isWeakForMeaning and bestPoints evaluate exact, word-forms, page-link, closest, and zero-result searches", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Root", isPage: true },
    // Weak 2-term exact match on pg1 (alpha at depth 2, beta at depth 2 -> 20 pts < 50)
    { id: 2, uid: "b2", text: "branch a", parentId: 1 },
    { id: 3, uid: "b3", text: "alpha leaf", parentId: 2 },
    { id: 4, uid: "b4", text: "branch b", parentId: 1 },
    { id: 5, uid: "b5", text: "beta leaf", parentId: 4 },
    // Weak exact match on pg2 (delta at depth 2, studies at depth 2 -> 20 pts)
    // plus strong word-form hit on pg2b (delta + study in same block -> 2000 pts >= 50)
    { id: 10, uid: "pg2", text: "Forms", isPage: true },
    { id: 11, uid: "b11", text: "branch c", parentId: 10 },
    { id: 12, uid: "b12", text: "studies exact deep", parentId: 11 },
    { id: 13, uid: "b13", text: "other branch", parentId: 10 },
    { id: 14, uid: "b14", text: "delta exact deep", parentId: 13 },
    { id: 16, uid: "pg2b", text: "FormsStrong", isPage: true },
    { id: 15, uid: "b15", text: "delta study together", parentId: 16 },
    // Page-link strong hit: linking block has "epsilon [[LinkedCard]]" and LinkedCard has child "zeta" (1010 pts)
    // Plus weak exact hit on pg3 (epsilon at depth 2, zeta at depth 2 -> 20 pts)
    { id: 20, uid: "pg3", text: "WeakLink", isPage: true },
    { id: 21, uid: "b21", text: "wl a", parentId: 20 },
    { id: 22, uid: "b22", text: "epsilon exact deep", parentId: 21 },
    { id: 23, uid: "b23", text: "wl b", parentId: 20 },
    { id: 24, uid: "b24", text: "zeta exact deep", parentId: 23 },
    { id: 30, uid: "pgLink", text: "LinkedCard", isPage: true },
    { id: 31, uid: "b31", text: "zeta child", parentId: 30 },
    { id: 32, uid: "b32", text: "epsilon [[LinkedCard]]", parentId: 10, refs: [30] },
    // Near-miss block for 3-term query (alpha beta missingword -> closest with 2000 pts)
    { id: 40, uid: "b40", text: "omega kappa together", parentId: 10 },
  ];
  const baseAdapter = createFakeOutline(nodes).adapter;
  const adapter = {
    ...baseAdapter,
    semanticSearchEnabled: () => true,
    async semanticSearch() {
      return [{ type: "block", uid: "pg1", topUids: ["pg1"] }];
    },
  };
  const session = createSearchSession({ adapter, yieldTurn: () => Promise.resolve() });

  // 1. Zero results -> weak
  const zeroRes = await session.search("nonexistentword");
  assert.equal(zeroRes.total, 0);
  assert.equal(zeroRes.bestPoints, 0);
  assert.equal(isWeakForMeaning(zeroRes), true);

  // 2. Near-miss (closest === true) -> weak even though near-miss row has 2000 points
  const closestRes = await session.search("omega kappa nonexistentword");
  assert.equal(closestRes.closest, true);
  assert.equal(closestRes.results[0].points, 2000);
  assert.equal(closestRes.bestPoints, 0);
  assert.equal(isWeakForMeaning(closestRes), true);

  // 3. 2-term weak exact match (< 50 pts) -> bestPoints = 20, weakForMeaning = true, searchMeaning skips nothing
  const weakTwo = await session.search("alpha beta");
  assert.equal(weakTwo.weak, false, "v0.4 groups flag remains false for 2-term queries");
  assert.equal(weakTwo.bestPoints, 20);
  assert.equal(isWeakForMeaning(weakTwo), true);
  const weakMeaning = await weakTwo.searchMeaning();
  assert.deepEqual(weakMeaning.results.map((r) => r.uid), ["pg1"], "weak search does not skip pg1 from By meaning");

  // 4. Weak exact (20 pts) + strong word-form (2000 pts) -> bestPoints = 2000 >= 50 -> strong!
  const withForm = await session.search("delta studies", { wordForms: true });
  assert.equal(withForm.exactTotal > 0 && withForm.formTotal > 0, true);
  assert.equal(withForm.results[0].points < WEAK_POINTS, true, "first exact row is weak");
  assert.equal(withForm.bestPoints >= WEAK_POINTS, true, "word-form part lifts bestPoints >= 50");
  assert.equal(isWeakForMeaning(withForm), false);

  // 5. Weak exact (20 pts) + strong page-link (1010 pts) -> bestPoints >= 50 -> strong!
  const withLink = await session.search("epsilon zeta", { followPageLinks: true });
  assert.equal(withLink.exactTotal > 0 && withLink.linkTotal > 0, true);
  assert.equal(withLink.results[0].points < WEAK_POINTS, true, "first exact row is weak");
  assert.equal(withLink.bestPoints >= WEAK_POINTS, true, "page-link part lifts bestPoints >= 50");
  assert.equal(isWeakForMeaning(withLink), false);
});

test("v0.6.1 §1: weak search identifies likely odd word, promotes top 3 lead rows with likely:true/without, and removes them from near-miss rows and groups", async () => {
  assert.equal(LEAD_LIMIT, 3);
  assert.equal(NEAR_FIRST_SURPRISE, 10);

  // Zero-result weak search: alpha+beta meet 5 times on separate blocks; sauna is on a totally separate page.
  const nodes = [
    { id: 1, uid: "pg1", text: "Cardio", isPage: true },
    { id: 2, uid: "ab1", text: "alpha beta one", parentId: 1, time: 10 },
    { id: 3, uid: "ab2", text: "alpha beta two", parentId: 1, time: 20 },
    { id: 4, uid: "ab3", text: "alpha beta three", parentId: 1, time: 30 },
    { id: 5, uid: "ab4", text: "alpha beta four", parentId: 1, time: 40 },
    { id: 6, uid: "ab5", text: "alpha beta five", parentId: 1, time: 50 },
    { id: 10, uid: "pg2", text: "Wellness", isPage: true },
    { id: 11, uid: "s1", text: "sauna session", parentId: 10, time: 5 },
    { id: 12, uid: "pg3", text: "Misc", isPage: true },
    { id: 13, uid: "as1", text: "alpha sauna note", parentId: 12, time: 1 },
  ];
  // Pad with filler nodes so N is large enough for strong positive association between alpha and beta
  for (let i = 100; i < 260; i += 1) {
    nodes.push({ id: i, uid: `f${i}`, text: `filler node ${i}`, parentId: 12 });
  }
  const outline = createFakeOutline(nodes);
  const session = newSession(outline);

  const zeroWeak = await session.search("alpha beta sauna");
  assert.deepEqual(zeroWeak.oddWord, { index: 2, term: "sauna" });
  assert.equal(zeroWeak.likely.length, 3);
  assert.deepEqual(zeroWeak.likely.map((r) => r.uid), ["ab5", "ab4", "ab3"]);
  for (const row of zeroWeak.likely) {
    assert.equal(row.likely, true);
    assert.equal(row.without, "sauna");
    assert.deepEqual(row.terms, ["alpha", "beta", "sauna"]);
  }
  // Lead rows must be removed from the remaining closest near-miss rows
  assert.equal(zeroWeak.closest, true);
  const remainingUids = zeroWeak.results.map((r) => r.uid);
  for (const leadUid of ["ab5", "ab4", "ab3"]) {
    assert.equal(remainingUids.includes(leadUid), false, `lead row ${leadUid} removed from closest`);
  }
  assert.equal(remainingUids.includes("ab2"), true);
  assert.equal(remainingUids.includes("ab1"), true);
  assert.equal(remainingUids.includes("as1"), true);

  // Weak-with-results (< 50 pts): lead rows are removed from the per-word groups that follow
  outline.addNode({ id: 30, uid: "pgWeak", text: "Weak All Three", isPage: true });
  outline.addNode({ id: 31, uid: "wa1", text: "mid a", parentId: 30 });
  outline.addNode({ id: 32, uid: "wa2", text: "alpha deep", parentId: 31 });
  outline.addNode({ id: 33, uid: "wb1", text: "mid b", parentId: 30 });
  outline.addNode({ id: 34, uid: "wb2", text: "beta deep", parentId: 33 });
  outline.addNode({ id: 35, uid: "wc1", text: "mid c", parentId: 30 });
  outline.addNode({ id: 36, uid: "wc2", text: "sauna deep", parentId: 35 });
  session.clearAllCaches();

  const weakWithRes = await session.search("alpha beta sauna");
  assert.equal(weakWithRes.weak, true);
  assert.equal(weakWithRes.closest, false);
  assert.deepEqual(weakWithRes.results.map((r) => r.uid), ["pgWeak"]);
  assert.deepEqual(weakWithRes.oddWord, { index: 2, term: "sauna" });
  assert.deepEqual(weakWithRes.likely.map((r) => r.uid), ["ab5", "ab4", "ab3"]);
  assert.equal(weakWithRes.likely.every((r) => r.likely === true && r.without === "sauna"), true);
  const saunaGroup = weakWithRes.groups.find((g) => g.without === "sauna");
  assert.ok(saunaGroup, "remaining 2 rows still form the without-sauna group");
  assert.deepEqual(saunaGroup.results.map((r) => r.uid), ["ab2", "ab1"]);
  for (const g of weakWithRes.groups) {
    for (const leadUid of ["ab5", "ab4", "ab3"]) {
      assert.equal(g.results.some((r) => r.uid === leadUid), false, `lead row ${leadUid} deduped from groups`);
    }
  }

  // Strong search (>= 50 pts): pays nothing, oddWord is null, likely is [], searchSurprise is 0, nearFirst is false
  outline.addNode({ id: 40, uid: "pgStrong", text: "Strong Page", isPage: true });
  outline.addNode({ id: 41, uid: "bStrong", text: "alpha beta sauna together", parentId: 40 });
  session.clearAllCaches();
  const strong = await session.search("alpha beta sauna");
  assert.equal(strong.bestPoints >= WEAK_POINTS, true);
  assert.equal(strong.oddWord, null);
  assert.deepEqual(strong.likely, []);
  assert.equal(strong.searchSurprise, 0);
  assert.equal(strong.nearFirst, false);
});

test("v0.6.1 §1: no odd word on ties, when a term has zero hits, or on <3 terms; scopes change N", async () => {
  // Symmetric disjoint pages -> exact tie -> oddWord is null, likely is []
  const tieOutline = createFakeOutline([
    { id: 1, uid: "pg1", text: "P1", isPage: true },
    { id: 2, uid: "b2", text: "alpha one", parentId: 1 },
    { id: 3, uid: "pg2", text: "P2", isPage: true },
    { id: 4, uid: "b4", text: "beta one", parentId: 3 },
    { id: 5, uid: "pg3", text: "P3", isPage: true },
    { id: 6, uid: "b6", text: "gamma one", parentId: 5 },
  ]);
  const tieSession = newSession(tieOutline);
  const tieRes = await tieSession.search("alpha beta gamma");
  assert.equal(tieRes.oddWord, null);
  assert.deepEqual(tieRes.likely, []);

  // Term with zero hits -> existing missing-word rule names it, oddWord is null
  const missOutline = createFakeOutline([
    { id: 1, uid: "pg1", text: "P1", isPage: true },
    { id: 2, uid: "b2", text: "alpha beta pair", parentId: 1 },
  ]);
  const missSession = newSession(missOutline);
  const missRes = await missSession.search("alpha beta nonexistentword", { autocorrect: false });
  assert.equal(missRes.oddWord, null);
  assert.deepEqual(missRes.likely, []);
  assert.equal(missRes.closest, true);
  assert.deepEqual(missRes.results.map((r) => r.uid), ["b2"]);

  // Scope changes N: inside small scope [[Scoped]], alpha (size 10) and beta (size 10) share 3 nodes
  // while gamma (size 3) shares 1 with each. Unscoped (large N) calls gamma odd; scoped (N=19) flips assoc!
  const weakScopeNodes = [
    { id: 1, uid: "pgS", text: "Scoped", isPage: true },
    { id: 2, uid: "br1", text: "branch 1", parentId: 1 },
    { id: 3, uid: "ab1", text: "alpha beta", parentId: 2 },
    { id: 4, uid: "br2", text: "branch 2", parentId: 1 },
    { id: 5, uid: "a1", text: "alpha 1", parentId: 4 },
    { id: 6, uid: "a2", text: "alpha 2", parentId: 4 },
    { id: 7, uid: "a3", text: "alpha 3", parentId: 4 },
    { id: 8, uid: "a4", text: "alpha 4", parentId: 4 },
    { id: 16, uid: "a5", text: "alpha 5", parentId: 4 },
    { id: 17, uid: "a6", text: "alpha 6", parentId: 4 },
    { id: 9, uid: "br3", text: "branch 3", parentId: 1 },
    { id: 10, uid: "b1", text: "beta 1", parentId: 9 },
    { id: 11, uid: "b2", text: "beta 2", parentId: 9 },
    { id: 12, uid: "b3", text: "beta 3", parentId: 9 },
    { id: 13, uid: "b4", text: "beta 4", parentId: 9 },
    { id: 18, uid: "b5", text: "beta 5", parentId: 9 },
    { id: 19, uid: "b6", text: "beta 6", parentId: 9 },
    { id: 14, uid: "br4", text: "branch 4", parentId: 1 },
    { id: 15, uid: "g1", text: "gamma 1", parentId: 14 },
    { id: 20, uid: "pgOther", text: "Outside", isPage: true },
  ];
  for (let i = 100; i < 400; i += 1) {
    weakScopeNodes.push({ id: i, uid: `pad${i}`, text: `padding ${i}`, parentId: 20 });
  }
  const scopeOutline = createFakeOutline(weakScopeNodes);
  const scopeSession = newSession(scopeOutline);
  const unscoped = await scopeSession.search("alpha beta gamma");
  const scoped = await scopeSession.search("alpha beta gamma in:[[Scoped]]");
  assert.equal(unscoped.weak, true);
  assert.equal(scoped.weak, true);
  assert.deepEqual(unscoped.oddWord, { index: 2, term: "gamma" });
  assert.equal(scoped.oddWord, null, "scoped N=19 changes pairwise association");
});

test("v0.6.1 §1: under a scope the odd word is judged only on nodes inside the scope", async () => {
  // Scope = blocks tagged #Tag and what is under them. Inside it alpha and beta meet once and gamma never
  // meets either. Untagged sections above the tagged blocks hold alpha+gamma and beta+gamma side by side;
  // those sections are outside the scope and must not count as meetings.
  const nodes = [
    { id: 1, uid: "pgP", text: "Project", isPage: true },
    { id: 2, uid: "pgT", text: "Tag", isPage: true },
    { id: 3, uid: "core", text: "#Tag core", parentId: 1, refs: [2] },
    { id: 4, uid: "a0", text: "alpha note", parentId: 3 },
    { id: 5, uid: "b0", text: "beta note", parentId: 3 },
  ];
  for (let k = 0; k < 5; k += 1) {
    nodes.push({ id: 10 + 10 * k, uid: `s${k}`, text: `section ${k}`, parentId: 1 });
    nodes.push({ id: 11 + 10 * k, uid: `sa${k}`, text: `#Tag alpha item ${k}`, parentId: 10 + 10 * k, refs: [2] });
    nodes.push({ id: 12 + 10 * k, uid: `sg${k}`, text: `#Tag gamma item ${k}`, parentId: 10 + 10 * k, refs: [2] });
    nodes.push({ id: 100 + 10 * k, uid: `r${k}`, text: `region ${k}`, parentId: 1 });
    nodes.push({ id: 101 + 10 * k, uid: `rb${k}`, text: `#Tag beta item ${k}`, parentId: 100 + 10 * k, refs: [2] });
    nodes.push({ id: 102 + 10 * k, uid: `rg${k}`, text: `#Tag gamma thing ${k}`, parentId: 100 + 10 * k, refs: [2] });
  }
  const session = newSession(createFakeOutline(nodes));
  const scoped = await session.search("alpha beta gamma in:#Tag");
  assert.equal(scoped.total, 0);
  assert.deepEqual(scoped.oddWord, { index: 2, term: "gamma" });
});

test("v0.6.1 §2: searchSurprise and nearFirst gate at 10, and searchMeaning skips top 5 near-side uids when nearFirst", async () => {
  // Large graph so rare 2-word leaf block has surprise >= 10, while huge hub page has surprise < 10
  const nodes = [
    { id: 1, uid: "pgRare", text: "Rare Page", isPage: true },
    { id: 2, uid: "bRare", text: "quartz basalt together", parentId: 1 },
    { id: 3, uid: "pgOther", text: "Other Page", isPage: true },
    { id: 4, uid: "bSauna", text: "sauna solo", parentId: 3 },
  ];
  // 250 filler nodes -> p(quartz) = 1/254, p(basalt) = 1/254 -> n=1 -> surprise = -2*ln(1/254) ≈ 11.07 >= 10!
  for (let i = 100; i < 350; i += 1) {
    nodes.push({ id: i, uid: `pad${i}`, text: `filler ${i}`, parentId: 3 });
  }
  const baseAdapter = createFakeOutline(nodes).adapter;
  const semHits = [
    { type: "block", uid: "bRare", topUids: ["bRare"] },
    { type: "block", uid: "bSauna", topUids: ["bSauna"] },
  ];
  const adapter = {
    ...baseAdapter,
    semanticSearchEnabled: () => true,
    async semanticSearch() {
      return { available: true, hits: semHits };
    },
  };
  const session = createSearchSession({ adapter, yieldTurn: () => Promise.resolve() });

  const highSurprise = await session.search("quartz basalt sauna");
  assert.equal(highSurprise.nearFirst, true);
  assert.ok(highSurprise.searchSurprise >= NEAR_FIRST_SURPRISE);
  assert.deepEqual(highSurprise.likely.map((r) => r.uid), ["bRare"]);
  // Default searchMeaning when nearFirst skips top 5 near-side uids (which includes bRare!)
  const meaningNearFirst = await highSurprise.searchMeaning();
  assert.deepEqual(meaningNearFirst.results.map((r) => r.uid), ["bSauna"]);

  // Low-surprise weak search: 0 near-side rows -> searchSurprise = 0, nearFirst = false -> skips nothing
  const lowSurprise = await session.search("nohit1 nohit2", { autocorrect: false });
  assert.equal(lowSurprise.searchSurprise, 0);
  assert.equal(lowSurprise.nearFirst, false);
  const meaningFirst = await lowSurprise.searchMeaning();
  assert.deepEqual(meaningFirst.results.map((r) => r.uid), ["bRare", "bSauna"]);
});
