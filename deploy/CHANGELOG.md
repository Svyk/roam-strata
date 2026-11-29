# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-11-28

### Added

- Query parser with quoted phrases, `-exclude` terms, stop-word filtering, and term limits.
- Outline-distance ranking engine with page pruning, exclusion, hidden-parent pruning, and integer scoring.
- Roam data adapter using `fast.q` and `pull_many`, with index caching (60 s within an open window), term caching (30 s), stale-index rebuild, ghost-row filtering, cache cleanup on close and after standalone AI calls, and search cancellation.
- Native `<dialog>` search window (`Strata: Search across blocks`) with keyboard navigation, multi-term row snippets, emphasis-marker stripping, evidence lines, paging, host color sampling, and a read-only preview pane.
- Settings tab (`Levels`, `Search code blocks`, `Preview`).
- Read-only `strata_search` AI tool published on `window.RoamExtensionTools["roam-strata"]`, returning `missing` terms alongside ranked results.
- Runtime version flag (`window.__ROAM_STRATA_VERSION`) and full cleanup on close and unload.
