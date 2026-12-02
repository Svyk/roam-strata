import assert from "node:assert/strict";
import test from "node:test";

import {
  createComparator,
  createDepthCounter,
  DEFAULT_ORDER,
  findOddWord,
  NEAR_FIRST_SURPRISE,
  pairwiseAssociation,
  rank,
  rowSurprise,
} from "../src/engine.js";

function makeGraph(parentEdges, refPairs = []) {
  const parentMap = new Map(parentEdges);
  const referrersMap = new Map();
  for (const [referrer, target] of refPairs) {
    if (!referrersMap.has(target)) referrersMap.set(target, []);
    referrersMap.get(target).push(referrer);
  }
  const parentOf = (id) => parentMap.get(id);
  const parentsOf = (id) => {
    const real = parentMap.get(id);
    const refs = referrersMap.get(id);
    if (real === undefined) return refs ? [...refs] : [];
    return refs ? [real, ...refs] : [real];
  };
  return { parentOf, parentsOf };
}

// The v0.2 fields of a result; the v0.3 ranking keys have their own tests.
function core(result) {
  const { id, units, points, marks, evidence, viaRef } = result;
  return { id, units, points, marks, evidence, viaRef };
}

function makeTree(edges) {
  return makeGraph(edges).parentOf;
}

function hitsFor(nodes, term) {
  const needle = term.toLowerCase();
  const out = [];
  for (const [id, text] of nodes) {
    if (text.toLowerCase().includes(needle)) out.push(id);
  }
  return out;
}

test("worked example 1: single block holds all three terms -> 3000", () => {
  const nodes = new Map([
    [1, "Recipes"],
    [2, "Salted pepper Steak"],
  ]);
  const { parentOf, parentsOf } = makeGraph([[2, 1]]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.deepEqual(out.missing, []);
  assert.deepEqual(core(out.results[0]), {
    id: 2,
    units: 300_000_000,
    points: 3000,
    marks: [0, 0, 0],
    evidence: [2, 2, 2],
    viaRef: [false, false, false],
  });
});

test("worked example 2: parent holds pepper and steak, child holds salt -> 2100", () => {
  const nodes = new Map([
    [1, "Recipes"],
    [2, "Pepper Steak"],
    [3, "Add Salt to it."],
  ]);
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 2],
  ]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.deepEqual(core(out.results[0]), {
    id: 2,
    units: 210_000_000,
    points: 2100,
    marks: [0, 1, 0],
    evidence: [2, 3, 2],
    viaRef: [false, false, false],
  });
});

test("worked example 3: terms split across two branches under salad -> 210", () => {
  const nodes = new Map([
    [1, "Recipes"],
    [2, "Chili and Lime salad"],
    [3, "Salt and pepper the dressing"],
    [4, "Tastes good with:"],
    [5, "Steak"],
  ]);
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 4],
  ]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.deepEqual(core(out.results[0]), {
    id: 2,
    units: 21_000_000,
    points: 210,
    marks: [1, 1, 2],
    evidence: [3, 3, 5],
    viaRef: [false, false, false],
  });
});

