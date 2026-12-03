import {
  createComparator,
  createDepthCounter,
  DEFAULT_ORDER,
  findOddWord,
  LINK_FAN_IN,
  NEAR_FIRST_SURPRISE,
  rank,
  rowSurprise,
} from "./engine.js";
import { applySuggestions, buildSemanticQuery, isPatternTerm, parseQuery, termKey } from "./query.js";
import {
  bestSuggestion,
  bestTitleSuggestion,
  buildWordCounts,
  isSuggestibleWord,
} from "./suggest.js";
import {
  isDailyDateInWindow,
  isTimeInWindow,
  parseDailyPageTitle,
  resolveTimeWindow,
} from "./time.js";
import { buildScoreModel } from "./score.js";
import { buildPath, mergeEvidence } from "./view.js";

export { buildScoreModel, LINK_FAN_IN, NEAR_FIRST_SURPRISE };

export const DEFAULT_INDEX_TTL_MS = 60_000;
export const DEFAULT_TERM_TTL_MS = 30_000;
export const DEFAULT_WORD_COUNTS_TTL_MS = 60_000;
export const DEFAULT_PAGE_SIZE = 50;
export const DEFAULT_ROW_BUDGET = 150_000;
export const WEAK_POINTS = 50;
export const LEAD_LIMIT = 3;
export const GROUP_LIMIT = 5;
export const SINGLE_MISSING_GROUP_LIMIT = 25;
export const MEANING_K = 25;
export const MEANING_TOP_STRATA = 10;
export const MEANING_WEAK_TOP_NEAR = 5;
export const MEANING_WEAK_LIMIT = 5;

// §1.1 gate: weak when there are no Strata rows (zero results or closest-only)
// or the best Strata result across exact, word-forms and page-link parts scores < WEAK_POINTS.
export function isWeakForMeaning(response) {
  if (!response || response.closest) return true;
  if (!Array.isArray(response.results) || response.results.length === 0) return true;
  if (typeof response.bestPoints === "number") return response.bestPoints < WEAK_POINTS;
  if (response.weak) return true;
  let best = 0;
  for (let i = 0; i < response.results.length; i += 1) {
    const pts = response.results[i]?.points;
    if (typeof pts === "number" && pts > best) best = pts;
  }
  return best < WEAK_POINTS;
}

const WORD_START = /^[\p{L}\p{N}]/u;
const WORD_END = /[\p{L}\p{N}]$/u;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Best of 3 whole word, 2 word start, 1 inside a word, over every
// case-insensitive occurrence. A phrase is judged at its first and last character.
export function matchQuality(text, term) {
  const source = String(text ?? "");
  const isPattern = isPatternTerm(term);
  const needle = isPattern ? term.pattern : String(term ?? "");
  if (needle.length === 0 || source.length === 0) return 1;
  const startsWithWord = isPattern ? true : WORD_START.test(needle);
  const endsWithWord = isPattern ? true : WORD_END.test(needle);
  const re = new RegExp(isPattern ? needle : escapeRegExp(needle), "giu");
  let best = 1;
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const end = match.index + match[0].length;
    const insideBefore = startsWithWord && WORD_END.test(source.slice(Math.max(0, match.index - 2), match.index));
    const insideAfter = endsWithWord && WORD_START.test(source.slice(end, end + 2));
    const quality = insideBefore ? 1 : (insideAfter ? 2 : 3);
    if (quality > best) best = quality;
    if (best === 3) break;
    re.lastIndex = match.index + 1;
  }
  return best;
}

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

export function mergeNearMissRuns(runs, order = DEFAULT_ORDER) {
  const compare = createComparator(order);
  const mergedById = new Map();
  for (const { dropIndex, without, terms, results } of runs) {
    for (const item of results) {
      const prev = mergedById.get(item.id);
      if (!prev) {
        mergedById.set(item.id, { ...item, without, dropIndex, terms });
        continue;
      }
      const diff = compare(item, prev);
      if (diff < 0 || (diff === 0 && dropIndex < prev.dropIndex)) {
        mergedById.set(item.id, { ...item, without, dropIndex, terms });
      }
    }
  }
  return [...mergedById.values()].sort(compare);
}

function buildViewModels(slice, terms, parents, nodeById, labels = terms) {
  const parentOf = (id) => parents.get(id);
  const models = [];

  for (const item of slice) {
    const node = nodeById.get(item.id);
    if (!node || !node.uid) continue;
    const path = buildPath(item.id, parentOf, nodeById);
    const evTerms = item.subTerms || item.terms || terms;
    const evidence = mergeEvidence(item, evTerms, nodeById);
    const model = {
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
      score: buildScoreModel(item, labels),
    };
    if (item.likely) model.likely = true;
    if (item.wordForm) model.wordForm = true;
    if (item.linkOnly) model.viaPageLink = true;
    if (item.fullTerms) model.terms = item.fullTerms;
    else if (item.wordForm) model.terms = item.terms;
    models.push(model);
  }

  return models;
}

function emptyEntry() {
  return {
    blocks: [],
    blockTexts: [],
    blockTimes: [],
    pages: [],
    pageTexts: [],
    pageTimes: [],
    hasTexts: true,
  };
}

function entryRows(entry) {
  return entry.blocks.length + entry.pages.length;
}

function matcherFor(term) {
  if (isPatternTerm(term)) {
    const re = new RegExp(term.pattern, "i");
    return (text) => re.test(String(text ?? ""));
  }
  const lower = String(term).toLowerCase();
  return (text) => String(text ?? "").toLowerCase().includes(lower);
}

function filterEntry(source, term) {
  const test = matcherFor(term);
  const out = emptyEntry();
  for (let i = 0; i < source.blocks.length; i += 1) {
    if (!test(source.blockTexts[i])) continue;
    out.blocks.push(source.blocks[i]);
    out.blockTexts.push(source.blockTexts[i]);
    out.blockTimes.push(source.blockTimes[i]);
  }
  for (let i = 0; i < source.pages.length; i += 1) {
    if (!test(source.pageTexts[i])) continue;
    out.pages.push(source.pages[i]);
    out.pageTexts.push(source.pageTexts[i]);
    out.pageTimes.push(source.pageTimes[i]);
  }
  return out;
}

function normalizeScan(scanned) {
  const blocks = scanned.blocks || [];
  const pages = scanned.pages || [];
  const hasTexts = Array.isArray(scanned.blockTexts)
    && Array.isArray(scanned.pageTexts)
    && scanned.blockTexts.length === blocks.length
    && scanned.pageTexts.length === pages.length;
  const hasTimes = Array.isArray(scanned.blockTimes)
    && Array.isArray(scanned.pageTimes)
    && scanned.blockTimes.length === blocks.length
    && scanned.pageTimes.length === pages.length;
  return {
    blocks,
    blockTexts: hasTexts ? scanned.blockTexts : [],
    blockTimes: hasTimes ? scanned.blockTimes : new Array(blocks.length).fill(0),
    pages,
    pageTexts: hasTexts ? scanned.pageTexts : [],
    pageTimes: hasTimes ? scanned.pageTimes : new Array(pages.length).fill(0),
    hasTexts,
  };
}

function qualityMapFor(entry, term) {
  if (!entry.hasTexts) return null;
  const key = termKey(term);
  if (entry.quality && entry.qualityKey === key) return entry.quality;
  const map = new Map();
  for (let i = 0; i < entry.blocks.length; i += 1) {
    map.set(entry.blocks[i], matchQuality(entry.blockTexts[i], term));
  }
  for (let i = 0; i < entry.pages.length; i += 1) {
    map.set(entry.pages[i], matchQuality(entry.pageTexts[i], term));
  }
  entry.quality = map;
  entry.qualityKey = key;
  return map;
}

function timeMapFor(entry) {
  if (entry.timeMap) return entry.timeMap;
  const map = new Map();
  for (let i = 0; i < entry.blocks.length; i += 1) map.set(entry.blocks[i], entry.blockTimes[i]);
  for (let i = 0; i < entry.pages.length; i += 1) map.set(entry.pages[i], entry.pageTimes[i]);
  entry.timeMap = map;
  return map;
}

function resolveTitle(titles, title) {
  if (!titles) return null;
  const exact = titles.exact.get(title);
  if (exact !== undefined) return exact;
  const lower = titles.lower.get(String(title).toLowerCase());
  return lower === undefined ? null : lower;
}

