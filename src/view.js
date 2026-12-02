import { isPatternTerm, termKey } from "./query.js";

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanDisplayText(text) {
  return normalizeLine(stripEmphasis(text));
}

function findAllMatchRanges(source, needle) {
  const ranges = [];
  const re = isPatternTerm(needle)
    ? new RegExp(needle.pattern, "gi")
    : new RegExp(escapeRegExp(needle), "gi");
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    ranges.push([match.index, match.index + match[0].length]);
    re.lastIndex = match.index + 1;
  }
  return ranges;
}

export function highlightSegments(text, terms) {
  const source = String(text ?? "");
  if (!source) return [];

  const needles = [];
  const seen = new Set();
  const rawTerms = terms || [];
  for (let i = 0; i < rawTerms.length; i += 1) {
    const raw = rawTerms[i];
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    needles.push({ raw, term: i, isPattern });
  }

  if (needles.length === 0) return [{ text: source, match: false }];

  const ranges = [];
  for (const { raw, term, isPattern } of needles) {
    let termRanges = findAllMatchRanges(source, raw);
    if (termRanges.length === 0 && !isPattern) {
      const cleaned = cleanDisplayText(raw);
      if (cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase()) {
        termRanges = findAllMatchRanges(source, cleaned);
      }
    }
    for (const [start, end] of termRanges) {
      ranges.push([start, end, term]);
    }
  }

  if (ranges.length === 0) return [{ text: source, match: false }];

  // Earlier start wins, then longer match, then earlier term index.
  ranges.sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]) || (a[2] - b[2]));
  const chosen = [];
  let lastEnd = -1;
  for (let i = 0; i < ranges.length; i += 1) {
    const curr = ranges[i];
    if (curr[0] < lastEnd) continue;
    chosen.push(curr);
    lastEnd = curr[1];
  }

  const segments = [];
  let cursor = 0;
  for (const [start, end, term] of chosen) {
    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), match: false });
    }
    segments.push({ text: source.slice(start, end), match: true, term });
    cursor = end;
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }

  return segments;
}

export const MAX_PREVIEW_RANGES_PER_TERM = 400;

export function findTextMatches(texts, terms, maxPerTerm = MAX_PREVIEW_RANGES_PER_TERM) {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  const rawTerms = terms || [];
  const needles = [];
  const seen = new Set();
  for (let i = 0; i < rawTerms.length; i += 1) {
    const raw = rawTerms[i];
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    let fallback = null;
    if (!isPattern) {
      const cleaned = cleanDisplayText(raw);
      fallback = cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase() ? cleaned : null;
    }
    needles.push({ raw, fallback, term: i });
  }
  if (needles.length === 0) return [];

  const counts = new Map();
  const out = [];

  for (let nodeIdx = 0; nodeIdx < texts.length; nodeIdx += 1) {
    const source = String(texts[nodeIdx] ?? "");
    if (!source) continue;

    const nodeRanges = [];
    for (let t = 0; t < needles.length; t += 1) {
      const { raw, fallback, term } = needles[t];
      if ((counts.get(term) || 0) >= maxPerTerm) continue;

      let termRanges = findAllMatchRanges(source, raw);
      if (termRanges.length === 0 && fallback) {
        termRanges = findAllMatchRanges(source, fallback);
      }
      for (let r = 0; r < termRanges.length; r += 1) {
        nodeRanges.push([termRanges[r][0], termRanges[r][1], term]);
      }
    }

    if (nodeRanges.length === 0) continue;

    nodeRanges.sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]) || (a[2] - b[2]));
    let lastEnd = -1;
    for (let r = 0; r < nodeRanges.length; r += 1) {
      const [start, end, term] = nodeRanges[r];
      if (start < lastEnd) continue;
      const used = counts.get(term) || 0;
      if (used >= maxPerTerm) continue;
      counts.set(term, used + 1);
      out.push({ node: nodeIdx, start, end, term });
      lastEnd = end;
    }
  }

  return out;
}

const SNIPPET_SEP = " … ";
const SNAP_LIMIT = 12;

export function stripEmphasis(text) {
  return String(text ?? "").replace(/\*\*|__|\^\^|~~/g, "");
}

export function normalizeLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function findFirstMatch(text, needle) {
  const re = isPatternTerm(needle)
    ? new RegExp(needle.pattern, "i")
    : new RegExp(escapeRegExp(needle), "i");
  const match = re.exec(text);
  if (match && match[0].length > 0) {
    return { start: match.index, end: match.index + match[0].length };
  }
  return null;
}

