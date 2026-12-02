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
import { isPatternTerm } from "../src/query.js";
import { createSearchSession } from "../src/search.js";

function makeRuntime(
  nodesList,
  settings = { levels: 4, searchCode: false, followRefs: true },
  refPairs = [],
  sessionOptions = {},
) {
  const nodes = new Map();
  const parents = new Map();
  const referrers = new Map();
  const codeBlocks = new Set();
  const stats = { wordFetchCalls: 0 };
  for (const n of nodesList) {
    nodes.set(n.id, n);
    if (n.parentId !== undefined) parents.set(n.id, n.parentId);
    if (n.isCode) codeBlocks.add(n.id);
  }
  for (const [r, x] of refPairs) {
    if (!referrers.has(x)) referrers.set(x, []);
    referrers.get(x).push(r);
  }
  const pageOf = (id) => {
    let cur = id;
    while (parents.has(cur)) cur = parents.get(cur);
    return nodes.get(cur);
  };

  const adapter = {
    async buildIndex() {
      const clonedRefs = new Map();
      for (const [k, v] of referrers) clonedRefs.set(k, [...v]);
      const pageReferrers = new Map();
      for (const n of nodes.values()) {
        if (n.isPage || !Array.isArray(n.refs)) continue;
        for (const targetId of n.refs) {
          if (!nodes.get(targetId)?.isPage) continue;
          if (!pageReferrers.has(targetId)) pageReferrers.set(targetId, []);
          pageReferrers.get(targetId).push(n.id);
        }
      }
      return {
        parents: new Map(parents),
        referrers: clonedRefs,
        pageReferrers,
        codeBlocks: new Set(codeBlocks),
      };
    },
    async scanTerm(term) {
      const isPattern = isPatternTerm(term);
      const re = isPattern ? new RegExp(term.pattern, "i") : null;
      const needle = isPattern ? "" : term.toLowerCase();
      const out = { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
      for (const n of nodes.values()) {
        if (isPattern ? re.test(n.text) : n.text.toLowerCase().includes(needle)) {
          const side = n.isPage ? "page" : "block";
          out[`${side}s`].push(n.id);
          out[`${side}Texts`].push(n.text);
          out[`${side}Times`].push(n.time ?? 0);
        }
      }
      return out;
    },
    async scanRefs(pageId) {
      const page = nodes.get(pageId);
      const blocks = [];
      const blockTimes = [];
      for (const n of nodes.values()) {
        if (n.refs?.includes(pageId)) {
          blocks.push(n.id);
          blockTimes.push(n.time ?? 0);
        }
      }
      return { blocks, blockTimes, pages: [pageId], pageTimes: [page?.time ?? 0] };
    },
    async pageTitles() {
      const exact = new Map();
      const lower = new Map();
      for (const n of nodes.values()) {
        if (!n.isPage) continue;
        exact.set(n.text, n.id);
        lower.set(n.text.toLowerCase(), n.id);
      }
      return { exact, lower };
    },
    async pageCount() {
      return [...nodes.values()].filter((n) => n.isPage).length;
    },
    async allBlockStrings() {
      stats.wordFetchCalls += 1;
      return [...nodes.values()].filter((n) => !n.isPage).map((n) => n.text);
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
          time: n.time ?? 0,
        });
      }
      return map;
    },
    async uidsToIds(uids) {
      const map = new Map();
      for (const n of nodes.values()) {
        if (uids.includes(n.uid)) map.set(n.uid, n.id);
      }
      return map;
    },
  };

  const session = createSearchSession({
    adapter,
    yieldTurn: () => Promise.resolve(),
    ...sessionOptions,
  });
  return {
    stats,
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
  assert.match(entry.guide, /via_reference/);
  assert.match(entry.guide, /closest/);
  assert.match(entry.guide, /groups/);
  assert.match(entry.description, /blocks under it/i);

  assert.equal(entry.tools.length, 1);
  const [tool] = entry.tools;
  assert.equal(tool.name, "strata_search");
  assert.equal(tool.readOnly, true);
  assert.ok(tool.description.length > 0 && tool.description.length <= MAX_DESCRIPTION_LENGTH);

  const queryHelp = tool.parameters.properties.query.description;
  assert.ok(queryHelp.includes("[[Page]]") && queryHelp.includes("-[[Page]]") && queryHelp.includes("in:[[Page]]"));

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
      autocorrect: {
        type: "boolean",
        default: true,
        description: tool.parameters.properties.autocorrect.description,
      },
      by_meaning: {
        type: "boolean",
        default: false,
        description: tool.parameters.properties.by_meaning.description,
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
    { query: "pepper", autocorrect: "yes" },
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
  assert.equal(hit.evidence[0].via_reference, false);
  assert.equal("closest" in out, false);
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

test("strata_search reports via_reference on reference evidence and honors followRefs setting", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Health", isPage: true },
    { id: 2, uid: "b2", text: "Call the dentist", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "Friday plan", parentId: 10 },
    { id: 12, uid: "b12", text: "((b2))", parentId: 11 },
  ];
  const refs = [[12, 2]];

  let currentSettings = { levels: 4, searchCode: false, followRefs: true };
  const baseRuntime = makeRuntime(nodes, currentSettings, refs);
  const runtime = {
    getSession: () => baseRuntime.getSession(),
    getSettings: () => currentSettings,
  };
  const [tool] = createStrataExtensionTools({ runtime, version: "0.2.0" }).tools;

  const withRefs = await tool.execute({ query: "dentist friday" });
  assert.equal(withRefs.ok, true);
  assert.equal(withRefs.total, 1);
  assert.equal("closest" in withRefs, false);
  assert.equal(withRefs.results[0].uid, "b11");
  assert.deepEqual(withRefs.results[0].evidence, [
    {
      uid: "b2",
      text: "Call the dentist",
      levels_down: 2,
      terms: ["dentist"],
      via_reference: true,
      quality: 3,
    },
  ]);

  currentSettings = { levels: 4, searchCode: false, followRefs: false };
  const withoutRefs = await tool.execute({ query: "dentist friday" });
  assert.equal(withoutRefs.ok, true);
  assert.equal(withoutRefs.total, 0);
  assert.deepEqual(withoutRefs.results, []);
  assert.deepEqual(withoutRefs.closest, []);
  assert.equal("groups" in withoutRefs, false);
});