function canonicalTitle(titles, id) {
  if (!titles) return null;
  if (!titles.byId) {
    const byId = new Map();
    for (const [title, titleId] of titles.exact) byId.set(titleId, title);
    titles.byId = byId;
  }
  return titles.byId.get(id) ?? null;
}

function getChildren(index) {
  if (!index.children) {
    const children = new Map();
    for (const [child, parent] of index.parents) {
      let list = children.get(parent);
      if (!list) {
        list = [];
        children.set(parent, list);
      }
      list.push(child);
    }
    index.children = children;
  }
  return index.children;
}

// Page, every block on it, every block that references it, and their descendants.
function branchSetFor(pageId, refEntry, index) {
  if (refEntry.branch && refEntry.branchIndex === index) return refEntry.branch;
  const children = getChildren(index);
  const set = new Set();
  const stack = [pageId, ...refEntry.blocks];
  while (stack.length > 0) {
    const id = stack.pop();
    if (set.has(id)) continue;
    set.add(id);
    const kids = children.get(id);
    if (kids) {
      for (let i = 0; i < kids.length; i += 1) stack.push(kids[i]);
    }
  }
  refEntry.branch = set;
  refEntry.branchIndex = index;
  return set;
}

function anyInSet(hitLists, set, scopeNodes, skip) {
  for (const hits of hitLists) {
    for (let i = 0; i < hits.length; i += 1) {
      if (skip && skip.has(hits[i])) continue;
      if (set.has(hits[i]) && (!scopeNodes || scopeNodes.has(hits[i]))) return true;
    }
  }
  return false;
}

function getDailyPageDates(index, titles) {
  if (index.dailyPageDates && index.dailyPageTitles === titles) return index.dailyPageDates;
  const map = new Map();
  if (titles?.exact) {
    for (const [title, id] of titles.exact) {
      const date = parseDailyPageTitle(title);
      if (date) map.set(id, date);
    }
  }
  index.dailyPageDates = map;
  index.dailyPageTitles = titles;
  return map;
}

function getLinkablePageReferrers(index, titles) {
  if (index.linkablePageReferrers && index.linkablePageTitles === titles) {
    return index.linkablePageReferrers;
  }
  const children = getChildren(index);
  const dailyDates = getDailyPageDates(index, titles);
  const out = new Map();
  for (const [pageId, refs] of index.pageReferrers) {
    if (dailyDates.has(pageId)) continue;
    const kids = children.get(pageId);
    if (!kids || kids.length === 0) continue;
    const unique = [];
    const seen = new Set();
    for (let i = 0; i < refs.length; i += 1) {
      const r = refs[i];
      if (r === pageId || seen.has(r)) continue;
      seen.add(r);
      unique.push(r);
      if (unique.length > LINK_FAN_IN) break;
    }
    if (unique.length > 0 && unique.length <= LINK_FAN_IN) {
      out.set(pageId, unique);
    }
  }
  index.linkablePageReferrers = out;
  index.linkablePageTitles = titles;
  return out;
}

function rootPageOf(id, parents) {
  let cur = id;
  const seen = new Set([cur]);
  while (parents.has(cur)) {
    const p = parents.get(cur);
    if (p === undefined || seen.has(p)) break;
    seen.add(p);
    cur = p;
  }
  return cur;
}

function extractSemanticHitUids(hits) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(hits)) return out;
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    if (!hit || typeof hit !== "object") continue;
    let uid = null;
    if (Array.isArray(hit.topUids) && hit.topUids.length > 0) {
      if (typeof hit.topUids[0] === "string" && hit.topUids[0].length > 0) {
        uid = hit.topUids[0];
      }
    }
    if (!uid && typeof hit.uid === "string" && hit.uid.length > 0) {
      uid = hit.uid;
    }
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
  }
  return out;
}

function buildWordExcludedNodes(excludeHits, parentsOf, pageLinkParentsOf, maxLevels, { skip, excludedNodes, scopeNodes }) {
  const out = new Set();
  if (!Array.isArray(excludeHits) || excludeHits.length === 0) return out;
  const hasSkip = skip && skip.size > 0;
  const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
  const hasScope = Boolean(scopeNodes);
  const dropHit = (id) => (
    (hasSkip && skip.has(id))
    || (hasExcludedNodes && excludedNodes.has(id))
    || (hasScope && !scopeNodes.has(id))
  );
  const hasPageLinks = typeof pageLinkParentsOf === "function";

  for (let i = 0; i < excludeHits.length; i += 1) {
    const raw = excludeHits[i];
    if (!raw || raw.length === 0) continue;
    const best = new Map();
    const queue = [];
    for (let h = 0; h < raw.length; h += 1) {
      const hit = raw[h];
      if (dropHit(hit) || best.has(hit)) continue;
      best.set(hit, 0);
      out.add(hit);
      if (maxLevels > 0) queue.push(hit, 0);
    }
    let head = 0;
    while (head < queue.length) {
      const node = queue[head++];
      const nextMark = queue[head++] + 1;
      const parents = parentsOf(node);
      if (parents && parents.length > 0) {
        for (let p = 0; p < parents.length; p += 1) {
          const parent = parents[p];
          if (parent === undefined) continue;
          const prev = best.get(parent);
          if (prev !== undefined && prev <= nextMark) continue;
          best.set(parent, nextMark);
          out.add(parent);
          if (nextMark < maxLevels) queue.push(parent, nextMark);
        }
      }
      if (hasPageLinks) {
        const linkParents = pageLinkParentsOf(node);
        if (linkParents && linkParents.length > 0) {
          for (let p = 0; p < linkParents.length; p += 1) {
            const parent = linkParents[p];
            if (parent === undefined) continue;
            const prev = best.get(parent);
            if (prev !== undefined && prev <= nextMark) continue;
            best.set(parent, nextMark);
            out.add(parent);
            if (nextMark < maxLevels) queue.push(parent, nextMark);
          }
        }
      }
    }
  }
  return out;
}

