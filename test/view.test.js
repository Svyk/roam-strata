import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPath,
  highlightSegments,
  mergeEvidence,
  snippetWindow,
  stripEmphasis,
  truncatePath,
} from "../src/view.js";

test("highlightSegments matches case-insensitively without producing HTML", () => {
  const segments = highlightSegments("<script>Salted Pepper Steak</script>", ["pepper", "salt"]);
  assert.deepEqual(segments, [
    { text: "<script>", match: false },
    { text: "Salt", match: true },
    { text: "ed ", match: false },
    { text: "Pepper", match: true },
    { text: " Steak</script>", match: false },
  ]);
  assert.equal(segments.map((s) => s.text).join(""), "<script>Salted Pepper Steak</script>");
});

test("highlightSegments merges overlapping and adjacent terms cleanly", () => {
  const overlapping = highlightSegments("Fresh Black Peppercorns", ["black pepper", "pepper"]);
  assert.deepEqual(overlapping, [
    { text: "Fresh ", match: false },
    { text: "Black Pepper", match: true },
    { text: "corns", match: false },
  ]);

  const adjacent = highlightSegments("Salted", ["salt", "ed"]);
  assert.deepEqual(adjacent, [{ text: "Salted", match: true }]);

  const punctuation = highlightSegments("Use c++ (b) at 50% for tri-o", ["c++", "(b)", "50%", "tri-o"]);
  assert.deepEqual(
    punctuation.filter((s) => s.match).map((s) => s.text),
    ["c++", "(b)", "50%", "tri-o"],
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
    { text: "Salt", match: true },
    { text: "ed ", match: false },
    { text: "Pepper", match: true },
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
    { id: 2, marks: [0, 2, 1, 1], evidence: [2, 5, 3, 3] },
    ["salad", "steak", "pepper", "salt"],
    nodes,
  );

  assert.deepEqual(evidence, [
    { uid: "b3", text: "Salt and pepper the dressing", mark: 1, terms: ["pepper", "salt"] },
    { uid: "b5", text: "Steak", mark: 2, terms: ["steak"] },
  ]);
});
