import assert from "node:assert/strict";
import test from "node:test";

import { rank } from "../src/engine.js";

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
  assert.deepEqual(out.results[0], {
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
  assert.deepEqual(out.results[0], {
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
  assert.deepEqual(out.results[0], {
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
  assert.deepEqual(out.results[0], {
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

function bruteForceRankGraph({ nodes, downOf, parentOf, includeHits, excludeHits, maxLevels, skip }) {
  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;
  const incSets = includeHits.map((list) => new Set(hasSkip ? list.filter((id) => !skip.has(id)) : list));
  const excSets = excludeHits.map((list) => new Set(hasSkip ? list.filter((id) => !skip.has(id)) : list));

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

  const candidates = new Map();
  for (const rootId of nodes) {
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
        if (incSets[i].has(curr)) {
          if (depth < bestMarks[i] || (depth === bestMarks[i] && curr > bestEvidence[i])) {
            bestMarks[i] = depth;
            bestEvidence[i] = curr;
          }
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
    candidates.set(rootId, {
      id: rootId,
      units,
      points: units / 100_000,
      marks: bestMarks,
      evidence: bestEvidence,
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
  results.sort((a, b) => (b.units - a.units) || (b.id - a.id));
  return { results, total: results.length, missing: [] };
}

test("correctness gate: matches graph brute-force reference on 350 seeded random forests with references and cycles", () => {
  const rand = mulberry32(0x57a7a02);
  let totalCheckedResults = 0;
  let totalViaRefTrue = 0;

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

    const actual = rank({ includeHits, excludeHits, parentsOf, parentOf, maxLevels, skip });
    const expected = bruteForceRankGraph({
      nodes,
      downOf,
      parentOf,
      includeHits,
      excludeHits,
      maxLevels,
      skip,
    });

    assert.deepEqual(actual, expected, `mismatch on seeded graph trial ${trial}`);
    totalCheckedResults += actual.total;
    for (const r of actual.results) {
      for (const v of r.viaRef) {
        if (v) totalViaRefTrue += 1;
      }
    }
  }

  assert.ok(totalCheckedResults > 100, `expected non-trivial matches across trials, got ${totalCheckedResults}`);
  assert.ok(totalViaRefTrue > 50, `expected non-trivial viaRef matches across trials, got ${totalViaRefTrue}`);
});