test("v0.4 strata_search returns closest (merged near misses) when total is 0 and groups on weak non-zero searches", async () => {
  // Zero exact results -> v0.3.1 closest merged by points, respecting limit, no groups
  const zeroRuntime = makeRuntime([
    { id: 1, uid: "pg1", text: "Page 1", isPage: true },
    { id: 2, uid: "b2", text: "alpha beta", parentId: 1 },
    { id: 10, uid: "pg2", text: "Page 2", isPage: true },
    { id: 11, uid: "b11", text: "beta gamma", parentId: 10 },
    { id: 20, uid: "pg3", text: "Page 3", isPage: true },
    { id: 21, uid: "b21", text: "alpha gamma", parentId: 20 },
  ]);
  const [zeroTool] = createStrataExtensionTools({ runtime: zeroRuntime, version: "0.4.0" }).tools;

  const out = await zeroTool.execute({ query: "alpha beta gamma", limit: 2 });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
  assert.deepEqual(out.results, []);
  assert.deepEqual(out.missing, []);
  assert.equal("groups" in out, false);
  assert.equal(out.closest.length, 2);
  assert.deepEqual(
    out.closest.map((r) => ({ uid: r.uid, without: r.without, points: r.points })),
    [
      { uid: "b21", without: "beta", points: 2000 },
      { uid: "b11", without: "alpha", points: 2000 },
    ],
  );

  // One missing term -> closest drops only that term
  const oneMissing = await zeroTool.execute({ query: "alpha beta zzq" });
  assert.equal(oneMissing.ok, true);
  assert.equal(oneMissing.total, 0);
  assert.deepEqual(oneMissing.results, []);
  assert.deepEqual(oneMissing.missing, ["zzq"]);
  assert.equal("groups" in oneMissing, false);
  assert.equal(oneMissing.closest.length, 1);
  assert.equal(oneMissing.closest[0].uid, "b2");
  assert.equal(oneMissing.closest[0].without, "zzq");

  // Weak exact result (< 50 points) -> returns results AND groups (capped at 5 per group), omits closest
  const weakNodes = [
    { id: 1, uid: "pgWeak", text: "Weak Page", isPage: true },
    { id: 2, uid: "wa1", text: "mid", parentId: 1 },
    { id: 3, uid: "wa2", text: "alpha", parentId: 2 },
    { id: 4, uid: "wb1", text: "mid", parentId: 1 },
    { id: 5, uid: "wb2", text: "beta", parentId: 4 },
    { id: 6, uid: "wc1", text: "mid", parentId: 1 },
    { id: 7, uid: "wc2", text: "gamma", parentId: 6 },
    { id: 10, uid: "pg1", text: "Page 1", isPage: true },
    { id: 20, uid: "pg2", text: "Page 2", isPage: true },
    { id: 30, uid: "pg3", text: "Page 3", isPage: true },
  ];
  for (let i = 0; i < 9; i += 1) {
    weakNodes.push({ id: 100 + i, uid: `ab${i}`, text: "alpha beta", parentId: 10 });
  }
  weakNodes.push({ id: 200, uid: "bg0", text: "beta gamma", parentId: 20 });
  weakNodes.push({ id: 300, uid: "ag0", text: "alpha only", parentId: 30 });
  weakNodes.push({ id: 301, uid: "ag0c", text: "gamma child", parentId: 300 });

  const [weakTool] = createStrataExtensionTools({ runtime: makeRuntime(weakNodes), version: "0.4.0" }).tools;
  const weakOut = await weakTool.execute({ query: "alpha beta gamma", limit: 2 });
  assert.equal(weakOut.ok, true);
  assert.equal(weakOut.total, 1);
  assert.equal(weakOut.results.length, 1);
  assert.equal(weakOut.results[0].uid, "pgWeak");
  assert.equal(weakOut.results[0].points, 30);
  assert.equal("closest" in weakOut, false);
  assert.equal(weakOut.groups.length, 3);
  assert.deepEqual(weakOut.groups.map((g) => g.without), ["alpha", "gamma", "beta"]);
  assert.equal(weakOut.groups[1].results.length, 5, "each group caps at 5 regardless of tool limit");
  assert.equal(weakOut.groups[0].results[0].uid, "bg0");
});

