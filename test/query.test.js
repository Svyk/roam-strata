import assert from "node:assert/strict";
import test from "node:test";

import {
  applySuggestions,
  buildSemanticQuery,
  isPatternTerm,
  makePatternStem,
  parseQuery as parseFull,
  STOP_WORDS,
  stemTerm,
} from "../src/query.js";

// The v0.2 shape: words only. Refs, scopes and spans are covered by the v0.3 tests below.
function parseQuery(text) {
  const { include, exclude, ignored } = parseFull(text);
  return { include, exclude, ignored };
}

test("empty, whitespace, and non-string queries return empty lists", () => {
  assert.deepEqual(parseQuery(""), { include: [], exclude: [], ignored: [] });
  assert.deepEqual(parseQuery("   \t\n  "), { include: [], exclude: [], ignored: [] });
  assert.deepEqual(parseQuery(null), { include: [], exclude: [], ignored: [] });
  assert.deepEqual(parseQuery(undefined), { include: [], exclude: [], ignored: [] });
});

test("splits words on whitespace, lowercases, and de-duplicates", () => {
  assert.deepEqual(parseQuery("Pepper   SALT\tsteak pepper"), {
    include: ["pepper", "salt", "steak"],
    exclude: [],
    ignored: [],
  });
});

test("keeps quoted phrases as single terms and supports unclosed trailing quote", () => {
  assert.deepEqual(parseQuery('"Black Pepper" steak'), {
    include: ["black pepper", "steak"],
    exclude: [],
    ignored: [],
  });
  assert.deepEqual(parseQuery('steak "black pepper'), {
    include: ["steak", "black pepper"],
    exclude: [],
    ignored: [],
  });
});

test("parses excluded words and excluded quoted phrases", () => {
  assert.deepEqual(parseQuery('steak -garlic -"red wine" -GARLIC'), {
    include: ["steak"],
    exclude: ["garlic", "red wine"],
    ignored: [],
  });
});

test("preserves punctuation, internal hyphens, and internal quotes", () => {
  assert.deepEqual(parseQuery('tri-o c++ (b) 50% a"b'), {
    include: ["tri-o", "c++", "(b)", "50%", 'a"b'],
    exclude: [],
    ignored: [],
  });
});

test("ignores unquoted terms shorter than 2 characters, keeps quoted 1-char terms", () => {
  assert.deepEqual(parseQuery('x salt -y "z" -"q"'), {
    include: ["salt", "z"],
    exclude: ["q"],
    ignored: ["x", "-y"],
  });
  assert.deepEqual(parseQuery("a -"), {
    include: [],
    exclude: [],
    ignored: ["a", "-"],
  });
});

test("ignores unquoted stop words unless quoted or nothing else would be left", () => {
  assert.deepEqual(parseQuery("the salt of the steak"), {
    include: ["salt", "steak"],
    exclude: [],
    ignored: ["the", "of"],
  });
  assert.deepEqual(parseQuery('"the" salt of'), {
    include: ["the", "salt"],
    exclude: [],
    ignored: ["of"],
  });
  assert.deepEqual(parseQuery('the "the" salt'), {
    include: ["the", "salt"],
    exclude: [],
    ignored: [],
  });
  assert.deepEqual(parseQuery("the of and"), {
    include: ["the", "of", "and"],
    exclude: [],
    ignored: [],
  });
  assert.deepEqual(parseQuery("a the of"), {
    include: ["the", "of"],
    exclude: [],
    ignored: ["a"],
  });
  assert.deepEqual(parseQuery('steak -the -"the"'), {
    include: ["steak"],
    exclude: ["the"],
    ignored: [],
  });
  assert.deepEqual(parseQuery("steak -the"), {
    include: ["steak"],
    exclude: [],
    ignored: ["-the"],
  });
});

test("stop word list matches the spec exactly", () => {
  const expected = "a an and are as at be by for from in is it of on or that the this to was with".split(" ");
  assert.deepEqual([...STOP_WORDS].sort(), expected.sort());
});

test("caps included terms at 8 and excluded terms at 4, recording extras as ignored", () => {
  const result = parseQuery(
    "one two three four five six seven eight nine ten -ex1 -ex2 -ex3 -ex4 -ex5 -ex6",
  );
  assert.deepEqual(result.include, [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
  ]);
  assert.deepEqual(result.exclude, ["ex1", "ex2", "ex3", "ex4"]);
  assert.deepEqual(result.ignored, ["nine", "ten", "-ex5", "-ex6"]);
});

test("skips empty quoted strings", () => {
  assert.deepEqual(parseQuery('"" "   " -"" salt'), {
    include: ["salt"],
    exclude: [],
    ignored: [],
  });
});

