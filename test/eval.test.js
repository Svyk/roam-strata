import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

import { makePatternStem, STOP_WORDS } from "../src/query.js";
import {
  exportGraph,
  pickPageTarget,
  requireWebSocket,
  writeSnapshotFile,
} from "../scripts/eval/export.mjs";
import {
  buildDisplayedLayout,
  buildLiveSetupExpression,
  findSubtreeHitRank,
  formatLiveTable,
  isHitInSubtree,
  parseArgs as parseLiveArgs,
  parseParaphraseQueries,
  runLiveEval,
  summarizeLiveOutcomes,
} from "../scripts/eval/live.mjs";
import {
  ORDER_VARIANTS,
  SCENARIO_NAMES,
  buildSnapshotGraph,
  cleanupSnapshot,
  computeMetrics,
  createSnapshotAdapter,
  evaluateScenarios,
  evaluateSnapshot,
  formatScenarioTable,
  formatTable,
  generateQueries,
  generateScenarioQueries,
  hasProperDescendantWithAllWords,
  median,
  mutateTypo,
  mutateWordForm,
  outlineLca,
  parseArgs,
  summarizeOutcomes,
  supportsOrderOption,
} from "../scripts/eval/run.mjs";

const runExec = promisify(execFile);
const rootPath = fileURLToPath(new URL("../", import.meta.url));
const fixturePath = resolve(rootPath, "test/fixtures/eval-snapshot.json");
const fixtureSnapshot = JSON.parse(await readFile(fixturePath, "utf8"));

test("snapshot adapter implements the full spec §2 contract accurately", async () => {
  const adapter = createSnapshotAdapter(fixtureSnapshot);
  const index = await adapter.buildIndex();

  assert.ok(index.parents instanceof Map);
  assert.ok(index.referrers instanceof Map);
  assert.ok(index.codeBlocks instanceof Set);

  // Code blocks include both plain and leading-whitespace fenced blocks.
  const uidMap = await adapter.uidsToIds([
    "p-botany",
    "p-marine",
    "b-ceramics-0",
    "b-cross-pageref",
    "b-cross-blockref",
    "b-cross-code1",
    "b-cross-code2",
    "b-botany-0-0-sub",
    "does-not-exist",
  ]);
  assert.equal(uidMap.has("does-not-exist"), false);
  assert.equal(index.codeBlocks.has(uidMap.get("b-cross-code1")), true);
  assert.equal(index.codeBlocks.has(uidMap.get("b-cross-code2")), true);
  assert.equal(index.codeBlocks.has(uidMap.get("b-cross-pageref")), false);

  // buildIndex().referrers includes ONLY block-to-block refs (not page refs).
  assert.deepEqual(
    index.referrers.get(uidMap.get("b-ceramics-0")),
    [uidMap.get("b-cross-blockref")],
  );
  assert.equal(index.referrers.has(uidMap.get("p-botany")), false);

  // scanRefs(pageId) returns referencing blocks plus the page itself with parallel times.
  const botanyRef = await adapter.scanRefs(uidMap.get("p-botany"));
  assert.deepEqual(botanyRef.blocks, [uidMap.get("b-cross-pageref")]);
  assert.equal(botanyRef.blockTimes.length, botanyRef.blocks.length);
  assert.deepEqual(botanyRef.pages, [uidMap.get("p-botany")]);
  assert.equal(botanyRef.pageTimes.length, 1);
  assert.ok(botanyRef.pageTimes[0] > 0);

  // pageTitles returns { exact, lower } maps from title to page id, like roam-data.js.
  const titles = await adapter.pageTitles();
  assert.ok(titles.exact.size >= 10);
  assert.equal(titles.exact.get("Botanical Archive"), uidMap.get("p-botany"));
  assert.equal(titles.lower.get("botanical archive"), uidMap.get("p-botany"));
  assert.equal(await adapter.pageCount(), titles.exact.size);

  // scanTerm returns parallel arrays and performs case-insensitive literal substring match.
  const scan = await adapter.scanTerm("LANTERN");
  assert.equal(scan.blocks.length, scan.blockTexts.length);
  assert.equal(scan.blocks.length, scan.blockTimes.length);
  assert.equal(scan.pages.length, scan.pageTexts.length);
  assert.equal(scan.pages.length, scan.pageTimes.length);
  assert.ok(scan.blocks.length >= 3);
  for (const text of scan.blockTexts) {
    assert.ok(text.toLowerCase().includes("lantern"));
  }

  // Regex metacharacters in scanTerm are matched literally.
  const bracketScan = await adapter.scanTerm("[[Botanical");
  assert.deepEqual(bracketScan.blocks, [uidMap.get("b-cross-pageref")]);

  // Pattern stems match regex case-insensitively while literal regex strings stay literal.
  const patAdapter = createSnapshotAdapter({
    nodes: [
      { id: 1, uid: "p1", parent: null, text: "Case Study", isPage: true, time: 1, refs: [] },
      { id: 2, uid: "b2", parent: 1, text: "New studies published", isPage: false, time: 2, refs: [] },
      { id: 3, uid: "b3", parent: 1, text: "A student in studio", isPage: false, time: 3, refs: [] },
    ],
  });
  const patScan = await patAdapter.scanTerm(makePatternStem("stud"));
  assert.deepEqual(patScan.pages, [1]);
  assert.deepEqual(patScan.blocks, [2]);
  const litScan = await patAdapter.scanTerm("stud(?:y|ie)");
  assert.deepEqual(litScan.pages, []);
  assert.deepEqual(litScan.blocks, []);

  // pullNodes resolves pageTitle/pageUid up the outline tree and deduplicates ids.
  const deepId = uidMap.get("b-botany-0-0-sub");
  const pageId = uidMap.get("p-botany");
  const pulled = await adapter.pullNodes([deepId, deepId, pageId, 999_999]);
  assert.equal(pulled.size, 2);
  assert.deepEqual(pulled.get(deepId), {
    id: deepId,
    uid: "b-botany-0-0-sub",
    isPage: false,
    text: "Subnote verifying botanyfield calibration sample",
    pageTitle: "Botanical Archive",
    pageUid: "p-botany",
    time: pulled.get(deepId).time,
  });
  assert.equal(typeof pulled.get(deepId).time, "number");
  assert.deepEqual(pulled.get(pageId), {
    id: pageId,
    uid: "p-botany",
    isPage: true,
    text: "Botanical Archive",
    pageTitle: "Botanical Archive",
    pageUid: "p-botany",
    time: pulled.get(pageId).time,
  });
});

test("outlineLca finds the lowest common outline ancestor and handles edge cases", () => {
  const parents = new Map([
    [2, 1],
    [3, 1],
    [4, 2],
    [5, 2],
    [6, 4],
    [7, 3],
    [20, 10],
  ]);

  assert.equal(outlineLca([4, 5], parents), 2);
  assert.equal(outlineLca([6, 7], parents), 1);
  assert.equal(outlineLca([2, 6], parents), 2);
  assert.equal(outlineLca([1, 6, 7], parents), 1);
  assert.equal(outlineLca([6], parents), 6);
  assert.equal(outlineLca([6, 20], parents), null);
  assert.equal(outlineLca([], parents), null);
});

