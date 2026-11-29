export const MAX_INCLUDE_TERMS = 8;
export const MAX_EXCLUDE_TERMS = 4;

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

function tokenize(text) {
  const tokens = [];
  const length = text.length;
  let i = 0;

  while (i < length) {
    while (i < length && /\s/.test(text[i])) i += 1;
    if (i >= length) break;

    let excluded = false;
    if (text[i] === "-" && i + 1 < length && !/\s/.test(text[i + 1])) {
      excluded = true;
      i += 1;
    }

    let quoted = false;
    let raw = "";
    if (text[i] === '"') {
      quoted = true;
      i += 1;
      const start = i;
      while (i < length && text[i] !== '"') i += 1;
      raw = text.slice(start, i);
      if (i < length && text[i] === '"') i += 1;
    } else {
      const start = i;
      while (i < length && !/\s/.test(text[i])) i += 1;
      raw = text.slice(start, i);
    }

    if (raw.trim().length === 0) continue;
    tokens.push({ term: raw.toLowerCase(), excluded, quoted });
  }

  return tokens;
}

function dedupeBucket(tokens) {
  const map = new Map();
  for (const token of tokens) {
    const existing = map.get(token.term);
    if (existing) {
      if (token.quoted) existing.quoted = true;
    } else {
      map.set(token.term, { term: token.term, quoted: token.quoted });
    }
  }
  return [...map.values()];
}

export function parseQuery(text) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { include: [], exclude: [], ignored: [] };
  }

  const tokens = tokenize(text);
  const rawInclude = dedupeBucket(tokens.filter((t) => !t.excluded));
  const rawExclude = dedupeBucket(tokens.filter((t) => t.excluded));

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

  const hasNonStopInclude = sizedInclude.some(
    (item) => item.quoted || !STOP_WORDS.has(item.term),
  );
  const filteredInclude = [];
  for (const item of sizedInclude) {
    if (hasNonStopInclude && !item.quoted && STOP_WORDS.has(item.term)) {
      addIgnored(item.term);
    } else {
      filteredInclude.push(item.term);
    }
  }

  const include = filteredInclude.slice(0, MAX_INCLUDE_TERMS);
  for (const extra of filteredInclude.slice(MAX_INCLUDE_TERMS)) {
    addIgnored(extra);
  }

  const filteredExclude = [];
  for (const item of rawExclude) {
    if (!item.quoted && (item.term.length < 2 || STOP_WORDS.has(item.term))) {
      addIgnored(`-${item.term}`);
    } else {
      filteredExclude.push(item.term);
    }
  }

  const exclude = filteredExclude.slice(0, MAX_EXCLUDE_TERMS);
  for (const extra of filteredExclude.slice(MAX_EXCLUDE_TERMS)) {
    addIgnored(`-${extra}`);
  }

  return { include, exclude, ignored };
}
