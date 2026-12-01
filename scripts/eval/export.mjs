#!/usr/bin/env node
import { chmod, mkdir, mkdtemp, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_CDP_URL = "http://127.0.0.1:9223";
export const CHUNK_CHARS = 2 * 1024 * 1024;
export const TEMP_DIR_PREFIX = "strata-eval-";

export function parseArgs(argv) {
  const opts = {
    graph: null,
    out: null,
    cdpUrl: DEFAULT_CDP_URL,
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
    } else if (arg === "--out") {
      opts.out = argv[++i] ?? null;
    } else if (arg.startsWith("--out=")) {
      opts.out = arg.slice("--out=".length);
    } else if (arg === "--cdp") {
      opts.cdpUrl = argv[++i] ?? DEFAULT_CDP_URL;
    } else if (arg.startsWith("--cdp=")) {
      opts.cdpUrl = arg.slice("--cdp=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

export function requireWebSocket(wsImpl = globalThis.WebSocket) {
  if (typeof wsImpl !== "function") {
    throw new Error(
      `Global WebSocket is required for CDP export (Node >= 22). Current Node: ${process.version}.`,
    );
  }
  return wsImpl;
}

export function pickPageTarget(targets, graphName) {
  if (!graphName || typeof graphName !== "string") {
    throw new Error("A non-empty --graph <name> is required.");
  }
  const pages = (Array.isArray(targets) ? targets : []).filter(
    (t) => t && t.type === "page" && typeof t.title === "string",
  );
  const matching = pages.filter(
    (t) => t.title.startsWith(graphName) && typeof t.webSocketDebuggerUrl === "string",
  );
  if (matching.length === 0) {
    const available = pages.map((t) => JSON.stringify(t.title)).join(", ") || "(none)";
    throw new Error(
      `No Roam page target whose title starts with ${JSON.stringify(graphName)}. Available pages: ${available}`,
    );
  }

  const exact = matching.find((t) => t.title === graphName);
  if (exact) return exact;

  const delimited = matching.find((t) => {
    const next = t.title[graphName.length];
    return next === " " || next === "-" || next === "|" || next === "\u2014" || next === "\u2013";
  });
  return delimited || matching[0];
}

export function sanitizeGraphFilename(graphName) {
  const cleaned = String(graphName || "graph")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "graph";
}

export async function createTempSnapshotPath(graphName, baseTmpDir = tmpdir()) {
  const dir = await mkdtemp(join(baseTmpDir, TEMP_DIR_PREFIX));
  await chmod(dir, 0o700);
  return {
    dir,
    filePath: join(dir, `${sanitizeGraphFilename(graphName)}.json`),
  };
}

async function writeAll(handle, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const { bytesWritten } = await handle.write(buf, offset, buf.length - offset);
    offset += bytesWritten;
  }
}

export async function writeSnapshotFile(chunksOrString, { graphName = "graph", outPath = null, baseTmpDir = tmpdir() } = {}) {
  let targetPath;
  if (outPath) {
    targetPath = resolve(outPath);
    await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  } else {
    const created = await createTempSnapshotPath(graphName, baseTmpDir);
    targetPath = created.filePath;
  }

  const handle = await open(targetPath, "w", 0o600);
  let bytes = 0;
  try {
    if (typeof chunksOrString === "string") {
      const buf = Buffer.from(chunksOrString, "utf8");
      await writeAll(handle, buf);
      bytes += buf.length;
    } else {
      for await (const chunk of chunksOrString) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        await writeAll(handle, buf);
        bytes += buf.length;
      }
    }
  } finally {
    await handle.close();
  }
  await chmod(targetPath, 0o600);
  return { filePath: targetPath, bytes };
}

export function buildExportExpression(graphName) {
  const fallbackGraph = JSON.stringify(String(graphName || ""));
  return `(async () => {
    const api = window.roamAlphaAPI;
    if (!api || !api.data) {
      throw new Error("window.roamAlphaAPI.data is unavailable on this page");
    }
    const runQ = typeof api.data?.async?.fast?.q === "function"
      ? (q) => api.data.async.fast.q(q)
      : (q) => Promise.resolve(api.data.fast.q(q));

    const pageRows = await runQ(
      "[:find ?p ?u ?title ?et ?ct :where [?p :node/title ?title] [?p :block/uid ?u] [(get-else $ ?p :edit/time 0) ?et] [(get-else $ ?p :create/time 0) ?ct]]"
    );
    const blockRows = await runQ(
      "[:find ?b ?u ?s ?et :where [?b :block/string ?s] [?b :block/uid ?u] [(get-else $ ?b :edit/time 0) ?et]]"
    );
    const edgeRows = await runQ(
      "[:find ?c ?p :where [?p :block/children ?c]]"
    );
    const refRows = await runQ(
      "[:find ?b ?r :where [?b :block/refs ?r]]"
    );

    const parentMap = new Map();
    if (edgeRows) {
      for (let i = 0; i < edgeRows.length; i += 1) {
        parentMap.set(edgeRows[i][0], edgeRows[i][1]);
      }
    }

    const refsMap = new Map();
    if (refRows) {
      for (let i = 0; i < refRows.length; i += 1) {
        const src = refRows[i][0];
        const dst = refRows[i][1];
        let list = refsMap.get(src);
        if (!list) {
          list = [];
          refsMap.set(src, list);
        }
        list.push(dst);
      }
    }

    const seen = new Set();
    const nodes = [];

    if (pageRows) {
      for (let i = 0; i < pageRows.length; i += 1) {
        const row = pageRows[i];
        const id = row[0];
        const uid = row[1];
        const title = row[2];
        const editTime = Number(row[3]) || 0;
        const createTime = Number(row[4]) || 0;
        if (seen.has(id) || typeof uid !== "string" || typeof title !== "string") continue;
        seen.add(id);
        nodes.push({
          id,
          uid,
          parent: parentMap.has(id) ? parentMap.get(id) : null,
          text: title,
          isPage: true,
          time: Math.max(editTime, createTime),
          refs: refsMap.get(id) || [],
        });
      }
    }

    if (blockRows) {
      for (let i = 0; i < blockRows.length; i += 1) {
        const row = blockRows[i];
        const id = row[0];
        const uid = row[1];
        const str = row[2];
        const editTime = Number(row[3]) || 0;
        if (seen.has(id) || typeof uid !== "string" || typeof str !== "string") continue;
        seen.add(id);
        nodes.push({
          id,
          uid,
          parent: parentMap.has(id) ? parentMap.get(id) : null,
          text: str,
          isPage: false,
          time: editTime,
          refs: refsMap.get(id) || [],
        });
      }
    }

    const json = JSON.stringify({
      graph: api.graph?.name || ${fallbackGraph},
      exportedAt: new Date().toISOString(),
      nodes,
    });
    return { json, length: json.length, nodeCount: nodes.length };
  })()`;
}

function createCdpClient(wsUrl, wsImpl) {
  const Ws = requireWebSocket(wsImpl);
  return new Promise((resolveClient, rejectClient) => {
    const ws = new Ws(wsUrl);
    let nextId = 1;
    let opened = false;
    const pending = new Map();

    const failAll = (err) => {
      for (const { reject } of pending.values()) {
        reject(err);
      }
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

export async function exportGraph({
  graphName,
  outPath = null,
  cdpUrl = DEFAULT_CDP_URL,
  fetchImpl = globalThis.fetch,
  wsImpl = globalThis.WebSocket,
  baseTmpDir = tmpdir(),
  chunkChars = CHUNK_CHARS,
} = {}) {
  requireWebSocket(wsImpl);
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch is required for CDP discovery.");
  }

  const listUrl = `${String(cdpUrl).replace(/\/+$/, "")}/json/list`;
  const res = await fetchImpl(listUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch CDP targets from ${listUrl}: HTTP ${res.status}`);
  }
  const targets = await res.json();
  const target = pickPageTarget(targets, graphName);

  const client = await createCdpClient(target.webSocketDebuggerUrl, wsImpl);
  let objectId = null;
  try {
    const evalResult = await client.send("Runtime.evaluate", {
      expression: buildExportExpression(graphName),
      awaitPromise: true,
      returnByValue: false,
    });
    if (evalResult.exceptionDetails) {
      throw formatCdpException(evalResult.exceptionDetails);
    }
    objectId = evalResult.result?.objectId;
    if (!objectId) {
      throw new Error("CDP Runtime.evaluate did not return a payload object handle.");
    }

    const metaRes = await client.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: "function() { return { length: this.length, nodeCount: this.nodeCount }; }",
      returnByValue: true,
    });
    if (metaRes.exceptionDetails) {
      throw formatCdpException(metaRes.exceptionDetails);
    }
    const { length, nodeCount } = metaRes.result.value;

    async function* readChunks() {
      for (let start = 0; start < length; start += chunkChars) {
        const end = Math.min(length, start + chunkChars);
        const sliceRes = await client.send("Runtime.callFunctionOn", {
          objectId,
          functionDeclaration: "function(s, e) { return this.json.slice(s, e); }",
          arguments: [{ value: start }, { value: end }],
          returnByValue: true,
        });
        if (sliceRes.exceptionDetails) {
          throw formatCdpException(sliceRes.exceptionDetails);
        }
        yield sliceRes.result.value;
      }
    }

    const { filePath, bytes } = await writeSnapshotFile(readChunks(), {
      graphName,
      outPath,
      baseTmpDir,
    });

    return {
      filePath,
      bytes,
      nodeCount,
      targetTitle: target.title,
    };
  } finally {
    if (objectId) {
      try {
        await client.send("Runtime.releaseObject", { objectId });
      } catch {
        // ignore release error
      }
    }
    client.close();
  }
}

function printUsage() {
  process.stderr.write(
    [
      "Usage: node scripts/eval/export.mjs --graph <name> [--out <file>] [--cdp http://127.0.0.1:9223]",
      "",
      "Exports a Roam graph snapshot over CDP into a 0o700 temp directory (file mode 0o600).",
      "Prints the written snapshot path to stdout.",
      "For encrypted graphs (such as Svy), pass the path directly to run.mjs --delete.",
      "",
    ].join("\n"),
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.graph) {
    printUsage();
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const result = await exportGraph({
    graphName: opts.graph,
    outPath: opts.out,
    cdpUrl: opts.cdpUrl,
  });

  process.stderr.write(
    `Exported ${result.nodeCount} nodes (${(result.bytes / (1024 * 1024)).toFixed(2)} MiB) from ${JSON.stringify(result.targetTitle)}\n`,
  );
  if (/^svy$/i.test(opts.graph.trim())) {
    process.stderr.write("Note: Svy is encrypted; run eval with --delete so the snapshot is removed.\n");
  }
  process.stdout.write(`${result.filePath}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
