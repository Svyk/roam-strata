# Strata v0.7 spec: visible score, Depot README, setup hardening

Adds to `docs/spec-v0.6.1.md`. Version `0.7.0` (the host bumps it).

## 0. Why

- The score that orders every result (1000 points per word, divided by 10 for each level down) is not shown
  anywhere in the search window. A result row shows a path, a text line and evidence lines only.
- The README is written for the people who built Strata. Roam Depot shows it inside Roam to people who have
  never seen the extension.
- Strata has run only on two large graphs in Roam Desktop.

§1 and §3 are work order 1. §1.7 and §2 are work order 2. §4 records the host's tests on other setups.

## 1. Score display

No ranking change in this section. For any query, the order of rows, the sections, and the AI-tool output must be
identical to 0.6.1 (§1.6 has a test for it).

### 1.1 Score model

Every row view model built in `buildViewModels` gains `score`, built by one pure exported function (tests call it
directly). `score` is `null` for rows without points (By meaning rows).

```
score: {
  points,                    // the row's points, same number as model.points
  terms: [                   // one entry per included term of the full query, in query order
    { index, label, mark, points, quality, via }
  ],
  ties: { wholeWords, termCount, significance, frecency, recency },
  wordForm                   // true when the row was found through another word form
}
```

- `index`: the term's position among the query's included terms. It is the color index highlights already use.
- `label`: the term as the status-line legend shows it.
- `mark`: levels below the result (`0` to Levels), or `null` when the row was found without that term (rows
  tagged `without <word>`: lead group, closest rows, weak-match groups).
- `points`: `1000 / 10^mark`; `0` when `mark` is `null`. The term points sum to `score.points`.
- `quality`: `3` whole word, `2` start of a word, `1` inside a word; `null` when `mark` is `null`.
- `via`: `"ref"` when the evidence was reached through a block reference, `"link"` through a page link,
  otherwise `null`.
- `ties.wholeWords`: how many terms have quality `3`; `ties.termCount`: terms with a mark.
  `significance`, `frecency`, `recency` are the ranked item's values (`0` when absent).

### 1.2 Glyph and points

Each scored row shows `.strata-score` at its top right: a glyph (`.strata-score-glyph`) and the points
(`.strata-score-points`).

- The glyph is a small chart of the outline below the result. Columns are the query's included terms in query
  order (at most 8). Bands are levels: the top band is the result itself, then one band per level down, Levels + 1
  bands in all. Each term with a mark has one chip in its column, on the band of its mark, in that term's color
  (the same color index as its highlight). A term with `mark: null` has an empty column.
- Geometry: column pitch 7 px, band pitch 4 px, chip 5 × 3 px. Faint band lines show the empty bands. The glyph
  is `terms × 7` px wide and `(Levels + 1) × 4` px high.
- Elements: one container plus at most one element per term. No element per cell. Building a row must not read
  layout.
- Points text: `formatPoints(points)`: at most 3 decimals, trailing zeros removed, no thousands separator
  (`3000`, `2100`, `210`, `1000.1`, `0.3`); a positive value that rounds to `0` shows `<0.001`.
- `.strata-score` carries `title` and `aria-label` with the same one-line text:
  `2100 points: pepper 1000 (this block), salt 100 (1 level down), steak 1000 (this block)`. A dropped term reads
  `salt not in this result`.
- Layout: the score never overlaps row text. The path and text lines use the width left of it. A row with two or
  more lines is no taller than in 0.6.1.
- Not shown on By meaning rows, on saved-search rows, or when **Show scores** is off.

### 1.3 Score detail

A detail block (`.strata-score-detail`) can open inside the selected row, after its evidence lines.

```
2100 points · 1000 per word, ÷10 for each level down
■ pepper   1000   in this block
■ salt      100   1 level down
■ steak    1000   in this block
Among equal points: 2 of 3 whole words · rarity 14.2 · opened recently · edited Nov 30, 2026
```

- One line per term in query order: a chip in the term's color, the label, the points, and where it was found.
  - `mark 0`: `in this block`, or `in the page title` when the result is a page.
  - `mark 1`: `1 level down`; `mark n`: `n levels down`.
  - `via "ref"` adds ` through a block reference`; `via "link"` adds ` through a page link`.
  - quality `2` adds ` · start of a word`; quality `1` adds ` · inside a word`.
  - `mark null`: points shown as `—`, text `not in this result`.
