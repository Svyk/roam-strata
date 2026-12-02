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

export const LINK_FAN_IN = 50;

export function unitsForMark(mark) {
  if (mark >= 0 && mark < UNITS_BY_MARK.length) return UNITS_BY_MARK[mark];
  return Math.max(1, Math.round(10 ** (8 - mark)));
}

export const DEFAULT_ORDER = Object.freeze([
  "units",
  "quality",
  "floorSignificance",
  "frecency",
  "significance",
  "recency",
  "id",
]);

function sortValue(item, key) {
  if (key === "floorSignificance") return Math.floor(item.significance ?? 0);
  return item[key] ?? 0;
}

// Comparator over result items; every key sorts descending.
export function createComparator(order = DEFAULT_ORDER) {
  const keys = order && order.length > 0 ? [...order] : [...DEFAULT_ORDER];
  return (a, b) => {
    for (let i = 0; i < keys.length; i += 1) {
      const diff = sortValue(b, keys[i]) - sortValue(a, keys[i]);
      if (diff !== 0) return diff;
    }
    return 0;
  };
}

function qualityLookup(source) {
  if (typeof source === "number") return () => source;
  if (source && typeof source.get === "function") return (id) => source.get(id) ?? 1;
  return () => 1;
}

function makeCounter(childrenOf, memo) {
  const memos = memo || [];
  const count = (node, levels) => {
    if (levels <= 0 || typeof childrenOf !== "function") return 1;
    let map = memos[levels];
    if (!map) {
      map = new Map();
      memos[levels] = map;
    }
    const cached = map.get(node);
    if (cached !== undefined) return cached;
    let total = 1;
    const kids = childrenOf(node);
    if (kids) {
      for (let i = 0; i < kids.length; i += 1) total += count(kids[i], levels - 1);
    }
    map.set(node, total);
    return total;
  };
  return count;
}

function buildBucket(hits, parentsOf, maxLevels, qualityOf, pageLinkParentsOf = null) {
  const best = new Map();
  const source = new Map();
  const hasPageLinks = typeof pageLinkParentsOf === "function";
  const usedLink = hasPageLinks ? new Map() : null;
  // Best match quality first, then descending id, makes evidence deterministic
  // while preserving the <= m early stop across cycles and shared parents.
  const ordered = [...hits].sort((a, b) => (qualityOf(b) - qualityOf(a)) || (b - a));
  let hitCount = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const hit = ordered[i];
    if (i > 0 && hit === ordered[i - 1]) continue;
    hitCount += 1;

    const existingHit = best.get(hit);
    if (existingHit !== undefined && existingHit <= 0) continue;
    best.set(hit, 0);
    source.set(hit, hit);
    if (hasPageLinks) usedLink.set(hit, false);
    if (maxLevels <= 0) continue;

    if (!hasPageLinks) {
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
      continue;
    }

    const queue = [hit, 0, false];
    let head = 0;
    const relax = (parent, nextMark, nextUsedLink) => {
      if (parent === undefined) return;
      const existing = best.get(parent);
      if (existing !== undefined) {
        if (existing < nextMark) return;
        if (existing === nextMark) {
          if (source.get(parent) === hit && usedLink.get(parent) === true && !nextUsedLink) {
            usedLink.set(parent, false);
            if (nextMark < maxLevels) queue.push(parent, nextMark, false);
          }
          return;
        }
      }
      best.set(parent, nextMark);
      source.set(parent, hit);
      usedLink.set(parent, nextUsedLink);
      if (nextMark < maxLevels) queue.push(parent, nextMark, nextUsedLink);
    };

    while (head < queue.length) {
      const node = queue[head++];
      const nextMark = queue[head++] + 1;
      const nodeUsedLink = queue[head++];
      const parents = parentsOf(node);
      if (parents && parents.length > 0) {
        for (let p = 0; p < parents.length; p += 1) {
          relax(parents[p], nextMark, nodeUsedLink);
        }
      }
      const linkParents = pageLinkParentsOf(node);
      if (linkParents && linkParents.length > 0) {
        for (let p = 0; p < linkParents.length; p += 1) {
          relax(linkParents[p], nextMark, true);
        }
      }
    }
  }

  return { best, source, usedLink, hitCount };
}

function isViaRef(resultId, evidenceId, mark, parentOf) {
  let current = evidenceId;
  for (let step = 0; step < mark; step += 1) {
    current = parentOf(current);
    if (current === undefined) return true;
  }
  return current !== resultId;
}

