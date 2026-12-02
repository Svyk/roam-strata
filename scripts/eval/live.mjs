#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_CDP_URL, pickPageTarget, requireWebSocket } from "./export.mjs";
import { computeMetrics } from "./run.mjs";

const thisDir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUNDLE_PATH = resolve(thisDir, "../../extension.js");
export const DEFAULT_SUBTREE_DEPTH = 4;
export const TOP_STRATA_LIMIT = 10;
export const MEANING_DISPLAY_LIMIT = 10;
export const NEAR_FIRST_TOP_LIMIT = 5;
export const WEAK_MEANING_DISPLAY_LIMIT = 5;
export const WEAK_POINTS = 50;

export function parseArgs(argv) {
  const opts = {
    graph: null,
    file: null,
    cdpUrl: DEFAULT_CDP_URL,
    bundle: DEFAULT_BUNDLE_PATH,
    levels: 4,
    subtreeDepth: DEFAULT_SUBTREE_DEPTH,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--graph") {
      opts.graph = argv[++i] ?? null;
    } else if (arg.startsWith("--graph=")) {
      opts.graph = arg.slice("--graph=".length);
    } else if (arg === "--file" || arg === "--paraphrase" || arg === "--queries") {
      opts.file = argv[++i] ?? null;
    } else if (arg.startsWith("--file=")) {
      opts.file = arg.slice("--file=".length);
    } else if (arg.startsWith("--paraphrase=")) {
      opts.file = arg.slice("--paraphrase=".length);
    } else if (arg.startsWith("--queries=")) {
      opts.file = arg.slice("--queries=".length);
    } else if (arg === "--cdp") {
      opts.cdpUrl = argv[++i] ?? DEFAULT_CDP_URL;
    } else if (arg.startsWith("--cdp=")) {
      opts.cdpUrl = arg.slice("--cdp=".length);
    } else if (arg === "--bundle") {
      opts.bundle = argv[++i] ?? DEFAULT_BUNDLE_PATH;
    } else if (arg.startsWith("--bundle=")) {
      opts.bundle = arg.slice("--bundle=".length);
    } else if (arg === "--levels") {
      opts.levels = Number(argv[++i]);
    } else if (arg.startsWith("--levels=")) {
      opts.levels = Number(arg.slice("--levels=".length));
    } else if (arg === "--subtree-depth") {
      opts.subtreeDepth = Number(argv[++i]);
    } else if (arg.startsWith("--subtree-depth=")) {
      opts.subtreeDepth = Number(arg.slice("--subtree-depth=".length));
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(opts.levels) || opts.levels < 1) {
    throw new Error(`Invalid --levels value: ${opts.levels}`);
  }
  if (!Number.isInteger(opts.subtreeDepth) || opts.subtreeDepth < 0) {
    throw new Error(`Invalid --subtree-depth value: ${opts.subtreeDepth}`);
  }

  return opts;
}

export function parseParaphraseQueries(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(data)
    ? data
    : (Array.isArray(data?.queries) ? data.queries : (Array.isArray(data?.items) ? data.items : null));
  if (!list) {
    throw new TypeError("Paraphrase query file must contain a JSON array of { targetUid, query } objects.");
  }
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (
      !item
      || typeof item !== "object"
      || typeof item.targetUid !== "string"
      || item.targetUid.trim().length === 0
      || typeof item.query !== "string"
      || item.query.trim().length === 0
    ) {
      throw new TypeError(`Invalid paraphrase entry at index ${i}: expected { targetUid, query } with non-empty strings.`);
    }
    out.push({ targetUid: item.targetUid.trim(), query: item.query.trim() });
  }
  return out;
}

export function isHitInSubtree(rowId, targetId, parentsMap, maxDepth = DEFAULT_SUBTREE_DEPTH) {
  if (rowId === undefined || rowId === null || targetId === undefined || targetId === null) return false;
  if (rowId === targetId) return true;
  if (!(parentsMap instanceof Map) || maxDepth <= 0) return false;
  let cur = rowId;
  const seen = new Set([cur]);
  for (let step = 0; step < maxDepth; step += 1) {
    const parent = parentsMap.get(cur);
    if (parent === undefined || seen.has(parent)) return false;
    if (parent === targetId) return true;
    seen.add(parent);
    cur = parent;
  }
  return false;
}

