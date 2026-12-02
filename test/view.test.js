import assert from "node:assert/strict";
import test from "node:test";

import { makePatternStem } from "../src/query.js";
import {
  buildPath,
  findTextMatches,
  highlightSegments,
  mergeEvidence,
  snippetWindow,
  stripEmphasis,
  truncatePath,
} from "../src/view.js";

test("highlightSegments matches case-insensitively with term indices and without producing HTML", () => {
  const segments = highlightSegments("<script>Salted Pepper Steak</script>", ["pepper", "salt"]);
  assert.deepEqual(segments, [
    { text: "<script>", match: false },
    { text: "Salt", match: true, term: 1 },
    { text: "ed ", match: false },
    { text: "Pepper", match: true, term: 0 },
    { text: " Steak</script>", match: false },
  ]);
  assert.equal(segments.map((s) => s.text).join(""), "<script>Salted Pepper Steak</script>");
});

test("highlightSegments resolves overlaps by earlier start then longer match, and keeps adjacent terms distinct", () => {
  const overlapping = highlightSegments("Fresh Black Peppercorns", ["black pepper", "pepper"]);
  assert.deepEqual(overlapping, [
    { text: "Fresh ", match: false },
    { text: "Black Pepper", match: true, term: 0 },
    { text: "corns", match: false },
  ]);

  // Earlier start wins even if its term index is larger
  const earlierStart = highlightSegments("Fresh Black Peppercorns", ["pepper", "black pepper"]);
  assert.deepEqual(earlierStart, [
    { text: "Fresh ", match: false },
    { text: "Black Pepper", match: true, term: 1 },
    { text: "corns", match: false },
  ]);

  // Same start: longer match wins
  const sameStart = highlightSegments("Salted", ["salt", "salted"]);
  assert.deepEqual(sameStart, [
    { text: "Salted", match: true, term: 1 },
  ]);

  // Adjacent terms keep their own term indices
  const adjacent = highlightSegments("Salted", ["salt", "ed"]);
  assert.deepEqual(adjacent, [
    { text: "Salt", match: true, term: 0 },
    { text: "ed", match: true, term: 1 },
  ]);

  const punctuation = highlightSegments("Use c++ (b) at 50% for tri-o", ["c++", "(b)", "50%", "tri-o"]);
  assert.deepEqual(
    punctuation.filter((s) => s.match).map((s) => [s.text, s.term]),
    [["c++", 0], ["(b)", 1], ["50%", 2], ["tri-o", 3]],
  );
});

test("highlightSegments handles empty text and unmatched terms", () => {
  assert.deepEqual(highlightSegments("", ["salt"]), []);
  assert.deepEqual(highlightSegments("plain text", []), [{ text: "plain text", match: false }]);
  assert.deepEqual(highlightSegments("plain text", ["missing"]), [{ text: "plain text", match: false }]);
});

test("highlightSegments and snippetWindow preserve exact indices after length-changing case folds like İ", () => {
  // "İ" (U+0130, length 1) lowercases to "i\u0307" (length 2), which would shift indices on a lowercased copy.
  const text = "İstanbul \u0130zmir Salted Pepper";
  const segments = highlightSegments(text, ["salt", "pepper"]);
  assert.deepEqual(segments, [
    { text: "İstanbul \u0130zmir ", match: false },
    { text: "Salt", match: true, term: 0 },
    { text: "ed ", match: false },
    { text: "Pepper", match: true, term: 1 },
  ]);
  assert.equal(segments.map((s) => s.text).join(""), text);

  const longText = `İstanbul ${"alpha ".repeat(25)}Salted Pepper${" omega".repeat(25)}`;
  const snippet = snippetWindow(longText, ["salt", "pepper"], 60);
  assert.ok(snippet.includes("Salted Pepper"), `expected intact match in "${snippet}"`);
});

