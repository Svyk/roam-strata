import assert from "node:assert/strict";
import test from "node:test";

import { createRoamDataAdapter, escapeTermPattern } from "../src/roam-data.js";
import { createSearchSession } from "../src/search.js";

function createFakeOutline(initialNodes) {
  const nodes = new Map();
  const parents = new Map();
  const codeBlocks = new Set();

  function addNode({ id, uid, text, isPage = false, parentId = undefined, isCode = false }) {
    nodes.set(id, { id, uid, text, isPage });
    if (parentId !== undefined) parents.set(id, parentId);
    if (isCode) codeBlocks.add(id);
  }

  for (const n of initialNodes) addNode(n);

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
      return {
        parents: new Map(parents),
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
      { uid: "b4", text: "Salt and pepper the dressing", mark: 1, terms: ["pepper", "salt"] },
      { uid: "b6", text: "Steak", mark: 2, terms: ["steak"] },
    ],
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

  // Closing the window clears the term cache, while index stays valid for 60 s
  session.clearTermCache();
  await session.search("pepper");
  assert.deepEqual(outline.stats.scanCalls, ["pepper", "salt", "pepper"]);
  assert.equal(outline.stats.buildIndexCalls, 1);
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