export function buildDisplayedLayout(
  strataUids,
  semanticUids,
  {
    topLimit = TOP_STRATA_LIMIT,
    meaningLimit = MEANING_DISPLAY_LIMIT,
    weakTopLimit = NEAR_FIRST_TOP_LIMIT,
    weakMeaningLimit = WEAK_MEANING_DISPLAY_LIMIT,
    weak = false,
    nearFirst = false,
  } = {},
) {
  const strata = Array.isArray(strataUids) ? strataUids : [];
  const semantic = Array.isArray(semanticUids) ? semanticUids : [];
  if (weak || strata.length === 0) {
    if (nearFirst && strata.length > 0) {
      const top = strata.slice(0, weakTopLimit);
      const topSet = new Set(top);
      const meaning = semantic.filter((uid) => !topSet.has(uid)).slice(0, weakMeaningLimit);
      const tail = strata.slice(weakTopLimit);
      return [...top, ...meaning, ...tail];
    }
    const meaning = semantic.slice(0, weakMeaningLimit);
    return [...meaning, ...strata];
  }
  const top = strata.slice(0, topLimit);
  const topSet = new Set(top);
  const meaning = semantic.filter((uid) => !topSet.has(uid)).slice(0, meaningLimit);
  const tail = strata.slice(topLimit);
  return [...top, ...meaning, ...tail];
}

export function findSubtreeHitRank(rowUids, targetUid, uidToId, parentsMap, maxDepth = DEFAULT_SUBTREE_DEPTH) {
  if (!Array.isArray(rowUids) || typeof targetUid !== "string" || targetUid.length === 0) return null;
  const targetId = uidToId instanceof Map ? uidToId.get(targetUid) : undefined;
  for (let i = 0; i < rowUids.length; i += 1) {
    const uid = rowUids[i];
    if (uid === targetUid) return i + 1;
    if (targetId !== undefined && uidToId instanceof Map) {
      const rowId = uidToId.get(uid);
      if (isHitInSubtree(rowId, targetId, parentsMap, maxDepth)) return i + 1;
    }
  }
  return null;
}

function createCdpClient(wsUrl, wsImpl) {
  const Ws = requireWebSocket(wsImpl);
  return new Promise((resolveClient, rejectClient) => {
    const ws = new Ws(wsUrl);
    let nextId = 1;
    let opened = false;
    const pending = new Map();

    const failAll = (err) => {
      for (const { reject } of pending.values()) reject(err);
      pending.clear();
    };

    ws.addEventListener("open", () => {
      opened = true;
      resolveClient({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((resolveReq, rejectReq) => {
            pending.set(id, { resolve: resolveReq, reject: rejectReq });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try {
            ws.close();
          } catch {
            // ignore close error
          }
        },
      });
    });

    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
      } catch {
        return;
      }
      if (!msg || typeof msg.id !== "number") return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
      } else {
        entry.resolve(msg.result);
      }
    });

    ws.addEventListener("error", (event) => {
      const err = new Error(`CDP WebSocket error: ${event?.message || "connection failed"}`);
      if (!opened) rejectClient(err);
      failAll(err);
    });

    ws.addEventListener("close", () => {
      const err = new Error("CDP WebSocket closed before response");
      if (!opened) rejectClient(err);
      failAll(err);
    });
  });
}

function formatCdpException(exceptionDetails) {
  const text = exceptionDetails?.exception?.description
    || exceptionDetails?.text
    || "Unknown evaluation error";
  return new Error(`Roam page evaluation failed: ${text}`);
}