test("snippetWindow leaves short lines intact and centers long lines around the first matched term", () => {
  assert.equal(snippetWindow("Short   block\nwith lines", ["block"], 80), "Short block with lines");

  const longText = `${"alpha ".repeat(25)}special-pepper-term${" omega".repeat(25)}`;
  const snippet = snippetWindow(longText, ["pepper"], 60);
  assert.ok(snippet.length <= 60, `expected <= 60, got ${snippet.length}`);
  assert.ok(snippet.includes("pepper"), `expected snippet to contain term: ${snippet}`);
  assert.ok(snippet.startsWith("…"));
  assert.ok(snippet.endsWith("…"));

  const early = snippetWindow(`pepper ${"word ".repeat(30)}`, ["pepper"], 40);
  assert.ok(early.length <= 40);
  assert.ok(early.startsWith("pepper "));
  assert.ok(early.endsWith("…"));
});

test("snippetWindow shows windows around each distant term in text order, merging overlaps and joining with ' … '", () => {
  // Live case: 300-char block starting with "Steak:" and "salt and pepper" ~200 chars later
  const filler = "seared over charcoal with fresh herbs and garlic butter ".repeat(4);
  const block = `Steak: ${filler}finish with salt and pepper right before resting on a warm plate.`;
  assert.ok(block.length >= 280);

  const snippet = snippetWindow(block, ["pepper", "salt", "steak"], 78);
  assert.ok(snippet.length <= 78, `expected <= 78, got ${snippet.length}: "${snippet}"`);
  assert.ok(snippet.includes("Steak"), `expected Steak in "${snippet}"`);
  assert.ok(snippet.includes("salt"), `expected salt in "${snippet}"`);
  assert.ok(snippet.includes("pepper"), `expected pepper in "${snippet}"`);
  assert.ok(snippet.includes(" … "), `expected ' … ' joiner in "${snippet}"`);
  // "salt" and "pepper" are close so their windows merge into one window, leaving a single ' … '
  assert.equal(snippet.split(" … ").length, 2, `expected merged salt/pepper window in "${snippet}"`);
  assert.ok(snippet.indexOf("Steak") < snippet.indexOf("salt"));
  assert.ok(snippet.indexOf("salt") < snippet.indexOf("pepper"));
});

test("stripEmphasis removes **, __, ^^, ~~ and leaves all other markup intact", () => {
  assert.equal(
    stripEmphasis("**Steak** with __salt__, ^^pepper^^, and ~~old~~ [[Recipes]] ((uid1)) #tag *one* _two_"),
    "Steak with salt, pepper, and old [[Recipes]] ((uid1)) #tag *one* _two_",
  );

  // Path, result line, and evidence line all strip emphasis before highlighting
  assert.equal(
    truncatePath([{ text: "**Recipes**" }, { text: "__Dinner__ ^^Hot^^" }, { text: "~~Old~~ Grill" }]),
    "Recipes › Dinner Hot › Old Grill",
  );

  const cleanedLine = snippetWindow("**Steak**: add __salt__ and ^^pepper^^", ["steak", "salt", "pepper"], 80);
  assert.equal(cleanedLine, "Steak: add salt and pepper");
  const marked = highlightSegments(cleanedLine, ["steak", "salt", "pepper"]);
  assert.deepEqual(
    marked.filter((s) => s.match).map((s) => s.text),
    ["Steak", "salt", "pepper"],
  );
});

test("truncatePath keeps short paths intact and middle-truncates deep or long paths", () => {
  assert.equal(truncatePath([]), "");
  assert.equal(truncatePath([{ text: "Recipes" }]), "Recipes");
  assert.equal(
    truncatePath([{ text: "Recipes" }, { text: "Dinner" }, { text: "Grilling" }]),
    "Recipes › Dinner › Grilling",
  );

  const deep = [
    { text: "Recipes" },
    { text: "Summer" },
    { text: "Dinner" },
    { text: "Grilling" },
    { text: "Marinades" },
  ];
  assert.equal(truncatePath(deep, 76), "Recipes › … › Marinades");

  const veryLong = [
    { text: "A very long top-level project page title indeed" },
    { text: "Middle branch" },
    { text: "Another very long immediate parent block description" },
  ];
  const out = truncatePath(veryLong, 48);
  assert.ok(out.includes(" › … › "), `expected middle ellipsis in "${out}"`);
  assert.ok(out.length <= 48, `expected <= 48, got ${out.length}`);
});

