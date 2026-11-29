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

function buildViewModels(slice, terms, parents, nodeById) {
  const parentOf = (id) => parents.get(id);
  const models = [];

  for (const item of slice) {
    const node = nodeById.get(item.id);
    if (!node) continue;
    const path = buildPath(item.id, parentOf, nodeById);
    const evidence = mergeEvidence(item, terms, nodeById);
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
}) {
  if (!adapter) throw new TypeError("A search data adapter is required");

  let indexCache = null;
  const termCache = new Map();
  let activeRunId = 0;

  async function loadIndex(forceRebuild) {
    if (!forceRebuild && indexCache && now() - indexCache.builtAt < indexTtlMs) {
      return { index: indexCache, rebuilt: false };
    }
    const built = await adapter.buildIndex();
    indexCache = {
      parents: built.parents,
      codeBlocks: built.codeBlocks,
      builtAt: now(),
    };
    return { index: indexCache, rebuilt: true };
  }

  async function scanWithCache(term, isCancelled) {
    const cached = termCache.get(term);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      return cached;
    }
    const scanned = await adapter.scanTerm(term);
    if (isCancelled()) return null;
    const entry = {
      blocks: scanned.blocks || [],
      pages: scanned.pages || [],
      fetchedAt: now(),
    };
    termCache.set(term, entry);
    await yieldTurn();
    return entry;
  }

  function hasMissingParent(scans, parents) {
    for (const scan of scans) {
      for (let i = 0; i < scan.blocks.length; i += 1) {
        if (!parents.has(scan.blocks[i])) return true;
      }
    }
    return false;
  }

  return {
    cancel() {
      activeRunId += 1;
    },

    clearTermCache() {
      termCache.clear();
    },

    clearAllCaches() {
      activeRunId += 1;
      termCache.clear();
      indexCache = null;
    },

    async search(queryText, options = {}) {
      const {
        maxLevels = 4,
        searchCode = false,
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

      const parsed = parseQuery(queryText);
      if (parsed.include.length === 0) {
        return {
          cancelled: false,
          query: parsed,
          levels: maxLevels,
          total: 0,
          missing: [],
          missingTerms: [],
          results: [],
          hasMore: false,
          loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        };
      }

      let rebuiltOnce = false;
      let index;
      let includeScans;
      let excludeScans;

      while (true) {
        const loaded = await loadIndex(rebuiltOnce);
        index = loaded.index;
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
        if (!rebuiltOnce && hasMissingParent(allScans, index.parents)) {
          rebuiltOnce = true;
          termCache.clear();
          await yieldTurn();
          if (isCancelled()) return { cancelled: true };
          continue;
        }
        break;
      }

      const parentOf = (id) => index.parents.get(id);
      const includeHits = includeScans.map((s) => [...s.blocks, ...s.pages]);
      const excludeHits = excludeScans.map((s) => [...s.blocks, ...s.pages]);
      const skip = searchCode ? null : index.codeBlocks;

      const ranked = rank({
        includeHits,
        excludeHits,
        parentOf,
        maxLevels,
        skip,
      });

      const firstCount = Math.min(limit, ranked.results.length);
      const firstSlice = ranked.results.slice(0, firstCount);
      let firstModels = [];
      if (firstSlice.length > 0) {
        const idsToPull = collectIdsForSlice(firstSlice, index.parents);
        const nodeById = await adapter.pullNodes(idsToPull);
        if (isCancelled()) return { cancelled: true };
        firstModels = buildViewModels(firstSlice, parsed.include, index.parents, nodeById);
      }

      let cursor = firstCount;
      const parentsSnapshot = index.parents;

      const loadMore = async (count = pageSize) => {
        if (isCancelled()) return { cancelled: true, results: [], hasMore: false };
        if (cursor >= ranked.results.length) {
          return { cancelled: false, results: [], hasMore: false };
        }
        const nextEnd = Math.min(ranked.results.length, cursor + count);
        const slice = ranked.results.slice(cursor, nextEnd);
        const idsToPull = collectIdsForSlice(slice, parentsSnapshot);
        const nodeById = await adapter.pullNodes(idsToPull);
        if (isCancelled()) return { cancelled: true, results: [], hasMore: false };
        cursor = nextEnd;
        return {
          cancelled: false,
          results: buildViewModels(slice, parsed.include, parentsSnapshot, nodeById),
          hasMore: cursor < ranked.results.length,
        };
      };

      return {
        cancelled: false,
        query: parsed,
        levels: maxLevels,
        total: ranked.total,
        missing: ranked.missing,
        missingTerms: ranked.missing.map((i) => parsed.include[i]),
        results: firstModels,
        hasMore: cursor < ranked.results.length,
        loadMore,
      };
    },
  };
}