test("rejection rule detects proper descendants holding all k words within maxLevels", () => {
  const miniSnapshot = {
    nodes: [
      { id: 1, uid: "t", parent: null, text: "Target Root", isPage: true, time: 1, refs: [] },
      { id: 2, uid: "a", parent: 1, text: "Branch with olivine sample", isPage: false, time: 1, refs: [] },
      { id: 3, uid: "b", parent: 1, text: "Branch with garnet matrix", isPage: false, time: 1, refs: [] },
      { id: 4, uid: "a1", parent: 2, text: "Nested garnetite substring", isPage: false, time: 1, refs: [] },
      { id: 5, uid: "b1", parent: 3, text: "Level two spacer", isPage: false, time: 1, refs: [] },
      { id: 6, uid: "b2", parent: 5, text: "Level three spacer", isPage: false, time: 1, refs: [] },
      { id: 7, uid: "b3", parent: 6, text: "Level four spacer", isPage: false, time: 1, refs: [] },
      { id: 8, uid: "b4", parent: 7, text: "Level five spacer", isPage: false, time: 1, refs: [] },
      { id: 9, uid: "b5", parent: 8, text: "Deep zircon far below", isPage: false, time: 1, refs: [] },
      { id: 10, uid: "c", parent: 1, text: "Branch with topaz prism", isPage: false, time: 1, refs: [] },
      { id: 11, uid: "c1", parent: 10, text: "```js\nconst garnet = 1;\n```", isPage: false, time: 1, refs: [] },
    ],
  };

  const graph = buildSnapshotGraph(miniSnapshot, { maxDfRatio: 1 });

  // Node 2 (proper descendant of 1) has "olivine" at depth 0 and "garnet" (substring of garnetite) at depth 1 -> REJECT.
  assert.equal(
    hasProperDescendantWithAllWords(1, ["olivine", "garnet"], {
      children: graph.children,
      nodeById: graph.nodeById,
      codeBlocks: graph.codeBlocks,
      maxLevels: 4,
    }),
    true,
  );

  // "olivine" is only under 2 and "topaz" is only under 10 -> no proper descendant holds both -> ACCEPT.
  assert.equal(
    hasProperDescendantWithAllWords(1, ["olivine", "topaz"], {
      children: graph.children,
      nodeById: graph.nodeById,
      codeBlocks: graph.codeBlocks,
      maxLevels: 4,
    }),
    false,
  );

  // "garnet" is in 3 and "zircon" is 5 levels below 3 (> maxLevels=4) -> 3 cannot match within 4 levels -> ACCEPT.
  assert.equal(
    hasProperDescendantWithAllWords(1, ["garnet", "zircon"], {
      children: graph.children,
      nodeById: graph.nodeById,
      codeBlocks: graph.codeBlocks,
      maxLevels: 4,
    }),
    false,
  );
  // With maxLevels=5, node 3 holds both -> REJECT.
  assert.equal(
    hasProperDescendantWithAllWords(1, ["garnet", "zircon"], {
      children: graph.children,
      nodeById: graph.nodeById,
      codeBlocks: graph.codeBlocks,
      maxLevels: 5,
    }),
    true,
  );

  // Code block under node 10 mentioning "garnet" must be ignored -> ACCEPT.
  assert.equal(
    hasProperDescendantWithAllWords(1, ["topaz", "garnet"], {
      children: graph.children,
      nodeById: graph.nodeById,
      codeBlocks: graph.codeBlocks,
      maxLevels: 4,
    }),
    false,
  );
});

test("generateQueries is deterministic and enforces all spec §7 constraints on the fixture", () => {
  const maxLevels = 4;
  const runA = generateQueries(fixtureSnapshot, { count: 45, seed: 7, maxLevels });
  const runB = generateQueries(fixtureSnapshot, { count: 45, seed: 7, maxLevels });
  const runC = generateQueries(fixtureSnapshot, { count: 45, seed: 99, maxLevels });

  assert.equal(runA.length, 45);
  assert.deepEqual(runA, runB);
  assert.notDeepEqual(
    runA.map((q) => q.query),
    runC.map((q) => q.query),
  );

  const graph = buildSnapshotGraph(fixtureSnapshot, { maxDfRatio: 0.01 });
  const seenKs = new Set();

  for (const item of runA) {
    seenKs.add(item.k);
    assert.ok([2, 3, 4].includes(item.k));
    assert.equal(item.words.length, item.k);
    assert.equal(item.blockIds.length, item.k);
    assert.equal(new Set(item.words).size, item.k);
    assert.equal(new Set(item.blockIds).size, item.k);

    // Every word matches [\p{L}\p{N}]{4,}, is not a stop word, and obeys df <= 1% of nodes.
    for (const word of item.words) {
      assert.match(word, /^[\p{L}\p{N}]{4,}$/u);
      assert.equal(STOP_WORDS.has(word), false);
      assert.ok((graph.df.get(word) || 0) <= graph.maxDf);
    }

    // Every chosen block is non-code and within maxLevels below targetId.
    for (const bid of item.blockIds) {
      assert.equal(graph.codeBlocks.has(bid), false);
      let depth = 0;
      let cur = bid;
      while (cur !== item.targetId && cur !== undefined) {
        cur = graph.parents.get(cur);
        depth += 1;
      }
      assert.equal(cur, item.targetId);
      assert.ok(depth <= maxLevels);
    }

    // Outline LCA of chosen blocks is exactly targetId.
    assert.equal(outlineLca(item.blockIds, graph.parents), item.targetId);

    // Rejection rule: no proper descendant of targetId holds all k words within maxLevels.
    assert.equal(
      hasProperDescendantWithAllWords(item.targetId, item.words, {
        children: graph.children,
        nodeById: graph.nodeById,
        codeBlocks: graph.codeBlocks,
        maxLevels,
      }),
      false,
    );
  }

  assert.deepEqual([...seenKs].sort(), [2, 3, 4]);
});

test("computeMetrics, summarizeOutcomes, median, and formatTable compute exact statistics", () => {
  assert.equal(median([]), 0);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([10, 2, 8, 4]), 6);

  const outcomes = [
    { k: 2, rank: 1, latencyMs: 1.0 },
    { k: 2, rank: 2, latencyMs: 3.0 },
    { k: 3, rank: 10, latencyMs: 5.0 },
    { k: 4, rank: 20, latencyMs: 7.0 },
    { k: 4, rank: null, latencyMs: 9.0 },
  ];

  const overall = computeMetrics(outcomes);
  assert.equal(overall.count, 5);
  assert.ok(Math.abs(overall.mrr - (1 + 0.5 + 0.1 + 0.05 + 0) / 5) < 1e-12);
  assert.equal(overall.successAt1, 1 / 5);
  assert.equal(overall.successAt10, 3 / 5);
  assert.equal(overall.foundRate, 4 / 5);
  assert.equal(overall.medianLatencyMs, 5.0);

  const summary = summarizeOutcomes(outcomes);
  assert.equal(summary.byK["2"].count, 2);
  assert.equal(summary.byK["2"].mrr, 0.75);
  assert.equal(summary.byK["3"].successAt10, 1);
  assert.equal(summary.byK["4"].successAt10, 0);

  const table = formatTable({
    snapshot: { graph: "DemoGraph", nodes: 161 },
    config: { queriesRequested: 5, queriesGenerated: 5, seed: 1, levels: 4 },
    orderSupported: true,
    variants: [
      {
        name: "default",
        order: ORDER_VARIANTS[1].order,
        overall: summary.overall,
        byK: summary.byK,
      },
    ],
  });
  assert.match(table, /DemoGraph/);
  assert.match(table, /default\s+overall\s+5\s+0\.3300\s+20\.0%\s+60\.0%\s+5\.00/);
  assert.match(table, /k=2/);
  assert.match(table, /k=3/);
  assert.match(table, /k=4/);
});