test("v0.3 guide stays under 900 characters and names the new syntax and the 1-point mark", () => {
  const { guide } = createStrataExtensionTools({ runtime: null, version: "0.3.0" });
  assert.ok(guide.length <= MAX_GUIDE_LENGTH);
  for (const needle of ["[[Page]]", "-[[Page]]", "in:[[Page]]", "mark 3 = 1 point"]) {
    assert.ok(guide.includes(needle), `guide mentions ${needle}`);
  }
});

test("v0.3 strata_search reports evidence quality, scopes, hidden branches and applies the Hidden branches setting", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Garden", isPage: true },
    { id: 2, uid: "b2", text: "Compost", parentId: 1 },
    { id: 3, uid: "b3", text: "peppercorn mulch", parentId: 2 },
    { id: 4, uid: "b4", text: "salt bed", parentId: 2 },
    { id: 10, uid: "pg2", text: "Private", isPage: true },
    { id: 11, uid: "b11", text: "Compost pepper salt", parentId: 10 },
  ];
  const settings = { levels: 4, searchCode: false, followRefs: true, hiddenBranches: ["Private"] };
  const runtime = makeRuntime(nodes, settings);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.3.0" }).tools;

  const out = await tool.execute({ query: "compost pepper salt" });
  assert.equal(out.ok, true);
  assert.equal(out.total, 1);
  assert.equal(out.results[0].uid, "b2");
  assert.deepEqual(out.hidden, ["Private"]);
  assert.deepEqual(out.scopes, []);
  assert.deepEqual(out.suggestions, {});
  assert.deepEqual(
    out.results[0].evidence.map((ev) => [ev.uid, ev.quality, ev.terms]),
    [["b3", 2, ["pepper"]], ["b4", 3, ["salt"]]],
  );

  settings.hiddenBranches = [];
  const open = await tool.execute({ query: "compost pepper salt" });
  assert.equal(open.results[0].uid, "b11");
  assert.deepEqual(open.hidden, []);
});

test("v0.3 strata_search reports the scope and an unresolved one without results", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Garden", isPage: true },
    { id: 2, uid: "b2", text: "salt bed", parentId: 1 },
    { id: 10, uid: "pg2", text: "Daily", isPage: true },
    { id: 11, uid: "b11", text: "salt shaker", parentId: 10 },
  ];
  const runtime = makeRuntime(nodes);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.3.0" }).tools;

  const scoped = await tool.execute({ query: "salt in:[[Garden]]" });
  assert.deepEqual(scoped.scopes, ["Garden"]);
  assert.deepEqual(scoped.results.map((r) => r.uid), ["b2"]);
  assert.equal("missing_scopes" in scoped, false);

  const missing = await tool.execute({ query: "salt in:[[Nope]]" });
  assert.equal(missing.total, 0);
  assert.deepEqual(missing.missing_scopes, ["Nope"]);
  assert.deepEqual(missing.results, []);
});

