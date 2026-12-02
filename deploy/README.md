# Strata

Strata is a Roam Research extension. It finds where the words of a search meet in the outline, when no single block holds them all.

## How it works

Roam's built-in search matches each block on its own. Strata walks up from each matching block or page title and finds nodes that have every search term inside themselves or within `Levels` steps below them.

Each term scores `1000 / 10^mark`, where `mark` is how many levels below the result the nearest hit sits (`0` in the node itself, `1` in a child, `2` in a grandchild). Results are sorted by total points. Equal points break in this order: match quality (a whole word beats a word start, which beats the inside of a word), how rare the words are in the part of the graph searched (whole-number part), how often you open the node, the finer rarity, the newest edit, the newest node. A result is hidden when a result below it has more points (equal points both stay).

Example for the search `pepper salt steak`:

1. One block `Salted pepper Steak` — marks `0, 0, 0` → **3000** points.
2. Block `Pepper Steak` with child `Add Salt to it.` — marks `0, 1, 0` → **2100** points.
3. Block `Chili and Lime salad` with children `Salt and pepper the dressing` and `Tastes good with:` (child `Steak`) — marks `1, 1, 2` → **210** points.

### How the ranking was tested

`scripts/eval/` holds a known-item test. It picks a block, takes 2 to 4 uncommon words from different blocks under it, searches for them, and records where that block ranks. On 600 such searches per graph (December 2026), the v0.3 tie-breaks raised mean reciprocal rank over v0.2's newest-node-first rule from 0.640 to 0.656 on a 249k-node notes graph and from 0.620 to 0.639 on a 119k-node work graph. Both gains are paired and clear zero (95 % bootstrap intervals 0.005 to 0.028 and 0.011 to 0.027), and the order above beat every other order tried on both graphs. See `scripts/eval/README.md` to run it on your own graph.

The same test with one word typed in another form (`emails` for `email`, `sleeping` for `sleep`) is what v0.3.1 fixed: the right block reached the top 10 in 49 % of 200 searches without word forms and 84 % with them, while exact-word searches did not change (mean reciprocal rank 0.75 both ways).

v0.4 added recall scenarios to the harness (`--scenarios`). On the same 200 searches per scenario, v0.4 against v0.3.1: one typo 53 % → 85.5 % in the top 10, one wrong word 27.5 % → 30 %, a page-title word as a cue 68.5 % → 72.5 %, exact words unchanged at 89.5 %.

v0.5, same harness, 200 searches per scenario, against v0.4.1: words that meet only through a `[[page]]` link 0 % → 54.5 % in the top 10; gist words plus the month (`during:`) 59 % → 63.5 % (MRR 0.29 → 0.37); exact words unchanged at 92.5 %.

v0.6, measured live in Roam with `scripts/eval/live.mjs` on 40 half-remembered paraphrases (a model described each note in other words) and 60 exact-word searches: paraphrases 2.5 % → 32.5 % in the top 10 (MRR 0.03 → 0.21) with the By meaning section; exact-word searches unchanged (88.3 %, MRR 0.595 → 0.594).

v0.4 adds six seeded recall scenarios to `scripts/eval/run.mjs` (`--scenarios precise,gist,form,typo,intrusion,title`): exact rare words, medium-frequency gist words (0.1–5 % df), other word forms, 1-edit typos (measured with auto-apply), one wrong word from an unrelated block (measured across exact results and weak groups), and two words plus a page-title word. On the 249k-node notes graph (3 rare words), auto-applying 1-edit typos raised top-10 recall from 56 % to about 81 % with no extra keypress, and weak-match groups raised wrong-word top-10 recall from 9 % (27 % with zero-result near misses) to about 45 %, while exact-word searches stayed at 94–95 %.

