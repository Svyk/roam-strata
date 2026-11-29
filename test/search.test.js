import assert from "node:assert/strict";
import test from "node:test";

import { createRoamDataAdapter, escapeTermPattern } from "../src/roam-data.js";
import { createSearchSession, mergeNearMissRuns } from "../src/search.js";

function createFakeOutline(initialNodes, initialRefs = []) {
  const nodes = new Map();
  const parents = new Map();
  const referrers = new Map();
  const codeBlocks = new Set();

  function addNode({ id, uid, text, isPage = false, parentId = undefined, isCode = false }) {
    nodes.set(id, { id, uid, text, isPage });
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
    pullCalls: [],
  };

  let scanHook = null;

  const adapter = {
    async buildIndex() {
      stats.buildIndexCalls += 1;
      const clonedRefs = new Map();
      for (const [k, v] of referrers) clonedRefs.set(k, [...v]);
      return {
        parents: new Map(parents),
        referrers: clonedRefs,
        codeBlocks: new Set(codeBlocks),
      };
    },

    async scanTerm(term) {
      stats.scanCalls.push(term);
      if (scanHook) await scanHook(term);
      const needle = term.toLowerCase();
      const blocks = [];
      const pages = [];
      for (const node of nodes.values()) {
        if (node.text.toLowerCase().includes(needle)) {
          if (node.isPage) pages.push(node.id);
          else blocks.push(node.id);
        }
      }
      return { blocks, pages };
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
  assert.deepEqual(res.missing, []);
  assert.equal(outline.stats.pullCalls.length, 1);

  assert.deepEqual(res.results[0], {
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
      { uid: "b4", text: "Salt and pepper the dressing", mark: 1, terms: ["pepper", "salt"], viaRef: false },
      { uid: "b6", text: "Steak", mark: 2, terms: ["steak"], viaRef: false },
    ],
    without: null,
  });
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
              return makeReadOnlyProxy([makeReadOnlyProxy([2])]);
            }
            if (query.includes(":node/title")) {
              return makeReadOnlyProxy([makeReadOnlyProxy([1])]);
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
  assert.deepEqual(scan, { blocks: [2], pages: [1] });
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
          if (query.includes(":block/string")) return [[2]];
          if (query.includes(":node/title")) return [[1]];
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
  assert.deepEqual(scan, { blocks: [2], pages: [1] });

  const pulled = await adapter.pullNodes([1, 2]);
  assert.equal(pulled.get(1).text, "Sync Page");
  assert.equal(pulled.get(2).text, "sync pepper");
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
  assert.equal(onRes.closest, false);
  assert.equal(onRes.results[0].uid, "b11");
  assert.equal(onRes.results[0].points, 1010);
  assert.deepEqual(onRes.results[0].evidence, [
    { uid: "b2", text: "Call the dentist", mark: 2, terms: ["dentist"], viaRef: true },
  ]);

  const offRes = await session.search("dentist friday", { followRefs: false });
  assert.equal(offRes.total, 0);
  assert.equal(offRes.closest, false);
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
  assert.equal(res.total, 1);
  assert.deepEqual(res.missing, [2]);
  assert.deepEqual(res.missingTerms, ["zzq"]);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].uid, "b2");
  assert.equal(res.results[0].without, "zzq");
  assert.deepEqual(res.results[0].evidence, [
    { uid: "b3", text: "Add salt", mark: 1, terms: ["salt"], viaRef: false },
  ]);
});