export function createSearchSession({
  adapter,
  now = () => Date.now(),
  tzOffsetMinutes = undefined,
  yieldTurn = defaultYield,
  indexTtlMs = DEFAULT_INDEX_TTL_MS,
  termTtlMs = DEFAULT_TERM_TTL_MS,
  wordCountsTtlMs = DEFAULT_WORD_COUNTS_TTL_MS,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  pageSize = DEFAULT_PAGE_SIZE,
  rowBudget = DEFAULT_ROW_BUDGET,
  isWindowOpen = () => false,
  getFrecency = () => null,
}) {
  if (!adapter) throw new TypeError("A search data adapter is required");

  let indexCache = null;
  const termCache = new Map();
  const refCache = new Map();
  let titlesCache = null;
  let wordCounts = null;
  let wordBuild = null;
  let wordCountsTimer = null;
  let wordCountsExpiresAt = null;
  let suggestTargets = new WeakMap();
  let activeRunId = 0;
  let cacheEpoch = 0;
  let activeStandalone = 0;
  let standaloneUsedWordCounts = false;
  let useTick = 0;

  function touch(entry) {
    useTick += 1;
    entry.lastUsed = useTick;
  }

  function enforceBudget(keep) {
    let total = 0;
    for (const entry of termCache.values()) total += entryRows(entry);
    for (const entry of refCache.values()) total += entryRows(entry);
    while (total > rowBudget) {
      let oldest = null;
      let oldestMap = null;
      let oldestKey = null;
      for (const [key, entry] of termCache) {
        if (entry === keep) continue;
        if (!oldest || entry.lastUsed < oldest.lastUsed) {
          oldest = entry;
          oldestMap = termCache;
          oldestKey = key;
        }
      }
      for (const [key, entry] of refCache) {
        if (entry === keep) continue;
        if (!oldest || entry.lastUsed < oldest.lastUsed) {
          oldest = entry;
          oldestMap = refCache;
          oldestKey = key;
        }
      }
      if (!oldest) break;
      total -= entryRows(oldest);
      oldestMap.delete(oldestKey);
    }
  }

  function resetSearchCaches() {
    cacheEpoch += 1;
    termCache.clear();
    refCache.clear();
    indexCache = null;
  }

  function clearWordCountsTimer() {
    if (wordCountsTimer !== null) {
      clearTimer(wordCountsTimer);
      wordCountsTimer = null;
    }
  }

  function dropWordCounts() {
    clearWordCountsTimer();
    wordBuild = null;
    wordCounts = null;
    wordCountsExpiresAt = null;
  }

  function scheduleWordCountsEviction(delay = wordCountsTtlMs) {
    clearWordCountsTimer();
    if (!wordCounts || isWindowOpen() || activeStandalone > 0) return;
    const ms = Math.max(0, delay);
    wordCountsExpiresAt = now() + ms;
    const id = setTimer(() => {
      if (wordCountsTimer !== id) return;
      wordCountsTimer = null;
      if (!isWindowOpen() && activeStandalone === 0) {
        wordBuild = null;
        wordCounts = null;
        wordCountsExpiresAt = null;
      }
    }, ms);
    if (id && typeof id.unref === "function") id.unref();
    wordCountsTimer = id;
  }

  function finishStandaloneWordCounts() {
    const used = standaloneUsedWordCounts;
    standaloneUsedWordCounts = false;
    if (used) {
      scheduleWordCountsEviction();
    } else if (wordCounts && wordCountsTimer === null) {
      if (wordCountsExpiresAt !== null && now() >= wordCountsExpiresAt) {
        dropWordCounts();
      } else {
        scheduleWordCountsEviction(
          wordCountsExpiresAt === null ? wordCountsTtlMs : wordCountsExpiresAt - now(),
        );
      }
    }
  }

  function resetSuggestCaches() {
    dropWordCounts();
    standaloneUsedWordCounts = false;
    titlesCache = null;
  }

  async function loadIndex(forceRebuild) {
    if (!forceRebuild && indexCache && now() - indexCache.builtAt < indexTtlMs) {
      return { index: indexCache, rebuilt: false };
    }
    const buildEpoch = cacheEpoch;
    const built = await adapter.buildIndex();
    const builtIndex = {
      parents: built.parents,
      referrers: built.referrers || new Map(),
      pageReferrers: built.pageReferrers || new Map(),
      codeBlocks: built.codeBlocks,
      knownRoots: new Set(),
      children: null,
      dailyPageDates: null,
      dailyPageTitles: null,
      linkablePageReferrers: null,
      linkablePageTitles: null,
      countMemo: [],
      uidIds: new Map(),
      pageCount: null,
      builtAt: now(),
    };
    if (buildEpoch === cacheEpoch) {
      indexCache = builtIndex;
    }
    return { index: builtIndex, rebuilt: true };
  }

  async function loadTitles(index) {
    if (titlesCache && (index === null || titlesCache.index === index)) {
      return titlesCache.value;
    }
    if (typeof adapter.pageTitles !== "function") return null;
    const epoch = cacheEpoch;
    const value = await adapter.pageTitles();
    if (epoch === cacheEpoch) titlesCache = { index, value };
    return value;
  }

  async function loadPageCount(index) {
    if (index.pageCount !== null) return index.pageCount;
    let count = 0;
    if (typeof adapter.pageCount === "function") {
      count = Number(await adapter.pageCount()) || 0;
    } else if (titlesCache?.value) {
      count = titlesCache.value.exact.size;
    }
    index.pageCount = count;
    return count;
  }

  function canDeriveFrom(cachedTerm, targetTerm) {
    const cachedIsPat = isPatternTerm(cachedTerm);
    const targetIsPat = isPatternTerm(targetTerm);
    if (!cachedIsPat && !targetIsPat) {
      return String(targetTerm).includes(String(cachedTerm));
    }
    if (!cachedIsPat && targetIsPat) {
      return targetTerm.base.includes(String(cachedTerm));
    }
    if (cachedIsPat && !targetIsPat) {
      return new RegExp(cachedTerm.pattern, "i").test(String(targetTerm));
    }
    return targetTerm.base.endsWith(cachedTerm.base);
  }

  function deriveEntry(term) {
    const key = termKey(term);
    let source = null;
    for (const [cachedKey, entry] of termCache) {
      if (cachedKey === key || !canDeriveFrom(entry.term, term)) continue;
      if (!entry.hasTexts || now() - entry.fetchedAt >= termTtlMs) continue;
      if (!source || entryRows(entry) < entryRows(source)) source = entry;
    }
    if (!source) return null;
    const derived = { ...filterEntry(source, term), term, fetchedAt: source.fetchedAt, hasTexts: true };
    return derived;
  }

  async function scanWithCache(term, isCancelled) {
    const key = termKey(term);
    const cached = termCache.get(key);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return cached;
    }
    const derived = deriveEntry(term);
    if (derived) {
      touch(derived);
      termCache.set(key, derived);
      enforceBudget(derived);
      return derived;
    }
    const scanEpoch = cacheEpoch;
    const scanned = await adapter.scanTerm(term);
    if (isCancelled()) return null;
    const entry = { ...normalizeScan(scanned), term, fetchedAt: now() };
    touch(entry);
    if (scanEpoch === cacheEpoch) {
      termCache.set(key, entry);
      enforceBudget(entry);
    }
    await yieldTurn();
    return entry;
  }

  // One graph scan for a stemmed word: the stem's hits, with the exact word's hits filtered out of them.
  async function scanWithStem(word, stem, isCancelled) {
    const epoch = cacheEpoch;
    const stemScan = await scanWithCache(stem, isCancelled);
    if (!stemScan || isCancelled()) return null;
    const wordKey = termKey(word);
    const cached = termCache.get(wordKey);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return { exact: cached, stem: stemScan };
    }
    if (!stemScan.hasTexts) {
      const exact = await scanWithCache(word, isCancelled);
      return exact ? { exact, stem: stemScan } : null;
    }
    const exact = { ...filterEntry(stemScan, word), term: word, fetchedAt: stemScan.fetchedAt, hasTexts: true };
    touch(exact);
    if (epoch === cacheEpoch) {
      termCache.set(wordKey, exact);
      enforceBudget(exact);
    }
    return { exact, stem: stemScan };
  }

  async function scanRefsWithCache(pageId, isCancelled) {
    const cached = refCache.get(pageId);
    if (cached && now() - cached.fetchedAt < termTtlMs) {
      touch(cached);
      return cached;
    }
    if (typeof adapter.scanRefs !== "function") {
      return { ...emptyEntry(), fetchedAt: now(), hasTexts: false };
    }
    const scanEpoch = cacheEpoch;
    const scanned = await adapter.scanRefs(pageId);
    if (isCancelled()) return null;
    const blocks = scanned.blocks || [];
    const pages = scanned.pages || [];
    const entry = {
      blocks,
      blockTexts: [],
      blockTimes: scanned.blockTimes || new Array(blocks.length).fill(0),
      pages,
      pageTexts: [],
      pageTimes: scanned.pageTimes || new Array(pages.length).fill(0),
      hasTexts: false,
      fetchedAt: now(),
    };
    touch(entry);
    if (scanEpoch === cacheEpoch) {
      refCache.set(pageId, entry);
      enforceBudget(entry);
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

  async function frecencyMapFor(index, isCancelled) {
    let scores = null;
    try {
      scores = getFrecency();
    } catch {
      scores = null;
    }
    if (!scores) return null;
    const uids = Object.keys(scores);
    if (uids.length === 0) return null;
    const unresolved = uids.filter((uid) => !index.uidIds.has(uid));
    if (unresolved.length > 0) {
      let found = new Map();
      if (typeof adapter.uidsToIds === "function") {
        found = await adapter.uidsToIds(unresolved);
      }
      if (isCancelled()) return null;
      for (const uid of unresolved) index.uidIds.set(uid, found.get(uid) ?? null);
    }
    const out = new Map();
    for (const uid of uids) {
      const id = index.uidIds.get(uid);
      if (id !== null && id !== undefined) out.set(id, scores[uid]);
    }
    return out;
  }

  function emptyResponse(parsed, maxLevels, extra = {}) {
    return {
      cancelled: false,
      query: parsed,
      levels: maxLevels,
      total: 0,
      exactTotal: 0,
      formTotal: 0,
      linkTotal: 0,
      window: null,
      bestPoints: 0,
      closest: false,
      weak: false,
      oddWord: null,
      likely: [],
      searchSurprise: 0,
      nearFirst: false,
      groups: [],
      corrected: {},
      missing: [],
      missingTerms: [],
      missingScopes: [],
      missingFiltered: [],
      unresolvedRefs: [],
      scopes: [],
      hidden: [],
      terms: [],
      results: [],
      hasMore: false,
      loadMore: async () => ({
        cancelled: false,
        results: [],
        hasMore: false,
        total: 0,
        exactTotal: 0,
        formTotal: 0,
        linkTotal: 0,
      }),
      searchMeaning: async () => ({
        cancelled: false,
        available: true,
        results: [],
        total: 0,
      }),
      ...extra,
    };
  }

  async function ensureWordCounts(isCancelled) {
    if (isWindowOpen()) {
      clearWordCountsTimer();
      wordCountsExpiresAt = null;
    } else if (wordCounts && wordCountsExpiresAt !== null && now() >= wordCountsExpiresAt) {
      dropWordCounts();
    }
    const epoch = cacheEpoch;
    for (;;) {
      if (epoch !== cacheEpoch) return null;
      if (wordCounts) return wordCounts;
      if (!wordBuild) {
        const build = (async () => {
          const buildEpoch = cacheEpoch;
          const stale = () => isCancelled() || buildEpoch !== cacheEpoch;
          const blockTexts = typeof adapter.allBlockStrings === "function"
            ? await adapter.allBlockStrings()
            : [];
          if (stale()) return null;
          const titles = await loadTitles(null);
          if (stale()) return null;
          const pageTexts = titles ? [...titles.exact.keys()] : [];
          const counts = await buildWordCounts([blockTexts, pageTexts], { yieldTurn, isCancelled: stale });
          if (!counts || buildEpoch !== cacheEpoch) return null;
          return counts;
        })();
        wordBuild = build;
        build.then((counts) => {
          if (wordBuild === build) {
            wordBuild = null;
            if (counts) wordCounts = counts;
          }
        }, () => {
          if (wordBuild === build) wordBuild = null;
        });
      }
      const result = await wordBuild;
      if (result) return result;
      if (isCancelled() || epoch !== cacheEpoch) return null;
    }
  }

  return {
    cancel() {
      activeRunId += 1;
    },

    clearAllCaches() {
      activeRunId += 1;
      resetSearchCaches();
      resetSuggestCaches();
      suggestTargets = new WeakMap();
    },

    uidsToIds(uids) {
      if (typeof adapter.uidsToIds !== "function") return Promise.resolve(new Map());
      return adapter.uidsToIds(uids);
    },

    // Collapsed ancestors that hide the findings of a result: real parents from each
    // non-reference evidence block up to, and not including, the result. Needs the index of the last search.
    async revealPlan(resultUid, evidence = [], { isCancelled = () => false } = {}) {
      const plan = { ancestors: [], toExpand: [] };
      const index = indexCache;
      if (!index || typeof adapter.uidsToIds !== "function" || typeof adapter.pullOpenState !== "function") {
        return plan;
      }
      const real = (evidence || []).filter((item) => item && item.uid && !item.viaRef && !item.viaPageLink);
      if (!resultUid || real.length === 0) return plan;

      const found = await adapter.uidsToIds([resultUid, ...real.map((item) => item.uid)]);
      if (isCancelled()) return plan;
      const resultId = found.get(resultUid);
      if (resultId === undefined) return plan;

      const ancestorIds = new Set();
      for (const item of real) {
        const start = found.get(item.uid);
        if (start === undefined || start === resultId) continue;
        const chain = [];
        const seen = new Set([start]);
        let current = index.parents.get(start);
        let reached = false;
        while (current !== undefined && !seen.has(current)) {
          if (current === resultId) {
            reached = true;
            break;
          }
          chain.push(current);
          seen.add(current);
          current = index.parents.get(current);
        }
        if (reached) for (const id of chain) ancestorIds.add(id);
      }
      if (ancestorIds.size === 0) return plan;

      const states = await adapter.pullOpenState([...ancestorIds]);
      if (isCancelled()) return plan;
      for (const id of ancestorIds) {
        const state = states.get(id);
        if (!state || !state.uid || state.isPage) continue;
        plan.ancestors.push(state.uid);
        if (state.open === false) plan.toExpand.push(state.uid);
      }
      return plan;
    },

    async expandBlocks(uids) {
      if (typeof adapter.expandBlock !== "function") return 0;
      let expanded = 0;
      for (const uid of uids || []) {
        if (await adapter.expandBlock(uid)) expanded += 1;
      }
      return expanded;
    },

    async search(queryText, options = {}) {
      const {
        maxLevels = 4,
        searchCode = false,
        followRefs = true,
        followPageLinks = true,
        limit = pageSize,
        standalone = false,
        hiddenBranches = [],
        wordForms = true,
        autocorrect = true,
        frecency = true,
        uidsOnly = false,
        byMeaning = false,
        meaningK = MEANING_K,
        order = DEFAULT_ORDER,
        tzOffsetMinutes: callTzOffset = tzOffsetMinutes,
        isCancelled: externalCancelled = null,
      } = options;

      let ownTargets = null;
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

      async function runPass(passQueryText) {
        const parsed = parseQuery(passQueryText);
        const window = resolveTimeWindow(parsed.timeFilters, { now, tzOffsetMinutes: callTzOffset });
        if (parsed.terms.length === 0) {
          return emptyResponse(parsed, maxLevels, { window });
        }

        const terms = parsed.terms;
        const hiddenTitles = Array.isArray(hiddenBranches) ? hiddenBranches : [];
        const baseNeedsTitles = parsed.refInclude.length > 0
          || parsed.refExclude.length > 0
          || parsed.scopes.length > 0
          || hiddenTitles.length > 0
          || Boolean(window);

        let rebuiltInCall = false;
        let index;
        let titles = null;
        let termIds;
        let includeScans;
        let stemScans;
        let excludeScans;
        let refExcludeEntries;
        let scopeEntries;
        let hiddenEntries;
        let missingScopes;
        let ignoredExtra;
        let scopeIds;
        let refExcludeIds;

        while (true) {
          const loaded = await loadIndex(rebuiltInCall);
          index = loaded.index;
          if (loaded.rebuilt) rebuiltInCall = true;
          if (isCancelled()) return { cancelled: true };
          if (loaded.rebuilt) {
            await yieldTurn();
            if (isCancelled()) return { cancelled: true };
          }

          const needsTitles = baseNeedsTitles || (followPageLinks && index.pageReferrers.size > 0);
          titles = needsTitles ? await loadTitles(index) : null;
          if (isCancelled()) return { cancelled: true };

          termIds = terms.map((t) => (t.kind === "ref" ? resolveTitle(titles, t.title) : null));
          scopeIds = parsed.scopes.map((title) => resolveTitle(titles, title));
          missingScopes = parsed.scopes.filter((_, i) => scopeIds[i] === null);
          if (missingScopes.length > 0) {
            return emptyResponse(parsed, maxLevels, {
              missingScopes,
              scopes: [...parsed.scopes],
              terms: terms.map((t) => t.term),
              window,
            });
          }

          refExcludeIds = [];
          ignoredExtra = [];
          for (const title of parsed.refExclude) {
            const id = resolveTitle(titles, title);
            if (id === null) ignoredExtra.push(`-[[${title}]]`);
            else refExcludeIds.push(id);
          }

          includeScans = [];
          stemScans = [];
          for (let i = 0; i < terms.length; i += 1) {
            let scan;
            let stemScan = null;
            if (terms[i].kind === "ref") {
              scan = termIds[i] === null
                ? { ...emptyEntry(), hasTexts: false }
                : await scanRefsWithCache(termIds[i], isCancelled);
            } else if (wordForms && !terms[i].quoted && terms[i].stem && terms[i].stem !== terms[i].term) {
              const both = await scanWithStem(terms[i].term, terms[i].stem, isCancelled);
              if (both) {
                scan = both.exact;
                stemScan = both.stem;
              }
            } else {
              scan = await scanWithCache(terms[i].term, isCancelled);
            }
            if (isCancelled() || !scan) return { cancelled: true };
            includeScans.push(scan);
            stemScans.push(stemScan);
          }

          excludeScans = [];
          for (const term of parsed.exclude) {
            const scan = await scanWithCache(term, isCancelled);
            if (isCancelled() || !scan) return { cancelled: true };
            excludeScans.push(scan);
          }

          const includedRefIds = new Set([...termIds.filter((id) => id !== null), ...scopeIds]);
          refExcludeEntries = [];
          for (const id of refExcludeIds) {
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            refExcludeEntries.push({ id, entry });
          }
          scopeEntries = [];
          for (const id of scopeIds) {
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            scopeEntries.push({ id, entry });
          }
          hiddenEntries = [];
          const seenHidden = new Set();
          for (const title of hiddenTitles) {
            const id = resolveTitle(titles, title);
            if (id === null || includedRefIds.has(id) || seenHidden.has(id)) continue;
            seenHidden.add(id);
            const entry = await scanRefsWithCache(id, isCancelled);
            if (isCancelled() || !entry) return { cancelled: true };
            hiddenEntries.push({ id, title, entry });
          }

          const allScans = [...includeScans, ...excludeScans, ...stemScans.filter(Boolean)];
          const unknownMissing = findUnknownMissingParents(allScans, index);
          if (unknownMissing.length > 0) {
            if (!rebuiltInCall) {
              rebuiltInCall = true;
              cacheEpoch += 1;
              termCache.clear();
              refCache.clear();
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

        const needles = terms.map((t, i) => (
          t.kind === "ref" && termIds[i] !== null ? (canonicalTitle(titles, termIds[i]) ?? t.term) : t.term
        ));
        const legendLabels = terms.map((t) => (t.kind === "ref" ? t.raw : t.term));
        const parentOf = (id) => index.parents.get(id);
        const referrers = followRefs ? index.referrers : null;
        const parentsOf = (id) => {
          const real = index.parents.get(id);
          const refs = referrers?.get(id);
          if (real === undefined) return refs && refs.length > 0 ? refs : [];
          if (!refs || refs.length === 0) return [real];
          return [real, ...refs];
        };
        const children = getChildren(index);
        const childrenOf = (id) => children.get(id);

        const formsRan = stemScans.some(Boolean);
        const formNeedles = needles.map((needle, i) => (stemScans[i] ? terms[i].stem : needle));
        const includeHits = includeScans.map((s) => [...s.blocks, ...s.pages]);
        const formHits = formsRan
          ? includeHits.map((hits, i) => (stemScans[i] ? [...stemScans[i].blocks, ...stemScans[i].pages] : hits))
          : includeHits;
        const excludeHits = excludeScans.map((s) => [...s.blocks, ...s.pages]);
        const skip = searchCode ? null : index.codeBlocks;

        let scopeNodes = null;
        if (scopeEntries.length > 0) {
          scopeNodes = new Set();
          for (const { id, entry } of scopeEntries) {
            for (const node of branchSetFor(id, entry, index)) scopeNodes.add(node);
          }
        }

        const excludedNodes = new Set();
        for (const { id, entry } of refExcludeEntries) {
          for (const node of branchSetFor(id, entry, index)) excludedNodes.add(node);
        }
        const hiddenUsed = [];
        for (const { id, title, entry } of hiddenEntries) {
          const set = branchSetFor(id, entry, index);
          if (anyInSet(includeHits, set, scopeNodes, skip) || (formsRan && anyInSet(formHits, set, scopeNodes, skip))) {
            hiddenUsed.push(title);
          }
          for (const node of set) excludedNodes.add(node);
        }

        const includeQuality = includeScans.map((scan, i) => (
          terms[i].kind === "ref" ? 3 : qualityMapFor(scan, terms[i].term)
        ));
        const timeMaps = includeScans.map((scan) => timeMapFor(scan));
        const timeOf = (id) => {
          let best = 0;
          for (let i = 0; i < timeMaps.length; i += 1) {
            const t = timeMaps[i].get(id);
            if (t !== undefined && t > best) best = t;
          }
          return best;
        };

        const formQuality = formsRan
          ? includeQuality.map((quality, i) => (
            stemScans[i] ? qualityMapFor(stemScans[i], terms[i].stem) : quality
          ))
          : includeQuality;
        const formTimeMaps = formsRan
          ? includeScans.map((scan, i) => timeMapFor(stemScans[i] || scan))
          : timeMaps;
        const formTimeOf = (id) => {
          let best = 0;
          for (let i = 0; i < formTimeMaps.length; i += 1) {
            const t = formTimeMaps[i].get(id);
            if (t !== undefined && t > best) best = t;
          }
          return best;
        };

        const pageCount = await loadPageCount(index);
        if (isCancelled()) return { cancelled: true };
        const nodeCount = index.parents.size + pageCount;
        const frecencyById = frecency ? await frecencyMapFor(index, isCancelled) : null;
        if (isCancelled()) return { cancelled: true };

        const rankArgs = {
          excludeHits,
          parentsOf,
          parentOf,
          maxLevels,
          skip,
          excludedNodes,
          scopeNodes,
          nodeCount,
          childrenOf,
          countMemo: index.countMemo,
          timeOf,
          frecencyById,
          order,
        };

        const dailyPageDates = window ? getDailyPageDates(index, titles) : null;
        const applyWindow = window
          ? (list) => list.filter((item) => {
            if (isTimeInWindow(item.recency, window)) return true;
            const dailyDate = dailyPageDates.get(rootPageOf(item.id, index.parents));
            return dailyDate ? isDailyDateInWindow(dailyDate, window, callTzOffset) : false;
          })
          : (list) => list;

        const ranked = rank({ ...rankArgs, includeHits, includeQuality, returnBuckets: true });
        const exactResults = applyWindow(ranked.results);

        let formOnly = [];
        let formRankedBuckets = null;
        let effectiveMissing = ranked.missing;
        if (formsRan) {
          const formRanked = rank({
            ...rankArgs,
            includeHits: formHits,
            includeQuality: formQuality,
            timeOf: formTimeOf,
            returnBuckets: true,
          });
          formRankedBuckets = formRanked.buckets || null;
          const exactIds = new Set(exactResults.map((item) => item.id));
          formOnly = applyWindow(formRanked.results)
            .filter((item) => !exactIds.has(item.id))
            .map((item) => ({ ...item, wordForm: true, terms: formNeedles }));
          effectiveMissing = ranked.missing.filter((i) => formRanked.missing.includes(i));
        }

        const linkableRefs = followPageLinks && index.pageReferrers.size > 0
          ? getLinkablePageReferrers(index, titles)
          : null;
        const pageLinkParentsOf = linkableRefs && linkableRefs.size > 0
          ? (id) => linkableRefs.get(id)
          : null;

        let linkOnly = [];
        if (pageLinkParentsOf) {
          const linkRanked = rank({
            ...rankArgs,
            includeHits,
            includeQuality,
            pageLinkParentsOf,
          });
          const listedIds = new Set([
            ...exactResults.map((item) => item.id),
            ...formOnly.map((item) => item.id),
          ]);
          linkOnly = applyWindow(linkRanked.results)
            .filter((item) => !listedIds.has(item.id))
            .map((item) => ({ ...item, linkOnly: true }));
        }

        let activeResults = [...exactResults, ...formOnly, ...linkOnly];
        let exactRaw = exactResults.length;
        let formRaw = formOnly.length;
        let linkRaw = linkOnly.length;
        let isClosest = false;
        let isWeak = false;
        const bestStrataPoints = activeResults.reduce((best, item) => (item.points > best ? item.points : best), 0);
        const isWeakSearch = activeResults.length === 0 || bestStrataPoints < WEAK_POINTS;
        const universe = scopeNodes ? scopeNodes.size : nodeCount;

        // §1 likely odd word: computed only for weak searches with 3+ terms that all have hits.
        let oddWord = null;
        if (!uidsOnly && isWeakSearch && terms.length >= 3 && effectiveMissing.length === 0) {
          const rawBuckets = ranked.buckets || formRankedBuckets;
          // Buckets walk up past a scope or into excluded branches; count only nodes a result could be.
          const filtered = scopeNodes || excludedNodes.size > 0;
          const oddBuckets = filtered && Array.isArray(rawBuckets)
            ? rawBuckets.map((bucket) => {
              const best = new Map();
              for (const [id, mark] of bucket.best) {
                if (scopeNodes && !scopeNodes.has(id)) continue;
                if (excludedNodes.has(id)) continue;
                best.set(id, mark);
              }
              return { ...bucket, best };
            })
            : rawBuckets;
          const foundOdd = findOddWord(oddBuckets, universe);
          if (foundOdd) {
            oddWord = { index: foundOdd.index, term: needles[foundOdd.index] };
          }
        }

        function runDropOne(dropIdx) {
          const keep = (_, idx) => idx !== dropIdx;
          const subExact = applyWindow(rank({
            ...rankArgs,
            includeHits: includeHits.filter(keep),
            includeQuality: includeQuality.filter(keep),
          }).results);
          const subExactIds = new Set(subExact.map((item) => item.id));
          const subHasForms = stemScans.some((scan, idx) => idx !== dropIdx && Boolean(scan));
          let subFormOnly = [];
          if (subHasForms) {
            const subForm = rank({
              ...rankArgs,
              includeHits: formHits.filter(keep),
              includeQuality: formQuality.filter(keep),
              timeOf: formTimeOf,
            });
            subFormOnly = applyWindow(subForm.results)
              .filter((item) => !subExactIds.has(item.id))
              .map((item) => ({ ...item, wordForm: true }));
          }
          let subLinkOnly = [];
          if (pageLinkParentsOf) {
            const subLink = rank({
              ...rankArgs,
              includeHits: includeHits.filter(keep),
              includeQuality: includeQuality.filter(keep),
              pageLinkParentsOf,
            });
            const subListedIds = new Set([...subExactIds, ...subFormOnly.map((item) => item.id)]);
            subLinkOnly = applyWindow(subLink.results)
              .filter((item) => !subListedIds.has(item.id))
              .map((item) => ({ ...item, linkOnly: true }));
          }
          return {
            dropIndex: dropIdx,
            without: needles[dropIdx],
            subExactTerms: needles.filter(keep),
            subFormTerms: formNeedles.filter(keep),
            combined: [...subExact, ...subFormOnly, ...subLinkOnly],
          };
        }

        let leadItems = [];
        if (activeResults.length === 0) {
          if (terms.length >= 3 && effectiveMissing.length <= 1) {
            const dropIndexes = effectiveMissing.length === 1
              ? [effectiveMissing[0]]
              : terms.map((_, idx) => idx);

            const dropRuns = dropIndexes.map((dropIdx) => runDropOne(dropIdx));
            const leadIdSet = new Set();
            if (!uidsOnly && oddWord !== null) {
              const oddRun = dropRuns.find((r) => r.dropIndex === oddWord.index);
              if (oddRun && oddRun.combined.length > 0) {
                leadItems = oddRun.combined.slice(0, LEAD_LIMIT).map((item) => ({
                  ...item,
                  dropIndex: oddWord.index,
                  without: oddWord.term,
                  likely: true,
                  subTerms: item.wordForm ? oddRun.subFormTerms : oddRun.subExactTerms,
                  fullTerms: item.wordForm ? formNeedles : needles,
                }));
                for (const item of leadItems) leadIdSet.add(item.id);
              }
            }

            const runs = dropRuns.map((run) => ({
              dropIndex: run.dropIndex,
              without: run.without,
              terms: run.subExactTerms,
              results: run.combined.map((item) => (
                item.wordForm
                  ? { ...item, subTerms: run.subFormTerms, fullTerms: formNeedles }
                  : { ...item, subTerms: run.subExactTerms }
              )),
            }));

            const merged = mergeNearMissRuns(runs, order);
            const remainingMerged = leadIdSet.size > 0
              ? merged.filter((item) => !leadIdSet.has(item.id))
              : merged;
            if (remainingMerged.length > 0) {
              activeResults = remainingMerged;
              exactRaw = remainingMerged.length;
              formRaw = 0;
              linkRaw = 0;
              isClosest = true;
            }
          }
        } else if (terms.length >= 3) {
          isWeak = bestStrataPoints < WEAK_POINTS;
        }

        const activeRawTotal = activeResults.length;
        let cursor = 0;
        let droppedExact = 0;
        let droppedForm = 0;
        let droppedLink = 0;
        const countDropped = (slice, models) => {
          if (isClosest) {
            droppedExact += slice.length - models.length;
            return;
          }
          const sliceForms = slice.filter((item) => item.wordForm).length;
          const sliceLinks = slice.filter((item) => item.linkOnly).length;
          const modelForms = models.filter((model) => model.wordForm).length;
          const modelLinks = models.filter((model) => model.viaPageLink).length;
          droppedForm += sliceForms - modelForms;
          droppedLink += sliceLinks - modelLinks;
          droppedExact += (slice.length - sliceForms - sliceLinks) - (models.length - modelForms - modelLinks);
        };
        const totals = () => ({
          total: activeRawTotal - droppedExact - droppedForm - droppedLink,
          exactTotal: exactRaw - droppedExact,
          formTotal: formRaw - droppedForm,
          linkTotal: linkRaw - droppedLink,
        });
        let loadingMore = false;
        const parentsSnapshot = index.parents;

        async function pullBatch(targetCount) {
          const collected = [];
          const pulledItems = [];
          while (collected.length < targetCount && cursor < activeResults.length) {
            const needed = targetCount - collected.length;
            const nextEnd = Math.min(activeResults.length, cursor + needed);
            const slice = activeResults.slice(cursor, nextEnd);
            const idsToPull = collectIdsForSlice(slice, parentsSnapshot);
            const nodeById = await adapter.pullNodes(idsToPull);
            if (isCancelled()) return { cancelled: true, results: [], items: [] };
            const models = buildViewModels(slice, needles, parentsSnapshot, nodeById, legendLabels);
            countDropped(slice, models);
            cursor = nextEnd;
            for (const m of models) collected.push(m);
            for (const item of slice) {
              const node = nodeById.get(item.id);
              if (node && node.uid) pulledItems.push(item);
            }
          }
          return { cancelled: false, results: collected, items: pulledItems };
        }

        let firstBatch = { cancelled: false, results: [], items: [] };
        let topUids = null;
        if (uidsOnly) {
          // Saved-search refresh: only the uids of the top results, no row data.
          const topItems = activeResults.slice(0, limit);
          const topIds = topItems.map((item) => item.id);
          const uidById = typeof adapter.pullUids === "function" ? await adapter.pullUids(topIds) : new Map();
          if (isCancelled()) return { cancelled: true };
          topUids = topIds.map((id) => uidById.get(id)).filter((uid) => typeof uid === "string" && uid.length > 0);
          for (const item of topItems) {
            if (typeof uidById.get(item.id) === "string" && uidById.get(item.id).length > 0) continue;
            if (isClosest) droppedExact += 1;
            else if (item.wordForm) droppedForm += 1;
            else if (item.linkOnly) droppedLink += 1;
            else droppedExact += 1;
          }
        } else {
          firstBatch = await pullBatch(limit);
          if (firstBatch.cancelled || isCancelled()) return { cancelled: true };
        }

        let likely = [];
        let leadPulledItems = [];
        let groups = [];
        let groupPulledItems = [];

        if (!uidsOnly && isWeak && effectiveMissing.length <= 1) {
          const dropIndexes = effectiveMissing.length === 1
            ? [effectiveMissing[0]]
            : terms.map((_, idx) => idx);
          const perGroupLimit = effectiveMissing.length === 1 ? SINGLE_MISSING_GROUP_LIMIT : GROUP_LIMIT;
          const exactIds = new Set(activeResults.map((item) => item.id));
          const compare = createComparator(order);

          const rawGroups = [];
          for (const dropIdx of dropIndexes) {
            const run = runDropOne(dropIdx);
            const candidates = run.combined.filter((item) => !exactIds.has(item.id));
            if (candidates.length === 0) continue;
            rawGroups.push({
              dropIndex: dropIdx,
              without: run.without,
              subExactTerms: run.subExactTerms,
              subFormTerms: run.subFormTerms,
              candidates,
            });
          }

          const seenIds = new Set(exactIds);
          if (oddWord !== null) {
            const oddGroup = rawGroups.find((g) => g.dropIndex === oddWord.index);
            if (oddGroup && oddGroup.candidates.length > 0) {
              leadItems = oddGroup.candidates.slice(0, LEAD_LIMIT).map((item) => ({
                ...item,
                dropIndex: oddWord.index,
                without: oddWord.term,
                likely: true,
                subTerms: item.wordForm ? oddGroup.subFormTerms : oddGroup.subExactTerms,
                fullTerms: item.wordForm ? formNeedles : needles,
              }));
              for (const item of leadItems) seenIds.add(item.id);
            }
          }

          const remaining = [...rawGroups];
          const selectedGroups = [];
          while (remaining.length > 0) {
            for (let i = remaining.length - 1; i >= 0; i -= 1) {
              const avail = remaining[i].candidates.filter((item) => !seenIds.has(item.id));
              if (avail.length === 0) {
                remaining.splice(i, 1);
              } else {
                remaining[i].avail = avail;
              }
            }
            if (remaining.length === 0) break;
            let bestIdx = 0;
            for (let i = 1; i < remaining.length; i += 1) {
              const aTop = remaining[bestIdx].avail[0];
              const bTop = remaining[i].avail[0];
              if (
                bTop.points > aTop.points
                || (bTop.points === aTop.points && compare(bTop, aTop) < 0)
                || (bTop.points === aTop.points && compare(bTop, aTop) === 0 && remaining[i].dropIndex < remaining[bestIdx].dropIndex)
              ) {
                bestIdx = i;
              }
            }
            const chosen = remaining.splice(bestIdx, 1)[0];
            const slice = chosen.avail.slice(0, perGroupLimit);
            for (const item of slice) seenIds.add(item.id);
            selectedGroups.push({
              dropIndex: chosen.dropIndex,
              without: chosen.without,
              items: slice.map((item) => ({
                ...item,
                dropIndex: chosen.dropIndex,
                without: chosen.without,
                subTerms: item.wordForm ? chosen.subFormTerms : chosen.subExactTerms,
                fullTerms: item.wordForm ? formNeedles : needles,
              })),
            });
          }

          const allExtraItems = [...leadItems, ...selectedGroups.flatMap((g) => g.items)];
          if (allExtraItems.length > 0) {
            const extraIds = collectIdsForSlice(allExtraItems, parentsSnapshot);
            const extraNodes = await adapter.pullNodes(extraIds);
            if (isCancelled()) return { cancelled: true };
            if (leadItems.length > 0) {
              likely = buildViewModels(leadItems, needles, parentsSnapshot, extraNodes, legendLabels);
              leadPulledItems = leadItems.filter((item) => {
                const node = extraNodes.get(item.id);
                return Boolean(node && node.uid);
              });
            }
            groups = selectedGroups
              .map((g) => ({
                without: g.without,
                termIndex: g.dropIndex,
                results: buildViewModels(g.items, needles, parentsSnapshot, extraNodes, legendLabels),
              }))
              .filter((g) => g.results.length > 0);
            for (const g of selectedGroups) {
              for (const item of g.items) {
                const node = extraNodes.get(item.id);
                if (node && node.uid) groupPulledItems.push(item);
              }
            }
          }
        } else if (!uidsOnly && leadItems.length > 0) {
          const leadIds = collectIdsForSlice(leadItems, parentsSnapshot);
          const leadNodes = await adapter.pullNodes(leadIds);
          if (isCancelled()) return { cancelled: true };
          likely = buildViewModels(leadItems, needles, parentsSnapshot, leadNodes, legendLabels);
          leadPulledItems = leadItems.filter((item) => {
            const node = leadNodes.get(item.id);
            return Boolean(node && node.uid);
          });
        }

        // §2 surprise and nearFirst: computed only for weak searches, over the first 3 near-side rows.
        let searchSurprise = 0;
        let nearFirst = false;
        let nearSideTopUids = [];
        if (!uidsOnly && isWeakSearch) {
          const nearSideItems = [...leadPulledItems, ...firstBatch.items, ...groupPulledItems];
          const topThree = nearSideItems.slice(0, 3);
          if (topThree.length > 0 && universe > 0) {
            const hasSkip = skip && skip.size > 0;
            const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
            const hasScope = Boolean(scopeNodes);
            const dropHit = (id) => (
              (hasSkip && skip.has(id))
              || (hasExcludedNodes && excludedNodes.has(id))
              || (hasScope && !scopeNodes.has(id))
            );
            const hasDrop = hasSkip || hasExcludedNodes || hasScope;
            const hitCountOf = (rawHits, bucket) => {
              if (bucket && typeof bucket.hitCount === "number") return bucket.hitCount;
              if (!rawHits || rawHits.length === 0) return 0;
              const unique = new Set();
              for (let h = 0; h < rawHits.length; h += 1) {
                const id = rawHits[h];
                if (!hasDrop || !dropHit(id)) unique.add(id);
              }
              return unique.size;
            };
            const makeLogComplements = (hitLists, bucketList) => hitLists.map((hits, i) => {
              const p = hitCountOf(hits, bucketList?.[i]) / universe;
              return p > 0 && p < 1 ? Math.log1p(-p) : 0;
            });
            const exactLogComplements = makeLogComplements(includeHits, ranked.buckets);
            const formLogComplements = formsRan
              ? makeLogComplements(formHits, formRankedBuckets)
              : exactLogComplements;
            const count = createDepthCounter(childrenOf, index.countMemo);
            for (let i = 0; i < topThree.length; i += 1) {
              const item = topThree[i];
              const s = rowSurprise({
                nodeId: item.id,
                dropIndex: typeof item.dropIndex === "number" ? item.dropIndex : -1,
                logComplements: item.wordForm ? formLogComplements : exactLogComplements,
                count,
                maxLevels,
              });
              if (s > searchSurprise) searchSurprise = s;
            }
            nearFirst = searchSurprise >= NEAR_FIRST_SURPRISE;
          }
          if (nearFirst) {
            const nearModels = [
              ...likely,
              ...firstBatch.results,
              ...groups.flatMap((g) => g.results),
            ];
            nearSideTopUids = nearModels.slice(0, MEANING_WEAK_TOP_NEAR).map((m) => m.uid);
          }
        }

        const loadMore = async (count = pageSize) => {
          if (isCancelled()) {
            return { cancelled: true, results: [], hasMore: false, ...totals() };
          }
          if (loadingMore) {
            return {
              cancelled: false,
              busy: true,
              results: [],
              hasMore: cursor < activeResults.length,
              ...totals(),
            };
          }
          if (cursor >= activeResults.length) {
            return { cancelled: false, results: [], hasMore: false, ...totals() };
          }
          loadingMore = true;
          try {
            const batch = await pullBatch(count);
            if (batch.cancelled || isCancelled()) {
              return { cancelled: true, results: [], hasMore: false, ...totals() };
            }
            return {
              cancelled: false,
              results: batch.results,
              hasMore: cursor < activeResults.length,
              ...totals(),
            };
          } finally {
            loadingMore = false;
          }
        };

        const resolved = totals();
        const resolvedTotal = resolved.total;
        const bestPoints = resolvedTotal === 0 || isClosest ? 0 : bestStrataPoints;
        const query = ignoredExtra.length > 0
          ? { ...parsed, ignored: [...parsed.ignored, ...ignoredExtra] }
          : parsed;

        // Only words with zero raw hits everywhere (before scopes, exclusions, hidden branches,
        // code skip, and word-form hits) and unresolved page refs are eligible for typo fixes.
        const hasAnyRawHit = (i) => includeHits[i].length > 0 || formHits[i].length > 0;
        ownTargets = effectiveMissing
          .filter((i) => (terms[i].kind === "ref" ? termIds[i] === null : !hasAnyRawHit(i)))
          .map((i) => ({
            index: i,
            kind: terms[i].kind,
            term: terms[i].term,
            quoted: Boolean(terms[i].quoted),
            unresolved: terms[i].kind === "ref" && termIds[i] === null,
          }));
        suggestTargets.set(query, { targets: ownTargets });

        const hasRawHit = (i) => {
          const hits = formHits[i];
          if (!skip) return hits.length > 0;
          for (let h = 0; h < hits.length; h += 1) if (!skip.has(hits[h])) return true;
          return false;
        };
        const missingFiltered = effectiveMissing.filter(hasRawHit);
        const unresolvedRefs = terms
          .filter((t, i) => t.kind === "ref" && termIds[i] === null)
          .map((t) => t.title);

        let wordExcludedCache = null;
        const searchMeaning = async ({
          k = MEANING_K,
          skipUids = undefined,
          isCancelled: callCancelled = null,
        } = {}) => {
          const stopped = () => isCancelled() || (typeof callCancelled === "function" && Boolean(callCancelled()));
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };
          if (uidsOnly) return { cancelled: false, available: true, results: [], total: 0 };

          const semanticStr = buildSemanticQuery(parsed);
          if (semanticStr.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }
          if (typeof adapter.semanticSearch !== "function") {
            return { cancelled: false, available: false, results: [], total: 0 };
          }
          if (typeof adapter.semanticSearchEnabled === "function" && !adapter.semanticSearchEnabled()) {
            return { cancelled: false, available: false, results: [], total: 0 };
          }

          let raw;
          try {
            raw = await adapter.semanticSearch(semanticStr, { k });
          } catch {
            return { cancelled: false, available: false, results: [], total: 0 };
          }
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };

          const available = Array.isArray(raw) ? true : raw?.available !== false;
          if (!available) return { cancelled: false, available: false, results: [], total: 0 };

          const hits = Array.isArray(raw) ? raw : (Array.isArray(raw?.hits) ? raw.hits : []);
          const hitUids = extractSemanticHitUids(hits);
          if (hitUids.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }

          const skipUidSet = skipUids === undefined
            ? new Set(
              bestPoints < WEAK_POINTS || isClosest || resolvedTotal === 0
                ? (nearFirst ? nearSideTopUids : [])
                : firstBatch.results.slice(0, MEANING_TOP_STRATA).map((item) => item.uid),
            )
            : new Set(skipUids || []);

          const candidateUids = hitUids.filter((uid) => !skipUidSet.has(uid));
          if (candidateUids.length === 0 || typeof adapter.uidsToIds !== "function") {
            return { cancelled: false, available: true, results: [], total: 0 };
          }

          const uidToId = await adapter.uidsToIds(candidateUids);
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };

          if (excludeHits.length > 0 && wordExcludedCache === null) {
            wordExcludedCache = buildWordExcludedNodes(
              excludeHits,
              parentsOf,
              pageLinkParentsOf,
              maxLevels,
              { skip, excludedNodes, scopeNodes },
            );
          }

          const keptIds = [];
          const seenIds = new Set();
          for (let i = 0; i < candidateUids.length; i += 1) {
            const id = uidToId.get(candidateUids[i]);
            if (id === undefined || id === null || seenIds.has(id)) continue;
            if (skip && skip.has(id)) continue;
            if (scopeNodes && !scopeNodes.has(id)) continue;
            if (excludedNodes.has(id)) continue;
            if (wordExcludedCache && wordExcludedCache.has(id)) continue;
            seenIds.add(id);
            keptIds.push(id);
          }

          if (keptIds.length === 0) {
            return { cancelled: false, available: true, results: [], total: 0 };
          }

          const idsToPull = collectIdsForSlice(
            keptIds.map((id) => ({ id, evidence: [], marks: [] })),
            parentsSnapshot,
          );
          const nodeById = await adapter.pullNodes(idsToPull);
          if (stopped()) return { cancelled: true, available: true, results: [], total: 0 };

          const models = [];
          for (let i = 0; i < keptIds.length; i += 1) {
            const id = keptIds[i];
            const node = nodeById.get(id);
            if (!node || !node.uid || skipUidSet.has(node.uid)) continue;
            if (window) {
              const nodeTime = Number(node.time) || 0;
              const inTime = isTimeInWindow(nodeTime, window);
              const dailyDate = dailyPageDates?.get(rootPageOf(id, parentsSnapshot));
              const inDaily = dailyDate ? isDailyDateInWindow(dailyDate, window, callTzOffset) : false;
              if (!inTime && !inDaily) continue;
            }
            const path = buildPath(id, parentOf, nodeById);
            models.push({
              uid: node.uid,
              isPage: Boolean(node.isPage),
              pageTitle: node.pageTitle || (path[0]?.text ?? ""),
              pageUid: node.pageUid || (path[0]?.uid ?? ""),
              text: node.text,
              path,
              points: null,
              marks: [],
              evidence: [],
              without: null,
              byMeaning: true,
              score: null,
            });
          }

          return { cancelled: false, available: true, results: models, total: models.length };
        };

        return {
          cancelled: false,
          query,
          levels: maxLevels,
          total: resolvedTotal,
          exactTotal: resolved.exactTotal,
          formTotal: resolved.formTotal,
          linkTotal: resolved.linkTotal,
          window,
          bestPoints,
          closest: isClosest && resolvedTotal > 0,
          weak: isWeak,
          oddWord,
          likely,
          searchSurprise,
          nearFirst,
          groups,
          corrected: {},
          missing: effectiveMissing,
          missingTerms: effectiveMissing.map((i) => needles[i]),
          missingScopes: [],
          missingFiltered,
          unresolvedRefs,
          scopes: [...parsed.scopes],
          hidden: hiddenUsed,
          terms: needles,
          results: firstBatch.results,
          ...(topUids ? { topUids } : {}),
          hasMore: !uidsOnly && cursor < activeResults.length,
          loadMore,
          searchMeaning,
        };
      }

      try {
        const first = await runPass(queryText);
        if (!first || first.cancelled) return { cancelled: true };

        let finalResponse = first;
        if (autocorrect && !uidsOnly && ownTargets && ownTargets.length > 0) {
          const wordTargets = ownTargets.filter(
            (t) => t.kind === "word" && !t.quoted && isSuggestibleWord(t.term),
          );
          if (wordTargets.length > 0) {
            if (standalone) standaloneUsedWordCounts = true;
            const counts = await ensureWordCounts(isCancelled);
            if (isCancelled()) return { cancelled: true };
            if (counts) {
              const autoItems = [];
              const corrected = {};
              for (const target of wordTargets) {
                const best = bestSuggestion(target.term, counts);
                if (best && best.distance === 1) {
                  corrected[target.term] = best.word;
                  autoItems.push({
                    term: target.term,
                    suggestion: best.word,
                    kind: "word",
                    distance: 1,
                    index: target.index,
                  });
                }
              }
              if (autoItems.length > 0) {
                const correctedQuery = applySuggestions(queryText, autoItems);
                if (correctedQuery !== queryText) {
                  ownTargets = null;
                  const fixed = await runPass(correctedQuery);
                  if (!fixed || fixed.cancelled) return { cancelled: true };
                  finalResponse = { ...fixed, corrected };
                }
              }
            }
          }
        }

        if (byMeaning && !uidsOnly && typeof finalResponse.searchMeaning === "function") {
          const skipUids = finalResponse.closest
            ? []
            : finalResponse.results.map((item) => item.uid);
          const meaningOut = await finalResponse.searchMeaning({ k: meaningK, skipUids });
          if (meaningOut.cancelled || isCancelled()) return { cancelled: true };
          return {
            ...finalResponse,
            meaning: meaningOut.results,
            meaningTotal: meaningOut.total,
            meaningAvailable: meaningOut.available,
          };
        }

        return finalResponse;
      } finally {
        if (standalone) {
          activeStandalone -= 1;
          if (activeStandalone === 0 && !isWindowOpen()) {
            resetSearchCaches();
            const hasRemainingRefTarget = ownTargets?.some((t) => t.unresolved);
            if (!hasRemainingRefTarget) titlesCache = null;
            finishStandaloneWordCounts();
          }
        }
      }
    },

    // Did-you-mean for the terms the last search of `parsed` found nothing for.
    async suggest(parsed, options = {}) {
      const { isCancelled = () => false, standalone = false } = options;
      if (standalone) activeStandalone += 1;
      try {
        const last = parsed && typeof parsed === "object" ? suggestTargets.get(parsed) : null;
        const suggestions = {};
        const items = [];
        if (!last) return { cancelled: false, suggestions, items };

        const wordTargets = last.targets.filter(
          (t) => t.kind === "word" && !t.quoted && isSuggestibleWord(t.term),
        );
        const refTargets = last.targets.filter((t) => t.kind === "ref" && t.unresolved);

        if (refTargets.length > 0) {
          const titles = await loadTitles(null);
          if (isCancelled()) return { cancelled: true };
          if (titles) {
            for (const target of refTargets) {
              const best = bestTitleSuggestion(target.term, titles.exact.keys());
              if (best) {
                suggestions[target.term] = best.title;
                items.push({
                  term: target.term,
                  suggestion: best.title,
                  kind: "ref",
                  distance: best.distance,
                  index: target.index,
                });
              }
            }
          }
        }

        if (wordTargets.length > 0) {
          if (standalone) standaloneUsedWordCounts = true;
          const counts = await ensureWordCounts(isCancelled);
          if (!counts || isCancelled()) return { cancelled: true };
          for (const target of wordTargets) {
            const best = bestSuggestion(target.term, counts);
            if (best) {
              suggestions[target.term] = best.word;
              items.push({
                term: target.term,
                suggestion: best.word,
                kind: "word",
                distance: best.distance,
                index: target.index,
              });
            }
          }
        }

        return { cancelled: false, suggestions, items };
      } finally {
        if (standalone) {
          activeStandalone -= 1;
          if (activeStandalone === 0 && !isWindowOpen()) {
            titlesCache = null;
            finishStandaloneWordCounts();
          }
        }
      }
    },
  };
}