test("v0.3 strata_search returns did-you-mean suggestions and refs, and never uses frecency", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Recipes", isPage: true },
    { id: 2, uid: "b2", text: "ezetimibe notes", parentId: 1 },
    { id: 3, uid: "b3", text: "plain stew", parentId: 1 },
  ];
  const runtime = makeRuntime(nodes);
  const [tool] = createStrataExtensionTools({ runtime, version: "0.3.0" }).tools;

  const base = runtime.getSession();
  let seen = null;
  const spied = {
    getSettings: runtime.getSettings,
    getSession: () => ({
      search: (query, options) => {
        seen = options;
        return base.search(query, options);
      },
      suggest: (parsed, options) => base.suggest(parsed, options),
    }),
  };
  const [spiedTool] = createStrataExtensionTools({ runtime: spied, version: "0.3.0" }).tools;
  const typo = await spiedTool.execute({ query: "ezetimbe" });
  assert.equal(seen.frecency, false);
  assert.equal(seen.standalone, true);
  assert.equal(seen.autocorrect, true);
  assert.equal(typo.total, 1);
  assert.deepEqual(typo.corrected, { ezetimbe: "ezetimibe" });
  assert.equal(typo.results[0].uid, "b2");
  assert.deepEqual(typo.suggestions, {});

  const noFix = await spiedTool.execute({ query: "ezetimbe", autocorrect: false });
  assert.equal(seen.autocorrect, false);
  assert.equal(noFix.total, 0);
  assert.deepEqual(noFix.missing, ["ezetimbe"]);
  assert.deepEqual(noFix.corrected, {});
  assert.deepEqual(noFix.suggestions, { ezetimbe: "ezetimibe" });

  const refTypo = await tool.execute({ query: "stew [[Recipe]]" });
  assert.deepEqual(refTypo.corrected, {});
  assert.deepEqual(refTypo.suggestions, { Recipe: "Recipes" });
  assert.deepEqual(refTypo.query.refs, ["Recipe"]);
});

test("v0.3.1 strata_search marks forms-only results with word_form, reports form_total and sums total", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Notes", isPage: true },
    { id: 2, uid: "b2", text: "she searches daily", parentId: 1 },
    { id: 3, uid: "b3", text: "search only here", parentId: 1 },
  ];
  const [tool] = createStrataExtensionTools({ runtime: makeRuntime(nodes), version: "0.3.1" }).tools;
  const out = await tool.execute({ query: "searches" });
  assert.equal(out.ok, true);
  assert.equal(out.total, 2);
  assert.equal(out.form_total, 1);
  assert.deepEqual(out.results.map((r) => [r.uid, r.word_form]), [["b2", undefined], ["b3", true]]);
  assert.equal("word_form" in out.results[0], false);

  const [offTool] = createStrataExtensionTools({
    runtime: makeRuntime(nodes, { levels: 4, searchCode: false, followRefs: true, wordForms: false }),
    version: "0.3.1",
  }).tools;
  const off = await offTool.execute({ query: "searches" });
  assert.equal(off.total, 1);
  assert.equal(off.form_total, 0);
  assert.deepEqual(off.results.map((r) => r.uid), ["b2"]);

  const none = await tool.execute({ query: "zzzzqqq" });
  assert.equal(none.form_total, 0, "form_total is always present");
});

test("v0.3.1 the guide mentions word_form and form_total and stays within its limit", () => {
  const { guide } = createStrataExtensionTools({ runtime: null, version: "0.3.1" });
  assert.ok(guide.length <= MAX_GUIDE_LENGTH);
  assert.match(guide, /word_form/);
  assert.match(guide, /form_total/);
});

