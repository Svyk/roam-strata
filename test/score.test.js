import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import { createStrataExtensionTools } from "../src/ai-tools.js";
import { isPatternTerm } from "../src/query.js";
import { buildScoreModel, formatPoints, formatScoreDetail, formatScoreSummary, glyphMetrics } from "../src/score.js";
import { createSearchSession } from "../src/search.js";

function createFixtureAdapter(nodesList, refPairs = [], frecencyMap = {}) {
  const nodes = new Map();
  const parents = new Map();
  const referrers = new Map();
  const codeBlocks = new Set();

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
      return [...nodes.values()].filter((n) => !n.isPage).map((n) => n.text);
    },
    async uidsToIds(uids) {
      const out = new Map();
      for (const n of nodes.values()) {
        if (uids.includes(n.uid)) out.set(n.uid, n.id);
      }
      return out;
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
  };

  const session = createSearchSession({
    adapter,
    yieldTurn: async () => {},
    getFrecency: () => frecencyMap,
  });

  const runtime = {
    getSession: () => session,
    getSettings: () => ({
      levels: 4,
      searchCode: false,
      followRefs: true,
      followPageLinks: true,
      hiddenBranches: [],
      wordForms: true,
    }),
  };

  const [tool] = createStrataExtensionTools({ runtime, version: "0.6.1" }).tools;
  return { session, tool };
}

function buildBaselineFixture() {
  const T1 = Date.UTC(2026, 10, 20);
  const T2 = Date.UTC(2026, 10, 30);

  const nodes = [
    // Page 1: Kitchen (README examples)
    { id: 1, uid: "pg-kitchen", text: "Kitchen", isPage: true, time: T1 },
    { id: 2, uid: "b-all3", text: "Salted pepper Steak", parentId: 1, time: T2 },
    { id: 3, uid: "b-ps", text: "Pepper Steak", parentId: 1, time: T1 },
    { id: 4, uid: "b-salt", text: "Add Salt to it.", parentId: 3, time: T2 },
    { id: 5, uid: "b-salad", text: "Chili and Lime salad", parentId: 1, time: T1 },
    { id: 6, uid: "b-dress", text: "Salt and pepper the dressing", parentId: 5, time: T1 },
    { id: 7, uid: "b-good", text: "Tastes good with:", parentId: 5, time: T1 },
    { id: 8, uid: "b-steak-deep", text: "Steak", parentId: 7, time: T2 },

    // Page 2: Grill (ref + page link + word forms)
    { id: 10, uid: "pg-grill", text: "Grill Notes", isPage: true, time: T1 },
    { id: 11, uid: "b-ref-host", text: "Marinate with thyme ((b-ref-target))", parentId: 10, time: T2 },
    { id: 12, uid: "b-link-host", text: "Serve with garlic [[Sauce Book]]", parentId: 10, refs: [20], time: T2 },
    { id: 13, uid: "b-plan-exact", text: "Planning the autumn menu", parentId: 10, time: T1 },
    { id: 14, uid: "b-plan-stem", text: "We plan the autumn dinner", parentId: 10, time: T2 },

    // Page 3: Pantry (block ref target)
    { id: 15, uid: "pg-pantry", text: "Pantry", isPage: true, time: T1 },
    { id: 16, uid: "b-ref-target", text: "Fresh rosemary sprig", parentId: 15, time: T1 },

    // Page 4: Sauce Book (linked page)
    { id: 20, uid: "pg-sauce", text: "Sauce Book", isPage: true, time: T1 },
    { id: 21, uid: "b-sauce-lemon", text: "Squeeze lemon juice", parentId: 20, time: T2 },

    // Page 5: Weak & near-miss graph (alpha + beta cluster, odd word gamma/zeta)
    { id: 30, uid: "pg-lab", text: "Lab Notebook", isPage: true, time: T1 },
    { id: 31, uid: "b-ab1", text: "alpha protocol with beta check", parentId: 30, time: T2 },
    { id: 32, uid: "b-ab2", text: "alpha calibration", parentId: 30, time: T1 },
    { id: 33, uid: "b-ab2-c", text: "beta verification", parentId: 32, time: T1 },
    { id: 34, uid: "b-ab3", text: "alpha beta summary", parentId: 30, time: T1 },
    { id: 35, uid: "b-ab4", text: "alpha and beta checklist", parentId: 30, time: T1 },
    { id: 36, uid: "b-ag1", text: "alpha notes with gamma", parentId: 50, time: T1 },
    // Weak full hit on its own page (alpha at depth 2, beta at depth 2, gamma at depth 2 -> 30 pts < 50)
    { id: 39, uid: "pg-archive", text: "Archive", isPage: true, time: T1 },
    { id: 40, uid: "b-weak-root", text: "Quarterly archive", parentId: 39, time: T1 },
    { id: 41, uid: "b-weak-d1", text: "Section one", parentId: 40, time: T1 },
    { id: 42, uid: "b-weak-a", text: "alpha note", parentId: 41, time: T1 },
    { id: 43, uid: "b-weak-d2", text: "Section two", parentId: 40, time: T1 },
    { id: 44, uid: "b-weak-b", text: "beta note", parentId: 43, time: T1 },
    { id: 45, uid: "b-weak-d3", text: "Section three", parentId: 40, time: T1 },
    { id: 46, uid: "b-weak-g", text: "gamma footnote", parentId: 45, time: T1 },
    // Unrelated gamma and zeta hits on separate pages so gamma/zeta have low association with alpha+beta
    { id: 50, uid: "pg-misc1", text: "Misc One", isPage: true, time: T1 },
    { id: 51, uid: "b-g1", text: "gamma ray essay", parentId: 50, time: T1 },
    { id: 52, uid: "b-z1", text: "zeta function notes", parentId: 50, time: T1 },
    { id: 60, uid: "pg-misc2", text: "Misc Two", isPage: true, time: T1 },
    { id: 61, uid: "b-g2", text: "gamma detector", parentId: 60, time: T1 },
    { id: 62, uid: "b-z2", text: "zeta zero", parentId: 60, time: T1 },
    { id: 70, uid: "pg-misc3", text: "Misc Three", isPage: true, time: T1 },
    { id: 71, uid: "b-g3", text: "gamma burst", parentId: 70, time: T1 },
    { id: 72, uid: "b-z3", text: "zeta prime", parentId: 70, time: T1 },
  ];

  const refs = [[11, 16]]; // b-ref-host references b-ref-target
  const frecency = { "b-ps": 2.5 };
  return { nodes, refs, frecency };
}

