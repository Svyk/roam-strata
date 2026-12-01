import { STOP_WORDS } from "./query.js";

export const SUGGEST_CHUNK_SIZE = 5000;

const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/giu;
const BLOCK_REF_PATTERN = /\(\([^()]*\)\)/gu;
const WORD_PATTERN = /\p{L}{3,}/gu;
const SUGGESTIBLE_PATTERN = /^\p{L}{4,}$/u;

export function isSuggestibleWord(term) {
  return typeof term === "string" && SUGGESTIBLE_PATTERN.test(term);
}

// 1 edit for 4 to 5 letters, 2 for 6 or more, none below 4.
export function maxDistanceFor(length) {
  if (length < 4) return 0;
  return length <= 5 ? 1 : 2;
}

// Optimal string alignment distance (insert, delete, substitute, adjacent swap),
// computed inside a band of width `max` with an early exit. Returns max + 1 when
// the distance is larger than max.
export function osaDistance(a, b, max) {
  const n = a.length;
  const m = b.length;
  const over = max + 1;
  if (Math.abs(n - m) > max) return over;
  if (n === 0) return m <= max ? m : over;
  if (m === 0) return n <= max ? n : over;

  let prev2 = new Array(m + 1).fill(over);
  let prev = new Array(m + 1).fill(over);
  for (let j = 0; j <= m && j <= max; j += 1) prev[j] = j;

  for (let i = 1; i <= n; i += 1) {
    const cur = new Array(m + 1).fill(over);
    cur[0] = i <= max ? i : over;
    let rowMin = cur[0];
    const lo = Math.max(1, i - max);
    const hi = Math.min(m, i + max);
    for (let j = lo; j <= hi; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      if (value > over) value = over;
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return over;
    prev2 = prev;
    prev = cur;
  }
  return Math.min(prev[m], over);
}

// Lower-cased runs of 3 or more letters, skipping ((uid)) contents, URLs and stop words.
export function tokenizeWords(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const cleaned = text.replace(BLOCK_REF_PATTERN, " ").replace(URL_PATTERN, " ");
  const matches = cleaned.match(WORD_PATTERN);
  if (!matches) return [];
  const out = [];
  for (let i = 0; i < matches.length; i += 1) {
    const word = matches[i].toLowerCase();
    if (!STOP_WORDS.has(word)) out.push(word);
  }
  return out;
}

export function countWordsInto(counts, texts, from = 0, to = texts.length) {
  const end = Math.min(to, texts.length);
  for (let i = from; i < end; i += 1) {
    const words = tokenizeWords(texts[i]);
    for (let w = 0; w < words.length; w += 1) {
      counts.set(words[w], (counts.get(words[w]) || 0) + 1);
    }
  }
}

// Tokenizes the strings in chunks, yielding between chunks. Returns null when
// cancelled; the partial map is dropped.
export async function buildWordCounts(
  textLists,
  { yieldTurn, isCancelled = () => false, chunkSize = SUGGEST_CHUNK_SIZE } = {},
) {
  const counts = new Map();
  for (const texts of textLists) {
    for (let from = 0; from < texts.length; from += chunkSize) {
      if (isCancelled()) return null;
      countWordsInto(counts, texts, from, from + chunkSize);
      if (typeof yieldTurn === "function") await yieldTurn();
    }
  }
  if (isCancelled()) return null;
  return counts;
}

// Closest known word: smallest distance, then highest count, then alphabetical.
export function bestSuggestion(word, counts) {
  if (!isSuggestibleWord(word) || !counts) return null;
  const target = word.toLowerCase();
  const max = maxDistanceFor(target.length);
  let best = null;
  for (const [candidate, count] of counts) {
    if (candidate === target) continue;
    if (Math.abs(candidate.length - target.length) > max) continue;
    const distance = osaDistance(target, candidate, max);
    if (distance > max) continue;
    if (
      best === null
      || distance < best.distance
      || (distance === best.distance && count > best.count)
      || (distance === best.distance && count === best.count && candidate < best.word)
    ) {
      best = { word: candidate, distance, count };
    }
  }
  return best;
}

// Closest page title: smallest distance, then the shorter title, then alphabetical.
export function bestTitleSuggestion(typed, titles) {
  if (typeof typed !== "string" || !titles) return null;
  const target = typed.toLowerCase();
  const max = maxDistanceFor(target.length);
  if (max === 0) return null;
  let best = null;
  for (const title of titles) {
    const lower = title.toLowerCase();
    if (lower === target) continue;
    if (Math.abs(lower.length - target.length) > max) continue;
    const distance = osaDistance(target, lower, max);
    if (distance > max) continue;
    if (
      best === null
      || distance < best.distance
      || (distance === best.distance && title.length < best.title.length)
      || (distance === best.distance && title.length === best.title.length && title < best.title)
    ) {
      best = { title, distance };
    }
  }
  return best;
}