test("v0.4.1 strata_search: scoped miss returns no corrected/suggestions; standalone typo calls reuse word map for 60 s and rebuild after 61 s", async () => {
  let clock = 0;
  let nextId = 1;
  const timers = new Map();
  const fakeClock = {
    now: () => clock,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, due: clock + ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = clock + ms;
      for (;;) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers) {
          if (entry.due <= target && (!earliest || entry.due < earliest.due)) {
            earliestId = id;
            earliest = entry;
          }
        }
        if (!earliest) break;
        clock = earliest.due;
        timers.delete(earliestId);
        earliest.fn();
      }
      clock = target;
    },
  };

  const nodes = [
    { id: 1, uid: "pg1", text: "Peter Attia", isPage: true },
    { id: 2, uid: "b2", text: "podcast notes", parentId: 1 },
    { id: 10, uid: "pg2", text: "Health", isPage: true },
    { id: 11, uid: "b11", text: "statin therapy and stain remover", parentId: 10 },
    { id: 12, uid: "b12", text: "ezetimibe lowers cholesterol", parentId: 10 },
  ];
  const runtime = makeRuntime(nodes, { levels: 4, searchCode: false, followRefs: true }, [], {
    now: fakeClock.now,
    setTimer: fakeClock.setTimer,
    clearTimer: fakeClock.clearTimer,
  });
  const [tool] = createStrataExtensionTools({ runtime, version: "0.4.0" }).tools;

  // Scoped miss: "statin" exists outside Peter Attia (with 1-edit neighbor "stain") -> no corrected, no suggestion, no word map build
  const scoped = await tool.execute({ query: "statin in:[[Peter Attia]]" });
  assert.equal(scoped.ok, true);
  assert.equal(scoped.total, 0);
  assert.deepEqual(scoped.missing, ["statin"]);
  assert.deepEqual(scoped.corrected, {});
  assert.deepEqual(scoped.suggestions, {});
  assert.equal(runtime.stats.wordFetchCalls, 0);

  // Two standalone typo calls 10 s apart build the word map once
  const firstTypo = await tool.execute({ query: "ezetimbe" });
  assert.equal(firstTypo.ok, true);
  assert.equal(firstTypo.total, 1);
  assert.deepEqual(firstTypo.corrected, { ezetimbe: "ezetimibe" });
  assert.equal(runtime.stats.wordFetchCalls, 1);
  assert.equal(timers.size, 1);

  fakeClock.advance(10_000);
  const secondTypo = await tool.execute({ query: "cholestrol" });
  assert.equal(secondTypo.ok, true);
  assert.equal(secondTypo.total, 1);
  assert.deepEqual(secondTypo.corrected, { cholestrol: "cholesterol" });
  assert.equal(runtime.stats.wordFetchCalls, 1, "reused word map 10 s later");
  assert.equal(timers.size, 1);

  // 61 s later: evicted and rebuilt
  fakeClock.advance(61_000);
  assert.equal(timers.size, 0);
  const thirdTypo = await tool.execute({ query: "ezetimbe" });
  assert.equal(thirdTypo.ok, true);
  assert.deepEqual(thirdTypo.corrected, { ezetimbe: "ezetimibe" });
  assert.equal(runtime.stats.wordFetchCalls, 2, "rebuilt word map 61 s later");
});

