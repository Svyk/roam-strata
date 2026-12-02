# Strata v0.6 spec: by meaning

Adds to `docs/spec-v0.5.md`. Version `0.6.0`.

## Evidence (Readwisenotes, live in Roam Desktop, 2026-12-01)

- Gist queries made of words that appear in the note (47): Strata top 10 57 %, Roam semantic search alone 40 %,
  Strata re-ranked by semantic hits 55 %. Exact queries (100): Strata 94 %, semantic 75 %, re-ranked 94 % with
  MRR 0.749 → 0.687. Re-ranking Strata by semantic hits is rejected.
- Paraphrase queries (40 notes, a model wrote 3–5 word half-remembered descriptions reusing at most one word of
  the note): Strata top 10 3 % (25 of 40 had no exact result), semantic alone 72 % (MRR 0.448), **Strata's first
  10 rows then semantic hits 70 % (MRR 0.401)**, exact searches unchanged by construction.
- `roamAlphaAPI.data.async.semanticSearch({ "search-str", k })` took about 0.9 s and returned 17–24 hits
  (`{type, uid, topUids}`), ranked, no scores. It needs embeddings enabled and a signed-in user and throws
  otherwise; check `roamAlphaAPI.data.semanticSearchEnabled` (observed live as a non-boolean object: treat any
  truthy value as enabled, and still try/catch the call).

## 1. "By meaning" section

- After a window search settles (no input for 600 ms, and not for `uidsOnly` refreshes), Strata calls
  `semanticSearch` with the query's plain words and phrases (no ref brackets, scopes, exclusions, dates),
  `k = 25`, cancellable by the next input or close. Calls are made only while the window is open.
- Hits become rows in a section `By meaning:` placed after the first 10 Strata rows (or after all Strata rows
  when there are fewer). It never moves Strata rows down past position 10: rows 11+ (exact, word forms, page links,
  groups) follow the section. A hit's row is its block (or page) with its path, like any
  result; hits already shown above are skipped; hits removed by scopes, exclusions, hidden branches, time
  windows or code-block skip are dropped. At most 10 rows; `Show more by meaning` loads the rest of the 25.
- Rows are marked `≈` and have no points; the preview, reveal and copy work as for other rows; highlights use
  the query words where they occur (often none).
- Status line: `12 results · 6 by meaning` (the semantic count appears when it arrives).
- When semantic search is unavailable (disabled, signed out, throws): no section, one muted status note
  `by meaning: off` the first time per window.
- Setting **Search by meaning** (default on). Pinned refreshes and the private log ignore this section except
  `log.openedFromMeaning`.

### §1.1 amendment after live eval

Live evaluation of `scripts/eval/live.mjs` inside Roam on the user's graph (40 paraphrase queries, 60 exact-word
queries) compared placement layouts per query:

| layout | paraphrase S@10 / MRR | exact S@10 / MRR |
|---|---|---|
| Strata only | 3 % / 0.025 | 88 % / 0.594 |
| meaning after row 10 | 28 % / 0.141 | 88 % / 0.593 |
| meaning after row 3 | 35 % / 0.152 | 80 % / 0.584 |
| **weak → meaning first, else after row 10** | **33 % / 0.187** | **88 % / 0.585** |

A search is **weak** when it has no Strata rows (zero results, or near-miss/closest-only) or its best Strata
result has `points < 50` (the v0.4 `WEAK_POINTS` gate across exact, word-forms, and page-link parts together; this
held for 50 % of paraphrase queries and 3 % of exact ones).

- For a weak search, the `By meaning:` section is inserted at the top of the list — before the Strata rows,
  before any near-miss/closest heading and weak groups (with no Strata rows shown above it, none are skipped from
  `By meaning:`).
- Otherwise (best Strata result `points >= 50`), it is inserted after row 10 (or after all Strata rows when
  fewer) as in §1.
- Everything else is unchanged: arrival does not move the user's selection or view; if the user has already moved
  the selection (or any row below the insertion point is selected) when it arrives, keep that row selected and
  keep it in view.
- `scripts/eval/live.mjs` layout mode follows the same rule so its `layout` line matches the window.

## 2. AI tool

`strata_search` gains an optional parameter `by_meaning` (boolean, default false; costs one network call) and
then returns `meaning: [{ uid, type, page, path, text }]`.

## 3. Eval

Add a `paraphrase` scenario that reads a JSON file of `{ targetUid, query }` (written outside the repo; the
generator needs a model, so it is not part of the harness) and, when run inside Roam over CDP
(`scripts/eval/live.mjs`), scores Strata, semantic and the section layout. Never commit graph text.

## 4. Tests and docs

As usual.

## 5. Notes for the implementer

- The section arrives asynchronously (about 0.9 s); render the Strata rows first, then insert the section without
  moving the selection or the scroll position of what the user is looking at. A newer input cancels it.
- Map hit uids to node ids with the existing `uidsToIds`; pull view models with the existing batch pull. Filtering
  by scopes, exclusions, hidden branches, time windows and code skip uses the same sets the search built.
- `topUids` lists several blocks for a `chunk` hit; use the first uid as the row, and skip the rest.
- Never send scope tokens, `[[...]]` brackets, `-` exclusions or time tokens to the semantic search.
- The private log (v0.4 §5) gains `meaningCount` and `openedFromMeaning`; still no text.