export function buildLiveSetupExpression(bundleCode, { levels = 4 } = {}) {
  const codeLiteral = JSON.stringify(String(bundleCode));
  const levelsLiteral = JSON.stringify(Number(levels) || 4);
  return `(async () => {
    const api = window.roamAlphaAPI;
    if (!api || !api.data) {
      throw new Error("window.roamAlphaAPI.data is unavailable on this page");
    }

    const saved = {
      hasVersion: Object.prototype.hasOwnProperty.call(window, "__ROAM_STRATA_VERSION"),
      version: window.__ROAM_STRATA_VERSION,
      hasTools: Object.prototype.hasOwnProperty.call(window, "RoamExtensionTools"),
      hadStrataTool: Boolean(
        window.RoamExtensionTools
        && Object.prototype.hasOwnProperty.call(window.RoamExtensionTools, "roam-strata")
      ),
      strataTool: window.RoamExtensionTools ? window.RoamExtensionTools["roam-strata"] : undefined,
      hasTest: Object.prototype.hasOwnProperty.call(window, "__STRATA_TEST__"),
      test: window.__STRATA_TEST__,
    };

    const settingsStore = new Map();
    const commands = new Map();
    const extensionAPI = {
      __test: true,
      settings: {
        canSet: true,
        get: (k) => (settingsStore.has(k) ? settingsStore.get(k) : null),
        set: async (k, v) => { settingsStore.set(k, v); return null; },
        panel: { create: async () => null },
      },
      ui: {
        commandPalette: {
          addCommand: async ({ label, callback }) => { commands.set(label, callback); return null; },
          removeCommand: async ({ label }) => { commands.delete(label); return null; },
        },
      },
    };

    const blob = new Blob([${codeLiteral}], { type: "text/javascript" });
    const blobUrl = URL.createObjectURL(blob);
    let mod = null;
    let cleanup = null;
    let tornDown = false;

    const teardown = async () => {
      if (tornDown) return true;
      tornDown = true;
      try {
        if (typeof cleanup === "function") await cleanup();
      } catch {}
      try {
        if (typeof mod?.onunload === "function") await mod.onunload();
      } catch {}
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {}
      if (saved.hasVersion) window.__ROAM_STRATA_VERSION = saved.version;
      else delete window.__ROAM_STRATA_VERSION;
      if (saved.hasTools) {
        if (saved.hadStrataTool) {
          window.RoamExtensionTools = window.RoamExtensionTools || {};
          window.RoamExtensionTools["roam-strata"] = saved.strataTool;
        } else if (window.RoamExtensionTools) {
          delete window.RoamExtensionTools["roam-strata"];
        }
      } else {
        delete window.RoamExtensionTools;
      }
      if (saved.hasTest) window.__STRATA_TEST__ = saved.test;
      else delete window.__STRATA_TEST__;
      return true;
    };

    try {
      mod = await import(blobUrl);
      cleanup = await mod.onload({ extensionAPI, extension: { version: "live-eval" } });
      if (typeof commands.get("Strata: Search across blocks") !== "function") {
        throw new Error('Injected bundle did not register "Strata: Search across blocks"');
      }
      const hook = window.__STRATA_TEST__;
      if (!hook || typeof hook.getSession !== "function") {
        throw new Error("Injected bundle did not expose window.__STRATA_TEST__");
      }

      const session = hook.getSession();
      const runQ = typeof api.data?.async?.fast?.q === "function"
        ? (q, ...args) => api.data.async.fast.q(q, ...args)
        : (q, ...args) => Promise.resolve(api.data.fast.q(q, ...args));
      const edgeRows = await runQ("[:find ?c ?p :where [?p :block/children ?c]]");
      const parents = new Map();
      if (edgeRows) {
        for (let i = 0; i < edgeRows.length; i += 1) {
          parents.set(edgeRows[i][0], edgeRows[i][1]);
        }
      }

      await session.search("__strata_live_eval_warmup__", {
        maxLevels: ${levelsLiteral},
        limit: 1,
        autocorrect: false,
        frecency: false,
      });

      return {
        graph: String(api.graph?.name || ""),
        async runOne(targetUid, query, maxLevels, subtreeDepth) {
          const t0 = performance.now();
          const response = await session.search(query, {
            maxLevels,
            limit: 50,
            autocorrect: true,
            frecency: false,
          });
          const strataMs = performance.now() - t0;

          const strataUids = [];
          let bestStrataPoints = 0;
          const hasStrataRows = Boolean(
            response && !response.cancelled && !response.closest && (response.results?.length || 0) > 0,
          );
          if (response && !response.cancelled) {
            if (Array.isArray(response.likely)) {
              for (let i = 0; i < response.likely.length; i += 1) {
                strataUids.push(response.likely[i].uid);
              }
            }
            let batch = response.results || [];
            let more = Boolean(response.hasMore);
            let pages = 0;
            while (true) {
              for (let i = 0; i < batch.length; i += 1) {
                strataUids.push(batch[i].uid);
                if (!response.closest && typeof batch[i].points === "number" && batch[i].points > bestStrataPoints) {
                  bestStrataPoints = batch[i].points;
                }
              }
              if (!more || pages >= 4 || typeof response.loadMore !== "function") break;
              const next = await response.loadMore(200);
              pages += 1;
              if (!next || next.cancelled || !next.results || next.results.length === 0) break;
              batch = next.results;
              more = Boolean(next.hasMore);
            }
            if (Array.isArray(response.groups)) {
              for (let g = 0; g < response.groups.length; g += 1) {
                const rows = response.groups[g]?.results || [];
                for (let i = 0; i < rows.length; i += 1) strataUids.push(rows[i].uid);
              }
            }
          }

          const t1 = performance.now();
          const meaningOut = response && typeof response.searchMeaning === "function"
            ? await response.searchMeaning({ k: 25, skipUids: [] })
            : { available: false, results: [] };
          const semanticMs = performance.now() - t1;
          const semanticUids = (meaningOut?.results || []).map((r) => r.uid);

          const bestPts = !hasStrataRows
            ? 0
            : (typeof response.bestPoints === "number" ? response.bestPoints : bestStrataPoints);
          const isWeakLayout = !hasStrataRows || bestPts < ${WEAK_POINTS};
          const nearFirst = Boolean(isWeakLayout && response?.nearFirst);
          let layoutUids;
          if (isWeakLayout) {
            if (nearFirst && strataUids.length > 0) {
              const top5 = strataUids.slice(0, ${NEAR_FIRST_TOP_LIMIT});
              const top5Set = new Set(top5);
              const meaningShown = semanticUids.filter((u) => !top5Set.has(u)).slice(0, ${WEAK_MEANING_DISPLAY_LIMIT});
              layoutUids = [...top5, ...meaningShown, ...strataUids.slice(${NEAR_FIRST_TOP_LIMIT})];
            } else {
              const meaningShown = semanticUids.slice(0, ${WEAK_MEANING_DISPLAY_LIMIT});
              layoutUids = [...meaningShown, ...strataUids];
            }
          } else {
            const top10 = strataUids.slice(0, ${TOP_STRATA_LIMIT});
            const top10Set = new Set(top10);
            const meaningShown = semanticUids.filter((u) => !top10Set.has(u)).slice(0, ${MEANING_DISPLAY_LIMIT});
            layoutUids = [...top10, ...meaningShown, ...strataUids.slice(${TOP_STRATA_LIMIT})];
          }

          const allUids = [...new Set([targetUid, ...strataUids, ...semanticUids])];
          const uidToId = await session.uidsToIds(allUids);
          const targetId = uidToId.get(targetUid);

          const inSubtree = (rowUid) => {
            if (rowUid === targetUid) return true;
            if (targetId === undefined) return false;
            const rowId = uidToId.get(rowUid);
            if (rowId === undefined) return false;
            let cur = rowId;
            const seen = new Set([cur]);
            for (let step = 0; step < subtreeDepth; step += 1) {
              const p = parents.get(cur);
              if (p === undefined || seen.has(p)) return false;
              if (p === targetId) return true;
              seen.add(p);
              cur = p;
            }
            return false;
          };

          const rankOf = (list) => {
            for (let i = 0; i < list.length; i += 1) {
              if (inSubtree(list[i])) return i + 1;
            }
            return null;
          };

          return {
            strataRank: rankOf(strataUids),
            semanticRank: rankOf(semanticUids),
            layoutRank: rankOf(layoutUids),
            strataMs,
            semanticMs,
            layoutMs: strataMs + semanticMs,
            meaningAvailable: Boolean(meaningOut?.available),
            weakLayout: isWeakLayout,
            nearFirst,
            searchSurprise: Number(response?.searchSurprise) || 0,
          };
        },
        teardown,
      };
    } catch (err) {
      await teardown();
      throw err;
    }
  })()`;
}

