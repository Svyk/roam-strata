# How Strata works

This document gives the exact ranking, fallback, and matching rules behind Strata.

## Outline scoring and tie-breaks

Roam's built-in search matches each block on its own. Strata walks up from each matching block or page title and finds nodes that have every search term inside themselves or within `Levels` steps below them.

Each term scores `1000 / 10^mark`, where `mark` is how many levels below the result the nearest hit sits (`0` in the node itself, `1` in a child, `2` in a grandchild). Results are sorted by total points.

Equal points break in this order:

1. Match quality (a whole word beats a word start, which beats the inside of a word).
2. How rare the words are in the part of the graph searched (whole-number part of co-occurrence significance).
3. How often you open the node (frecency, with a 14-day half-life, kept in this browser only; never used by `strata_search` or pinned refreshes).
4. Finer rarity (fractional part of significance).
5. Newest edit time among the result and its evidence.
6. Newest node id.

A result is hidden when a result below it has more points (equal points both stay).

The order of siblings is not used: two words in children next to each other score the same as two words in children far apart. This was measured and left out because it did not help (see [testing.md](testing.md)).

Example for the search `pepper salt steak`:

1. One block `Salted pepper Steak` — marks `0, 0, 0` → **3000** points.
2. Block `Pepper Steak` with child `Add Salt to it.` — marks `0, 1, 0` → **2100** points.
3. Block `Chili and Lime salad` with children `Salt and pepper the dressing` and `Tastes good with:` (child `Steak`) — marks `1, 1, 2` → **210** points.