test("buildPath orders ancestors page-first down to immediate parent", () => {
  const parents = new Map([
    [2, 1],
    [3, 2],
    [4, 3],
  ]);
  const nodes = new Map([
    [1, { uid: "p1", text: "Recipes" }],
    [2, { uid: "b2", text: "Dinner" }],
    [3, { uid: "b3", text: "Salads" }],
    [4, { uid: "b4", text: "Chili and Lime salad" }],
  ]);

  assert.deepEqual(buildPath(4, (id) => parents.get(id), nodes), [
    { uid: "p1", text: "Recipes" },
    { uid: "b2", text: "Dinner" },
    { uid: "b3", text: "Salads" },
  ]);
  assert.deepEqual(buildPath(1, (id) => parents.get(id), nodes), []);
});

test("mergeEvidence omits mark-0 hits, merges terms on the same block, and sorts nearest first", () => {
  const nodes = new Map([
    [2, { uid: "b2", text: "Chili and Lime salad" }],
    [3, { uid: "b3", text: "Salt and pepper the dressing" }],
    [5, { uid: "b5", text: "Steak" }],
  ]);

  const evidence = mergeEvidence(
    { id: 2, marks: [0, 2, 1, 1], evidence: [2, 5, 3, 3], viaRef: [false, true, false, false] },
    ["salad", "steak", "pepper", "salt"],
    nodes,
  );

  assert.deepEqual(evidence, [
    { uid: "b3", text: "Salt and pepper the dressing", mark: 1, terms: ["pepper", "salt"], viaRef: false },
    { uid: "b5", text: "Steak", mark: 2, terms: ["steak"], viaRef: true },
  ]);
});

test("highlightSegments and snippetWindow fall back to cleaned terms when display cleanup changes them", () => {
  const pyBlock = `Python classes: ${"inheritance notes and guidelines ".repeat(6)}always call super().__init__() in subclasses.`;
  const pyTerms = ["python", "__init__"];
  const pySnippet = snippetWindow(pyBlock, pyTerms, 78);
  assert.ok(pySnippet.length <= 78, `expected <= 78, got ${pySnippet.length}: "${pySnippet}"`);
  assert.ok(pySnippet.includes("Python"), `expected Python in "${pySnippet}"`);
  assert.ok(pySnippet.includes("init"), `expected cleaned init in "${pySnippet}"`);
  assert.deepEqual(
    highlightSegments(pySnippet, pyTerms).filter((s) => s.match).map((s) => s.text),
    ["Python", "init"],
  );

  // Raw match still wins when the text itself has the uncleaned term
  assert.deepEqual(
    highlightSegments("call __init__ now", ["__init__"]).filter((s) => s.match).map((s) => s.text),
    ["__init__"],
  );

  const shortRecipe = "Recipe with salt  pepper and garlic";
  const recipeTerms = ["recipe", "salt  pepper"];
  const shortSnippet = snippetWindow(shortRecipe, recipeTerms, 78);
  assert.equal(shortSnippet, "Recipe with salt pepper and garlic");
  assert.deepEqual(
    highlightSegments(shortSnippet, recipeTerms).filter((s) => s.match).map((s) => s.text),
    ["Recipe", "salt pepper"],
  );

  const longRecipe = `Recipe: ${"prepare the pan with butter and thyme ".repeat(5)}finish with salt  pepper before serving.`;
  const longSnippet = snippetWindow(longRecipe, recipeTerms, 78);
  assert.ok(longSnippet.length <= 78, `expected <= 78, got ${longSnippet.length}: "${longSnippet}"`);
  assert.ok(longSnippet.includes("Recipe"), `expected Recipe in "${longSnippet}"`);
  assert.ok(longSnippet.includes("salt pepper"), `expected salt pepper in "${longSnippet}"`);
  assert.deepEqual(
    highlightSegments(longSnippet, recipeTerms).filter((s) => s.match).map((s) => s.text),
    ["Recipe", "salt pepper"],
  );

  // Terms that clean to empty string must not match anything
  assert.deepEqual(highlightSegments("plain text", ["____", "**", "   "]), [
    { text: "plain text", match: false },
  ]);
});

