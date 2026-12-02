#!/usr/bin/env node
import { readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { isPatternTerm, STOP_WORDS } from "../../src/query.js";
import { createSearchSession } from "../../src/search.js";

// Keep ranking key names in one constant so host can reconcile if src/engine.js names differ.
export const ORDER_VARIANTS = Object.freeze([
  {
    name: "v0.2",
    order: ["units", "id"],
  },
  {
    name: "default",
    order: ["units", "quality", "floorSignificance", "frecency", "significance", "recency", "id"],
  },
  {
    name: "sig-before-qual",
    order: ["units", "floorSignificance", "quality", "frecency", "significance", "recency", "id"],
  },
  {
    name: "no-significance",
    order: ["units", "quality", "frecency", "recency", "id"],
  },
  {
    name: "no-quality",
    order: ["units", "floorSignificance", "frecency", "significance", "recency", "id"],
  },
]);

const ORDER_PROBE_BASELINE = ["units", "id"];
const ORDER_PROBE_QUALITY = ["units", "quality", "id"];

const CODE_BLOCK_RE = /^\s*```/;
const WORD_RE = /[\p{L}\p{N}]{4,}/gu;
const TEMP_DIR_PREFIX = "strata-eval-";
const DEFAULT_K_VALUES = Object.freeze([2, 3, 4]);

export function createRng(seed = 1) {
  let state = Number(seed) >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function extractWords(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const matches = text.match(WORD_RE);
  if (!matches) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < matches.length; i += 1) {
    const word = matches[i].toLowerCase();
    if (STOP_WORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out;
}

export function createSnapshotAdapter(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.nodes)) {
    throw new TypeError("Snapshot must be an object with a nodes array");
  }

  const nodeById = new Map();
  const uidToId = new Map();
  const parents = new Map();
  const codeBlocks = new Set();
  const blocksList = [];
  const pagesList = [];

  for (let i = 0; i < snapshot.nodes.length; i += 1) {
    const raw = snapshot.nodes[i];
    if (!raw || typeof raw.id !== "number") continue;
    const isPage = Boolean(raw.isPage);
    const text = typeof raw.text === "string" ? raw.text : "";
    const uid = typeof raw.uid === "string" ? raw.uid : "";
    const time = Number(raw.time) || 0;
    const parent = raw.parent === null || raw.parent === undefined ? null : raw.parent;
    const refs = Array.isArray(raw.refs) ? raw.refs : [];

    const entry = {
      id: raw.id,
      uid,
      parent,
      text,
      lowerText: text.toLowerCase(),
      isPage,
      time,
      refs,
    };

    nodeById.set(entry.id, entry);
    if (uid.length > 0) uidToId.set(uid, entry.id);
    if (parent !== null) parents.set(entry.id, parent);

    if (typeof raw.text === "string") {
      if (isPage) {
        pagesList.push(entry);
      } else {
        blocksList.push(entry);
        if (CODE_BLOCK_RE.test(text)) codeBlocks.add(entry.id);
      }
    }
  }

  // Matches roam-data.js:
  // - buildIndex().referrers includes ONLY block-to-block refs ([?x :block/string])
  // - scanRefs(pageId) includes blocks referencing pageId plus pageId itself
  const referrers = new Map();
  const pageRefBlocks = new Map();

  for (const node of nodeById.values()) {
    if (node.refs.length === 0) continue;
    const seenTargets = new Set();
    for (let i = 0; i < node.refs.length; i += 1) {
      const targetId = node.refs[i];
      if (seenTargets.has(targetId)) continue;
      seenTargets.add(targetId);

      const target = nodeById.get(targetId);
      if (!target) continue;

      if (target.isPage) {
        if (!node.isPage) {
          let list = pageRefBlocks.get(targetId);
          if (!list) {
            list = [];
            pageRefBlocks.set(targetId, list);
          }
          list.push(node);
        }
      } else {
        let list = referrers.get(targetId);
        if (!list) {
          list = [];
          referrers.set(targetId, list);
        }
        list.push(node.id);
      }
    }
  }

  const pageMetaCache = new Map();
  function resolvePageMeta(id) {
    if (pageMetaCache.has(id)) return pageMetaCache.get(id);
    const seen = new Set();
    let cur = nodeById.get(id);
    let meta = { pageTitle: "", pageUid: "" };
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.isPage) {
        meta = { pageTitle: cur.text, pageUid: cur.uid };
        break;
      }
      cur = cur.parent !== null ? nodeById.get(cur.parent) : undefined;
    }
    pageMetaCache.set(id, meta);
    return meta;
  }

  return {
    async buildIndex() {
      const refCopy = new Map();
      for (const [targetId, list] of referrers) {
        refCopy.set(targetId, [...list]);
      }
      return {
        parents: new Map(parents),
        referrers: refCopy,
        codeBlocks: new Set(codeBlocks),
      };
    },

    async scanTerm(term) {
      const isPattern = isPatternTerm(term);
      const re = isPattern ? new RegExp(term.pattern, "i") : null;
      const needle = isPattern ? "" : String(term).toLowerCase();
      const blocks = [];
      const blockTexts = [];
      const blockTimes = [];
      for (let i = 0; i < blocksList.length; i += 1) {
        const b = blocksList[i];
        if (isPattern ? re.test(b.text) : b.lowerText.includes(needle)) {
          blocks.push(b.id);
          blockTexts.push(b.text);
          blockTimes.push(b.time);
        }
      }

      const pages = [];
      const pageTexts = [];
      const pageTimes = [];
      for (let i = 0; i < pagesList.length; i += 1) {
        const p = pagesList[i];
        if (isPattern ? re.test(p.text) : p.lowerText.includes(needle)) {
          pages.push(p.id);
          pageTexts.push(p.text);
          pageTimes.push(p.time);
        }
      }

      return { blocks, blockTexts, blockTimes, pages, pageTexts, pageTimes };
    },

    async pullNodes(ids) {
      const unique = [...new Set(ids)];
      const map = new Map();
      for (let i = 0; i < unique.length; i += 1) {
        const id = unique[i];
        const node = nodeById.get(id);
        if (!node || !node.uid || node.uid.trim().length === 0) continue;
        const pageMeta = node.isPage
          ? { pageTitle: node.text, pageUid: node.uid }
          : resolvePageMeta(id);
        map.set(id, {
          id: node.id,
          uid: node.uid,
          isPage: node.isPage,
          text: node.text,
          pageTitle: pageMeta.pageTitle,
          pageUid: pageMeta.pageUid,
        });
      }
      return map;
    },

    async pageTitles() {
      const exact = new Map();
      const seenLower = new Map();
      for (const p of pagesList) {
        exact.set(p.text, p.id);
        const lower = p.text.toLowerCase();
        seenLower.set(lower, seenLower.has(lower) ? null : p.id);
      }
      const lower = new Map();
      for (const [key, id] of seenLower) {
        if (id !== null) lower.set(key, id);
      }
      return { exact, lower };
    },

    async pageCount() {
      return pagesList.length;
    },

    async allBlockStrings() {
      const out = [];
      for (const node of nodeById.values()) {
        if (!node.isPage && typeof node.text === "string") out.push(node.text);
      }
      return out;
    },

    async scanRefs(pageId) {
      const blocks = [];
      const blockTimes = [];
      const refList = pageRefBlocks.get(pageId) || [];
      for (let i = 0; i < refList.length; i += 1) {
        blocks.push(refList[i].id);
        blockTimes.push(refList[i].time);
      }

      const pages = [];
      const pageTimes = [];
      const pageNode = nodeById.get(pageId);
      if (pageNode && pageNode.isPage) {
        pages.push(pageNode.id);
        pageTimes.push(pageNode.time);
      }

      return { blocks, blockTimes, pages, pageTimes };
    },

    async uidsToIds(uids) {
      const map = new Map();
      if (!uids) return map;
      for (const uid of uids) {
        const id = uidToId.get(uid);
        if (id !== undefined) map.set(uid, id);
      }
      return map;
    },
  };
}

export function outlineLca(nodeIds, parents) {
  if (!Array.isArray(nodeIds) || nodeIds.length === 0) return null;

  const pathToRoot = (id) => {
    const chain = [];
    const seen = new Set();
    let cur = id;
    while (cur !== undefined && cur !== null && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      cur = parents.get(cur);
    }
    chain.reverse();
    return chain;
  };

  let prefix = pathToRoot(nodeIds[0]);
  for (let i = 1; i < nodeIds.length; i += 1) {
    const other = pathToRoot(nodeIds[i]);
    const limit = Math.min(prefix.length, other.length);
    let common = 0;
    while (common < limit && prefix[common] === other[common]) {
      common += 1;
    }
    if (common === 0) return null;
    prefix = prefix.slice(0, common);
  }

  return prefix.length > 0 ? prefix[prefix.length - 1] : null;
}

export function buildSnapshotGraph(snapshot, { maxDfRatio = 0.01 } = {}) {
  if (!snapshot || !Array.isArray(snapshot.nodes)) {
    throw new TypeError("Snapshot must be an object with a nodes array");
  }

  const nodeById = new Map();
  const parents = new Map();
  const children = new Map();
  const codeBlocks = new Set();
  const wordsById = new Map();
  const df = new Map();

  for (let i = 0; i < snapshot.nodes.length; i += 1) {
    const raw = snapshot.nodes[i];
    if (!raw || typeof raw.id !== "number") continue;
    const isPage = Boolean(raw.isPage);
    const text = typeof raw.text === "string" ? raw.text : "";
    const parent = raw.parent === null || raw.parent === undefined ? null : raw.parent;
    const node = {
      id: raw.id,
      uid: typeof raw.uid === "string" ? raw.uid : "",
      parent,
      text,
      lowerText: text.toLowerCase(),
      isPage,
      time: Number(raw.time) || 0,
    };
    nodeById.set(node.id, node);
    if (parent !== null) {
      parents.set(node.id, parent);
      let list = children.get(parent);
      if (!list) {
        list = [];
        children.set(parent, list);
      }
      list.push(node.id);
    }
    if (!isPage && CODE_BLOCK_RE.test(text)) {
      codeBlocks.add(node.id);
      wordsById.set(node.id, []);
      continue;
    }

    const words = extractWords(text);
    wordsById.set(node.id, words);
    for (let j = 0; j < words.length; j += 1) {
      const w = words[j];
      df.set(w, (df.get(w) || 0) + 1);
    }
  }

  const nodeCount = nodeById.size;
  const maxDf = Math.max(1, Math.floor(nodeCount * maxDfRatio));

  const eligibleWordsById = new Map();
  for (const [id, words] of wordsById) {
    const kept = [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if ((df.get(w) || 0) <= maxDf) kept.push(w);
    }
    eligibleWordsById.set(id, kept);
  }

  return {
    nodeCount,
    nodeById,
    parents,
    children,
    codeBlocks,
    df,
    maxDf,
    eligibleWordsById,
  };
}

export function hasProperDescendantWithAllWords(
  targetId,
  words,
  { children, nodeById, codeBlocks = new Set(), maxLevels = 4 },
) {
  const k = words.length;
  if (k === 0) return false;
  const lowerWords = words.map((w) => String(w).toLowerCase());

  const directChildren = children.get(targetId);
  if (!directChildren || directChildren.length === 0) return false;

  // Iterative post-order DFS over every proper descendant of targetId.
  const order = [];
  const visited = new Set([targetId]);
  const stack = [...directChildren];

  while (stack.length > 0) {
    const id = stack.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    order.push(id);
    const kids = children.get(id);
    if (kids) {
      for (let i = 0; i < kids.length; i += 1) {
        if (!visited.has(kids[i])) stack.push(kids[i]);
      }
    }
  }

  const minDepthById = new Map();
  for (let idx = order.length - 1; idx >= 0; idx -= 1) {
    const id = order[idx];
    const node = nodeById.get(id);
    const depths = new Float64Array(k);
    const isCode = codeBlocks.has(id);
    const lowerText = !isCode && node ? (node.lowerText ?? String(node.text || "").toLowerCase()) : "";

    for (let j = 0; j < k; j += 1) {
      depths[j] = !isCode && lowerText.includes(lowerWords[j]) ? 0 : Number.POSITIVE_INFINITY;
    }

    const kids = children.get(id);
    if (kids) {
      for (let c = 0; c < kids.length; c += 1) {
        const childDepths = minDepthById.get(kids[c]);
        if (!childDepths) continue;
        for (let j = 0; j < k; j += 1) {
          const candidate = childDepths[j] + 1;
          if (candidate < depths[j]) depths[j] = candidate;
        }
      }
    }

    let allWithin = true;
    for (let j = 0; j < k; j += 1) {
      if (depths[j] > maxLevels) {
        allWithin = false;
        break;
      }
    }
    if (allWithin) return true;

    minDepthById.set(id, depths);
  }

  return false;
}

function collectEligibleTargets(graph, maxLevels) {
  const { nodeById, parents, children, codeBlocks, eligibleWordsById } = graph;

  // Iterative post-order across the forest (with cycle protection) for O(N * maxLevels) DP.
  const visited = new Set();
  const postOrder = [];

  const roots = [];
  for (const id of nodeById.keys()) {
    const p = parents.get(id);
    if (p === undefined || !nodeById.has(p)) roots.push(id);
  }

  const walkFrom = (startId) => {
    const stack = [[startId, false]];
    while (stack.length > 0) {
      const [id, expanded] = stack.pop();
      if (expanded) {
        postOrder.push(id);
        continue;
      }
      if (visited.has(id)) continue;
      visited.add(id);
      stack.push([id, true]);
      const kids = children.get(id);
      if (kids) {
        for (let i = 0; i < kids.length; i += 1) {
          if (!visited.has(kids[i])) stack.push([kids[i], false]);
        }
      }
    }
  };

  for (let i = 0; i < roots.length; i += 1) walkFrom(roots[i]);
  for (const id of nodeById.keys()) {
    if (!visited.has(id)) walkFrom(id);
  }

  // subCount[d].get(id) = number of non-code nodes in id's subtree at depth <= d
  // subWord[d].get(id) = whether any non-code node in id's subtree at depth <= d has >= 1 eligible word
  const subCount = Array.from({ length: maxLevels + 1 }, () => new Map());
  const subWord = Array.from({ length: maxLevels + 1 }, () => new Map());

  const targets = [];
  for (let i = 0; i < postOrder.length; i += 1) {
    const id = postOrder[i];
    const selfCount = codeBlocks.has(id) ? 0 : 1;
    const selfHasWord = (eligibleWordsById.get(id)?.length || 0) > 0;
    subCount[0].set(id, selfCount);
    subWord[0].set(id, selfHasWord);

    const kids = children.get(id) || [];
    for (let d = 1; d <= maxLevels; d += 1) {
      let count = selfCount;
      let hasWord = selfHasWord;
      for (let c = 0; c < kids.length; c += 1) {
        const kid = kids[c];
        count += subCount[d - 1].get(kid) || 0;
        if (!hasWord && subWord[d - 1].get(kid)) hasWord = true;
      }
      subCount[d].set(id, count);
      subWord[d].set(id, hasWord);
    }

    const strictDescCount = subCount[maxLevels].get(id) - selfCount;
    if (strictDescCount < 2) continue;

    let wordBranches = selfHasWord ? 1 : 0;
    if (maxLevels >= 1) {
      for (let c = 0; c < kids.length; c += 1) {
        if (subWord[maxLevels - 1].get(kids[c])) wordBranches += 1;
      }
    }
    if (wordBranches >= 2) {
      targets.push(id);
    }
  }

  return targets;
}

function collectWordPoolWithin(targetId, graph, maxLevels) {
  const { children, codeBlocks, eligibleWordsById } = graph;
  const pool = [];
  const seen = new Set([targetId]);
  const queue = [targetId, 0];
  let head = 0;

  while (head < queue.length) {
    const id = queue[head++];
    const depth = queue[head++];
    if (!codeBlocks.has(id) && (eligibleWordsById.get(id)?.length || 0) > 0) {
      pool.push(id);
    }
    if (depth >= maxLevels) continue;
    const kids = children.get(id);
    if (!kids) continue;
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i];
      if (!seen.has(kid)) {
        seen.add(kid);
        queue.push(kid, depth + 1);
      }
    }
  }

  return pool;
}

function sampleDistinct(items, k, rng) {
  const copy = [...items];
  for (let i = 0; i < k; i += 1) {
    const j = i + Math.floor(rng() * (copy.length - i));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, k);
}

function sampleWeightedWord(words, excludedSet, df, nodeCount, rng) {
  let totalWeight = 0;
  const candidates = [];
  const weights = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (excludedSet.has(w)) continue;
    const freq = Math.max(1, df.get(w) || 1);
    const weight = Math.max(1e-9, Math.log(Math.max(2, nodeCount) / freq));
    candidates.push(w);
    weights.push(weight);
    totalWeight += weight;
  }
  if (candidates.length === 0) return null;

  let draw = rng() * totalWeight;
  for (let i = 0; i < candidates.length; i += 1) {
    draw -= weights[i];
    if (draw <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

export function generateQueries(
  snapshot,
  {
    count = 500,
    seed = 1,
    maxLevels = 4,
    maxDfRatio = 0.01,
    kValues = DEFAULT_K_VALUES,
    maxAttemptsPerQuery = 250,
  } = {},
) {
  const graph = buildSnapshotGraph(snapshot, { maxDfRatio });
  const targets = collectEligibleTargets(graph, maxLevels);
  if (targets.length === 0 || count <= 0) return [];

  const rng = createRng(seed);
  const queries = [];
  const emittedKeys = new Set();
  const activeKs = [...kValues];
  const poolCache = new Map();

  const getPool = (targetId) => {
    let pool = poolCache.get(targetId);
    if (!pool) {
      pool = collectWordPoolWithin(targetId, graph, maxLevels);
      poolCache.set(targetId, pool);
    }
    return pool;
  };

  while (queries.length < count && activeKs.length > 0) {
    const kIndex = Math.floor(rng() * activeKs.length);
    const k = activeKs[kIndex];
    let found = null;

    for (let attempt = 0; attempt < maxAttemptsPerQuery; attempt += 1) {
      const targetId = targets[Math.floor(rng() * targets.length)];
      const pool = getPool(targetId);
      if (pool.length < k) continue;

      let chosenBlocks = null;
      for (let drawTry = 0; drawTry < 24; drawTry += 1) {
        const sample = sampleDistinct(pool, k, rng);
        if (outlineLca(sample, graph.parents) === targetId) {
          chosenBlocks = sample;
          break;
        }
      }
      if (!chosenBlocks) continue;

      const chosenWords = [];
      const usedWords = new Set();
      let wordsOk = true;
      for (let i = 0; i < chosenBlocks.length; i += 1) {
        const blockWords = graph.eligibleWordsById.get(chosenBlocks[i]) || [];
        const word = sampleWeightedWord(blockWords, usedWords, graph.df, graph.nodeCount, rng);
        if (!word) {
          wordsOk = false;
          break;
        }
        usedWords.add(word);
        chosenWords.push(word);
      }
      if (!wordsOk) continue;

      const dedupeKey = `${targetId}|${[...chosenWords].sort().join("\0")}`;
      if (emittedKeys.has(dedupeKey)) continue;

      if (hasProperDescendantWithAllWords(targetId, chosenWords, {
        children: graph.children,
        nodeById: graph.nodeById,
        codeBlocks: graph.codeBlocks,
        maxLevels,
      })) {
        continue;
      }

      emittedKeys.add(dedupeKey);
      found = {
        targetId,
        targetUid: graph.nodeById.get(targetId).uid,
        k,
        blockIds: chosenBlocks,
        words: chosenWords,
        query: chosenWords.join(" "),
      };
      break;
    }

    if (found) {
      queries.push(found);
    } else {
      activeKs.splice(kIndex, 1);
    }
  }

  return queries;
}

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeMetrics(outcomes) {
  const count = outcomes.length;
  if (count === 0) {
    return {
      count: 0,
      mrr: 0,
      successAt1: 0,
      successAt10: 0,
      foundRate: 0,
      medianLatencyMs: 0,
    };
  }

  let rrSum = 0;
  let hits1 = 0;
  let hits10 = 0;
  let found = 0;
  const latencies = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const { rank, latencyMs } = outcomes[i];
    latencies[i] = latencyMs;
    if (typeof rank === "number" && rank >= 1) {
      found += 1;
      rrSum += 1 / rank;
      if (rank === 1) hits1 += 1;
      if (rank <= 10) hits10 += 1;
    }
  }

  return {
    count,
    mrr: rrSum / count,
    successAt1: hits1 / count,
    successAt10: hits10 / count,
    foundRate: found / count,
    medianLatencyMs: median(latencies),
  };
}

export function summarizeOutcomes(outcomes, kValues = DEFAULT_K_VALUES) {
  const byK = {};
  for (const k of kValues) {
    byK[String(k)] = computeMetrics(outcomes.filter((o) => o.k === k));
  }
  return {
    overall: computeMetrics(outcomes),
    byK,
  };
}

export async function supportsOrderOption() {
  const probeSnapshot = {
    nodes: [
      { id: 100, uid: "p1", parent: null, text: "Probe Page", isPage: true, time: 1000, refs: [] },
      { id: 1, uid: "b1", parent: 100, text: "alpha", isPage: false, time: 1000, refs: [] },
      { id: 2, uid: "b2", parent: 100, text: "prealpha", isPage: false, time: 1000, refs: [] },
    ],
  };
  const adapter = createSnapshotAdapter(probeSnapshot);
  const session = createSearchSession({
    adapter,
    yieldTurn: () => Promise.resolve(),
    indexTtlMs: Number.POSITIVE_INFINITY,
    termTtlMs: Number.POSITIVE_INFINITY,
  });

  const baseline = await session.search("alpha", {
    maxLevels: 4,
    limit: 10,
    order: ORDER_PROBE_BASELINE,
  });
  const byQuality = await session.search("alpha", {
    maxLevels: 4,
    limit: 10,
    order: ORDER_PROBE_QUALITY,
  });

  const baseFirst = baseline?.results?.[0]?.uid;
  const qualFirst = byQuality?.results?.[0]?.uid;
  return baseFirst === "b2" && qualFirst === "b1";
}

async function findTargetRank(searchResponse, targetUid) {
  if (!searchResponse || searchResponse.cancelled || searchResponse.closest) {
    return null;
  }

  let offset = 0;
  let batch = searchResponse.results || [];
  let hasMore = Boolean(searchResponse.hasMore);

  while (true) {
    for (let i = 0; i < batch.length; i += 1) {
      if (batch[i].uid === targetUid) return offset + i + 1;
    }
    offset += batch.length;
    if (!hasMore || typeof searchResponse.loadMore !== "function") {
      return null;
    }
    const next = await searchResponse.loadMore(200);
    if (!next || next.cancelled || !next.results || next.results.length === 0) {
      return null;
    }
    batch = next.results;
    hasMore = Boolean(next.hasMore);
  }
}

export async function evaluateSnapshot(
  snapshot,
  {
    queries = 500,
    seed = 1,
    maxLevels = 4,
    maxDfRatio = 0.01,
    variants = ORDER_VARIANTS,
    limit = 50,
    kValues = DEFAULT_K_VALUES,
    generatedQueries = null,
  } = {},
) {
  const querySet = generatedQueries || generateQueries(snapshot, {
    count: queries,
    seed,
    maxLevels,
    maxDfRatio,
    kValues,
  });
  const orderSupported = await supportsOrderOption();
  const adapter = createSnapshotAdapter(snapshot);
  const variantResults = [];

  for (const variant of variants) {
    const session = createSearchSession({
      adapter,
      yieldTurn: () => Promise.resolve(),
      indexTtlMs: Number.POSITIVE_INFINITY,
      termTtlMs: Number.POSITIVE_INFINITY,
    });

    // Warm up index outside query latency measurement.
    await session.search("__strata_eval_warmup__", {
      maxLevels,
      limit: 1,
      order: variant.order,
    });

    const outcomes = [];
    for (let i = 0; i < querySet.length; i += 1) {
      const item = querySet[i];
      const start = performance.now();
      const response = await session.search(item.query, {
        maxLevels,
        limit,
        order: variant.order,
      });
      const latencyMs = performance.now() - start;
      const rank = await findTargetRank(response, item.targetUid);
      outcomes.push({
        k: item.k,
        targetId: item.targetId,
        targetUid: item.targetUid,
        rank,
        latencyMs,
      });
    }

    const summary = summarizeOutcomes(outcomes, kValues);
    variantResults.push({
      name: variant.name,
      order: [...variant.order],
      overall: summary.overall,
      byK: summary.byK,
    });
  }

  return {
    snapshot: {
      graph: typeof snapshot.graph === "string" ? snapshot.graph : null,
      nodes: snapshot.nodes.length,
    },
    config: {
      queriesRequested: generatedQueries ? generatedQueries.length : queries,
      queriesGenerated: querySet.length,
      seed,
      levels: maxLevels,
    },
    orderSupported,
    variants: variantResults,
  };
}

function padRight(str, width) {
  return String(str).padEnd(width, " ");
}

function padLeft(str, width) {
  return String(str).padStart(width, " ");
}

function formatPct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatTable(report) {
  const lines = [];
  const graphLabel = report.snapshot.graph ? `${report.snapshot.graph} ` : "";
  lines.push(
    `Strata eval: ${graphLabel}(${report.snapshot.nodes} nodes) · ${report.config.queriesGenerated} queries · seed=${report.config.seed} · levels=${report.config.levels}`,
  );
  if (!report.orderSupported) {
    lines.push(
      "Warning: src/search.js does not support the v0.3 order option yet; variants will report identical rankings.",
    );
  }
  lines.push("");

  const headers = ["Variant", "Scope", "N", "MRR", "S@1", "S@10", "Med ms"];
  const rows = [];
  for (const variant of report.variants) {
    const scopes = [
      ["overall", variant.overall],
      ...Object.entries(variant.byK).map(([k, metrics]) => [`k=${k}`, metrics]),
    ];
    for (let i = 0; i < scopes.length; i += 1) {
      const [scopeLabel, m] = scopes[i];
      rows.push([
        i === 0 ? variant.name : "",
        scopeLabel,
        String(m.count),
        m.mrr.toFixed(4),
        formatPct(m.successAt1),
        formatPct(m.successAt10),
        m.medianLatencyMs.toFixed(2),
      ]);
    }
  }

  const widths = headers.map((h, col) => Math.max(h.length, ...rows.map((r) => r[col].length)));
  const formatRow = (cols) => cols
    .map((cell, idx) => (idx <= 1 ? padRight(cell, widths[idx]) : padLeft(cell, widths[idx])))
    .join("  ");

  lines.push(formatRow(headers));
  lines.push(widths.map((w) => "-".repeat(w)).join("  "));
  for (let i = 0; i < rows.length; i += 1) {
    lines.push(formatRow(rows[i]));
  }
  return `${lines.join("\n")}\n`;
}

export async function cleanupSnapshot(snapshotPath, { baseTmpDir = tmpdir() } = {}) {
  const resolvedPath = resolve(snapshotPath);
  try {
    await unlink(resolvedPath);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }

  const parent = dirname(resolvedPath);
  const resolvedTmp = resolve(baseTmpDir);
  if (dirname(parent) === resolvedTmp && basename(parent).startsWith(TEMP_DIR_PREFIX)) {
    try {
      await rmdir(parent);
    } catch {
      // Leave directory intact if non-empty or already removed.
    }
  }
}

export function parseArgs(argv) {
  const opts = {
    snapshot: null,
    queries: 500,
    seed: 1,
    levels: 4,
    delete: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--snapshot") {
      opts.snapshot = argv[++i] ?? null;
    } else if (arg.startsWith("--snapshot=")) {
      opts.snapshot = arg.slice("--snapshot=".length);
    } else if (arg === "--queries") {
      opts.queries = Number(argv[++i]);
    } else if (arg.startsWith("--queries=")) {
      opts.queries = Number(arg.slice("--queries=".length));
    } else if (arg === "--seed") {
      opts.seed = Number(argv[++i]);
    } else if (arg.startsWith("--seed=")) {
      opts.seed = Number(arg.slice("--seed=".length));
    } else if (arg === "--levels") {
      opts.levels = Number(argv[++i]);
    } else if (arg.startsWith("--levels=")) {
      opts.levels = Number(arg.slice("--levels=".length));
    } else if (arg === "--delete") {
      opts.delete = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(opts.queries) || opts.queries < 1) {
    throw new Error(`Invalid --queries value: ${opts.queries}`);
  }
  if (!Number.isFinite(opts.seed)) {
    throw new Error(`Invalid --seed value: ${opts.seed}`);
  }
  if (!Number.isInteger(opts.levels) || opts.levels < 1) {
    throw new Error(`Invalid --levels value: ${opts.levels}`);
  }

  return opts;
}

function printUsage() {
  process.stderr.write(
    [
      "Usage: node scripts/eval/run.mjs --snapshot <file> [--queries 500] [--seed 1] [--levels 4] [--delete] [--json]",
      "",
      "Runs known-item ranking evaluation against an exported Roam graph snapshot.",
      "Always pass --delete when evaluating encrypted graphs (such as Svy).",
      "",
    ].join("\n"),
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.snapshot) {
    printUsage();
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const snapshotPath = resolve(opts.snapshot);
  try {
    const raw = await readFile(snapshotPath, "utf8");
    const snapshot = JSON.parse(raw);
    const report = await evaluateSnapshot(snapshot, {
      queries: opts.queries,
      seed: opts.seed,
      maxLevels: opts.levels,
    });

    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(formatTable(report));
    }
  } finally {
    if (opts.delete) {
      await cleanupSnapshot(snapshotPath);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
