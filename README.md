# Strata

Strata is a Roam Research extension. It finds where the words of a search meet in the outline, when no single block holds them all.

## How it works

Roam's built-in search matches each block on its own. Strata walks up from each matching block or page title and finds nodes that have every search term inside themselves or within `Levels` steps below them.

Each term scores `1000 / 10^mark`, where `mark` is how many levels below the result the nearest hit sits (`0` in the node itself, `1` in a child, `2` in a grandchild). Results are sorted by total points, newest node first on ties. A result is hidden when a result below it has more points (equal points both stay).

Example for the search `pepper salt steak`:

1. One block `Salted pepper Steak` — marks `0, 0, 0` → **3000** points.
2. Block `Pepper Steak` with child `Add Salt to it.` — marks `0, 1, 0` → **2100** points.
3. Block `Chili and Lime salad` with children `Salt and pepper the dressing` and `Tastes good with:` (child `Steak`) — marks `1, 1, 2` → **210** points.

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
- Unquoted terms shorter than 2 characters are ignored.
- Stop words (`a an and are as at be by for from in is it of on or that the this to was with`) are ignored unless quoted, or unless nothing else would be left.
- At most 8 included terms and 4 excluded terms; extra terms are ignored and listed in the status line.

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
| `Esc` | Close the window |

Click a row to open it, or click an evidence line to open that evidence block. Click the backdrop to close. Closing the window clears the outline and term caches, disconnects preview observers, and removes Strata's preview highlights.

Long result lines show a short window around each matched term in the block, joined by ` … `. Row text is shown with Roam emphasis markers (`**`, `__`, `^^`, `~~`) removed.

## Settings

Open **Settings → Strata**:

| Setting | Default | Description |
|---|---|---|
| Levels | `4` | Depth below a result where terms can meet (`2` to `8`). |
| Search code blocks | Off | Include fenced code blocks (` ``` `) in searches. |
| Preview | On | Show a read-only preview of the selected result on the right (hidden below 760 px). |
| Follow block references | On | Count a referenced block as one level below the block that references it. |

## AI tool

Strata publishes one read-only tool on `window.RoamExtensionTools["roam-strata"]` (group `Search`) for Tool Hub (Roam chat and local MCP):

- `strata_search`
  - `query` (string, required): search terms, `"exact phrases"`, `-exclude`
  - `levels` (integer `2`–`8`, optional): overrides the Levels setting
  - `limit` (integer `1`–`25`, optional, default `10`): maximum results returned
- Returns `{ ok, query, levels, total, missing, results }`. Each result has `uid`, `type` (`"block"` or `"page"`), `page`, `path`, `text`, `points`, and `evidence` (`uid`, `text`, `levels_down`, `terms`, `via_reference`). When `total` is `0`, `results` is empty and `closest` returns near misses with the same shape plus `without`. Texts are cut at 300 characters.

## Not in v0.2

- Sibling distance
- Typo tolerance
- Saved searches or an inline `{{strata}}` block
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
