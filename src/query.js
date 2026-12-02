import { parseTimeToken } from "./time.js";

export const MAX_INCLUDE_TERMS = 8;
export const MAX_EXCLUDE_TERMS = 4;
export const MAX_SCOPES = 4;

export const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "with",
]);

const TAG_TRAILING = ".,;:!?)";

const PLAIN_WORD = /^[a-z]+$/;
const VOWELS = "aeiou";

export function makePatternStem(base) {
  const clean = String(base);
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Object.freeze({ base: clean, pattern: `${escaped}(?:y|ie)` });
}

export function isPatternTerm(value) {
  return Boolean(
    value
    && typeof value === "object"
    && typeof value.pattern === "string"
    && value.pattern.length > 0
    && typeof value.base === "string",
  );
}

export function termKey(term) {
  if (isPatternTerm(term)) return `p:${term.pattern.toLowerCase()}`;
  if (typeof term === "string" && term.length > 0) return `s:${term.toLowerCase()}`;
  return "";
}

function collapseDouble(stem) {
  const n = stem.length;
  if (n - 1 >= 4 && stem[n - 1] === stem[n - 2] && !VOWELS.includes(stem[n - 1])) {
    return stem.slice(0, -1);
  }
  return stem;
}

// The first rule whose ending fits decides; when its floor is not met the word stays.
export function stemTerm(word) {
  if (typeof word !== "string" || !PLAIN_WORD.test(word)) return word;
  let stem = word;
  if (word.endsWith("ies")) {
    const baseLen = word.length - 3;
    if (baseLen >= 5) {
      stem = word.slice(0, -3);
    } else if (baseLen === 4 && !VOWELS.includes(word[3])) {
      return makePatternStem(word.slice(0, 4));
    }
  } else if (word.endsWith("ied") && word.length === 7 && !VOWELS.includes(word[3])) {
    return makePatternStem(word.slice(0, 4));
  } else if (word.endsWith("ing")) {
    if (word.length - 3 >= 4) stem = collapseDouble(word.slice(0, -3));
  } else if (word.endsWith("ed")) {
    if (word.length - 2 >= 4) stem = collapseDouble(word.slice(0, -2));
  } else if (/(ch|sh|ss|x|z)es$/.test(word)) {
    if (word.length - 2 >= 4) stem = word.slice(0, -2);
  } else if (/[^sui]s$/.test(word)) {
    if (word.length - 1 >= 4) stem = word.slice(0, -1);
  } else if (word.endsWith("ly")) {
    if (word.length - 2 >= 5) stem = word.slice(0, -2);
  } else if (word.endsWith("y") && word.length >= 5 && !VOWELS.includes(word[word.length - 2])) {
    return makePatternStem(word.slice(0, -1));
  }
  return STOP_WORDS.has(stem) ? word : stem;
}

function isSpace(ch) {
  return /\s/.test(ch);
}

// Index just after the "]]" that closes the "[[" at `open`, or -1 when unclosed.
function findClosingBrackets(text, open) {
  let depth = 1;
  let i = open + 2;
  while (i < text.length) {
    if (text.startsWith("[[", i)) {
      depth += 1;
      i += 2;
    } else if (text.startsWith("]]", i)) {
      depth -= 1;
      i += 2;
      if (depth === 0) return i;
    } else {
      i += 1;
    }
  }
  return -1;
}

// A page reference at `at`: [[Title]], #[[Title]] or #tag. Returns { title, end } or null.
function readRef(text, at) {
  const length = text.length;
  if (text.startsWith("#[[", at)) {
    const close = findClosingBrackets(text, at + 1);
    if (close < 0) return null;
    const title = text.slice(at + 3, close - 2);
    return title.trim().length === 0 ? null : { title, end: close };
  }
  if (text.startsWith("[[", at)) {
    const close = findClosingBrackets(text, at);
    if (close < 0) return null;
    const title = text.slice(at + 2, close - 2);
    return title.trim().length === 0 ? null : { title, end: close };
  }
  if (text[at] === "#" && at + 1 < length && !isSpace(text[at + 1])) {
    let end = at + 1;
    while (end < length && !isSpace(text[end])) end += 1;
    let tagEnd = end;
    while (tagEnd > at + 1 && TAG_TRAILING.includes(text[tagEnd - 1])) tagEnd -= 1;
    const title = text.slice(at + 1, tagEnd);
    return title.length === 0 ? null : { title, end };
  }
  return null;
}

