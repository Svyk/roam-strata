import assert from "node:assert/strict";
import test from "node:test";

import {
  bestSuggestion,
  bestTitleSuggestion,
  buildWordCounts,
  countWordsInto,
  isSuggestibleWord,
  maxDistanceFor,
  osaDistance,
  tokenizeWords,
} from "../src/suggest.js";

// Plain full-matrix OSA, the reference for the banded version.
function referenceOsa(a, b) {
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) d[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

test("distance bounds by word length", () => {
  assert.equal(maxDistanceFor(3), 0);
  assert.equal(maxDistanceFor(4), 1);
  assert.equal(maxDistanceFor(5), 1);
  assert.equal(maxDistanceFor(6), 2);
  assert.equal(maxDistanceFor(12), 2);
});

test("banded OSA agrees with the full matrix inside the band and reports max + 1 outside it", () => {
  const words = ["ezetimibe", "ezetimbe", "ezetimibee", "zeetimibe", "pepper", "peper", "pepperr", "ppeper", "steak", "stake", "tseak", "", "a"];
  for (const a of words) {
    for (const b of words) {
      for (const max of [0, 1, 2, 3]) {
        const truth = referenceOsa(a, b);
        const got = osaDistance(a, b, max);
        assert.equal(got, truth <= max ? truth : max + 1, `${a} vs ${b} max ${max}`);
      }
    }
  }
});

test("adjacent swaps cost one edit", () => {
  assert.equal(osaDistance("steak", "setak", 2), 1);
  assert.equal(osaDistance("tseak", "steak", 1), 1);
});

test("tokens: 3+ letters, lower-cased, no stop words, no ((uid)) contents, no URLs", () => {
  assert.deepEqual(tokenizeWords("The Pepper steak, with ((abcDEF123)) and https://example.com/Path?x=1 or www.site.org/foo ok"), [
    "pepper",
    "steak",
  ]);
  assert.deepEqual(tokenizeWords("naïve café 42 ab"), ["naïve", "café"]);
  assert.deepEqual(tokenizeWords(""), []);
  assert.deepEqual(tokenizeWords(null), []);
});

test("countWordsInto counts occurrences across texts", () => {
  const counts = new Map();
  countWordsInto(counts, ["salt salt pepper", "Pepper"]);
  assert.deepEqual([...counts], [["salt", 2], ["pepper", 2]]);
});

test("buildWordCounts chunks the work, yields between chunks, and discards a partial map on cancel", async () => {
  const texts = Array.from({ length: 12 }, (_, i) => `word${"x".repeat(1)} alpha${i % 2 === 0 ? "" : "s"}`);
  let yields = 0;
  const counts = await buildWordCounts([texts], { yieldTurn: () => { yields += 1; return Promise.resolve(); }, chunkSize: 5 });
  assert.equal(yields, 3);
  assert.equal(counts.get("wordx"), 12);

  let calls = 0;
  const cancelled = await buildWordCounts([texts], {
    yieldTurn: () => Promise.resolve(),
    chunkSize: 5,
    isCancelled: () => {
      calls += 1;
      return calls > 1;
    },
  });
  assert.equal(cancelled, null);
});

test("suggestible words are unquoted-eligible: letters only, 4 or more", () => {
  assert.equal(isSuggestibleWord("pepper"), true);
  assert.equal(isSuggestibleWord("abc"), false);
  assert.equal(isSuggestibleWord("c++ok"), false);
  assert.equal(isSuggestibleWord("abc1"), false);
});

test("bestSuggestion: smallest distance first, then highest count, within the bound", () => {
  const counts = new Map([
    ["ezetimibe", 40],
    ["ezetimibes", 90],
    ["ezetrol", 500],
    ["pepper", 10],
    ["peppers", 3],
  ]);
  const a = bestSuggestion("ezetimbe", counts);
  assert.equal(a.word, "ezetimibe");
  assert.equal(a.distance, 1);

  // Two candidates at distance 1: the more frequent one wins.
  const tie = bestSuggestion("peper", new Map([["pepper", 10], ["paper", 99], ["peter", 2]]));
  assert.equal(tie.word, "paper");

  // 4-5 letter words allow one edit only.
  assert.equal(bestSuggestion("stek", new Map([["steak", 5], ["stack", 100]])).word, "steak");
  assert.equal(bestSuggestion("zzzz", new Map([["zzzzzz", 5]])), null);
  // 6+ letters allow two.
  assert.equal(bestSuggestion("pepper", new Map([["pepperoni", 5], ["pepp", 1], ["peppery", 1]])).word, "peppery");
  assert.equal(bestSuggestion("abc", new Map([["abd", 1]])), null);
  assert.equal(bestSuggestion("pepper", new Map([["pepper", 9]])), null, "the typed word itself is never a suggestion");
});

test("bestSuggestion tie on distance and count goes alphabetical", () => {
  const best = bestSuggestion("tast", new Map([["tasty", 4], ["taste", 4], ["tart", 4]]));
  assert.equal(best.word, "tart");
});

test("bestTitleSuggestion: closest title, then the shorter one", () => {
  const titles = ["Recipes", "Receipts", "Reciped Notes", "Home", "recipes archive"];
  assert.equal(bestTitleSuggestion("Recipe", titles).title, "Recipes");
  assert.equal(bestTitleSuggestion("Recepts", titles).title, "Receipts");
  assert.equal(bestTitleSuggestion("Rcipes", ["Recipes archive", "Recipes"]).title, "Recipes");
  assert.equal(bestTitleSuggestion("Hom", titles), null, "3-letter titles allow no edits");
  assert.equal(bestTitleSuggestion("Zzzzzz", titles), null);
  // Equal distance: the shorter title wins.
  assert.equal(bestTitleSuggestion("Housee", ["Houses", "Housess"]).title, "Houses");
});

test("bestTitleSuggestion: a typed title that matches several pages only by case gets the exact-case candidates", () => {
  assert.equal(bestTitleSuggestion("home", ["Home", "HOME", "Plans"]).title, "HOME");
  assert.equal(bestTitleSuggestion("notes", ["Notes", "NOTES"]).distance, 0);
  assert.equal(bestTitleSuggestion("Home", ["Home", "Plans"]), null, "the exact title itself is never a suggestion");
  assert.equal(bestTitleSuggestion("hom", ["Home"]), null, "still no edits below four letters");
});
