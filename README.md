# Token Radar

Which pre-token DeFi protocol is worth farming next? Token Radar prices every
pre-token protocol in a sealed DefiLlama snapshot the way a live token would
be priced — its TVL times the mcap/TVL multiple its category actually trades
at — and shows a reader how to farm each one.

Snapshot: DefiLlama, 14 Nov 2026 — 758 protocols, 40 watchlist entries.
Board: 226 rows (40 watchlist + 186 early), 24 live-token protocols set
aside and shown separately, never ranked.

## The model

```
implied value = TVL x category multiple x growth x maturity x chain diversity
```

- **Category multiple.** The median mcap/TVL of the tokens that already
  trade in the same category, shrunk toward the overall median (0.169, n=144)
  by weight n/(n+3), where n is the number of trading comparables. A
  category with no trading token falls back to the overall median. Clamped to
  [0.02, 1.00]. The shrinkage stops a thin category from flipping wholesale
  to a single outlier.
- **Growth.** 1 + clamp(7-day TVL change, -60%, +120%) / 100 x 0.5. Flat TVL
  scores 1.00; a missing change counts as 0.
- **Maturity.** 0.6 + min(age in days, 1095) / 1095 x 0.4. Older protocols are
  worth more per TVL dollar; unknown listing dates assume 365 days.
- **Chain diversity.** min(1.09, 1 + 0.015 x min(chains - 1, 6)) — +1.5% per
  extra chain, capped at +9%.

Top of the board: Steakhouse Financial ($2.06B implied), Gauntlet ($1.23B),
Nonce Capital ($266.2M), RockawayX ($187.7M), Hyperithm ($164.2M).

## Farm plans

Every board row carries a five-step farm plan, generated from the
protocol's category and chains — no per-protocol special-casing, no URLs:
read the docs, make the core on-chain action, repeat it on a different day,
complete the off-chain tasks, and keep the position open with receipts.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22+ stdlib only. Writes `out/board.json` (the 226 gate rows),
`out/data.js` (dashboard data), `out/dashboard/` (the dashboard source),
`out/screenshots/` (copied from `screenshots/`), and `out/dossier.json`
(via the kit's `buildDossier`). The pipeline self-checks the board before
writing anything — ranks, watchlist coverage, recomputation of every implied
value, farm-step lengths, no URLs — and fails loudly on a violation. The
dashboard recomputes every implied value from the snapshot figures in the
browser and reports whether the board matches.

## Dashboard

Top 10 spotlight, a filterable/sortable board, per-protocol detail with the
full model breakdown and farm plan, the 24 live-token protocols set aside,
and the model formula. Open `out/dashboard/index.html`, or
`dashboard/index.html` with `data.js` next to it. `?slug=<slug>` opens a
protocol's detail; `?category=<name>` filters the board;
`?view=board|detail|filtered` puts a section at the top for screenshots.

## Layout

- `main.ts` — entry point: loads the snapshot, builds the board, writes the
  outputs, builds the dossier.
- `lib/model.ts` — the scoring model and farm-plan generator.
- `dashboard/` — the dashboard source (index.html, app.js, app.css).
- `screenshots/` — the three dossier screenshots (board, Steakhouse detail,
  Lending filter), 1440x900 JPEG.
- `vendor/makefun-board.ts` — the kit's dossier library, unchanged.
- `out/` — build output (gitignored).

## License

MIT — see LICENSE.
