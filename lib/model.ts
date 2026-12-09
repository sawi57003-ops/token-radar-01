// lib/model.ts — Token Radar scoring model for the token-radar-01 competition.
// Fresh authoring for the radar-3 rebuild (9 Dec 2026). SPDX-License-Identifier: MIT.
//
// The model prices pre-token DeFi protocols from a sealed DefiLlama snapshot
// (as_of 2026-11-14, 758 protocols). A protocol's implied token value is:
//
//   implied = TVL x category multiple x growth x maturity x chain diversity
//
// - category multiple: the median mcap/TVL of the tokens that already trade in
//   the same category, shrunk toward the overall median by weight n/(n+3),
//   where n is the number of trading comparables in the category. A category
//   with no trading token falls back to the overall median. The multiple is
//   clamped to [0.02, 1.00]. The shrinkage exists so a thin category blends
//   toward the market instead of flipping wholesale to a single outlier.
// - growth: 1 + clamp(change_7d, -60, 120) / 100 x 0.5. A protocol whose TVL
//   is flat gets 1.00; a missing 7d change is treated as 0.
// - maturity: 0.6 + min(age_days, 1095) / 1095 x 0.4, where age is listed_at
//   to the snapshot date. A protocol with no listing date is assumed 365 days.
// - chain diversity: min(1.09, 1 + 0.015 x min(chains - 1, 6)) — +1.5% per
//   extra chain, capped at +9%.
//
// The board ranks 226 pre-token protocols: the 40 watchlist entries (TVL >=
// $50M, no token) plus the 186 largest remaining pre-token protocols below
// the $50M floor, by implied value descending. The 24 protocols that already
// have a live token are set aside and shown separately, never ranked.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export interface SnapshotProtocol {
  id: string;
  name: string;
  slug: string;
  chains: string[];
  category: string;
  listed_at: string | null;
  symbol: string | null;
  gecko_id: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface CategoryMultiple {
  category: string;
  multiple: number;
  categoryMedian: number | null;
  comparableCount: number;
  fallback: boolean;
}

export interface ScoredProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  implied_value_usd: number;
  rank: number;
  multiple: number;
  comparable_count: number;
  fallback: boolean;
  growth: number;
  maturity: number;
  chain_factor: number;
  change_7d: number | null;
  age_days: number;
  listed_at: string | null;
  farm_steps: string[];
}

export interface LiveProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number;
}

export interface BoardResult {
  as_of: string;
  floor_usd: number;
  overall_median: number;
  overall_comparable_count: number;
  categories: CategoryMultiple[];
  rows: ScoredProtocol[];
  live: LiveProtocol[];
}

export const MAX_MULTIPLE = 1.0;
export const MIN_MULTIPLE = 0.02;
export const SHRINKAGE_PRIOR = 3;
export const WATCHLIST_TARGET = 40;
export const EARLY_TARGET = 186;
export const LIVE_TARGET = 24;
export const MATURITY_CAP_DAYS = 1095;
export const MATURITY_BASE = 0.6;
export const UNKNOWN_AGE_DAYS = 365;

/** Clamp a number into [lo, hi]. */
export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Median of a numeric array; null when empty. */
export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A protocol is pre-token when it has neither a CoinGecko id nor a symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Load a snapshot from a file or from a directory containing snapshot.json.
 * Throws on a missing file or a malformed payload.
 */
export function loadSnapshot(inputPath: string): Snapshot {
  const path = existsSync(inputPath) && !inputPath.endsWith('.json')
    ? join(inputPath, 'snapshot.json')
    : inputPath;
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Snapshot;
  if (!raw || typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols)) {
    throw new Error(`snapshot at ${path} is missing as_of or protocols`);
  }
  if (!Array.isArray(raw.watchlist)) raw.watchlist = [];
  if (typeof raw.floor_usd !== 'number') raw.floor_usd = 50_000_000;
  return raw;
}

/**
 * Overall median mcap/TVL across every protocol in the snapshot that has a
 * market cap and a positive TVL. This is the shrinkage target.
 */
export function overallMedianOf(protocols: SnapshotProtocol[]): {
  median: number;
  count: number;
} {
  const ratios = protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => (p.mcap_usd as number) / p.tvl_usd);
  const median = medianOf(ratios);
  if (median === null) throw new Error('snapshot has no token protocols to price from');
  return { median, count: ratios.length };
}

/**
 * Category multiples. For each category, take the median mcap/TVL of its
 * trading tokens and shrink it toward the overall median:
 *   multiple = clamp((n * categoryMedian + 3 * overall) / (n + 3), 0.02, 1.00)
 * Categories with no trading token fall back to the overall median.
 */
