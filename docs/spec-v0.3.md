# Strata v0.3 spec

Adds to `docs/spec-v0.1.md` and `docs/spec-v0.2.md`. Where they differ, this file wins. Version `0.3.0`.

Agreed between the host (Claude Opus 5.5) and Gemini 4 Neon on 2026-12-01: the proposal plus every change
in Neon's review was accepted. Rink's points stay the first sort key; the README worked examples do not change.

Four ideas from other Roam search plugins, each with a twist none of them has, and five ranking changes.

| Borrowed from | Their version | Strata v0.3 |
|---|---|---|
| Roam Search+ filters | include/exclude page or tag on the block or its page | `[[Page]]`/`#tag` rank by distance like words; `-[[X]]` / `in:[[X]]` act on whole branches, inherited from parents; Hidden branches setting |
| Find & Replace history/favorites | list of past strings | recent and pinned searches; a pinned search reports `N new` results since you last opened it |
| Find in Page unfold | unfold to one match on one page | unfold exactly the path to every word of the meeting point and flash each word in its color |
| Roam Search+ index | token + bigram index kept in sync | narrowing as you type: a longer word filters the cached strings of the shorter one, no index |

Measured live 2026-12-01 on Readwisenotes (241,408 blocks): term scan 150 ms with ids, 155 ms with string and
edit time; `the` 522 ms (74,856 hits); all strings 554 ms; tokenizing them 1,628 ms (143,832 words).

## 1. Query syntax (`src/query.js`)

`parseQuery(text)` returns `{ include, exclude, refInclude, refExclude, scopes, ignored }` plus, for the UI,
`spans` (start/end of each token in the input). `include`/`exclude` keep v0.2 meaning for words and phrases.

Tokens (scan left to right, whitespace separates tokens outside brackets):

- `[[Title]]`, `#[[Title]]`, `#tag` → ref include. `Title` keeps its case and inner spaces; brackets
  balance, so `[[Notes on [[Book]]]]` is one token with title `Notes on [[Book]]`. `#tag` ends at whitespace;
  trailing `.,;:!?)` is not part of the tag.
- `-[[Title]]`, `-#[[Title]]`, `-#tag` → ref exclude.
- `in:[[Title]]`, `in:#[[Title]]`, `in:#tag` → scope. `in:word` with no `[[` or `#` is a plain word.
- An unclosed `[[...` (still being typed) is plain text, lower-cased like a word.
- `"[[x]]"` (quoted) is a literal phrase, as in v0.2.
- Ref and scope tokens skip the 2-character and stop-word rules.
- Caps: words + ref includes ≤ 8 (in input order); word excludes + ref excludes ≤ 4; scopes ≤ 4. Extras go
  to `ignored` as typed.

Each included term (word, phrase or ref) has one index `i` for its color, in input order.

## 2. Data (`src/roam-data.js`)

- Term scan: `[:find ?b ?s ?t :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)] [(get-else $ ?b :edit/time 0) ?t]]`
  and for pages `?p ?title` with `t = max(get-else :edit/time 0, get-else :create/time 0)`.
  Returns `{ blocks, blockTexts, blockTimes, pages, pageTexts, pageTimes }` as parallel arrays.
- Page titles (lazy, once per index): `[:find ?p ?title :where [?p :node/title ?title]]` → exact map and a
  lower-case map (unique entries only).
- Ref scan for page id `p`: `[:find ?b ?t :in $ ?p :where [?b :block/refs ?p] [(get-else $ ?b :edit/time 0) ?t]]`.
  Hits = those blocks (in `blocks`) plus `p` itself (in `pages`, time = max(edit, create)).
- Children map: inverse of `parents`, built lazily on first need, cached with the index.
- `uidsToIds(uids)`: `[:find ?u ?e :in $ [?u ...] :where [?e :block/uid ?u]]`.
- `pullOpenState(ids)`: `pull_many [:db/id :block/uid :block/open :node/title]`.
- `expandBlock(uid)`: `roamAlphaAPI.data.block.update({ block: { uid, open: true } })`, try/catch.