test("v0.3: every ref, exclude and scope token form", () => {
  const q = parseFull("[[Pepper Steak]] #[[Red Wine]] #garlic -[[Dull Page]] -#[[Old Notes]] -#draft in:[[Recipes]] in:#[[Big Book]] in:#work");
  assert.deepEqual(q.refInclude, ["Pepper Steak", "Red Wine", "garlic"]);
  assert.deepEqual(q.refExclude, ["Dull Page", "Old Notes", "draft"]);
  assert.deepEqual(q.scopes, ["Recipes", "Big Book", "work"]);
  assert.deepEqual(q.include, []);
  assert.deepEqual(q.ignored, []);
  assert.deepEqual(q.terms.map((t) => [t.kind, t.term]), [
    ["ref", "Pepper Steak"],
    ["ref", "Red Wine"],
    ["ref", "garlic"],
  ]);
});

test("v0.3: ref titles keep case and balanced inner brackets", () => {
  const q = parseFull("[[Notes on [[Book]]]] steak");
  assert.deepEqual(q.refInclude, ["Notes on [[Book]]"]);
  assert.deepEqual(q.include, ["steak"]);
  assert.deepEqual(q.terms.map((t) => t.kind), ["ref", "word"]);
});

test("v0.3: an unclosed [[ is plain lower-cased text, in:word is a plain word", () => {
  const q = parseFull("[[Notes pad in:word");
  assert.deepEqual(q.refInclude, []);
  assert.deepEqual(q.scopes, []);
  assert.deepEqual(q.include, ["[[notes", "pad", "in:word"]);
  assert.deepEqual(parseFull("#[[Half").include, ["#[[half"]);
});

test("v0.3: a quoted [[x]] is a literal phrase", () => {
  const q = parseFull('"[[x]]" "#tag"');
  assert.deepEqual(q.include, ["[[x]]", "#tag"]);
  assert.deepEqual(q.refInclude, []);
});

test("v0.3: a #tag drops trailing punctuation but keeps its span", () => {
  const text = "see #garlic, now";
  const q = parseFull(text);
  assert.deepEqual(q.refInclude, ["garlic"]);
  const tag = q.spans.find((span) => span.kind === "ref");
  assert.equal(text.slice(tag.start, tag.end), "#garlic,");
  assert.deepEqual(parseFull("#a.b)?").refInclude, ["a.b"]);
  assert.deepEqual(parseFull("#").include, []);
});

test("v0.3: refs and scopes skip the short-word and stop-word rules and keep stop words as words", () => {
  const q = parseFull("the [[a]] #in in:[[of]]");
  assert.deepEqual(q.refInclude, ["a", "in"]);
  assert.deepEqual(q.scopes, ["of"]);
  assert.deepEqual(q.include, []);
  assert.deepEqual(q.ignored, ["the"]);
});

test("v0.3: duplicate refs collapse case-insensitively", () => {
  const q = parseFull("[[Steak]] [[steak]] -[[Dull]] -#dull in:[[Home]] in:#home");
  assert.deepEqual(q.refInclude, ["Steak"]);
  assert.deepEqual(q.refExclude, ["Dull"]);
  assert.deepEqual(q.scopes, ["Home"]);
});

test("v0.3: words plus ref includes cap at 8 in input order, excludes at 4, scopes at 4", () => {
  const q = parseFull(
    "one [[Two]] three four five six seven eight [[Nine]] ten -a1 -[[B2]] -c3 -d4 -e5 -[[F6]] in:[[S1]] in:[[S2]] in:[[S3]] in:[[S4]] in:[[S5]]",
  );
  assert.deepEqual(q.terms.map((t) => t.term), ["one", "Two", "three", "four", "five", "six", "seven", "eight"]);
  assert.deepEqual(q.exclude, ["a1", "c3", "d4"]);
  assert.deepEqual(q.refExclude, ["B2"]);
  assert.deepEqual(q.scopes, ["S1", "S2", "S3", "S4"]);
  assert.deepEqual(q.ignored, ["[[Nine]]", "ten", "-e5", "-[[F6]]", "in:[[S5]]"]);
});

test("v0.3: a ref counts as non-stop text, so stop words beside it are dropped", () => {
  const q = parseFull("the of [[Steak]]");
  assert.deepEqual(q.include, []);
  assert.deepEqual(q.ignored, ["the", "of"]);
});

test("v0.3: spans give each token's exact range, role and color index", () => {
  const text = '  steak -[[Dull]] "red wine" in:[[Home]] #tag';
  const q = parseFull(text);
  assert.deepEqual(q.spans.map((s) => text.slice(s.start, s.end)), [
    "steak",
    "-[[Dull]]",
    '"red wine"',
    "in:[[Home]]",
    "#tag",
  ]);
  assert.deepEqual(q.spans.map((s) => [s.kind, s.excluded, s.index, s.ignored]), [
    ["word", false, 0, false],
    ["ref", true, -1, false],
    ["word", false, 1, false],
    ["scope", false, -1, false],
    ["ref", false, 2, false],
  ]);
  assert.equal(q.spans[2].quoted, true);
});

