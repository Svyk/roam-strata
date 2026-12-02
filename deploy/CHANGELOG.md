# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
