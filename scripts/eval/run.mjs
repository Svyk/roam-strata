#!/usr/bin/env node
import { readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { LINK_FAN_IN } from "../../src/engine.js";
import { isPatternTerm, STOP_WORDS } from "../../src/query.js";
import { createSearchSession } from "../../src/search.js";
import { osaDistance } from "../../src/suggest.js";
import { isDailyPageTitle, localMonthForMs, parseDailyPageTitle } from "../../src/time.js";

export const SCENARIO_NAMES = Object.freeze([
  "precise",
  "gist",
  "form",
  "typo",
  "intrusion",
  "title",
  "link",
  "gist-date",
  "related",
]);

const LINK_SCENARIO_MAX_FAN_IN = 200;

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

  const hasChild = new Set(parents.values());
  const pageReferrers = new Map();
  for (const [pageId, refNodes] of pageRefBlocks) {
    if (!hasChild.has(pageId)) continue;
    if (refNodes.length === 0 || refNodes.length > LINK_FAN_IN) continue;
    pageReferrers.set(pageId, refNodes.map((n) => n.id));
  }

  return {
    async buildIndex() {
      const refCopy = new Map();
      for (const [targetId, list] of referrers) {
        refCopy.set(targetId, [...list]);
      }
      const pageRefCopy = new Map();
      for (const [pageId, list] of pageReferrers) {
        pageRefCopy.set(pageId, [...list]);
      }
      return {
        parents: new Map(parents),
        referrers: refCopy,
        pageReferrers: pageRefCopy,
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
          time: node.time,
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

export function buildSnapshotGraph(snapshot, { minDfRatio = 0, maxDfRatio = 0.01 } = {}) {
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
      refs: Array.isArray(raw.refs) ? raw.refs : [],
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
  const minDf = minDfRatio > 0 ? Math.max(1, Math.ceil(nodeCount * minDfRatio)) : 1;
  const maxDf = Math.max(minDf, Math.floor(nodeCount * maxDfRatio));

  const eligibleWordsById = new Map();
  for (const [id, words] of wordsById) {
    const kept = [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const freq = df.get(w) || 0;
      if (freq >= minDf && freq <= maxDf) kept.push(w);
    }
    eligibleWordsById.set(id, kept);
  }

  return {
    nodeCount,
    nodeById,
    parents,
    children,
    codeBlocks,
    wordsById,
    df,
    minDf,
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
    minDfRatio = 0,
    maxDfRatio = 0.01,
    kValues = DEFAULT_K_VALUES,
    maxAttemptsPerQuery = 250,
  } = {},
) {
  const graph = buildSnapshotGraph(snapshot, { minDfRatio, maxDfRatio });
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

const PLAIN_ALPHA_RE = /^[a-z]+$/;
const VOWELS = ["a", "e", "i", "o", "u"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

function collapseFinalDouble(stem) {
  const n = stem.length;
  if (n - 1 >= 4 && stem[n - 1] === stem[n - 2] && !VOWELS.includes(stem[n - 1])) {
    return stem.slice(0, -1);
  }
  return stem;
}

export function mutateWordForm(word, rng = Math.random) {
  if (typeof word !== "string" || word.length < 4 || !PLAIN_ALPHA_RE.test(word)) return null;
  if (word.endsWith("ies") && word.length >= 6 && !VOWELS.includes(word[word.length - 4])) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.endsWith("ied") && word.length >= 6 && !VOWELS.includes(word[word.length - 4])) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.endsWith("y") && word.length >= 5 && !VOWELS.includes(word[word.length - 2])) {
    return `${word.slice(0, -1)}ies`;
  }
  if (word.endsWith("ing") && word.length >= 7) {
    const base = collapseFinalDouble(word.slice(0, -3));
    return rng() < 0.5 ? base : `${base}ed`;
  }
  if (word.endsWith("ed") && word.length >= 6) {
    const base = collapseFinalDouble(word.slice(0, -2));
    return rng() < 0.5 ? base : `${base}ing`;
  }
  if (/(ch|sh|ss|x|z)es$/.test(word) && word.length >= 6) {
    return word.slice(0, -2);
  }
  if (/[^sui]s$/.test(word) && word.length >= 5) {
    return word.slice(0, -1);
  }

  const plural = /(ch|sh|ss|x|z)$/.test(word) ? `${word}es` : `${word}s`;
  const options = [plural, `${word}ing`, `${word}ed`];
  return options[Math.floor(rng() * options.length)];
}

export function mutateTypo(word, rng = Math.random) {
  if (typeof word !== "string" || word.length < 5 || !PLAIN_ALPHA_RE.test(word)) return null;
  const ops = ["delete", "swap", "insert", "substitute"];
  const start = Math.floor(rng() * ops.length);
  for (let offset = 0; offset < ops.length; offset += 1) {
    const op = ops[(start + offset) % ops.length];
    let candidate = null;
    if (op === "delete") {
      const idx = Math.floor(rng() * word.length);
      candidate = word.slice(0, idx) + word.slice(idx + 1);
    } else if (op === "swap") {
      const pairs = [];
      for (let i = 0; i < word.length - 1; i += 1) {
        if (word[i] !== word[i + 1]) pairs.push(i);
      }
      if (pairs.length > 0) {
        const i = pairs[Math.floor(rng() * pairs.length)];
        candidate = word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
      }
    } else if (op === "insert") {
      const idx = Math.floor(rng() * (word.length + 1));
      const vowel = VOWELS[Math.floor(rng() * VOWELS.length)];
      candidate = word.slice(0, idx) + vowel + word.slice(idx);
    } else if (op === "substitute") {
      const idx = Math.floor(rng() * word.length);
      const orig = word[idx];
      let pick = ALPHABET[Math.floor(rng() * (ALPHABET.length - 1))];
      if (pick >= orig) pick = ALPHABET[ALPHABET.indexOf(pick) + 1];
      candidate = word.slice(0, idx) + pick + word.slice(idx + 1);
    }
    if (candidate && candidate !== word && candidate.length >= 4 && osaDistance(word, candidate, 2) === 1) {
      return candidate;
    }
  }
  return null;
}

function pageOfNode(nodeId, graph) {
  let cur = graph.nodeById.get(nodeId);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.isPage) return cur;
    cur = cur.parent !== null ? graph.nodeById.get(cur.parent) : undefined;
  }
  return null;
}

function wordsInSubtree(targetId, graph, maxLevels) {
  const found = new Set();
  const seen = new Set([targetId]);
  const queue = [targetId, 0];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const depth = queue[head++];
    const words = graph.wordsById.get(id) || [];
    for (let i = 0; i < words.length; i += 1) found.add(words[i]);
    if (depth >= maxLevels) continue;
    const kids = graph.children.get(id);
    if (!kids) continue;
    for (let i = 0; i < kids.length; i += 1) {
      if (!seen.has(kids[i])) {
        seen.add(kids[i]);
        queue.push(kids[i], depth + 1);
      }
    }
  }
  return found;
}

function collectBlocksWithinDepth(rootId, graph, maxDepth) {
  const { children, codeBlocks, eligibleWordsById } = graph;
  const blocks = [];
  const seen = new Set([rootId]);
  const queue = [rootId, 0];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const depth = queue[head++];
    if (depth > 0 && !codeBlocks.has(id) && (eligibleWordsById.get(id)?.length || 0) > 0) {
      blocks.push(id);
    }
    if (depth >= maxDepth) continue;
    const kids = children.get(id);
    if (!kids) continue;
    for (let i = 0; i < kids.length; i += 1) {
      if (!seen.has(kids[i])) {
        seen.add(kids[i]);
        queue.push(kids[i], depth + 1);
      }
    }
  }
  return blocks;
}

