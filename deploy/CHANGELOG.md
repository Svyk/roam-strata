# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.0] - 2026-12-02

### Added

- Score model (`src/score.js`, `buildScoreModel`, `formatPoints`, `formatScoreSummary`, `formatScoreDetail`, `glyphMetrics`) wired into `buildViewModels` (`src/search.js`): every scored row carries `score` with `points`, per-term `{ index, label, mark, points, quality, via }` aligned to full query order (including dropped-term lead-group, closest, and weak-group rows where the dropped term has `mark: null`), tie-break counts/values (`ties`), and `wordForm`; By meaning rows carry `score: null`. Ranking, sections, and `strata_search` output are unchanged from 0.6.1.
- Score glyph and points (`.strata-score`, `.strata-score-glyph`, `.strata-score-points`) at the top right of every scored row, showing solid term-colored chips (`--strata-t0` … `--strata-t7`) by query column and outline depth band, right-aligned tabular points (`min-width: 5ch`) so glyphs line up across rows, adaptive band pitch and chip height (4/3 px for Levels 2–5, 3/2 px for Levels 6–7, 2/2 px for Levels 8, keeping glyph height ≤ 24 px with aligned band lines and `data-band`), and matching `title` / `aria-label` summary text.
- Expandable score breakdown (`.strata-score-detail`) inside the selected row after its evidence lines, toggled by `Alt+S` (`code === "KeyS"` with `altKey`) or by clicking `.strata-score` (which selects the row and toggles detail without opening the result). Scrolls the row into view (`block: "nearest"`) after attaching the detail on keyboard selection or when detail mode is turned on (leaving mouse hover non-scrolling). Shows per-term points, depth, reference/page-link path, match quality, word-form note, capped `14ch` ellipsis labels with full `title`, and applicable tie-breaks in ranking order.
- Setting **Show scores** (`show-scores`, switch, default on). Turning it off hides `.strata-score`, suppresses `.strata-score-detail`, and disables `Alt+S`.
- Detailed rules and benchmark history split into `docs/how-it-works.md` and `docs/testing.md`.

### Changed

- Rewrote `README.md` for Roam Depot readers with clear onboarding sections, absolute GitHub raw image URLs, Roam Depot + developer install instructions, `Alt+S` and **Show scores** documentation, a Privacy section, concise testing highlights, Credit to Alexander Rink, and a **Not yet** note on Roam's phone layout lacking a Command Palette.
- Sibling distance leaves the README's **Not yet** list: it was simulated on a real graph and did not improve ranking (numbers in `docs/testing.md`).

## [0.6.1] - 2026-12-01

### Added