// Golden 0.6.1 snapshot recorded before any v0.7 src/ changes (§1.6 no-ranking-change guard).
const BASELINE_QUERIES = [
  "pepper salt steak",
  "thyme rosemary",
  "garlic lemon",
  "planning autumn",
  "alpha beta gamma",
  "alpha beta zeta",
  "[[Sauce Book]] garlic",
  "Grill Notes thyme",
];

test("v0.7 §1.6: no ranking, section, or strata_search change from 0.6.1", async () => {
  const { nodes, refs, frecency } = buildBaselineFixture();
  const { session, tool } = createFixtureAdapter(nodes, refs, frecency);

  const actual = {};
  for (const q of BASELINE_QUERIES) {
    const res = await session.search(q, {
      maxLevels: 4,
      searchCode: false,
      followRefs: true,
      followPageLinks: true,
      wordForms: true,
      autocorrect: false,
    });
    const ai = await tool.execute({ query: q, levels: 4, autocorrect: false });
    actual[q] = {
      total: res.total,
      exactTotal: res.exactTotal,
      formTotal: res.formTotal,
      linkTotal: res.linkTotal,
      closest: res.closest,
      weak: res.weak,
      oddWord: res.oddWord,
      nearFirst: res.nearFirst,
      results: res.results.map((r) => r.uid),
      likely: res.likely.map((r) => r.uid),
      groups: res.groups.map((g) => ({
        without: g.without,
        termIndex: g.termIndex,
        results: g.results.map((r) => r.uid),
      })),
      ai,
    };
  }

  assert.deepEqual(actual, EXPECTED_061);
});

