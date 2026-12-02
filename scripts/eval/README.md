# Strata Known-Item Evaluation Harness

Offline ranking harness for Strata v0.3 (spec §7). Not part of `npm run check`.

## Requirements

- **Node ≥ 22** for `export.mjs` (uses global `WebSocket` and `fetch`; zero extra dependencies).
- **Node ≥ 20** for `run.mjs`.
- Roam Desktop running with CDP enabled on `http://127.0.0.1:9223`.

## 1. Export a graph snapshot

```sh
node scripts/eval/export.mjs --graph <GraphName> [--out <file>] [--cdp http://127.0.0.1:9223]
```

- Selects the CDP `page` target whose title starts with `<GraphName>`.
- Writes `{ nodes: [{ id, uid, parent, text, isPage, time, refs }] }` JSON.
- By default writes to `<os.tmpdir()>/strata-eval-<random>/<GraphName>.json` with directory mode `0o700` and file mode `0o600`, and prints the path to stdout.

## 2. Run the evaluation

Ranking-order comparison:

```sh
node scripts/eval/run.mjs --snapshot <file> [--queries 500] [--seed 1] [--levels 4] [--delete] [--json]
```

Recall scenarios (`precise`, `gist`, `form`, `typo`, `intrusion`, `related`, `title`, `link`, `gist-date`, plus external `paraphrase` with `--paraphrase <file>`):

```sh
node scripts/eval/run.mjs --snapshot <file> --scenarios precise,gist,form,typo,intrusion,related,title,link,gist-date [--queries 200] [--seed 3] [--levels 4] [--delete] [--json]
```

For `intrusion`, `related`, and `title`, displayed position counts the lead group (`likely`) first, then results/near misses, then per-word groups. When `intrusion` or `related` is run, `odd word identified` is printed under the scenario table.

## 3. Live paraphrase evaluation over CDP (`live.mjs`)

Runs an external JSON file of `[{ targetUid, query }]` paraphrase queries inside a live Roam Desktop page (where `roamAlphaAPI.data.async.semanticSearch` is available), injecting the built `extension.js` bundle from a Blob URL with an in-memory `extensionAPI` (`__test: true`) and unloading/restoring globals afterwards:

```sh
node scripts/eval/live.mjs --graph <GraphName> --file <paraphrase.json> [--levels 4] [--cdp http://127.0.0.1:9223] [--bundle extension.js] [--json]
```

Reports `S@1`, `S@10`, `MRR`, and median latency for:
- `strata` (near side / Strata rows only, lead group first)
- `semantic` (filtered Roam semantic hits only)
- `layout` (mirrors spec v0.6.1 §2: on weak searches — no Strata rows or best Strata result `< 50` points — near-side rows 1–5 then 5 `By meaning:` rows then the rest when `nearFirst`, or 5 `By meaning:` rows then the whole near side otherwise; on non-weak searches, Strata rows 1–10, then 10 `By meaning:` rows, then Strata rows 11+)

A hit counts when the row is the target or inside its subtree within 4 levels. Never writes graph text to disk; prints only metrics.

### Encrypted graphs (`Svy`)

`Svy` is encrypted. Never leave its plaintext snapshot on disk — always pass `--delete` (removes the snapshot file and its empty `strata-eval-*` temp directory even if the run exits with an error):

```sh
SNAP=$(node scripts/eval/export.mjs --graph Svy)
node scripts/eval/run.mjs --snapshot "$SNAP" --delete
```

For unencrypted graphs (e.g. `Readwisenotes`), `--delete` is also recommended once you finish comparing runs:

```sh
SNAP=$(node scripts/eval/export.mjs --graph Readwisenotes)
node scripts/eval/run.mjs --snapshot "$SNAP" --queries 500 --seed 1 --delete
```

## Variants and metrics

For each ranking order variant (`v0.2`, `default`, `sig-before-qual`, `no-significance`, `no-quality` — defined in `ORDER_VARIANTS` at the top of `scripts/eval/run.mjs`), `run.mjs` reports:

- **MRR** (mean reciprocal rank of target `T`)
- **S@1** (`success@1`)
- **S@10** (`success@10`)
- **Med ms** (median query latency in milliseconds)

Reported both `overall` and per `k ∈ {2, 3, 4}`, as a plain-text table (default) or JSON (`--json`).

## Smoke test on synthetic fixture

```sh
node scripts/eval/run.mjs --snapshot test/fixtures/eval-snapshot.json --queries 50 --seed 1
```
