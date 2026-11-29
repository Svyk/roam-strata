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

function buildBucket(hits, parentOf, maxLevels) {
  const best = new Map();
  const source = new Map();
  // Descending id order makes evidence deterministic (newest block wins ties)
  // while preserving the <= m early stop.
  const ordered = [...hits].sort((a, b) => b - a);

  for (let i = 0; i < ordered.length; i += 1) {
    const hit = ordered[i];
    if (i > 0 && hit === ordered[i - 1]) continue;
    let node = hit;
    let mark = 0;
    while (node !== undefined && mark <= maxLevels) {
      const existing = best.get(node);
      if (existing !== undefined && existing <= mark) break;
      best.set(node, mark);
      source.set(node, hit);
      node = parentOf(node);
      mark += 1;
    }
  }

  return { best, source };
}

function createPageFinder(parentOf) {
  const cache = new Map();

  return function pageOf(id) {
    if (cache.has(id)) return cache.get(id);
    const trail = [];
    const seen = new Set();
    let current = id;
    let root;

    while (current !== undefined) {
      if (cache.has(current)) {
        root = cache.get(current);
        break;
      }
      if (seen.has(current)) {
        root = current;
        break;
      }
      seen.add(current);
      trail.push(current);
      const parent = parentOf(current);
      if (parent === undefined) {
        root = current;
        break;
      }
      current = parent;
    }

    for (const node of trail) cache.set(node, root);
    return root;
  };
}

export function rank({
  includeHits,
  excludeHits = [],
  parentOf,
  maxLevels = 4,
  skip = null,
}) {
  if (!includeHits || includeHits.length === 0) {
    return { results: [], total: 0, missing: [] };
  }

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

  const pageOf = createPageFinder(parentOf);

  let commonPages = null;
  for (let i = 0; i < termCount; i += 1) {
    const pages = new Set();
    for (const id of cleanedInclude[i]) {
      pages.add(pageOf(id));
    }
    if (commonPages === null) {
      commonPages = pages;
    } else {
      const next = new Set();
      const [smaller, larger] = pages.size < commonPages.size
        ? [pages, commonPages]
        : [commonPages, pages];
      for (const p of smaller) {
        if (larger.has(p)) next.add(p);
      }
      commonPages = next;
    }
    if (commonPages.size === 0) {
      return { results: [], total: 0, missing: [] };
    }
  }

  const buckets = new Array(termCount);
  let smallestIndex = 0;
  for (let i = 0; i < termCount; i += 1) {
    const pruned = cleanedInclude[i].filter((id) => commonPages.has(pageOf(id)));
    buckets[i] = buildBucket(pruned, parentOf, maxLevels);
    if (buckets[i].best.size < buckets[smallestIndex].best.size) {
      smallestIndex = i;
    }
  }

  const excludeBuckets = [];
  for (const raw of excludeHits) {
    if (!raw || raw.length === 0) continue;
    const pruned = [];
    for (const id of raw) {
      if (hasSkip && skip.has(id)) continue;
      if (!commonPages.has(pageOf(id))) continue;
      pruned.push(id);
    }
    if (pruned.length > 0) {
      excludeBuckets.push(buildBucket(pruned, parentOf, maxLevels).best);
    }
  }

  const candidates = new Map();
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
    candidates.set(nodeId, {
      id: nodeId,
      units,
      points: units / POINTS_DIVISOR,
      marks,
      evidence,
    });
  }

  const dominated = new Set();
  for (const [childId, childResult] of candidates) {
    const parentId = parentOf(childId);
    if (parentId === undefined) continue;
    const parentResult = candidates.get(parentId);
    if (!parentResult) continue;
    let isDominated = true;
    for (let i = 0; i < termCount; i += 1) {
      if (parentResult.marks[i] !== childResult.marks[i] + 1) {
        isDominated = false;
        break;
      }
    }
    if (isDominated) dominated.add(parentId);
  }

  const results = [];
  for (const [nodeId, result] of candidates) {
    if (!dominated.has(nodeId)) results.push(result);
  }

  results.sort((a, b) => (b.units - a.units) || (b.id - a.id));

  return { results, total: results.length, missing: [] };
}