export function categoryMultiples(
  protocols: SnapshotProtocol[],
  overall: number,
): Map<string, CategoryMultiple> {
  const byCategory = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const list = byCategory.get(p.category) ?? [];
    list.push(p.mcap_usd / p.tvl_usd);
    byCategory.set(p.category, list);
  }
  const out = new Map<string, CategoryMultiple>();
  const categories = new Set(protocols.map((p) => p.category));
  for (const category of categories) {
    const ratios = byCategory.get(category) ?? [];
    const n = ratios.length;
    const catMedian = medianOf(ratios);
    const multiple =
      n === 0 || catMedian === null
        ? clamp(overall, MIN_MULTIPLE, MAX_MULTIPLE)
        : clamp(
            (n * catMedian + SHRINKAGE_PRIOR * overall) / (n + SHRINKAGE_PRIOR),
            MIN_MULTIPLE,
            MAX_MULTIPLE,
          );
    out.set(category, {
      category,
      multiple,
      categoryMedian: catMedian,
      comparableCount: n,
      fallback: n === 0,
    });
  }
  return out;
}

/** Growth factor from the 7-day TVL change, dampened by half. */
export function growthFactor(change7d: number | null): number {
  const change = change7d === null ? 0 : change7d;
  return 1 + (clamp(change, -60, 120) / 100) * 0.5;
}

/** Maturity factor from age in days; unknown listing date assumes 365 days. */
export function maturityFactor(ageDays: number): number {
  return MATURITY_BASE + (Math.min(ageDays, MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS) * 0.4;
}

/** Chain-diversity factor: +1.5% per extra chain, capped at +9%. */
export function chainFactor(chains: string[]): number {
  return Math.min(1.09, 1 + 0.015 * Math.min(chains.length - 1, 6));
}

/** Age in days from listed_at to the snapshot date; 365 when unknown. */
export function ageDays(listedAt: string | null, asOf: string): number {
  if (!listedAt) return UNKNOWN_AGE_DAYS;
  const listed = new Date(listedAt + 'T00:00:00Z').getTime();
  const snapshot = new Date(asOf + 'T00:00:00Z').getTime();
  const days = Math.floor((snapshot - listed) / 86_400_000);
  return Math.max(0, days);
}

// ---------------------------------------------------------------------------
// Farm plans. Steps are generated generically from the protocol's category
// and chains — no per-protocol special-casing, no URLs anywhere.
// ---------------------------------------------------------------------------

interface CategoryAction {
  /** Imperative phrase for the core on-chain action, e.g. "Deposit funds into a vault curated by". */
  act: string;
  /** The position the action creates, e.g. "vault shares". */
  asset: string;
  /** Where the position is visible, e.g. "the vault page". */
  place: string;
}

const CATEGORY_ACTIONS: Record<string, CategoryAction> = {
  'Risk Curators': {
    act: 'Deposit funds into a vault curated by',
    asset: 'vault shares',
    place: 'the vault page',
  },
  'Onchain Capital Allocator': {
    act: 'Allocate capital into a vault managed by',
    asset: 'an allocation position',
    place: 'the allocator vault',
  },
  Lending: {
    act: 'Supply assets as collateral to',
    asset: 'a lending position',
    place: 'the lending market',
  },
  Dexs: {
    act: 'Swap tokens and add liquidity on',
    asset: 'a liquidity position',
    place: 'a trading pool',
  },
  'Liquid Staking': {
    act: 'Stake tokens with',
    asset: 'a liquid staking token',
    place: 'the staking page',
  },
  'Liquid Restaking': {
    act: 'Restake tokens with',
    asset: 'a liquid restaking token',
    place: 'the restaking page',
  },
  Restaking: {
    act: 'Restake tokens with',
    asset: 'a restaking position',
    place: 'the restaking page',
  },
  Bridge: {
    act: 'Bridge a small amount through',
    asset: 'a completed bridge transfer',
    place: 'a supported route',
  },
  'Cross Chain': {
    act: 'Move assets across chains with',
    asset: 'a completed cross-chain transfer',
    place: 'a supported route',
  },
  CDP: {
    act: 'Lock collateral and mint the stablecoin from',
    asset: 'a collateralised debt position',
    place: 'the vault',
  },
  RWA: {
    act: 'Buy a tokenised real-world-asset position from',
    asset: 'an RWA token',
    place: 'the asset page',
  },
  Yield: {
    act: 'Deposit into a yield vault run by',
    asset: 'a yield position',
    place: 'the vault',
  },
  Derivatives: {
    act: 'Open a small position on',
    asset: 'an open derivatives position',
    place: 'the trading terminal',
  },
  'Perp Dex': {
    act: 'Open a small perpetual position on',
    asset: 'an open perp position',
    place: 'the trading terminal',
  },
  'Prediction Market': {
    act: 'Place a small prediction on',
    asset: 'an open prediction',
    place: 'a live market',
  },
  'NFT Marketplace': {
    act: 'List or buy an NFT on',
    asset: 'a marketplace trade',
    place: 'a collection page',
  },
  Options: {
    act: 'Open a small options position on',
    asset: 'an open options position',
    place: 'the options board',
  },
  Insurance: {
    act: 'Buy cover from',
    asset: 'an active cover policy',
    place: 'the cover page',
  },
  Chain: {
    act: 'Bridge funds to the chain and use a flagship app on',
    asset: 'on-chain activity',
    place: 'the chain',
  },
};

const GENERIC_ACTION: CategoryAction = {
  act: 'Use the core feature of',
  asset: 'an active position',
  place: 'the app',
};

/**
 * Five farm steps for a protocol, generated from its category and chains.
 * Every step is 20-600 characters and contains no URL.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const action = CATEGORY_ACTIONS[p.category] ?? GENERIC_ACTION;
  const chain = p.chains[0] ?? 'its main chain';
  const steps = [
    `Open ${p.name}'s official app and read its documentation first: what the protocol does, which chain it runs on, and whether a points, quest, or rewards program is live right now.`,
    `${action.act} ${p.name} on ${chain} and confirm ${action.asset} shows up in your wallet and the position is visible in ${action.place}.`,
    `Do the same core action again on a different day, with a different amount or a different route, so the activity reads as sustained use rather than a single one-off transaction.`,
    `Complete ${p.name}'s off-chain tasks if any are live: follow its official social accounts, join its community channel, and finish any listed quests or forms.`,
    `Keep the position open, check it weekly, and save screenshots plus transaction hashes of every action so you can prove the activity if a snapshot or claim form asks for it.`,
  ];
  for (const step of steps) {
    if (step.length < 20 || step.length > 600) {
      throw new Error(`farm step out of range for ${p.slug}: ${step.length} chars`);
    }
    if (/https?:\/\//.test(step)) {
      throw new Error(`farm step contains a URL for ${p.slug}`);
    }
  }
  return steps;
}

/** Score one pre-token protocol into a board row (rank assigned later). */
export function scoreProtocol(
  p: SnapshotProtocol,
  multiples: Map<string, CategoryMultiple>,
  asOf: string,
): Omit<ScoredProtocol, 'rank'> {
  const entry = multiples.get(p.category);
  if (!entry) throw new Error(`no multiple for category ${p.category}`);
  const age = ageDays(p.listed_at, asOf);
  const growth = growthFactor(p.change_7d);
  const maturity = maturityFactor(age);
  const cf = chainFactor(p.chains);
  const implied = Math.round(p.tvl_usd * entry.multiple * growth * maturity * cf);
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    implied_value_usd: implied,
    multiple: entry.multiple,
    comparable_count: entry.comparableCount,
    fallback: entry.fallback,
    growth,
    maturity,
    chain_factor: cf,
    change_7d: p.change_7d,
    age_days: age,
    listed_at: p.listed_at,
    farm_steps: farmSteps(p),
  };
}