test("spec 2.1 example: block reference across pages meets at Friday plan (mark 0, mark 2 -> 1010)", () => {
  const nodes = new Map([
    [1, "Health Project"],
    [2, "Call the dentist"],
    [10, "November 28th, 2026"],
    [11, "Friday plan"],
    [12, "((b2uid0001))"],
  ]);
  const { parentOf, parentsOf } = makeGraph(
    [
      [2, 1],
      [11, 10],
      [12, 11],
    ],
    [[12, 2]],
  );
  const terms = ["dentist", "friday"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.deepEqual(core(out.results[0]), {
    id: 11,
    units: 101_000_000,
    points: 1010,
    marks: [2, 0],
    evidence: [2, 11],
    viaRef: [true, false],
  });
});

test("block references: a block that only references a full hit is hidden", () => {
  const nodes = new Map([
    [1, "Recipes"],
    [2, "Salted pepper Steak"],
    [10, "Daily Notes"],
    [11, "Dinner menu"],
    [12, "((uid-of-2))"],
  ]);
  const { parentOf, parentsOf } = makeGraph(
    [
      [2, 1],
      [11, 10],
      [12, 11],
    ],
    [[12, 2]],
  );
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.equal(out.results[0].id, 2);
  assert.equal(out.results[0].points, 3000);
});

test("block references: cycles and self-references terminate cleanly", () => {
  // 2-cycle: 2 <-> 3, 3-cycle: 4 -> 5 -> 6 -> 4, self-ref: 2 -> 2
  const { parentOf, parentsOf } = makeGraph(
    [
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
    ],
    [
      [2, 2],
      [2, 3],
      [3, 2],
      [4, 5],
      [5, 6],
      [6, 4],
    ],
  );

  const twoCycle = rank({
    includeHits: [[2], [3]],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });
  // Both 2 and 3 score 1100 (marks [0,1] and [1,0]); equal units do not hide each other, page 1 (200) is hidden
  assert.deepEqual(twoCycle.results.map((r) => r.id), [3, 2]);
  assert.deepEqual(twoCycle.results[0].marks, [1, 0]);
  assert.deepEqual(twoCycle.results[0].viaRef, [true, false]);
  assert.deepEqual(twoCycle.results[1].marks, [0, 1]);
  assert.deepEqual(twoCycle.results[1].viaRef, [false, true]);

  const threeCycle = rank({
    includeHits: [[4], [6]],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });
  // 6 reaches 4 in 1 step (1100); 4 reaches 6 in 2 steps (1010) and is hidden by 6 via cycle; 5 reaches 6 in 1 and 4 in 2 (110) hidden
  assert.deepEqual(threeCycle.results.map((r) => r.id), [6]);
  assert.deepEqual(threeCycle.results[0].marks, [1, 0]);
  assert.deepEqual(threeCycle.results[0].viaRef, [true, false]);
});

test("viaRef is false only when evidence sits at exact real depth marks[i], true when a reference made the path", () => {
  // Page 1 -> 2 -> 3 -> 4 (real chain); Page 10 -> 11 -> 12 (other page); 2 references 11
  const { parentOf, parentsOf } = makeGraph(
    [
      [2, 1],
      [3, 2],
      [4, 3],
      [11, 10],
      [12, 11],
    ],
    [[2, 11]],
  );

  // Terms: A on 2 (mark 0), B on 3 (mark 1 real child), C on 4 (mark 2 real grandchild), D on 12 (mark 2 via 11)
  const out = rank({
    includeHits: [[2], [3], [4], [12]],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.equal(out.results[0].id, 2);
  assert.deepEqual(out.results[0].marks, [0, 1, 2, 2]);
  assert.deepEqual(out.results[0].evidence, [2, 3, 4, 12]);
  assert.deepEqual(out.results[0].viaRef, [false, false, false, true]);
});

test("viaRef is true when a reference shortcuts to a real descendant three levels down (mark 1)", () => {
  // Page 1 -> 2 -> 3 -> 4 -> 5 (5 is 3 real levels under 2); 2 also references 5 directly
  const { parentOf, parentsOf } = makeGraph(
    [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
    ],
    [[2, 5]],
  );

  const out = rank({
    includeHits: [[2], [5]],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.equal(out.results[0].id, 2);
  assert.deepEqual(out.results[0].marks, [0, 1]);
  assert.deepEqual(out.results[0].evidence, [2, 5]);
  assert.deepEqual(out.results[0].viaRef, [false, true]);
});

test("viaRef is true for a real descendant deeper than maxLevels reached only through a reference", () => {
  // Page 1 -> 2 -> 3 -> 4 -> 5 -> 6 (6 is 4 real levels under 2); maxLevels is 2; 2 references 6
  const parentEdges = [
    [2, 1],
    [3, 2],
    [4, 3],
    [5, 4],
    [6, 5],
  ];
  const treeOnly = makeGraph(parentEdges, []);
  const withoutRef = rank({
    includeHits: [[2], [6]],
    parentsOf: treeOnly.parentsOf,
    parentOf: treeOnly.parentOf,
    maxLevels: 2,
  });
  assert.equal(withoutRef.total, 0);

  const withRef = makeGraph(parentEdges, [[2, 6]]);
  const out = rank({
    includeHits: [[2], [6]],
    parentsOf: withRef.parentsOf,
    parentOf: withRef.parentOf,
    maxLevels: 2,
  });

  assert.equal(out.total, 1);
  assert.equal(out.results[0].id, 2);
  assert.deepEqual(out.results[0].marks, [0, 1]);
  assert.deepEqual(out.results[0].evidence, [2, 6]);
  assert.deepEqual(out.results[0].viaRef, [false, true]);
});

test("follow-refs off (no referrers in parentsOf) matches tree-only result", () => {
  const parentEdges = [
    [2, 1],
    [3, 2],
    [11, 10],
    [12, 11],
  ];
  const refPairs = [[12, 2]];
  const treeOnly = makeGraph(parentEdges, []);
  const withRefs = makeGraph(parentEdges, refPairs);

  const offOut = rank({
    includeHits: [[2], [11]],
    parentsOf: treeOnly.parentsOf,
    parentOf: treeOnly.parentOf,
    maxLevels: 4,
  });
  const treeParamOut = rank({
    includeHits: [[2], [11]],
    parentOf: treeOnly.parentOf,
    maxLevels: 4,
  });
  assert.deepEqual(offOut, treeParamOut);
  assert.equal(offOut.total, 0);

  const onOut = rank({
    includeHits: [[2], [11]],
    parentsOf: withRefs.parentsOf,
    parentOf: withRefs.parentOf,
    maxLevels: 4,
  });
  assert.equal(onOut.total, 1);
  assert.equal(onOut.results[0].id, 11);
});

test("level cap: term at maxLevels + 1 produces no result", () => {
  // 1 -> 2 -> 3 -> 4 -> 5 -> 6 (distance from 1 to 6 is 5)
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
    [4, 3],
    [5, 4],
    [6, 5],
  ]);
  const capped = rank({
    includeHits: [[1], [6]],
    parentOf,
    maxLevels: 4,
  });
  assert.equal(capped.total, 0);
  assert.deepEqual(capped.missing, []);

  const uncapped = rank({
    includeHits: [[1], [6]],
    parentOf,
    maxLevels: 5,
  });
  assert.equal(uncapped.total, 1);
  assert.equal(uncapped.results[0].id, 1);
  assert.deepEqual(uncapped.results[0].marks, [0, 5]);
});

test("hidden parents: ancestors of a full hit are removed and meeting points without a better descendant stay", () => {
  // Page 1 -> 2 -> 3 -> 4 (has both terms)
  const parentOfChain = makeTree([
    [2, 1],
    [3, 2],
    [4, 3],
  ]);
  const chainOut = rank({
    includeHits: [[4], [4]],
    parentOf: parentOfChain,
    maxLevels: 4,
  });
  assert.deepEqual(chainOut.results.map((r) => r.id), [4]);

  // Page 1 -> 2 -> (3 has term A, 4 has term B); 1 is hidden by 2 (200 > 20), 2 stays
  const parentOfFork = makeTree([
    [2, 1],
    [3, 2],
    [4, 2],
  ]);
  const forkOut = rank({
    includeHits: [[3], [4]],
    parentOf: parentOfFork,
    maxLevels: 4,
  });
  assert.deepEqual(forkOut.results.map((r) => r.id), [2]);

  // Page 1 -> 2 (has term A) -> 3 (has term B); 3 is not a result, so meeting point 2 stays
  const parentOfSplit = makeTree([
    [2, 1],
    [3, 2],
  ]);
  const splitOut = rank({
    includeHits: [[2], [3]],
    parentOf: parentOfSplit,
    maxLevels: 4,
  });
  assert.deepEqual(splitOut.results.map((r) => r.id), [2]);
  assert.deepEqual(splitOut.results[0].marks, [0, 1]);
});

test("hidden parents live case: The Power of Pepper page is hidden by a full hit two levels down", () => {
  const nodes = new Map([
    [1, "The Power of Pepper"],
    [2, "Dinner notes"],
    [3, "Season the steak with salt and pepper"],
  ]);
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
  ]);
  const terms = ["salt", "pepper", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
    parentOf,
    maxLevels: 4,
  });

  assert.equal(out.total, 1);
  assert.deepEqual(out.results.map((r) => r.id), [3]);
  assert.equal(out.results[0].points, 3000);
});

