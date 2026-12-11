/**
 * src/services/draw.js — Seeded random draws + rank-based weighting.
 *
 * Purpose: pure draw/weighting logic (no I/O), so it is unit-testable and
 * deterministic: the same seed always produces the same groups, given the
 * same universe ordering.
 *
 * Weight rule (implemented exactly as specified):
 *   - Default groupSize 10: base 5% each, remaining 50% distributed by rank
 *     proportional to (11 - rank). Rank 1 = 5% + 50%*10/55 = 14.09%,
 *     rank 10 = 5% + 50%*1/55 = 5.91%. Group sums to 100%.
 *   - Custom groupSize n (2-30): base 2% each, remaining = 100% - n*2%
 *     distributed by rank proportional to (n+1-rank), then iteratively
 *     capped at 30% with the surplus redistributed to uncapped holdings
 *     (respecting the 2% floor). Water-filling: cap the largest offender,
 *     redistribute among the rest, repeat until no holding exceeds 30%.
 *   - n < 4: the 30% cap makes 100% impossible (max n*30% < 100%: for n=2
 *     that is 60%, for n=3 it is 90%), so the rule falls back to EQUAL
 *     weights (100/n each) and returns equalFallback=true with a weightNote
 *     explaining why. (Equal weights deliberately exceed the 30% cap here —
 *     the cap and a 100% sum cannot both hold for n<4, and a 100% sum wins.)
 *
 * Ranking (same composite as the original experiment / v1):
 *   - mcPct: ascending-rank percentile of market cap (largest = 1.00).
 *   - pePct: among valid positive P/E only, ascending rank inverted
 *     (smallest valid P/E ≈ 1.00, largest valid = 1/k); missing/negative = 0.
 *   - composite = (mcPct + pePct) / 2; rank 1 = highest composite.
 *     Ties break by marketCap desc, then ticker asc.
 *
 * Key functions:
 *   - computeWeights(n) -> { weights, equalFallback, weightNote }
 *   - rankGroup(items) -> { holdings, equalFallback, weightNote }
 *   - pickGroups(tickers, groups, groupSize, seed) -> [ [ticker...], ... ]
 *   - mergeGroups(groups) -> merged holdings (equal weight per group,
 *     duplicate tickers summed), sorted by weight desc, re-ranked.
 */
'use strict';

const { hashSeed, mulberry32 } = require('../utils');

const WEIGHT_CAP = 0.30;
const WEIGHT_FLOOR_DEFAULT = 0.05; // n == 10
const WEIGHT_FLOOR_CUSTOM = 0.02; // n != 10

/**
 * Compute per-rank weights for a group of n holdings (rank 1 first).
 * Returns { weights: number[] (sum 1), equalFallback: boolean, weightNote: string|null }.
 */
function computeWeights(n) {
  if (!Number.isInteger(n) || n < 2 || n > 30) {
    throw new Error(`groupSize must be an integer between 2 and 30, got ${n}`);
  }

  // n < 4: n * 30% cap < 100%, so the capped rule cannot sum to 100%.
  // Fall back to equal weights (100/n each) and say so.
  if (n < 4) {
    return {
      weights: Array(n).fill(1 / n),
      equalFallback: true,
      weightNote: `groupSize ${n}: a 30% per-holding cap can sum to at most ${n * 30}% < 100%, so weights fall back to equal weights (${(100 / n).toFixed(2)}% each) instead of the rank-based rule.`,
    };
  }

  const base = n === 10 ? WEIGHT_FLOOR_DEFAULT : WEIGHT_FLOOR_CUSTOM;
  const score = (rank) => n + 1 - rank; // rank 1 scores n, rank n scores 1
  const weights = new Array(n).fill(0);
  const capped = new Set(); // ranks (1-based) already fixed at the cap

  // Water-filling loop: distribute what is left among uncapped ranks
  // proportional to score; cap the worst offender and repeat.
  for (;;) {
    const free = [];
    let fixedSum = 0;
    for (let r = 1; r <= n; r++) {
      if (capped.has(r)) fixedSum += WEIGHT_CAP;
      else free.push(r);
    }
    if (!free.length) break; // every holding capped (cannot happen for n >= 4)
    const distributable = 1 - fixedSum - free.length * base;
    const scoreSum = free.reduce((a, r) => a + score(r), 0);
    let worst = null;
    let worstExcess = 0;
    const tentative = new Map();
    for (const r of free) {
      const w = base + distributable * (score(r) / scoreSum);
      tentative.set(r, w);
      if (w > WEIGHT_CAP + 1e-12 && w - WEIGHT_CAP > worstExcess) {
        worst = r;
        worstExcess = w - WEIGHT_CAP;
      }
    }
    if (worst === null) {
      for (const r of free) weights[r - 1] = tentative.get(r);
      break;
    }
    weights[worst - 1] = WEIGHT_CAP;
    capped.add(worst);
  }

  // Correct floating-point residue so the group sums to exactly 1.0:
  // put the (<= 1e-12) remainder on the largest (rank-1) weight.
  const residual = 1 - weights.reduce((a, b) => a + b, 0);
  if (Math.abs(residual) > 0 && Math.abs(residual) < 1e-9) weights[0] += residual;

  return { weights, equalFallback: false, weightNote: null };
}

