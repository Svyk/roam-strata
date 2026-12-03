# Strata v0.7 spec: visible score, Depot README, setup hardening

Adds to `docs/spec-v0.6.1.md`. Version `0.7.0` (the host bumps it).

## 0. Why

- The score that orders every result (1000 points per word, divided by 10 for each level down) is not shown
  anywhere in the search window. A result row shows a path, a text line and evidence lines only.
- The README is written for the people who built Strata. Roam Depot shows it inside Roam to people who have
  never seen the extension.
- Strata has run only on two large graphs in Roam Desktop.

§1 and §3 are work order 1. §2 and §4 are work order 2; the host fills them in after a simulation (§2) and after
live tests on other setups (§4).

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

## 2. Sibling distance

Reserved. The host simulates it on a real graph first. Work order 2 carries the rule if it helps.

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
| iPhone size (390 × 844, touch, phone user agent, Roam's full site) | The window fits and rows open on tap. Five problems, fixed below. |

Not tested: the Roam mobile apps.

Problems at phone size:

1. There is no way to open Strata. Roam's phone layout has no Command Palette entry.
2. The window has no close control. Only a 12 px strip at each side and 62 px above and below close it.
3. The search input is 15 px, so iOS zooms the page when it gets focus.
4. The hint line lists keyboard shortcuts.
5. Pinning needs `Alt+P`.

### 4.1 Toolbar button

- Setting **Toolbar button** (default On). Turning it on or off takes effect without a reload.
- Element: `span.bp3-button.bp3-minimal.bp3-small.bp3-icon-layers.strata-topbar-button` with `role="button"`,
  `tabindex="0"`, `title` and `aria-label` `Strata search`. Click, `Enter` or `Space` does what the
  **Strata: Search across blocks** command does.
- Place: in `.rm-topbar`, right after the child that holds `.rm-find-or-create-wrapper` or `.bp3-icon-search`;
  else right before `.rm-topbar__help`; else at the end of `.rm-topbar`. If `.rm-topbar` does not exist at load,
  no button is added until it does (checked on `hashchange`).
- Roam can re-render the toolbar. Watch `.rm-topbar` with one `MutationObserver` (`childList` only, no subtree)
  and put the button back when it is gone. On `hashchange`, check that the watched toolbar is still in the
  document and resolve it again if not. No observer on `document.body`, no timers.
- Unload removes the button, the observer and the listener. At most one button exists at any time.

### 4.2 Close control

`button.strata-close` (`aria-label="Close"`, text `×`) at the right end of the input row. It closes the window
like `Esc`. CSS shows it only for `(hover: none)` or `(max-width: 760px)`; on a desktop-size window with a mouse
the input row looks as in 0.6.1.

### 4.3 Touch sizes

Under `(hover: none) and (pointer: coarse)`: the search input is 16 px; each evidence line is at least 28 px
high; the score (§1.2) and the close control have a tap area of at least 32 × 32 px.

### 4.4 Hint line on touch devices

When `roamAlphaAPI.platform.isTouchDevice` is true the empty-input hint shows the query syntax only
(`"phrase" · -exclude · [[page]] · in:[[page]]`) and no keys.

### 4.5 Pin control

After a search has run and pinning is available, the status line ends with a `pin` control, or `unpin` when the
current search is pinned. A click or tap does what `Alt+P` does for that search; `unpin` removes the pin. It is a
`button` with class `strata-pin`. `Alt+P` works as before.

### 4.6 README

**Usage** says: on a phone, open Strata from the toolbar button; copying a reference and opening in the sidebar
need a keyboard; tested at phone size in a browser, not on the Roam mobile apps.

## 5. Tests and docs

Every rule has a test that fails on the code before the change. `npm run check` passes.