function findFirstMatchRanges(text, terms) {
  const seen = new Set();
  const matches = [];
  for (const raw of terms || []) {
    const isPattern = isPatternTerm(raw);
    if (!isPattern && (typeof raw !== "string" || raw.length === 0)) continue;
    const key = termKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    let found = findFirstMatch(text, raw);
    if (!found && !isPattern) {
      const cleaned = cleanDisplayText(raw);
      if (cleaned.length > 0 && cleaned.toLowerCase() !== raw.toLowerCase()) {
        found = findFirstMatch(text, cleaned);
      }
    }
    if (found) matches.push(found);
  }
  matches.sort((a, b) => (a.start - b.start) || (b.end - a.end));
  return matches;
}

function snapWindowStart(flat, start, minStart) {
  if (start <= 0) return 0;
  if (flat[start] === " ") {
    return start < minStart ? start + 1 : start;
  }
  if (flat[start - 1] === " ") return start;

  let outS = null;
  let outDist = Infinity;
  const maxOut = Math.min(SNAP_LIMIT, start);
  for (let d = 1; d <= maxOut; d += 1) {
    const cand = start - d;
    if (cand === 0 || flat[cand - 1] === " ") {
      outS = cand;
      outDist = d;
      break;
    }
  }

  let inS = null;
  let inDist = Infinity;
  const maxIn = Math.min(SNAP_LIMIT, Math.max(0, minStart - start - 1));
  for (let d = 1; d <= maxIn; d += 1) {
    const spaceIdx = start + d;
    if (flat[spaceIdx] === " ") {
      inS = spaceIdx + 1;
      inDist = d;
      break;
    }
  }

  if (outS === null && inS === null) return start;
  if (inS === null) return outS;
  if (outS === null) return inS;
  if (outDist < inDist) return outS;
  if (inDist < outDist) return inS;
  return outS === 0 ? outS : inS;
}

function snapWindowEnd(flat, end, maxEnd) {
  if (end >= flat.length) return flat.length;
  if (flat[end - 1] === " ") {
    return end > maxEnd ? end - 1 : end;
  }
  if (flat[end] === " ") return end;

  let outE = null;
  let outDist = Infinity;
  const maxOut = Math.min(SNAP_LIMIT, flat.length - end);
  for (let d = 1; d <= maxOut; d += 1) {
    const cand = end + d;
    if (cand === flat.length || flat[cand] === " ") {
      outE = cand;
      outDist = d;
      break;
    }
  }

  let inE = null;
  let inDist = Infinity;
  const maxIn = Math.min(SNAP_LIMIT, Math.max(0, end - maxEnd - 1));
  for (let d = 1; d <= maxIn; d += 1) {
    const spaceIdx = end - d - 1;
    if (flat[spaceIdx] === " ") {
      inE = spaceIdx;
      inDist = d;
      break;
    }
  }

  if (outE === null && inE === null) return end;
  if (inE === null) return outE;
  if (outE === null) return inE;
  if (outDist < inDist) return outE;
  if (inDist < outDist) return inE;
  return outE === flat.length ? outE : inE;
}

