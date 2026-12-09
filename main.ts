// main.ts — Token Radar entry point (radar-3 rebuild, 9 Dec 2026).
// SPDX-License-Identifier: MIT
//
// Usage:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
//   (no --input: defaults to $MAKEFUN_INPUT_DIR — the grader runs bare
//   `node /bot/main.ts` with the sealed snapshot mounted at /input)
//
// Writes out/board.json (the gate rows), out/data.js (dashboard data),
// out/dashboard/ (the dashboard source), out/screenshots/ (copied from the
// repo's screenshots/), and out/dossier.json (via the kit's buildDossier).
// The dossier is written only when screenshots are present; without them the
// pipeline still writes the board, data, and dashboard and prints a warning,
// so screenshots can be captured from the rendered dashboard first.

import { buildDossier } from './vendor/makefun-board.ts';
import { loadSnapshot, buildBoard } from './lib/model.ts';
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  copyFileSync,
  existsSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)));
const OUT_DIR = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

function parseInput(argv: string[]): string {
  const idx = argv.indexOf('--input');
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  // The grader runs bare `node /bot/main.ts` with no arguments; the sealed
  // snapshot is mounted at MAKEFUN_INPUT_DIR (/input). loadSnapshot() already
  // accepts a directory (it reads snapshot.json inside it).
  const envDir = process.env.MAKEFUN_INPUT_DIR;
  if (envDir) {
    return envDir;
  }
  throw new Error('usage: node main.ts --input <snapshot.json|directory> (or set MAKEFUN_INPUT_DIR)');
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

/**
 * Self-check the board before anything is written: the pipeline must never
 * silently emit a board that breaks the gate contract. Throws on the first
 * violation so a bad run fails loudly instead of producing a bad dossier.
 */
function verifyBoard(board: ReturnType<typeof buildBoard>, snapshot: ReturnType<typeof loadSnapshot>): void {
  const fail = (msg: string): never => { throw new Error(`board verification failed: ${msg}`); };
  if (board.rows.length !== 226) fail(`expected 226 rows, got ${board.rows.length}`);
  if (board.live.length !== 24) fail(`expected 24 live set aside, got ${board.live.length}`);
  const seen = new Set<string>();
  for (let i = 0; i < board.rows.length; i++) {
    const r = board.rows[i];
    if (r.rank !== i + 1) fail(`rank ${r.rank} at position ${i + 1}`);
    if (seen.has(r.slug)) fail(`duplicate slug ${r.slug}`);
    seen.add(r.slug);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      fail(`bad implied value for ${r.slug}: ${r.implied_value_usd}`);
    }
    if (i > 0 && r.implied_value_usd > board.rows[i - 1].implied_value_usd) {
      fail(`rows not sorted by implied value at ${r.slug}`);
    }
    const recomputed = Math.round(r.tvl_usd * r.multiple * r.growth * r.maturity * r.chain_factor);
    if (recomputed !== r.implied_value_usd) fail(`recompute mismatch for ${r.slug}`);
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      fail(`farm steps out of range for ${r.slug}: ${r.farm_steps.length}`);
    }
    for (const step of r.farm_steps) {
      if (step.length < 20 || step.length > 600) fail(`farm step length for ${r.slug}: ${step.length}`);
      if (/https?:\/\//.test(step)) fail(`farm step contains a URL for ${r.slug}`);
    }
  }
  const watchlist = new Set(snapshot.watchlist);
  for (const slug of watchlist) {
    if (!seen.has(slug)) fail(`watchlist protocol missing from board: ${slug}`);
  }
}