## 3. Scopes and exclusions (`src/search.js`, `src/engine.js`)

- Resolve each ref title: exact, else unique case-insensitive. An unresolved **ref include** is a missing
  term (v0.2 rules). An unresolved **scope** returns 0 results with `missingScopes: [title]` and the status
  `No page named "…"`. An unresolved ref exclude is ignored and listed in `ignored`.
- Branch set of page `p` = `p`, every block on `p` (descendants of `p`), every block whose `:block/refs`
  contains `p`, and the real-child descendants of those blocks. References are not followed for branches.
- `excludedNodes` = union of branch sets of ref excludes and of Hidden branches (minus overrides, below).
  `scopeNodes` = union of branch sets of all scopes (null when there are none).
- Hits: drop any hit in `excludedNodes` or, with scopes, not in `scopeNodes` (same place as the code `skip`).
- Results: `rank` drops any candidate in `excludedNodes` or, with scopes, not in `scopeNodes`.
  (Without this, two `#tag` blocks on one daily page make the page a result outside the scope.)
- Hidden branches setting (`hidden-branches`, text input, default empty): titles separated by commas, or
  `[[Title, with comma]]` tokens. Not counted against the 4 exclude slots. A title is not hidden for a
  search that includes it as a ref term or as a scope. Status line shows `hidden: A, B` muted when any hidden
  branch removed at least one hit. `strata_search` applies Hidden branches and returns `hidden: [titles]`.
- `p_i` denominators (§5.2) use the scoped node count when scopes are present: `|scopeNodes|`.

## 4. Narrowing as you type (`src/search.js`)

- Word-term cache keys stay the term; ref scans use a separate `refCache` keyed by page id.
- Before scanning word `t`, find unexpired cached words `c` with `t.includes(c)`; pick the one with the
  fewest hits; build `t`'s entry by filtering `c`'s parallel arrays with case-insensitive `includes`
  (same semantics as `escapeTermPattern`). The derived entry keeps `fetchedAt = c.fetchedAt`.
- LRU budget: when the cached rows (blocks + pages over all entries) exceed 150,000, evict oldest-used
  entries until under budget (never the entry just used).
- Never narrow quoted phrases from unquoted words of different spacing; a phrase is just a string, so the
  same `includes` rule is correct and allowed.

## 5. Ranking (`src/engine.js`)

### 5.1 Match quality

`quality(text, term)`: over all case-insensitive occurrences, best of 3 whole word, 2 word start, 1 inside
a word. Word characters are `[\p{L}\p{N}]`; a phrase is judged at its first and last character. Ref hits
are 3. Computed in `search.js` from the scan strings (recomputed per term, including narrowed entries) and
passed to `rank` as `includeQuality[i]: Map<id, q>` (missing → 3 for pages/refs, 1 otherwise).

`buildBucket` orders hits by `(q desc, id desc)` instead of `id desc`, so a term's evidence is the best
quality hit among the nearest. Candidate key `quality = Σ_i q(evidence_i)`.

### 5.2 Significance

`p_i = |hits_i after scoping| / N` with `N` = total nodes (`parents.size` + page count), or `|scopeNodes|`.
`n_i = count(node, marks[i])` = the node plus its real-child descendants within `marks[i]` levels.

```
significance = −Σ_i log(1 − (1 − p_i)^{n_i})  =  −Σ_i log(−expm1(n_i · log1p(−p_i)))
```

Guard: `p_i ≤ 0` or `p_i ≥ 1` contributes 0. `count` is computed on demand with memoization over the
children map, per index and Levels value. Mark-0 terms have `n_i = 1`, so a block is not penalised for
having children; rare words deep in small branches beat common words on big pages.

### 5.3 Recency

`recency` = max time over the result's evidence ids (mark 0 included), from the scan times
(`:edit/time`, pages `max(edit, create)`).

### 5.4 Frecency