test("export helpers pick matching page target, require global WebSocket, and enforce 0o700/0o600 permissions", async () => {
  const targets = [
    { type: "service_worker", title: "Svy worker", webSocketDebuggerUrl: "ws://127.0.0.1:9223/sw" },
    { type: "page", title: "Readwisenotes - Daily Notes", webSocketDebuggerUrl: "ws://127.0.0.1:9223/p1" },
    { type: "page", title: "Svy - Roam Research", webSocketDebuggerUrl: "ws://127.0.0.1:9223/p2" },
  ];

  const picked = pickPageTarget(targets, "Svy");
  assert.equal(picked.webSocketDebuggerUrl, "ws://127.0.0.1:9223/p2");

  assert.throws(
    () => pickPageTarget(targets, "MissingGraph"),
    /Available pages:.*Readwisenotes.*Svy/,
  );

  assert.throws(
    () => requireWebSocket(null),
    /Node >= 22/,
  );

  const scratchTmp = await mkdtemp(resolve(tmpdir(), "strata-eval-test-root-"));
  try {
    const written = await writeSnapshotFile(JSON.stringify({ nodes: [] }), {
      graphName: "Svy",
      baseTmpDir: scratchTmp,
    });
    const dirStat = await stat(dirname(written.filePath));
    const fileStat = await stat(written.filePath);
    assert.equal(dirStat.mode & 0o777, 0o700);
    assert.equal(fileStat.mode & 0o777, 0o600);

    await cleanupSnapshot(written.filePath, { baseTmpDir: scratchTmp });
    await assert.rejects(access(written.filePath));
    await assert.rejects(access(dirname(written.filePath)));
  } finally {
    await rm(scratchTmp, { recursive: true, force: true });
  }
});

test("exportGraph streams chunked JSON over CDP, releases the remote handle, and sets 0o700/0o600", async () => {
  const payload = JSON.stringify({
    graph: "MockGraph",
    exportedAt: "2026-12-01T00:00:00.000Z",
    nodes: [
      { id: 1, uid: "p1", parent: null, text: "Mock Page", isPage: true, time: 100, refs: [] },
      { id: 2, uid: "b1", parent: 1, text: "Synthetic block", isPage: false, time: 200, refs: [1] },
    ],
  });

  let releasedObjectId = null;
  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      queueMicrotask(() => this._emit("open", {}));
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    _emit(type, event) {
      for (const fn of this.listeners.get(type) || []) fn(event);
    }

    send(raw) {
      const msg = JSON.parse(raw);
      queueMicrotask(() => {
        if (msg.method === "Runtime.evaluate") {
          this._emit("message", {
            data: JSON.stringify({ id: msg.id, result: { result: { objectId: "obj-42" } } }),
          });
        } else if (msg.method === "Runtime.callFunctionOn") {
          if (msg.params.arguments) {
            const [s, e] = msg.params.arguments.map((a) => a.value);
            this._emit("message", {
              data: JSON.stringify({ id: msg.id, result: { result: { value: payload.slice(s, e) } } }),
            });
          } else {
            this._emit("message", {
              data: JSON.stringify({
                id: msg.id,
                result: { result: { value: { length: payload.length, nodeCount: 2 } } },
              }),
            });
          }
        } else if (msg.method === "Runtime.releaseObject") {
          releasedObjectId = msg.params.objectId;
          this._emit("message", { data: JSON.stringify({ id: msg.id, result: {} }) });
        }
      });
    }

    close() {}
  }

  const mockFetch = async (url) => {
    assert.equal(url, "http://127.0.0.1:9223/json/list");
    return {
      ok: true,
      async json() {
        return [
          { type: "page", title: "MockGraph - Roam", webSocketDebuggerUrl: "ws://127.0.0.1:9223/mock" },
        ];
      },
    };
  };

  const scratchTmp = await mkdtemp(resolve(tmpdir(), "strata-eval-cdp-"));
  try {
    const res = await exportGraph({
      graphName: "MockGraph",
      fetchImpl: mockFetch,
      wsImpl: MockWebSocket,
      baseTmpDir: scratchTmp,
      chunkChars: 64,
    });
    assert.equal(res.nodeCount, 2);
    assert.equal(releasedObjectId, "obj-42");
    const saved = JSON.parse(await readFile(res.filePath, "utf8"));
    assert.deepEqual(saved, JSON.parse(payload));
    assert.equal((await stat(dirname(res.filePath))).mode & 0o777, 0o700);
    assert.equal((await stat(res.filePath)).mode & 0o777, 0o600);
    await cleanupSnapshot(res.filePath, { baseTmpDir: scratchTmp });
  } finally {
    await rm(scratchTmp, { recursive: true, force: true });
  }
});

test("run.mjs CLI supports --json and removes the snapshot on --delete (including on error)", async () => {
  const written = await writeSnapshotFile(JSON.stringify(fixtureSnapshot), {
    graphName: "CliSmoke",
  });
  const dir = dirname(written.filePath);

  const { stdout } = await runExec(
    process.execPath,
    [
      resolve(rootPath, "scripts/eval/run.mjs"),
      "--snapshot",
      written.filePath,
      "--queries",
      "12",
      "--seed",
      "1",
      "--levels",
      "4",
      "--json",
      "--delete",
    ],
    { cwd: rootPath },
  );

  const parsed = JSON.parse(stdout);
  assert.equal(parsed.snapshot.nodes, fixtureSnapshot.nodes.length);
  assert.equal(parsed.config.queriesGenerated, 12);
  assert.equal(parsed.variants.length, ORDER_VARIANTS.length);

  // Snapshot file and empty strata-eval-* temp dir must be gone after --delete.
  await assert.rejects(access(written.filePath));
  await assert.rejects(access(dir));

  // Verify --delete still cleans up even when snapshot JSON is corrupt.
  const bad = await writeSnapshotFile("{not valid json", { graphName: "CorruptSnap" });
  const badDir = dirname(bad.filePath);
  await assert.rejects(
    runExec(process.execPath, [
      resolve(rootPath, "scripts/eval/run.mjs"),
      "--snapshot",
      bad.filePath,
      "--delete",
    ]),
  );
  await assert.rejects(access(bad.filePath));
  await assert.rejects(access(badDir));
});

const orderSupported = await supportsOrderOption();

if (orderSupported) {
  test("end-to-end: evaluates all ranking order variants via createSearchSession on the synthetic fixture", async () => {
    const report = await evaluateSnapshot(fixtureSnapshot, {
      queries: 30,
      seed: 1,
      maxLevels: 4,
    });

    assert.equal(report.orderSupported, true);
    assert.equal(report.config.queriesGenerated, 30);
    assert.deepEqual(
      report.variants.map((v) => v.name),
      ORDER_VARIANTS.map((v) => v.name),
    );

    for (const variant of report.variants) {
      assert.equal(variant.overall.count, 30);
      assert.ok(variant.overall.mrr > 0 && variant.overall.mrr <= 1);
      assert.ok(variant.overall.successAt1 >= 0 && variant.overall.successAt1 <= 1);
      assert.ok(variant.overall.successAt10 >= variant.overall.successAt1);
      assert.ok(variant.overall.medianLatencyMs >= 0);
      for (const k of ["2", "3", "4"]) {
        assert.ok(variant.byK[k].count > 0);
      }
    }
  });
} else {
  test.skip(
    "end-to-end: evaluates all ranking order variants via createSearchSession on the synthetic fixture (skipped: src/search.js does not support the v0.3 order option yet)",
    async () => {},
  );
}

