# Token Radar — radar-3

Pre-token protocols ranked by implied value. An entry for
[make.fun's token-radar-01](https://make.fun/bounty/token-radar-01)
("Build the best token launch radar", $1,325).

## What it does

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama
snapshot (`input/snapshot.json`, 758 protocols at or above $5M TVL,
fetched 2026-11-14), scores every pre-token protocol, and writes the
ranked board to `out/board.json` plus a static dashboard and a dossier.

## The model (radar-3)

A token is worth what the market already pays for tokens like it.

- **Category multiple**: the median mcap/TVL of the tokens that already
  trade in the same category, **shrunk toward the overall median** by
  weight `n/(n+3)` — so a thin category blends toward the market instead
  of flipping wholesale to it. Clamped to [0.02, 1.00].
- **Growth**: `1 + clamp(change_7d, -60, 120)/100 × 0.5`.
- **Maturity**: `0.6 + min(age_days, 1095)/1095 × 0.4` (unknown age: 365d).
- **Chain diversity**: `min(1.09, 1 + 0.015 × min(chains − 1, 6))`.
- **Implied value**: `round(TVL × multiple × growth × maturity × chains)`.

No protocol name is special-cased. Every row carries its own multiple,
comparable count, fallback flag, and all four multipliers, so a reader
can see exactly what priced it.

## The board

- **40 watchlist protocols** (≥ $50M TVL, no token on record) — fully covered.
- **186 early rows** below the floor, by TVL — the long tail the radar
  exists to find.
- **226 rows total**, ranked by implied value.
- **24 live-token protocols** set aside with their real market caps.

Top of the board: Steakhouse Financial ($972.6M implied), Gauntlet
($579.3M), Veda ($185.0M).

## The dashboard

`dashboard/` is a static page (no network, no framework). It shows the
Top 10 spotlight, the full filterable/sortable board, a per-protocol
detail view with the model's own inputs and a farm plan, the live-token
view, and the model formula. The page recomputes each row from the
snapshot figures and checks the number `board.json` carries.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Requires Node.js 22.18+. Writes `out/board.json`, `out/data.js`,
`out/dashboard/`, `out/screenshots/` and `out/dossier.json`.

## License

MIT.
