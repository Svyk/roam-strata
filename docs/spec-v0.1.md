# Strata v0.1 spec

Strata is a Roam Research extension. It finds the place in the outline where the words of a
search meet, when no single block holds all of them.

Source of the idea: Alexander Rink's thread, 2022-02-01
(https://x.com/rcvd_io/status/1488609443952705542). Roam's own search, Roam Search+
(dive2Pro) and Roam Portal (dkapila) match each block on its own; Search+ also groups
partial hits by page with no ranking by nearness. None ranks by outline distance. Burrow
(Svy's own extension) only adds rows to the `[[`, `((` and `#` pickers. Strata does not
touch any of them. It is one command that opens its own search window.

## 1. Words used here

- **term**: one search word or quoted phrase.
- **node**: a block or a page. A page is the root of its blocks; its text is its title.
- **hit**: a node whose text contains a term (case ignored, substring: `salt` hits `Salted`).
- **mark**: how many levels a hit sits below a node. The node itself is mark 0, a child is
  mark 1, a grandchild is mark 2.
- **levels** (`maxLevels`): the largest mark that counts. Default 4, setting range 2 to 8.
- **result** (meeting point): a node that has every term at some mark from 0 to `maxLevels`
  inside itself or the blocks under it.
- **evidence**: for each term, the hit with the smallest mark under the result.

Only blocks under a node count for it. Text in its parents does not. Context from above is
handled by the parent (or the page) being the result instead.

## 2. Scoring (normative)

For a result `R` and terms `t1..tn`, with `mark(R, t)` the smallest mark of `t` under `R`:

```
points(R) = sum over t of 1000 / 10^mark(R, t)
```

Compute with integers so equal results tie exactly: `units(mark) = 10^(8 - mark)`, sum the
units, and report `points = units / 100000`.

Worked examples (terms: pepper, salt, steak). These three are unit tests.

1. One block `Salted pepper Steak`: marks 0,0,0 → 3000.
2. Block `Pepper Steak` with child `Add Salt to it.`: marks pepper 0, salt 1, steak 0 → 2100.
3. Block `Chili and Lime salad` with children `Salt and pepper the dressing` and
   `Tastes good with:`; the second has child `Steak`: marks pepper 1, salt 1, steak 2 → 210.
   `Tastes good with:` is not a result (it has only steak).

### 2.1 Algorithm

Input: for each included term a list of hit node ids, for each excluded term the same, a
`parentOf(id)` function (undefined for a page), `maxLevels`, and an optional `skip` set.

1. Remove hits that are in `skip`. `missing` is taken here, before page pruning: a term
   that has hits only on other pages is not missing.
2. Page pruning (speed only, must not change results): find each hit's page (walk
   `parentOf` to the root, memoized). Keep only hits on pages that have at least one hit of
   every included term.
3. Buckets. For each term build `best: Map<node, mark>` and `source: Map<node, hitId>`.
   For each hit `h`: `node = h, m = 0`; while `node` is defined and `m <= maxLevels`:
   if `best` has `node` with a mark `<= m`, stop this walk; else set `best[node] = m`,
   `source[node] = h`; then `node = parentOf(node)`, `m += 1`. Walk the hits in
   descending id order, so among hits at the same smallest mark the largest id is the
   evidence.
4. Results are the nodes present in every included term's `best`. Iterate the smallest map.
5. Exclusion: build the same `best` map for each excluded term. Drop a result that appears
   in any of them (the excluded text is in it or within `maxLevels` under it).
6. Hidden parents. A result `P` is hidden when some result below it, at any depth, has
   more units than `P`. The better result is inside `P`, and `P` shows up in its path.
   Equal units do not hide: with one term, a block and its child that both hold the term
   are both listed. This also removes the chain of parents above a full hit (each one
   scores a tenth of the one below). Compare against every result that survived step 5,
   whether or not that one is hidden itself. Implementation: from each result walk
   `parentOf` to the root and hide every result on the way that has fewer units.
7. Sort by units, largest first. Ties: larger node id first (newer blocks first).

A one-term search therefore returns every node containing the term, newest first.

Return `{ results: [{ id, units, points, marks: number[], evidence: number[] }], total,
missing: number[] }` where `missing` lists the indexes of included terms with zero hits and
`evidence[i]` is the hit id for term `i`.

### 2.2 Correctness gate

`test/engine.test.js` includes a brute-force reference written straight from section 1
(for every node, walk its whole subtree to depth `maxLevels`, take the min mark per term,
then apply exclusion, hidden parents and the sort). Run both on at least 200 seeded random
forests (30 to 300 nodes, 1 to 4 terms, random `maxLevels` 1 to 5, some excluded terms,
some title hits) and require identical output. Use a small seeded generator in the test
file, not `Math.random()`.

## 3. Query syntax

- Words split on whitespace. `"black pepper"` is one term, matched as written.
- `-word` or `-"two words"` excludes.
- Matching ignores case. Terms are lowercased and de-duplicated.
- An unquoted term shorter than 2 characters is ignored.
- Stop words are ignored unless quoted, and unless nothing else would be left:
  `a an and are as at be by for from in is it of on or that the this to was with`.
- At most 8 included and 4 excluded terms; extra ones are ignored.
- The length and stop-word rules also apply to unquoted excluded terms. An ignored
  excluded term is listed in `ignored` with its leading `-`.
- `parseQuery(text)` returns `{ include: string[], exclude: string[], ignored: string[] }`.

## 4. Roam data access

Facts measured live on 2026-11-28 through Roam Desktop on the Readwisenotes graph
(114,264 blocks, 7,717 pages; Svy is about the same size at 111,680 blocks):

| Call | Time |
|---|---|
| All child→parent edges: `[:find ?c ?p :where [?p :block/children ?c]]` | 200 to 240 ms |
| One term over all blocks (query below) | 75 to 90 ms |
| One term over all page titles | under 15 ms |
| Code blocks, pattern `^\s*```` | 100 ms, 312 blocks |
| `pull_many` of 12 nodes for display | under 1 ms |
| Ranking 3 terms (3,656 hits) in JS | 4 ms |

Term scan, verified with `tri-o`, `c++`, `(b)`, `50%` and `a"b`:

```js
const pat = "(?i)" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
q('[:find ?b :in $ ?pat :where [?b :block/string ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]', pat);
q('[:find ?p :in $ ?pat :where [?p :node/title ?s] [(re-pattern ?pat) ?re] [(re-find ?re ?s)]]', pat);
```

The pattern is always passed as a query input, never spliced into the query text. Results
are entity ids (`:db/id` numbers). Display data:

```js
pull_many("[:db/id :block/uid :block/string :node/title {:block/page [:node/title :block/uid]}]", ids)
```

Rules:

- `data.async.fast.q` and `data.async.pull_many` are used when present, else the
  synchronous `data.fast.q` and `data.pull_many`. Measured: the async forms still run on
  the main thread today (no timer ticks during a 469 ms call), so the caller must yield
  (`setTimeout 0`) between scans and check a cancel token after each await. `data.backend.q`
  is not used (4.9 s, and not available on encrypted graphs).
- `fast.q` rows are read-only proxies. Index them like arrays and copy numbers out at once.
- Outline index = the edge map (`Map<child id, parent id>`) plus the code-block id set.
  Built on the first search after the window opens. Reused for 60 s within one open
  window, and cleared when the window closes. Rebuilt once, and the search retried, when a
  block hit has no parent in the map (the map is stale).
- Term cache: `term → { blocks, pages }` ids, kept 30 s, cleared when the window closes.
  Typing a new word then costs one scan, not one per word.
- Only the results on screen are pulled (50 per page). Pull the result, its evidence nodes
  and the nodes on its path to the page in one `pull_many`.
- When the setting "Search code blocks" is off (default), ids in the code-block set go
  into `skip`.
- No pull watches. No graph writes of any kind in v0.1.

## 5. Modules

Pure modules take no `window`/`document`/`roamAlphaAPI` and are unit tested with
`node --test`. Zero runtime dependencies (roam-plugin-dev rule 7).

| File | Kind | Job |
|---|---|---|
| `src/query.js` | pure | `parseQuery` (section 3) |
| `src/engine.js` | pure | `rank` (section 2) |
| `src/view.js` | pure | text helpers for rows: highlight segments, snippet, evidence merge, path |
| `src/roam-data.js` | adapter | the queries in section 4 behind `{ buildIndex, scanTerm, pullNodes }`; takes the `roamAlphaAPI` object as an argument |
| `src/search.js` | pure over an adapter | caches, cancel token, page of 50, builds result view models |
| `src/ui.js` | DOM | the window: input, list, keys, status line |
| `src/preview.js` | DOM | the read-only preview pane |
| `src/ai-tools.js` | registry | `strata_search` read tool (section 8) |
| `src/settings.js` | template | setting ids, defaults, panel |
| `src/feature.js` | template | installs the command and wires the modules |
| `src/extension.js`, `src/lifecycle.js` | template | keep the lifecycle boundary as is; rename the log prefix |

Result view model (what `search.js` hands to the UI and to the AI tool):

```js
{
  uid, isPage, pageTitle, pageUid,
  text,                       // block string or page title
  path: [{ uid, text }],      // page first, then parents down to the result's parent
  points, marks,
  evidence: [{ uid, text, mark, terms: [string] }]   // merged per block, mark 0 entries left out
}
```

## 6. The window

Opened by one command-palette entry: `Strata: Search across blocks`. Register only this
one command (each palette entry costs every keystroke in Roam). No default hotkey; the user
binds one with Roam's "Edit Hotkey". Running the command while the window is open focuses
its input.

- A native `<dialog class="strata-root">` appended to `document.body`, opened with
  `showModal()`. Clicking the backdrop or pressing Esc in the input closes it. It is
  created on open and removed from the DOM on close.
- Layout: input on top, one quiet status line under it, then the result list on the left
  and the preview on the right. Size `min(1100px, 94vw)` by `min(720px, 86vh)`. Under
  760 px wide the preview is hidden.
- Input placeholder: `Words in a block or in the blocks under it`. A hint line shows while
  the input is empty: `"exact phrase"  ·  -exclude  ·  ↵ open  ·  ⇧↵ sidebar  ·  ⌥↵ copy ref`.
- Search runs 200 ms after the last keystroke. Enter while a search is pending runs it at
  once instead of opening a row. Every search carries a token; a newer search cancels the
  older one at its next await.
- Status line: `12 results` and, when it applies, `ignored: the, of`. No timings.
- No result: name the cause. `No block or page has "tri-o".` when a term has zero hits,
  else `These words never meet within 4 levels.`
- Row, top to bottom:
  1. path, muted and small: `Page › parent › parent` (middle truncated),
  2. the result's own text on one line, the matched terms marked. When the text is longer
     than the line, show a short window around the first occurrence of each term the block
     holds, in text order, overlapping windows merged, joined by ` … `, so every term the
     block holds is visible,
  3. up to 3 evidence lines, nearest first, each indented one step per mark (at most 4)
     behind a quiet `↳`, matched terms marked; `+N more` when there are more.
  No scores, badges or pills in the row.
- Row text (path, result line, evidence lines) is shown with Roam's emphasis markers
  removed: `**`, `__`, `^^`, `~~`. Nothing else is rewritten. Matching still runs on the
  stored text; marking runs on the cleaned text.
- All graph text is put in the DOM with `textContent` or text nodes. Never `innerHTML`.
- Keys, handled only while the window is open, on the dialog element (nothing on
  `document` or `window`): ↑/↓ move, PageUp/PageDown move by 8, Enter opens the result in
  the main window and closes, Shift+Enter opens it in the right sidebar and closes,
  Alt+Enter copies `((uid))` (or `[[Title]]` for a page) to the clipboard and keeps the
  window open with `Copied` in the status line. Hover selects. Click opens. Clicking an
  evidence line opens that evidence block. `Show 50 more` is the last row when there are
  more results.
- Opening: `ui.mainWindow.openBlock({ block: { uid } })` / `openPage({ page: { uid } })`;
  sidebar: `ui.rightSidebar.addWindow({ window: { type: "block" | "outline", "block-uid": uid } })`.
  Check the exact argument shapes in the `.d.ts` before use.

### 6.1 Preview

- Shows the selected result after it has stayed selected 150 ms:
  `ui.components.renderBlock({ uid, el, "open?": true, "zoom-path?": true })`, or
  `renderPage({ uid, el })` for a page (check `hide-mentions?` in the docs and use it).
- Read-only: the mount node carries the `inert` attribute and sits inside a scrollable,
  non-inert wrapper, so the wheel scrolls it and nothing in it takes focus or clicks.
  Editing happens after opening the block. This is deliberate: a modal dialog hides
  Roam's own `[[` and `((` popups, so an editable block inside it would be broken.
- Before each new mount and on close: `ui.components.unmountNode({ el })`, then clear the
  node. The setting "Preview" (default on) turns the pane off.

### 6.2 Look

- Every rule in `src/extension.css` starts with a `.strata-` class. Flat class selectors
  only: no universal selectors, no attribute-substring selectors, no `:is()`/`:where()`
  lists, no rule that can match a node Strata did not create (rules 5 and 15). A test
  enforces the prefix.
- Colors are sampled, not hard-coded: on open read the computed `background-color` and
  `color` of `document.body` and set them as `--strata-bg` and `--strata-fg` on the dialog.
  Derive the rest with `color-mix` (supported in Roam Desktop, checked): muted text 60 %,
  borders 15 %, selected row 8 % of `--strata-fg`. Matched terms: a soft yellow wash
  (`color-mix(in srgb, #f5c400 35%, transparent)`) with inherited text color. Never use
  `prefers-color-scheme`.
- Font: inherit Roam's.

## 7. Settings

| Id | Name | Type | Default |
|---|---|---|---|
| `levels` | Levels | select `2`..`8` | `4` |
| `search-code` | Search code blocks | switch | off |
| `preview` | Preview | switch | on |

Tab title `Strata`. `settings.get` returns null when unset; fall back to the default.
`levels` is stored as a string by the select; parse and clamp it.

## 8. AI tool

Publish one read tool on `window.RoamExtensionTools["roam-strata"]`, the same registry
entry shape and install/uninstall helper as Roam Caret
(`~/system-setup/plugins/roam/Roam-cursor-smith/src/ai-tools.js`, functions
`createCaretExtensionTools` and `installCaretExtensionTools`; copy the tool object shape
from `createGetLookTool` in that file). Tool Hub serves registry entries to Roam's chat
and to MCP with no change on its side. Do not also call `extensionAPI.ai.addTool`.

- `strata_search`, read-only. Parameters: `query` (string, required), `levels` (integer
  2 to 8, optional), `limit` (integer 1 to 25, default 10).
- Returns `{ ok, query: { include, exclude, ignored }, levels, total, missing: [string]
  (included terms no block or page has), results: [{ uid,
  type: "block" | "page", page, path: [string], text, points, evidence: [{ uid, text,
  levels_down, terms }] }] }`. Texts are cut at 300 characters. On failure
  `{ ok: false, error }`. Invalid parameters are refused, not coerced.
- Guide at most 900 characters, description at most 140. It must say what Roam's own
  search cannot do and Strata can: words spread over a block and the blocks under it.
- Registry `group`: `Search`.

## 9. Lifecycle and cost while closed

- While the window is closed Strata holds: one palette command, the settings panel, the
  registry entry, `window.__ROAM_STRATA_VERSION`. No listeners, observers, timers,
  pull watches or DOM nodes.
- Everything created on open is removed on close. `onunload` closes an open window, calls
  `unmountNode`, removes the dialog, clears caches and timers, removes the registry entry
  (only if it is still Strata's) and deletes the version flag. Register all of it with the
  template lifecycle.
- Version comes from `package.json` at build time (see how the template passes
  `extension.version`; add a build-time define in `build.mjs` only if the template has no
  version source).

## 10. Tests and the gate

`npm run check` must pass before every commit (build, secret scan, syntax check, tests,
generated-artifact check). Tests use `node --test` only, no DOM library.

- `test/query.test.js`: every rule in section 3.
- `test/engine.test.js`: the three worked examples; level cap (a term at `maxLevels + 1`
  gives no result); hidden parents (ancestors of a full hit are gone; a page whose title
  holds one term is gone when a block on it holds all terms; a meeting point with no
  better result under it stays; equal units both stay); page title as a hit; exclusion;
  `skip`; one term; `missing`; the brute-force gate of section 2.2.
- `test/search.test.js`: a fake adapter over an in-memory outline: view model shape, path
  order, evidence merge, paging, term cache reuse (scan called once per term), stale index
  rebuild on a parent miss, cancellation of an older search.
- `test/view.test.js`: highlight segments (case-insensitive, overlapping terms, no HTML),
  snippet window, path truncation.
- `test/ai-tools.test.js`: schema, limits, read-only flag, refused bad parameters, output
  shape, guide and description lengths.
- `test/extension.test.js`, `test/lifecycle.test.js`, `test/build.test.js`: keep the
  template's tests passing under the new names; add: after load then unload, the registry
  key and the version flag are gone.
- `test/css.test.js`: every selector in `src/extension.css` starts with `.strata-`.

## 11. Not in v0.1

Partial matches (some terms missing), resolving `((block refs))` and embeds, sibling
distance, typo tolerance, saved searches, an inline `{{strata}}` block, highlighting inside
the preview, mobile layout work, Roam Depot submission, the GitHub repository and Pages
(both wait for Svy's go-ahead).
