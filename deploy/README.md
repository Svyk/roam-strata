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

### Block references

When a block references another block (`((uid))`, embed, or alias), the referenced block counts as one level down. Words in the referenced block can meet words in the block that references it, even across pages. Evidence lines that came through a reference use `↗` instead of `↳`. Page links are not followed. Turn this off in Settings with **Follow block references**.

### Near misses

When a search with 3 or more words has zero exact results, Strata looks for the closest blocks missing one word. Each near-miss row notes `· without <word>` on its path line, and the status line shows `0 results · N close`. If one word appears nowhere in the graph, only that word is dropped; if two or more words appear nowhere, no near misses are shown.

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
- `in:word` without `[[` or `#` is an ordinary word, and an unclosed `[[` is plain text while you type.
- Unquoted terms shorter than 2 characters are ignored.
- Stop words (`a an and are as at be by for from in is it of on or that the this to was with`) are ignored unless quoted, or unless nothing else would be left.
- At most 8 included terms (words and page terms together) and 4 excluded terms; extra terms are ignored and listed in the status line.
- Other word forms: a plain unquoted word of letters only is also searched by its stem (`searches` → `search`, `planning` → `plan`, `stopped` → `stop`; endings `ies`, `ing`, `ed`, `es`, `s`, `ly`, with a minimum stem length). Results for the exact words come first. Results that need a stem follow under `Other word forms:`, and the status line shows `12 results · 5 by word form`. Quoted words, phrases, page terms and excluded words are never stemmed. Turn it off with **Match other word forms**.
- A longer word narrows the cached results of a shorter one you already typed, so typing on is cheap.
- Did you mean: when a word of 4 or more letters (or a `[[Page]]`) matches nothing, the status line offers the closest word or page title, for example `no "ezetimbe" · did you mean ezetimibe?`. Press `Tab` or click it to replace those words and search again.

## Usage and keys

Run **Strata: Search across blocks** from the Command Palette. There is no default hotkey; bind one in Roam's **Edit Hotkey** menu. Running the command while the window is open focuses the search input.

| Key | Action |
|---|---|
| `↑` / `↓` | Move selection |
| `PageUp` / `PageDown` | Move by 8 rows |
| `Alt+↓` / `Alt+↑` | Jump to next / previous finding in the preview |
| `Enter` | Run search immediately while pending, or open selected result in the main window |
| `Shift+Enter` | Open selected result in the right sidebar |
| `Alt+Enter` | Copy `((uid))` (or `[[Title]]` for a page) and keep the window open |
| `Tab` | Use the did-you-mean suggestion, when the status line offers one |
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
  - `query` (string, required): search terms, `"exact phrases"`, `-exclude`
  - `levels` (integer `2`–`8`, optional): overrides the Levels setting
  - `limit` (integer `1`–`25`, optional, default `10`): maximum results returned
- Returns `{ ok, query, levels, total, form_total, missing, scopes, hidden, suggestions, results }`, plus `missing_scopes` when an `in:` page does not exist. Hidden branches apply, and the order does not use your open history. `total` counts every result; `form_total` counts the ones found only through another word form, each marked `word_form: true` and listed after the exact ones. Each result has `uid`, `type` (`"block"` or `"page"`), `page`, `path`, `text`, `points`, and `evidence` (`uid`, `text`, `levels_down`, `terms`, `via_reference`, `quality`). When `total` is `0`, `results` is empty and `closest` returns near misses with the same shape plus `without`. Texts are cut at 300 characters.

## Not yet

- Sibling distance
- An inline `{{strata}}` block
- Following page links as edges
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
