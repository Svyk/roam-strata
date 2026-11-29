# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
