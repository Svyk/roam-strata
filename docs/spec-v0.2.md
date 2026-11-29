# Strata v0.2 spec

Adds to `docs/spec-v0.1.md`. Where the two differ, this file wins. Version `0.2.0`.

Three things, none of which Roam's own search, Roam Search+, Roam Portal or Burrow does:

1. Every finding is clearly marked: one color per search word, in the rows and inside the
   natively rendered preview, with keys to jump between findings.
2. A block reference counts as one level down: words in a block you reference meet the
   words in the block that references it.
3. Near misses: when no block gathers all the words, show the closest ones and say which
   word each is missing.

## 1. Clear highlights

### 1.1 One color per word

- Included term `i` (its position in `parseQuery(...).include`, 0 to 7) owns color `i`
  everywhere: rows, the legend, the preview.
- Rows mark matches with `<span class="strata-mark strata-t{i}">`, not `<mark>`. Themes
  restyle `mark` (seen live: the theme's background replaced Strata's), so a `mark` element
  can never carry a per-word color.
- Colors are custom properties on `.strata-root`, each a wash over the sampled background
  with the text color inherited. PROVISIONAL values, the host checks them live in both
  themes and may change them:
  `--strata-t0: #f5c400`, `t1: #3ddc84`, `t2: #ff6b9d`, `t3: #5aa9ff`, `t4: #ff9f43`,
  `t5: #b388ff`, `t6: #2ed9d9`, `t7: #ff6b6b`; wash =
  `color-mix(in srgb, var(--strata-tN) 42%, transparent)`.
- `highlightSegments` returns the term index with each matched segment. When two terms
  overlap in the text, the earlier start wins, then the longer match.
- Legend: the status line starts with the included words, each in its color (same span,
  no pill shape), then `· 12 results`. Excluded words follow as muted `-word`.
- The result line may use two lines (`-webkit-line-clamp: 2`), and its snippet budget
  doubles, so long blocks (Readwise highlights) show more around each word. Evidence lines
  stay one line. Row height does not change on selection.

### 1.2 Highlights inside the preview

Checked live in Roam Desktop (Chromium 150): `CSS.highlights` and `Highlight` exist, and a
rule on a container, `.x::highlight(name)`, styles text inside nested elements.

- After every preview mount, and again whenever the mounted DOM changes while it is
  mounted (one `MutationObserver` on the host, coalesced with `requestAnimationFrame`,
  disconnected on unmount), walk the text nodes under the mount. For each included term
  find its case-insensitive occurrences inside single text nodes and build `Range`s.
  At most 400 ranges per term.
- Register one highlight per term: `CSS.highlights.set("strata-t{i}", new Highlight(...ranges))`.
  Rules in `src/extension.css`:
  `.strata-preview::highlight(strata-t0) { background-color: <wash 0>; }` and so on, plus
  `.strata-preview::highlight(strata-current)` for the current finding (the same word color
  at 85 %, an underline, and dark text `#10161a` so it stays readable on link-colored
  text). Selectors stay single-class; no universal selector.
- On unmount and on close, delete every `strata-*` entry from `CSS.highlights`. Never
  touch entries that do not start with `strata-`.
- The matching itself is a pure function in `src/view.js`, unit tested:
  `findTextMatches(texts: string[], terms: string[]) -> [{ node, start, end, term }]`
  (node = index into `texts`), same matching rules as the rows (as typed, then the
  cleaned-term fallback).
- When `CSS.highlights` or `Highlight` is missing, skip preview highlighting quietly.
  Rows keep their colors.

### 1.3 Jumping between findings

- Findings = all preview ranges in document order, across words.
- After highlights are built for a newly selected row, scroll the preview wrapper so the
  first finding sits about a third of the way down (set `scrollTop`; no smooth scrolling).
- `Alt+ArrowDown` / `Alt+ArrowUp` in the input move to the next / previous finding (wrap
  around), make it the `strata-current` highlight, and scroll it into view the same way.
  `preventDefault` both. Plain arrows still move between rows.
- A quiet counter, `2 / 7`, in its own thin strip above the preview's scrolling area,
  right-aligned, never on top of the rendered block. Nothing when there are no findings. The empty-input hint gains `⌥↓ next match`.

### 1.4 Findings the preview does not show

`renderBlock` shows a collapsed child closed, so a word can be missing from the rendered
preview. After highlighting, for each included term with zero ranges in the rendered DOM,
mount that term's evidence block under the main preview, below a thin divider and a muted
label (`also under it`, or `in a referenced block` when the evidence came through a
reference, see 2). At most 2 extra mounts. Each gets its own host node, the same
mount/unmount discipline as the main preview (`preview.js`), the same highlights, and its
findings join the list in 1.3. Page results: no extra mounts.

## 2. A block reference counts as one level down

### 2.1 Rule