export function summarizeLiveOutcomes(outcomes) {
  const list = Array.isArray(outcomes) ? outcomes : [];
  const strataOutcomes = list.map((o) => ({ rank: o.strataRank, latencyMs: o.strataMs }));
  const semanticOutcomes = list.map((o) => ({ rank: o.semanticRank, latencyMs: o.semanticMs }));
  const layoutOutcomes = list.map((o) => ({ rank: o.layoutRank, latencyMs: o.layoutMs }));
  const unavailableCount = list.filter((o) => o.meaningAvailable === false).length;

  return {
    strata: computeMetrics(strataOutcomes),
    semantic: computeMetrics(semanticOutcomes),
    layout: computeMetrics(layoutOutcomes),
    unavailableCount,
  };
}

export async function runLiveEval({
  graphName,
  queries,
  bundleCode,
  cdpUrl = DEFAULT_CDP_URL,
  levels = 4,
  subtreeDepth = DEFAULT_SUBTREE_DEPTH,
  fetchImpl = globalThis.fetch,
  wsImpl = globalThis.WebSocket,
} = {}) {
  requireWebSocket(wsImpl);
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch is required for CDP discovery.");
  }
  const cleanQueries = parseParaphraseQueries(queries);

  const listUrl = `${String(cdpUrl).replace(/\/+$/, "")}/json/list`;
  const res = await fetchImpl(listUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch CDP targets from ${listUrl}: HTTP ${res.status}`);
  }
  const targets = await res.json();
  const target = pickPageTarget(targets, graphName);

  const client = await createCdpClient(target.webSocketDebuggerUrl, wsImpl);
  let runnerObjectId = null;
  try {
    const setupRes = await client.send("Runtime.evaluate", {
      expression: buildLiveSetupExpression(bundleCode, { levels }),
      awaitPromise: true,
      returnByValue: false,
    });
    if (setupRes.exceptionDetails) {
      throw formatCdpException(setupRes.exceptionDetails);
    }
    runnerObjectId = setupRes.result?.objectId;
    if (!runnerObjectId) {
      throw new Error("CDP setup did not return a runner handle.");
    }

    const metaRes = await client.send("Runtime.callFunctionOn", {
      objectId: runnerObjectId,
      functionDeclaration: "function() { return { graph: this.graph }; }",
      returnByValue: true,
    });
    if (metaRes.exceptionDetails) {
      throw formatCdpException(metaRes.exceptionDetails);
    }
    const resolvedGraph = metaRes.result?.value?.graph || graphName;

    const outcomes = [];
    for (let i = 0; i < cleanQueries.length; i += 1) {
      const { targetUid, query } = cleanQueries[i];
      const runRes = await client.send("Runtime.callFunctionOn", {
        objectId: runnerObjectId,
        functionDeclaration: "function(uid, q, lv, depth) { return this.runOne(uid, q, lv, depth); }",
        arguments: [
          { value: targetUid },
          { value: query },
          { value: levels },
          { value: subtreeDepth },
        ],
        awaitPromise: true,
        returnByValue: true,
      });
      if (runRes.exceptionDetails) {
        throw formatCdpException(runRes.exceptionDetails);
      }
      outcomes.push(runRes.result.value);
    }

    const summary = summarizeLiveOutcomes(outcomes);
    return {
      scenario: "paraphrase",
      graph: resolvedGraph,
      targetTitle: target.title,
      config: {
        queries: cleanQueries.length,
        levels,
        subtreeDepth,
      },
      modes: {
        strata: summary.strata,
        semantic: summary.semantic,
        layout: summary.layout,
      },
      unavailableCount: summary.unavailableCount,
    };
  } finally {
    if (runnerObjectId) {
      try {
        await client.send("Runtime.callFunctionOn", {
          objectId: runnerObjectId,
          functionDeclaration: "function() { return this.teardown(); }",
          awaitPromise: true,
          returnByValue: true,
        });
      } catch {
        // ignore teardown error on closed page
      }
      try {
        await client.send("Runtime.releaseObject", { objectId: runnerObjectId });
      } catch {
        // ignore release error
      }
    }
    client.close();
  }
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

export function formatLiveTable(report) {
  const lines = [];
  const graphLabel = report.graph ? `${report.graph} ` : "";
  lines.push(
    `Strata live eval (${report.scenario}): ${graphLabel}· queries=${report.config.queries} · levels=${report.config.levels} · subtree<=${report.config.subtreeDepth}`,
  );
  if (report.unavailableCount > 0) {
    lines.push(
      `Warning: Roam semantic search was unavailable on ${report.unavailableCount}/${report.config.queries} queries.`,
    );
  }
  lines.push("");

  const headers = ["Mode", "N", "S@1", "S@10", "MRR", "Med ms"];
  const entries = [
    ["strata", report.modes.strata],
    ["semantic", report.modes.semantic],
    ["layout (weak->surprise gate, else after 10)", report.modes.layout],
  ];
  const rows = entries.map(([label, m]) => [
    label,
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
  return `${lines.join("\n")}\n`;
}

function printUsage() {
  process.stderr.write(
    [
      "Usage: node scripts/eval/live.mjs --graph <name> --file <paraphrase.json> [--levels 4] [--cdp http://127.0.0.1:9223] [--bundle extension.js] [--json]",
      "",
      "Runs paraphrase queries against a live Roam Desktop page over CDP using the built extension.js bundle.",
      "Scores Strata rows only, semantic search only, and the displayed layout (weak -> surprise gate 5+5+rest or 5+near, else Strata 1-10, 10 meaning, Strata 11+).",
      "Prints only metrics; never writes graph text to disk.",
      "",
    ].join("\n"),
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.graph || !opts.file) {
    printUsage();
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const [rawQueries, bundleCode] = await Promise.all([
    readFile(resolve(opts.file), "utf8"),
    readFile(resolve(opts.bundle), "utf8"),
  ]);
  const queries = parseParaphraseQueries(rawQueries);

  const report = await runLiveEval({
    graphName: opts.graph,
    queries,
    bundleCode,
    cdpUrl: opts.cdpUrl,
    levels: opts.levels,
    subtreeDepth: opts.subtreeDepth,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatLiveTable(report));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