function tokenize(text) {
  const tokens = [];
  const length = text.length;
  let i = 0;

  while (i < length) {
    while (i < length && isSpace(text[i])) i += 1;
    if (i >= length) break;

    const start = i;
    let excluded = false;
    if (text[i] === "-" && i + 1 < length && !isSpace(text[i + 1])) {
      excluded = true;
      i += 1;
    }

    const isScope = !excluded && text.slice(i, i + 3).toLowerCase() === "in:";
    const refAt = isScope ? i + 3 : i;
    const ref = readRef(text, refAt);
    if (ref) {
      tokens.push({
        kind: isScope ? "scope" : "ref",
        title: ref.title,
        term: ref.title.toLowerCase(),
        raw: text.slice(start, ref.end),
        excluded,
        quoted: false,
        start,
        end: ref.end,
      });
      i = ref.end;
      continue;
    }

    let quoted = false;
    let raw = "";
    if (text[i] === '"') {
      quoted = true;
      i += 1;
      const phraseStart = i;
      while (i < length && text[i] !== '"') i += 1;
      raw = text.slice(phraseStart, i);
      if (i < length && text[i] === '"') i += 1;
    } else {
      const wordStart = i;
      while (i < length && !isSpace(text[i])) i += 1;
      raw = text.slice(wordStart, i);
    }

    if (raw.trim().length === 0) continue;
    if (!excluded && !quoted) {
      const timeFilter = parseTimeToken(raw);
      if (timeFilter) {
        tokens.push({
          kind: "time",
          timeFilter,
          term: raw.toLowerCase(),
          raw: text.slice(start, i),
          excluded: false,
          quoted: false,
          start,
          end: i,
        });
        continue;
      }
    }
    tokens.push({
      kind: "word",
      term: raw.toLowerCase(),
      raw: text.slice(start, i),
      excluded,
      quoted,
      start,
      end: i,
    });
  }

  return tokens;
}

function dedupeWords(tokens) {
  const map = new Map();
  for (const token of tokens) {
    const existing = map.get(token.term);
    if (existing) {
      if (token.quoted) existing.quoted = true;
    } else {
      map.set(token.term, { term: token.term, quoted: token.quoted, start: token.start, raw: token.raw });
    }
  }
  return [...map.values()];
}

function dedupeRefs(tokens) {
  const map = new Map();
  for (const token of tokens) {
    if (!map.has(token.term)) {
      map.set(token.term, { title: token.title, term: token.term, start: token.start, raw: token.raw });
    }
  }
  return [...map.values()];
}

function emptyQuery() {
  return {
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
  };
}

export function parseQuery(text) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return emptyQuery();
  }

  const tokens = tokenize(text);
  const rawInclude = dedupeWords(tokens.filter((t) => t.kind === "word" && !t.excluded));
  const rawExclude = dedupeWords(tokens.filter((t) => t.kind === "word" && t.excluded));
  const rawRefInclude = dedupeRefs(tokens.filter((t) => t.kind === "ref" && !t.excluded));
  const rawRefExclude = dedupeRefs(tokens.filter((t) => t.kind === "ref" && t.excluded));
  const rawScopes = dedupeRefs(tokens.filter((t) => t.kind === "scope"));

  const ignored = [];
  const ignoredSet = new Set();
  const addIgnored = (label) => {
    if (!ignoredSet.has(label)) {
      ignoredSet.add(label);
      ignored.push(label);
    }
  };

  const sizedInclude = [];
  for (const item of rawInclude) {
    if (!item.quoted && item.term.length < 2) {
      addIgnored(item.term);
    } else {
      sizedInclude.push(item);
    }
  }

  const hasNonStopInclude = rawRefInclude.length > 0 || sizedInclude.some(
    (item) => item.quoted || !STOP_WORDS.has(item.term),
  );
  const filteredInclude = [];
  for (const item of sizedInclude) {
    if (hasNonStopInclude && !item.quoted && STOP_WORDS.has(item.term)) {
      addIgnored(item.term);
    } else {
      filteredInclude.push({ kind: "word", ...item });
    }
  }

  const combinedInclude = [
    ...filteredInclude,
    ...rawRefInclude.map((item) => ({ kind: "ref", ...item })),
  ].sort((a, b) => a.start - b.start);
  const keptInclude = combinedInclude.slice(0, MAX_INCLUDE_TERMS);
  for (const extra of combinedInclude.slice(MAX_INCLUDE_TERMS)) {
    addIgnored(extra.kind === "word" ? extra.term : extra.raw);
  }

  const filteredExclude = [];
  for (const item of rawExclude) {
    if (!item.quoted && (item.term.length < 2 || STOP_WORDS.has(item.term))) {
      addIgnored(`-${item.term}`);
    } else {
      filteredExclude.push({ kind: "word", ...item });
    }
  }

  const combinedExclude = [
    ...filteredExclude,
    ...rawRefExclude.map((item) => ({ kind: "ref", ...item })),
  ].sort((a, b) => a.start - b.start);
  const keptExclude = combinedExclude.slice(0, MAX_EXCLUDE_TERMS);
  for (const extra of combinedExclude.slice(MAX_EXCLUDE_TERMS)) {
    addIgnored(extra.kind === "word" ? `-${extra.term}` : extra.raw);
  }

  const keptScopes = rawScopes.slice(0, MAX_SCOPES);
  for (const extra of rawScopes.slice(MAX_SCOPES)) {
    addIgnored(extra.raw);
  }

  const timeFilters = [];
  const seenTime = new Set();
  for (const token of tokens) {
    if (token.kind !== "time") continue;
    if (!token.timeFilter.valid) {
      addIgnored(token.raw);
      continue;
    }
    if (!seenTime.has(token.term)) {
      seenTime.add(token.term);
      timeFilters.push(token.timeFilter);
    }
  }

  const terms = keptInclude.map((item) => (item.kind === "word"
    ? (item.quoted
      ? { kind: "word", term: item.term, quoted: true }
      : { kind: "word", term: item.term, quoted: false, stem: stemTerm(item.term) })
    : { kind: "ref", term: item.title, title: item.title, raw: item.raw }));

  const keyOf = (kind, excluded, term) => `${kind}|${excluded ? "-" : "+"}|${term}`;
  const kept = new Map();
  keptInclude.forEach((item, index) => {
    kept.set(keyOf(item.kind, false, item.kind === "word" ? item.term : item.title.toLowerCase()), index);
  });
  for (const item of keptExclude) {
    kept.set(keyOf(item.kind, true, item.kind === "word" ? item.term : item.title.toLowerCase()), -1);
  }
  for (const item of keptScopes) {
    kept.set(keyOf("scope", false, item.title.toLowerCase()), -1);
  }

  const spans = tokens.map((token) => {
    if (token.kind === "time") {
      return {
        start: token.start,
        end: token.end,
        kind: "time",
        excluded: false,
        quoted: false,
        term: token.raw,
        index: -1,
        ignored: !token.timeFilter.valid,
      };
    }
    const key = keyOf(token.kind, token.excluded, token.term);
    const index = kept.get(key);
    return {
      start: token.start,
      end: token.end,
      kind: token.kind,
      excluded: token.excluded,
      quoted: token.quoted,
      term: token.kind === "word" ? token.term : token.title,
      index: index === undefined ? -1 : index,
      ignored: index === undefined,
    };
  });

  return {
    include: keptInclude.filter((item) => item.kind === "word").map((item) => item.term),
    stems: terms.filter((item) => item.kind === "word").map((item) => item.stem ?? item.term),
    exclude: keptExclude.filter((item) => item.kind === "word").map((item) => item.term),
    refInclude: keptInclude.filter((item) => item.kind === "ref").map((item) => item.title),
    refExclude: keptExclude.filter((item) => item.kind === "ref").map((item) => item.title),
    scopes: keptScopes.map((item) => item.title),
    timeFilters,
    terms,
    spans,
    ignored,
  };
}