test("v0.4 eval: parseArgs parses --scenarios with spec defaults (queries=200, seed=3) and rejects unknown scenarios", () => {
  const withScenarios = parseArgs(["--snapshot", "a.json", "--scenarios", "precise,typo"]);
  assert.deepEqual(withScenarios.scenarios, ["precise", "typo"]);
  assert.equal(withScenarios.queries, 200);
  assert.equal(withScenarios.seed, 3);

  const overridden = parseArgs(["--snapshot=a.json", "--scenarios=gist,title", "--queries=25", "--seed=9"]);
  assert.deepEqual(overridden.scenarios, ["gist", "title"]);
  assert.equal(overridden.queries, 25);
  assert.equal(overridden.seed, 9);

  assert.throws(() => parseArgs(["--snapshot", "a.json", "--scenarios", "precise,bogus"]), /Unknown scenario/);
  assert.deepEqual(SCENARIO_NAMES, ["precise", "gist", "form", "typo", "intrusion", "title", "link", "gist-date", "related"]);
});

test("v0.4 eval: all 6 scenario generators are deterministic (seeded) and satisfy their invariants on the synthetic fixture", () => {
  const graph = buildSnapshotGraph(fixtureSnapshot);
  const minGistDf = Math.max(1, Math.ceil(graph.nodeCount * 0.001));
  const maxGistDf = Math.max(minGistDf, Math.floor(graph.nodeCount * 0.05));

  for (const scenario of SCENARIO_NAMES) {
    const runA = generateScenarioQueries(fixtureSnapshot, scenario, { count: 15, seed: 3, maxLevels: 4 });
    const runB = generateScenarioQueries(fixtureSnapshot, scenario, { count: 15, seed: 3, maxLevels: 4 });
    assert.deepEqual(runA, runB, `${scenario} must be deterministic`);
    assert.ok(runA.length > 0, `${scenario} generated queries on the synthetic fixture`);

    for (const item of runA) {
      assert.equal(item.words.length, 3, `${scenario} produces 3-word queries`);
      assert.ok(Array.isArray(item.acceptUids) && item.acceptUids.length >= 1, `${scenario} has acceptUids`);
      if (scenario === "gist") {
        for (const w of item.words) {
          const freq = graph.df.get(w) || 0;
          assert.ok(freq >= minGistDf && freq <= maxGistDf, `gist word "${w}" df=${freq} in [${minGistDf}, ${maxGistDf}]`);
        }
      } else if (scenario === "form") {
        assert.notEqual(item.mutatedWord, item.originalWord);
        assert.ok(item.words.includes(item.mutatedWord));
      } else if (scenario === "typo") {
        assert.ok(item.originalWord.length >= 5);
        assert.notEqual(item.mutatedWord, item.originalWord);
        assert.ok(item.words.includes(item.mutatedWord));
      } else if (scenario === "intrusion") {
        assert.ok(item.intrusionWord && item.words.includes(item.intrusionWord));
        assert.notEqual(item.intrusionWord, item.replacedWord);
      } else if (scenario === "title") {
        assert.ok(item.titleWord && item.titleWord.length >= 4);
        assert.ok(item.words.includes(item.titleWord));
        assert.ok(item.acceptUids.includes(item.targetUid));
        assert.ok(item.acceptUids.includes(item.pageUid));
      }
    }
  }

  // Direct helper checks for form and typo mutations
  assert.equal(mutateWordForm("studies", () => 0.1), "study");
  assert.equal(mutateWordForm("study", () => 0.1), "studies");
  const typo = mutateTypo("botanical", () => 0.2);
  assert.notEqual(typo, "botanical");
});

test("v0.4 eval: evaluateScenarios runs all 6 scenarios end-to-end and formatScenarioTable renders top 1, top 10 and MRR", async () => {
  const report = await evaluateScenarios(fixtureSnapshot, {
    scenarios: SCENARIO_NAMES,
    queries: 15,
    seed: 3,
    maxLevels: 4,
  });

  assert.equal(report.scenarios.length, 9);
  for (const entry of report.scenarios) {
    assert.ok(entry.metrics.count > 0, `${entry.name} evaluated queries`);
    assert.ok(entry.metrics.mrr >= 0 && entry.metrics.mrr <= 1);
    assert.ok(entry.metrics.successAt1 >= 0 && entry.metrics.successAt1 <= 1);
    assert.ok(entry.metrics.successAt10 >= entry.metrics.successAt1);
  }
  const table = formatScenarioTable(report);
  for (const name of SCENARIO_NAMES) {
    assert.ok(table.includes(name), `table includes scenario ${name}`);
  }
  assert.ok(table.includes("S@1") && table.includes("S@10") && table.includes("MRR"));
});

test("v0.5 eval: snapshot adapter builds pageReferrers, and link + gist-date scenarios respect invariants and pinned TZ", async () => {
  const adapter = createSnapshotAdapter(fixtureSnapshot);
  const index = await adapter.buildIndex();
  const uidMap = await adapter.uidsToIds(["p-botany", "p-marine", "b-cross-pageref"]);
  assert.ok(index.pageReferrers instanceof Map);
  assert.deepEqual(index.pageReferrers.get(uidMap.get("p-botany")), [uidMap.get("b-cross-pageref")]);
  assert.deepEqual(index.pageReferrers.get(uidMap.get("p-marine")), [uidMap.get("b-cross-pageref")]);

  // link scenario: 1 word from linking block B, 2 from linked page P within 2 levels; daily pages excluded.
  const linkQueries = generateScenarioQueries(fixtureSnapshot, "link", { count: 15, seed: 3, maxLevels: 4 });
  assert.ok(linkQueries.length > 0);
  for (const q of linkQueries) {
    assert.equal(q.scenario, "link");
    assert.equal(q.targetUid, "b-cross-pageref");
    assert.equal(q.words.length, 3);
    assert.deepEqual(q.acceptUids, ["b-cross-pageref"]);
    assert.ok(q.linkedPageUid === "p-botany" || q.linkedPageUid === "p-marine");
  }

  // gist-date scenario: appends during:YYYY-MM of target's month in the pinned TZ.
  const gistDateQueries = generateScenarioQueries(fixtureSnapshot, "gist-date", {
    count: 15,
    seed: 3,
    maxLevels: 4,
    tzOffsetMinutes: -480,
  });
  assert.ok(gistDateQueries.length > 0);
  for (const q of gistDateQueries) {
    assert.equal(q.scenario, "gist-date");
    assert.match(q.during, /^\d{4}-\d{2}$/);
    assert.equal(q.query, `${q.words.join(" ")} during:${q.during}`);
  }

  const report = await evaluateScenarios(fixtureSnapshot, {
    scenarios: ["link", "gist-date"],
    queries: 15,
    seed: 3,
    maxLevels: 4,
    tzOffsetMinutes: -480,
  });
  assert.equal(report.scenarios.length, 2);
  assert.ok(report.scenarios[0].metrics.successAt10 > 0.5, "link scenario finds linked targets via third pass");
  assert.ok(report.scenarios[1].metrics.successAt10 > 0.5, "gist-date scenario finds targets inside target month");
});