test("v0.3: spans mark ignored tokens", () => {
  const q = parseFull("the salt x");
  assert.deepEqual(q.spans.map((s) => [s.term, s.ignored]), [
    ["the", true],
    ["salt", false],
    ["x", true],
  ]);
});

test("v0.3: empty input still returns every field", () => {
  assert.deepEqual(parseFull(""), {
    include: [],
    exclude: [],
    refInclude: [],
    refExclude: [],
    scopes: [],
    timeFilters: [],
    stems: [],
    terms: [],
    spans: [],
    ignored: [],
  });
});

test("v0.3.1: stemTerm strips the first applicable ending and keeps the word when its floor is not met", () => {
  const table = [
    ["categories", "categor"],
    ["planning", "plan"],
    ["running", "runn"],
    ["seeing", "seeing"],
    ["agreeing", "agree"],
    ["stopped", "stop"],
    ["walked", "walk"],
    ["need", "need"],
    ["searches", "search"],
    ["classes", "class"],
    ["boxes", "boxes"],
    ["statins", "statin"],
    ["cats", "cats"],
    ["status", "status"],
    ["analysis", "analysis"],
    ["glass", "glass"],
    ["quickly", "quick"],
    ["slowly", "slowly"],
    ["dies", "dies"],
    ["ties", "ties"],
    ["salt", "salt"],
  ];
  for (const [word, stem] of table) assert.equal(stemTerm(word), stem, word);
});

test("v0.4: consonant + ies/ied (4-letter stem) and consonant + y (5+ letters) produce pattern stems", () => {
  const patternCases = [
    ["studies", "stud", "stud(?:y|ie)"],
    ["studied", "stud", "stud(?:y|ie)"],
    ["study", "stud", "stud(?:y|ie)"],
    ["stories", "stor", "stor(?:y|ie)"],
    ["story", "stor", "stor(?:y|ie)"],
    ["parties", "part", "part(?:y|ie)"],
    ["party", "part", "part(?:y|ie)"],
    ["carried", "carr", "carr(?:y|ie)"],
    ["carries", "carr", "carr(?:y|ie)"],
    ["carry", "carr", "carr(?:y|ie)"],
    ["category", "categor", "categor(?:y|ie)"],
    ["memory", "memor", "memor(?:y|ie)"],
  ];
  for (const [word, base, pattern] of patternCases) {
    const stem = stemTerm(word);
    assert.equal(isPatternTerm(stem), true, `${word} should produce a pattern stem`);
    assert.equal(stem.base, base, word);
    assert.equal(stem.pattern, pattern, word);
  }

  // Too short or vowel + y stay unchanged; long -ies keeps plain stem; -ly still wins.
  const plainCases = [
    ["copies", "copies"],
    ["copy", "copy"],
    ["flies", "flies"],
    ["city", "city"],
    ["body", "body"],
    ["delay", "delay"],
    ["enjoy", "enjoy"],
    ["money", "money"],
    ["survey", "survey"],
    ["categories", "categor"],
    ["slowly", "slowly"],
    ["quickly", "quick"],
    ["stud(?:y|ie)", "stud(?:y|ie)"],
  ];
  for (const [word, expected] of plainCases) {
    const stem = stemTerm(word);
    assert.equal(isPatternTerm(stem), false, `${word} must not be a pattern stem`);
    assert.equal(stem, expected, word);
  }

  // Quoted words, refs and excluded words never get pattern stems; user regex is never a pattern stem.
  const q = parseFull('studies "stories" -parties [[Studies]] stud(?:y|ie)');
  assert.equal(isPatternTerm(q.terms[0].stem), true);
  assert.equal(q.terms[0].stem.pattern, "stud(?:y|ie)");
  assert.equal(q.terms[1].stem, undefined);
  assert.equal(q.terms[2].stem, undefined);
  assert.equal(isPatternTerm(q.terms[3].stem), false);
  assert.equal(q.terms[3].stem, "stud(?:y|ie)");
  assert.deepEqual(makePatternStem("stud"), { base: "stud", pattern: "stud(?:y|ie)" });
});

test("v0.3.1: stemTerm leaves non-plain words alone and keeps a word whose stem is a stop word", () => {
  assert.equal(stemTerm("covid-19s"), "covid-19s");
  assert.equal(stemTerm("Studies"), "Studies");
  assert.equal(stemTerm("naïves"), "naïves");
  assert.equal(stemTerm("withed"), "withed");
  assert.equal(stemTerm("thised"), "thised");
});

