const UNITS_BY_MARK = [
  100_000_000,
  10_000_000,
  1_000_000,
  100_000,
  10_000,
  1_000,
  100,
  10,
  1,
];

const POINTS_DIVISOR = 100_000;

export function unitsForMark(mark) {
  if (mark >= 0 && mark < UNITS_BY_MARK.length) return UNITS_BY_MARK[mark];
  return Math.max(1, Math.round(10 ** (8 - mark)));
}

function buildBucket(hits, parentsOf, maxLevels) {
  const best = new Map();
  const source = new Map();
  // Descending id order makes evidence deterministic (newest block wins ties)
  // while preserving the <= m early stop across cycles and shared parents.
  const ordered = [...hits].sort((a, b) => b - a);

  for (let i = 0; i < ordered.length; i += 1) {
    const hit = ordered[i];
    if (i > 0 && hit === ordered[i - 1]) continue;

    const existingHit = best.get(hit);
    if (existingHit !== undefined && existingHit <= 0) continue;
    best.set(hit, 0);
    source.set(hit, hit);
    if (maxLevels <= 0) continue;

    const queue = [hit, 0];
    let head = 0;
    while (head < queue.length) {
      const node = queue[head++];
      const nextMark = queue[head++] + 1;
      const parents = parentsOf(node);
      if (!parents || parents.length === 0) continue;
      for (let p = 0; p < parents.length; p += 1) {
        const parent = parents[p];
        if (parent === undefined) continue;
        const existing = best.get(parent);
        if (existing !== undefined && existing <= nextMark) continue;
        best.set(parent, nextMark);
        source.set(parent, hit);
        if (nextMark < maxLevels) {
          queue.push(parent, nextMark);
        }
      }
    }
  }

  return { best, source };
}

function isViaRef(resultId, evidenceId, parentOf) {
  if (evidenceId === resultId) return false;
  const seen = new Set([evidenceId]);
  let current = parentOf(evidenceId);
  while (current !== undefined && !seen.has(current)) {
    if (current === resultId) return false;
    seen.add(current);
    current = parentOf(current);
  }
  return true;
}

export function rank({
  includeHits,
  excludeHits = [],
  parentsOf,
  parentOf,
  maxLevels = 4,
  skip = null,
}) {
  if (!includeHits || includeHits.length === 0) {
    return { results: [], total: 0, missing: [] };
  }

  const realParentOf = typeof parentOf === "function" ? parentOf : () => undefined;
  const resolveParents = typeof parentsOf === "function"
    ? parentsOf
    : (id) => {
      const parent = realParentOf(id);
      return parent === undefined ? [] : [parent];
    };

  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;

  const cleanedInclude = [];
  const missing = [];
  for (let i = 0; i < termCount; i += 1) {
    const raw = includeHits[i] || [];
    const kept = hasSkip ? raw.filter((id) => !skip.has(id)) : [...raw];
    cleanedInclude.push(kept);
    if (kept.length === 0) missing.push(i);
  }

  if (missing.length > 0) {
    return { results: [], total: 0, missing };
  }

  const buckets = new Array(termCount);
  let smallestIndex = 0;
  for (let i = 0; i < termCount; i += 1) {
    buckets[i] = buildBucket(cleanedInclude[i], resolveParents, maxLevels);
    if (buckets[i].best.size < buckets[smallestIndex].best.size) {
      smallestIndex = i;
    }
  }

  const excludeBuckets = [];
  for (const raw of excludeHits) {
    if (!raw || raw.length === 0) continue;
    const kept = hasSkip ? raw.filter((id) => !skip.has(id)) : [...raw];
    if (kept.length > 0) {
      excludeBuckets.push(buildBucket(kept, resolveParents, maxLevels).best);
    }
  }

  const candidates = [];
  for (const [nodeId] of buckets[smallestIndex].best) {
    let matchedAll = true;
    for (let i = 0; i < termCount; i += 1) {
      if (i === smallestIndex) continue;
      if (!buckets[i].best.has(nodeId)) {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;

    let excluded = false;
    for (let j = 0; j < excludeBuckets.length; j += 1) {
      if (excludeBuckets[j].has(nodeId)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;

    const marks = new Array(termCount);
    const evidence = new Array(termCount);
    let units = 0;
    for (let i = 0; i < termCount; i += 1) {
      const m = buckets[i].best.get(nodeId);
      marks[i] = m;
      evidence[i] = buckets[i].source.get(nodeId);
      units += unitsForMark(m);
    }
    candidates.push({
      id: nodeId,
      units,
      points: units / POINTS_DIVISOR,
      marks,
      evidence,
    });
  }

  candidates.sort((a, b) => (b.units - a.units) || (b.id - a.id));

  // Walk results in descending units order; any ancestor already in maxBelow
  // already has a descendant result with >= units, so that branch can stop.
  const maxBelow = new Map();
  for (let i = 0; i < candidates.length; i += 1) {
    const { id, units } = candidates[i];
    const parents = resolveParents(id);
    if (!parents || parents.length === 0) continue;
    const stack = [];
    for (let p = 0; p < parents.length; p += 1) {
      const parent = parents[p];
      if (parent === undefined || maxBelow.has(parent)) continue;
      maxBelow.set(parent, units);
      stack.push(parent);
    }
    while (stack.length > 0) {
      const cur = stack.pop();
      const curParents = resolveParents(cur);
      if (!curParents || curParents.length === 0) continue;
      for (let p = 0; p < curParents.length; p += 1) {
        const parent = curParents[p];
        if (parent === undefined || maxBelow.has(parent)) continue;
        maxBelow.set(parent, units);
        stack.push(parent);
      }
    }
  }

  const results = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const bestBelow = maxBelow.get(candidate.id);
    if (bestBelow !== undefined && bestBelow > candidate.units) continue;
    const viaRef = new Array(termCount);
    for (let t = 0; t < termCount; t += 1) {
      viaRef[t] = isViaRef(candidate.id, candidate.evidence[t], realParentOf);
    }
    results.push({
      ...candidate,
      viaRef,
    });
  }

  return { results, total: results.length, missing: [] };
}