test("v0.6 eval: live.mjs argument parsing, paraphrase validation, subtree-4 hit matching, and displayed layout", () => {
  const parsed = parseLiveArgs([
    "--graph", "Readwisenotes",
    "--file", "/tmp/paraphrase.json",
    "--levels", "4",
    "--subtree-depth", "4",
    "--json",
  ]);
  assert.equal(parsed.graph, "Readwisenotes");
  assert.equal(parsed.file, "/tmp/paraphrase.json");
  assert.equal(parsed.levels, 4);
  assert.equal(parsed.subtreeDepth, 4);
  assert.equal(parsed.json, true);
  assert.throws(() => parseLiveArgs(["--unknown"]));
  assert.throws(() => parseLiveArgs(["--levels", "0"]));

  assert.deepEqual(
    parseParaphraseQueries(JSON.stringify([{ targetUid: "u1", query: "how to sleep better" }])),
    [{ targetUid: "u1", query: "how to sleep better" }],
  );
  assert.deepEqual(
    parseParaphraseQueries({ queries: [{ targetUid: "u2", query: "morning light" }] }),
    [{ targetUid: "u2", query: "morning light" }],
  );
  assert.throws(() => parseParaphraseQueries("[{}]"), /Invalid paraphrase entry/);

  // Tree: 1 (root) -> 2 (target) -> 3 (d1) -> 4 (d2) -> 5 (d3) -> 6 (d4) -> 7 (d5)
  const parents = new Map([[2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6]]);
  const uidToId = new Map([
    ["u-root", 1],
    ["u-target", 2],
    ["u-d1", 3],
    ["u-d2", 4],
    ["u-d3", 5],
    ["u-d4", 6],
    ["u-d5", 7],
  ]);
  assert.equal(isHitInSubtree(2, 2, parents, 4), true, "depth 0 (target itself)");
  assert.equal(isHitInSubtree(3, 2, parents, 4), true, "depth 1");
  assert.equal(isHitInSubtree(6, 2, parents, 4), true, "depth 4");
  assert.equal(isHitInSubtree(7, 2, parents, 4), false, "depth 5 is outside 4 levels");
  assert.equal(isHitInSubtree(1, 2, parents, 4), false, "ancestor of target is not inside target subtree");
  assert.equal(findSubtreeHitRank(["u-root", "u-d5", "u-d4"], "u-target", uidToId, parents, 4), 3);

  // Displayed layout (strong): Strata 1..10, then deduped meaning (up to 10), then Strata 11+
  const strata12 = Array.from({ length: 12 }, (_, i) => `s${i + 1}`);
  const sem12 = ["s2", ...Array.from({ length: 12 }, (_, i) => `m${i + 1}`)]; // s2 already in top 10
  const layout = buildDisplayedLayout(strata12, sem12);
  assert.deepEqual(layout.slice(0, 10), strata12.slice(0, 10));
  assert.deepEqual(layout.slice(10, 20), Array.from({ length: 10 }, (_, i) => `m${i + 1}`));
  assert.deepEqual(layout.slice(20), ["s11", "s12"]);

  // Fewer than 10 strong Strata rows: Strata rows, then meaning rows
  assert.deepEqual(buildDisplayedLayout(["s1", "s2"], ["s1", "m1", "m2"]), ["s1", "s2", "m1", "m2"]);

  // Displayed layout (weak / v0.6.1 §2, nearFirst: false): meaning (up to 5, no skip) FIRST, then Strata rows
  const weakLayout = buildDisplayedLayout(["s1", "s2"], sem12, { weak: true });
  assert.deepEqual(weakLayout.slice(0, 5), sem12.slice(0, 5));
  assert.deepEqual(weakLayout.slice(5), ["s1", "s2"]);

  // Zero Strata rows: meaning first
  assert.deepEqual(buildDisplayedLayout([], ["m1", "m2"]), ["m1", "m2"]);

  const summary = summarizeLiveOutcomes([
    { strataRank: null, semanticRank: 1, layoutRank: 1, strataMs: 5, semanticMs: 900, layoutMs: 905, meaningAvailable: true },
    { strataRank: 2, semanticRank: 4, layoutRank: 2, strataMs: 10, semanticMs: 850, layoutMs: 860, meaningAvailable: true },
  ]);
  assert.equal(summary.strata.successAt10, 0.5);
  assert.equal(summary.semantic.successAt1, 0.5);
  assert.equal(summary.layout.successAt10, 1);
  const table = formatLiveTable({
    scenario: "paraphrase",
    graph: "TestGraph",
    config: { queries: 2, levels: 4, subtreeDepth: 4 },
    modes: { strata: summary.strata, semantic: summary.semantic, layout: summary.layout },
    unavailableCount: 0,
  });
  assert.ok(table.includes("strata") && table.includes("semantic") && table.includes("layout"));
  assert.ok(table.includes("S@1") && table.includes("S@10") && table.includes("MRR"));
});