test("v0.5 strata_search reports via_page_link, link_total, window, honors followPageLinks, and keeps guide within limit", async () => {
  const pst = -480;
  const nov15 = Date.parse("2026-11-15T20:00:00.000Z");
  const oct10 = Date.parse("2026-10-10T20:00:00.000Z");
  const nodes = [
    { id: 1, uid: "pg1", text: "Cardiology", isPage: true, time: oct10 },
    { id: 2, uid: "b2", text: "statin reduces apoB", parentId: 1, time: nov15 },
    { id: 3, uid: "b3", text: "ezetimibe blocks absorption", parentId: 1, time: nov15 },
    { id: 10, uid: "pg2", text: "Journal", isPage: true, time: oct10 },
    { id: 11, uid: "b11", text: "consult [[Cardiology]] protocol", parentId: 10, refs: [1], time: nov15 },
    { id: 12, uid: "b12", text: "old consult [[Cardiology]] protocol", parentId: 10, refs: [1], time: oct10 },
    { id: 20, uid: "pg3", text: "November 20th, 2026", isPage: true, time: oct10 },
    { id: 21, uid: "b21", text: "consult statin ezetimibe", parentId: 20, time: oct10 },
  ];

  const runtime = makeRuntime(
    nodes,
    { levels: 4, searchCode: false, followRefs: true, followPageLinks: true },
    [],
    { now: () => Date.parse("2026-12-01T20:00:00.000Z"), tzOffsetMinutes: pst },
  );
  const reg = createStrataExtensionTools({ runtime, version: "0.5.0" });
  assert.ok(reg.guide.length <= MAX_GUIDE_LENGTH, `guide too long: ${reg.guide.length}`);
  for (const needle of ["via_page_link", "link_total", "after:", "before:", "during:", "last:", "window"]) {
    assert.ok(reg.guide.includes(needle), `guide should mention ${needle}`);
  }
  const [tool] = reg.tools;

  // Query returns exact match (b21 on daily page) first, then link-only matches (b11, b12) with via_page_link: true.
  const all = await tool.execute({ query: "consult statin ezetimibe" });
  assert.equal(all.ok, true);
  assert.equal(all.total, 3);
  assert.equal(all.link_total, 2);
  assert.equal("window" in all, false);
  assert.equal(all.results[0].uid, "b21");
  assert.equal(all.results[0].via_page_link, undefined);
  assert.equal(all.results[1].via_page_link, true);
  assert.equal(all.results[1].evidence.every((ev) => ev.via_page_link === true && ev.via_reference === false), true);

  // Time filter returns window: { from, to } and filters results (b21 passes via daily note date Nov 20).
  const nov = await tool.execute({ query: "consult statin ezetimibe during:2026-11" });
  assert.equal(nov.ok, true);
  assert.deepEqual(nov.window, { from: "2026-11-01", to: "2026-12-01" });
  assert.ok(nov.results.some((r) => r.uid === "b21"), "daily note page date passes during:2026-11");

  const octOnly = await tool.execute({ query: "consult statin ezetimibe during:2026-10" });
  assert.equal(octOnly.ok, true);
  assert.deepEqual(octOnly.window, { from: "2026-10-01", to: "2026-11-01" });
  assert.equal(octOnly.link_total, 0, "evidence on Cardiology was edited Nov 15");
  assert.deepEqual(octOnly.results.map((r) => r.uid), ["b21"], "b21 itself was edited Oct 10");

  const sepOnly = await tool.execute({ query: "consult statin ezetimibe during:2026-09" });
  assert.equal(sepOnly.ok, true);
  assert.deepEqual(sepOnly.window, { from: "2026-09-01", to: "2026-10-01" });
  assert.equal(sepOnly.total, 0, "neither edit time nor daily page date is in Sep 2026");

  // followPageLinks: false disables the link pass.
  const offRuntime = makeRuntime(
    nodes,
    { levels: 4, searchCode: false, followRefs: true, followPageLinks: false },
    [],
    { tzOffsetMinutes: pst },
  );
  const [offTool] = createStrataExtensionTools({ runtime: offRuntime, version: "0.5.0" }).tools;
  const offRes = await offTool.execute({ query: "consult statin ezetimibe" });
  assert.equal(offRes.total, 1);
  assert.equal(offRes.link_total, 0);
  assert.deepEqual(offRes.results.map((r) => r.uid), ["b21"]);
});

