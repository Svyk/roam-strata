function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function highlightSegments(text, terms) {
  const source = String(text ?? "");
  if (!source) return [];

  const needles = [];
  const seen = new Set();
  for (const raw of terms || []) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    needles.push(raw);
  }

  if (needles.length === 0) return [{ text: source, match: false }];

  const ranges = [];
  for (const needle of needles) {
    const re = new RegExp(escapeRegExp(needle), "gi");
    let match;
    while ((match = re.exec(source)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
      re.lastIndex = match.index + 1;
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

const SNIPPET_SEP = " … ";

export function stripEmphasis(text) {
  return String(text ?? "").replace(/\*\*|__|\^\^|~~/g, "");
}

export function normalizeLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function findFirstMatchRanges(text, terms) {
  const seen = new Set();
  const matches = [];
  for (const raw of terms || []) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const re = new RegExp(escapeRegExp(raw), "i");
    const match = re.exec(text);
    if (match && match[0].length > 0) {
      matches.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  matches.sort((a, b) => (a.start - b.start) || (b.end - a.end));
  return matches;
}

function buildMergedWindows(flat, matches, pad) {
  const raw = matches.map((m) => ({
    start: Math.max(0, m.start - pad),
    end: Math.min(flat.length, m.end + pad),
    minStart: m.start,
    maxEnd: m.end,
  }));

  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = raw[i];
    if (curr.start <= prev.end + SNIPPET_SEP.length) {
      if (curr.end > prev.end) prev.end = curr.end;
      if (curr.maxEnd > prev.maxEnd) prev.maxEnd = curr.maxEnd;
    } else {
      merged.push(curr);
    }
  }

  if (merged[0].start === 1) merged[0].start = 0;
  const last = merged[merged.length - 1];
  if (last.end === flat.length - 1) last.end = flat.length;

  return merged;
}

function renderMergedWindows(flat, windows) {
  const parts = windows.map((w, i) => {
    let s = w.start;
    let e = w.end;
    if (i > 0 || s > 0) {
      while (s < w.minStart && flat[s] === " ") s += 1;
    }
    if (i < windows.length - 1 || e < flat.length) {
      while (e > w.maxEnd && flat[e - 1] === " ") e -= 1;
    }
    return flat.slice(s, e);
  });
  const prefix = windows[0].start > 0 ? "…" : "";
  const suffix = windows[windows.length - 1].end < flat.length ? "…" : "";
  return `${prefix}${parts.join(SNIPPET_SEP)}${suffix}`;
}

export function snippetWindow(text, terms, maxLen = 140) {
  const flat = normalizeLine(stripEmphasis(text));
  if (maxLen <= 0) return "";
  if (flat.length <= maxLen) return flat;
  if (maxLen === 1) return "…";

  const matches = findFirstMatchRanges(flat, terms);
  if (matches.length === 0) {
    return `${flat.slice(0, maxLen - 1).trimEnd()}…`;
  }

  const zeroWindows = buildMergedWindows(flat, matches, 0);
  const zeroRendered = renderMergedWindows(flat, zeroWindows);
  if (zeroRendered.length > maxLen) {
    let out = zeroWindows[0].start > 0 ? "…" : "";
    for (let i = 0; i < zeroWindows.length; i += 1) {
      const w = zeroWindows[i];
      const sep = i === 0 ? "" : SNIPPET_SEP;
      const part = flat.slice(w.start, w.end);
      const needsTrail = i < zeroWindows.length - 1 || w.end < flat.length;
      const reserve = needsTrail ? 1 : 0;
      if (out.length + sep.length + part.length + reserve <= maxLen) {
        out += sep + part;
      } else {
        const remaining = maxLen - out.length - sep.length - 1;
        if (i === 0 && remaining > 0) {
          out += sep + part.slice(0, remaining).trimEnd();
        }
        if (!out.endsWith("…") && out.length < maxLen) out += "…";
        return out.slice(0, maxLen);
      }
    }
    if (zeroWindows[zeroWindows.length - 1].end < flat.length && out.length < maxLen) {
      out += "…";
    }
    return out;
  }

  let lo = 0;
  let hi = maxLen;
  let best = zeroRendered;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = renderMergedWindows(flat, buildMergedWindows(flat, matches, mid));
    if (candidate.length <= maxLen) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function buildPath(id, parentOf, nodeById) {
  const chain = [];
  const seen = new Set([id]);
  let current = parentOf(id);

  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const node = nodeById.get(current);
    if (node && node.uid) {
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
  const rawParts = path.map((item) => normalizeLine(stripEmphasis(typeof item === "string" ? item : item?.text)));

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
      if (!node || !node.uid) continue;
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