Each scored row shows a compact score glyph (one column per query term, one horizontal band per level from `0` to `Levels`, with a colored chip on the band of each term's mark) and its total points at the top right. Hovering shows a one-line breakdown. Pressing `Alt+S` or clicking the score opens the full breakdown inside the selected row (per-term points, depth, reference/page-link path, match quality, and the tie-break values that apply).

## Block references

When a block references another block (`((uid))`, embed, or alias), the referenced block counts as one level down. Words in the referenced block can meet words in the block that references it, even across pages. Evidence lines that came through a reference use `↗` instead of `↳`. Turn this off in Settings with **Follow block references**.

## Through page links

In a third fallback pass (after exact and word-form results, without altering either), a non-daily page with at least one child block and at most 50 linking blocks counts as one level below each block that links `[[Page]]`. Link-only results follow under `Through page links:`, with `⇢` on evidence reached through a page link (and extra preview mounts labeled `on a linked page`). Daily note pages (`Month Dth, YYYY`), empty pages, and high-fan-in hub pages (> 50 links) are never followed. Hidden branches, scopes, exclusions, and code-block skip apply as in the other passes. Turn this off in Settings with **Follow page links**.

## Other word forms, caching, and typo fixes

- **Other word forms**: a plain unquoted word of letters only is also searched by its stem (`searches` → `search`, `planning` → `plan`, `stopped` → `stop`; endings `ies`, `ing`, `ed`, `es`, `s`, `ly`, with a minimum stem length). Words ending in consonant + `ies`/`ied` with a 4-letter stem or consonant + `y` with 5+ letters use a pattern stem matching both `-y` and `-ie` (`studies`, `studied`, `study` → `stud(?:y|ie)`; `copies` stays as typed). Results for the exact words come first. Results that need a stem follow under `Other word forms:`, and the status line shows `12 results · 5 by word form`. Quoted words, phrases, page terms and excluded words are never stemmed. Turn it off with **Match other word forms**.
- **Narrowing cache**: a longer word narrows the cached results of a shorter one you already typed, so typing on is cheap.
- **Auto-fix and did you mean**: when an unquoted word of 4 or more letters matches nothing anywhere in the graph (including word forms) and the closest word in the graph is 1 edit away, Strata automatically re-runs the search with the fix applied while leaving the input unchanged. The status line shows `Showing results for ezetimibe · search "ezetimbe" as typed`; click that link or press `Shift+Tab` to search as typed until the input changes, or press `Tab` to write the fix into the input. Multiple 1-edit typos are fixed together; recent and pinned searches always record what you typed. Suggestions 2 edits away and unresolved `[[Page]]` links stay as offers (`no "ezetmbe" · did you mean ezetimibe?`) that `Tab` or a click applies.

## Near misses and weak-match groups

When a search with 3 or more included terms is weak (no exact, word-form, or page-link results, or the best across all three passes scores below 50 points) and every term has at least one hit, Strata scores each term's mean pairwise association `ln((|bucket_i ∩ bucket_j| + 0.5) / (|bucket_i| · |bucket_j| / N + 0.5))` over the exact-pass buckets (with `N` scoped when `in:` scopes are present, and excluding filtered branches). When one term has the uniquely lowest score (no tie, and no term with zero hits), Strata promotes up to 3 top results of the drop-one search without that word as a lead group under `Likely without "sauna":` (with the dropped word struck through like group headings), using the same scopes, exclusions, hidden branches, time window, and passes. Those lead rows are removed from the near-miss rows and per-word groups that follow. Strong searches skip this computation completely.

After any lead group, when a 3+ term search has no exact, word-form, or page-link results (and at most one missing term), Strata shows the remaining closest blocks missing one word, merged across all drop-one runs by points (`No block gathers all N words. Closest, each missing one:`, or the missing-word sentence when one term appears nowhere; status line `0 results · N close`; each row tagged `without <word>`). If two or more terms appear nowhere, nothing is shown.

When exact, word-form, or page-link results do exist for a 3+ term search but the best across all three passes scores below 50 points, Strata shows any lead group first, then the result rows, then one group per included term: `Without "sauna":` (with the dropped word struck through) followed by up to 5 remaining results of the same search without that term (keeping scopes, exclusions, hidden branches, word forms, page links, time filters, and normal ranking). Nodes already shown earlier in the list (including exact results and lead rows) are skipped, empty groups are omitted, and the group whose top result has the most points comes first. The status line shows `2 results · 3 groups`. **Show 50 more** pages exact, word-form, and page-link results first; groups are built once and are not paged further.

## By meaning

600 ms after typing settles in the open search window (never during pinned background refreshes), Strata calls Roam's `roamAlphaAPI.data.async.semanticSearch` (`k = 25`) with the query's plain words and phrases (stripping `[[...]]` brackets and omitting scopes, exclusions, and time tokens). Newer input or closing the window cancels the call.

Placement follows the weak-search gate (no Strata rows — zero results or near-miss/closest-only — or best Strata result `< 50` points across exact, word-forms, and page-link parts together):

- **Non-weak searches**: `By meaning:` is inserted after the first 10 Strata rows (or after all Strata rows when fewer) with up to 10 rows initially and **Show more by meaning** for the rest of the 25, while Strata rows 11+ follow below.
- **Weak searches**: Strata computes `searchSurprise` = the largest `surprise(row) = -Σ ln(1 - (1 - p_i)^n)` over the first 3 near-side rows (lead group, then closest rows or weak results and per-word groups), where `n = count(node, Levels)` counts the row and its real-child descendants within `Levels`.
  - When `searchSurprise >= 10` (`nearFirst`): near-side rows 1 to 5 stay at the top, followed by `By meaning:` with up to 5 rows initially and **Show more by meaning**, then the rest of the near side. Headings stay with the first row of their block; a block split by `By meaning:` does not repeat its heading.
  - Otherwise (`searchSurprise < 10`): `By meaning:` with up to 5 rows initially and **Show more by meaning** is inserted at the top, followed by the whole near side.
- **By meaning off, unavailable, or empty**: the near side alone, lead group first.

Arrival never reorders the near side and never moves the current selection or view (if a row below the insertion point is selected, it stays selected and stays in view). Chunk hits use the first uid of `topUids`; hits already shown above the insertion point are skipped; and scopes, exclusions, hidden branches, time windows, and code-block skip filter the section with the same rules as the rest of the search.

Meaning rows are marked `≈` and carry no points. Path, preview, reveal, copy, frecency, and query-word highlights (where query words appear) work just like other rows. The status line updates to `12 results · 6 by meaning` when results arrive, or shows a muted `by meaning: off` note once per window when Roam semantic search is unavailable (disabled, signed out, or throws). Turn this off in Settings with **Search by meaning**. Pinned refreshes ignore this section, and the private search log records `meaningCount`, `openedFromMeaning`, `openedFromLikely`, and `nearFirst` (still no text).