test("v0.7 §1.1: buildScoreModel handles the three README examples and returns null for rows without points", () => {
  const labels = ["pepper", "salt", "steak"];

  const s1 = buildScoreModel({
    points: 3000,
    marks: [0, 0, 0],
    qualities: [3, 2, 3],
    viaRef: [false, false, false],
    significance: 14.24,
    frecency: 1.5,
    recency: Date.UTC(2026, 10, 30),
  }, labels);
  assert.deepEqual(s1, {
    points: 3000,
    terms: [
      { index: 0, label: "pepper", mark: 0, points: 1000, quality: 3, via: null },
      { index: 1, label: "salt", mark: 0, points: 1000, quality: 2, via: null },
      { index: 2, label: "steak", mark: 0, points: 1000, quality: 3, via: null },
    ],
    ties: {
      wholeWords: 2,
      termCount: 3,
      significance: 14.24,
      frecency: 1.5,
      recency: Date.UTC(2026, 10, 30),
    },
    wordForm: false,
  });
  assert.equal(s1.terms.reduce((sum, t) => sum + t.points, 0), s1.points);

  const s2 = buildScoreModel({
    points: 2100,
    marks: [0, 1, 0],
    qualities: [3, 3, 3],
    viaRef: [false, false, false],
  }, labels);
  assert.equal(s2.points, 2100);
  assert.deepEqual(s2.terms.map((t) => [t.index, t.label, t.mark, t.points]), [
    [0, "pepper", 0, 1000],
    [1, "salt", 1, 100],
    [2, "steak", 0, 1000],
  ]);
  assert.deepEqual(s2.ties, {
    wholeWords: 3,
    termCount: 3,
    significance: 0,
    frecency: 0,
    recency: 0,
  });

  const s3 = buildScoreModel({
    points: 210,
    marks: [1, 1, 2],
    qualities: [3, 3, 3],
    viaRef: [false, false, false],
  }, labels);
  assert.equal(s3.points, 210);
  assert.deepEqual(s3.terms.map((t) => [t.mark, t.points]), [
    [1, 100],
    [1, 100],
    [2, 10],
  ]);
  assert.equal(s3.terms.reduce((sum, t) => sum + t.points, 0), s3.points);

  assert.equal(buildScoreModel({ points: null, marks: [], byMeaning: true }, labels), null);
  assert.equal(buildScoreModel(null, labels), null);
});

test("v0.7 §1.1: buildScoreModel maps dropped-term rows back to full query indexes and sums to score.points", () => {
  const labels = ["alpha", "beta", "gamma"];
  const droppedMiddle = buildScoreModel({
    points: 1100,
    marks: [0, 1],
    qualities: [3, 2],
    viaRef: [false, true],
    dropIndex: 1,
    without: "beta",
    significance: 8.5,
  }, labels);

  assert.deepEqual(droppedMiddle, {
    points: 1100,
    terms: [
      { index: 0, label: "alpha", mark: 0, points: 1000, quality: 3, via: null },
      { index: 1, label: "beta", mark: null, points: 0, quality: null, via: null },
      { index: 2, label: "gamma", mark: 1, points: 100, quality: 2, via: "ref" },
    ],
    ties: {
      wholeWords: 1,
      termCount: 2,
      significance: 8.5,
      frecency: 0,
      recency: 0,
    },
    wordForm: false,
  });
  assert.equal(droppedMiddle.terms.reduce((sum, t) => sum + t.points, 0), droppedMiddle.points);

  const droppedFirst = buildScoreModel({
    points: 1010,
    marks: [0, 2],
    qualities: [3, 1],
    viaRef: [false, false],
    viaPageLink: [false, true],
    dropIndex: 0,
    without: "alpha",
    wordForm: true,
  }, labels);
  assert.deepEqual(droppedFirst.terms, [
    { index: 0, label: "alpha", mark: null, points: 0, quality: null, via: null },
    { index: 1, label: "beta", mark: 0, points: 1000, quality: 3, via: null },
    { index: 2, label: "gamma", mark: 2, points: 10, quality: 1, via: "link" },
  ]);
  assert.equal(droppedFirst.wordForm, true);
  assert.equal(droppedFirst.ties.wholeWords, 1);
  assert.equal(droppedFirst.ties.termCount, 2);
});

