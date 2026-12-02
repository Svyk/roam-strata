# Strata v0.6.1 spec: weak-search layout (likely odd word, surprise gate)

Adds to `docs/spec-v0.6.md` (§1.1) and `docs/spec-v0.4.md` (§2, §2.1). Where they differ, this file wins.
Version `0.6.1`.

## Why (measured live in Roam Desktop on Readwisenotes, 2026-12-01)

560 searches with known targets, run through the 0.6.0 bundle with Roam's semantic search: 100 each of exact
words, gist words, a page-title word as cue, one random wrong word, one related wrong word (taken from another
block that contains one of the true words), and 60 model-written paraphrases. A row counts when it is the target
or inside it within 4 levels. Cells are top 10 % / MRR.

| layout for weak searches | exact | gist | title | wrong word | related wrong word | paraphrase |
|---|---|---|---|---|---|---|
| 0.5 (near misses, meaning after row 10) | 98 / 0.73 | 64 / 0.31 | 74 / 0.52 | 44 / 0.25 | 20 / 0.09 | 45 / 0.18 |
| 0.6.0 (meaning first, 10 rows) | 97 / 0.72 | 64 / 0.31 | 68 / 0.49 | **13 / 0.13** | 11 / 0.08 | 52 / 0.25 |
| near side first (5), meaning (5), rest | 98 / 0.73 | 64 / 0.31 | 73 / 0.52 | 41 / 0.25 | 16 / 0.08 | 50 / 0.18 |
| + likely odd word's group leads (3 rows) | 98 / 0.73 | 64 / 0.31 | 72 / 0.52 | 44 / 0.27 | 19 / 0.12 | 50 / 0.16 |
| **+ surprise gate (this spec)** | 98 / 0.73 | 64 / 0.31 | 72 / 0.52 | **44 / 0.28** | **19 / 0.12** | 50 / 0.21 |

- 0.6.0 put ten meaning rows above the near misses on every weak search, which buried the near misses that
  wrong-word and title searches depend on.
- Likely odd word: pairwise association (below) names a random wrong word in 70 % of searches (chance 33 %;
  the v0.4 lift detector reached 43 to 56 %) and a related wrong word in 39 %.
- Surprise of the best near miss, among weak searches (p25 / p50 / p75): wrong word 11.1 / 13.2 / 14.7, related
  13.1 / 13.9 / 15.6, title 13.3 / 13.9 / 15.2, paraphrase 0.0 / 5.0 / 10.2. Gate thresholds 6 to 10 gave the
  same result; 10 is used.
- Rejected again: semantic hits as a tie-break inside a points tier (exact MRR 0.735 to 0.646, gist 0.310 to
  0.232). Roam's semantic order is a weaker signal than quality and significance.

## 1. Likely odd word

For a weak search (v0.4 §2: no exact/forms/link results, or best result under 50 points) with 3 or more
included terms that all have at least one hit:

- `bucket_i` = the nodes that have term `i` within Levels below them, on the exact pass's graph (real children
  and block references, not page links): the same map `rank` builds per term.
- `assoc(i, j) = ln((|bucket_i ∩ bucket_j| + 0.5) / (|bucket_i| · |bucket_j| / N + 0.5))`, `N` as in v0.3 §5.2
  (the scoped node count when scopes are present).
- `score_i` = mean of `assoc(i, j)` over the other terms. The **odd word** is the term with the lowest score.
  No odd word when the two lowest scores are equal, or when a term has no hits at all (the existing
  missing-word rule already names it).
- Lead group: the top 3 results of the search without the odd word (the drop-one run near misses and groups
  already compute; same scopes, exclusions, hidden branches, time window, passes). Heading
  `Likely without "sauna":` with the word struck through like group headings. Those rows are removed from the
  near-miss rows and groups that follow.
- The response carries `oddWord: { index, term }` (or `null`) and the lead rows with `without` and
  `likely: true`.

## 2. Surprise and layout