test("snippetWindow overflow uses remaining line budget for a later window too", () => {
  const phrase = "a seventy-character exact quoted phrase that overflows seventy-eight chars here";
  const text = `Steak: ${"x ".repeat(60)}${phrase}`;
  const snippet = snippetWindow(text, ["steak", phrase], 78);
  assert.ok(snippet.length <= 78, `expected <= 78, got ${snippet.length}: "${snippet}"`);
  assert.ok(snippet.startsWith("Steak"), `expected Steak at start of "${snippet}"`);
  assert.ok(snippet.includes(" … "), `expected separator in "${snippet}"`);
  assert.ok(
    snippet.includes("a seventy-character exact quoted phrase"),
    `expected start of overflowing phrase in "${snippet}"`,
  );
  assert.ok(snippet.endsWith("…"), `expected trailing ellipsis in "${snippet}"`);
});

test("snippetWindow snaps window edges to whitespace within 12 chars without cutting words or matched terms", () => {
  const block = [
    "Last weekend we visited Chef's Bistro Pepper Revelation downtown for dinner,",
    "and everyone raved about Paris's famous steak au poivre with crispy fries,",
    "even for a total gourmaniac, salt. We do, however, recommend booking early.",
  ].join(" ");
  const snippet = snippetWindow(block, ["pepper", "steak", "salt"], 78);
  assert.ok(snippet.length <= 78, `expected <= 78, got ${snippet.length}: "${snippet}"`);
  assert.ok(snippet.includes("Pepper"), `expected Pepper in "${snippet}"`);
  assert.ok(snippet.includes("steak"), `expected steak in "${snippet}"`);
  assert.ok(snippet.includes("salt"), `expected salt in "${snippet}"`);

  // Every window boundary must sit on whitespace or start/end of text
  const hasLead = snippet.startsWith("…");
  const hasTrail = snippet.endsWith("…");
  const core = snippet.slice(hasLead ? 1 : 0, hasTrail ? -1 : snippet.length);
  const parts = core.split(" … ");
  let searchFrom = 0;
  for (const part of parts) {
    const idx = block.indexOf(part, searchFrom);
    assert.ok(idx !== -1, `expected part "${part}" in block from ${searchFrom}`);
    const endIdx = idx + part.length;
    assert.ok(
      idx === 0 || block[idx - 1] === " ",
      `window starts mid-word: "${part}" at ${idx} in "${snippet}"`,
    );
    assert.ok(
      endIdx === block.length || block[endIdx] === " ",
      `window ends mid-word: "${part}" at ${endIdx} in "${snippet}"`,
    );
    searchFrom = endIdx;
  }

  // Matched term near the very start or end snaps cleanly with no ellipsis on that side
  const nearEdges = `Hello world ${"filler ".repeat(20)}at the finish`;
  const edgeSnippet = snippetWindow(nearEdges, ["world", "finish"], 50);
  assert.ok(edgeSnippet.length <= 50, `expected <= 50, got ${edgeSnippet.length}: "${edgeSnippet}"`);
  assert.ok(!edgeSnippet.startsWith("…"), `expected no leading ellipsis in "${edgeSnippet}"`);
  assert.ok(!edgeSnippet.endsWith("…"), `expected no trailing ellipsis in "${edgeSnippet}"`);
  assert.ok(edgeSnippet.startsWith("Hello world"));
  assert.ok(edgeSnippet.endsWith("at the finish"));

  // A matched term inside a compound token is never cut
  const compound = `${"alpha ".repeat(20)}special-pepper-term${" omega".repeat(20)}`;
  const compoundSnippet = snippetWindow(compound, ["pepper"], 40);
  assert.ok(compoundSnippet.length <= 40);
  assert.ok(compoundSnippet.includes("special-pepper-term"), `expected intact token in "${compoundSnippet}"`);
});

test("snippetWindow defaults to the doubled 280-character budget", () => {
  const longHighlight = `${"word ".repeat(40)}pepper${" context".repeat(40)}`;
  const snippet = snippetWindow(longHighlight, ["pepper"]);
  assert.ok(snippet.length > 140 && snippet.length <= 280, `expected 141..280, got ${snippet.length}`);
  assert.ok(snippet.includes("pepper"));
});