test("v0.7 §1.1: search session populates score models for exact, ref, page-link, page, word-form, lead-group, closest, weak-group, and By meaning rows", async () => {
  const { nodes, refs, frecency } = buildBaselineFixture();
  const { session } = createFixtureAdapter(nodes, refs, frecency);

  // 1. README 3 examples + ties (frecency on b-ps, quality 2 on Salted)
  const ex = await session.search("pepper salt steak", { maxLevels: 4, autocorrect: false });
  assert.deepEqual(ex.results.map((r) => r.score.points), [3000, 2100, 210]);
  assert.equal(ex.results[0].score.terms[1].quality, 2); // Salted -> start of word
  assert.equal(ex.results[0].score.ties.wholeWords, 2);
  assert.equal(ex.results[0].score.ties.termCount, 3);
  assert.ok(ex.results[0].score.ties.significance > 0);
  assert.ok(ex.results[0].score.ties.recency > 0);
  assert.equal(ex.results[1].score.ties.frecency, 2.5);
  assert.deepEqual(ex.results[1].score.terms.map((t) => t.mark), [0, 1, 0]);
  assert.deepEqual(ex.results[2].score.terms.map((t) => t.mark), [1, 1, 2]);

  // 2. Block reference (via: "ref")
  const refRes = await session.search("thyme rosemary", { maxLevels: 4, autocorrect: false });
  assert.equal(refRes.results[0].score.terms[0].via, null);
  assert.equal(refRes.results[0].score.terms[1].via, "ref");
  assert.equal(refRes.results[0].score.terms[1].mark, 1);

  // 3. Page link (via: "link")
  const linkRes = await session.search("garlic lemon", { maxLevels: 4, autocorrect: false });
  assert.equal(linkRes.results[0].score.terms[0].via, null);
  assert.equal(linkRes.results[0].score.terms[1].via, "link");
  assert.equal(linkRes.results[0].score.terms[1].mark, 2);

  // 4. Page term label matches status-line legend ([[Sauce Book]])
  const pageTermRes = await session.search("[[Sauce Book]] garlic", { maxLevels: 4, autocorrect: false });
  assert.equal(pageTermRes.results[0].score.terms[0].label, "[[Sauce Book]]");
  assert.equal(pageTermRes.results[0].score.terms[1].label, "garlic");

  // 5. Page result (isPage: true)
  const pageRes = await session.search("Grill Notes thyme", { maxLevels: 4, autocorrect: false });
  assert.equal(pageRes.results[0].isPage, true);
  assert.deepEqual(pageRes.results[0].score.terms.map((t) => t.mark), [0, 0, 1]);

  // 6. Word-form row
  const formRes = await session.search("planning autumn", { maxLevels: 4, autocorrect: false });
  assert.equal(formRes.results[0].score.wordForm, false);
  assert.equal(formRes.results[1].score.wordForm, true);
  assert.deepEqual(formRes.results[1].score.terms.map((t) => t.label), ["planning", "autumn"]);

  // 7. Weak search: lead-group rows (likely) AND weak-match group rows (groups)
  const weakRes = await session.search("alpha beta gamma", { maxLevels: 4, autocorrect: false });
  assert.equal(weakRes.weak, true);
  assert.ok(weakRes.likely.length > 0);
  for (const row of weakRes.likely) {
    assert.equal(row.score.terms.length, 3);
    assert.deepEqual(row.score.terms.map((t) => [t.index, t.label]), [
      [0, "alpha"],
      [1, "beta"],
      [2, "gamma"],
    ]);
    assert.equal(row.score.terms[2].mark, null);
    assert.equal(row.score.terms[2].points, 0);
    assert.equal(row.score.terms[2].quality, null);
    assert.equal(row.score.terms[2].via, null);
    assert.equal(row.score.terms.reduce((sum, t) => sum + t.points, 0), row.score.points);
    assert.equal(row.score.ties.termCount, 2);
  }
  assert.ok(weakRes.groups.length >= 2);
  const withoutBeta = weakRes.groups.find((g) => g.without === "beta");
  assert.ok(withoutBeta && withoutBeta.results.length > 0);
  const gRow = withoutBeta.results[0];
  assert.deepEqual(gRow.score.terms.map((t) => [t.index, t.label, t.mark !== null]), [
    [0, "alpha", true],
    [1, "beta", false],
    [2, "gamma", true],
  ]);
  assert.equal(gRow.score.terms[1].mark, null);
  assert.equal(gRow.score.terms.reduce((sum, t) => sum + t.points, 0), gRow.score.points);

  // 8. Closest rows (zero-result near misses) + lead group on closest search
  const closeRes = await session.search("alpha beta zeta", { maxLevels: 4, autocorrect: false });
  assert.equal(closeRes.closest, true);
  assert.ok(closeRes.likely.length > 0);
  assert.ok(closeRes.results.length > 0);
  for (const row of [...closeRes.likely, ...closeRes.results]) {
    assert.equal(row.score.terms.length, 3);
    assert.deepEqual(row.score.terms.map((t) => [t.index, t.label]), [
      [0, "alpha"],
      [1, "beta"],
      [2, "zeta"],
    ]);
    const dropped = row.score.terms.filter((t) => t.mark === null);
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0].label, row.without);
    assert.equal(row.score.terms.reduce((sum, t) => sum + t.points, 0), row.score.points);
  }

  // 9. By meaning rows have score: null
  const semAdapter = {
    async buildIndex() {
      return { parents: new Map([[2, 1]]), referrers: new Map(), pageReferrers: new Map(), codeBlocks: new Set() };
    },
    async scanTerm() {
      return { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
    },
    async pageCount() { return 1; },
    async uidsToIds(uids) { return new Map(uids.map((u) => [u, u === "b2" ? 2 : null])); },
    async pullNodes() {
      return new Map([
        [1, { id: 1, uid: "pg1", isPage: true, text: "Notes", pageTitle: "Notes", pageUid: "pg1", time: 0 }],
        [2, { id: 2, uid: "b2", isPage: false, text: "Something semantic", pageTitle: "Notes", pageUid: "pg1", time: 0 }],
      ]);
    },
    semanticSearchEnabled: () => true,
    semanticSearch: async () => [{ topUids: ["b2"] }],
  };
  const semSession = createSearchSession({ adapter: semAdapter, yieldTurn: async () => {} });
  const semRes = await semSession.search("unrelated", { autocorrect: false });
  const meaningOut = await semRes.searchMeaning();
  assert.equal(meaningOut.results.length, 1);
  assert.equal(meaningOut.results[0].points, null);
  assert.equal(meaningOut.results[0].score, null);
});