/**
 * Rank one group of items ({ ticker, company, marketCap, pe }) by the
 * market-cap + P/E composite and attach rank + weight to each holding.
 */
function rankGroup(items) {
  const n = items.length;
  const avgRankPct = (vals, asc = true) => {
    const order = vals.map((v, i) => ({ v, i })).sort((a, b) => (asc ? a.v - b.v : b.v - a.v));
    const pct = new Array(n).fill(0);
    let j = 0;
    while (j < order.length) {
      let k = j;
      while (k + 1 < order.length && order[k + 1].v === order[j].v) k++;
      const avgRank = (j + k) / 2 + 1; // 1-based average rank
      for (let t = j; t <= k; t++) pct[order[t].i] = avgRank / n;
      j = k + 1;
    }
    return pct;
  };
  const mcPct = avgRankPct(items.map((x) => (x.marketCap && x.marketCap > 0 ? x.marketCap : 0)), true);
  const validPe = items.map((x) => (typeof x.pe === 'number' && x.pe > 0 ? x.pe : null));
  const k = validPe.filter((v) => v !== null).length;
  const pePct = new Array(n).fill(0);
  if (k > 0) {
    const idx = validPe.map((v, i) => ({ v, i })).filter((o) => o.v !== null).sort((a, b) => a.v - b.v);
    idx.forEach((o, pos) => { pePct[o.i] = 1 - pos / k; }); // smallest valid -> 1.00, largest valid -> 1/k
  }
  const scored = items.map((x, i) => ({ ...x, mcPct: mcPct[i], pePct: pePct[i], composite: (mcPct[i] + pePct[i]) / 2 }));
  scored.sort((a, b) => (b.composite - a.composite) || ((b.marketCap || 0) - (a.marketCap || 0)) || a.ticker.localeCompare(b.ticker));
  const { weights, equalFallback, weightNote } = computeWeights(n);
  scored.forEach((x, i) => {
    x.rank = i + 1;
    x.weight = weights[i];
  });
  return { holdings: scored, equalFallback, weightNote };
}

/**
 * Draw `groups` groups of `groupSize` distinct tickers each from the
 * universe ticker list, using one seeded RNG stream (same as v1: a fresh
 * Fisher-Yates shuffle of the full pool per group). Deterministic for a
 * given seed + universe ordering.
 */
function pickGroups(tickers, groups, groupSize, seed) {
  const rnd = mulberry32(hashSeed(seed));
  const drawn = [];
  for (let g = 0; g < groups; g++) {
    const pool = [...tickers];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    drawn.push(pool.slice(0, groupSize));
  }
  return drawn;
}

/**
 * Merge groups into one ETF: equal weight per group, duplicate tickers
 * summed. Sorted by weight desc, re-ranked 1..m.
 */
function mergeGroups(groups) {
  const mergedMap = new Map();
  const groupCount = groups.length;
  for (const g of groups) {
    for (const h of g) {
      const w = h.weight / groupCount;
      if (mergedMap.has(h.ticker)) mergedMap.get(h.ticker).weight += w;
      else mergedMap.set(h.ticker, { ticker: h.ticker, company: h.company, marketCap: h.marketCap, pe: h.pe, weight: w });
    }
  }
  const merged = [...mergedMap.values()].sort((a, b) => b.weight - a.weight);
  merged.forEach((h, i) => { h.rank = i + 1; });
  return merged;
}

module.exports = { computeWeights, rankGroup, pickGroups, mergeGroups, WEIGHT_CAP };
