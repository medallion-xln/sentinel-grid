#!/usr/bin/env node
/**
 * Sentinel Grid — Enterprise Grid v9 Neural Operations Policy (Zero-Dependency Node 22 ESM)
 *
 * Preserves `enterprise-grid-v8/` 100% untouched. Imports exact physics & hard-constraint checks
 * from `../enterprise-grid-v8/world.mjs` and `../enterprise-grid-v8/risk.mjs`.
 *
 * Trains TWO compact 2-layer neural policies on 25 STRICTLY DISJOINT training years
 * (seeds 100001..100025, 5 per regime family), freezes weights, then evaluates 100% BLIND
 * on all 30 frozen v8 test years (`../enterprise-grid-v8/seeds.json`) against:
 *   - Prime v8 (recorded baseline: $24,239,168/yr, 2.83 ms/day)
 *   - Adaptive Conventional ($24,238,443/yr, 2.08 ms/day)
 *   - Fixed Conventional ($24,307,729/yr, 2.03 ms/day)
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { opening, event, step, plans, backlog, sum, calendar, rng } from '../enterprise-grid-v8/world.mjs';
import { exposure } from '../enterprise-grid-v8/risk.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'enterprise-grid-v9-neural');
mkdirSync(outDir, { recursive: true });

const v8Seeds = JSON.parse(readFileSync(path.join(repoRoot, 'enterprise-grid-v8/seeds.json'), 'utf8'));
const v8AnnualCsv = readFileSync(path.join(repoRoot, 'enterprise-grid-v8/results/annual.csv'), 'utf8')
  .trim().split('\n').slice(1).map((line) => {
    const p = line.split(',');
    return { seed: Number(p[0]), mode: p[1], manager: p[2], profit: Number(p[3]), onTime: Number(p[6]), overtime: Number(p[21]) };
  });

// Strictly disjoint training years (none overlap v8Seeds 8,067,119..11,978,370)
const MODES = ['normal', 'surge', 'supply', 'capacity', 'compound'];
const TRAIN_YEARS = Array.from({ length: 25 }, (_, i) => ({
  seed: 100001 + i * 7919,
  mode: MODES[i % 5],
}));

const IN_DIM = 18;
const HIDDEN = 24;

function extractFeatures(s, today) {
  const sig = exposure(s, today, calendar);
  const calNow = calendar(today.day);
  const calNext = calendar(today.day + 1);
  return [
    sig.risk[0],
    sig.risk[1],
    sig.pressure,
    sig.peak - 1.0,
    s.loss[0],
    s.loss[1],
    backlog(s) / 10000,
    (s.trend - 5000) / 1000,
    (s.raw[0] - 8000) / 5000,
    (s.raw[1] - 8000) / 5000,
    (sum(s.stock) - 10000) / 6000,
    (sum(s.moving) - 5000) / 4000,
    (sum(today.demand) - 5000) / 2000,
    (today.supply[0] + today.supply[1] - 6000) / 3000,
    (today.cap[0] + today.cap[1] - 5000) / 2000,
    (sum(today.trucks) - 90) / 20,
    calNow - 1.0,
    calNext - 1.0,
  ];
}

function paramCount(outDim) {
  return IN_DIM * HIDDEN + HIDDEN + HIDDEN * outDim + outDim;
}

function forwardAction(w, x, outDim) {
  let off = 0;
  const h = new Float64Array(HIDDEN);
  for (let j = 0; j < HIDDEN; j++) {
    let acc = w[IN_DIM * HIDDEN + j];
    const row = j * IN_DIM;
    for (let i = 0; i < IN_DIM; i++) acc += w[row + i] * x[i];
    h[j] = Math.tanh(acc);
  }
  off = IN_DIM * HIDDEN + HIDDEN;
  let best = 0;
  let bestVal = -Infinity;
  for (let o = 0; o < outDim; o++) {
    let acc = w[off + HIDDEN * outDim + o];
    const row = off + o * HIDDEN;
    for (let j = 0; j < HIDDEN; j++) acc += w[row + j] * h[j];
    if (acc > bestVal) {
      bestVal = acc;
      best = o;
    }
  }
  return best;
}

function actionToPolicy(act, outDim) {
  if (outDim === 8) {
    return { ...plans[act], adaptive: true };
  }
  const adaptive = act < 8;
  return { ...plans[act % 8], adaptive };
}

function evalYear(w, outDim, { seed, mode }, detailed = false) {
  const s = opening();
  let profit = 0;
  let shipped = 0;
  let late = 0;
  let lost = 0;
  let overtime = 0;
  let violations = 0;
  let orders = 0;
  let missed = 0;
  let decMs = 0;

  for (let day = 0; day < 365; day++) {
    const e = event(day, seed, mode, false, 5000);
    const t0 = detailed ? performance.now() : 0;
    const x = extractFeatures(s, e);
    const act = forwardAction(w, x, outDim);
    const pol = actionToPolicy(act, outDim);
    if (detailed) decMs += performance.now() - t0;

    const r = step(s, e, pol, detailed);
    profit += r.profit;
    if (detailed) {
      orders += r.demand;
      shipped += r.shipped;
      late += r.late;
      lost += r.lost;
      missed += r.unmet;
      overtime += r.overtime;
      violations += r.violations.length;
    }
  }
  return {
    seed,
    mode,
    profit,
    shipped,
    onTimePct: detailed ? (100 * (orders - missed)) / Math.max(1, orders) : 0,
    overtime,
    violations,
    meanDecMs: detailed ? decMs / 365 : 0,
  };
}

function trainNES(outDim, generations = 55, popSize = 24, lr = 0.08, sigma = 0.14) {
  const nP = paramCount(outDim);
  const rand = rng(outDim === 8 ? 20261227 : 20261228);
  const gauss = () => {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const theta = new Float64Array(nP);
  for (let i = 0; i < nP; i++) theta[i] = gauss() * 0.1;

  let bestTheta = Float64Array.from(theta);
  let bestMean = -Infinity;

  for (let g = 0; g < generations; g++) {
    const sig = sigma * Math.pow(0.97, g);
    const half = popSize / 2;
    const epsList = [];
    const rewards = new Float64Array(popSize);
    // Use 10 rotating training years per generation (2 per regime family) for fast unbiased gradient
    const batch = [];
    for (let m = 0; m < 5; m++) {
      batch.push(TRAIN_YEARS[m + ((g * 2) % 5) * 5]);
      batch.push(TRAIN_YEARS[m + ((g * 2 + 1) % 5) * 5]);
    }

    for (let k = 0; k < half; k++) {
      const eps = new Float64Array(nP);
      for (let i = 0; i < nP; i++) eps[i] = gauss();
      epsList.push(eps);

      const wp = new Float64Array(nP);
      const wm = new Float64Array(nP);
      for (let i = 0; i < nP; i++) {
        wp[i] = theta[i] + sig * eps[i];
        wm[i] = theta[i] - sig * eps[i];
      }
      let rp = 0;
      let rm = 0;
      for (const y of batch) {
        rp += evalYear(wp, outDim, y, false).profit;
        rm += evalYear(wm, outDim, y, false).profit;
      }
      rewards[2 * k] = rp / batch.length;
      rewards[2 * k + 1] = rm / batch.length;
    }

    // Rank/z-score normalized NES update
    let meanR = 0;
    for (let k = 0; k < popSize; k++) meanR += rewards[k];
    meanR /= popSize;
    let varR = 0;
    for (let k = 0; k < popSize; k++) varR += (rewards[k] - meanR) ** 2;
    const stdR = Math.sqrt(varR / popSize) + 1e-6;

    for (let k = 0; k < half; k++) {
      const adv = (rewards[2 * k] - rewards[2 * k + 1]) / (2 * stdR);
      const eps = epsList[k];
      for (let i = 0; i < nP; i++) theta[i] += (lr / half) * adv * eps[i];
    }

    if ((g + 1) % 10 === 0 || g === generations - 1) {
      let fullTrain = 0;
      for (const y of TRAIN_YEARS) fullTrain += evalYear(theta, outDim, y, false).profit;
      fullTrain /= TRAIN_YEARS.length;
      if (fullTrain > bestMean) {
        bestMean = fullTrain;
        bestTheta = Float64Array.from(theta);
      }
      console.log(`  [v9 outDim=${String(outDim).padStart(2)}] gen ${String(g + 1).padStart(2)}/${generations} | 25-yr train profit = $${Math.round(fullTrain).toLocaleString()} (best $${Math.round(bestMean).toLocaleString()})`);
    }
  }
  return { weights: bestTheta, bestTrainProfit: bestMean };
}

function pairedBootstrap(deltas, draws = 5000) {
  const rand = rng(991122);
  const n = deltas.length;
  const means = new Float64Array(draws);
  for (let d = 0; d < draws; d++) {
    let acc = 0;
    for (let i = 0; i < n; i++) acc += deltas[Math.floor(rand() * n)];
    means[d] = acc / n;
  }
  means.sort();
  return {
    mean: Math.round(deltas.reduce((a, b) => a + b, 0) / n),
    ci95Low: Math.round(means[Math.floor(draws * 0.025)]),
    ci95High: Math.round(means[Math.floor(draws * 0.975)]),
    wins: deltas.filter((x) => x > 0).length,
    total: n,
  };
}

function main() {
  const t0 = performance.now();
  console.log('Training Enterprise Grid v9 Neural Policies on 25 strictly disjoint years...');
  const m8 = trainNES(8, 55, 24, 0.09, 0.16);
  const m16 = trainNES(16, 55, 24, 0.09, 0.16);

  // Freeze weights
  const weightsDoc = {
    version: 'enterprise-grid-v9-neural-v1',
    inDim: IN_DIM,
    hidden: HIDDEN,
    trainSeeds: TRAIN_YEARS,
    adaptive8: { outDim: 8, params: paramCount(8), weights: Array.from(m8.weights) },
    regime16: { outDim: 16, params: paramCount(16), weights: Array.from(m16.weights) },
  };
  const rawW = JSON.stringify(weightsDoc);
  const sha = createHash('sha256').update(rawW).digest('hex');
  writeFileSync(path.join(outDir, 'enterprise_v9_neural_weights.json'), rawW);

  // Blind holdout evaluation on ALL 30 frozen v8 test years!
  const v8ByKey = new Map();
  for (const row of v8AnnualCsv) v8ByKey.set(`${row.seed}:${row.manager}`, row);

  const evalModels = [
    ['v9_neural_adaptive8', m8.weights, 8],
    ['v9_neural_regime16', m16.weights, 16],
  ];

  const report = {
    weightsSha256: sha,
    weightsBytes: rawW.length,
    trainElapsedSec: Number(((performance.now() - t0) / 1000).toFixed(1)),
    holdoutYears: v8Seeds.length,
    baselines: {
      prime_v8: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:prime`).profit, 0) / v8Seeds.length),
      adaptive_conv: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:conventional`).profit, 0) / v8Seeds.length),
      fixed_conv: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:fixed`).profit, 0) / v8Seeds.length),
    },
    models: {},
  };

  for (const [name, w, outDim] of evalModels) {
    const rows = v8Seeds.map((y) => evalYear(w, outDim, y, true));
    const dPrime = rows.map((r) => r.profit - v8ByKey.get(`${r.seed}:prime`).profit);
    const dConv = rows.map((r) => r.profit - v8ByKey.get(`${r.seed}:conventional`).profit);
    const dFixed = rows.map((r) => r.profit - v8ByKey.get(`${r.seed}:fixed`).profit);
    const byFamily = {};
    for (const m of MODES) {
      const fRows = rows.filter((r) => r.mode === m);
      byFamily[m] = {
        profit: Math.round(fRows.reduce((a, r) => a + r.profit, 0) / fRows.length),
        vsFixed: Math.round(fRows.reduce((a, r) => a + (r.profit - v8ByKey.get(`${r.seed}:fixed`).profit), 0) / fRows.length),
        vsPrime: Math.round(fRows.reduce((a, r) => a + (r.profit - v8ByKey.get(`${r.seed}:prime`).profit), 0) / fRows.length),
      };
    }
    report.models[name] = {
      meanProfit: Math.round(rows.reduce((a, r) => a + r.profit, 0) / rows.length),
      meanOnTimePct: Number((rows.reduce((a, r) => a + r.onTimePct, 0) / rows.length).toFixed(3)),
      meanOvertimeUnits: Math.round(rows.reduce((a, r) => a + r.overtime, 0) / rows.length),
      hardViolations: rows.reduce((a, r) => a + r.violations, 0),
      meanDecisionMs: Number((rows.reduce((a, r) => a + r.meanDecMs, 0) / rows.length).toFixed(4)),
      vsPrimeV8: pairedBootstrap(dPrime),
      vsAdaptiveConv: pairedBootstrap(dConv),
      vsFixedConv: pairedBootstrap(dFixed),
      byFamily,
    };
  }

  writeFileSync(path.join(outDir, 'holdout_30yr_results.json'), JSON.stringify(report, null, 2));
  console.log('\nBLIND 30-YEAR HOLDOUT RESULTS (Frozen Enterprise Grid v8 Seeds):');
  console.log(JSON.stringify(report, null, 2));
}

main();