test("v0.3.1: parseQuery puts stems on unquoted word terms only and keeps stems aligned with include", () => {
  const q = parseFull("statins -statins [[Statins]] planning salt");
  assert.deepEqual(q.terms.map((t) => [t.kind, t.term, t.stem]), [
    ["word", "statins", "statin"],
    ["ref", "Statins", undefined],
    ["word", "planning", "plan"],
    ["word", "salt", "salt"],
  ]);
  assert.deepEqual(q.include, ["statins", "planning", "salt"]);
  assert.deepEqual(q.stems, ["statin", "plan", "salt"]);
  assert.deepEqual(q.exclude, ["statins"]);

  const phrase = parseFull('"running shoes" "statins"');
  assert.equal(phrase.terms[0].stem, undefined);
  assert.equal(phrase.terms[1].stem, undefined);
  assert.deepEqual(phrase.stems, ["running shoes", "statins"]);
});

test("v0.5: parseQuery parses after:, before:, during:, and last: time filters and ignores bad dates", () => {
  const q = parseFull("pepper after:2026-11-01 before:2026-12 during:2026-11 during:2026 last:30d last:8w last:6m");
  assert.deepEqual(q.include, ["pepper"]);
  assert.deepEqual(q.ignored, []);
  assert.equal(q.timeFilters.length, 7);
  assert.deepEqual(
    q.timeFilters.map((f) => [f.kind, f.raw]),
    [
      ["after", "after:2026-11-01"],
      ["before", "before:2026-12"],
      ["during", "during:2026-11"],
      ["during", "during:2026"],
      ["last", "last:30d"],
      ["last", "last:8w"],
      ["last", "last:6m"],
    ],
  );
  const timeSpans = q.spans.filter((s) => s.kind === "time");
  assert.equal(timeSpans.length, 7);
  assert.ok(timeSpans.every((s) => s.ignored === false && s.index === -1));

  // Quoted and excluded tokens stay ordinary words/phrases.
  const quoted = parseFull('"after:2026-11-01" -before:2026-12 salt');
  assert.deepEqual(quoted.include, ["after:2026-11-01", "salt"]);
  assert.deepEqual(quoted.exclude, ["before:2026-12"]);
  assert.deepEqual(quoted.timeFilters, []);

  // Bad dates are ignored and listed in ignored, not treated as search words.
  const bad = parseFull("salt after:2026-13 before:2026-02-29 during:nope last:0d last:5y after:");
  assert.deepEqual(bad.include, ["salt"]);
  assert.deepEqual(bad.timeFilters, []);
  assert.deepEqual(bad.ignored, [
    "after:2026-13",
    "before:2026-02-29",
    "during:nope",
    "last:0d",
    "last:5y",
    "after:",
  ]);
  const badSpans = bad.spans.filter((s) => s.kind === "time");
  assert.equal(badSpans.length, 6);
  assert.ok(badSpans.every((s) => s.ignored === true && s.index === -1));

  // Leap year Feb 29 is valid; case-insensitive keywords and units work; applySuggestions preserves time tokens.
  const leap = parseFull("ezetimbe AFTER:2024-02-29 LAST:2W");
  assert.equal(leap.timeFilters.length, 2);
  assert.deepEqual(leap.ignored, []);
  assert.equal(
    applySuggestions("ezetimbe AFTER:2024-02-29 LAST:2W", [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word" }]),
    "ezetimibe AFTER:2024-02-29 LAST:2W",
  );
});

test("v0.6: buildSemanticQuery keeps plain words and phrases, strips ref brackets, and drops scopes, exclusions, and time tokens", () => {
  assert.equal(buildSemanticQuery("how to calm down before sleep"), "how to calm down before sleep");
  assert.equal(buildSemanticQuery('"black pepper" salt -garlic in:[[Recipes]] last:30d'), "black pepper salt");
  assert.equal(buildSemanticQuery('[[Peter Attia]] longevity -statins -[[Drafts]] in:[[Health]] after:2026-01 before:2026-12 during:2026-11'), "Peter Attia longevity");
  assert.equal(buildSemanticQuery("#sleep #[[Deep Work]] -\"bad habit\" in:#notes after:bad-date"), "sleep Deep Work");
  assert.equal(buildSemanticQuery("[[Notes on [[Book]]]] review"), "Notes on Book review");
  assert.equal(buildSemanticQuery("in:[[Recipes]] -salt -[[Private]] last:7d"), "");
  assert.equal(buildSemanticQuery(""), "");
  const parsed = parseFull("[[Sleep]] circadian -coffee in:[[Health]] during:2026-11");
  const built = buildSemanticQuery(parsed);
  assert.equal(built, "Sleep circadian");
  assert.equal(built.includes("[["), false);
  assert.equal(built.includes("]]"), false);
  assert.equal(built.includes("in:"), false);
  assert.equal(built.includes("-coffee"), false);
  assert.equal(built.includes("during:"), false);
});