export function generateScenarioQueries(
  snapshot,
  scenario,
  { count = 200, seed = 3, maxLevels = 4, tzOffsetMinutes = undefined } = {},
) {
  if (!SCENARIO_NAMES.includes(scenario)) {
    throw new Error(`Unknown scenario: ${scenario}`);
  }
  const rng = createRng(seed);

  if (scenario === "precise") {
    return generateQueries(snapshot, {
      count,
      seed,
      maxLevels,
      maxDfRatio: 0.01,
      kValues: [3],
    }).map((item) => ({ ...item, scenario, acceptUids: [item.targetUid] }));
  }

  if (scenario === "gist") {
    return generateQueries(snapshot, {
      count,
      seed,
      maxLevels,
      minDfRatio: 0.001,
      maxDfRatio: 0.05,
      kValues: [3],
    }).map((item) => ({ ...item, scenario, acceptUids: [item.targetUid] }));
  }

  if (scenario === "form") {
    const base = generateQueries(snapshot, {
      count: count * 2,
      seed,
      maxLevels,
      maxDfRatio: 0.01,
      kValues: [3],
    });
    const out = [];
    for (const item of base) {
      if (out.length >= count) break;
      const candidates = [];
      for (let i = 0; i < item.words.length; i += 1) {
        if (PLAIN_ALPHA_RE.test(item.words[i]) && item.words[i].length >= 4) candidates.push(i);
      }
      if (candidates.length === 0) continue;
      const idx = candidates[Math.floor(rng() * candidates.length)];
      const originalWord = item.words[idx];
      const mutatedWord = mutateWordForm(originalWord, rng);
      if (!mutatedWord || mutatedWord === originalWord) continue;
      const nextWords = [...item.words];
      nextWords[idx] = mutatedWord;
      out.push({
        ...item,
        scenario,
        words: nextWords,
        query: nextWords.join(" "),
        originalWord,
        mutatedWord,
        acceptUids: [item.targetUid],
      });
    }
    return out;
  }

  if (scenario === "typo") {
    const graph = buildSnapshotGraph(snapshot, { maxDfRatio: 0.01 });
    const base = generateQueries(snapshot, {
      count: count * 2,
      seed,
      maxLevels,
      maxDfRatio: 0.01,
      kValues: [3],
    });
    const out = [];
    for (const item of base) {
      if (out.length >= count) break;
      const candidates = [];
      for (let i = 0; i < item.words.length; i += 1) {
        if (PLAIN_ALPHA_RE.test(item.words[i]) && item.words[i].length >= 5) candidates.push(i);
      }
      if (candidates.length === 0) continue;
      const idx = candidates[Math.floor(rng() * candidates.length)];
      const originalWord = item.words[idx];
      let mutatedWord = null;
      for (let tries = 0; tries < 8; tries += 1) {
        const cand = mutateTypo(originalWord, rng);
        if (cand && !graph.df.has(cand)) {
          mutatedWord = cand;
          break;
        }
        if (cand && !mutatedWord) mutatedWord = cand;
      }
      if (!mutatedWord || mutatedWord === originalWord) continue;
      const nextWords = [...item.words];
      nextWords[idx] = mutatedWord;
      out.push({
        ...item,
        scenario,
        words: nextWords,
        query: nextWords.join(" "),
        originalWord,
        mutatedWord,
        acceptUids: [item.targetUid],
      });
    }
    return out;
  }

  if (scenario === "intrusion") {
    const graph = buildSnapshotGraph(snapshot, { maxDfRatio: 0.01 });
    const base = generateQueries(snapshot, {
      count: count * 2,
      seed,
      maxLevels,
      maxDfRatio: 0.01,
      kValues: [3],
    });
    const nonPageBlocks = [];
    const pageIdByNode = new Map();
    for (const node of graph.nodeById.values()) {
      const page = pageOfNode(node.id, graph);
      pageIdByNode.set(node.id, page ? page.id : null);
      if (!node.isPage && !graph.codeBlocks.has(node.id) && (graph.eligibleWordsById.get(node.id)?.length || 0) > 0) {
        nonPageBlocks.push(node.id);
      }
    }
    const out = [];
    for (const item of base) {
      if (out.length >= count) break;
      const targetPageId = pageIdByNode.get(item.targetId);
      const localWords = wordsInSubtree(item.targetId, graph, maxLevels);
      const existing = new Set(item.words);
      let intrusionWord = null;
      for (let attempt = 0; attempt < 40 && nonPageBlocks.length > 0; attempt += 1) {
        const donorId = nonPageBlocks[Math.floor(rng() * nonPageBlocks.length)];
        if (donorId === item.targetId) continue;
        if (targetPageId !== null && pageIdByNode.get(donorId) === targetPageId) continue;
        const donorWords = graph.eligibleWordsById.get(donorId) || [];
        const usable = donorWords.filter((w) => !localWords.has(w) && !existing.has(w));
        if (usable.length > 0) {
          intrusionWord = usable[Math.floor(rng() * usable.length)];
          break;
        }
      }
      if (!intrusionWord) continue;
      const idx = Math.floor(rng() * item.words.length);
      const replacedWord = item.words[idx];
      const nextWords = [...item.words];
      nextWords[idx] = intrusionWord;
      out.push({
        ...item,
        scenario,
        words: nextWords,
        query: nextWords.join(" "),
        replacedWord,
        intrusionWord,
        acceptUids: [item.targetUid],
      });
    }
    return out;
  }

  if (scenario === "related") {
    // related: one of the three words replaced by a word from a block on another page
    // that contains one of the true words and that does not occur in the target's branch.
    const maxDfRatio = Math.max(0.01, 3 / Math.max(1, snapshot.nodes.length));
    const graph = buildSnapshotGraph(snapshot, { maxDfRatio });
    const base = generateQueries(snapshot, {
      count: count * 4,
      seed,
      maxLevels,
      maxDfRatio,
      kValues: [3],
    });
    const pageIdByNode = new Map();
    const blocksByWord = new Map();
    for (const node of graph.nodeById.values()) {
      const page = pageOfNode(node.id, graph);
      pageIdByNode.set(node.id, page ? page.id : null);
      if (node.isPage || graph.codeBlocks.has(node.id)) continue;
      const ws = graph.wordsById.get(node.id) || [];
      for (let i = 0; i < ws.length; i += 1) {
        let list = blocksByWord.get(ws[i]);
        if (!list) {
          list = [];
          blocksByWord.set(ws[i], list);
        }
        list.push(node.id);
      }
    }

    const out = [];
    const seenKeys = new Set();
    for (const item of base) {
      if (out.length >= count) break;
      const targetPageId = pageIdByNode.get(item.targetId);
      const branchWords = wordsInSubtree(item.targetId, graph, Number.POSITIVE_INFINITY);
      const existing = new Set(item.words);
      const candidates = [];
      for (let anchorIdx = 0; anchorIdx < item.words.length; anchorIdx += 1) {
        const anchorWord = item.words[anchorIdx];
        const donors = blocksByWord.get(anchorWord) || [];
        for (let d = 0; d < donors.length; d += 1) {
          const donorId = donors[d];
          if (donorId === item.targetId) continue;
          if (targetPageId !== null && pageIdByNode.get(donorId) === targetPageId) continue;
          const eligible = (graph.eligibleWordsById.get(donorId) || []).filter(
            (w) => !branchWords.has(w) && !existing.has(w),
          );
          const usable = eligible.length > 0
            ? eligible
            : (graph.wordsById.get(donorId) || []).filter((w) => !branchWords.has(w) && !existing.has(w));
          if (usable.length > 0) {
            candidates.push({ anchorIdx, anchorWord, usable });
          }
        }
      }
      if (candidates.length === 0) continue;

      const pick = candidates[Math.floor(rng() * candidates.length)];
      const relatedWord = pick.usable[Math.floor(rng() * pick.usable.length)];
      const otherIndexes = item.words.map((_, i) => i).filter((i) => i !== pick.anchorIdx);
      const replaceIdx = otherIndexes[Math.floor(rng() * otherIndexes.length)];
      const replacedWord = item.words[replaceIdx];
      const nextWords = [...item.words];
      nextWords[replaceIdx] = relatedWord;

      const dedupeKey = `${item.targetId}|${[...nextWords].sort().join("\0")}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      out.push({
        ...item,
        scenario,
        words: nextWords,
        query: nextWords.join(" "),
        replacedWord,
        intrusionWord: relatedWord,
        relatedWord,
        anchorWord: pick.anchorWord,
        acceptUids: [item.targetUid],
      });
    }
    return out;
  }

  if (scenario === "title") {
    // title: 2 words plus one word of 4+ letters from the target's page title; the page or the target counts.
    const graph = buildSnapshotGraph(snapshot, { maxDfRatio: 0.01 });
    const base = generateQueries(snapshot, {
      count: count * 3,
      seed,
      maxLevels,
      maxDfRatio: 0.01,
      kValues: [2],
    });
    const out = [];
    const seenKeys = new Set();
    for (const item of base) {
      if (out.length >= count) break;
      const page = pageOfNode(item.targetId, graph);
      if (!page || !page.uid) continue;
      const titleWords = extractWords(page.text).filter((w) => w.length >= 4 && !item.words.includes(w));
      if (titleWords.length === 0) continue;
      const titleWord = titleWords[Math.floor(rng() * titleWords.length)];
      const nextWords = [...item.words, titleWord];
      const key = `${item.targetId}|${[...nextWords].sort().join("\0")}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const acceptUids = page.uid === item.targetUid ? [item.targetUid] : [item.targetUid, page.uid];
      out.push({
        ...item,
        scenario,
        k: 3,
        words: nextWords,
        query: nextWords.join(" "),
        titleWord,
        pageUid: page.uid,
        acceptUids,
      });
    }
    return out;
  }

  if (scenario === "link") {
    // link: a block B that links [[P]] (P not a daily page, <= 200 linking blocks, P has content);
    // one word from B, two from P's blocks within 2 levels.
    const graph = buildSnapshotGraph(snapshot, { maxDfRatio: 0.01 });
    const linkingBlocksByPage = new Map();
    for (const node of graph.nodeById.values()) {
      if (node.isPage || node.refs.length === 0) continue;
      const seenTargets = new Set();
      for (let i = 0; i < node.refs.length; i += 1) {
        const targetId = node.refs[i];
        if (seenTargets.has(targetId)) continue;
        seenTargets.add(targetId);
        const target = graph.nodeById.get(targetId);
        if (!target || !target.isPage) continue;
        let list = linkingBlocksByPage.get(targetId);
        if (!list) {
          list = [];
          linkingBlocksByPage.set(targetId, list);
        }
        list.push(node.id);
      }
    }

    const pairs = [];
    const blockSubtreeWordsCache = new Map();
    const getBlockSubtreeWords = (blockId) => {
      let set = blockSubtreeWordsCache.get(blockId);
      if (!set) {
        set = wordsInSubtree(blockId, graph, maxLevels);
        blockSubtreeWordsCache.set(blockId, set);
      }
      return set;
    };

    for (const [pageId, linkingBlocks] of linkingBlocksByPage) {
      if (linkingBlocks.length === 0 || linkingBlocks.length > LINK_SCENARIO_MAX_FAN_IN) continue;
      const page = graph.nodeById.get(pageId);
      if (!page || isDailyPageTitle(page.text)) continue;
      const directKids = graph.children.get(pageId);
      if (!directKids || directKids.length === 0) continue;

      const pBlocks = collectBlocksWithinDepth(pageId, graph, 2);
      if (pBlocks.length === 0) continue;
      const pEligibleUnion = new Set();
      for (let i = 0; i < pBlocks.length; i += 1) {
        const ws = graph.eligibleWordsById.get(pBlocks[i]) || [];
        for (let j = 0; j < ws.length; j += 1) pEligibleUnion.add(ws[j]);
      }
      if (pEligibleUnion.size < 2) continue;

      const pSubtreeWords = wordsInSubtree(pageId, graph, 2);
      for (let i = 0; i < linkingBlocks.length; i += 1) {
        const blockId = linkingBlocks[i];
        const block = graph.nodeById.get(blockId);
        if (!block || block.isPage || graph.codeBlocks.has(blockId) || !block.uid) continue;
        const bWords = (graph.eligibleWordsById.get(blockId) || []).filter((w) => !pSubtreeWords.has(w));
        if (bWords.length === 0) continue;
        pairs.push({ blockId, pageId, bWords, pBlocks });
      }
    }

    if (pairs.length === 0 || count <= 0) return [];

    const out = [];
    const seenKeys = new Set();
    const maxAttempts = Math.max(count * 40, 2000);
    for (let attempt = 0; attempt < maxAttempts && out.length < count; attempt += 1) {
      const pair = pairs[Math.floor(rng() * pairs.length)];
      const bSubtreeWords = getBlockSubtreeWords(pair.blockId);
      const wB = sampleWeightedWord(pair.bWords, new Set(), graph.df, graph.nodeCount, rng);
      if (!wB) continue;

      const excludedForP = new Set([wB, ...bSubtreeWords]);
      let pBlock1 = null;
      let pBlock2 = null;
      let wP1 = null;
      let wP2 = null;

      if (pair.pBlocks.length >= 2) {
        const [b1, b2] = sampleDistinct(pair.pBlocks, 2, rng);
        wP1 = sampleWeightedWord(graph.eligibleWordsById.get(b1) || [], excludedForP, graph.df, graph.nodeCount, rng);
        if (wP1) {
          excludedForP.add(wP1);
          wP2 = sampleWeightedWord(graph.eligibleWordsById.get(b2) || [], excludedForP, graph.df, graph.nodeCount, rng);
          if (wP2) {
            pBlock1 = b1;
            pBlock2 = b2;
          }
        }
      }
      if (!wP2) {
        const bOnly = pair.pBlocks[Math.floor(rng() * pair.pBlocks.length)];
        const singleExcl = new Set([wB, ...bSubtreeWords]);
        const ws = graph.eligibleWordsById.get(bOnly) || [];
        wP1 = sampleWeightedWord(ws, singleExcl, graph.df, graph.nodeCount, rng);
        if (wP1) {
          singleExcl.add(wP1);
          wP2 = sampleWeightedWord(ws, singleExcl, graph.df, graph.nodeCount, rng);
          if (wP2) {
            pBlock1 = bOnly;
            pBlock2 = bOnly;
          }
        }
      }
      if (!wP1 || !wP2) continue;

      const words = [wB, wP1, wP2];
      const key = `${pair.blockId}|${pair.pageId}|${[...words].sort().join("\0")}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const block = graph.nodeById.get(pair.blockId);
      const page = graph.nodeById.get(pair.pageId);
      out.push({
        targetId: block.id,
        targetUid: block.uid,
        linkedPageId: page.id,
        linkedPageUid: page.uid,
        k: 3,
        blockIds: [block.id, pBlock1, pBlock2],
        words,
        query: words.join(" "),
        scenario,
        acceptUids: [block.uid],
      });
    }
    return out;
  }

  // gist-date: gist queries with during: the target's month.
  const graph = buildSnapshotGraph(snapshot, { minDfRatio: 0.001, maxDfRatio: 0.05 });
  const base = generateQueries(snapshot, {
    count: count * 2,
    seed,
    maxLevels,
    minDfRatio: 0.001,
    maxDfRatio: 0.05,
    kValues: [3],
  });
  const out = [];
  for (const item of base) {
    if (out.length >= count) break;
    let newestTime = 0;
    for (let i = 0; i < item.blockIds.length; i += 1) {
      const t = graph.nodeById.get(item.blockIds[i])?.time || 0;
      if (t > newestTime) newestTime = t;
    }
    if (newestTime <= 0) {
      newestTime = graph.nodeById.get(item.targetId)?.time || 0;
    }
    let during = null;
    if (newestTime > 0) {
      during = localMonthForMs(newestTime, tzOffsetMinutes);
    } else {
      const page = pageOfNode(item.targetId, graph);
      const daily = page ? parseDailyPageTitle(page.text) : null;
      if (daily) {
        during = `${String(daily.year).padStart(4, "0")}-${String(daily.month).padStart(2, "0")}`;
      }
    }
    if (!during) continue;
    out.push({
      ...item,
      scenario,
      during,
      query: `${item.query} during:${during}`,
      acceptUids: [item.targetUid],
    });
  }
  return out;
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

async function findTargetRank(
  searchResponse,
  targetUidOrList,
  { includeGroups = false, includeClosest = true, includeLikely = false } = {},
) {
  if (!searchResponse || searchResponse.cancelled) {
    return null;
  }

  const accepted = Array.isArray(targetUidOrList) ? new Set(targetUidOrList) : new Set([targetUidOrList]);
  let offset = 0;

  if (includeLikely && Array.isArray(searchResponse.likely)) {
    for (let i = 0; i < searchResponse.likely.length; i += 1) {
      if (accepted.has(searchResponse.likely[i].uid)) return offset + i + 1;
    }
    offset += searchResponse.likely.length;
  }

  if (!includeClosest && searchResponse.closest) {
    return null;
  }

  let batch = searchResponse.results || [];
  let hasMore = Boolean(searchResponse.hasMore);

  while (true) {
    for (let i = 0; i < batch.length; i += 1) {
      if (accepted.has(batch[i].uid)) return offset + i + 1;
    }
    offset += batch.length;
    if (!hasMore || typeof searchResponse.loadMore !== "function") {
      break;
    }
    const next = await searchResponse.loadMore(200);
    if (!next || next.cancelled || !next.results || next.results.length === 0) {
      break;
    }
    batch = next.results;
    hasMore = Boolean(next.hasMore);
  }

  if (includeGroups && Array.isArray(searchResponse.groups)) {
    for (let g = 0; g < searchResponse.groups.length; g += 1) {
      const rows = searchResponse.groups[g]?.results || [];
      for (let i = 0; i < rows.length; i += 1) {
        if (accepted.has(rows[i].uid)) return offset + i + 1;
      }
      offset += rows.length;
    }
  }

  return null;
}

function subtreeAcceptUids(snapshot, targetUid, maxDepth = 4) {
  const byId = new Map();
  const children = new Map();
  let targetId = null;
  for (let i = 0; i < snapshot.nodes.length; i += 1) {
    const n = snapshot.nodes[i];
    if (!n || typeof n.id !== "number") continue;
    byId.set(n.id, n);
    if (n.uid === targetUid) targetId = n.id;
    if (n.parent !== null && n.parent !== undefined) {
      let kids = children.get(n.parent);
      if (!kids) {
        kids = [];
        children.set(n.parent, kids);
      }
      kids.push(n.id);
    }
  }
  const accept = [targetUid];
  if (targetId === null) return accept;
  const seen = new Set([targetId]);
  const queue = [[targetId, 0]];
  let head = 0;
  while (head < queue.length) {
    const [cur, depth] = queue[head++];
    if (depth >= maxDepth) continue;
    const kids = children.get(cur);
    if (!kids) continue;
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i];
      if (seen.has(kid)) continue;
      seen.add(kid);
      const node = byId.get(kid);
      if (node?.uid) accept.push(node.uid);
      queue.push([kid, depth + 1]);
    }
  }
  return accept;
}

export async function evaluateScenarios(
  snapshot,
  {
    scenarios = SCENARIO_NAMES,
    queries = 200,
    seed = 3,
    maxLevels = 4,
    limit = 50,
    tzOffsetMinutes = undefined,
    paraphraseQueries = null,
    paraphraseSubtreeDepth = 4,
  } = {},
) {
  const adapter = createSnapshotAdapter(snapshot);
  const session = createSearchSession({
    adapter,
    tzOffsetMinutes,
    yieldTurn: () => Promise.resolve(),
    indexTtlMs: Number.POSITIVE_INFINITY,
    termTtlMs: Number.POSITIVE_INFINITY,
  });

  // Warm up index outside query latency measurement.
  await session.search("__strata_eval_warmup__", {
    maxLevels,
    limit: 1,
    autocorrect: false,
  });

  const scenarioResults = [];
  for (let s = 0; s < scenarios.length; s += 1) {
    const name = scenarios[s];
    let querySet;
    if (name === "paraphrase") {
      if (!Array.isArray(paraphraseQueries)) {
        throw new Error('Scenario "paraphrase" requires paraphraseQueries (pass --paraphrase <file>).');
      }
      querySet = paraphraseQueries.map((item) => ({
        targetId: null,
        targetUid: item.targetUid,
        k: 0,
        query: item.query,
        scenario: "paraphrase",
        acceptUids: subtreeAcceptUids(snapshot, item.targetUid, paraphraseSubtreeDepth),
      }));
    } else {
      const scenarioSeed = seed * 1009 + SCENARIO_NAMES.indexOf(name) * 37;
      querySet = generateScenarioQueries(snapshot, name, {
        count: queries,
        seed: scenarioSeed,
        maxLevels,
        tzOffsetMinutes,
      });
    }
    const includeNearSide = name === "intrusion" || name === "related" || name === "title" || name === "paraphrase";
    const tracksOddWord = name === "intrusion" || name === "related";
    const outcomes = [];
    let oddIdentified = 0;
    for (let i = 0; i < querySet.length; i += 1) {
      const item = querySet[i];
      const start = performance.now();
      const response = await session.search(item.query, {
        maxLevels,
        limit,
        autocorrect: true,
      });
      const latencyMs = performance.now() - start;
      const rank = await findTargetRank(response, item.acceptUids || item.targetUid, {
        includeGroups: includeNearSide,
        includeLikely: includeNearSide,
      });
      if (tracksOddWord && response?.oddWord?.term === item.intrusionWord) {
        oddIdentified += 1;
      }
      outcomes.push({
        k: item.k,
        targetId: item.targetId,
        targetUid: item.targetUid,
        rank,
        latencyMs,
      });
    }
    scenarioResults.push({
      name,
      metrics: computeMetrics(outcomes),
      ...(tracksOddWord
        ? {
          oddWordIdentified: {
            identified: oddIdentified,
            total: querySet.length,
            rate: querySet.length > 0 ? oddIdentified / querySet.length : 0,
          },
        }
        : {}),
    });
  }

  return {
    snapshot: {
      graph: typeof snapshot.graph === "string" ? snapshot.graph : null,
      nodes: snapshot.nodes.length,
    },
    config: {
      queriesRequested: queries,
      seed,
      levels: maxLevels,
      scenarios: [...scenarios],
    },
    scenarios: scenarioResults,
  };
}

export function formatScenarioTable(report) {
  const lines = [];
  const graphLabel = report.snapshot.graph ? `${report.snapshot.graph} ` : "";
  lines.push(
    `Strata recall scenarios: ${graphLabel}(${report.snapshot.nodes} nodes) · queries=${report.config.queriesRequested} · seed=${report.config.seed} · levels=${report.config.levels}`,
  );
  lines.push("");

  const headers = ["Scenario", "N", "S@1", "S@10", "MRR", "Med ms"];
  const rows = report.scenarios.map(({ name, metrics: m }) => [
    name,
    String(m.count),
    formatPct(m.successAt1),
    formatPct(m.successAt10),
    m.mrr.toFixed(4),
    m.medianLatencyMs.toFixed(2),
  ]);

  const widths = headers.map((h, col) => Math.max(h.length, ...rows.map((r) => r[col].length)));
  const formatRow = (cols) => cols
    .map((cell, idx) => (idx === 0 ? padRight(cell, widths[idx]) : padLeft(cell, widths[idx])))
    .join("  ");

  lines.push(formatRow(headers));
  lines.push(widths.map((w) => "-".repeat(w)).join("  "));
  for (let i = 0; i < rows.length; i += 1) {
    lines.push(formatRow(rows[i]));
  }

  const oddEntries = report.scenarios.filter((s) => s.oddWordIdentified);
  if (oddEntries.length > 0) {
    const parts = oddEntries.map(
      ({ name, oddWordIdentified: o }) => `${name} ${formatPct(o.rate)} (${o.identified}/${o.total})`,
    );
    lines.push("");
    lines.push(`odd word identified: ${parts.join(" · ")}`);
  }

  return `${lines.join("\n")}\n`;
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
      const rank = await findTargetRank(response, item.targetUid, { includeClosest: false });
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
    scenarios: null,
    paraphrase: null,
    queries: null,
    seed: null,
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
    } else if (arg === "--scenarios") {
      opts.scenarios = (argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg.startsWith("--scenarios=")) {
      opts.scenarios = arg.slice("--scenarios=".length).split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "--paraphrase") {
      opts.paraphrase = argv[++i] ?? null;
    } else if (arg.startsWith("--paraphrase=")) {
      opts.paraphrase = arg.slice("--paraphrase=".length);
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

  if (opts.scenarios !== null) {
    if (opts.scenarios.length === 0) {
      throw new Error("Invalid --scenarios value: must name at least one scenario");
    }
    for (const name of opts.scenarios) {
      if (name === "paraphrase") {
        if (!opts.paraphrase) {
          throw new Error('Scenario "paraphrase" requires --paraphrase <file>');
        }
        continue;
      }
      if (!SCENARIO_NAMES.includes(name)) {
        throw new Error(`Unknown scenario: ${name}`);
      }
    }
  }

  if (opts.queries === null) opts.queries = opts.scenarios ? 200 : 500;
  if (opts.seed === null) opts.seed = opts.scenarios ? 3 : 1;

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
      "Usage: node scripts/eval/run.mjs --snapshot <file> [--scenarios precise,gist,form,typo,intrusion,related,title,link,gist-date] [--queries 200] [--seed 3] [--levels 4] [--delete] [--json]",
      "",
      "Runs known-item ranking evaluation or recall scenarios against an exported Roam graph snapshot.",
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
    if (opts.scenarios) {
      let paraphraseQueries = null;
      if (opts.scenarios.includes("paraphrase")) {
        const rawParaphrase = await readFile(resolve(opts.paraphrase), "utf8");
        const parsed = JSON.parse(rawParaphrase);
        paraphraseQueries = Array.isArray(parsed) ? parsed : (parsed?.queries || parsed?.items || []);
      }
      const report = await evaluateScenarios(snapshot, {
        scenarios: opts.scenarios,
        queries: opts.queries,
        seed: opts.seed,
        maxLevels: opts.levels,
        paraphraseQueries,
      });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(formatScenarioTable(report));
      }
    } else {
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