test("hidden parents: equal units do not hide (block and child both holding the term both stay)", () => {
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
  ]);
  const out = rank({
    includeHits: [[2, 3]],
    parentOf,
    maxLevels: 4,
  });

  assert.deepEqual(out.results.map((r) => r.id), [3, 2]);
  assert.deepEqual(out.results.map((r) => r.points), [1000, 1000]);
});

test("page title counts as a hit at mark 0", () => {
  const parentOf = makeTree([[2, 1]]);
  const out = rank({
    includeHits: [[1], [2]],
    parentOf,
    maxLevels: 4,
  });
  assert.equal(out.total, 1);
  assert.equal(out.results[0].id, 1);
  assert.deepEqual(out.results[0].marks, [0, 1]);
  assert.deepEqual(out.results[0].evidence, [1, 2]);
});

test("exclusion drops nodes containing or within maxLevels of an excluded hit", () => {
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
    [12, 11],
  ]);
  const out = rank({
    includeHits: [[2, 12], [2, 12]],
    excludeHits: [[3]],
    parentOf,
    maxLevels: 4,
  });
  assert.deepEqual(out.results.map((r) => r.id), [12]);
});

test("skip removes hits before ranking and before missing detection", () => {
  const parentOf = makeTree([
    [2, 1],
    [3, 1],
  ]);
  const skippedOne = rank({
    includeHits: [[2, 3], [2, 3]],
    parentOf,
    maxLevels: 4,
    skip: new Set([3]),
  });
  assert.deepEqual(skippedOne.results.map((r) => r.id), [2]);

  const skippedAll = rank({
    includeHits: [[2], [3]],
    parentOf,
    maxLevels: 4,
    skip: new Set([3]),
  });
  assert.equal(skippedAll.total, 0);
  assert.deepEqual(skippedAll.missing, [1]);
});

test("one-term search returns every hit node, newest (largest id) first", () => {
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
    [10, 1],
  ]);
  const out = rank({
    includeHits: [[2, 10, 3]],
    parentOf,
    maxLevels: 4,
  });
  assert.deepEqual(out.results.map((r) => r.id), [10, 3, 2]);
  assert.deepEqual(out.results.map((r) => r.points), [1000, 1000, 1000]);
});

test("missing reports indexes of terms with zero hits, empty when hits are merely on different pages", () => {
  const parentOf = makeTree([
    [2, 1],
    [12, 11],
  ]);
  const zeroHit = rank({
    includeHits: [[2], [], [12], []],
    parentOf,
    maxLevels: 4,
  });
  assert.equal(zeroHit.total, 0);
  assert.deepEqual(zeroHit.missing, [1, 3]);

  const disjointPages = rank({
    includeHits: [[2], [12]],
    parentOf,
    maxLevels: 4,
  });
  assert.equal(disjointPages.total, 0);
  assert.deepEqual(disjointPages.missing, []);
});

// Seeded PRNG (mulberry32) for deterministic brute-force correctness gate (spec 2.3)
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRealDepths(rootId, realChildrenOf, maxLevels) {
  const depths = new Map([[rootId, 0]]);
  const queue = [[rootId, 0]];
  let head = 0;
  while (head < queue.length) {
    const [curr, depth] = queue[head++];
    if (depth >= maxLevels) continue;
    const kids = realChildrenOf.get(curr);
    if (!kids) continue;
    for (const child of kids) {
      if (!depths.has(child)) {
        depths.set(child, depth + 1);
        queue.push([child, depth + 1]);
      }
    }
  }
  return depths;
}

// Spec 5.2 term, written once here so the oracle and the engine round the same way.
function significanceTerm(count, p) {
  if (!(p > 0 && p < 1)) return 0;
  return -Math.log(-Math.expm1(count * Math.log1p(-p)));
}

function compareByKeys(keys) {
  const value = (item, key) => (key === "floorSignificance" ? Math.floor(item.significance) : item[key]);
  return (a, b) => {
    for (const key of keys) {
      const diff = value(b, key) - value(a, key);
      if (diff !== 0) return diff;
    }
    return 0;
  };
}