- When `score.wordForm` is true the header ends with ` · found by another word form`.
- Last line, the tie-breaks in the order the ranking uses them. Parts are left out when they do not apply:
  `N of M whole words`; `rarity R` (significance rounded to one decimal, omitted when `0`); `opened recently`
  (frecency above `0`); `edited <date>` (recency above `0`, formatted with
  `toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })`).
- Detail mode is window state. It is off each time the window opens.
  - `Alt+S` toggles it. Match the key by `event.code === "KeyS"` with `altKey`, and prevent the default, so macOS
    does not type `ß` into the input.
  - Clicking or tapping `.strata-score` selects that row and toggles the mode. The click must not open the result.
  - While the mode is on, the selected row shows its detail and no other row does. Moving the selection moves the
    detail. A selected row without a score shows none.
- The keys table in the README lists `Alt+S`.

### 1.4 Setting

**Show scores** (default On). Off: no `.strata-score`, no detail, `Alt+S` does nothing.

### 1.5 AI tool

No change. It already returns `points` and `levels_down`.

### 1.6 Tests

- Score model: the three README examples (`0,0,0` → 3000; `0,1,0` → 2100; `1,1,2` → 210); a row found without one
  term (`mark null`, term points still sum to `score.points`, color indexes follow the full query); `via` for a
  block reference and for a page link; a page result; a word-form row.
- `formatPoints`: `3000`, `2100`, `210`, `1000.1`, `0.3`, `0.00001` → `<0.001`.
- Window: chip count, chip color class and band per term; `title` text; `Alt+S` and a click toggle the detail;
  the detail follows the selection; a click on the score does not open the result; By meaning rows and saved
  rows have no score; **Show scores** off removes all of it.
- No ranking change: for a fixed fixture and query set, the ordered uid lists (results, groups, lead rows) and
  the `strata_search` output equal 0.6.1's.

### 1.7 Fixes from the host's review of work order 1 (work order 2)

