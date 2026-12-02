# Strata v0.4 spec: recall repairs

Adds to `docs/spec-v0.3.md` and `docs/spec-v0.3.1.md`. Version `0.4.0`. Goal: more of the ways people
misremember a note still find it, measured by the recall simulations below, with no cost to exact searches.

## Evidence (Readwisenotes, 249k nodes, 2026-12-01; known-item queries of 3 rare words)

| Scenario | Top 10 now | Simulated with v0.4 |
|---|---|---|
| exact words | 94–95 % | unchanged (gate below never fires on 96 % of them) |
| one typo | 56 % (81 % after Tab) | ≈ 81 % with no keypress (§1) |
| one confidently wrong word | 9 % in exact results, 27 % with today's zero-result near misses | ≈ 45 % (§2) |
| one word in another form | 84 % | small gain from `-ies`/`-y` (§3) |

- Typos: of 231 suggestions for a missing typo'd word, all were 1 edit away and 93.5 % were the right word.
- Wrong word: the best exact result scored < 50 points in 58 % of wrong-word searches and in 4 % of exact ones
  (median 6.6 vs 1,101). An "odd word out" detector based on co-occurrence lift was simulated and rejected:
  it named the right word only 50–77 % of the time and flagged 12–35 % of clean searches.

## 1. Auto-apply clear typo fixes

- After a search, when an unquoted word of 4+ letters is effectively missing (v0.3.1 §7.4) and its
  did-you-mean suggestion is exactly 1 edit away (`osaDistance === 1`), the window re-runs the search with the
  word replaced and shows those results. The input text is not changed.
- Status line: `Showing results for ezetimibe` (the replaced words in their colors) followed by a muted
  `· search "ezetimbe" as typed` link. Clicking it, or `Shift+Tab`, re-runs the original query with auto-fix off
  until the input changes. `Tab` writes the corrected words into the input (as today).
- Suggestions 2 edits away keep today's behavior (offer, `Tab` applies).
- Several missing words: all 1-edit suggestions are applied together.
- `strata_search`: applies the same rule and returns `corrected: { typed: word }`; results are for the
  corrected query. An option `autocorrect` (default true) on `session.search`/the tool turns it off.
- Did-you-mean needs the word map (built lazily, about 2 s once). Auto-apply waits for it, like today's offer;
  the first response is shown at once and replaced when the corrected search completes (cancellable as usual).
- A recent/pinned query records what was typed, not the correction.

## 2. Weak-match groups (replaces zero-result near misses)

- A search with 3+ included terms is **weak** when it has no exact results or its best exact result has
  `points < 50` (`WEAK_POINTS = 50`).
- For a weak search, after the exact results (if any) the list shows one group per included term:
  `Without "sauna":` followed by the top 5 results of the same search with that term dropped (same scopes,
  exclusions, hidden branches, word forms; ranked by the normal comparator). A node already shown earlier in
  the list is skipped; a group with no rows is not shown. Group order: the group whose top result has the most
  points first.
- If exactly one term appears nowhere (v0.2 rule), only that term's group is shown, with up to 25 rows.
  If two or more terms appear nowhere, no groups.
- Heading before the first group: `One word may be off. Each without one word:` (or the v0.3 missing-word
  sentence when a term appears nowhere). Status line: `0 results · 3 groups` / `2 results · 3 groups`.
- Rows in a group carry `without` (as near misses do) and keep full-length `terms` so colors stay aligned;
  the dropped word is shown struck through in that group's heading.
- `loadMore` pages exact results first; groups are only built once and are not paged further.
- `strata_search`: weak searches return `groups: [{ without, results }]` (5 per group, the 25-row rule
  above); `closest` is removed from the output (documented as a breaking change in the CHANGELOG and README).
- Pinned refresh (`uidsOnly`) ignores groups.

### §2.1 amendment after live eval

Live evaluation on the 249k-node graph (200 queries per scenario) showed that when a search has zero exact (and
v0.3.1 forms) results, the v0.3.1 merged near-miss list ranks the target higher than per-word groups (`title`
regressed 68.5 % → 65.0 % S@10 and `intrusion` MRR regressed 0.146 → 0.133 under groups for zero-result queries,
while `intrusion` S@10 rose 27.5 % → 32.5 % from weak exact-result queries). Groups help only when some exact
(or forms) results exist but are weak:

1. **Zero exact and forms results (`total === 0`)**: restore the v0.3.1 near-miss behavior for 3+ included terms
   with at most one missing term — all drop-one runs merged by points via `mergeNearMissRuns` (including the
   one-missing-term rule), heading `No block gathers all N words. Closest, each missing one:` (or the v0.3
   missing-word sentence when one term appears nowhere), status line `0 results · N close`, rows tagged with
   `without`, and `strata_search` returning `closest` (`[]` when none). `weak` is `false` and `groups` is not
   built.