function bruteForceRankGraph({
  nodes,
  downOf,
  parentOf,
  includeHits,
  excludeHits,
  maxLevels,
  skip,
  excludedNodes,
  scopeNodes,
  includeQuality,
  nodeCount,
  times,
  frecency,
  order,
}) {
  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;
  const dropped = (id) => (
    (hasSkip && skip.has(id)) || excludedNodes.has(id) || (scopeNodes !== null && !scopeNodes.has(id))
  );
  const incSets = includeHits.map((list) => new Set(list.filter((id) => !dropped(id))));
  const excSets = excludeHits.map((list) => new Set(list.filter((id) => !dropped(id))));
  const qualityOf = (i, id) => {
    const source = includeQuality[i];
    return typeof source === "number" ? source : (source.get(id) ?? 1);
  };

  const missing = [];
  for (let i = 0; i < termCount; i += 1) {
    if (incSets[i].size === 0) missing.push(i);
  }
  if (missing.length > 0) return { results: [], total: 0, missing };

  const realChildrenOf = new Map();
  for (const id of nodes) {
    const parent = parentOf(id);
    if (parent !== undefined) {
      if (!realChildrenOf.has(parent)) realChildrenOf.set(parent, []);
      realChildrenOf.get(parent).push(id);
    }
  }

  const universe = scopeNodes !== null ? scopeNodes.size : nodeCount;
  const candidates = new Map();
  for (const rootId of nodes) {
    if (excludedNodes.has(rootId)) continue;
    if (scopeNodes !== null && !scopeNodes.has(rootId)) continue;

    const bestMarks = new Array(termCount).fill(Infinity);
    const bestEvidence = new Array(termCount).fill(-1);
    let excluded = false;

    // BFS downward over children plus referenced blocks for exact shortest distances
    const visited = new Set([rootId]);
    const queue = [[rootId, 0]];
    let head = 0;
    while (head < queue.length) {
      const [curr, depth] = queue[head++];
      for (let i = 0; i < termCount; i += 1) {
        if (!incSets[i].has(curr)) continue;
        const better = depth < bestMarks[i]
          || (depth === bestMarks[i] && (
            qualityOf(i, curr) > qualityOf(i, bestEvidence[i])
            || (qualityOf(i, curr) === qualityOf(i, bestEvidence[i]) && curr > bestEvidence[i])
          ));
        if (better) {
          bestMarks[i] = depth;
          bestEvidence[i] = curr;
        }
      }
      for (let j = 0; j < excSets.length; j += 1) {
        if (excSets[j].has(curr)) excluded = true;
      }
      if (depth < maxLevels) {
        const nexts = downOf.get(curr);
        if (nexts) {
          for (const next of nexts) {
            if (!visited.has(next)) {
              visited.add(next);
              queue.push([next, depth + 1]);
            }
          }
        }
      }
    }

    if (excluded) continue;
    if (bestMarks.some((m) => m === Infinity)) continue;

    let units = 0;
    for (const m of bestMarks) units += 10 ** (8 - m);
    const realDepths = buildRealDepths(rootId, realChildrenOf, maxLevels);
    const viaRef = bestEvidence.map((evId, i) => realDepths.get(evId) !== bestMarks[i]);
    const qualities = bestEvidence.map((evId, i) => qualityOf(i, evId));
    let significance = 0;
    for (let i = 0; i < termCount; i += 1) {
      const within = buildRealDepths(rootId, realChildrenOf, bestMarks[i]);
      significance += significanceTerm(within.size, universe > 0 ? incSets[i].size / universe : 0);
    }
    candidates.set(rootId, {
      id: rootId,
      units,
      points: units / 100_000,
      marks: bestMarks,
      evidence: bestEvidence,
      qualities,
      quality: qualities.reduce((sum, q) => sum + q, 0),
      significance,
      recency: Math.max(...bestEvidence.map((evId) => times.get(evId) ?? 0)),
      frecency: frecency.get(rootId) ?? 0,
      viaRef,
    });
  }

  // For each result, collect everything reachable below it (any depth)
  const hidden = new Set();
  for (const [id, result] of candidates) {
    const below = new Set();
    const stack = [...(downOf.get(id) || [])];
    while (stack.length > 0) {
      const desc = stack.pop();
      if (below.has(desc)) continue;
      below.add(desc);
      const nexts = downOf.get(desc);
      if (nexts) {
        for (const next of nexts) {
          if (!below.has(next)) stack.push(next);
        }
      }
    }
    for (const desc of below) {
      const descRes = candidates.get(desc);
      if (descRes && descRes.units > result.units) {
        hidden.add(id);
        break;
      }
    }
  }

  const results = [];
  for (const [id, res] of candidates) {
    if (!hidden.has(id)) results.push(res);
  }
  results.sort(compareByKeys(order));
  return { results, total: results.length, missing: [] };
}

const ORDER_VARIANTS = [
  DEFAULT_ORDER,
  ["units", "id"],
  ["units", "floorSignificance", "quality", "frecency", "significance", "recency", "id"],
  ["units", "quality", "frecency", "recency", "id"],
  ["units", "quality", "floorSignificance", "significance", "id"],
];