function refToken(original, title) {
  if (original.startsWith("#[[")) return `#[[${title}]]`;
  if (original.startsWith("#")) {
    return /[\s[\]]/.test(title) || /[.,;:!?)]$/.test(title) ? `#[[${title}]]` : `#${title}`;
  }
  return `[[${title}]]`;
}

// Replaces the exact span of every suggested token in `text` and returns the new text.
// items: [{ term, suggestion, kind }] as returned by session.suggest().
export function applySuggestions(text, items) {
  const words = new Map();
  const refs = new Map();
  for (const item of items || []) {
    if (!item || typeof item.term !== "string" || typeof item.suggestion !== "string") continue;
    if (item.kind === "ref") refs.set(item.term.toLowerCase(), item.suggestion);
    else words.set(item.term, item.suggestion);
  }
  const edits = [];
  for (const span of parseQuery(text).spans) {
    if (span.excluded || span.ignored) continue;
    if (span.kind === "word" && !span.quoted && words.has(span.term)) {
      edits.push({ start: span.start, end: span.end, value: words.get(span.term) });
    } else if (span.kind === "ref" && refs.has(String(span.term).toLowerCase())) {
      edits.push({
        start: span.start,
        end: span.end,
        value: refToken(text.slice(span.start, span.end), refs.get(String(span.term).toLowerCase())),
      });
    }
  }
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
  }
  return out;
}

// Plain words and phrases for Roam semantic search: never sends scope tokens,
// [[...]] brackets, - exclusions, or time tokens.
export function buildSemanticQuery(parsedOrText) {
  const parsed = typeof parsedOrText === "string" ? parseQuery(parsedOrText) : parsedOrText;
  if (!parsed || typeof parsed !== "object") return "";
  const parts = [];
  if (Array.isArray(parsed.spans) && parsed.spans.length > 0) {
    for (const span of parsed.spans) {
      if (!span || span.excluded) continue;
      if (span.kind !== "word" && span.kind !== "ref") continue;
      const clean = String(span.term ?? "").replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
      if (clean.length > 0) parts.push(clean);
    }
  } else if (Array.isArray(parsed.terms)) {
    for (const term of parsed.terms) {
      if (!term) continue;
      const clean = String(term.term ?? "").replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
      if (clean.length > 0) parts.push(clean);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
