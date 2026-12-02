import { LINK_FAN_IN } from "./engine.js";
import { isPatternTerm } from "./query.js";

const EDGES_QUERY = "[:find ?c ?p :where [?p :block/children ?c]]";

const REFS_QUERY = "[:find ?r ?x :where [?r :block/refs ?x] [?x :block/string]]";

const PAGE_REFS_QUERY = "[:find ?r ?p :where [?r :block/refs ?p] [?p :node/title]]";

// Pattern is always passed as a query input, never spliced into query text.
const BLOCK_TERM_QUERY =
  "[:find ?b :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]";

const BLOCK_TERM_TEXT_QUERY =
  "[:find ?b ?s ?t :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)] [(get-else $ ?b :edit/time 0) ?t]]";

const PAGE_TERM_TEXT_QUERY =
  "[:find ?p ?s ?t :in $ ?pat :where [?p :node/title ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)] [(get-else $ ?p :edit/time 0) ?e] [(get-else $ ?p :create/time 0) ?c] [(max ?e ?c) ?t]]";

const PAGE_TITLES_QUERY = "[:find ?p ?title :where [?p :node/title ?title]]";

const PAGE_COUNT_QUERY = "[:find (count ?p) :where [?p :node/title]]";

const REF_BLOCKS_QUERY =
  "[:find ?b ?t :in $ ?p :where [?b :block/refs ?p] [(get-else $ ?b :edit/time 0) ?t]]";

const UIDS_TO_IDS_QUERY = "[:find ?u ?e :in $ [?u ...] :where [?e :block/uid ?u]]";

const ALL_BLOCK_STRINGS_QUERY = "[:find ?b ?s :where [?b :block/string ?s]]";

const PAGE_TIME_PATTERN = "[:db/id :edit/time :create/time]";

const UID_PATTERN = "[:db/id :block/uid]";

const OPEN_STATE_PATTERN = "[:db/id :block/uid :block/open :node/title]";

const CODE_BLOCKS_PATTERN = "^\\s*```";

const PULL_PATTERN =
  "[:db/id :block/uid :block/string :node/title :edit/time :create/time {:block/page [:node/title :block/uid]}]";

export function isSemanticSearchEnabled(roamApi) {
  const data = roamApi?.data;
  if (!data || typeof data.async?.semanticSearch !== "function") return false;
  const flag = data.semanticSearchEnabled;
  if (typeof flag === "function") {
    try {
      return Boolean(flag.call(data));
    } catch {
      return false;
    }
  }
  return Boolean(flag);
}