test("correctness gate: matches graph brute-force reference on 350 seeded random forests with references and cycles", () => {
  const rand = mulberry32(0x57a7a02);
  let totalCheckedResults = 0;
  let totalViaRefTrue = 0;
  let filteredTrials = 0;
  let qualityTieBreaks = 0;

  for (let trial = 0; trial < 350; trial += 1) {
    const nodeCount = 30 + Math.floor(rand() * 221); // 30..250
    const pageCount = 1 + Math.floor(rand() * Math.min(8, Math.floor(nodeCount / 4)));
    const nodes = [];
    const parentMap = new Map();
    const downOf = new Map();
    const referrersMap = new Map();

    // Assign shuffled ids to verify id-order independence
    const rawIds = Array.from({ length: nodeCount }, (_, i) => i + 1);
    for (let i = rawIds.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [rawIds[i], rawIds[j]] = [rawIds[j], rawIds[i]];
    }

    const blockIds = [];
    for (let i = 0; i < nodeCount; i += 1) {
      const id = rawIds[i];
      nodes.push(id);
      downOf.set(id, []);
      if (i >= pageCount) {
        blockIds.push(id);
        const parentIdx = Math.floor(rand() * i);
        const parentId = rawIds[parentIdx];
        parentMap.set(id, parentId);
        downOf.get(parentId).push(id);
      }
    }

    const addRef = (referrer, target) => {
      downOf.get(referrer).push(target);
      if (!referrersMap.has(target)) referrersMap.set(target, []);
      referrersMap.get(target).push(referrer);
    };

    // Random block references across the forest
    const refCount = Math.floor(rand() * Math.max(4, Math.floor(blockIds.length * 0.4)));
    for (let r = 0; r < refCount; r += 1) {
      const referrer = blockIds[Math.floor(rand() * blockIds.length)];
      const target = blockIds[Math.floor(rand() * blockIds.length)];
      addRef(referrer, target);
    }

    // Explicitly inject self-references, 2-cycles, 3-cycles, ancestor refs, and descendant refs
    if (blockIds.length >= 4) {
      // Self-reference
      if (rand() < 0.6) {
        const selfId = blockIds[Math.floor(rand() * blockIds.length)];
        addRef(selfId, selfId);
      }
      // 2-cycle
      if (rand() < 0.7) {
        const a = blockIds[Math.floor(rand() * blockIds.length)];
        const b = blockIds[Math.floor(rand() * blockIds.length)];
        addRef(a, b);
        addRef(b, a);
      }
      // 3-cycle
      if (rand() < 0.5) {
        const a = blockIds[Math.floor(rand() * blockIds.length)];
        const b = blockIds[Math.floor(rand() * blockIds.length)];
        const c = blockIds[Math.floor(rand() * blockIds.length)];
        addRef(a, b);
        addRef(b, c);
        addRef(c, a);
      }
      // Reference to an ancestor (block -> its own block ancestor) and to a descendant (ancestor -> descendant)
      for (let k = 0; k < 3; k += 1) {
        const leaf = blockIds[Math.floor(rand() * blockIds.length)];
        const anc = parentMap.get(leaf);
        const grandAnc = anc !== undefined ? parentMap.get(anc) : undefined;
        if (grandAnc !== undefined && parentMap.has(grandAnc)) {
          addRef(leaf, grandAnc);
          addRef(grandAnc, leaf);
        }
      }
    }

    const parentOf = (id) => parentMap.get(id);
    const parentsOf = (id) => {
      const real = parentMap.get(id);
      const refs = referrersMap.get(id);
      if (real === undefined) return refs ? [...refs] : [];
      return refs ? [real, ...refs] : [real];
    };
    const realChildren = new Map();
    for (const [child, parent] of parentMap) {
      if (!realChildren.has(parent)) realChildren.set(parent, []);
      realChildren.get(parent).push(child);
    }
    const childrenOf = (id) => realChildren.get(id);

    const termCount = 1 + Math.floor(rand() * 4); // 1..4
    const maxLevels = 1 + Math.floor(rand() * 8); // 1..8
    const excludeCount = Math.floor(rand() * 3); // 0..2

    const includeHits = Array.from({ length: termCount }, () => {
      const hits = [];
      const prob = 0.04 + rand() * 0.14;
      for (const id of nodes) {
        if (rand() < prob) hits.push(id);
      }
      if (rand() < 0.35) hits.push(rawIds[Math.floor(rand() * pageCount)]);
      return hits;
    });

    const includeQuality = includeHits.map((hits) => {
      if (rand() < 0.2) return 3;
      const map = new Map();
      for (const id of hits) {
        if (rand() < 0.9) map.set(id, 1 + Math.floor(rand() * 3));
      }
      return map;
    });

    const excludeHits = Array.from({ length: excludeCount }, () => {
      const hits = [];
      const prob = 0.015 + rand() * 0.06;
      for (const id of nodes) {
        if (rand() < prob) hits.push(id);
      }
      return hits;
    });

    const skip = new Set();
    if (rand() < 0.5) {
      for (const id of nodes) {
        if (rand() < 0.06) skip.add(id);
      }
    }

    const excludedNodes = new Set();
    if (rand() < 0.4) {
      for (const id of nodes) {
        if (rand() < 0.05) excludedNodes.add(id);
      }
    }
    let scopeNodes = null;
    if (rand() < 0.3) {
      scopeNodes = new Set();
      for (const id of nodes) {
        if (rand() < 0.65) scopeNodes.add(id);
      }
    }

    const times = new Map();
    const frecency = new Map();
    for (const id of nodes) {
      if (rand() < 0.7) times.set(id, Math.floor(rand() * 12));
      if (rand() < 0.08) frecency.set(id, Math.floor(rand() * 4) * 0.75);
    }

    const totalNodes = rand() < 0.1 ? 0 : Math.floor(nodeCount * (0.6 + rand() * 1.6));
    const order = ORDER_VARIANTS[trial % ORDER_VARIANTS.length];

    const actual = rank({
      includeHits,
      excludeHits,
      parentsOf,
      parentOf,
      maxLevels,
      skip,
      excludedNodes,
      scopeNodes,
      includeQuality,
      nodeCount: totalNodes,
      childrenOf,
      countMemo: [],
      timeOf: (id) => times.get(id) ?? 0,
      frecencyById: frecency,
      order,
    });
    const expected = bruteForceRankGraph({
      nodes,
      downOf,
      parentOf,
      includeHits,
      excludeHits,
      maxLevels,
      skip,
      excludedNodes,
      scopeNodes,
      includeQuality,
      nodeCount: totalNodes,
      times,
      frecency,
      order,
    });

    assert.deepEqual(actual, expected, `mismatch on seeded graph trial ${trial}`);
    totalCheckedResults += actual.total;
    if ((excludedNodes.size > 0 || scopeNodes !== null) && actual.total > 0) filteredTrials += 1;
    for (const r of actual.results) {
      for (const v of r.viaRef) {
        if (v) totalViaRefTrue += 1;
      }
      if (r.qualities.some((q) => q !== 3)) qualityTieBreaks += 1;
    }
  }

  assert.ok(totalCheckedResults > 100, `expected non-trivial matches across trials, got ${totalCheckedResults}`);
  assert.ok(totalViaRefTrue > 50, `expected non-trivial viaRef matches across trials, got ${totalViaRefTrue}`);
  assert.ok(filteredTrials > 20, `expected filtered trials with results, got ${filteredTrials}`);
  assert.ok(qualityTieBreaks > 50, `expected results with mixed evidence quality, got ${qualityTieBreaks}`);
});

test("v0.3 evidence: among hits at the same distance, higher quality wins over a larger id", () => {
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 1],
    [4, 1],
  ]);
  const out = rank({
    includeHits: [[2, 3], [4]],
    includeQuality: [new Map([[2, 3], [3, 1]]), 3],
    parentsOf,
    parentOf,
    maxLevels: 2,
  });
  const page = out.results.find((r) => r.id === 1);
  assert.deepEqual(page.evidence, [2, 4]);
  assert.deepEqual(page.qualities, [3, 3]);
  assert.equal(page.quality, 6);

  const flipped = rank({
    includeHits: [[2, 3], [4]],
    includeQuality: [new Map([[2, 1], [3, 3]]), 3],
    parentsOf,
    parentOf,
    maxLevels: 2,
  });
  assert.deepEqual(flipped.results.find((r) => r.id === 1).evidence, [3, 4]);
});

test("v0.3 evidence: a nearer hit beats a better one further away", () => {
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 2],
    [4, 1],
  ]);
  const out = rank({
    includeHits: [[2, 3], [4]],
    includeQuality: [new Map([[2, 1], [3, 3]]), 3],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });
  assert.deepEqual(out.results.find((r) => r.id === 1).evidence, [2, 4]);
});

test("v0.3 quality outranks id and ties on units break by summed quality", () => {
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 1],
  ]);
  const out = rank({
    includeHits: [[2, 3]],
    includeQuality: [new Map([[2, 3], [3, 1]])],
    parentsOf,
    parentOf,
    maxLevels: 1,
  });
  assert.deepEqual(out.results.map((r) => r.id), [2, 3]);
});

