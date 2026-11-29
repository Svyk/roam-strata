import assert from "node:assert/strict";
import test from "node:test";

import { rank, unitsForMark } from "../src/engine.js";

function makeTree(edges) {
  const parentMap = new Map(edges);
  return (id) => parentMap.get(id);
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
  const parentOf = makeTree([[2, 1]]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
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
  });
});

test("worked example 2: parent holds pepper and steak, child holds salt -> 2100", () => {
  const nodes = new Map([
    [1, "Recipes"],
    [2, "Pepper Steak"],
    [3, "Add Salt to it."],
  ]);
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
  ]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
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
  const parentOf = makeTree([
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 4],
  ]);
  const terms = ["pepper", "salt", "steak"];

  const out = rank({
    includeHits: terms.map((t) => hitsFor(nodes, t)),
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
  });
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

// Seeded PRNG (mulberry32) for deterministic brute-force correctness gate (spec 2.2)
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bruteForceRank({ nodes, childrenOf, parentOf, includeHits, excludeHits, maxLevels, skip }) {
  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;
  const incSets = includeHits.map((list) => new Set(hasSkip ? list.filter((id) => !skip.has(id)) : list));
  const excSets = excludeHits.map((list) => new Set(hasSkip ? list.filter((id) => !skip.has(id)) : list));

  const missing = [];
  for (let i = 0; i < termCount; i += 1) {
    if (incSets[i].size === 0) missing.push(i);
  }
  if (missing.length > 0) return { results: [], total: 0, missing };

  const candidates = new Map();
  for (const rootId of nodes) {
    const bestMarks = new Array(termCount).fill(Infinity);
    const bestEvidence = new Array(termCount).fill(-1);
    let excluded = false;

    const stack = [[rootId, 0]];
    while (stack.length > 0) {
      const [curr, depth] = stack.pop();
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
        const kids = childrenOf.get(curr);
        if (kids) {
          for (const child of kids) stack.push([child, depth + 1]);
        }
      }
    }

    if (excluded) continue;
    if (bestMarks.some((m) => m === Infinity)) continue;

    let units = 0;
    for (const m of bestMarks) units += unitsForMark(m);
    candidates.set(rootId, {
      id: rootId,
      units,
      points: units / 100_000,
      marks: bestMarks,
      evidence: bestEvidence,
    });
  }

  const hidden = new Set();
  for (const [id, result] of candidates) {
    const stack = [...(childrenOf.get(id) || [])];
    while (stack.length > 0) {
      const desc = stack.pop();
      const descRes = candidates.get(desc);
      if (descRes && descRes.units > result.units) {
        hidden.add(id);
        break;
      }
      const kids = childrenOf.get(desc);
      if (kids) {
        for (const kid of kids) stack.push(kid);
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

test("correctness gate: matches brute-force reference on 250 seeded random forests", () => {
  const rand = mulberry32(0x57a7a01);
  let totalCheckedResults = 0;

  for (let trial = 0; trial < 250; trial += 1) {
    const nodeCount = 30 + Math.floor(rand() * 271); // 30..300
    const pageCount = 1 + Math.floor(rand() * Math.min(8, Math.floor(nodeCount / 4)));
    const nodes = [];
    const parentMap = new Map();
    const childrenOf = new Map();

    // Assign shuffled ids to verify id-order independence
    const rawIds = Array.from({ length: nodeCount }, (_, i) => i + 1);
    for (let i = rawIds.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [rawIds[i], rawIds[j]] = [rawIds[j], rawIds[i]];
    }

    for (let i = 0; i < nodeCount; i += 1) {
      const id = rawIds[i];
      nodes.push(id);
      childrenOf.set(id, []);
      if (i >= pageCount) {
        const parentIdx = Math.floor(rand() * i);
        const parentId = rawIds[parentIdx];
        parentMap.set(id, parentId);
        childrenOf.get(parentId).push(id);
      }
    }

    const parentOf = (id) => parentMap.get(id);
    const termCount = 1 + Math.floor(rand() * 4); // 1..4
    const maxLevels = 1 + Math.floor(rand() * 5); // 1..5
    const excludeCount = Math.floor(rand() * 3); // 0..2

    const includeHits = Array.from({ length: termCount }, () => {
      const hits = [];
      const prob = 0.05 + rand() * 0.18;
      for (const id of nodes) {
        if (rand() < prob) hits.push(id);
      }
      // Deliberately force some title hits across trials
      if (rand() < 0.35) hits.push(rawIds[Math.floor(rand() * pageCount)]);
      return hits;
    });

    const excludeHits = Array.from({ length: excludeCount }, () => {
      const hits = [];
      const prob = 0.02 + rand() * 0.08;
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

    const actual = rank({ includeHits, excludeHits, parentOf, maxLevels, skip });
    const expected = bruteForceRank({
      nodes,
      childrenOf,
      parentOf,
      includeHits,
      excludeHits,
      maxLevels,
      skip,
    });

    assert.deepEqual(actual, expected, `mismatch on seeded trial ${trial}`);
    totalCheckedResults += actual.total;
  }

  assert.ok(totalCheckedResults > 100, `expected non-trivial matches across trials, got ${totalCheckedResults}`);
});