Per client in `localStorage` key `strata:opens:<roamAlphaAPI.graph.name>` (all access in try/catch):
`{ [uid]: { s, last } }`. Read score `s · 0.5^(max(0, now − last) / 14 days)`. On open, sidebar open,
copy ref, or evidence-line open: `s = currentScore + 1; last = now`. Keep at most 500 entries (evict the
lowest current score). `search.js` resolves stored uids to ids once per index (`uidsToIds`) and passes
`frecencyById`. `strata_search` passes none (deterministic AI output).

### 5.5 Order

```
units desc → quality desc → floor(significance) desc → frecency desc → significance desc → recency desc → id desc
```

`rank({ ..., order })` accepts a key list so the eval (§7) can compare variants; the default is the line
above unless the eval shows that `significance` before `quality` (or dropping either) wins summed MRR on both
graphs, in which case the host changes the default and this line. Hidden-result pruning stays on units only.
`mergeNearMissRuns` dedupes by best key tuple (then lower `dropIndex`) and sorts with the same comparator.

## 6. Did you mean (`src/suggest.js`, `src/search.js`)

- Trigger: an unquoted word of 4+ letters with zero hits (after scoping), or an unresolved ref include.
- Ref include: suggest from the page-title map (closest by distance, then shorter title).
- Word: build a word-count map lazily from all block strings and page titles: fetch (one query each), then
  tokenize in chunks of 5,000 strings with a yield between chunks. Tokens: `[\p{L}]{3,}` lower-cased,
  skipping `((uid))` contents, URLs, and stop words. Cache for the window lifetime; on cancel discard the
  partial map. Candidates: OSA Damerau–Levenshtein ≤ 1 for length 4–5, ≤ 2 for 6+, only words with
  `|len − len(t)| ≤ maxDist`, banded with early exit; best = smallest distance, then highest count.
- The search returns at once (0 results / near misses). Suggestions come from a separate
  `session.suggest(parsed, { isCancelled })` the UI calls afterwards; it patches the status line:
  `no "ezetimbe" · did you mean ezetimibe?`. `Tab` (preventDefault) or a click replaces every suggested
  token's exact span in the input and searches again.
- `strata_search` awaits suggestions (bounded by the build) and returns `suggestions: { term: word }`;
  standalone calls clear the word map in `finally` when no window is open.

## 7. Evaluation harness (`scripts/eval/`, not in `npm run check`)

- `export.mjs --graph <name> [--out <file>]`: CDP `http://127.0.0.1:9223`, target whose title starts with the
  graph name; dumps `{ nodes: [{ id, uid, parent, text, isPage, time, refs }] }`. Default output in
  `os.tmpdir()/strata-eval-<random>/` with dir 0o700 and file 0o600. `Svy` is encrypted: never leave its
  dump on disk; `run.mjs --delete` removes the dump after the run and is the documented default.
- `run.mjs --snapshot <file> [--queries 500] [--seed 1] [--levels 4] [--delete]`: snapshot adapter with the
  same contract and matching as `roam-data.js`, then known-item queries:
  - target T: a node with ≥ 2 blocks within 4 levels below;
  - k ∈ {2,3,4} blocks under T (T allowed) whose outline LCA is T;
  - one word from each: `[\p{L}\p{N}]{4,}`, not a stop word, df ≤ 1 % of nodes, weight `log(N/df)`, no
    repeats; reject the query if some proper descendant of T already holds all k words within 4 levels
    (T could never win);
  - success at rank r when T is a result. Report MRR, success@1, success@10, median latency, per k and
    overall, for each `order` variant: v0.2 (`id`), default, `significance` before `quality`, without
    significance, without quality. Recency stays fixed above id (uniform targets carry no recency signal);
    frecency is not evaluated.
- Fixture `test/fixtures/eval-snapshot.json` is synthetic text only; `test/eval.test.js` runs the harness on it.

## 8. Recent and pinned searches (`src/saved.js`, `src/ui.js`)

- Recent: per client `localStorage` `strata:recent:<graph>`, last 8 distinct queries, recorded when a
  result or evidence line from that query is opened or copied. Stores `{ query, total, at }`.