test("v0.3 filtering: excludedNodes and scopeNodes drop hits and candidates", () => {
  // Page 1 with child 2 (term a) and child 3 (term b); page 10 with children 11, 12 holding both terms.
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 1],
    [11, 10],
    [12, 10],
  ]);
  const base = { includeHits: [[2, 11], [3, 12]], parentsOf, parentOf, maxLevels: 2 };
  assert.deepEqual(rank(base).results.map((r) => r.id).sort(), [1, 10]);

  const excluded = rank({ ...base, excludedNodes: new Set([2]) });
  assert.deepEqual(excluded.results.map((r) => r.id), [10]);

  const scoped = rank({ ...base, scopeNodes: new Set([10, 11, 12]) });
  assert.deepEqual(scoped.results.map((r) => r.id), [10]);

  const emptied = rank({ ...base, scopeNodes: new Set([99]) });
  assert.equal(emptied.total, 0);
  assert.deepEqual(emptied.missing, [0, 1]);
});

test("v0.3 filtering: a candidate outside the scope is dropped even when its hits are inside", () => {
  // Two #tag blocks (2 and 3) on one daily page 1; the page meets both terms but is outside the scope.
  const { parentOf, parentsOf } = makeGraph([
    [2, 1],
    [3, 1],
  ]);
  const out = rank({
    includeHits: [[2], [3]],
    parentsOf,
    parentOf,
    maxLevels: 2,
    scopeNodes: new Set([2, 3]),
  });
  assert.equal(out.total, 0);
  assert.deepEqual(out.missing, []);
});

function significanceOf(args) {
  const { parentOf, parentsOf } = makeGraph(args.edges);
  const children = new Map();
  for (const [child, parent] of args.edges) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(child);
  }
  const out = rank({
    parentsOf,
    parentOf,
    maxLevels: 4,
    childrenOf: (id) => children.get(id),
    countMemo: [],
    ...args.rank,
  });
  return out.results;
}

test("v0.3 significance: mark-0 terms ignore children (n = 1)", () => {
  const withKids = significanceOf({
    edges: [[2, 1], [3, 2], [4, 2], [5, 2], [6, 2]],
    rank: { includeHits: [[2], [2]], nodeCount: 100 },
  });
  const alone = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2], [2]], nodeCount: 100 },
  });
  const a = withKids.find((r) => r.id === 2);
  const b = alone.find((r) => r.id === 2);
  assert.equal(a.significance, b.significance);
  assert.ok(a.significance > 0);
  assert.ok(Math.abs(a.significance - 2 * -Math.log(1 / 100)) < 1e-12);
});

test("v0.3 significance: a rarer term scores higher and a deeper mark counts the whole branch", () => {
  const rare = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2]], nodeCount: 1000 },
  })[0];
  const common = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2, ...Array.from({ length: 200 }, (_, i) => 100 + i)]], nodeCount: 1000 },
  }).find((r) => r.id === 2);
  assert.ok(rare.significance > common.significance);

  // Mark 1 under node 1 counts node 1 plus its two children: n = 3.
  const deep = significanceOf({
    edges: [[2, 1], [3, 1]],
    rank: { includeHits: [[2], [3]], nodeCount: 50 },
  }).find((r) => r.id === 1);
  const p = 1 / 50;
  assert.ok(Math.abs(deep.significance - 2 * -Math.log(1 - (1 - p) ** 3)) < 1e-12);
});

test("v0.3 significance: p <= 0 or p >= 1 contributes 0", () => {
  const noCount = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2]], nodeCount: 0 },
  })[0];
  assert.equal(noCount.significance, 0);
  const everything = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2]], nodeCount: 1 },
  })[0];
  assert.equal(everything.significance, 0);
});

test("v0.3 significance: scopeNodes size replaces the node count", () => {
  const out = significanceOf({
    edges: [[2, 1]],
    rank: { includeHits: [[2]], nodeCount: 1000, scopeNodes: new Set([1, 2, 3, 4]) },
  }).find((r) => r.id === 2);
  assert.ok(Math.abs(out.significance - -Math.log(1 / 4)) < 1e-12);
});

test("v0.3 recency is the newest evidence time and frecency comes from the result id", () => {
  const { parentOf, parentsOf } = makeGraph([[2, 1], [3, 1]]);
  const out = rank({
    includeHits: [[2], [3]],
    parentsOf,
    parentOf,
    maxLevels: 2,
    timeOf: (id) => ({ 2: 40, 3: 90 }[id] ?? 0),
    frecencyById: new Map([[1, 2.5]]),
  });
  assert.equal(out.results[0].recency, 90);
  assert.equal(out.results[0].frecency, 2.5);
});

test("v0.3 default order: units, quality, floor significance, frecency, significance, recency, id", () => {
  assert.deepEqual([...DEFAULT_ORDER], [
    "units",
    "quality",
    "floorSignificance",
    "frecency",
    "significance",
    "recency",
    "id",
  ]);
  const compare = createComparator();
  const base = { units: 5, quality: 3, significance: 4.2, frecency: 0, recency: 10, id: 5 };
  const sorted = [
    { ...base, id: 1 },
    { ...base, id: 2, recency: 20 },
    { ...base, id: 3, significance: 4.9 },
    { ...base, id: 4, significance: 5.1 },
    { ...base, id: 5, frecency: 1 },
    { ...base, id: 6, significance: 5.5, frecency: 1 },
    { ...base, id: 7, quality: 4 },
    { ...base, id: 8, units: 6 },
  ].sort(compare).map((r) => r.id);
  assert.deepEqual(sorted, [8, 7, 6, 4, 5, 3, 2, 1]);
});