test("v0.6 eval: runLiveEval executes built extension.js over mock CDP, scores strata/semantic/layout, and restores globals on unload", async () => {
  const bundleCode = await readFile(resolve(rootPath, "extension.js"), "utf8");
  const previousWindow = globalThis.window;
  const previousCreateObjectURL = URL.createObjectURL;
  const previousRevokeObjectURL = URL.revokeObjectURL;

  const originalTool = { name: "ExistingStrata", version: "existing" };
  const revokedUrls = [];
  const fakeWindow = {
    __ROAM_STRATA_VERSION: "existing-version",
    RoamExtensionTools: { "roam-strata": originalTool },
    roamAlphaAPI: {
      graph: { name: "MockLiveGraph" },
      data: {
        semanticSearchEnabled: { nonBooleanTruthy: true },
        async: {
          fast: {
            async q(query, ...inputs) {
              if (query.includes(":block/children")) {
                // 1 (page) -> 2 (target) -> 3 (d1) -> 4 (d2) -> 5 (d3) -> 6 (d4) -> 7 (d5)
                // 10 (weak page) -> 11 -> 12 ("drowsy note"), 10 -> 13 -> 14 ("pillow note") -> 20 pts (< 50)
                return [
                  [2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6],
                  [11, 10], [12, 11], [13, 10], [14, 13],
                ];
              }
              if (query.includes(":block/refs")) return [];
              if (query.includes(":node/title ?title")) return [[1, "Sleep Guide"], [10, "Weak Hub"]];
              if (query.includes("(count ?p)")) return [[2]];
              if (query.includes("[?e :block/uid ?u]")) {
                const map = new Map([
                  ["pg-1", 1],
                  ["u-target", 2],
                  ["u-d1", 3],
                  ["u-d2", 4],
                  ["u-d3", 5],
                  ["u-d4", 6],
                  ["u-d5", 7],
                  ["pg-weak", 10],
                  ["u-wa", 11],
                  ["u-wa2", 12],
                  ["u-wb", 13],
                  ["u-wb2", 14],
                ]);
                return (inputs[0] || []).filter((u) => map.has(u)).map((u) => [u, map.get(u)]);
              }
              if (query.includes(":block/string ?s") && inputs.length === 0) {
                return [
                  [2, "melatonin circadian target"],
                  [6, "depth four leaf note"],
                  [7, "depth five leaf note"],
                  [12, "drowsy note"],
                  [14, "pillow note"],
                ];
              }
              if (typeof inputs[0] === "string") {
                const re = new RegExp(inputs[0].replace(/^\(\?i\)/, ""), "i");
                if (query.includes(":node/title")) {
                  const pages = [[1, "Sleep Guide", 100], [10, "Weak Hub", 100]];
                  return pages.filter(([, t]) => re.test(t));
                }
                const blocks = [
                  [2, "melatonin circadian target", 100],
                  [6, "depth four leaf note", 100],
                  [7, "depth five leaf note", 100],
                  [12, "drowsy note", 100],
                  [14, "pillow note", 100],
                ];
                return blocks.filter(([, s]) => re.test(s));
              }
              return [];
            },
          },
          async pull_many(_pattern, ids) {
            const byId = new Map([
              [1, { ":db/id": 1, ":block/uid": "pg-1", ":node/title": "Sleep Guide", ":edit/time": 100 }],
              [2, { ":db/id": 2, ":block/uid": "u-target", ":block/string": "melatonin circadian target", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [3, { ":db/id": 3, ":block/uid": "u-d1", ":block/string": "level 1", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [4, { ":db/id": 4, ":block/uid": "u-d2", ":block/string": "level 2", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [5, { ":db/id": 5, ":block/uid": "u-d3", ":block/string": "level 3", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [6, { ":db/id": 6, ":block/uid": "u-d4", ":block/string": "depth four leaf note", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [7, { ":db/id": 7, ":block/uid": "u-d5", ":block/string": "depth five leaf note", ":edit/time": 100, ":block/page": { ":node/title": "Sleep Guide", ":block/uid": "pg-1" } }],
              [10, { ":db/id": 10, ":block/uid": "pg-weak", ":node/title": "Weak Hub", ":edit/time": 100 }],
              [11, { ":db/id": 11, ":block/uid": "u-wa", ":block/string": "branch a", ":edit/time": 100, ":block/page": { ":node/title": "Weak Hub", ":block/uid": "pg-weak" } }],
              [12, { ":db/id": 12, ":block/uid": "u-wa2", ":block/string": "drowsy note", ":edit/time": 100, ":block/page": { ":node/title": "Weak Hub", ":block/uid": "pg-weak" } }],
              [13, { ":db/id": 13, ":block/uid": "u-wb", ":block/string": "branch b", ":edit/time": 100, ":block/page": { ":node/title": "Weak Hub", ":block/uid": "pg-weak" } }],
              [14, { ":db/id": 14, ":block/uid": "u-wb2", ":block/string": "pillow note", ":edit/time": 100, ":block/page": { ":node/title": "Weak Hub", ":block/uid": "pg-weak" } }],
            ]);
            return ids.map((id) => byId.get(id) ?? null);
          },
          async semanticSearch(arg) {
            // Paraphrase query returns depth-4 child (counts as hit!) after depth-5 child (outside 4 levels!)
            if (arg["search-str"].includes("rest")) {
              return [
                { type: "block", uid: "u-d5", topUids: ["u-d5"] },
                { type: "chunk", uid: "u-d4", topUids: ["u-d4", "u-d1"] },
              ];
            }
            return [{ type: "block", uid: "u-target", topUids: ["u-target"] }];
          },
        },
      },
    },
  };

  // Fake Blob URL backed by a Node-importable data: URL containing the real extension.js bundle
  const blobRegistry = new Map();
  let blobSeq = 0;
  URL.createObjectURL = () => {
    const url = `data:text/javascript;base64,${Buffer.from(bundleCode, "utf8").toString("base64")}#eval=${++blobSeq}`;
    blobRegistry.set(url, true);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
    blobRegistry.delete(url);
  };

  // Mock CDP WebSocket that evaluates expressions in our fakeWindow context
  const objects = new Map();
  let objSeq = 0;
  class MockCdpWebSocket {
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.emit("open", {}));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    async send(raw) {
      const msg = JSON.parse(raw);
      try {
        let result;
        if (msg.method === "Runtime.evaluate") {
          const val = await eval(msg.params.expression);
          if (msg.params.returnByValue) {
            result = { result: { value: val } };
          } else {
            const oid = `obj-${++objSeq}`;
            objects.set(oid, val);
            result = { result: { objectId: oid } };
          }
        } else if (msg.method === "Runtime.callFunctionOn") {
          const target = objects.get(msg.params.objectId);
          const fn = eval(`(${msg.params.functionDeclaration})`);
          const args = (msg.params.arguments || []).map((a) => a.value);
          const val = await fn.apply(target, args);
          result = { result: { value: val } };
        } else if (msg.method === "Runtime.releaseObject") {
          objects.delete(msg.params.objectId);
          result = {};
        }
        this.emit("message", { data: JSON.stringify({ id: msg.id, result }) });
      } catch (err) {
        this.emit("message", {
          data: JSON.stringify({
            id: msg.id,
            result: { exceptionDetails: { text: String(err?.message || err) } },
          }),
        });
      }
    }
    close() {}
  }

  globalThis.window = fakeWindow;
  try {
    const report = await runLiveEval({
      graphName: "MockLiveGraph",
      queries: [
        { targetUid: "u-target", query: "how to rest well" }, // 0 Strata rows -> weak -> semantic u-d4 (depth 4) at rank 2 -> layout rank 2
        { targetUid: "u-target", query: "melatonin circadian" }, // Strong Strata rank 1 (2000 pts), semantic rank 1, layout rank 1
        { targetUid: "u-target", query: "drowsy pillow" }, // Weak Strata pg-weak (20 pts < 50) -> weak -> meaning first -> u-target at layout rank 1
      ],
      bundleCode,
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return [{ type: "page", title: "MockLiveGraph - Roam", webSocketDebuggerUrl: "ws://mock" }];
        },
      }),
      wsImpl: MockCdpWebSocket,
    });

    assert.equal(report.graph, "MockLiveGraph");
    assert.equal(report.config.queries, 3);
    assert.equal(report.unavailableCount, 0);
    // Query 1: strata=null, semantic=2, layout=2
    // Query 2: strata=1, semantic=1, layout=1
    // Query 3: strata=null (pg-weak 20 pts < 50), semantic=1, layout=1 (meaning placed first!)
    assert.ok(Math.abs(report.modes.strata.successAt1 - 1 / 3) < 1e-9);
    assert.ok(Math.abs(report.modes.strata.successAt10 - 1 / 3) < 1e-9);
    assert.ok(Math.abs(report.modes.semantic.successAt1 - 2 / 3) < 1e-9);
    assert.equal(report.modes.semantic.successAt10, 1);
    assert.ok(Math.abs(report.modes.semantic.mrr - 5 / 6) < 1e-9);
    assert.ok(Math.abs(report.modes.layout.successAt1 - 2 / 3) < 1e-9, "weak Strata query promotes meaning hit to rank 1");
    assert.equal(report.modes.layout.successAt10, 1);
    assert.ok(Math.abs(report.modes.layout.mrr - 5 / 6) < 1e-9);

    // Globals restored & Blob URL revoked after teardown
    assert.equal(fakeWindow.__ROAM_STRATA_VERSION, "existing-version");
    assert.equal(fakeWindow.RoamExtensionTools["roam-strata"], originalTool);
    assert.equal("__STRATA_TEST__" in fakeWindow, false);
    assert.equal(revokedUrls.length, 1);
    assert.equal(objects.size, 0);
    assert.ok(buildLiveSetupExpression("export default {}").includes("Strata: Search across blocks"));
  } finally {
    URL.createObjectURL = previousCreateObjectURL;
    URL.revokeObjectURL = previousRevokeObjectURL;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("v0.6 eval: run.mjs supports --scenarios paraphrase with --paraphrase <file> and subtree-4 matching", async () => {
  assert.throws(
    () => parseArgs(["--snapshot", "x.json", "--scenarios", "paraphrase"]),
    /requires --paraphrase/,
  );
  const okArgs = parseArgs(["--snapshot", "x.json", "--scenarios", "paraphrase", "--paraphrase", "p.json"]);
  assert.deepEqual(okArgs.scenarios, ["paraphrase"]);
  assert.equal(okArgs.paraphrase, "p.json");

  const report = await evaluateScenarios(fixtureSnapshot, {
    scenarios: ["paraphrase"],
    paraphraseQueries: [
      { targetUid: "p-botany", query: "botanyfield" },
    ],
  });
  assert.equal(report.scenarios.length, 1);
  assert.equal(report.scenarios[0].name, "paraphrase");
  assert.equal(report.scenarios[0].metrics.count, 1);
  assert.equal(report.scenarios[0].metrics.successAt10, 1, "hit inside p-botany subtree within 4 levels counts");
});

test("v0.6.1 §4 eval: live.mjs buildDisplayedLayout mirrors §2 (nearFirst 5+5+rest, else 5+near, strong 10+10+rest)", () => {
  const near8 = Array.from({ length: 8 }, (_, i) => `n${i + 1}`);
  const sem8 = ["n2", "n7", ...Array.from({ length: 8 }, (_, i) => `m${i + 1}`)];

  // Weak + nearFirst: near-side 1..5, then up to 5 meaning skipping top 5 (n2 skipped, n7 kept!), then near-side 6..8
  const nf = buildDisplayedLayout(near8, sem8, { weak: true, nearFirst: true });
  assert.deepEqual(nf.slice(0, 5), ["n1", "n2", "n3", "n4", "n5"]);
  assert.deepEqual(nf.slice(5, 10), ["n7", "m1", "m2", "m3", "m4"]);
  assert.deepEqual(nf.slice(10), ["n6", "n7", "n8"]);

  // Weak + !nearFirst: up to 5 meaning (no skip), then whole near side
  const mf = buildDisplayedLayout(near8, sem8, { weak: true, nearFirst: false });
  assert.deepEqual(mf.slice(0, 5), ["n2", "n7", "m1", "m2", "m3"]);
  assert.deepEqual(mf.slice(5), near8);

  // Strong: 10 Strata, then up to 10 deduped meaning, then Strata 11+
  const strong12 = Array.from({ length: 12 }, (_, i) => `s${i + 1}`);
  const sem12 = ["s3", ...Array.from({ length: 12 }, (_, i) => `m${i + 1}`)];
  const st = buildDisplayedLayout(strong12, sem12, { weak: false, nearFirst: false });
  assert.deepEqual(st.slice(0, 10), strong12.slice(0, 10));
  assert.deepEqual(st.slice(10, 20), Array.from({ length: 10 }, (_, i) => `m${i + 1}`));
  assert.deepEqual(st.slice(20), ["s11", "s12"]);
});

test("v0.6.1 §4 eval: run.mjs related scenario, lead-group-first displayed rank, and odd word identified reporting", async () => {
  assert.equal(SCENARIO_NAMES.includes("related"), true);

  // Deterministic related generator: replacement word comes from another page containing a true word and is absent from target branch
  const relA = generateScenarioQueries(fixtureSnapshot, "related", { count: 20, seed: 3 });
  const relB = generateScenarioQueries(fixtureSnapshot, "related", { count: 20, seed: 3 });
  assert.ok(relA.length > 0, "generates related queries on eval-snapshot.json");
  assert.deepEqual(relA, relB, "related generator is deterministic");

  const graph = buildSnapshotGraph(fixtureSnapshot, { maxDfRatio: 1 });
  const pageOf = (id) => {
    let cur = graph.nodeById.get(id);
    while (cur && !cur.isPage) cur = cur.parent !== null ? graph.nodeById.get(cur.parent) : null;
    return cur ? cur.id : null;
  };
  const subtreeWords = (rootId) => {
    const set = new Set();
    const stack = [rootId];
    const seen = new Set([rootId]);
    while (stack.length > 0) {
      const id = stack.pop();
      for (const w of graph.wordsById.get(id) || []) set.add(w);
      for (const kid of graph.children.get(id) || []) {
        if (!seen.has(kid)) {
          seen.add(kid);
          stack.push(kid);
        }
      }
    }
    return set;
  };

  for (const item of relA) {
    assert.equal(item.scenario, "related");
    assert.equal(item.words.length, 3);
    assert.ok(item.relatedWord && item.anchorWord && item.replacedWord);
    assert.equal(item.words.includes(item.relatedWord), true);
    assert.equal(item.words.includes(item.anchorWord), true);
    // Replacement word must NOT occur in target's branch
    assert.equal(subtreeWords(item.targetId).has(item.relatedWord), false);
    // There must exist a non-page block on ANOTHER page containing both anchorWord and relatedWord
    const targetPage = pageOf(item.targetId);
    let foundDonor = false;
    for (const node of graph.nodeById.values()) {
      if (node.isPage || graph.codeBlocks.has(node.id)) continue;
      if (pageOf(node.id) === targetPage) continue;
      const ws = graph.wordsById.get(node.id) || [];
      if (ws.includes(item.anchorWord) && ws.includes(item.relatedWord)) {
        foundDonor = true;
        break;
      }
    }
    assert.equal(foundDonor, true, `donor block on another page holds anchor "${item.anchorWord}" and related "${item.relatedWord}"`);
  }

  // Run evaluateScenarios with intrusion & related -> reports oddWordIdentified and prints "odd word identified" under table
  const report = await evaluateScenarios(fixtureSnapshot, {
    scenarios: ["precise", "title", "intrusion", "related"],
    queries: 15,
    seed: 3,
  });
  const intrusionRes = report.scenarios.find((s) => s.name === "intrusion");
  const relatedRes = report.scenarios.find((s) => s.name === "related");
  assert.ok(intrusionRes.oddWordIdentified, "intrusion reports oddWordIdentified");
  assert.ok(relatedRes.oddWordIdentified, "related reports oddWordIdentified");
  assert.equal(intrusionRes.oddWordIdentified.total, intrusionRes.metrics.count);
  assert.equal(relatedRes.oddWordIdentified.total, relatedRes.metrics.count);
  const table = formatScenarioTable(report);
  assert.match(table, /odd word identified/i);

  // Verify lead-group-first displayed rank on a synthetic snapshot where the target is in likely[0]
  // while there is a weak 3-term match (<50 pts) that would otherwise be rank 1 without lead-group-first!
  const leadRankSnap = {
    nodes: [
      { id: 1, uid: "pg-weak", parent: null, text: "Weak All Three", isPage: true, time: 100, refs: [] },
      { id: 2, uid: "wa1", parent: 1, text: "mid a", isPage: false, time: 100, refs: [] },
      { id: 3, uid: "wa2", parent: 2, text: "quartzium shard", isPage: false, time: 100, refs: [] },
      { id: 4, uid: "wb1", parent: 1, text: "mid b", isPage: false, time: 100, refs: [] },
      { id: 5, uid: "wb2", parent: 4, text: "basaltium stone", isPage: false, time: 100, refs: [] },
      { id: 6, uid: "wc1", parent: 1, text: "mid c", isPage: false, time: 100, refs: [] },
      { id: 7, uid: "wc2", parent: 6, text: "saunarium steam", isPage: false, time: 100, refs: [] },
      { id: 10, uid: "pg-target", parent: null, text: "Target Page", isPage: true, time: 200, refs: [] },
      { id: 11, uid: "u-target", parent: 10, text: "quartzium basaltium match", isPage: false, time: 200, refs: [] },
      { id: 12, uid: "u-pair2", parent: 10, text: "quartzium basaltium echo", isPage: false, time: 150, refs: [] },
      { id: 13, uid: "pg-filler", parent: null, text: "Filler", isPage: true, time: 50, refs: [] },
      ...Array.from({ length: 200 }, (_, i) => ({
        id: 100 + i,
        uid: `u-f${i}`,
        parent: 13,
        text: `filler block ${i}`,
        isPage: false,
        time: 50,
        refs: [],
      })),
    ],
  };
  const leadReport = await evaluateScenarios(leadRankSnap, {
    scenarios: ["paraphrase"],
    paraphraseQueries: [{ targetUid: "u-target", query: "quartzium basaltium saunarium" }],
  });
  // Without lead-group-first, pg-weak (weak exact result) would be rank 1 and u-target would be rank 2!
  // With lead-group-first (§4), u-target is likely[0] -> rank 1!
  assert.equal(leadReport.scenarios[0].metrics.successAt1, 1, "lead group row counts at rank 1 ahead of weak exact result");
});

test("v0.6.1 §4 eval: live.mjs runLiveEval applies §2 nearFirst (lead group first, 5 near + 5 meaning) over mock CDP", async () => {
  const bundleCode = await readFile(resolve(rootPath, "extension.js"), "utf8");
  const previousWindow = globalThis.window;
  const previousCreateObjectURL = URL.createObjectURL;
  const previousRevokeObjectURL = URL.revokeObjectURL;

  // Build 260-node mock graph so a 2-word leaf near-miss has surprise >= 10 (nearFirst: true!)
  // u-target holds "quartzium basaltium"; u-sauna holds "saunarium" -> oddWord = saunarium, u-target in likely[0]!
  // Semantic search returns 5 wrong blocks first (u-wrong-1..5), then u-target at rank 6!
  // Under 0.6.0 (meaning first), layout would rank u-target at 6; under 0.6.1 (nearFirst), layout ranks u-target at 1!
  const fillerCount = 400;
  const edges = [
    [2, 1],
    [3, 1],
    [4, 10],
    [5, 10],
    [6, 10],
    [7, 10],
    [8, 10],
    [9, 10],
    ...Array.from({ length: fillerCount }, (_, i) => [100 + i, 10]),
  ];
  const uidPairs = [
    ["pg-1", 1],
    ["u-target", 2],
    ["u-pair2", 3],
    ["pg-other", 10],
    ["u-sauna", 4],
    ["u-wrong-1", 5],
    ["u-wrong-2", 6],
    ["u-wrong-3", 7],
    ["u-wrong-4", 8],
    ["u-wrong-5", 9],
    ...Array.from({ length: fillerCount }, (_, i) => [`u-f${i}`, 100 + i]),
  ];
  const uidMap = new Map(uidPairs);
  const blockRows = [
    [2, "quartzium basaltium target", 200],
    [3, "quartzium basaltium echo", 150],
    [4, "saunarium steam", 100],
    [5, "wrong semantic 1", 100],
    [6, "wrong semantic 2", 100],
    [7, "wrong semantic 3", 100],
    [8, "wrong semantic 4", 100],
    [9, "wrong semantic 5", 100],
    ...Array.from({ length: fillerCount }, (_, i) => [100 + i, `filler text ${i}`, 50]),
  ];
  const byId = new Map([
    [1, { ":db/id": 1, ":block/uid": "pg-1", ":node/title": "Target Page", ":edit/time": 200 }],
    [10, { ":db/id": 10, ":block/uid": "pg-other", ":node/title": "Other Page", ":edit/time": 100 }],
    ...blockRows.map(([id, text, time]) => [
      id,
      {
        ":db/id": id,
        ":block/uid": uidPairs.find(([, v]) => v === id)[0],
        ":block/string": text,
        ":edit/time": time,
        ":block/page": id <= 3 ? { ":node/title": "Target Page", ":block/uid": "pg-1" } : { ":node/title": "Other Page", ":block/uid": "pg-other" },
      },
    ]),
  ]);

  const fakeWindow = {
    roamAlphaAPI: {
      graph: { name: "MockLive061" },
      data: {
        semanticSearchEnabled: true,
        async: {
          fast: {
            async q(query, ...inputs) {
              if (query.includes(":block/children")) return edges;
              if (query.includes(":block/refs")) return [];
              if (query.includes(":node/title ?title")) return [[1, "Target Page"], [10, "Other Page"]];
              if (query.includes("(count ?p)")) return [[2]];
              if (query.includes("[?e :block/uid ?u]")) {
                return (inputs[0] || []).filter((u) => uidMap.has(u)).map((u) => [u, uidMap.get(u)]);
              }
              if (query.includes(":block/string ?s") && inputs.length === 0) {
                return blockRows.map(([id, s]) => [id, s]);
              }
              if (typeof inputs[0] === "string") {
                const re = new RegExp(inputs[0].replace(/^\(\?i\)/, ""), "i");
                if (query.includes(":node/title")) {
                  return [[1, "Target Page", 200], [10, "Other Page", 100]].filter(([, t]) => re.test(t));
                }
                return blockRows.filter(([, s]) => re.test(s));
              }
              return [];
            },
          },
          async pull_many(_pattern, ids) {
            return ids.map((id) => byId.get(id) ?? null);
          },
          async semanticSearch() {
            return [
              { type: "block", uid: "u-wrong-1", topUids: ["u-wrong-1"] },
              { type: "block", uid: "u-wrong-2", topUids: ["u-wrong-2"] },
              { type: "block", uid: "u-wrong-3", topUids: ["u-wrong-3"] },
              { type: "block", uid: "u-wrong-4", topUids: ["u-wrong-4"] },
              { type: "block", uid: "u-wrong-5", topUids: ["u-wrong-5"] },
              { type: "block", uid: "u-target", topUids: ["u-target"] },
            ];
          },
        },
      },
    },
  };

  let blobSeq = 0;
  URL.createObjectURL = () => `data:text/javascript;base64,${Buffer.from(bundleCode, "utf8").toString("base64")}#eval061=${++blobSeq}`;
  URL.revokeObjectURL = () => {};

  const objects = new Map();
  let objSeq = 0;
  class MockCdpWebSocket {
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.emit("open", {}));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    async send(raw) {
      const msg = JSON.parse(raw);
      try {
        let result;
        if (msg.method === "Runtime.evaluate") {
          const val = await eval(msg.params.expression);
          if (msg.params.returnByValue) result = { result: { value: val } };
          else {
            const oid = `obj-${++objSeq}`;
            objects.set(oid, val);
            result = { result: { objectId: oid } };
          }
        } else if (msg.method === "Runtime.callFunctionOn") {
          const target = objects.get(msg.params.objectId);
          const fn = eval(`(${msg.params.functionDeclaration})`);
          const args = (msg.params.arguments || []).map((a) => a.value);
          result = { result: { value: await fn.apply(target, args) } };
        } else if (msg.method === "Runtime.releaseObject") {
          objects.delete(msg.params.objectId);
          result = {};
        }
        this.emit("message", { data: JSON.stringify({ id: msg.id, result }) });
      } catch (err) {
        this.emit("message", {
          data: JSON.stringify({ id: msg.id, result: { exceptionDetails: { text: String(err?.message || err) } } }),
        });
      }
    }
    close() {}
  }

  globalThis.window = fakeWindow;
  try {
    const report = await runLiveEval({
      graphName: "MockLive061",
      queries: [
        { targetUid: "u-target", query: "quartzium basaltium saunarium" },
      ],
      bundleCode,
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return [{ type: "page", title: "MockLive061 - Roam", webSocketDebuggerUrl: "ws://mock" }];
        },
      }),
      wsImpl: MockCdpWebSocket,
    });
    // Semantic alone put u-target at rank 6 (S@1 = 0); nearFirst puts lead group first -> layout S@1 = 1!
    assert.equal(report.modes.semantic.successAt1, 0);
    assert.equal(report.modes.strata.successAt1, 1);
    assert.equal(report.modes.layout.successAt1, 1, "nearFirst places lead group ahead of 5 wrong semantic hits");
  } finally {
    URL.createObjectURL = previousCreateObjectURL;
    URL.revokeObjectURL = previousRevokeObjectURL;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