- Pinned: `extensionAPI.settings` key `saved-searches` (syncs with the graph), max 10:
  `{ query, pinnedAt, seenUids: string[] (top 50), total, lastOpenedAt }`. When `settings.canSet === false`
  pinning is disabled and the status line says `Pinning is off for this graph`.
- Empty input shows pinned rows, then recent rows, with last-known counts at once. About 450 ms after the
  empty window opens, pinned rows refresh one by one in the background (pull only `:db/id :block/uid` for
  the top 50), each showing `N new` = top-50 uids not in `seenUids`. Any keystroke, selection change or
  close cancels the refresh. Recent rows never auto-rerun.
- `Alt+P` (`event.code === "KeyP"`, preventDefault) pins the current query, seeding `seenUids` from the
  current top 50 (starts at `0 new`), or unpins the selected pinned row when the input is empty.
- Enter on a saved row puts its query in the input and searches; for a pinned row, `seenUids` and
  `lastOpenedAt` update when that search completes. A saved row clears the preview and ignores
  Shift+Enter and Alt+Enter.

## 9. Reveal on open (`src/reveal.js`, `src/feature.js`)

- Setting **Unfold to show findings** (`reveal`, switch, default on).
- Before the window closes on Enter/click of a result: walk real parents from each evidence id with
  `viaRef === false` up to the result id; collect those ancestors, excluding the result's page and the
  evidence block itself. Pull their open state once; `expandBlock` only where `:block/open === false`.
  Pass `{ resultUid, evidenceUids, terms (display needles) }` to the reveal controller owned by `feature.js`
  through `lifecycle`, not by the dialog.
- Controller: wait (MutationObserver on `.roam-article`, cap 1.5 s) for the first evidence block
  `.rm-block[data-block-uid="<uid>"]`, scroll it to about a third from the top, add class `strata-flash-host`
  to `.roam-article`, build ranges for each term inside the evidence blocks' text (excluding
  `.rm-reference-main`), and set `CSS.highlights` `strata-flash-t{i}` for 3 s. Cleared on timeout, the next
  reveal, the Strata window opening, and unload. Skipped quietly when `CSS.highlights` is missing.
- CSS: `.strata-flash-host::highlight(strata-flash-t{i})` with literal `color-mix(in srgb, <hex> 42%,
  transparent)` values (the `.strata-root` variables are gone after close).
- `preview.js` deletes only `strata-t*` and `strata-current` highlights.
- Evidence-line open: records frecency for the evidence block; no unfold (Roam zooms into the block);
  flashes the terms inside it.
- Live check: confirm whether `block.update({open:true})` changes `:edit/time`; if it does, note it in
  the README (it would raise recency for unfolded blocks).

## 10. Highlights for ref terms

The needle for a ref term is its resolved page title (Roam renders `[[Title]]` without brackets), used in
rows, the legend (shown as `[[Title]]` / `#tag` as typed), preview ranges and the flash.

## 11. AI tool (`src/ai-tools.js`)

Same parameters. Output adds `scopes`, `hidden`, `suggestions`, and per evidence `quality`. No frecency.
The guide stays under 900 characters and mentions `[[Page]]`, `-[[Page]]`, `in:[[Page]]`, and the 1-point
mark 3.

## 12. Cleanup

`clearAllCaches()` also clears: `refCache`, page-title maps, children map, count memo, frecency id map,
word-count map and any build in progress. The window close cancels the pinned refresh. `onunload` clears the
reveal controller (timer, observer, class, `strata-flash-*` highlights).

## 13. Tests

- Query: every token form, balanced brackets, unclosed `[[`, `in:word`, caps, spans.
- Engine: the brute-force oracle in `test/engine.test.js` extended to quality-ordered evidence, candidate
  scope/exclusion filtering, and the full comparator, on random graphs with references and cycles; the
  three README examples unchanged.
- Significance: mark-0 independence from children; rarer term wins; guards.
- Narrowing: derived entries equal a fresh scan; TTL inherited; LRU eviction.
- Suggest: distance bounds, ties by count, token hygiene, span replacement.
- Saved searches, frecency decay and eviction, reveal path computation and cleanup, CSS selector rules.
