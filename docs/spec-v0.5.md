# Strata v0.5 spec: page links and time

Adds to `docs/spec-v0.4.md` (including §7, v0.4.1). Version `0.5.0`.

## Evidence (Readwisenotes, 249k nodes, 2026-12-01)

- Link queries (200): a block B that links `[[P]]` (P not a daily page, ≤ 200 linking blocks, P has content);
  one word from B, two from P's blocks within 2 levels. Today: top 10 0.5 %, MRR 0.003 (words can't meet).
  With page links followed as one level down (cap = pages with at most N linking blocks, daily pages never):
  N = 20 → 55.5 % / 0.395; **N = 50 → 62 % / 0.447**; N = 200 → 63 % / 0.457.
  Cost on precise queries when mixed into the main ranking: MRR 0.748 → 0.738 (N = 50).
- Date cue on gist queries (3 common words, 98 queries): keeping results whose evidence was edited within
  ±30 days of the target: top 10 58 % → 63 %, MRR 0.31 → 0.37; ±7 days: 65 %, MRR 0.40.

## 1. Through page links (fallback pass, like word forms)

- A page P is **linkable** when it is not a daily note page (title matches Roam's `Month Dth, YYYY`), has at
  least one child block, and at most `LINK_FAN_IN = 50` blocks reference it.
- Link edges: in a third pass, a linkable page P counts as one level below each block that references it
  (exactly like a block reference in v0.2 §2), so P's blocks are reachable from the linking block.
- Pass order and merge: exact results, then word-forms results, then **link-only** results (nodes not already
  listed) under `Through page links:`; each link-only row marks evidence reached through a page link with `⇢`.
- The link pass always runs (hits are already cached, so it costs one extra ranking pass and no graph scans).
  Weak-match groups (v0.4 §2) and the zero-result near misses consider all three passes: a search is zero-result
  only when exact, forms and link parts are all empty, and weak when the best result of the three is < 50 points.
- Acceptance on the user's graph (host runs it): the `link` scenario must beat v0.4.1 by a wide margin
  (simulation: top 10 0.5 % → about 60 %), and `precise`, `typo`, `form`, `title` must not drop.
- Setting **Follow page links** (default on). Data: `[:find ?r ?p :where [?r :block/refs ?p] [?p :node/title]]`
  plus child counts, cached with the index.
- AI tool: link-only results carry `via_page_link: true`; `link_total`.

## 2. Time filters

- Query tokens: `after:2026-11-01`, `before:2026-12`, `during:2026-11` (a month) or `during:2026`, and relative
  `last:30d` / `last:8w` / `last:6m`. Dates are local; `before` is exclusive, `after` inclusive.
- A result passes when the newest time among the result and its evidence (v0.3 §5.3 times) is inside the
  window, or the result's page is a daily note whose date is inside the window. Applied to every pass and to
  groups.
- Status line shows the window muted (`Nov 2026`, `last 30 days`). Bad dates are ignored and listed.
- AI tool: same syntax; output `window: { from, to }`.

## 3. Eval

`--scenarios` gains `link` (the generator above) and `gist-date` (gist queries with `during:` the target's
month). Report both.

## 4. Tests and docs

As usual: every rule tested, README, CHANGELOG `[0.5.0]`.