test("v0.7 §1.2: formatPoints formats exact, decimal, and sub-thousandth points", () => {
  assert.equal(formatPoints(3000), "3000");
  assert.equal(formatPoints(2100), "2100");
  assert.equal(formatPoints(210), "210");
  assert.equal(formatPoints(1000.1), "1000.1");
  assert.equal(formatPoints(0.3), "0.3");
  assert.equal(formatPoints(0.00001), "<0.001");
  assert.equal(formatPoints(0.0004), "<0.001");
  assert.equal(formatPoints(0.001), "0.001");
  assert.equal(formatPoints(0), "0");
});

test("v0.7 §1.7.3: glyphMetrics follows band pitch table and stays <= 24px for Levels 2..8", () => {
  assert.deepEqual(glyphMetrics(2), { levels: 2, bands: 3, bandPitch: 4, chipHeight: 3, height: 12 });
  assert.deepEqual(glyphMetrics(3), { levels: 3, bands: 4, bandPitch: 4, chipHeight: 3, height: 16 });
  assert.deepEqual(glyphMetrics(4), { levels: 4, bands: 5, bandPitch: 4, chipHeight: 3, height: 20 });
  assert.deepEqual(glyphMetrics(5), { levels: 5, bands: 6, bandPitch: 4, chipHeight: 3, height: 24 });
  assert.deepEqual(glyphMetrics(6), { levels: 6, bands: 7, bandPitch: 3, chipHeight: 2, height: 21 });
  assert.deepEqual(glyphMetrics(7), { levels: 7, bands: 8, bandPitch: 3, chipHeight: 2, height: 24 });
  assert.deepEqual(glyphMetrics(8), { levels: 8, bands: 9, bandPitch: 2, chipHeight: 2, height: 18 });
  for (let lv = 2; lv <= 8; lv += 1) {
    assert.ok(glyphMetrics(lv).height <= 24);
  }
});

test("v0.7 §1.2 & §1.3: formatScoreSummary and formatScoreDetail match spec phrasing", () => {
  const score = buildScoreModel({
    points: 2100,
    marks: [0, 1, 0],
    qualities: [3, 3, 2],
    viaRef: [false, false, false],
    significance: 14.24,
    frecency: 1.2,
    recency: Date.UTC(2026, 10, 30, 12, 0, 0),
  }, ["pepper", "salt", "steak"]);

  assert.equal(
    formatScoreSummary(score, { isPage: false }),
    "2100 points: pepper 1000 (this block), salt 100 (1 level down), steak 1000 (this block)",
  );

  const detail = formatScoreDetail(score, { isPage: false });
  assert.equal(detail.header, "2100 points · 1000 per word, ÷10 for each level down");
  assert.deepEqual(detail.rows, [
    { index: 0, label: "pepper", pointsText: "1000", where: "in this block" },
    { index: 1, label: "salt", pointsText: "100", where: "1 level down" },
    { index: 2, label: "steak", pointsText: "1000", where: "in this block · start of a word" },
  ]);
  const expectedDate = new Date(Date.UTC(2026, 10, 30, 12, 0, 0)).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  assert.equal(
    detail.tiesLine,
    `Among equal points: 2 of 3 whole words · rarity 14.2 · opened recently · edited ${expectedDate}`,
  );

  // Dropped term, page result, ref, link, quality 1, wordForm, omitted ties
  const complex = buildScoreModel({
    points: 1010,
    marks: [0, 2],
    qualities: [3, 1],
    viaRef: [false, true],
    dropIndex: 1,
    without: "salt",
    wordForm: true,
    significance: 0,
    frecency: 0,
    recency: 0,
  }, ["pepper", "salt", "steak"]);
  assert.equal(
    formatScoreSummary(complex, { isPage: true }),
    "1010 points: pepper 1000 (page title), salt not in this result, steak 10 (2 levels down through a block reference)",
  );
  const complexDetail = formatScoreDetail(complex, { isPage: true });
  assert.equal(
    complexDetail.header,
    "1010 points · 1000 per word, ÷10 for each level down · found by another word form",
  );
  assert.deepEqual(complexDetail.rows, [
    { index: 0, label: "pepper", pointsText: "1000", where: "in the page title" },
    { index: 1, label: "salt", pointsText: "—", where: "not in this result" },
    { index: 2, label: "steak", pointsText: "10", where: "2 levels down through a block reference · inside a word" },
  ]);
  assert.equal(complexDetail.tiesLine, "Among equal points: 1 of 2 whole words");

  // Page link phrasing
  const linked = buildScoreModel({
    points: 100,
    marks: [1],
    qualities: [3],
    viaRef: [false],
    viaPageLink: [true],
  }, ["lemon"]);
  assert.equal(
    formatScoreSummary(linked, { isPage: false }),
    "100 points: lemon 100 (1 level down through a page link)",
  );
  assert.equal(formatScoreDetail(linked, { isPage: false }).rows[0].where, "1 level down through a page link");
});