- Under a scope or a branch exclusion the likely-odd-word association counts only nodes a result could be.
- Likely odd word detector (`src/engine.js`, `src/search.js`): on weak searches (no exact/forms/link results, or best `< 50` points) with 3 or more included terms that all have at least one hit, reuses `rank`'s exact-pass buckets to score mean pairwise association `ln((|bucket_i ∩ bucket_j| + 0.5) / (|bucket_i| · |bucket_j| / N + 0.5))` (with scoped `N` when scopes are present) and names the term with the uniquely lowest score as `oddWord: { index, term }` (or `null` on ties or missing terms). Promotes up to 3 top results of the drop-one run without the odd word as a lead group (`likely: true`, `without`, heading `Likely without "<word>":` with the word struck through) and removes those rows from the near-miss rows and groups that follow. Strong searches skip this computation.
- Surprise gate for weak-search layout (`NEAR_FIRST_SURPRISE = 10`): computes `surprise(row) = -Σ ln(1 - (1 - p_i)^n)` over the terms each row has (using the existing `count(node, Levels)` memo and v0.3 §5.2 guards) across the first 3 near-side rows (`searchSurprise`, `nearFirst = searchSurprise >= 10`).
- `strata_search` AI tool returns `odd_word` (string or `null`) and `likely` (up to 3 lead rows) before `closest` / `groups` on weak searches.
- Private search log gains `openedFromLikely` and `nearFirst` booleans (and `shareOpenedFromLikely` / `shareNearFirst` in summary output; still no text).
- Eval harness (`scripts/eval/run.mjs`) adds the `related` scenario (a word replaced by a word from a block on another page containing one of the true words and absent from the target's branch), counts the lead group first for `intrusion`/`related`/`title`, and reports `odd word identified` under the scenario table.

### Changed

- Weak-search `By meaning:` layout: shows 5 meaning rows initially (with **Show more by meaning**) instead of 10, placed after near-side rows 1–5 when `nearFirst` (skipping top-5 near-side hits; split blocks do not repeat their heading) or at the top otherwise. By meaning off/unavailable/empty shows the near side alone with the lead group first. Arrival still preserves selection and scroll without reordering the near side. Non-weak search layout is unchanged (10 Strata rows, then 10 meaning rows, then the rest).
- `scripts/eval/live.mjs` layout mode mirrors the §2 weak-search layout (lead group first on the near side, 5+5+rest when `nearFirst`, 5+near otherwise, 10+10+rest on strong searches).

## [0.6.0] - 2026-12-01

### Added

- `By meaning:` section (v0.6): 600 ms after typing settles in the open search window (never for `uidsOnly` pinned refreshes), Strata queries `roamAlphaAPI.data.async.semanticSearch` (`k = 25`) with the query's plain words and phrases (stripping `[[...]]` brackets and never sending scopes, exclusions, or time tokens). Results arrive asynchronously without moving selection or scroll position (if a row below the insertion point is selected, it stays selected and stays in view). On a weak search — no Strata rows (zero results or near-miss/closest-only), or best Strata result `points < 50` across exact, word-forms, and page-link parts together — `By meaning:` is inserted at the top of the list (before Strata rows, any near-miss/closest heading, and weak groups, skipping no Strata rows above it); otherwise it is inserted after the first 10 Strata rows (or after all Strata rows when fewer), with Strata rows 11+ (exact, word forms, page links, groups) following below. Chunk hits use the first uid of `topUids`; hits already shown above are skipped; and scopes, exclusions, hidden branches, time windows, and code-block skip apply via the search's existing sets. Shows up to 10 rows with **Show more by meaning** for the rest of the 25, marks rows `≈` with no points, updates the status line with `· N by meaning`, and notes `by meaning: off` once per window when semantic search is unavailable (disabled, signed out, or throws; any truthy `roamAlphaAPI.data.semanticSearchEnabled` is treated as enabled and calls are try/caught).
- Setting **Search by meaning** (`search-by-meaning`, switch, default on).
- Private search log gains `meaningCount`, `openedFromMeaning`, and `shareOpenedFromMeaning` in summary output (still no query text, uids, or titles).
- `strata_search` AI tool gains optional `by_meaning` (boolean, default `false`) returning `meaning: [{ uid, type, page, path, text }]`.
- Live paraphrase evaluation script `scripts/eval/live.mjs` over CDP (injects built `extension.js` from a Blob URL with `__test: true` hook `window.__STRATA_TEST__`, scores Strata rows, semantic only, and the displayed layout matching the weak-first / else-after-10 rule with subtree-within-4-levels matching, unloads and restores replaced globals, prints only metrics) plus offline `--scenarios paraphrase --paraphrase <file>` support in `scripts/eval/run.mjs`.

## [0.5.0] - 2026-12-01

### Added

- Through page links (third fallback pass): non-daily pages with at least one child block and at most `LINK_FAN_IN = 50` linking blocks count as one level below each block that links `[[Page]]`. Link-only results follow exact and word-form results under `Through page links:` without altering exact or word-form rankings; evidence reached through a page link uses `⇢` (and preview extra mounts use `on a linked page`). Hidden branches, scopes, exclusions, and code-block skip apply as in the other passes.
- Setting **Follow page links** (`follow-page-links`, switch, default on). Page-ref edges (`[:find ?r ?p :where [?r :block/refs ?p] [?p :node/title]]`) are fetched once per index build and cached with the index.
- Time filters: `after:YYYY[-MM[-DD]]` (inclusive), `before:YYYY[-MM[-DD]]` (exclusive), `during:YYYY[-MM[-DD]]`, and relative `last:Nd` / `last:Nw` / `last:Nm` in the browser's local time zone. A result passes when the newest edit/create time among the result and its evidence is inside the window, or when its page is a Roam daily note (`Month Dth, YYYY`) whose date is inside the window. Applied to every pass, near misses, and weak-match groups; status line shows the window muted (`Nov 2026`, `last 30 days`) and bad dates are ignored and listed.
- `strata_search` returns `via_page_link: true` on link-only results and page-link evidence, `link_total`, and `window: { from, to }` when a time filter is active.
- Eval harness (`scripts/eval/run.mjs`) adds page-link support to `createSnapshotAdapter` and adds `link` and `gist-date` scenarios to `--scenarios`.

### Changed

- Zero-result near misses and weak-match groups (< 50 points) now consider all three passes (exact, word forms, and through page links).

## [0.4.1] - 2026-12-01

### Fixed

- Auto-apply and did-you-mean now run only for words with zero raw hits anywhere in the graph (before scopes, exclusions, hidden branches, code-block skip, and word-form hits). Words missing only because of filtering (such as `statin in:[[Peter Attia]]`) keep the v0.3 `"No \"x\" inside the scope."` message and get no `corrected` entry or suggestion.
- Standalone typo searches (including `strata_search`) now retain the word-count map for 60 s after the last standalone use via a single eviction timer (reset on each use, cleared by `clearAllCaches` and unload), avoiding a ~3 s rebuild on consecutive AI-tool calls while keeping the existing window-lifetime rule when the search window is open.

## [0.4.0] - 2026-12-01

### Added

- Auto-apply 1-edit typo fixes: when an unquoted word of 4+ letters is effectively missing and its closest did-you-mean word is 1 edit away, the window re-runs with the fix applied (leaving the input unchanged) and shows `Showing results for <word> · search "<typed>" as typed`. Clicking that link or pressing `Shift+Tab` reverts to the as-typed search until the input changes; `Tab` writes the fix into the input. Multiple 1-edit typos are applied together; recent and pinned queries record what was typed.
- `strata_search` and `session.search` accept `autocorrect` (default `true`) and return `corrected: { typed: word }` alongside results for the corrected query.
- Weak-match groups: for 3+ term searches where exact or word-form results exist (`total > 0`) and the best scores below 50 points (`WEAK_POINTS = 50`), one group per term (`Without "<word>":` with the dropped word struck through) shows up to 5 deduped results after the exact results, ordered by each group's top points. Groups respect scopes, exclusions, hidden branches, word forms, and the normal comparator; `loadMore` pages exact results first; pinned refreshes (`uidsOnly`) ignore groups. Zero-result 3+ term searches keep the v0.3.1 merged near-miss list (`closest`).
- `-ies`/`-ied`/`-y` pattern stems: plain words ending in consonant + `ies`/`ied` with a 4-letter stem or consonant + `y` with 5+ letters produce a safe internal pattern stem (`studies`, `studied`, `study` → `stud(?:y|ie)`) supported across scanning, narrowing, match quality, row/preview highlighting, reveal flash, and the eval snapshot adapter.
- Recall scenarios in `scripts/eval/run.mjs`: `--scenarios precise,gist,form,typo,intrusion,title [--queries 200] [--seed 3]` reports S@1, S@10, MRR and median latency per scenario with deterministic seeded generators.
- Opt-in private search log: setting **Keep a private search log** (`search-log`, default off) appends debounced counts-and-booleans-only entries (no query text, uids, or titles; cap 2,000) to `localStorage` `strata:log:<graph>`, with `rephrased` detection within 60 s and Command Palette actions **Strata: Copy search stats** and **Strata: Clear search log**.

### Changed

- `strata_search` returns `groups: [{ without, results }]` on weak non-zero 3+ term searches (best `< 50` points) and retains `closest` on zero-result searches; the status line shows `N results · M groups` for weak matches and `0 results · N close` for zero-result near misses.
- Distance-2 word suggestions and unresolved `[[Page]]` suggestions keep the existing offer/`Tab` behavior.

## [0.3.1] - 2026-12-01

### Added

- Other word forms: an unquoted plain word is also searched by its stem (`searches` → `search`). Exact results come first; results that need a stem follow under `Other word forms:` and the status line shows `N results · M by word form`. A stemmed word costs one graph scan, and the exact word's hits are filtered out of it. Quoted words, phrases, page terms and excluded words are never stemmed.
- Setting **Match other word forms** (default on). Off restores the v0.3.0 results.
- `strata_search` marks forms-only results with `word_form: true` and returns `form_total`; `total` counts both parts.
- Search responses carry `exactTotal` and `formTotal`; forms-only results carry `wordForm` and the `terms` they matched.

### Changed

- A word whose exact form has no hits but whose stem does is not reported as missing and gets no did-you-mean suggestion.

## [0.3.0] - 2026-12-01

### Added

- Page terms: `[[Page]]`, `#[[Page]]` and `#tag` rank by outline distance like words; they hit the page and every block that references it.
- Branch filters: `-[[Page]]` drops the page, its blocks, the blocks that reference it and everything under them; `in:[[Page]]` keeps only results inside those branches. Results are filtered as well as hits, so a parent outside a scope never becomes a result.
- Hidden branches setting: titles that stay out of every search unless the search names them; the status line shows what was hidden.
- Ranking tie-breaks inside a points tier: match quality, co-occurrence rarity (how unlikely it is that the words meet there by chance), frecency, newest evidence edit, then node id.
- Narrowing as you type: a longer word filters the cached strings of a shorter one instead of scanning the graph again, with a 150,000-row cache budget.
- Known-item evaluation harness in `scripts/eval/` (CDP export, seeded queries, MRR and success@k per ranking order).
- Recent and pinned searches: with the input empty the window lists pinned searches, then the last 8 recent ones; `Alt+P` pins or unpins; pinned rows refresh in the background and show `N new`; pins sync through the `saved-searches` setting and turn off when settings cannot be written.
- Reveal on open: opening a result in the main window unfolds the collapsed blocks that hold the findings, scrolls to the first one and flashes each word in its color for 3 seconds; evidence-line open flashes without unfolding. New setting **Unfold to show findings**.
- Did you mean: a missing word or page gets a suggestion in the status line; `Tab` or a click replaces the suggested words and searches again.
- Status line shows `[[Page]]` and `#tag` terms in their colors as typed, `in [[Page]]` scopes, `-[[Page]]` exclusions, `hidden: A, B`, and `No page named "…"` for an unknown scope.
- Opens (result, sidebar, copied reference, evidence line) feed a per-browser frecency score that breaks ranking ties; search now passes the Hidden branches setting.
- Hint line mentions `⌥P pin` and `[[page]]` / `in:[[page]]`.

### Changed

- The preview removes only its own highlights (`strata-t*`, `strata-current`), so the reveal flash is not cleared by it.
- Search sessions gained `uidsOnly` (ids of the top results, for the pinned refresh), `revealPlan` and `expandBlocks`.

## [0.2.0] - 2026-11-28

### Added

- Per-word highlight colors (up to 8 words) in result rows, evidence lines, the status-line legend, and the preview pane.
- Preview highlighting through the CSS Custom Highlight API (`CSS.highlights`), with automatic updates on DOM changes and full cleanup on unmount and close.
- Finding counter (`2 / 7`), automatic scroll to the first finding, and `Alt+ArrowDown` / `Alt+ArrowUp` to jump between preview findings.
- Extra evidence mounts below the preview (up to 2) when a search word is hidden inside a collapsed child or referenced block.
- Block references counted as one level down during ranking, with `↗` on reference evidence lines and a `Follow block references` setting (default on).
- Near misses for searches with 3 or more words when no block gathers them all, showing the closest blocks and which word each is missing.
- `via_reference` on evidence entries and `closest` (when `total` is 0) in the `strata_search` AI tool output.

### Changed

- Result lines now use span marks (instead of `<mark>`), wrap up to two lines, and double their snippet character budget.
- Ranking runs over the full block-reference graph without page pruning, including graph-aware hidden-result pruning.

## [0.1.0] - 2026-11-28

### Added

- Query parser with quoted phrases, `-exclude` terms, stop-word filtering, and term limits.
- Outline-distance ranking engine with page pruning, exclusion, hidden-parent pruning, and integer scoring.
- Roam data adapter using `fast.q` and `pull_many`, with index caching (60 s within an open window), term caching (30 s), stale-index rebuild, ghost-row filtering, cache cleanup on close and after standalone AI calls, and search cancellation.
- Native `<dialog>` search window (`Strata: Search across blocks`) with keyboard navigation, multi-term row snippets, emphasis-marker stripping, evidence lines, paging, host color sampling, and a read-only preview pane.
- Settings tab (`Levels`, `Search code blocks`, `Preview`).
- Read-only `strata_search` AI tool published on `window.RoamExtensionTools["roam-strata"]`, returning `missing` terms alongside ranked results.
- Runtime version flag (`window.__ROAM_STRATA_VERSION`) and full cleanup on close and unload.