test("v0.6 strata_search: by_meaning defaults false, validates boolean, returns filtered meaning [{uid,type,page,path,text}], and handles unavailable", async () => {
  const longText = `semantic ${"x".repeat(350)}`;
  const nodes = [
    { id: 1, uid: "pg-health", text: "Health", isPage: true },
    { id: 2, uid: "b-sec", text: "Sleep section", parentId: 1 },
    { id: 3, uid: "b-exact", text: "insomnia protocol", parentId: 2 },
    { id: 4, uid: "b-sem-1", text: longText, parentId: 2 },
    { id: 5, uid: "pg-sem", text: "Circadian Rhythm", isPage: true },
    { id: 6, uid: "pg-hidden", text: "Private", isPage: true },
    { id: 7, uid: "b-hidden", text: "secret bedtime", parentId: 6 },
  ];

  const semCalls = [];
  let semEnabled = true;
  const baseRuntime = makeRuntime(nodes, {
    levels: 4,
    searchCode: false,
    followRefs: true,
    followPageLinks: true,
    hiddenBranches: ["Private"],
  });

  // Build a session with fake semanticSearch on the adapter
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const parentMap = new Map(nodes.filter((n) => n.parentId !== undefined).map((n) => [n.id, n.parentId]));
  const pageOf = (id) => {
    let cur = id;
    while (parentMap.has(cur)) cur = parentMap.get(cur);
    return nodeMap.get(cur);
  };
  const session = createSearchSession({
    yieldTurn: () => Promise.resolve(),
    adapter: {
      async buildIndex() {
        return { parents: new Map(parentMap), referrers: new Map(), pageReferrers: new Map(), codeBlocks: new Set() };
      },
      async scanTerm(term) {
        const needle = String(term).toLowerCase();
        const out = { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
        for (const n of nodes) {
          if (n.text.toLowerCase().includes(needle)) {
            const side = n.isPage ? "page" : "block";
            out[`${side}s`].push(n.id);
            out[`${side}Texts`].push(n.text);
            out[`${side}Times`].push(0);
          }
        }
        return out;
      },
      async scanRefs(pageId) {
        return { blocks: [], blockTimes: [], pages: [pageId], pageTimes: [0] };
      },
      async pageTitles() {
        const exact = new Map();
        const lower = new Map();
        for (const n of nodes) {
          if (!n.isPage) continue;
          exact.set(n.text, n.id);
          lower.set(n.text.toLowerCase(), n.id);
        }
        return { exact, lower };
      },
      async pageCount() {
        return nodes.filter((n) => n.isPage).length;
      },
      async allBlockStrings() {
        return nodes.filter((n) => !n.isPage).map((n) => n.text);
      },
      async uidsToIds(uids) {
        const map = new Map();
        for (const n of nodes) if (uids.includes(n.uid)) map.set(n.uid, n.id);
        return map;
      },
      async pullNodes(ids) {
        const map = new Map();
        for (const id of ids) {
          const n = nodeMap.get(id);
          if (!n) continue;
          const pg = pageOf(id);
          map.set(id, {
            id: n.id,
            uid: n.uid,
            isPage: Boolean(n.isPage),
            text: n.text,
            pageTitle: pg ? pg.text : "",
            pageUid: pg ? pg.uid : "",
            time: 0,
          });
        }
        return map;
      },
      semanticSearchEnabled: () => semEnabled,
      async semanticSearch(searchStr, opts) {
        semCalls.push({ searchStr, opts });
        return {
          available: true,
          hits: [
            { type: "block", uid: "b-exact", topUids: ["b-exact"] }, // already in results -> skipped
            { type: "chunk", uid: "b-sem-1", topUids: ["b-sem-1", "b-sec"] }, // first uid only
            { type: "page", uid: "pg-sem", topUids: ["pg-sem"] },
            { type: "block", uid: "b-hidden", topUids: ["b-hidden"] }, // hidden branch -> dropped
          ],
        };
      },
    },
  });

  const reg = createStrataExtensionTools({
    runtime: { ...baseRuntime, getSession: () => session },
    version: "0.5.0",
  });
  assert.ok(reg.guide.length <= MAX_GUIDE_LENGTH, `guide too long: ${reg.guide.length}`);
  assert.ok(reg.guide.includes("by_meaning"), "guide should mention by_meaning");
  const [tool] = reg.tools;

  // Rejects non-boolean by_meaning
  const bad = await tool.execute({ query: "insomnia", by_meaning: "yes" });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /by_meaning/);

  // Default (by_meaning omitted/false): zero semantic calls, no meaning key
  const def = await tool.execute({ query: "insomnia" });
  assert.equal(def.ok, true);
  assert.equal("meaning" in def, false);
  assert.equal(semCalls.length, 0);

  // by_meaning: true returns exact meaning shape, clipped text, deduped against results, filtered by hidden branches
  const withMeaning = await tool.execute({ query: "insomnia", by_meaning: true });
  assert.equal(withMeaning.ok, true);
  assert.equal(semCalls.length, 1);
  assert.deepEqual(semCalls[0], { searchStr: "insomnia", opts: { k: 25 } });
  assert.equal(withMeaning.meaning.length, 2);
  assert.deepEqual(Object.keys(withMeaning.meaning[0]).sort(), ["page", "path", "text", "type", "uid"]);
  assert.equal(withMeaning.meaning[0].uid, "b-sem-1");
  assert.equal(withMeaning.meaning[0].type, "block");
  assert.equal(withMeaning.meaning[0].page, "Health");
  assert.deepEqual(withMeaning.meaning[0].path, ["Health", "Sleep section"]);
  assert.equal(withMeaning.meaning[0].text.length, MAX_TEXT_LENGTH);
  assert.equal(withMeaning.meaning[0].text.endsWith("…"), true);
  assert.deepEqual(withMeaning.meaning[1], {
    uid: "pg-sem",
    type: "page",
    page: "Circadian Rhythm",
    path: [],
    text: "Circadian Rhythm",
  });

  // Unavailable semantic search returns meaning: [] gracefully
  semEnabled = false;
  const unavailable = await tool.execute({ query: "insomnia", by_meaning: true });
  assert.equal(unavailable.ok, true);
  assert.deepEqual(unavailable.meaning, []);
});