/**
 * Build the full board: 40 watchlist rows plus the 186 largest remaining
 * pre-token protocols below the floor, ranked by implied value descending.
 * Live-token protocols are set aside (top 24 by market cap) and never ranked.
 */
export function buildBoard(snapshot: Snapshot): BoardResult {
  const { median: overall, count: overallCount } = overallMedianOf(snapshot.protocols);
  const multiples = categoryMultiples(snapshot.protocols, overall);
  const watchlist = new Set(snapshot.watchlist);

  const preToken = snapshot.protocols.filter(isPreToken);
  const watchRows = preToken.filter((p) => watchlist.has(p.slug));
  if (watchRows.length !== WATCHLIST_TARGET) {
    throw new Error(
      `watchlist coverage: expected ${WATCHLIST_TARGET} pre-token watchlist protocols, found ${watchRows.length}`,
    );
  }
  const early = preToken
    .filter((p) => !watchlist.has(p.slug) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, EARLY_TARGET);
  if (early.length !== EARLY_TARGET) {
    throw new Error(`early set: expected ${EARLY_TARGET}, found ${early.length}`);
  }

  const scored = [...watchRows, ...early]
    .map((p) => scoreProtocol(p, multiples, snapshot.as_of))
    .sort((a, b) => {
      if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
      if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
      return a.slug.localeCompare(b.slug);
    });
  const rows: ScoredProtocol[] = scored.map((row, i) => ({ ...row, rank: i + 1 }));

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
    .slice(0, LIVE_TARGET)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      mcap_tvl: (p.mcap_usd as number) / p.tvl_usd,
    }));

  return {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    overall_median: overall,
    overall_comparable_count: overallCount,
    categories: [...multiples.values()].sort((a, b) => a.category.localeCompare(b.category)),
    rows,
    live,
  };
}
