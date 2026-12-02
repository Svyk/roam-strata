# Strata v0.3.1 spec: other word forms

Adds to `docs/spec-v0.3.md`. Version `0.3.1`.

## Why (measured 2026-12-01)

Recall simulation on Readwisenotes (249k nodes, 200 known-item queries of 3 rare words, one word recalled in
another form, e.g. `studies` for `study`, `running` for `run`): the right block reached the top 10 in 52 % of
searches (MRR 0.33). Substring matching handles a shorter typed form (`statin` hits `statins`) but not a longer
one, which is the common slip.

Simulated fixes on the same queries:

| Fix | Form drift top 10 / MRR | Exact queries MRR |
|---|---|---|
| none | 52 % / 0.33 | 0.72 |
| stem every word | 89 % / 0.63 | 0.64 (top 1 58 % → 49 %) |
| **exact-form results first, then stem-only results** | **87 % / 0.62** | **0.72 (no change)** |

v0.3.1 ships the third row.

## 1. Stem (`src/query.js`)

`stemTerm(word)`: for an unquoted word term, strip the first matching suffix of `ies, ing, ed, es, s, ly`
when at least 4 letters remain; else the word itself. `parseQuery` returns `stems: string[]` aligned with
`include` words (same value as the word when nothing is stripped). Phrases, ref terms and excluded words are
never stemmed.

## 2. Search (`src/search.js`)

- When at least one included word has a stem different from itself (and the setting is on), the search runs
  two rankings over the same index, scopes, exclusions and hidden branches:
  1. **exact**: today's hits for every term;
  2. **forms**: the stem's hits for stemmed words, the exact hits for everything else.
- Hits for a stem come from one scan of the stem; the exact word's hits are derived from it with the existing
  narrowing filter (`deriveEntry` semantics), so a stemmed word costs one graph scan, not two. Both entries go
  in the term cache as usual.
- Result list = exact results in their order, then forms results whose node is not already in the exact
  results, in their own order. Each forms-only item carries `wordForm: true` and `terms` = the needles used
  (stems for stemmed words), so rows and the preview highlight the stem.
- `total` counts both parts; the response adds `exactTotal` and `formTotal`.
- Near misses (spec v0.2 §3) run only when both parts are empty, on the exact hits as today.
- `missing`/`missingTerms`/did-you-mean use the exact pass; a word whose exact form has zero hits but whose
  stem has hits is not "missing" (its results come from the forms pass), and did-you-mean is not offered for it.
- The pinned refresh (`uidsOnly`) and `strata_search` use the same combined list.
- Quality (§5.1 of v0.3) inside the forms pass is computed against the stem.

## 3. UI (`src/ui.js`)

- Before the first forms-only row, a heading like the near-miss heading: `Other word forms:`.
- Status line: `12 results · 5 by word form` when `formTotal > 0` (and the exact count stays first).
- Rows and preview use the item's `terms` for highlights (stems on forms-only rows).

## 4. Setting

**Match other word forms** (`word-forms`, switch, default on). Off restores v0.3.0 behavior exactly.

## 5. AI tool

Forms-only results carry `word_form: true`; output adds `form_total`. The guide gains one short sentence.

## 6. Tests

- `stemTerm` table (each suffix, the 4-letter floor, phrases/refs/excludes untouched).
- Search: exact results come first and keep their order; forms-only results follow, deduped; one graph scan
  per stemmed word; setting off = v0.3.0 output; near misses only when both are empty; a word with only stem
  hits is not missing and gets no suggestion.
- UI heading and status text; AI tool fields.
- Eval harness: unchanged queries; `npm run check` green; the v0.3 known-item eval must not regress.

## 7. Agreed changes from Neon's review (2026-12-01; these win over §1-§6)

1. **Stemmer.** Only plain `^[a-z]+$` unquoted words. First applicable rule wins, no fallthrough:
   `ies` → strip if ≥ 5 letters remain; `ing` → strip if ≥ 4 remain, then collapse a doubled final consonant
   if ≥ 4 remain (`planning` → `plan`); `ed` → same as `ing` (`stopped` → `stop`); `(ch|sh|ss|x|z)es` → strip
   `es` if ≥ 4 remain; `[^sui]s` → strip `s` if ≥ 4 remain; `ly` → strip if ≥ 5 remain. If no rule's floor is
   met, keep the word. A stem that is a stop word keeps the word. (The §0 example `running` for `run` does not
   apply: 3-letter stems are never produced.)
2. **Stems live on `parsed.terms`** (`stem` on each word term; phrases and refs have none) and `emptyQuery()`
   has `stems: []` if `stems` is kept.
3. **One scan per stemmed word.** Get `stemScan = scanWithCache(stem)`; exact entry = unexpired cache entry for
   the word, else `filterEntry(stemScan, word)` with `fetchedAt = stemScan.fetchedAt`, cached only if
   `cacheEpoch` is unchanged; adapters without texts fall back to `scanWithCache(word)`.
4. **Missing.** `effectiveMissing = formsRan ? exactMissing ∩ formMissing : exactMissing`, where form-missing is
   after scoping/exclusion/skip. Use it for `missing`, `missingTerms`, `missingFiltered`, did-you-mean targets
   and near-miss drop indexes.
5. **Highlight colors.** `wordForm: true` and `terms` (full-length needles, stems in place of stemmed words) only
   on forms-only view models; exact and near-miss models keep the full needle list so legend indices stay aligned.
6. **Also:** forms pass gets its own `timeOf` from the stem scans; stem scans join the stale-index parent check;
   `openResult`/`openEvidence` pass `result.terms || activeTerms` to reveal; the `Other word forms:` heading is
   rendered once per search across `loadMore`; dropped nodes are counted per part and `loadMore` returns updated
   `exactTotal`/`formTotal`; `emptyResponse` has both at 0; the status line shows `exactTotal` first
   (`0 results · 5 by word form` is valid) while `total` and AI `total` are the sum and AI `form_total` is always
   present; option name `wordForms` (default true) wired through ui search options, the pinned refresh and the
   AI tool; `hiddenUsed` also checks form hits; the heading reuses `.strata-closest-heading` or a flat
   `.strata-forms-heading`.