test("near misses: merges each-term-dropped runs with higher units winning, then earlier dropped term on ties", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "b2", text: "alpha beta", parentId: 1 },        // without gamma -> 2000
    { id: 10, uid: "pg2", text: "Page 2", isPage: true },
    { id: 11, uid: "b11", text: "beta gamma", parentId: 10 },      // without alpha -> 2000 (higher id than b2)
    { id: 20, uid: "pg3", text: "Page 3", isPage: true },
    { id: 21, uid: "b21", text: "alpha only", parentId: 20 },      // without beta -> 1100
    { id: 22, uid: "b22", text: "gamma child", parentId: 21 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  const res = await session.search("alpha beta gamma");
  assert.equal(res.closest, true);
  assert.equal(res.total, 3);
  assert.deepEqual(res.missing, []);
  assert.deepEqual(res.missingTerms, []);

  assert.deepEqual(
    res.results.map((r) => ({ uid: r.uid, without: r.without, points: r.points })),
    [
      { uid: "b11", without: "alpha", points: 2000 },
      { uid: "b2", without: "gamma", points: 2000 },
      { uid: "b21", without: "beta", points: 1100 },
    ],
  );
  assert.deepEqual(res.results[2].evidence, [
    { uid: "b22", text: "gamma child", mark: 1, terms: ["gamma"], viaRef: false },
  ]);

  // Direct merge tie-rule verification when the same node appears in multiple runs
  const merged = mergeNearMissRuns([
    {
      dropIndex: 2,
      without: "gamma",
      terms: ["alpha", "beta"],
      results: [
        { id: 5, units: 110_000_000, points: 1100, marks: [0, 1], evidence: [5, 6], viaRef: [false, false] },
        { id: 8, units: 200_000_000, points: 2000, marks: [0, 0], evidence: [8, 8], viaRef: [false, false] },
      ],
    },
    {
      dropIndex: 0,
      without: "alpha",
      terms: ["beta", "gamma"],
      results: [
        { id: 5, units: 200_000_000, points: 2000, marks: [0, 0], evidence: [5, 5], viaRef: [false, false] },
        { id: 8, units: 200_000_000, points: 2000, marks: [0, 0], evidence: [8, 8], viaRef: [false, false] },
      ],
    },
    {
      dropIndex: 1,
      without: "beta",
      terms: ["alpha", "gamma"],
      results: [
        { id: 5, units: 200_000_000, points: 2000, marks: [0, 0], evidence: [5, 5], viaRef: [false, false] },
      ],
    },
  ]);

  assert.deepEqual(
    merged.map((m) => ({ id: m.id, units: m.units, without: m.without })),
    [
      { id: 8, units: 200_000_000, without: "alpha" },
      { id: 5, units: 200_000_000, without: "alpha" },
    ],
  );
});

test("near misses: two absent terms and 2-term queries produce no near misses", async () => {
  const outline = createFakeOutline([
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "b2", text: "pepper note", parentId: 1 },
    { id: 3, uid: "pg2", text: "Page 2", isPage: true },
    { id: 4, uid: "b4", text: "salt note", parentId: 3 },
  ]);

  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
  });

  // Two absent terms -> no near misses
  const twoMissing = await session.search("pepper zzq1 zzq2");
  assert.equal(twoMissing.closest, false);
  assert.equal(twoMissing.total, 0);
  assert.deepEqual(twoMissing.missingTerms, ["zzq1", "zzq2"]);
  assert.deepEqual(twoMissing.results, []);

  // 2-term query with one absent term -> no near misses
  const twoTermAbsent = await session.search("pepper zzq1");
  assert.equal(twoTermAbsent.closest, false);
  assert.equal(twoTermAbsent.total, 0);
  assert.deepEqual(twoTermAbsent.missingTerms, ["zzq1"]);
  assert.deepEqual(twoTermAbsent.results, []);

  // 2-term query with both present separately -> no near misses
  const twoTermSplit = await session.search("pepper salt");
  assert.equal(twoTermSplit.closest, false);
  assert.equal(twoTermSplit.total, 0);
  assert.deepEqual(twoTermSplit.missingTerms, []);
  assert.deepEqual(twoTermSplit.results, []);
});

test("near misses: paging works over the merged list", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "pg2", text: "Page 2", isPage: true },
  ];
  for (let i = 10; i < 14; i += 1) {
    nodes.push({ id: i, uid: `ab${i}`, text: "alpha beta", parentId: 1 });
  }
  for (let i = 20; i < 23; i += 1) {
    nodes.push({ id: i, uid: `bg${i}`, text: "beta gamma", parentId: 2 });
  }
  const outline = createFakeOutline(nodes);
  const session = createSearchSession({
    adapter: outline.adapter,
    yieldTurn: () => Promise.resolve(),
    pageSize: 3,
  });

  const page1 = await session.search("alpha beta gamma", { limit: 3 });
  assert.equal(page1.closest, true);
  assert.equal(page1.total, 7);
  assert.equal(page1.hasMore, true);
  assert.deepEqual(
    page1.results.map((r) => [r.uid, r.without]),
    [
      ["bg22", "alpha"],
      ["bg21", "alpha"],
      ["bg20", "alpha"],
    ],
  );

  const page2 = await page1.loadMore(3);
  assert.equal(page2.cancelled, false);
  assert.equal(page2.total, 7);
  assert.equal(page2.hasMore, true);
  assert.deepEqual(
    page2.results.map((r) => [r.uid, r.without]),
    [
      ["ab13", "gamma"],
      ["ab12", "gamma"],
      ["ab11", "gamma"],
    ],
  );

  const page3 = await page1.loadMore(3);
  assert.equal(page3.hasMore, false);
  assert.deepEqual(
    page3.results.map((r) => [r.uid, r.without]),
    [["ab10", "gamma"]],
  );
});