export function escapeTermPattern(term) {
  if (isPatternTerm(term)) {
    return `(?i)${term.pattern}`;
  }
  return `(?i)${String(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
}

function resolveQueryFn(roamApi) {
  const asyncFastQ = roamApi?.data?.async?.fast?.q;
  if (typeof asyncFastQ === "function") {
    return (query, ...inputs) => asyncFastQ.call(roamApi.data.async.fast, query, ...inputs);
  }
  const syncFastQ = roamApi?.data?.fast?.q;
  if (typeof syncFastQ === "function") {
    return (query, ...inputs) => Promise.resolve(syncFastQ.call(roamApi.data.fast, query, ...inputs));
  }
  throw new Error("Roam fast.q API is unavailable");
}

function resolvePullManyFn(roamApi) {
  const asyncPull = roamApi?.data?.async?.pull_many;
  if (typeof asyncPull === "function") {
    return (pattern, ids) => asyncPull.call(roamApi.data.async, pattern, ids);
  }
  const syncPull = roamApi?.data?.pull_many;
  if (typeof syncPull === "function") {
    return (pattern, ids) => Promise.resolve(syncPull.call(roamApi.data, pattern, ids));
  }
  throw new Error("Roam pull_many API is unavailable");
}

function copyColumnZero(rows) {
  const out = [];
  if (!rows) return out;
  for (let i = 0; i < rows.length; i += 1) {
    out.push(rows[i][0]);
  }
  return out;
}

function splitRows(rows) {
  const ids = [];
  const texts = [];
  const times = [];
  if (rows) {
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      ids.push(row[0]);
      texts.push(row[1]);
      times.push(Number(row[2]) || 0);
    }
  }
  return { ids, texts, times };
}

export function createRoamDataAdapter(roamApi, { yieldTurn } = {}) {
  if (!roamApi?.data) {
    throw new TypeError("A roamAlphaAPI object with data methods is required");
  }

  const runQuery = resolveQueryFn(roamApi);
  const runPullMany = resolvePullManyFn(roamApi);
  const pause = yieldTurn || (() => new Promise((resolve) => globalThis.setTimeout(resolve, 0)));

  return {
    async buildIndex() {
      const edgeRows = await runQuery(EDGES_QUERY);
      const parents = new Map();
      const hasChild = new Set();
      if (edgeRows) {
        for (let i = 0; i < edgeRows.length; i += 1) {
          const row = edgeRows[i];
          parents.set(row[0], row[1]);
          hasChild.add(row[1]);
        }
      }

      await pause();

      const refRows = await runQuery(REFS_QUERY);
      const referrers = new Map();
      if (refRows) {
        for (let i = 0; i < refRows.length; i += 1) {
          const row = refRows[i];
          const referrer = row[0];
          const target = row[1];
          let list = referrers.get(target);
          if (!list) {
            list = [];
            referrers.set(target, list);
          }
          list.push(referrer);
        }
      }

      await pause();

      const pageRefRows = await runQuery(PAGE_REFS_QUERY);
      const pageReferrers = new Map();
      const overCapPages = new Set();
      if (pageRefRows) {
        for (let i = 0; i < pageRefRows.length; i += 1) {
          const row = pageRefRows[i];
          const referrer = row[0];
          const pageId = row[1];
          if (!hasChild.has(pageId) || overCapPages.has(pageId)) continue;
          let list = pageReferrers.get(pageId);
          if (!list) {
            list = [referrer];
            pageReferrers.set(pageId, list);
          } else if (list.length >= LINK_FAN_IN) {
            overCapPages.add(pageId);
            pageReferrers.delete(pageId);
          } else {
            list.push(referrer);
          }
        }
      }

      await pause();

      const codeRows = await runQuery(BLOCK_TERM_QUERY, CODE_BLOCKS_PATTERN);
      const codeBlocks = new Set(copyColumnZero(codeRows));
      return { parents, referrers, pageReferrers, codeBlocks };
    },

    async scanTerm(term) {
      const pattern = escapeTermPattern(term);
      const blockRows = await runQuery(BLOCK_TERM_TEXT_QUERY, pattern);
      const blockCols = splitRows(blockRows);
      const pageRows = await runQuery(PAGE_TERM_TEXT_QUERY, pattern);
      const pageCols = splitRows(pageRows);
      return {
        blocks: blockCols.ids,
        blockTexts: blockCols.texts,
        blockTimes: blockCols.times,
        pages: pageCols.ids,
        pageTexts: pageCols.texts,
        pageTimes: pageCols.times,
      };
    },

    // Blocks that reference page `pageId`, plus the page itself as a page hit.
    async scanRefs(pageId) {
      const rows = await runQuery(REF_BLOCKS_QUERY, pageId);
      const blocks = [];
      const blockTimes = [];
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          blocks.push(rows[i][0]);
          blockTimes.push(Number(rows[i][1]) || 0);
        }
      }
      let pageTime = 0;
      const pulled = await runPullMany(PAGE_TIME_PATTERN, [pageId]);
      const raw = pulled?.[0];
      if (raw) {
        pageTime = Math.max(Number(raw[":edit/time"]) || 0, Number(raw[":create/time"]) || 0);
      }
      return { blocks, blockTimes, pages: [pageId], pageTimes: [pageTime] };
    },

    async pageTitles() {
      const rows = await runQuery(PAGE_TITLES_QUERY);
      const exact = new Map();
      const seenLower = new Map();
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          const id = rows[i][0];
          const title = rows[i][1];
          if (typeof title !== "string") continue;
          exact.set(title, id);
          const lower = title.toLowerCase();
          seenLower.set(lower, seenLower.has(lower) ? null : id);
        }
      }
      const lower = new Map();
      for (const [key, id] of seenLower) {
        if (id !== null) lower.set(key, id);
      }
      return { exact, lower };
    },

    async pageCount() {
      const rows = await runQuery(PAGE_COUNT_QUERY);
      return Number(rows?.[0]?.[0]) || 0;
    },

    async allBlockStrings() {
      const rows = await runQuery(ALL_BLOCK_STRINGS_QUERY);
      const out = [];
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) {
          if (typeof rows[i][1] === "string") out.push(rows[i][1]);
        }
      }
      return out;
    },

    async uidsToIds(uids) {
      const map = new Map();
      const unique = [...new Set((uids || []).filter((u) => typeof u === "string" && u.length > 0))];
      if (unique.length === 0) return map;
      const rows = await runQuery(UIDS_TO_IDS_QUERY, unique);
      if (rows) {
        for (let i = 0; i < rows.length; i += 1) map.set(rows[i][0], rows[i][1]);
      }
      return map;
    },

    async pullOpenState(ids) {
      const map = new Map();
      const unique = [...new Set(ids || [])];
      if (unique.length === 0) return map;
      const pulled = await runPullMany(OPEN_STATE_PATTERN, unique);
      if (!pulled) return map;
      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        if (!raw) continue;
        const id = raw[":db/id"] ?? unique[i];
        map.set(id, {
          id,
          uid: raw[":block/uid"],
          open: raw[":block/open"],
          isPage: typeof raw[":node/title"] === "string",
        });
      }
      return map;
    },

    // Map of node id to uid for the given ids (saved-search refresh pulls nothing else).
    async pullUids(ids) {
      const map = new Map();
      const unique = [...new Set(ids || [])];
      if (unique.length === 0) return map;
      const pulled = await runPullMany(UID_PATTERN, unique);
      if (!pulled) return map;
      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        const uid = raw?.[":block/uid"];
        if (typeof uid !== "string" || uid.length === 0) continue;
        map.set(raw[":db/id"] ?? unique[i], uid);
      }
      return map;
    },

    async expandBlock(uid) {
      const block = roamApi.data?.block;
      if (typeof block?.update !== "function") return false;
      try {
        await block.update({ block: { uid, open: true } });
        return true;
      } catch {
        return false;
      }
    },

    async pullNodes(ids) {
      const unique = [...new Set(ids)];
      const map = new Map();
      if (unique.length === 0) return map;

      const pulled = await runPullMany(PULL_PATTERN, unique);
      if (!pulled) return map;

      for (let i = 0; i < pulled.length; i += 1) {
        const raw = pulled[i];
        if (!raw) continue;
        const rawUid = raw[":block/uid"];
        if (typeof rawUid !== "string" || rawUid.trim().length === 0) continue;
        const title = raw[":node/title"];
        const str = raw[":block/string"];
        const hasTitle = typeof title === "string";
        const hasString = typeof str === "string";
        if (!hasTitle && !hasString) continue;

        const id = raw[":db/id"] ?? unique[i];
        const isPage = hasTitle;
        const pageObj = raw[":block/page"];
        const time = Math.max(Number(raw[":edit/time"]) || 0, Number(raw[":create/time"]) || 0);
        map.set(id, {
          id,
          uid: rawUid,
          isPage,
          text: isPage ? title : str,
          pageTitle: isPage ? title : String(pageObj?.[":node/title"] ?? ""),
          pageUid: isPage ? rawUid : String(pageObj?.[":block/uid"] ?? ""),
          time,
        });
      }

      return map;
    },

    semanticSearchEnabled() {
      return isSemanticSearchEnabled(roamApi);
    },

    async semanticSearch(searchStr, { k = 25 } = {}) {
      if (!isSemanticSearchEnabled(roamApi)) {
        return { available: false, hits: [] };
      }
      const query = String(searchStr ?? "").trim();
      if (query.length === 0) {
        return { available: true, hits: [] };
      }
      try {
        const raw = await roamApi.data.async.semanticSearch({ "search-str": query, k });
        return { available: true, hits: Array.isArray(raw) ? raw : [] };
      } catch {
        return { available: false, hits: [] };
      }
    },
  };
}
