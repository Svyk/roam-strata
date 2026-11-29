const EDGES_QUERY = "[:find ?c ?p :where [?p :block/children ?c]]";

const REFS_QUERY = "[:find ?r ?x :where [?r :block/refs ?x] [?x :block/string]]";

// Pattern is always passed as a query input, never spliced into query text.
const BLOCK_TERM_QUERY =
  "[:find ?b :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]";

const PAGE_TERM_QUERY =
  "[:find ?p :in $ ?pat :where [?p :node/title ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]";

const CODE_BLOCKS_PATTERN = "^\\s*```";

const PULL_PATTERN =
  "[:db/id :block/uid :block/string :node/title {:block/page [:node/title :block/uid]}]";

export function escapeTermPattern(term) {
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
      if (edgeRows) {
        for (let i = 0; i < edgeRows.length; i += 1) {
          const row = edgeRows[i];
          parents.set(row[0], row[1]);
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

      const codeRows = await runQuery(BLOCK_TERM_QUERY, CODE_BLOCKS_PATTERN);
      const codeBlocks = new Set(copyColumnZero(codeRows));
      return { parents, referrers, codeBlocks };
    },

    async scanTerm(term) {
      const pattern = escapeTermPattern(term);
      const blockRows = await runQuery(BLOCK_TERM_QUERY, pattern);
      const blocks = copyColumnZero(blockRows);
      const pageRows = await runQuery(PAGE_TERM_QUERY, pattern);
      const pages = copyColumnZero(pageRows);
      return { blocks, pages };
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
        map.set(id, {
          id,
          uid: rawUid,
          isPage,
          text: isPage ? title : str,
          pageTitle: isPage ? title : String(pageObj?.[":node/title"] ?? ""),
          pageUid: isPage ? rawUid : String(pageObj?.[":block/uid"] ?? ""),
        });
      }

      return map;
    },
  };
}