test("v0.3 order option reorders a parent and child with equal units; the units-only hidden rule keeps both", () => {
  // Parent 5 holds term 0 itself and term 1 one level down; child 2 holds term 1 itself and term 0 one level down.
  const { parentOf, parentsOf } = makeGraph([[2, 5], [3, 2]]);
  const args = {
    includeHits: [[5, 3], [2]],
    includeQuality: [new Map([[5, 1], [3, 3]]), 3],
    parentsOf,
    parentOf,
    maxLevels: 1,
  };
  const byDefault = rank(args);
  assert.deepEqual(byDefault.results.map((r) => r.id), [2, 5], "the higher-quality child leads, and equal units hide neither");
  assert.equal(byDefault.results[0].units, byDefault.results[1].units);
  assert.deepEqual(rank({ ...args, order: ["units", "id"] }).results.map((r) => r.id), [5, 2]);
  const flipped = rank({
    ...args,
    includeQuality: [new Map([[5, 3], [3, 1]]), 3],
  });
  assert.deepEqual(flipped.results.map((r) => r.id), [5, 2]);
});

test("v0.3 an exclude hit outside the scope, in an excluded branch or in code does not exclude anything", () => {
  // Block 2 references block 9, so an exclude hit on 9 reaches 2 and 1 through the reference.
  const { parentOf, parentsOf } = makeGraph([[2, 1], [3, 1]], [[2, 9]]);
  const base = { includeHits: [[2]], excludeHits: [[9]], parentsOf, parentOf, maxLevels: 2 };
  assert.deepEqual(rank(base).results.map((r) => r.id), []);
  assert.deepEqual(rank({ ...base, scopeNodes: new Set([1, 2, 3]) }).results.map((r) => r.id), [2]);
  assert.deepEqual(rank({ ...base, excludedNodes: new Set([9]) }).results.map((r) => r.id), [2]);
  assert.deepEqual(rank({ ...base, skip: new Set([9]) }).results.map((r) => r.id), [2]);
});

test("v0.5 pageLinkParentsOf reaches blocks on a linked page as one level down and distinguishes viaPageLink from viaRef", () => {
  // Page 10 has child 11 (term 1) and grandchild 12 (term 2).
  // Page 1 has block 2 (term 0) which links [[Page 10]] via pageLinkParentsOf(10) = [2],
  // and block 3 (term 3) block-referenced by block 2 via parentsOf(3) = [2].
  const { parentOf, parentsOf } = makeGraph(
    [[2, 1], [11, 10], [12, 11], [21, 20]],
    [[2, 21]],
  );
  const pageLinkParentsOf = (id) => (id === 10 ? [2] : []);

  // Without pageLinkParentsOf, terms on 2, 11, 12 cannot meet.
  const withoutLinks = rank({
    includeHits: [[2], [11], [12]],
    parentsOf,
    parentOf,
    maxLevels: 4,
  });
  assert.deepEqual(withoutLinks.results, []);

  // With pageLinkParentsOf: 2 holds term 0 (mark 0), 11 is mark 2 (11 -> 10 -[link]-> 2),
  // 12 is mark 3 (12 -> 11 -> 10 -[link]-> 2), 21 is mark 1 via block ref (21 -[ref]-> 2).
  const withLinks = rank({
    includeHits: [[2], [11], [12], [21]],
    parentsOf,
    parentOf,
    pageLinkParentsOf,
    maxLevels: 4,
  });
  assert.deepEqual(withLinks.results.map((r) => r.id), [2]);
  const [res] = withLinks.results;
  assert.deepEqual(res.marks, [0, 2, 3, 1]);
  assert.deepEqual(res.viaRef, [false, false, false, true]);
  assert.deepEqual(res.viaPageLink, [false, true, true, false]);

  // A block that only links a page already holding all words is hidden by hidden-result pruning.
  const hiddenCheck = rank({
    includeHits: [[11], [12]],
    parentsOf,
    parentOf,
    pageLinkParentsOf,
    maxLevels: 4,
  });
  assert.deepEqual(hiddenCheck.results.map((r) => r.id), [11]);

  // Equal-length non-link path beats page-link flag: if 11 is ALSO a block ref of 1 (mark 2 via 2? no,
  // if 2 block-refs 11 directly at mark 1, mark 1 beats mark 2; if 2 has child 3 which block-refs 11,
  // both paths to 2 have length 2: 11 -[ref]-> 3 -> 2 (no page link) vs 11 -> 10 -[link]-> 2).
  const { parentOf: pOf2, parentsOf: psOf2 } = makeGraph(
    [[2, 1], [3, 2], [11, 10]],
    [[3, 11]],
  );
  const tie = rank({
    includeHits: [[2], [11]],
    parentsOf: psOf2,
    parentOf: pOf2,
    pageLinkParentsOf: (id) => (id === 10 ? [2] : []),
    maxLevels: 4,
  });
  assert.equal(tie.results[0].id, 2);
  assert.deepEqual(tie.results[0].marks, [0, 2]);
  assert.deepEqual(tie.results[0].viaRef, [false, true]);
  assert.deepEqual(tie.results[0].viaPageLink, [false, false]);
});