- The **near side** of a weak search, in order: the lead group, then what 0.6.0 shows (zero results: the closest
  heading and its merged rows; weak with results: the result rows, then the per-word groups).
- `surprise(row) = −Σ ln(1 − (1 − p_i)^n)` over the terms the row has (every included term except its
  `without`), with `n` = the number of nodes within Levels under the row by real children, itself included
  (`count(node, Levels)`), and `p_i` as in v0.3 §5.2. Same guards as §5.2.
- `searchSurprise` = the largest surprise among the first 3 near-side rows; `nearFirst = searchSurprise >= 10`
  (`NEAR_FIRST_SURPRISE = 10`).
- Weak search with By meaning on and available:
  - `nearFirst`: near-side rows 1 to 5, then `By meaning:` with 5 rows and `Show more by meaning`, then the rest
    of the near side.
  - otherwise: `By meaning:` with 5 rows and `Show more by meaning`, then the whole near side.
  A heading stays with the first row of its block; a block split by the meaning section does not repeat its
  heading.
- By meaning off, unavailable or empty: the near side alone, lead group first.
- Searches that are not weak: unchanged (meaning after row 10, 10 rows).
- The meaning section still arrives later than the rows; it is inserted at its place without moving the
  selected row or the scroll position (v0.6 §5), and the near side never reorders when it arrives.

## 3. AI tool

Weak searches return `odd_word` (string or null) and `likely: [results]` (the lead rows, at most 3) before
`closest` / `groups`.

## 4. Eval

- `scripts/eval/live.mjs` layout mode follows §2, so its `layout` line matches the window.
- `scripts/eval/run.mjs`: the displayed-position rule for `intrusion` and `title` counts the lead group first;
  new scenario `related` (one of the three words replaced by a word from a block on another page that contains
  one of the true words and that does not occur in the target's branch).
- Report `odd word identified` (share of `intrusion` / `related` searches where `oddWord` is the replaced word)
  under the scenario table.

## 5. Private log

`openedFromLikely` (boolean) and `nearFirst` (boolean). No text.

## 6. Tests and docs

Every rule above with a test that fails on 0.6.0 code: association and odd word (including ties, a term with no
hits, scopes changing N), lead group dedupe, surprise math and guards, both layouts, the non-weak layout
unchanged, arrival of the meaning section without reordering, AI fields, eval rules, log fields. README
(weak-search section, How the ranking was tested), CHANGELOG `[0.6.1]`.

## 7. After review and held-out validation (2026-12-01)

- Gemini 4 Carbon reviewed §1 and §2. Tested on the same per-query data: a smaller pseudocount (0.05),
  subtree-weighted buckets, page-collapsed association and a "drop-one run is not empty" gate named the wrong
  word in 71 %, 75 %, 55 % and 70 % of random wrong-word searches against 70 % for §1; `surprise` with `n` by marks
  separated the cases no better than `n` over the whole branch. §1 and §2 stand as written. The case "odd word's
  group is empty while another group has rows" did not occur in 88 weak searches; an empty group shows no lead.
- Accepted from the review: under a scope or a branch exclusion the buckets are cut down to nodes a result could
  be (inside `scopeNodes`, outside `excludedNodes`) before `assoc` is computed. Buckets walk up past the scope, and
  those ancestors must not count as meetings.
- Held-out validation (new seeds, new paraphrases; live in Roam, `scripts/eval/live.mjs`, top 10 % / MRR),
  0.6.0 → 0.6.1: random wrong word 15 / 0.119 → 41 / 0.247; related wrong word 14 / 0.070 → 33 / 0.148; title
  55 / 0.354 → 57 / 0.349; exact 92 / 0.696 → 92 / 0.693; gist unchanged; paraphrase 23.3 / 0.125 → 21.7 / 0.083.
- The surprise gate separates long paraphrases (4+ words, few near misses: 12 of 30 weak searches went near
  first) but not short ones (3 to 4 words: 12 of 16), because the best of many chance pair meetings scores as
  high as a real one. On short paraphrases the meaning rows therefore start at row 6. Known limit, kept.