2. **Weak exact or forms results (`total > 0` and best `points < 50`)**: show the per-word groups after the exact
   (and forms) results as specified in §2 (`One word may be off. Each without one word:`, `Without "<word>":` with
   the dropped word struck through, up to 5 deduped rows per group ordered by top points, status `N results · M
   groups`, `strata_search` returning `groups: [{ without, results }]`). `closest` is omitted when `total > 0`.
3. **AI tool compatibility**: `closest` stays on zero-result `strata_search` responses and `groups` is added on
   weak non-zero responses; there is no breaking removal of `closest`.

## 3. `-ies` / `-y` word forms

- In the word-forms pass (v0.3.1), a plain word ending in consonant + `ies`/`ied` whose stem would have exactly
  4 letters, or ending in consonant + `y` with 5+ letters, gets a **pattern stem**: `stem + (?:y|ie)`
  (`studies`, `studied`, `study` → `stud(?:y|ie)`; `copies` stays as is, stem too short).
- Pattern stems are scanned with the regex directly (the input is built from escaped text plus the fixed
  group, never from user regex). Narrowing, quality, highlighting (rows and preview) and the reveal flash
  treat a pattern needle as that regex, case-insensitive. Everything else about the forms pass is unchanged.
- Snapshot adapter and eval support the same pattern terms.

## 4. Recall scenarios in the eval harness

`scripts/eval/run.mjs --scenarios precise,gist,form,typo,intrusion,title [--queries 200] [--seed 3]` reports
top 1, top 10 and MRR per scenario for the current code (and `--compare <git-ref>` is out of scope):

- precise: today's known-item queries (3 rare words).
- gist: 3 words each with df between 0.1 % and 5 % of nodes.
- form: one word replaced by another form (plural/singular, `-ing`/`-ed`/base, `-y`/`-ies`).
- typo: one word of 5+ letters with one random edit (delete, swap adjacent, insert vowel, substitute);
  the search uses auto-apply, so the metric is what the user sees without pressing anything.
- intrusion: one of the 3 words replaced by a word from an unrelated block; a hit inside a weak group counts
  at its displayed position (exact rows first, then groups in display order).
- title: 2 words plus one word of 4+ letters from the target's page title; the page or the target counts.
Scenario generators are deterministic (seeded) and unit-tested on the synthetic fixture.

## 5. Private search log (opt-in)

- Setting **Keep a private search log** (`search-log`, switch, default off). When on, each finished search
  (debounced: the last one before the user opens, copies, closes or waits 3 s) appends one entry to
  `localStorage` `strata:log:<graph>` (try/catch, at most 2,000 entries, oldest dropped):
  `{ at, words, phrases, refs, scopes, excludes, total, exactTotal, formTotal, weak, corrected, opened,
  openedRank, sidebar, copied, rephrased }` — counts and booleans only. **No query text, no uids, no titles.**
  `rephrased` = the next search within 60 s shares a word with this one and nothing was opened in between.
- Command **Strata: Copy search stats** copies a JSON summary (entries, share with ≥ 1 result, share opened,
  opened-rank histogram 1/2–3/4–10/11+, share rephrased, share corrected, share weak, share opened from a
  group) plus the raw entries, so they can be analysed later. Command **Strata: Clear search log** empties it.
- Turning the setting off stops logging; it does not delete the log.

## 6. Tests and docs

Tests for every rule above (auto-apply criteria and revert, distance-2 unchanged, AI `corrected`; weak gate,
group building, dedupe, ordering, one-missing-term rule, AI `groups`; pattern stems end to end including
highlight; scenario generators; log entry shape, debounce, cap, no text). README (Query syntax, keys,
settings, AI tool, How the ranking was tested), CHANGELOG `[0.4.0]`. `npm run check` green.

## §7 v0.4.1 amendments

Live stress testing on the 250k-block graph (75 AI-tool calls + UI stress) surfaced two defects, both fixed
for `0.4.1`:

1. **No typo correction or did-you-mean for filtered-out words.** Auto-apply and the did-you-mean offer now
   trigger only for words whose raw hits are zero everywhere in the graph — before scopes, branch exclusions,
   hidden branches, and the code-block skip, and with no word-form hits (`includeHits[i].length === 0 &&
   formHits[i].length === 0`). Words that exist in the graph but are missing only because of filtering keep
   the v0.3 `"No \"x\" inside the scope."` / `"No \"x\" outside the excluded branches."` message, never build
   the word-count map, and receive no `corrected` entry or suggestion. Unresolved `[[Page]]` refs and genuine
   unscoped typos keep their existing behavior.
2. **60 s standalone word-count retention.** Standalone calls (such as `strata_search`) no longer discard the
   word-count map immediately in `finally`. Instead, the map is kept for 60 s (`DEFAULT_WORD_COUNTS_TTL_MS =
   60_000`) after the last standalone use via a single eviction timer (reset on each standalone word-map use,
   not extended by non-typo calls, cleared immediately by `clearAllCaches` and extension unload, and unref'd
   in Node). While a Strata window is open, the existing window-lifetime rule is unchanged (no eviction timer;
   closing the window clears the map).
