import assert from "node:assert/strict";
import test from "node:test";

import { parseQuery, STOP_WORDS } from "../src/query.js";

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