1. **Glyphs line up.** `.strata-score-points` is right-aligned, uses tabular numbers and has `min-width: 5ch`
   (four tabular digits measured 1.1 px wider than `4ch` in Roam's font),
   so the glyph of a `210` row sits in the same column as the glyph of a `3000` row.
2. **The open detail stays in view.** When the detail is attached because the selection moved by keyboard or
   because detail mode was just turned on, and the row's bottom is below the visible part of the list, the list
   scrolls so the whole row shows (`scrollIntoView({ block: "nearest" })` on the row, after the detail is
   attached). A selection change caused by the mouse must not scroll.
3. **Glyph height.** Band pitch is 4 px for Levels 2 to 5, 3 px for Levels 6 and 7, 2 px for Levels 8; chip
   height is 3, 2 and 2 px. The glyph is never taller than 24 px.
4. **Long labels.** `.strata-score-detail-label` has `max-width: 14ch`, cuts with an ellipsis, and carries the
   full label in `title`.

## 2. Sibling distance

Not built. The host simulated it on the 250k-node notes graph first (December 2, 2026).

Rule tested: for a result, look at its direct children that carry a term's nearest hit. The span is the smallest
run of child positions that covers one such child for every term found below the result (`0` when fewer than two
terms are below). Among equal points the smaller span wins. It was tried at three places in the tie-break order,
with the raw span and with a log-bucketed span, and as a variant that weighs rarity by the window.

Test: 300 known-item searches per set (seed 11). Words were taken from adjacent children of one parent, from
children as far apart as possible, or at random (the usual test); each with rare words and with gist words.
Change in mean reciprocal rank against 0.6.1, 95 % interval, searches that moved up / down:

| Place in the order | adjacent, rare | random, rare | far apart, rare | adjacent, gist | random, gist |
|---|---|---|---|---|---|
| before match quality | +0.002 [0.000, 0.005] 5/2 | −0.003 [−0.008, 0.000] 5/10 | −0.008 [−0.015, −0.002] 3/18 | −0.003 [−0.007, 0.000] 12/28 | −0.002 [−0.006, 0.003] 6/27 |
| after match quality | +0.002 [0.000, 0.005] 6/1 | −0.002 [−0.006, 0.000] 4/7 | −0.001 [−0.004, 0.001] 3/9 | −0.002 [−0.006, 0.001] 13/13 | −0.001 [−0.005, 0.003] 6/19 |
| after rarity (whole part) | 0.000 2/1 | 0.000 2/2 | −0.001 3/5 | 0.000 5/6 | +0.001 [−0.001, 0.005] 4/9 |

The log-bucketed span gave the same numbers within about 0.001. The windowed-rarity variant was worse on every set
(−0.002 to −0.007).

Reading: where the rule can act it moves 2 to 13 % of searches, and as many or more down as up on every set
but one. That one gain (adjacent rare words, 6 searches of 300) is paid for on the usual test. Placed after rarity it changes almost
nothing. The cause is the outline itself: most parents have few children. Words picked from children as far
apart as possible were 2.9 positions apart on average, against 1.9 for adjacent picks, so the signal has almost
no range. Cost was 1 to 5 ms per search.

Docs: **Sibling distance** leaves the README's **Not yet** list. `docs/how-it-works.md` says that the order of
siblings is not used and why; `docs/testing.md` gets the table above. The host writes these.

## 3. README for Roam Depot

Rewrite `README.md` for a reader who has never seen Strata. Nothing true may be lost: text that leaves the README
moves to a file under `docs/`.

Order of sections:

1. `# Strata`, one sentence on what it does, then the first image.
2. **What it does**: the points rule with the `pepper salt steak` example and the second image; then one short
   paragraph each for block references, page links, near misses, and By meaning. Exact rules go to
   `docs/how-it-works.md`, linked from here.
3. **Install**: Roam Depot first (Settings → Roam Depot → Browse, search for Strata), marked as available once the
   listing is approved. Then the developer build with the GitHub Pages URL, as today.
4. **Usage and keys**, **Query syntax**, **Settings**, **Saved searches**, **Reveal**, **Highlights and preview**,
   **AI tool**. Keep the facts; shorten where a sentence only repeats a table.
5. **Privacy**: Strata reads the graph inside the Roam window and sends nothing anywhere. By meaning calls Roam's
   own semantic search. Open history, recent searches and the optional search log stay in this browser's
   `localStorage`; pins are stored in the extension settings of the graph.
6. **How it was tested**: at most six lines with the current headline numbers. The full history (the present
   section "How the ranking was tested") moves unchanged to `docs/testing.md`, linked from here.
7. **Credit**: the idea of ranking a result by where the words meet in the outline, and the scoring rule (1000
   points per word, divided by 10 for each level down), are Alexander Rink's, from his thread of February 1, 2022:
   https://x.com/rcvd_io/status/1488609443952705542
8. **Not yet**, **License**.

Images: the host supplies the files. Reference them by absolute URL so they render inside Roam:

- `https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/search.png` (the search window with results)
- `https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/score.png` (a row with its score detail open)

Style: plain words, short sentences, no sales language, no emojis. Say what a thing does before how.

`CHANGELOG.md` gets `[0.7.0]` with the changes of this spec.

## 4. Setup hardening

### 4.0 What the host tested (0.6.1, December 2, 2026)

| Setup | Result |
|---|---|
| Chrome (not the desktop app), signed in | Works. |
| New local graph of 59 blocks, semantic search off | Works: ranking, typo fix, word forms, near misses, scopes, time filter, pins, reveal, AI tool; the status line shows `by meaning: off`. No errors. |
| Read-only graph (Roam's public help graph, 15,796 nodes) | Works. Reveal unfolds a block in the open window only; after a reload the block is folded again, so nothing is written. |
| iPhone size (390 × 844, touch, phone user agent, Roam's full site) | The window fits and rows open on tap. Five problems, listed below. |

Not tested: the Roam mobile apps.

Problems at phone size:

1. There is no way to open Strata. Roam's phone layout has no Command Palette entry.
2. The window has no close control. Only a 12 px strip at each side and 62 px above and below close it.
3. The search input is 15 px, so iOS zooms the page when it gets focus.
4. The hint line lists keyboard shortcuts.
5. Pinning needs `Alt+P`.

### 4.1 Decision

Not fixed in 0.7. Phones are not a target for now (Svy, December 2, 2026). The other three setups need no
change. The README's **Not yet** list gains one line: `Phones: Roam's phone layout has no Command Palette, so
there is no way to open Strata there yet`.

## 5. Tests and docs

Every rule has a test that fails on the code before the change. `npm run check` passes.
