export function highlightSegments(text, terms) {
  const source = String(text ?? "");
  if (!source) return [];

  const needles = [];
  const seen = new Set();
  for (const raw of terms || []) {
    if (typeof raw !== "string") continue;
    const lower = raw.toLowerCase();
    if (!lower || seen.has(lower)) continue;
    seen.add(lower);
    needles.push(lower);
  }

  if (needles.length === 0) return [{ text: source, match: false }];

  const lowerSource = source.toLowerCase();
  const ranges = [];
  for (const needle of needles) {
    let from = 0;
    while (from <= lowerSource.length - needle.length) {
      const idx = lowerSource.indexOf(needle, from);
      if (idx === -1) break;
      ranges.push([idx, idx + needle.length]);
      from = idx + 1;
    }
  }

  if (ranges.length === 0) return [{ text: source, match: false }];

  ranges.sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]));
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1]) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr);
    }
  }

  const segments = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), match: false });
    }
    segments.push({ text: source.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }

  return segments;
}

export function normalizeLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

export function snippetWindow(text, terms, maxLen = 140) {
  const flat = normalizeLine(text);
  if (maxLen <= 0) return "";
  if (flat.length <= maxLen) return flat;
  if (maxLen === 1) return "…";

  const lower = flat.toLowerCase();
  let firstMatch = -1;
  let firstMatchLen = 0;
  for (const raw of terms || []) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    const idx = lower.indexOf(raw.toLowerCase());
    if (idx !== -1 && (firstMatch === -1 || idx < firstMatch)) {
      firstMatch = idx;
      firstMatchLen = raw.length;
    }
  }

  if (firstMatch === -1 || firstMatch + firstMatchLen <= maxLen - 1) {
    return `${flat.slice(0, maxLen - 1).trimEnd()}…`;
  }

  const leadContext = Math.floor((maxLen - 2) * 0.3);
  let start = Math.max(0, firstMatch - leadContext);
  let budget = maxLen - (start > 0 ? 1 : 0);
  let end = start + budget;

  if (end < flat.length) {
    budget -= 1;
    end = start + budget;
  } else {
    end = flat.length;
    start = Math.max(0, end - (maxLen - 1));
  }

  const prefix = start > 0 ? "…" : "";
  const suffix = end < flat.length ? "…" : "";
  const slice = flat.slice(start, end);
  return `${prefix}${slice}${suffix}`;
}

export function buildPath(id, parentOf, nodeById) {
  const chain = [];
  const seen = new Set([id]);
  let current = parentOf(id);

  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const node = nodeById.get(current);
    if (node) {
      chain.push({ uid: node.uid, text: node.text });
    }
    current = parentOf(current);
  }

  chain.reverse();
  return chain;
}

function clipSegment(text, maxChars) {
  const flat = normalizeLine(text);
  if (flat.length <= maxChars) return flat;
  if (maxChars <= 1) return "…";
  return `${flat.slice(0, maxChars - 1).trimEnd()}…`;
}

export function truncatePath(path, maxChars = 76) {
  if (!path || path.length === 0) return "";
  const sep = " › ";
  const rawParts = path.map((item) => normalizeLine(typeof item === "string" ? item : item?.text));

  if (rawParts.length === 1) {
    return clipSegment(rawParts[0], maxChars);
  }

  const full = rawParts.join(sep);
  if (full.length <= maxChars && rawParts.length <= 4) {
    return full;
  }

  const first = rawParts[0];
  const last = rawParts[rawParts.length - 1];

  if (rawParts.length > 2) {
    const middleTemplate = `${first}${sep}…${sep}${last}`;
    if (middleTemplate.length <= maxChars) return middleTemplate;

    const overhead = sep.length * 2 + 1; // " › … › "
    const available = Math.max(4, maxChars - overhead);
    const firstCap = Math.max(2, Math.floor(available * 0.45));
    const lastCap = Math.max(2, available - firstCap);
    return `${clipSegment(first, firstCap)}${sep}…${sep}${clipSegment(last, lastCap)}`;
  }

  const available = Math.max(4, maxChars - sep.length);
  const firstCap = Math.max(2, Math.floor(available * 0.45));
  const lastCap = Math.max(2, available - firstCap);
  return `${clipSegment(first, firstCap)}${sep}${clipSegment(last, lastCap)}`;
}

export function mergeEvidence(rankedResult, terms, nodeById) {
  const byHitId = new Map();
  const { marks, evidence } = rankedResult;

  for (let i = 0; i < terms.length; i += 1) {
    const mark = marks[i];
    if (mark === 0) continue;
    const hitId = evidence[i];
    const existing = byHitId.get(hitId);
    if (existing) {
      existing.terms.push(terms[i]);
      if (mark < existing.mark) existing.mark = mark;
    } else {
      const node = nodeById.get(hitId);
      if (!node) continue;
      byHitId.set(hitId, {
        uid: node.uid,
        text: node.text,
        mark,
        terms: [terms[i]],
        firstIndex: i,
      });
    }
  }

  const merged = [...byHitId.values()];
  merged.sort((a, b) => (a.mark - b.mark) || (a.firstIndex - b.firstIndex));

  return merged.map(({ uid, text, mark, terms: matchedTerms }) => ({
    uid,
    text,
    mark,
    terms: matchedTerms,
  }));
}