When block `R` references block `X` (a `((uid))`, an embed, an aliased reference: anything
Roam lists in `R`'s `:block/refs` that is a block), `X` counts as if it were a child of
`R`. A node can then have several parents: its real parent and every block that
references it. Marks, results, exclusion and hiding all use this graph. Page links are
not followed (the page title is already part of the linking block's text).

Example (terms dentist, friday): block `Call the dentist` on a project page, and on a
daily page `Friday plan` with child `((uid of Call the dentist))`. `Friday plan` is a
result: friday at mark 0, dentist at mark 2 → 1010. The child is not a result (it has
only dentist, at mark 1).

### 2.2 Data

`[:find ?r ?x :where [?r :block/refs ?x] [?x :block/string]]` gives (referrer, target)
pairs. Measured 2026-11-28: 11,525 pairs in 59 ms on Readwisenotes, 9,617 in 70 ms on
Svy; the most referenced block has 161 referrers. Fetch it in `buildIndex`, return
`referrers: Map<target id, number[]>` beside `parents` and `codeBlocks`. Same cache
lifetime as the index.

### 2.3 Engine

- `rank` takes `parentsOf(id) -> number[]` (real parent first, then referrers; empty for
  a page) and, for display only, `parentOf(id)` (the real parent).
- Page pruning (v0.1 step 2) is removed. It was a speed-up only and is wrong once words
  can meet across pages.
- Buckets: from each hit, in descending id order, relax upward through `parentsOf`:
  visit `(node, m)`; if `best` has `node` with a mark `<= m`, stop; else set `best` and
  `source`, and visit every parent with `m + 1` while `m + 1 <= maxLevels`. The result is
  the shortest distance in levels, and among hits at that distance the largest id.
  Reference cycles are safe because a visit only continues when it lowers a mark.
- Hidden results: a result is hidden when a result reachable below it (through children
  or referenced blocks, any depth) has more units. Walk results in descending units
  order; from each, walk up through `parentsOf`; at node `a`: if `maxBelow` already has
  `a`, stop that branch, else set `maxBelow[a] = units` and go on. A result `P` is hidden
  when `maxBelow[P] > units(P)`.
  So a block that only references a full hit is hidden, and the full hit shows once.
- `viaRef[i]` per result and term: true when walking `parentOf` (the real parent)
  `marks[i]` steps up from `evidence[i]` does not land on the result. So it is false only
  when the finding sits exactly `marks[i]` real levels under the result (or is the result
  itself), and true whenever a reference made the path, including a reference that
  shortcuts to a real descendant further down.
- Return shape gains `viaRef: boolean[]` beside `marks` and `evidence`.
- The brute-force reference in `test/engine.test.js` is rewritten for the graph (shortest
  distance by breadth-first search downward over children plus referenced blocks, same
  tie rule, same hidden rule written as "for each result, collect everything below it"),
  still sharing no code with `src/engine.js`. Random forests get random reference pairs,
  including cycles, self-references, references to an ancestor and to a descendant.
  At least 300 cases, `maxLevels` 1 to 8.

### 2.4 Showing it

- A row's evidence line for a finding with `viaRef` true uses `↗` in place of `↳`.
- View model evidence entries gain `viaRef`. The AI tool's evidence entries gain
  `via_reference`.
- Setting `follow-refs`, "Follow block references", switch, default on. Off: `referrers`
  is treated as empty.

## 3. Near misses

- Runs only when a search with 3 or more included terms has zero results.
- If exactly one term has no hits anywhere, drop that term and rank the rest.
  If two or more have no hits, no near misses (today's message stays).
  Otherwise, for each term in turn, rank the other terms (same hits, exclusions, levels,
  `skip`).
- Tag every result with `without` (the dropped term). Merge all runs; when a node appears
  more than once keep the entry with more units, then the one whose dropped term comes
  first in the query. Sort by units, then id, both descending. Paging works on the merged
  list as it does for normal results.
- Window: a muted line above the list, `No block gathers all 4 words. Closest, each
  missing one:` (or `No block or page has "zzq". Without it:`). Each row's path line ends
  with muted `· without steak`. Status line: the legend, then `0 results · 23 close`.
- The session result gains `closest: true|false` and each view model `without` (string or
  null). The AI tool returns `closest: [...]` (same result shape plus `without`, same
  `limit`) only when `total` is 0, and `results` stays empty.

## 4. Tests and the gate

Same gate as v0.1 (`npm run check`). Add or extend:

- `test/engine.test.js`: the 2.1 example; a block that only references a full hit is
  hidden; reference cycles end; `viaRef` true and false cases; follow-refs off equals the
  tree-only result; the rewritten brute-force gate.
- `test/view.test.js`: segments carry term indexes; overlap rule; `findTextMatches`
  (several nodes, several terms, case, the cleaned-term fallback, the 400 cap); the
  doubled snippet budget.
- `test/search.test.js`: referrers reach the engine; setting off; near misses (one term
  absent everywhere; each-term-dropped merge and tie rule; two absent terms give none;
  2-term queries never get near misses; paging over the merged list).
- `test/preview.test.js`: highlight registration and cleanup with stub `CSS.highlights`
  and stub text nodes; extra evidence mounts (at most 2; removed on replace and close);
  next / previous finding wraps.
- `test/ai-tools.test.js`: `via_reference`, `closest`.
- `test/css.test.js`: allow the `::highlight(strata-…)` pseudo-element after a single
  `.strata-` class; everything else as strict as before.

## 5. Not in v0.2

Sibling distance, typo tolerance, saved searches, an inline `{{strata}}` block, following
page links as edges, editing in the preview.