test("v0.6.1 §1: pairwiseAssociation and findOddWord follow exact formula, handle ties, empty buckets, <3 terms, and N changes", () => {
  assert.equal(NEAR_FIRST_SURPRISE, 10);

  // Pairwise formula check: ln((|b_i ∩ b_j| + 0.5) / (|b_i| * |b_j| / N + 0.5))
  const b0 = new Map([[1, 0], [2, 1], [3, 1], [4, 2]]);
  const b1 = new Map([[2, 0], [3, 1], [5, 1], [6, 2]]);
  const b2 = new Map([[10, 0], [11, 1], [12, 1], [13, 2]]);
  const N = 1000;
  const expected01 = Math.log((2 + 0.5) / ((4 * 4) / N + 0.5));
  const expected02 = Math.log((0 + 0.5) / ((4 * 4) / N + 0.5));
  assert.ok(Math.abs(pairwiseAssociation(b0, b1, N) - expected01) < 1e-12);
  assert.ok(Math.abs(pairwiseAssociation(b0, b2, N) - expected02) < 1e-12);

  // b0 and b1 overlap on 2 nodes; b2 overlaps with neither -> b2 is the odd word
  const odd = findOddWord([b0, b1, b2], N);
  assert.ok(odd);
  assert.equal(odd.index, 2);
  assert.ok(Math.abs(odd.scores[2] - expected02) < 1e-12);
  assert.ok(Math.abs(odd.scores[0] - (expected01 + expected02) / 2) < 1e-12);

  // Tie between two lowest scores -> null (all three disjoint with equal size)
  const disjointA = new Map([[1, 0], [2, 1]]);
  const disjointB = new Map([[3, 0], [4, 1]]);
  const disjointC = new Map([[5, 0], [6, 1]]);
  assert.equal(findOddWord([disjointA, disjointB, disjointC], N), null);

  // Two terms tied for lowest while third is higher -> still null
  // bX overlaps bY on 0, bX overlaps bZ on 5, bY overlaps bZ on 5, all size 10:
  // score(X) = (a(X,Y)+a(X,Z))/2 === score(Y) = (a(Y,X)+a(Y,Z))/2 < score(Z) = (a(Z,X)+a(Z,Y))/2
  const bX = new Map(Array.from({ length: 10 }, (_, i) => [i, 0]));
  const bY = new Map(Array.from({ length: 10 }, (_, i) => [100 + i, 0]));
  const bZ = new Map([
    ...Array.from({ length: 5 }, (_, i) => [i, 0]),
    ...Array.from({ length: 5 }, (_, i) => [100 + i, 0]),
  ]);
  assert.equal(findOddWord([bX, bY, bZ], N), null);

  // Empty bucket (term with no hits) -> null
  assert.equal(findOddWord([b0, b1, new Map()], N), null);
  assert.equal(findOddWord([{ best: b0, hitCount: 4 }, { best: b1, hitCount: 4 }, { best: b2, hitCount: 0 }], N), null);

  // Fewer than 3 terms or non-positive N -> null
  assert.equal(findOddWord([b0, b1], N), null);
  assert.equal(findOddWord([b0, b1, b2], 0), null);

  // Changing N (as scopes do) changes expected overlap and can flip which word is odd:
  // A (size 10) & B (size 10) share 1 node; C (size 2) shares 0 with A and 0 with B.
  // At large N=10000: expected(A,B)=0.01 -> assoc(A,B) = ln(1.5/0.51) > 0, while assoc(A,C) ≈ 0 -> C is odd.
  // At small scoped N=12: expected(A,B)=100/12=8.33 -> assoc(A,B) = ln(1.5/8.83) = -1.77,
  // expected(A,C)=20/12=1.67 -> assoc(A,C) = ln(0.5/2.17) = -1.47 -> score(A)=score(B)=-1.62 < score(C)=-1.47 (tie -> null!).
  const bigA = new Map(Array.from({ length: 10 }, (_, i) => [i + 1, 0]));
  const bigB = new Map([[1, 0], ...Array.from({ length: 9 }, (_, i) => [100 + i, 0])]);
  const smallC = new Map([[200, 0], [201, 0]]);
  assert.equal(findOddWord([bigA, bigB, smallC], 10_000)?.index, 2);
  assert.equal(findOddWord([bigA, bigB, smallC], 12), null);
});

test("v0.6.1 §1: rank returnBuckets reuses exact-pass buckets (including block refs) without duplicating work", () => {
  const { parentOf, parentsOf } = makeGraph(
    [[2, 1], [3, 1], [11, 10]],
    [[2, 11]],
  );
  const withoutOpt = rank({
    includeHits: [[2], [3], [11]],
    parentsOf,
    parentOf,
    maxLevels: 2,
    nodeCount: 100,
  });
  assert.equal("buckets" in withoutOpt, false);

  const withOpt = rank({
    includeHits: [[2], [3], [11]],
    parentsOf,
    parentOf,
    maxLevels: 2,
    nodeCount: 100,
    returnBuckets: true,
  });
  assert.equal(withOpt.buckets.length, 3);
  // Bucket for term 2 (hit at 11) walked real parent 10 AND block-ref parent 2 -> 1
  assert.equal(withOpt.buckets[2].best.has(11), true);
  assert.equal(withOpt.buckets[2].best.has(10), true);
  assert.equal(withOpt.buckets[2].best.has(2), true);
  assert.equal(withOpt.buckets[2].best.has(1), true);
  assert.equal(withOpt.buckets[2].hitCount, 1);
});

test("v0.6.1 §2: rowSurprise uses count(node, Levels) over real children, skips dropped term, and honors §5.2 guards", () => {
  // Tree: 1 -> 2 -> 3, 1 -> 4; count(1, 2) = 4, count(1, 1) = 3, count(2, 2) = 2, count(3, 2) = 1
  const children = new Map([
    [1, [2, 4]],
    [2, [3]],
  ]);
  const memo = [];
  const count = createDepthCounter((id) => children.get(id), memo);
  assert.equal(count(1, 2), 4);
  assert.equal(count(1, 1), 3);
  assert.equal(count(2, 2), 2);
  assert.equal(count(3, 2), 1);
  // Memo populated for reuse
  assert.equal(memo[2].get(1), 4);

  const p0 = 2 / 1000;
  const p1 = 5 / 1000;
  const p2 = 50 / 1000;
  const logComplements = [Math.log1p(-p0), Math.log1p(-p1), Math.log1p(-p2)];

  // Full row (dropIndex = -1) at node 1 with maxLevels = 2 (n = 4)
  const full = rowSurprise({ nodeId: 1, dropIndex: -1, logComplements, count, maxLevels: 2 });
  const expectedFull =
    -Math.log(1 - (1 - p0) ** 4)
    - Math.log(1 - (1 - p1) ** 4)
    - Math.log(1 - (1 - p2) ** 4);
  assert.ok(Math.abs(full - expectedFull) < 1e-12);

  // Near-miss row dropping term 2 (dropIndex = 2) at leaf node 3 (n = 1)
  const drop2 = rowSurprise({ nodeId: 3, dropIndex: 2, logComplements, count, maxLevels: 2 });
  const expectedDrop2 = -Math.log(p0) - Math.log(p1);
  assert.ok(Math.abs(drop2 - expectedDrop2) < 1e-12);
  assert.ok(drop2 >= NEAR_FIRST_SURPRISE);

  // Guards: p <= 0 or p >= 1 (logComplement = 0) contributes 0
  const guarded = rowSurprise({ nodeId: 1, dropIndex: -1, logComplements: [0, 0, 0], count, maxLevels: 2 });
  assert.equal(guarded, 0);
});
