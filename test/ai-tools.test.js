import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  createStrataExtensionTools,
  EXTENSION_TOOLS_KEY,
  installStrataExtensionTools,
  MAX_DESCRIPTION_LENGTH,
  MAX_GUIDE_LENGTH,
  MAX_TEXT_LENGTH,
} from "../src/ai-tools.js";
import { createSearchSession } from "../src/search.js";

function makeRuntime(nodesList, settings = { levels: 4, searchCode: false }) {
  const nodes = new Map();
  const parents = new Map();
  const codeBlocks = new Set();
  for (const n of nodesList) {
    nodes.set(n.id, n);
    if (n.parentId !== undefined) parents.set(n.id, n.parentId);
    if (n.isCode) codeBlocks.add(n.id);
  }
  const pageOf = (id) => {
    let cur = id;
    while (parents.has(cur)) cur = parents.get(cur);
    return nodes.get(cur);
  };

  const adapter = {
    async buildIndex() {
      return { parents: new Map(parents), codeBlocks: new Set(codeBlocks) };
    },
    async scanTerm(term) {
      const needle = term.toLowerCase();
      const blocks = [];
      const pages = [];
      for (const n of nodes.values()) {
        if (n.text.toLowerCase().includes(needle)) {
          if (n.isPage) pages.push(n.id);
          else blocks.push(n.id);
        }
      }
      return { blocks, pages };
    },
    async pullNodes(ids) {
      const map = new Map();
      for (const id of ids) {
        const n = nodes.get(id);
        if (!n) continue;
        const page = pageOf(id);
        map.set(id, {
          id: n.id,
          uid: n.uid,
          isPage: Boolean(n.isPage),
          text: n.text,
          pageTitle: page ? page.text : "",
          pageUid: page ? page.uid : "",
        });
      }
      return map;
    },
  };

  const session = createSearchSession({ adapter, yieldTurn: () => Promise.resolve() });
  return {
    getSession: () => session,
    getSettings: () => settings,
  };
}

test("registry entry matches Tool Hub shape, group, readOnly flag, and length limits", () => {
  const entry = createStrataExtensionTools({ runtime: null, version: "0.1.0" });

  assert.equal(EXTENSION_TOOLS_KEY, "roam-strata");
  assert.equal(entry.name, "Strata");
  assert.equal(entry.version, "0.1.0");
  assert.equal(entry.group, "Search");
  assert.ok(entry.description.length > 0 && entry.description.length <= MAX_DESCRIPTION_LENGTH);
  assert.ok(entry.guide.length > 0 && entry.guide.length <= MAX_GUIDE_LENGTH);
  assert.match(entry.guide, /blocks under it/i);
  assert.match(entry.description, /blocks under it/i);

  assert.equal(entry.tools.length, 1);
  const [tool] = entry.tools;
  assert.equal(tool.name, "strata_search");
  assert.equal(tool.readOnly, true);
  assert.ok(tool.description.length > 0 && tool.description.length <= MAX_DESCRIPTION_LENGTH);

  assert.deepEqual(tool.parameters, {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: tool.parameters.properties.query.description,
      },
      levels: {
        type: "integer",
        minimum: 2,
        maximum: 8,
        description: tool.parameters.properties.levels.description,
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 25,
        default: 10,
        description: tool.parameters.properties.limit.description,
      },
    },
    required: ["query"],
    additionalProperties: false,
  });
});

test("strata_search refuses invalid parameters instead of coercing them", async () => {
  const runtime = makeRuntime([{ id: 1, uid: "p1", text: "Recipes", isPage: true }]);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.1.0" }).tools;

  const badCases = [
    undefined,
    null,
    [],
    "pepper",
    {},
    { query: "" },
    { query: "   " },
    { query: 123 },
    { query: "pepper", levels: "4" },
    { query: "pepper", levels: 1 },
    { query: "pepper", levels: 9 },
    { query: "pepper", levels: 3.5 },
    { query: "pepper", levels: null },
    { query: "pepper", limit: "10" },
    { query: "pepper", limit: 0 },
    { query: "pepper", limit: 26 },
    { query: "pepper", limit: 2.5 },
    { query: "pepper", extra: true },
  ];

  for (const args of badCases) {
    const res = await tool.execute(args);
    assert.equal(res.ok, false, `expected refusal for ${JSON.stringify(args)}`);
    assert.equal(typeof res.error, "string");
    assert.ok(res.error.length > 0);
  }
});

test("strata_search returns exact output shape, enforces default/custom limit, and cuts texts at 300 chars", async () => {
  const longText = `Pepper ${"x".repeat(350)}`;
  const longChild = `Salt ${"y".repeat(350)}`;
  const runtime = makeRuntime([
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "Dinner", parentId: 1 },
    { id: 3, uid: "b3", text: longText, parentId: 2 },
    { id: 4, uid: "b4", text: longChild, parentId: 3 },
  ]);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.1.0" }).tools;

  const out = await tool.execute({ query: "the pepper salt", levels: 3, limit: 5 });
  assert.equal(out.ok, true);
  assert.deepEqual(out.query, { include: ["pepper", "salt"], exclude: [], ignored: ["the"] });
  assert.equal(out.levels, 3);
  assert.equal(out.total, 1);
  assert.deepEqual(out.missing, []);
  assert.equal(out.results.length, 1);

  const [hit] = out.results;
  assert.equal(hit.uid, "b3");
  assert.equal(hit.type, "block");
  assert.equal(hit.page, "Recipes");
  assert.deepEqual(hit.path, ["Recipes", "Dinner"]);
  assert.equal(hit.points, 1100);
  assert.equal(hit.text.length, MAX_TEXT_LENGTH);
  assert.ok(hit.text.endsWith("…"));
  assert.equal(hit.evidence.length, 1);
  assert.equal(hit.evidence[0].uid, "b4");
  assert.equal(hit.evidence[0].levels_down, 1);
  assert.deepEqual(hit.evidence[0].terms, ["salt"]);
  assert.equal(hit.evidence[0].text.length, MAX_TEXT_LENGTH);
  assert.ok(hit.evidence[0].text.endsWith("…"));
});