test("findTextMatches finds case-insensitive matches across nodes, applies cleaned fallback, and caps at 400 per term", () => {
  const texts = [
    "Salted Pepper Steak",
    "Call init and __init__ here",
    "Add salt  pepper or salt pepper",
  ];
  const matches = findTextMatches(texts, ["pepper", "salt", "__init__", "salt  pepper"]);
  assert.deepEqual(matches, [
    { node: 0, start: 0, end: 4, term: 1 },
    { node: 0, start: 7, end: 13, term: 0 },
    // Node 1 has raw "__init__", so raw wins on that node
    { node: 1, start: 14, end: 22, term: 2 },
    // Node 2 has raw "salt  pepper" (earlier start beats "salt" and "pepper"), then "salt" and "pepper"
    { node: 2, start: 4, end: 16, term: 3 },
    { node: 2, start: 20, end: 24, term: 1 },
    { node: 2, start: 25, end: 31, term: 0 },
  ]);

  // Cleaned-term fallback when raw emphasis/spacing is stripped by Roam's renderer
  const fallbackMatches = findTextMatches(
    ["call init now", "season with salt pepper"],
    ["__init__", "salt  pepper"],
  );
  assert.deepEqual(fallbackMatches, [
    { node: 0, start: 5, end: 9, term: 0 },
    { node: 1, start: 12, end: 23, term: 1 },
  ]);

  // 400 ranges per term cap (each term gets its own 400 cap)
  const manyNodes = Array.from({ length: 450 }, () => "pepper and salt");
  const capped = findTextMatches(manyNodes, ["pepper", "salt"]);
  const term0 = capped.filter((m) => m.term === 0);
  const term1 = capped.filter((m) => m.term === 1);
  assert.equal(term0.length, 400);
  assert.equal(term1.length, 400);
  assert.equal(term0[399].node, 399);
  assert.equal(term1[399].node, 399);
});

test("v0.4: highlightSegments, snippetWindow and findTextMatches match pattern needles case-insensitively and keep user regex literal", () => {
  const stud = makePatternStem("stud");
  const segments = highlightSegments("Study of studies, studied by student in studio", ["sleep", stud]);
  assert.deepEqual(
    segments.filter((s) => s.match).map((s) => [s.text, s.term]),
    [["Study", 1], ["studie", 1], ["studie", 1]],
  );

  // User-typed literal string with regex syntax is NEVER evaluated as regex
  const literal = highlightSegments("Study of studies", ["stud(?:y|ie)"]);
  assert.deepEqual(literal, [{ text: "Study of studies", match: false }]);

  const longText = `${"alpha ".repeat(30)}Case Study results${" omega".repeat(30)}`;
  const snippet = snippetWindow(longText, [stud], 50);
  assert.ok(snippet.includes("Study"), `expected Study in "${snippet}"`);

  const matches = findTextMatches(["Case Study", "Two studies", "A student"], ["other", stud]);
  assert.deepEqual(matches, [
    { node: 0, start: 5, end: 10, term: 1 },
    { node: 1, start: 4, end: 10, term: 1 },
  ]);
});

test("v0.5: mergeEvidence preserves viaPageLink distinct from viaRef", () => {
  const nodeById = new Map([
    [11, { id: 11, uid: "b11", text: "linked note" }],
    [12, { id: 12, uid: "b12", text: "referenced note" }],
    [13, { id: 13, uid: "b13", text: "child note" }],
  ]);
  const evidence = mergeEvidence(
    {
      marks: [0, 2, 1, 1],
      evidence: [2, 11, 12, 13],
      viaRef: [false, false, true, false],
      viaPageLink: [false, true, false, false],
      qualities: [3, 3, 2, 3],
    },
    ["alpha", "beta", "gamma", "delta"],
    nodeById,
  );
  assert.deepEqual(evidence, [
    { uid: "b12", text: "referenced note", mark: 1, terms: ["gamma"], viaRef: true, viaPageLink: false, quality: 2 },
    { uid: "b13", text: "child note", mark: 1, terms: ["delta"], viaRef: false, viaPageLink: false, quality: 3 },
    { uid: "b11", text: "linked note", mark: 2, terms: ["beta"], viaRef: false, viaPageLink: true, quality: 3 },
  ]);
});