test("v0.6.1 §3 strata_search: weak searches return odd_word and likely (<=3) before closest/groups; strong searches omit both", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Cardio", isPage: true },
    { id: 2, uid: "ab1", text: "alpha beta 1", parentId: 1 },
    { id: 3, uid: "ab2", text: "alpha beta 2", parentId: 1 },
    { id: 4, uid: "ab3", text: "alpha beta 3", parentId: 1 },
    { id: 5, uid: "ab4", text: "alpha beta 4", parentId: 1 },
    { id: 6, uid: "ab5", text: "alpha beta 5", parentId: 1 },
    { id: 10, uid: "pg2", text: "Wellness", isPage: true },
    { id: 11, uid: "s1", text: "sauna solo", parentId: 10 },
    { id: 12, uid: "pg3", text: "Misc", isPage: true },
    { id: 13, uid: "as1", text: "alpha sauna pair", parentId: 12 },
    { id: 20, uid: "pgStrong", text: "Strong", isPage: true },
    { id: 21, uid: "bStrong", text: "omega theta together", parentId: 20 },
  ];
  for (let i = 100; i < 260; i += 1) {
    nodes.push({ id: i, uid: `pad${i}`, text: `filler ${i}`, parentId: 12 });
  }

  const reg = createStrataExtensionTools({ runtime: makeRuntime(nodes), version: "0.6.0" });
  assert.ok(reg.guide.length <= MAX_GUIDE_LENGTH, `guide too long: ${reg.guide.length}`);
  assert.ok(reg.guide.includes("odd_word") && reg.guide.includes("likely"), "guide mentions odd_word and likely");
  const [tool] = reg.tools;

  // 1. Weak zero-result search with odd word -> odd_word + likely (<=3) before closest, deduped
  const zeroWeak = await tool.execute({ query: "alpha beta sauna" });
  assert.equal(zeroWeak.ok, true);
  assert.equal(zeroWeak.total, 0);
  assert.equal(zeroWeak.odd_word, "sauna");
  assert.equal(zeroWeak.likely.length, 3);
  assert.deepEqual(zeroWeak.likely.map((r) => r.uid), ["ab5", "ab4", "ab3"]);
  assert.equal(zeroWeak.likely.every((r) => r.without === "sauna"), true);
  const zeroKeys = Object.keys(zeroWeak);
  assert.ok(zeroKeys.indexOf("odd_word") < zeroKeys.indexOf("likely"));
  assert.ok(zeroKeys.indexOf("likely") < zeroKeys.indexOf("closest"));
  for (const uid of ["ab5", "ab4", "ab3"]) {
    assert.equal(zeroWeak.closest.some((r) => r.uid === uid), false, "likely rows deduped from closest");
  }

  // 2. Weak zero-result search with missing word -> odd_word: null, likely: [] before closest
  const missingWeak = await tool.execute({ query: "alpha beta zzznone", autocorrect: false });
  assert.equal(missingWeak.ok, true);
  assert.equal(missingWeak.odd_word, null);
  assert.deepEqual(missingWeak.likely, []);
  assert.ok(Object.keys(missingWeak).indexOf("likely") < Object.keys(missingWeak).indexOf("closest"));

  // 3. Weak non-zero search (< 50 pts) -> odd_word + likely (<=3) before groups, deduped
  const weakNodes = [
    ...nodes,
    { id: 30, uid: "pgWeak", text: "Weak All Three", isPage: true },
    { id: 31, uid: "wa1", text: "m", parentId: 30 },
    { id: 32, uid: "wa2", text: "alpha deep", parentId: 31 },
    { id: 33, uid: "wb1", text: "m", parentId: 30 },
    { id: 34, uid: "wb2", text: "beta deep", parentId: 33 },
    { id: 35, uid: "wc1", text: "m", parentId: 30 },
    { id: 36, uid: "wc2", text: "sauna deep", parentId: 35 },
  ];
  const [weakTool] = createStrataExtensionTools({ runtime: makeRuntime(weakNodes), version: "0.6.0" }).tools;
  const weakNonZero = await weakTool.execute({ query: "alpha beta sauna" });
  assert.equal(weakNonZero.ok, true);
  assert.equal(weakNonZero.total, 1);
  assert.equal(weakNonZero.odd_word, "sauna");
  assert.equal(weakNonZero.likely.length, 3);
  const weakKeys = Object.keys(weakNonZero);
  assert.ok(weakKeys.indexOf("odd_word") < weakKeys.indexOf("likely"));
  assert.ok(weakKeys.indexOf("likely") < weakKeys.indexOf("groups"));
  for (const g of weakNonZero.groups) {
    for (const r of weakNonZero.likely) {
      assert.equal(g.results.some((gr) => gr.uid === r.uid), false, "likely rows deduped from groups");
    }
  }

  // 4. Strong search -> omits odd_word and likely
  const strong = await tool.execute({ query: "omega theta" });
  assert.equal(strong.ok, true);
  assert.equal(strong.total, 1);
  assert.equal("odd_word" in strong, false);
  assert.equal("likely" in strong, false);
});