function mergeWindowList(windows) {
  const merged = [{ ...windows[0] }];
  for (let i = 1; i < windows.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = windows[i];
    if (curr.start <= prev.end + SNIPPET_SEP.length) {
      if (curr.start < prev.start) prev.start = curr.start;
      if (curr.end > prev.end) prev.end = curr.end;
      if (curr.minStart < prev.minStart) prev.minStart = curr.minStart;
      if (curr.maxEnd > prev.maxEnd) prev.maxEnd = curr.maxEnd;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function buildMergedWindows(flat, matches, pad, snap = true) {
  const raw = matches.map((m) => ({
    start: Math.max(0, m.start - pad),
    end: Math.min(flat.length, m.end + pad),
    minStart: m.start,
    maxEnd: m.end,
  }));

  let merged = mergeWindowList(raw);
  if (snap) {
    const snapped = merged.map((w) => ({
      start: snapWindowStart(flat, w.start, w.minStart),
      end: snapWindowEnd(flat, w.end, w.maxEnd),
      minStart: w.minStart,
      maxEnd: w.maxEnd,
    }));
    merged = mergeWindowList(snapped);
  } else {
    if (merged[0].start === 1) merged[0].start = 0;
    const last = merged[merged.length - 1];
    if (last.end === flat.length - 1) last.end = flat.length;
  }

  return merged;
}

function clipToWordBoundary(text, maxChars) {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text.trimEnd();
  const raw = text.slice(0, maxChars);
  if (text[maxChars] === " " || raw[raw.length - 1] === " ") {
    return raw.trimEnd();
  }
  const searchStart = Math.max(0, maxChars - SNAP_LIMIT);
  const spaceIdx = raw.lastIndexOf(" ");
  if (spaceIdx > 0 && spaceIdx >= searchStart) {
    return raw.slice(0, spaceIdx).trimEnd();
  }
  return raw.trimEnd();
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

export function snippetWindow(text, terms, maxLen = 280) {
  const flat = cleanDisplayText(text);
  if (maxLen <= 0) return "";
  if (flat.length <= maxLen) return flat;
  if (maxLen === 1) return "…";

  const matches = findFirstMatchRanges(flat, terms);
  if (matches.length === 0) {
    return `${clipToWordBoundary(flat, maxLen - 1)}…`;
  }

  const unsnappedZero = buildMergedWindows(flat, matches, 0, false);
  const unsnappedZeroRendered = renderMergedWindows(flat, unsnappedZero);
  if (unsnappedZeroRendered.length > maxLen) {
    let out = unsnappedZero[0].start > 0 ? "…" : "";
    for (let i = 0; i < unsnappedZero.length; i += 1) {
      const w = unsnappedZero[i];
      const sep = i === 0 ? "" : SNIPPET_SEP;
      const part = flat.slice(w.start, w.end);
      const needsTrail = i < unsnappedZero.length - 1 || w.end < flat.length;
      const reserve = needsTrail ? 1 : 0;
      if (out.length + sep.length + part.length + reserve <= maxLen) {
        out += sep + part;
      } else {
        const remaining = maxLen - out.length - sep.length - 1;
        if (remaining > 0) {
          const clipped = clipToWordBoundary(part, remaining);
          if (clipped.length > 0) {
            out += sep + clipped;
          }
        }
        if (!out.endsWith("…") && out.length < maxLen) out += "…";
        return out.slice(0, maxLen);
      }
    }
    if (unsnappedZero[unsnappedZero.length - 1].end < flat.length && out.length < maxLen) {
      out += "…";
    }
    return out;
  }

  const snappedZero = buildMergedWindows(flat, matches, 0, true);
  const snappedZeroRendered = renderMergedWindows(flat, snappedZero);
  const useSnap = snappedZeroRendered.length <= maxLen;

  let lo = 0;
  let hi = maxLen;
  let best = useSnap ? snappedZeroRendered : unsnappedZeroRendered;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = renderMergedWindows(flat, buildMergedWindows(flat, matches, mid, useSnap));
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
  const { marks, evidence, viaRef, viaPageLink, qualities } = rankedResult;
  const hasPageLinkField = Array.isArray(viaPageLink);

  for (let i = 0; i < terms.length; i += 1) {
    const mark = marks[i];
    if (mark === 0) continue;
    const hitId = evidence[i];
    const isRef = Boolean(viaRef?.[i]);
    const isPageLink = Boolean(viaPageLink?.[i]);
    const existing = byHitId.get(hitId);
    const quality = qualities ? qualities[i] : undefined;
    if (existing) {
      existing.terms.push(terms[i]);
      if (mark < existing.mark) existing.mark = mark;
      if (isRef) existing.viaRef = true;
      if (isPageLink) existing.viaPageLink = true;
      if (quality !== undefined && !(existing.quality >= quality)) existing.quality = quality;
    } else {
      const node = nodeById.get(hitId);
      if (!node || !node.uid) continue;
      byHitId.set(hitId, {
        uid: node.uid,
        text: node.text,
        mark,
        terms: [terms[i]],
        viaRef: isRef,
        viaPageLink: isPageLink,
        quality,
        firstIndex: i,
      });
    }
  }

  const merged = [...byHitId.values()];
  merged.sort((a, b) => (a.mark - b.mark) || (a.firstIndex - b.firstIndex));

  return merged.map(({ uid, text, mark, terms: matchedTerms, viaRef: isRef, viaPageLink: isPageLink, quality }) => ({
    uid,
    text,
    mark,
    terms: matchedTerms,
    viaRef: isRef,
    ...(hasPageLinkField ? { viaPageLink: isPageLink } : {}),
    ...(quality === undefined ? {} : { quality }),
  }));
}
