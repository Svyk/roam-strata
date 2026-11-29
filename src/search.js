import { rank } from "./engine.js";
import { parseQuery } from "./query.js";
import { buildPath, mergeEvidence } from "./view.js";

export const DEFAULT_INDEX_TTL_MS = 60_000;
export const DEFAULT_TERM_TTL_MS = 30_000;
export const DEFAULT_PAGE_SIZE = 50;

function defaultYield() {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

function collectIdsForSlice(slice, parents) {
  const ids = new Set();
  for (const item of slice) {
    ids.add(item.id);
    for (let i = 0; i < item.evidence.length; i += 1) {
      if (item.marks[i] > 0) ids.add(item.evidence[i]);
    }
    const seen = new Set([item.id]);
    let parent = parents.get(item.id);
    while (parent !== undefined && !seen.has(parent)) {
      seen.add(parent);
      ids.add(parent);
      parent = parents.get(parent);
    }
  }
  return [...ids];
}

export function mergeNearMissRuns(runs) {
  const mergedById = new Map();
  for (const { dropIndex, without, terms, results } of runs) {
    for (const item of results) {
      const prev = mergedById.get(item.id);
      if (
        !prev
        || item.units > prev.units
        || (item.units === prev.units && dropIndex < prev.dropIndex)
      ) {
        mergedById.set(item.id, {
          ...item,
          without,
          dropIndex,
          terms,
        });
      }
    }
  }
  return [...mergedById.values()].sort(
    (a, b) => (b.units - a.units) || (b.id - a.id),
  );
}

function buildViewModels(slice, terms, parents, nodeById) {
  const parentOf = (id) => parents.get(id);
  const models = [];

  for (const item of slice) {
    const node = nodeById.get(item.id);
    if (!node || !node.uid) continue;
    const path = buildPath(item.id, parentOf, nodeById);
    const itemTerms = item.terms || terms;
    const evidence = mergeEvidence(item, itemTerms, nodeById);
    models.push({
      uid: node.uid,
      isPage: Boolean(node.isPage),
      pageTitle: node.pageTitle || (path[0]?.text ?? ""),
      pageUid: node.pageUid || (path[0]?.uid ?? ""),
      text: node.text,
      path,
      points: item.points,
      marks: item.marks,
      evidence,
      without: item.without ?? null,
    });
  }

  return models;
}

export function createSearchSession({
  adapter,
  now = () => Date.now(),
  yieldTurn = defaultYield,
  indexTtlMs = DEFAULT_INDEX_TTL_MS,
  termTtlMs = DEFAULT_TERM_TTL_MS,
  pageSize = DEFAULT_PAGE_SIZE,
  isWindowOpen = () => false,
}) {
  if (!adapter) throw new TypeError("A search data adapter is required");

  let indexCache = null;
  const termCache = new Map();
  let activeRunId = 0;
  let cacheEpoch = 0;
  let activeStandalone = 0;

  async function loadIndex(forceRebuild) {
    if (!forceRebuild && indexCache && now() - indexCache.builtAt < indexTtlMs) {
      return { index: indexCache, rebuilt: false };
    }
    const buildEpoch = cacheEpoch;
    const built = await adapter.buildIndex();
    const builtIndex = {
      parents: built.parents,
      referrers: built.referrers || new Map(),
      codeBlocks: built.codeBlocks,
      knownRoots: new Set(),
      builtAt: now(),
    };
    if (buildEpoch === cacheEpoch) {
      indexCache = builtIndex;
    }
    return { index: builtIndex, rebuilt: true };
  }

  async function scanWithCache(term, isCancelled) {
    const cached = termCache.get(term);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      return cached;
    }
    const scanEpoch = cacheEpoch;
    const scanned = await adapter.scanTerm(term);
    if (isCancelled()) return null;
    const entry = {
      blocks: scanned.blocks || [],
      pages: scanned.pages || [],
      fetchedAt: now(),
    };
    if (scanEpoch === cacheEpoch) {
      termCache.set(term, entry);
    }
    await yieldTurn();
    return entry;
  }

  function findUnknownMissingParents(scans, index) {
    const missing = [];
    for (const scan of scans) {
      for (let i = 0; i < scan.blocks.length; i += 1) {
        const id = scan.blocks[i];
        if (!index.parents.has(id) && !index.knownRoots.has(id)) {
          missing.push(id);
        }
      }
    }
    return missing;
  }

  return {
    cancel() {
      activeRunId += 1;
    },

    clearAllCaches() {
      activeRunId += 1;
      cacheEpoch += 1;
      termCache.clear();
      indexCache = null;
    },

    async search(queryText, options = {}) {
      const {
        maxLevels = 4,
        searchCode = false,
        followRefs = true,
        limit = pageSize,
        standalone = false,
        isCancelled: externalCancelled = null,
      } = options;

      let myRunId = null;
      if (!standalone) {
        activeRunId += 1;
        myRunId = activeRunId;
      }
      const isCancelled = () => (
        (myRunId !== null && myRunId !== activeRunId)
        || (typeof externalCancelled === "function" && Boolean(externalCancelled()))
      );

      if (standalone) activeStandalone += 1;

      try {
        const parsed = parseQuery(queryText);
        if (parsed.include.length === 0) {
          return {
            cancelled: false,
            query: parsed,
            levels: maxLevels,
            total: 0,
            closest: false,
            missing: [],
            missingTerms: [],
            results: [],
            hasMore: false,
            loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 0 }),
          };
        }

        let rebuiltInCall = false;
        let index;
        let includeScans;
        let excludeScans;

        while (true) {
          const loaded = await loadIndex(rebuiltInCall);
          index = loaded.index;
          if (loaded.rebuilt) rebuiltInCall = true;
          if (isCancelled()) return { cancelled: true };
          if (loaded.rebuilt) {
            await yieldTurn();
            if (isCancelled()) return { cancelled: true };
          }

          includeScans = [];
          for (const term of parsed.include) {
            const scan = await scanWithCache(term, isCancelled);
            if (isCancelled() || !scan) return { cancelled: true };
            includeScans.push(scan);
          }

          excludeScans = [];
          for (const term of parsed.exclude) {
            const scan = await scanWithCache(term, isCancelled);
            if (isCancelled() || !scan) return { cancelled: true };
            excludeScans.push(scan);
          }

          const allScans = [...includeScans, ...excludeScans];
          const unknownMissing = findUnknownMissingParents(allScans, index);
          if (unknownMissing.length > 0) {
            if (!rebuiltInCall) {
              rebuiltInCall = true;
              termCache.clear();
              await yieldTurn();
              if (isCancelled()) return { cancelled: true };
              continue;
            }
            for (const id of unknownMissing) {
              index.knownRoots.add(id);
            }
          }
          break;
        }

        const parentOf = (id) => index.parents.get(id);
        const referrers = followRefs ? index.referrers : null;
        const parentsOf = (id) => {
          const real = index.parents.get(id);
          const refs = referrers?.get(id);
          if (real === undefined) return refs && refs.length > 0 ? refs : [];
          if (!refs || refs.length === 0) return [real];
          return [real, ...refs];
        };

        const includeHits = includeScans.map((s) => [...s.blocks, ...s.pages]);
        const excludeHits = excludeScans.map((s) => [...s.blocks, ...s.pages]);
        const skip = searchCode ? null : index.codeBlocks;

        const ranked = rank({
          includeHits,
          excludeHits,
          parentsOf,
          parentOf,
          maxLevels,
          skip,
        });

        let activeResults = ranked.results;
        let isClosest = false;

        if (ranked.total === 0 && parsed.include.length >= 3 && ranked.missing.length <= 1) {
          const dropIndexes = ranked.missing.length === 1
            ? [ranked.missing[0]]
            : parsed.include.map((_, idx) => idx);

          const runs = [];
          for (const dropIdx of dropIndexes) {
            const subHits = includeHits.filter((_, idx) => idx !== dropIdx);
            const subTerms = parsed.include.filter((_, idx) => idx !== dropIdx);
            const subRanked = rank({
              includeHits: subHits,
              excludeHits,
              parentsOf,
              parentOf,
              maxLevels,
              skip,
            });
            runs.push({
              dropIndex: dropIdx,
              without: parsed.include[dropIdx],
              terms: subTerms,
              results: subRanked.results,
            });
          }

          const merged = mergeNearMissRuns(runs);
          if (merged.length > 0) {
            activeResults = merged;
            isClosest = true;
          }
        }

        const activeRawTotal = activeResults.length;
        let cursor = 0;
        let dropped = 0;
        let loadingMore = false;
        const parentsSnapshot = index.parents;

        async function pullBatch(targetCount) {
          const collected = [];
          while (collected.length < targetCount && cursor < activeResults.length) {
            const needed = targetCount - collected.length;
            const nextEnd = Math.min(activeResults.length, cursor + needed);
            const slice = activeResults.slice(cursor, nextEnd);
            const idsToPull = collectIdsForSlice(slice, parentsSnapshot);
            const nodeById = await adapter.pullNodes(idsToPull);
            if (isCancelled()) return { cancelled: true, results: [] };
            const models = buildViewModels(slice, parsed.include, parentsSnapshot, nodeById);
            dropped += slice.length - models.length;
            cursor = nextEnd;
            for (const m of models) collected.push(m);
          }
          return { cancelled: false, results: collected };
        }

        const firstBatch = await pullBatch(limit);
        if (firstBatch.cancelled || isCancelled()) return { cancelled: true };

        const loadMore = async (count = pageSize) => {
          if (isCancelled()) {
            return { cancelled: true, results: [], hasMore: false, total: activeRawTotal - dropped };
          }
          if (loadingMore) {
            return {
              cancelled: false,
              busy: true,
              results: [],
              hasMore: cursor < activeResults.length,
              total: activeRawTotal - dropped,
            };
          }
          if (cursor >= activeResults.length) {
            return { cancelled: false, results: [], hasMore: false, total: activeRawTotal - dropped };
          }
          loadingMore = true;
          try {
            const batch = await pullBatch(count);
            if (batch.cancelled || isCancelled()) {
              return { cancelled: true, results: [], hasMore: false, total: activeRawTotal - dropped };
            }
            return {
              cancelled: false,
              results: batch.results,
              hasMore: cursor < activeResults.length,
              total: activeRawTotal - dropped,
            };
          } finally {
            loadingMore = false;
          }
        };

        const resolvedTotal = activeRawTotal - dropped;

        return {
          cancelled: false,
          query: parsed,
          levels: maxLevels,
          total: resolvedTotal,
          closest: isClosest && resolvedTotal > 0,
          missing: ranked.missing,
          missingTerms: ranked.missing.map((i) => parsed.include[i]),
          results: firstBatch.results,
          hasMore: cursor < activeResults.length,
          loadMore,
        };
      } finally {
        if (standalone) {
          activeStandalone -= 1;
          if (activeStandalone === 0 && !isWindowOpen()) {
            cacheEpoch += 1;
            termCache.clear();
            indexCache = null;
          }
        }
      }
    },
  };
}