v0.5 adds `link` (a block linking a non-daily page with content and ≤ 200 links: 1 word from the linking block, 2 from the linked page within 2 levels) and `gist-date` (gist queries with `during:` the target's month) to `--scenarios`. In simulation on the 249k-node notes graph, following non-daily page links with at most 50 linking blocks raised `link` top-10 recall from 0.5 % (MRR 0.003) to 62 % (MRR 0.447) without altering exact or word-form results, and constraining gist queries to a ±30-day window raised top-10 recall from 58 % to 63 % (MRR 0.31 → 0.37).

v0.6 adds live paraphrase evaluation (`scripts/eval/live.mjs` over CDP, plus `--scenarios paraphrase --paraphrase <file>` in `scripts/eval/run.mjs`) against external `{ targetUid, query }` files. On 40 paraphrase and 60 exact-word queries in live Roam eval, placing `By meaning:` first on weak searches (no Strata rows, or best Strata result `< 50` points across exact, word-forms, and page-link parts together — 50 % of paraphrase queries and 3 % of exact ones) and after row 10 otherwise raised paraphrase top-10 recall from 3 % (MRR 0.025, Strata only) and 28 % (MRR 0.141, always after row 10) to 33 % (MRR 0.187), while keeping exact-word top-10 recall at 88 % (MRR 0.585 vs 0.594).

v0.6.1 measured 560 known-item searches live in Roam Desktop on Readwisenotes (100 each of exact words, gist words, a page-title word as cue, one random wrong word, one related wrong word from another page's block holding one of the true words, and 60 model-written paraphrases; hits counted within 4 levels). Putting 10 meaning rows first on every weak search in v0.6.0 buried near misses (wrong word dropped from 44 % / 0.25 to 13 % / 0.13, related wrong word from 20 % / 0.09 to 11 % / 0.08, title from 74 % / 0.52 to 68 % / 0.49). Replacing that rule with a likely-odd-word lead group (pairwise association names a random wrong word in 70 % of searches vs 33 % chance, and a related wrong word in 39 %) plus a surprise gate (`searchSurprise >= 10`) restored wrong-word recall to 44 % / 0.28, related wrong word to 19 % / 0.12, and title to 72 % / 0.52 while keeping paraphrases at 50 % / 0.21 and exact searches at 98 % / 0.73. `scripts/eval/run.mjs` adds the `related` scenario, counts the lead group first for `intrusion`/`related`/`title`, and reports `odd word identified` under the scenario table. On held-out searches (new seeds and new paraphrases, 100 per kind and 60 paraphrases), 0.6.0 against 0.6.1: one random wrong word 15 % → 41 % in the top 10, one related wrong word 14 % → 33 %, title cue 55 % → 57 %, exact words 92 % both, paraphrases 23 % → 22 % (their meaning rows start at row 6 instead of row 1 when a short paraphrase has chance near misses that look real).

### Block references

When a block references another block (`((uid))`, embed, or alias), the referenced block counts as one level down. Words in the referenced block can meet words in the block that references it, even across pages. Evidence lines that came through a reference use `↗` instead of `↳`. Turn this off in Settings with **Follow block references**.

### Through page links

In a third fallback pass (after exact and word-form results, without altering either), a non-daily page with at least one child block and at most 50 linking blocks counts as one level below each block that links `[[Page]]`. Link-only results follow under `Through page links:`, with `⇢` on evidence reached through a page link (and extra preview mounts labeled `on a linked page`). Daily note pages (`Month Dth, YYYY`), empty pages, and high-fan-in hub pages (> 50 links) are never followed. Hidden branches, scopes, exclusions, and code-block skip apply as in the other passes. Turn this off in Settings with **Follow page links**.

### Near misses and weak-match groups

When a search with 3 or more included terms is weak (no exact, word-form, or page-link results, or the best across all three passes scores below 50 points) and every term has at least one hit, Strata scores each term's mean pairwise association `ln((|bucket_i ∩ bucket_j| + 0.5) / (|bucket_i| · |bucket_j| / N + 0.5))` over the exact-pass buckets (with `N` scoped when `in:` scopes are present). When one term has the uniquely lowest score (no tie, and no term with zero hits), Strata promotes up to 3 top results of the drop-one search without that word as a lead group under `Likely without "sauna":` (with the dropped word struck through like group headings), using the same scopes, exclusions, hidden branches, time window, and passes. Those lead rows are removed from the near-miss rows and per-word groups that follow. Strong searches skip this computation completely.

After any lead group, when a 3+ term search has no exact, word-form, or page-link results (and at most one missing term), Strata shows the remaining closest blocks missing one word, merged across all drop-one runs by points (`No block gathers all N words. Closest, each missing one:`, or the missing-word sentence when one term appears nowhere; status line `0 results · N close`; each row tagged `without <word>`). If two or more terms appear nowhere, nothing is shown.

When exact, word-form, or page-link results do exist for a 3+ term search but the best across all three passes scores below 50 points, Strata shows any lead group first, then the result rows, then one group per included term: `Without "sauna":` (with the dropped word struck through) followed by up to 5 remaining results of the same search without that term (keeping scopes, exclusions, hidden branches, word forms, page links, time filters, and normal ranking). Nodes already shown earlier in the list (including exact results and lead rows) are skipped, empty groups are omitted, and the group whose top result has the most points comes first. The status line shows `2 results · 3 groups`. **Show 50 more** pages exact, word-form, and page-link results first; groups are built once and are not paged further.

### By meaning

600 ms after typing settles in the open search window (never during pinned background refreshes), Strata calls Roam's `roamAlphaAPI.data.async.semanticSearch` (`k = 25`) with the query's plain words and phrases (stripping `[[...]]` brackets and omitting scopes, exclusions, and time tokens). Newer input or closing the window cancels the call.

Placement follows the weak-search gate (no Strata rows — zero results or near-miss/closest-only — or best Strata result `< 50` points across exact, word-forms, and page-link parts together):

- **Non-weak searches**: unchanged from v0.6.0 — `By meaning:` is inserted after the first 10 Strata rows (or after all Strata rows when fewer) with up to 10 rows initially and **Show more by meaning** for the rest of the 25, while Strata rows 11+ follow below.
- **Weak searches**: Strata computes `searchSurprise` = the largest `surprise(row) = -Σ ln(1 - (1 - p_i)^n)` over the first 3 near-side rows (lead group, then closest rows or weak results and per-word groups), where `n = count(node, Levels)` counts the row and its real-child descendants within `Levels`.
  - When `searchSurprise >= 10` (`nearFirst`): near-side rows 1 to 5 stay at the top, followed by `By meaning:` with up to 5 rows initially and **Show more by meaning**, then the rest of the near side. Headings stay with the first row of their block; a block split by `By meaning:` does not repeat its heading.
  - Otherwise (`searchSurprise < 10`): `By meaning:` with up to 5 rows initially and **Show more by meaning** is inserted at the top, followed by the whole near side.
- **By meaning off, unavailable, or empty**: the near side alone, lead group first.

Arrival never reorders the near side and never moves the current selection or view (if a row below the insertion point is selected, it stays selected and stays in view). Chunk hits use the first uid of `topUids`; hits already shown above the insertion point are skipped; and scopes, exclusions, hidden branches, time windows, and code-block skip filter the section with the same rules as the rest of the search.

Meaning rows are marked `≈` and carry no points. Path, preview, reveal, copy, frecency, and query-word highlights (where query words appear) work just like other rows. The status line updates to `12 results · 6 by meaning` when results arrive, or shows a muted `by meaning: off` note once per window when Roam semantic search is unavailable (disabled, signed out, or throws). Turn this off in Settings with **Search by meaning**. Pinned refreshes ignore this section, and the private search log records `meaningCount`, `openedFromMeaning`, `openedFromLikely`, and `nearFirst` (still no text).

## Highlights and preview

Each included word (up to 8) gets its own color in the status-line legend, in result and evidence lines, and inside the rendered preview pane. Result lines can wrap to two lines with a wider snippet around each word; evidence lines stay one line.

When you select a row, the preview scrolls to the first finding and shows a counter (`2 / 7`) at the top right. Press `Alt+↓` or `Alt+↑` to jump between findings. When a search word sits inside a collapsed child or a referenced block not shown in the preview, Strata mounts up to two extra evidence blocks below the main preview.

## Query syntax

- Words split on whitespace. Matching ignores case and matches substrings (`salt` hits `Salted`).
- `"black pepper"` is one term, matched as written.
- `-word` or `-"two words"` drops results that contain the term within the level cap.
- `[[Page]]`, `#[[Page]]` and `#tag` are page terms. They rank by distance like words and are colored in the status line as typed. A page term hits the page itself and every block that references it.
- `-[[Page]]` drops the whole branch: the page, every block on it, every block that references it, and everything under those blocks.
- `in:[[Page]]` (or `in:#tag`) keeps only results inside that branch. Up to 4 scopes. A page that does not exist shows `No page named "…"`.
- Time filters: `after:2026-11-01`, `before:2026-12`, `during:2026-11` (a month), `during:2026` (a year), `during:2026-11-15` (a day), and relative `last:30d` / `last:8w` / `last:6m`. Dates use the browser's local time zone; `after` is inclusive and `before` is exclusive. A result passes when the newest edit/create time among the result and its evidence is inside the window, or when its page is a Roam daily note (`Month Dth, YYYY`) whose date is inside the window. Time filters apply to every pass, near misses, and weak groups. The status line shows the window muted (`Nov 2026`, `last 30 days`); bad dates are ignored and listed.
- `in:word` without `[[` or `#` is an ordinary word, and an unclosed `[[` is plain text while you type.
- Unquoted terms shorter than 2 characters are ignored.
- Stop words (`a an and are as at be by for from in is it of on or that the this to was with`) are ignored unless quoted, or unless nothing else would be left.
- At most 8 included terms (words and page terms together) and 4 excluded terms; extra terms are ignored and listed in the status line.
- Other word forms: a plain unquoted word of letters only is also searched by its stem (`searches` → `search`, `planning` → `plan`, `stopped` → `stop`; endings `ies`, `ing`, `ed`, `es`, `s`, `ly`, with a minimum stem length). Words ending in consonant + `ies`/`ied` with a 4-letter stem or consonant + `y` with 5+ letters use a pattern stem matching both `-y` and `-ie` (`studies`, `studied`, `study` → `stud(?:y|ie)`; `copies` stays as typed). Results for the exact words come first. Results that need a stem follow under `Other word forms:`, and the status line shows `12 results · 5 by word form`. Quoted words, phrases, page terms and excluded words are never stemmed. Turn it off with **Match other word forms**.
- A longer word narrows the cached results of a shorter one you already typed, so typing on is cheap.
- Auto-fix and did you mean: when an unquoted word of 4 or more letters matches nothing (including word forms) and the closest word in the graph is 1 edit away, Strata automatically re-runs the search with the fix applied while leaving the input unchanged. The status line shows `Showing results for ezetimibe · search "ezetimbe" as typed`; click that link or press `Shift+Tab` to search as typed until the input changes, or press `Tab` to write the fix into the input. Multiple 1-edit typos are fixed together; recent and pinned searches always record what you typed. Suggestions 2 edits away and unresolved `[[Page]]` links stay as offers (`no "ezetmbe" · did you mean ezetimibe?`) that `Tab` or a click applies.

## Usage and keys

Run **Strata: Search across blocks** from the Command Palette. There is no default hotkey; bind one in Roam's **Edit Hotkey** menu. Running the command while the window is open focuses the search input. When the private search log is enabled, **Strata: Copy search stats** copies a JSON summary and raw entries to the clipboard and **Strata: Clear search log** empties the log.

| Key | Action |
|---|---|
| `↑` / `↓` | Move selection |
| `PageUp` / `PageDown` | Move by 8 rows |
| `Alt+↓` / `Alt+↑` | Jump to next / previous finding in the preview |
| `Enter` | Run search immediately while pending, or open selected result in the main window |
| `Shift+Enter` | Open selected result in the right sidebar |
| `Alt+Enter` | Copy `((uid))` (or `[[Title]]` for a page) and keep the window open |
| `Tab` | Write the auto-fixed or suggested words into the input |
| `Shift+Tab` | Revert auto-fix and search as typed until the input changes |
| `Alt+P` | Pin the current search, or unpin the selected pinned row when the input is empty |
| `Esc` | Close the window |

Click a row to open it, or click an evidence line to open that evidence block. Opening a result, its evidence line or a copied reference also raises that block in the ranking: ties are broken in favor of nodes you open often, with a half-life of 14 days, kept in this browser only. Click the backdrop to close. Closing the window clears the outline and term caches, disconnects preview observers, and removes Strata's preview highlights.

Long result lines show a short window around each matched term in the block, joined by ` … `. Row text is shown with Roam emphasis markers (`**`, `__`, `^^`, `~~`) removed.

## Settings

Open **Settings → Strata**:

| Setting | Default | Description |
|---|---|---|
| Levels | `4` | Depth below a result where terms can meet (`2` to `8`). |
| Search code blocks | Off | Include fenced code blocks (` ``` `) in searches. |
| Preview | On | Show a read-only preview of the selected result on the right (hidden below 760 px). |
| Follow block references | On | Count a referenced block as one level below the block that references it. |
| Hidden branches | Empty | Page titles whose blocks, and the blocks that reference them, stay out of results. Separate titles with commas, or write `[[Title, with comma]]`. A branch you name in the search as a page term or `in:` scope is not hidden for that search. The status line shows `hidden: A, B` when a hidden branch removed hits. |
| Unfold to show findings | On | When you open a result in the main window, unfold the blocks that hold the findings and flash each word. |
| Match other word forms | On | When a word is typed in another form, also show results with its stem, after the exact ones. |
| Keep a private search log | Off | Record debounced counts and booleans only (no query text, block ids, or titles) in this browser's `localStorage` (`strata:log:<graph>`, up to 2,000 entries), including `meaningCount`, `openedFromMeaning`, `openedFromLikely`, and `nearFirst`. Turning it off stops logging without deleting existing entries. |
| Follow page links | On | Also find words across non-daily pages linked with `[[Page]]` (with at least one child and up to 50 linking blocks), after exact and word-form results. |
| Search by meaning | On | After typing settles (600 ms), query Roam semantic search and show filtered hits in a `By meaning:` section (on weak searches: 5 rows after near-side row 5 when surprise `>= 10` or at the top otherwise; on non-weak searches: 10 rows after Strata row 10). |

## Saved searches

With the input empty, the list shows your pinned searches, then your recent ones, with the last result count of each.

- Press `Alt+P` after a search to pin it (up to 10). Pins are stored in the extension settings, so they sync with the graph. When Roam cannot save settings for this graph, pinning is off and the status line says so.
- About 450 ms after the empty window opens, each pinned search runs again in the background, one by one, reading only the ids of its top 50 results. The row then shows `N new`: how many of those are not among the ones you saw when you last opened that search. Typing, moving the selection or closing the window cancels the refresh.
- Press `Enter` (or click) on a saved row to put its query in the input and search. For a pinned row, the list of seen results is replaced by the new top 50 when that search finishes. `Shift+Enter` and `Alt+Enter` do nothing on a saved row, and the preview stays empty.
- Recent searches keep the last 8 distinct queries in this browser, added when you open or copy a result, or open an evidence line.

## Reveal

When you open a result in the main window (not the sidebar), Strata unfolds exactly the collapsed blocks between the result and each word's evidence block, scrolls the first evidence block to about a third of the way down, and flashes every word in its color for 3 seconds. Blocks that are already open are left alone, a folded result stays folded (Roam shows its children when it zooms in), and evidence that sits behind a block reference is not unfolded. Unfolding changes only the fold state, the same as clicking the arrow; it does not change a block's edit time. Opening an evidence line flashes the words in that block without unfolding anything. Turn it off with **Unfold to show findings**. The flash needs the CSS Custom Highlight API; without it the result opens as before.

## AI tool

Strata publishes one read-only tool on `window.RoamExtensionTools["roam-strata"]` (group `Search`) for Tool Hub (Roam chat and local MCP):

- `strata_search`
  - `query` (string, required): search terms, `"exact phrases"`, `-exclude`, `[[Page]]` / `#tag`, `-[[Page]]`, `in:[[Page]]`, and time filters (`after:`, `before:`, `during:`, `last:`)
  - `levels` (integer `2`–`8`, optional): overrides the Levels setting
  - `limit` (integer `1`–`25`, optional, default `10`): maximum results returned
  - `autocorrect` (boolean, optional, default `true`): auto-apply 1-edit typo fixes for missing words
  - `by_meaning` (boolean, optional, default `false`): also query Roam semantic search (costs one network call) and return filtered hits in `meaning`
- Returns `{ ok, query, levels, total, form_total, link_total, missing, scopes, hidden, corrected, suggestions, results }`, plus `window: { from, to }` when a time filter is active, `missing_scopes` when an `in:` page does not exist, `odd_word` (string or `null`) and `likely` (up to 3 lead rows) before `closest` / `groups` on weak searches, `closest` when `total` is `0`, `groups` on weak non-zero 3+ term searches, and `meaning: [{ uid, type, page, path, text }]` when `by_meaning` is `true` (`[]` when unavailable or empty). Hidden branches apply, and the order does not use your open history. When `autocorrect` is on and missing unquoted words have 1-edit fixes, `results` are for the corrected query and `corrected` maps `{ typed: fixed }`. `total` counts every result; `form_total` counts results found only through another word form (`word_form: true`, after exact ones); `link_total` counts results found only through non-daily `[[Page]]` links (`via_page_link: true`, after word-form ones). Each result has `uid`, `type` (`"block"` or `"page"`), `page`, `path`, `text`, `points`, and `evidence` (`uid`, `text`, `levels_down`, `terms`, `via_reference`, optional `via_page_link`, `quality`). When `total` is `0`, `closest` holds remaining merged near misses for 3+ term queries (each with `without`, excluding rows already in `likely`), or `[]` when none exist. When `total > 0` for a 3+ term search and the best result scores `< 50` points, `groups` returns `[{ without, results }]` (up to 5 deduped rows per group, excluding rows already in `likely`). Texts are cut at 300 characters.

## Not yet

- Sibling distance
- An inline `{{strata}}` block
- Editing in the preview

## Install

In Roam, open **Settings → Roam Depot**, turn on **Developer mode**, and under **Developer Extensions** add this URL:

```
https://svyk.github.io/roam-strata
```

Developer extensions are installed per client, not synced through the graph. Add the URL on every desktop, browser and mobile client that should run it. To pick up a new version, remove the URL and add it back. The running version is `window.__ROAM_STRATA_VERSION`.

To build and verify locally (Node.js 20+):

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run check
```

## License

[MIT](LICENSE)
