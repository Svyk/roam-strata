# Strata

Strata is a Roam Research search extension that finds where your search words meet in the outline, even when no single block holds them all.

[![Two-minute overview video](https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/video.png)](https://svyk.github.io/roam-strata/media/strata-short.mp4)

[Watch the two-minute overview](https://svyk.github.io/roam-strata/media/strata-short.mp4). Narration and slides were generated with Google NotebookLM. The search screenshots in it are real.

![Strata search window with results](https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/search.png)

## What it does

Roam's built-in search checks one block at a time. Strata looks at each block and the blocks indented under it (up to `Levels` deep), and ranks results by how close the words sit to each other.

Each word scores `1000 / 10^mark`, where `mark` is how many levels down the word sits (`0` in the block itself, `1` in a child, `2` in a grandchild). For the search `pepper salt steak`:

1. One block `Salted pepper Steak` — marks `0, 0, 0` → **3000** points.
2. Block `Pepper Steak` with child `Add Salt to it.` — marks `0, 1, 0` → **2100** points.
3. Block `Chili and Lime salad` with children `Salt and pepper the dressing` and `Tastes good with:` (child `Steak`) — marks `1, 1, 2` → **210** points.

Each scored row shows a small chart of those depths and its total points at the top right. Press `Alt+S` or click the score to open the full breakdown for the selected row.

![Result row with score detail open](https://raw.githubusercontent.com/Svyk/roam-strata/main/docs/img/score.png)

**Block references.** A referenced block (`((uid))`, embed, or alias) counts as one level below the block that references it, so words can meet across pages. Reference evidence lines show `↗`.

**Page links.** After exact and word-form results, Strata can also look one level into non-daily pages linked with `[[Page]]` (when the page has content and at most 50 linking blocks). Link-only results appear under `Through page links:` with `⇢`.

**Near misses.** When a search of 3 or more words finds nothing or only weak matches (below 50 points), Strata identifies a likely odd word when one stands out, promotes up to 3 top matches without it, and shows closest rows or per-word `Without "…":` groups for the rest.

**By meaning.** Shortly after you stop typing, Strata asks Roam's own semantic search for related notes and adds them in a `By meaning:` section marked `≈`, placed after row 10 on strong searches or near the top on weak ones without moving your selection.

For the exact tie-break order, pruning, stemming, surprise gate, and fallback rules, see [docs/how-it-works.md](https://github.com/Svyk/roam-strata/blob/main/docs/how-it-works.md).

## Install

**Roam Depot** (available once the listing is approved): open **Settings → Roam Depot → Browse**, search for **Strata**, and click **Install**.

**Developer build** (available now): open **Settings → Roam Depot**, turn on **Developer mode**, and under **Developer Extensions** add:

```
https://svyk.github.io/roam-strata
```

Developer extensions are installed per client, not synced through the graph. Add the URL on every desktop, browser, and mobile client where you want it. To update, remove the URL and add it back. The running version is `window.__ROAM_STRATA_VERSION`.

To build and verify locally (Node.js 20+):

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run check
```

## Usage and keys

Run **Strata: Search across blocks** from the Command Palette, and bind a hotkey in Roam's **Edit Hotkey** menu if you want one. Running the command while the window is open focuses the search input. When the private search log is on, **Strata: Copy search stats** copies a JSON summary and entries to the clipboard and **Strata: Clear search log** empties it.

| Key | Action |
|---|---|
| `↑` / `↓` | Move selection |
| `PageUp` / `PageDown` | Move by 8 rows |
| `Alt+↓` / `Alt+↑` | Jump to next / previous finding in the preview |
| `Alt+S` | Toggle the score breakdown on the selected row |
| `Enter` | Run search immediately while pending, or open selected result in the main window |
| `Shift+Enter` | Open selected result in the right sidebar |
| `Alt+Enter` | Copy `((uid))` (or `[[Title]]` for a page) and keep the window open |
| `Tab` | Write the auto-fixed or suggested words into the input |
| `Shift+Tab` | Revert auto-fix and search as typed until the input changes |
| `Alt+P` | Pin the current search, or unpin the selected pinned row when the input is empty |
| `Esc` | Close the window |

Click a row to open it, click an evidence line to open that evidence block, click the score to select the row and toggle its breakdown, or click the backdrop to close. Opening a result or one of its evidence lines, or copying its reference, raises it slightly on future score ties (14-day half-life, stored in this browser only). Closing the window clears outline caches and preview highlights.

## Query syntax

- Words split on whitespace, ignore case, and match substrings (`salt` hits `Salted`).
- `"black pepper"` matches an exact phrase as written.
- `-word` or `-"two words"` drops results that contain the term within the level cap.
- `[[Page]]`, `#[[Page]]`, and `#tag` match the page and every block that references it, ranked by outline distance like words.
- `-[[Page]]` drops a page, its blocks, the blocks that reference it, and everything under them.
- `in:[[Page]]` (or `in:#tag`) keeps only results inside that branch (up to 4 scopes). A page that does not exist shows `No page named "…"`. `in:word` without `[[` or `#` is an ordinary word, and an unclosed `[[` is plain text while you type.
- Time filters: `after:2026-11-01`, `before:2026-12`, `during:2026-11` (month, year, or day), and `last:30d` / `last:8w` / `last:6m`, in the browser's local time zone (`after` inclusive, `before` exclusive). A result passes by newest edit/create time or by daily note date (`Month Dth, YYYY`). The status line shows the window muted (`Nov 2026`, `last 30 days`).
- Unquoted terms shorter than 2 characters and common stop words (`a an and are as at be by for from in is it of on or that the this to was with`) are ignored unless quoted or nothing else is left.
- Up to 8 included terms and 4 excluded terms; extra terms or bad dates are ignored and listed in the status line.
- Plain unquoted words also match other word forms (`planning` → `plan`, `studies` → `study`) after exact results under `Other word forms:`.
- Single-edit typos on missing 4+ letter words auto-fix while leaving your input unchanged (`Shift+Tab` or click to search as typed; `Tab` to accept); 2-edit typos and unresolved `[[Page]]` links appear as suggestions.

## Settings

Open **Settings → Strata**:

| Setting | Default | Description |
|---|---|---|
| Levels | `4` | Depth below a result where terms can meet (`2` to `8`). |
| Search code blocks | Off | Include fenced code blocks (` ``` `) in searches. |
| Preview | On | Show a read-only preview of the selected result on the right (hidden below 760 px). |
| Follow block references | On | Count a referenced block as one level below the block that references it. |
| Hidden branches | Empty | Comma-separated page titles (use `[[Title, with comma]]` for commas) kept out of results unless named in the search. The status line shows `hidden: A, B` when a hidden branch removed hits. |
| Unfold to show findings | On | Unfold collapsed blocks holding the findings and flash each word when opening a result in the main window. |
| Match other word forms | On | Also show results matching a word's stem after exact results. |
| Keep a private search log | Off | Record anonymous counts and booleans only (no query text, block ids, or titles) in `localStorage` (`strata:log:<graph>`, up to 2,000 entries). Turning it off stops logging without deleting existing entries. |
| Follow page links | On | Also find words across non-daily pages linked with `[[Page]]` (at least one child, up to 50 links) after exact and word-form results. |
| Search by meaning | On | Query Roam semantic search after typing settles (600 ms) and show filtered hits in `By meaning:`. |
| Show scores | On | Show each result's score glyph and points, and allow opening the score breakdown with `Alt+S` or a click. |

## Saved searches

When the input is empty, the list shows your pinned searches (up to 10, synced in graph settings) and then your last 8 recent searches (stored in this browser), each with its last result count. A search becomes a recent search when you open or copy a result, or open an evidence line.

- Press `Alt+P` after a search to pin it, or on a selected pinned row to unpin it. When Roam cannot save settings for the graph, pinning is off and the status line says so.
- About 450 ms after opening an empty window, pinned searches refresh in the background and show `N new` for results not seen when you last opened that search. Typing, moving selection, or closing cancels the refresh.
- Press `Enter` or click a saved row to run it. For a pinned row, its seen list updates to the new top 50 when the search finishes. `Shift+Enter` and `Alt+Enter` do nothing on saved rows, and the preview stays empty.

## Reveal

When you open a result in the main window (not the sidebar), Strata unfolds only the collapsed blocks between the result and each word's evidence block, scrolls the first finding to about a third of the way down, and flashes every matched word in its color for 3 seconds. Already-open blocks and the result's own fold state are left alone, evidence behind references is not unfolded, and block edit times do not change. Opening an evidence line flashes words in that block without unfolding. Turn this off with **Unfold to show findings**. The flash requires the CSS Custom Highlight API; without it, results still open normally.

## Highlights and preview

Each included word (up to 8) keeps one color across the status-line legend, result rows, evidence lines, score glyph, and preview pane. Long result lines show short windows around each matched word (joined by ` … `) with Roam emphasis markers (`**`, `__`, `^^`, `~~`) stripped, wrapping up to two lines; evidence lines stay on one line.

Selecting a row scrolls the preview to the first finding and shows a counter (`2 / 7`) at the top right; press `Alt+↓` or `Alt+↑` to step between findings. If a word sits in a collapsed child or referenced block not shown in the main preview, Strata mounts up to two extra evidence blocks below it.

## AI tool

Strata registers one read-only tool on `window.RoamExtensionTools["roam-strata"]` (group `Search`) for Tool Hub (Roam chat and local MCP):

- `strata_search`
  - `query` (string, required): search terms, `"exact phrases"`, `-exclude`, `[[Page]]` / `#tag`, `-[[Page]]`, `in:[[Page]]`, and time filters (`after:`, `before:`, `during:`, `last:`).
  - `levels` (integer `2`–`8`, optional): overrides the Levels setting.
  - `limit` (integer `1`–`25`, optional, default `10`): maximum results returned.
  - `autocorrect` (boolean, optional, default `true`): auto-apply 1-edit typo fixes for missing words.
  - `by_meaning` (boolean, optional, default `false`): also query Roam semantic search (one network call) and return filtered hits in `meaning`.
- Returns `{ ok, query, levels, total, form_total, link_total, missing, scopes, hidden, corrected, suggestions, results }`, plus `window: { from, to }` when a time filter is active, `missing_scopes` when an `in:` page does not exist, `odd_word` and `likely` (up to 3 lead rows) on weak searches, `closest` when `total` is `0`, `groups` on weak non-zero 3+ term searches, and `meaning: [{ uid, type, page, path, text }]` when `by_meaning` is `true`. `total` counts every result (exact, word-form and page-link ones); `corrected` maps `{ typed: fixed }` when a typo was auto-fixed. Hidden branches apply, open history is never used, and texts are cut at 300 characters. Each result has `uid`, `type` (`"block"` or `"page"`), `page`, `path`, `text`, `points`, optional `word_form` / `via_page_link`, and `evidence` (`uid`, `text`, `levels_down`, `terms`, `via_reference`, optional `via_page_link`, `quality`).

## Privacy

Strata reads the graph inside the Roam window and sends nothing anywhere. By meaning calls Roam's own semantic search. Open history, recent searches and the optional search log stay in this browser's `localStorage`; pins are stored in the extension settings of the graph.

## How it was tested

Strata is tested with a known-item harness (`scripts/eval/`) on two real Roam graphs (249k-node notes graph and 119k-node work graph).
In v0.6.1 live tests on 560 searches, exact-word queries reached the top 10 in 98 % of searches (MRR 0.73), title cues in 72 %, one random wrong word in 44 %, and half-remembered paraphrases in 50 % with By meaning.
On held-out searches, top-10 recall was 92 % for exact words, 57 % for title cues, 41 % for one random wrong word, 33 % for a related wrong word, and 22 % for paraphrases.
Full benchmark history and methodology are in [docs/testing.md](https://github.com/Svyk/roam-strata/blob/main/docs/testing.md).

## Credit

The idea of ranking a result by where the words meet in the outline, and the scoring rule (1000 points per word, divided by 10 for each level down), are Alexander Rink's, from his thread of February 1, 2022:
https://x.com/rcvd_io/status/1488609443952705542

## Not yet

- An inline `{{strata}}` block
- Editing in the preview
- Phones: Roam's phone layout has no Command Palette, so there is no way to open Strata there yet

## License

[MIT](https://github.com/Svyk/roam-strata/blob/main/LICENSE) for the code. The overview video and the screenshots are not under the MIT license.