function main(): void {
  const input = parseInput(process.argv.slice(2));
  const snapshot = loadSnapshot(input);
  const board = buildBoard(snapshot);
  verifyBoard(board, snapshot);

  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(join(OUT_DIR, 'dashboard'), { recursive: true });
  mkdirSync(join(OUT_DIR, 'screenshots'), { recursive: true });

  // Gate rows: the board as the checker reads it, plus the model inputs the
  // dashboard needs to recompute and verify every implied value.
  const gateRows = board.rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    multiple: r.multiple,
    comparable_count: r.comparable_count,
    fallback: r.fallback,
    growth: r.growth,
    maturity: r.maturity,
    chain_factor: r.chain_factor,
    change_7d: r.change_7d,
    age_days: r.age_days,
  }));
  writeFileSync(join(OUT_DIR, 'board.json'), JSON.stringify({ rows: gateRows }, null, 2) + '\n');

  const payload = {
    as_of: board.as_of,
    floor_usd: board.floor_usd,
    overall_median: board.overall_median,
    overall_comparable_count: board.overall_comparable_count,
    categories: board.categories,
    rows: gateRows,
    live: board.live,
  };
  writeFileSync(
    join(OUT_DIR, 'data.js'),
    `// Token Radar data — generated by main.ts from the sealed snapshot.\nwindow.TOKEN_RADAR = ${JSON.stringify(payload)};\n`,
  );

  // Dashboard source (written fresh for this rebuild).
  for (const file of ['index.html', 'app.js', 'app.css']) {
    const src = join(REPO_DIR, 'dashboard', file);
    if (!existsSync(src)) throw new Error(`missing dashboard source: ${src}`);
    copyFileSync(src, join(OUT_DIR, 'dashboard', file));
  }

  // Screenshots (captured fresh from the rendered dashboard).
  const shotDir = join(REPO_DIR, 'screenshots');
  const shots = existsSync(shotDir)
    ? readdirSync(shotDir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort()
    : [];
  for (const shot of shots) {
    copyFileSync(join(shotDir, shot), join(OUT_DIR, 'screenshots', shot));
  }

  // Dossier: byte-for-byte the kit library's output from /output.
  let dossierBytes = 0;
  if (shots.length > 0) {
    // Screenshots must stay within the gate limits (<=512 KiB each).
    for (const shot of shots) {
      const size = readFileSync(join(OUT_DIR, 'screenshots', shot)).length;
      if (size > 512 * 1024) {
        throw new Error(`screenshot too large: ${shot} is ${size} bytes (limit 512 KiB)`);
      }
    }
    const dossier = buildDossier(OUT_DIR, { text_max_bytes: 65536 });
    if (dossier.length > 1.5 * 1024 * 1024) {
      throw new Error(`dossier too large: ${dossier.length} bytes (limit 1.5 MiB)`);
    }
    writeFileSync(join(OUT_DIR, 'dossier.json'), dossier);
    dossierBytes = dossier.length;
  } else {
    console.warn('warning: no screenshots in screenshots/ — dossier.json skipped; capture them, then re-run.');
  }

  console.log(`snapshot as_of: ${board.as_of} (${snapshot.protocols.length} protocols)`);
  console.log(`overall median mcap/TVL: ${board.overall_median.toFixed(4)} (n=${board.overall_comparable_count})`);
  console.log(`board rows: ${board.rows.length} (watchlist ${board.rows.filter((r) => snapshot.watchlist.includes(r.slug)).length} + early ${board.rows.length - board.rows.filter((r) => snapshot.watchlist.includes(r.slug)).length})`);
  console.log(`live set aside: ${board.live.length}`);
  console.log('top 5:');
  for (const r of board.rows.slice(0, 5)) {
    console.log(`  ${r.rank}. ${r.name} — ${money(r.implied_value_usd)} (TVL ${money(r.tvl_usd)}, x${r.multiple.toFixed(3)})`);
  }
  console.log(`screenshots: ${shots.length} (${shots.join(', ') || 'none'})`);
  console.log(`dossier: ${dossierBytes > 0 ? `${dossierBytes} bytes` : 'skipped'}`);
  console.log(`output: ${OUT_DIR}`);
}

main();