export function rank({
  includeHits,
  excludeHits = [],
  parentsOf,
  parentOf,
  pageLinkParentsOf = null,
  maxLevels = 4,
  skip = null,
  excludedNodes = null,
  scopeNodes = null,
  includeQuality = null,
  nodeCount = 0,
  childrenOf = null,
  countMemo = null,
  timeOf = null,
  frecencyById = null,
  order = DEFAULT_ORDER,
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
  const hasPageLinks = typeof pageLinkParentsOf === "function";
  const allParentsOf = hasPageLinks
    ? (id) => {
      const base = resolveParents(id);
      const links = pageLinkParentsOf(id);
      if (!links || links.length === 0) return base;
      if (!base || base.length === 0) return links;
      return [...base, ...links];
    }
    : resolveParents;

  const termCount = includeHits.length;
  const hasSkip = skip && skip.size > 0;
  const hasExcludedNodes = excludedNodes && excludedNodes.size > 0;
  const hasScope = Boolean(scopeNodes);
  const dropHit = (id) => (
    (hasSkip && skip.has(id))
    || (hasExcludedNodes && excludedNodes.has(id))
    || (hasScope && !scopeNodes.has(id))
  );
  const hasDrop = hasSkip || hasExcludedNodes || hasScope;

  const cleanedInclude = [];
  const missing = [];
  for (let i = 0; i < termCount; i += 1) {
    const raw = includeHits[i] || [];
    const kept = hasDrop ? raw.filter((id) => !dropHit(id)) : [...raw];
    cleanedInclude.push(kept);
    if (kept.length === 0) missing.push(i);
  }

  if (missing.length > 0) {
    return { results: [], total: 0, missing };
  }

  const qualityOfTerm = [];
  for (let i = 0; i < termCount; i += 1) {
    qualityOfTerm.push(qualityLookup(includeQuality?.[i]));
  }

  const buckets = new Array(termCount);
  let smallestIndex = 0;
  for (let i = 0; i < termCount; i += 1) {
    buckets[i] = buildBucket(
      cleanedInclude[i],
      resolveParents,
      maxLevels,
      qualityOfTerm[i],
      hasPageLinks ? pageLinkParentsOf : null,
    );
    if (buckets[i].best.size < buckets[smallestIndex].best.size) {
      smallestIndex = i;
    }
  }

  const excludeBuckets = [];
  for (const raw of excludeHits) {
    if (!raw || raw.length === 0) continue;
    const kept = hasDrop ? raw.filter((id) => !dropHit(id)) : [...raw];
    if (kept.length > 0) {
      excludeBuckets.push(buildBucket(kept, allParentsOf, maxLevels, () => 0).best);
    }
  }

  const universe = hasScope ? scopeNodes.size : nodeCount;
  const logComplement = buckets.map((bucket) => {
    if (!(universe > 0)) return 0;
    const p = bucket.hitCount / universe;
    return p > 0 && p < 1 ? Math.log1p(-p) : 0;
  });
  const count = makeCounter(childrenOf, countMemo);

  const candidates = [];
  for (const [nodeId] of buckets[smallestIndex].best) {
    if (hasExcludedNodes && excludedNodes.has(nodeId)) continue;
    if (hasScope && !scopeNodes.has(nodeId)) continue;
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
    const qualities = new Array(termCount);
    let units = 0;
    let quality = 0;
    let significance = 0;
    let recency = 0;
    for (let i = 0; i < termCount; i += 1) {
      const m = buckets[i].best.get(nodeId);
      const evidenceId = buckets[i].source.get(nodeId);
      marks[i] = m;
      evidence[i] = evidenceId;
      units += unitsForMark(m);
      qualities[i] = qualityOfTerm[i](evidenceId);
      quality += qualities[i];
      if (logComplement[i] !== 0) {
        significance -= Math.log(-Math.expm1(count(nodeId, m) * logComplement[i]));
      }
      if (typeof timeOf === "function") {
        const time = timeOf(evidenceId) || 0;
        if (time > recency) recency = time;
      }
    }
    candidates.push({
      id: nodeId,
      units,
      points: units / POINTS_DIVISOR,
      marks,
      evidence,
      qualities,
      quality,
      significance,
      recency,
      frecency: frecencyById?.get(nodeId) ?? 0,
    });
  }

  // Hidden-result pruning uses units only.
  const byUnits = [...candidates].sort((a, b) => (b.units - a.units) || (b.id - a.id));

  // Walk results in descending units order; any ancestor already in maxBelow
  // already has a descendant result with >= units, so that branch can stop.
  const maxBelow = new Map();
  for (let i = 0; i < byUnits.length; i += 1) {
    const { id, units } = byUnits[i];
    const parents = allParentsOf(id);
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
      const curParents = allParentsOf(cur);
      if (!curParents || curParents.length === 0) continue;
      for (let p = 0; p < curParents.length; p += 1) {
        const parent = curParents[p];
        if (parent === undefined || maxBelow.has(parent)) continue;
        maxBelow.set(parent, units);
        stack.push(parent);
      }
    }
  }

  const compare = createComparator(order);
  candidates.sort(compare);

  const results = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const bestBelow = maxBelow.get(candidate.id);
    if (bestBelow !== undefined && bestBelow > candidate.units) continue;
    const viaRef = new Array(termCount);
    const viaPageLink = hasPageLinks ? new Array(termCount) : null;
    for (let t = 0; t < termCount; t += 1) {
      const viaNonTree = isViaRef(candidate.id, candidate.evidence[t], candidate.marks[t], realParentOf);
      if (!viaNonTree) {
        viaRef[t] = false;
        if (viaPageLink) viaPageLink[t] = false;
      } else if (hasPageLinks && buckets[t].usedLink.get(candidate.id)) {
        viaRef[t] = false;
        viaPageLink[t] = true;
      } else {
        viaRef[t] = true;
        if (viaPageLink) viaPageLink[t] = false;
      }
    }
    results.push({
      ...candidate,
      viaRef,
      ...(viaPageLink ? { viaPageLink } : {}),
    });
  }

  return { results, total: results.length, missing: [] };
}