test("strata_search defaults to limit 10 and reports page hits with type page", async () => {
  const nodes = [{ id: 1, uid: "pg1", text: "Pepper Page", isPage: true }];
  for (let i = 2; i <= 15; i += 1) {
    nodes.push({ id: i, uid: `b${i}`, text: `pepper block ${i}`, parentId: 1 });
  }
  const runtime = makeRuntime(nodes);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.1.0" }).tools;

  const out = await tool.execute({ query: "pepper" });
  assert.equal(out.ok, true);
  assert.equal(out.total, 15);
  assert.equal(out.results.length, 10);

  const all = await tool.execute({ query: "pepper", limit: 25 });
  const pageHit = all.results.find((r) => r.uid === "pg1");
  assert.ok(pageHit);
  assert.equal(pageHit.type, "page");
  assert.deepEqual(pageHit.path, []);
});

test("strata_search reports missing terms with zero hits and leaves missing empty when terms exist on separate pages", async () => {
  const runtime = makeRuntime([
    { id: 1, uid: "pg1", text: "Page A", isPage: true },
    { id: 2, uid: "b2", text: "pepper note", parentId: 1 },
    { id: 3, uid: "pg2", text: "Page B", isPage: true },
    { id: 4, uid: "b4", text: "salt note", parentId: 3 },
  ]);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.1.0" }).tools;

  const missingOut = await tool.execute({ query: "pepper tri-o unicorn" });
  assert.equal(missingOut.ok, true);
  assert.equal(missingOut.total, 0);
  assert.deepEqual(missingOut.missing, ["tri-o", "unicorn"]);
  assert.deepEqual(missingOut.results, []);

  const separatePages = await tool.execute({ query: "pepper salt" });
  assert.equal(separatePages.ok, true);
  assert.equal(separatePages.total, 0);
  assert.deepEqual(separatePages.missing, []);
  assert.deepEqual(separatePages.results, []);
});

test("installStrataExtensionTools removes only its own registration on uninstall", () => {
  const win = {};
  const first = createStrataExtensionTools({ runtime: null, version: "0.1.0" });
  const second = createStrataExtensionTools({ runtime: null, version: "0.2.0" });

  const uninstallFirst = installStrataExtensionTools(win, first);
  assert.equal(win.RoamExtensionTools["roam-strata"], first);

  // Overwrite with second registration; uninstalling first must leave second intact
  const uninstallSecond = installStrataExtensionTools(win, second);
  uninstallFirst();
  assert.equal(win.RoamExtensionTools["roam-strata"], second);

  uninstallSecond();
  assert.equal("roam-strata" in win.RoamExtensionTools, false);
});

test("strata_search uses the Levels and Search-code settings when levels is omitted and never uses extensionAPI.ai.addTool", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "pepper root", parentId: 1 },
    { id: 3, uid: "b3", text: "mid 1", parentId: 2 },
    { id: 4, uid: "b4", text: "mid 2", parentId: 3 },
    { id: 5, uid: "b5", text: "salt deep", parentId: 4 },
    { id: 6, uid: "b6", text: "```js\nconst paprika = 1;\n```", parentId: 1, isCode: true },
  ];

  // With levels = 2 and searchCode = false
  let currentSettings = { levels: 2, searchCode: false };
  const baseRuntime = makeRuntime(nodes, currentSettings);
  const runtime = {
    getSession: () => baseRuntime.getSession(),
    getSettings: () => currentSettings,
  };
  const [tool] = createStrataExtensionTools({ runtime, version: "0.1.0" }).tools;

  const shallow = await tool.execute({ query: "pepper salt" });
  assert.equal(shallow.ok, true);
  assert.equal(shallow.levels, 2);
  assert.equal(shallow.total, 0);

  const codeOff = await tool.execute({ query: "paprika" });
  assert.equal(codeOff.ok, true);
  assert.equal(codeOff.total, 0);
  assert.deepEqual(codeOff.missing, ["paprika"]);

  // Update settings to levels = 3 and searchCode = true
  currentSettings = { levels: 3, searchCode: true };

  const deeper = await tool.execute({ query: "pepper salt" });
  assert.equal(deeper.ok, true);
  assert.equal(deeper.levels, 3);
  assert.equal(deeper.total, 1);
  assert.equal(deeper.results[0].uid, "b2");

  const codeOn = await tool.execute({ query: "paprika" });
  assert.equal(codeOn.ok, true);
  assert.equal(codeOn.total, 1);
  assert.equal(codeOn.results[0].uid, "b6");

  // Module must never call extensionAPI.ai.addTool
  const source = await readFile(new URL("../src/ai-tools.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\baddTool\b/);
});