test("v0.7 §3: README structure, images, links, docs split, and CHANGELOG [0.7.0]", async () => {
  const root = new URL("../", import.meta.url);
  const readme = await readFile(new URL("README.md", root), "utf8");
  const howItWorks = await readFile(new URL("docs/how-it-works.md", root), "utf8");
  const testing = await readFile(new URL("docs/testing.md", root), "utf8");
  const changelog = await readFile(new URL("CHANGELOG.md", root), "utf8");

  // Required section order
  const headings = [
    "# Strata",
    "## What it does",
    "## Install",
    "## Usage and keys",
    "## Query syntax",
    "## Settings",
    "## Saved searches",
    "## Reveal",
    "## Highlights and preview",
    "## AI tool",
    "## Privacy",
    "## How it was tested",
    "## Credit",
    "## Not yet",
    "## License",
  ];
  let lastPos = -1;
  for (const heading of headings) {
    const pos = readme.indexOf(heading);
    assert.ok(pos > lastPos, `expected "${heading}" in order (pos=${pos}, prev=${lastPos})`);
    lastPos = pos;
  }

  // Absolute image URLs; no local image files created
  const searchImg = "https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/search.png";
  const scoreImg = "https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/score.png";
  assert.ok(readme.includes(searchImg), "README must reference search.png by absolute URL");
  assert.ok(readme.includes(scoreImg), "README must reference score.png by absolute URL");
  assert.ok(readme.indexOf(searchImg) < readme.indexOf("## What it does"), "search.png belongs in intro");
  assert.ok(
    readme.indexOf(scoreImg) > readme.indexOf("## What it does")
      && readme.indexOf(scoreImg) < readme.indexOf("## Install"),
    "score.png belongs in What it does",
  );
  await access(new URL("docs/img/search.png", root));
  await access(new URL("docs/img/score.png", root));

  // Overview video: poster and link by absolute URL, the AI credit, and the Pages step that publishes the file
  const videoPoster = "https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/video.png";
  const videoUrl = "https://svyk.github.io/roam-strata/media/strata-short.mp4";
  assert.ok(readme.includes(videoPoster), "README must reference the video poster by absolute URL");
  assert.ok(readme.includes(videoUrl), "README must link the overview video on the Pages site");
  assert.ok(readme.includes("generated with Google NotebookLM"), "README must say the narration and slides are AI-generated");
  assert.ok(readme.includes("not under the MIT license"), "README must keep the video and screenshots out of the MIT grant");
  await access(new URL("docs/img/video.png", root));
  await access(new URL("docs/video/strata-short.mp4", root));
  const pagesWorkflow = await readFile(new URL(".github/workflows/pages.yml", root), "utf8");
  assert.ok(
    pagesWorkflow.includes("cp docs/video/strata-short.mp4 deploy/media/strata-short.mp4"),
    "the Pages workflow must publish the video at the URL the README links",
  );

  // Links to docs/how-it-works.md and docs/testing.md
  assert.ok(readme.includes("docs/how-it-works.md"));
  assert.ok(readme.includes("docs/testing.md"));
  assert.doesNotMatch(readme, /\]\((?!https?:\/\/|#)/, "README links must be absolute: Roam Depot renders it inside Roam");

  // Keys table lists Alt+S; Settings table lists Show scores
  assert.match(readme, /\|\s*`Alt\+S`\s*\|/);
  assert.match(readme, /\|\s*Show scores\s*\|\s*On\s*\|/);

  // Credit links Alexander Rink's thread
  assert.ok(readme.includes("Alexander Rink"));
  assert.ok(readme.includes("https://x.com/rcvd_io/status/1488609443952705542"));

  // "How it was tested" is at most 6 lines in README
  const testedStart = readme.indexOf("## How it was tested") + "## How it was tested".length;
  const testedEnd = readme.indexOf("## Credit");
  const testedLines = readme.slice(testedStart, testedEnd).trim().split("\n").filter((l) => l.trim().length > 0);
  assert.ok(testedLines.length >= 1 && testedLines.length <= 6, `expected <= 6 lines, got ${testedLines.length}`);

  // Moved text preserved in docs/how-it-works.md and docs/testing.md
  assert.ok(howItWorks.includes("1000 / 10^mark"));
  assert.ok(howItWorks.includes("searchSurprise >= 10"));
  assert.ok(howItWorks.includes("stud(?:y|ie)"));
  assert.ok(testing.includes("0.640 to 0.656"));
  assert.ok(testing.includes("560 known-item searches live in Roam Desktop on Readwisenotes"));
  assert.ok(testing.includes("held-out searches"));

  // CHANGELOG has [0.7.0]
  assert.ok(changelog.includes("## [0.7.0]"));
});

test("v0.7 §4.1: README Not yet lists phones limitation without adding a phone section", async () => {
  const root = new URL("../", import.meta.url);
  const readme = await readFile(new URL("README.md", root), "utf8");
  const notYetStart = readme.indexOf("## Not yet");
  const licenseStart = readme.indexOf("## License");
  assert.ok(notYetStart !== -1 && licenseStart > notYetStart, "expected ## Not yet before ## License");
  const notYetSection = readme.slice(notYetStart, licenseStart);
  assert.ok(
    notYetSection.includes("- Phones: Roam's phone layout has no Command Palette, so there is no way to open Strata there yet"),
    "expected §4.1 phones line under ## Not yet",
  );
  assert.doesNotMatch(readme, /^#{2,3}\s+Phone/im, "README must not add a phone section");
});

const EXPECTED_061 = {
  "pepper salt steak": {
    "total": 3,
    "exactTotal": 3,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-all3",
      "b-ps",
      "b-salad"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "pepper",
          "salt",
          "steak"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 3,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-all3",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Salted pepper Steak",
          "points": 3000,
          "evidence": []
        },
        {
          "uid": "b-ps",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Pepper Steak",
          "points": 2100,
          "evidence": [
            {
              "uid": "b-salt",
              "text": "Add Salt to it.",
              "levels_down": 1,
              "terms": [
                "salt"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        },
        {
          "uid": "b-salad",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Chili and Lime salad",
          "points": 210,
          "evidence": [
            {
              "uid": "b-dress",
              "text": "Salt and pepper the dressing",
              "levels_down": 1,
              "terms": [
                "pepper",
                "salt"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-steak-deep",
              "text": "Steak",
              "levels_down": 2,
              "terms": [
                "steak"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "thyme rosemary": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-ref-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "thyme",
          "rosemary"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-ref-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Marinate with thyme ((b-ref-target))",
          "points": 1100,
          "evidence": [
            {
              "uid": "b-ref-target",
              "text": "Fresh rosemary sprig",
              "levels_down": 1,
              "terms": [
                "rosemary"
              ],
              "via_reference": true,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "garlic lemon": {
    "total": 1,
    "exactTotal": 0,
    "formTotal": 0,
    "linkTotal": 1,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-link-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "garlic",
          "lemon"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 1,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "via_page_link": true,
          "uid": "b-link-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Serve with garlic [[Sauce Book]]",
          "points": 1010,
          "evidence": [
            {
              "uid": "b-sauce-lemon",
              "text": "Squeeze lemon juice",
              "levels_down": 2,
              "terms": [
                "lemon"
              ],
              "via_reference": false,
              "via_page_link": true,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "planning autumn": {
    "total": 2,
    "exactTotal": 1,
    "formTotal": 1,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-plan-exact",
      "b-plan-stem"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "planning",
          "autumn"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 2,
      "form_total": 1,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-plan-exact",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Planning the autumn menu",
          "points": 2000,
          "evidence": []
        },
        {
          "word_form": true,
          "uid": "b-plan-stem",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "We plan the autumn dinner",
          "points": 2000,
          "evidence": []
        }
      ]
    }
  },
  "alpha beta gamma": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": true,
    "oddWord": {
      "index": 2,
      "term": "gamma"
    },
    "nearFirst": false,
    "results": [
      "b-weak-root"
    ],
    "likely": [
      "b-ab1",
      "b-ab4",
      "b-ab3"
    ],
    "groups": [
      {
        "without": "beta",
        "termIndex": 1,
        "results": [
          "b-ag1"
        ]
      },
      {
        "without": "gamma",
        "termIndex": 2,
        "results": [
          "b-ab2"
        ]
      }
    ],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "alpha",
          "beta",
          "gamma"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-weak-root",
          "type": "block",
          "page": "Archive",
          "path": [
            "Archive"
          ],
          "text": "Quarterly archive",
          "points": 30,
          "evidence": [
            {
              "uid": "b-weak-a",
              "text": "alpha note",
              "levels_down": 2,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-b",
              "text": "beta note",
              "levels_down": 2,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-g",
              "text": "gamma footnote",
              "levels_down": 2,
              "terms": [
                "gamma"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ],
      "odd_word": "gamma",
      "likely": [
        {
          "uid": "b-ab1",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha protocol with beta check",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        },
        {
          "uid": "b-ab4",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha and beta checklist",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        },
        {
          "uid": "b-ab3",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha beta summary",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        }
      ],
      "groups": [
        {
          "without": "beta",
          "results": [
            {
              "uid": "b-ag1",
              "type": "block",
              "page": "Misc One",
              "path": [
                "Misc One"
              ],
              "text": "alpha notes with gamma",
              "points": 2000,
              "evidence": []
            }
          ]
        },
        {
          "without": "gamma",
          "results": [
            {
              "uid": "b-ab2",
              "type": "block",
              "page": "Lab Notebook",
              "path": [
                "Lab Notebook"
              ],
              "text": "alpha calibration",
              "points": 1100,
              "evidence": [
                {
                  "uid": "b-ab2-c",
                  "text": "beta verification",
                  "levels_down": 1,
                  "terms": [
                    "beta"
                  ],
                  "via_reference": false,
                  "quality": 3
                }
              ]
            }
          ]
        }
      ]
    }
  },
  "alpha beta zeta": {
    "total": 3,
    "exactTotal": 3,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": true,
    "weak": false,
    "oddWord": {
      "index": 2,
      "term": "zeta"
    },
    "nearFirst": false,
    "results": [
      "b-ab2",
      "pg-misc1",
      "b-weak-root"
    ],
    "likely": [
      "b-ab1",
      "b-ab4",
      "b-ab3"
    ],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "alpha",
          "beta",
          "zeta"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 0,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [],
      "odd_word": "zeta",
      "likely": [
        {
          "uid": "b-ab1",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha protocol with beta check",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        },
        {
          "uid": "b-ab4",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha and beta checklist",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        },
        {
          "uid": "b-ab3",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha beta summary",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        }
      ],
      "closest": [
        {
          "uid": "b-ab2",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha calibration",
          "points": 1100,
          "evidence": [
            {
              "uid": "b-ab2-c",
              "text": "beta verification",
              "levels_down": 1,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "zeta"
        },
        {
          "uid": "pg-misc1",
          "type": "page",
          "page": "Misc One",
          "path": [],
          "text": "Misc One",
          "points": 200,
          "evidence": [
            {
              "uid": "b-ag1",
              "text": "alpha notes with gamma",
              "levels_down": 1,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-z1",
              "text": "zeta function notes",
              "levels_down": 1,
              "terms": [
                "zeta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "beta"
        },
        {
          "uid": "b-weak-root",
          "type": "block",
          "page": "Archive",
          "path": [
            "Archive"
          ],
          "text": "Quarterly archive",
          "points": 20,
          "evidence": [
            {
              "uid": "b-weak-a",
              "text": "alpha note",
              "levels_down": 2,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-b",
              "text": "beta note",
              "levels_down": 2,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "zeta"
        }
      ]
    }
  },
  "[[Sauce Book]] garlic": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-link-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "garlic"
        ],
        "exclude": [],
        "ignored": [],
        "refs": [
          "Sauce Book"
        ]
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-link-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Serve with garlic [[Sauce Book]]",
          "points": 2000,
          "evidence": []
        }
      ]
    }
  },
  "Grill Notes thyme": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "pg-grill"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "grill",
          "notes",
          "thyme"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "pg-grill",
          "type": "page",
          "page": "Grill Notes",
          "path": [],
          "text": "Grill Notes",
          "points": 2100,
          "evidence": [
            {
              "uid": "b-ref-host",
              "text": "Marinate with thyme ((b-ref-target))",
              "levels_down": 1,
              "terms": [
                "thyme"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ]
    }
  }
};
