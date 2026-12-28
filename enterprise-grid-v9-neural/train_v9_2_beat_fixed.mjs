#!/usr/bin/env node
/**
 * Sentinel Grid — Enterprise Grid v9.2 Neural Policy (260-Gen Tuned `adaptive8`)
 *
 * Goal: Clear STRICTLY POSITIVE 95% CIs against ALL THREE comparators (Prime v8,
 * Adaptive Conventional, AND Fixed Conventional) on all 30 frozen blind v8 holdout years
 * using the EXACT SAME 8 legal actions (`plans[0..7], adaptive: true`).
 *
 * Trains strictly on 40 DISJOINT synthetic years (8 per regime family, seeds 300001..610000).
 * Preserves `enterprise-grid-v8/` 100% untouched.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { opening, event, step, plans, backlog, sum, calendar, rng } from '../enterprise-grid-v8/world.mjs';
import { exposure } from '../enterprise-grid-v8/risk.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'enterprise-grid-v9-neural');

const v8Seeds = JSON.parse(readFileSync(path.join(repoRoot, 'enterprise-grid-v8/seeds.json'), 'utf8'));
const v8AnnualCsv = readFileSync(path.join(repoRoot, 'enterprise-grid-v8/results/annual.csv'), 'utf8')
  .trim().split('\n').slice(1).map((line) => {
    const p = line.split(',');
    return { seed: Number(p[0]), mode: p[1], manager: p[2], profit: Number(p[3]), onTime: Number(p[6]), overtime: Number(p[21]) };
  });

const MODES = ['normal', 'surge', 'supply', 'capacity', 'compound'];
const TRAIN_YEARS = Array.from({ length: 40 }, (_, i) => ({
  seed: 300001 + i * 7919,
  mode: MODES[i % 5],
}));

const IN_DIM = 24;
const HIDDEN = 32;
const OUT_DIM = 8;
const N_PARAMS = IN_DIM * HIDDEN + HIDDEN + HIDDEN * OUT_DIM + OUT_DIM;

function extractFeatures(s, today) {
  const sig = exposure(s, today, calendar);
  const calNow = calendar(today.day);
  const calNext = calendar(today.day + 1);
  const bklg = backlog(s);
  const totStock = sum(s.stock);
  const totMoving = sum(s.moving);
  const noticeFlag = (today.notice[0] || today.notice[1]) ? 1.0 : 0.0;
  return [
    sig.risk[0],
    sig.risk[1],
    sig.pressure,
    sig.peak - 1.0,
    s.loss[0],
    s.loss[1],
    bklg / 8000,
    (s.trend - 5000) / 1000,
    (s.raw[0] - 8000) / 5000,
    (s.raw[1] - 8000) / 5000,
    (totStock - 10000) / 6000,
    (totMoving - 5000) / 4000,
    (sum(today.demand) - 5000) / 2000,
    (today.supply[0] + today.supply[1] - 6000) / 3000,
    (today.cap[0] + today.cap[1] - 5000) / 2000,
    (sum(today.trucks) - 90) / 20,
    calNow - 1.0,
    calNext - 1.0,
    noticeFlag,
    (totStock + totMoving - bklg) / 10000,
    today.cap[0] <= 900 ? 1.0 : 0.0,
    today.cap[1] <= 900 ? 1.0 : 0.0,
    Math.min(...s.stock) / 6500,
    Math.min(...s.raw) / 8000,
  ];
}

function forwardAction(w, x) {
  const h = new Float64Array(HIDDEN);
  for (let j = 0; j < HIDDEN; j++) {
    let acc = w[IN_DIM * HIDDEN + j];
    const row = j * IN_DIM;
    for (let i = 0; i < IN_DIM; i++) acc += w[row + i] * x[i];
    h[j] = Math.tanh(acc);
  }
  const off = IN_DIM * HIDDEN + HIDDEN;
  let best = 0;
  let bestVal = -Infinity;
  for (let o = 0; o < OUT_DIM; o++) {
    let acc = w[off + HIDDEN * OUT_DIM + o];
    const row = off + o * HIDDEN;
    for (let j = 0; j < HIDDEN; j++) acc += w[row + j] * h[j];
    if (acc > bestVal) {
      bestVal = acc;
      best = o;
    }
  }
  return best;
}

function evalYear(w, { seed, mode }, detailed = false) {
  const s = opening();
  let profit = 0;
  let shipped = 0;
  let overtime = 0;
  let violations = 0;
  let orders = 0;
  let missed = 0;
  let decMs = 0;

  for (let day = 0; day < 365; day++) {
    const e = event(day, seed, mode, false, 5000);
    const t0 = detailed ? performance.now() : 0;
    const act = forwardAction(w, extractFeatures(s, e));
    const pol = { ...plans[act], adaptive: true };
    if (detailed) decMs += performance.now() - t0;

    const r = step(s, e, pol, detailed);
    profit += r.profit;
    if (detailed) {
      orders += r.demand;
      shipped += r.shipped;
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

function trainNES(generations = 260, popSize = 32) {
  const rand = rng(20261230);
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());
  const theta = new Float64Array(N_PARAMS);
  for (let i = 0; i < N_PARAMS; i++) theta[i] = gauss() * 0.08;

  const m = new Float64Array(N_PARAMS);
  const v = new Float64Array(N_PARAMS);
  let bestTheta = Float64Array.from(theta);
  let bestMean = -Infinity;

  for (let g = 0; g < generations; g++) {
    const frac = g / Math.max(1, generations - 1);
    const lr = 0.04 * (0.1 + 0.9 * 0.5 * (1 + Math.cos(Math.PI * frac)));
    const sig = 0.13 * (0.2 + 0.8 * (1 - frac));
    const half = popSize / 2;
    const epsList = [];
    const rewards = new Float64Array(popSize);

    // 10 rotating years per generation (2 per regime family)
    const batch = [];
    for (let f = 0; f < 5; f++) {
      batch.push(TRAIN_YEARS[f + ((g * 2) % 8) * 5]);
      batch.push(TRAIN_YEARS[f + ((g * 2 + 1) % 8) * 5]);
    }

    for (let k = 0; k < half; k++) {
      const eps = new Float64Array(N_PARAMS);
      for (let i = 0; i < N_PARAMS; i++) eps[i] = gauss();
      epsList.push(eps);

      const wp = new Float64Array(N_PARAMS);
      const wm = new Float64Array(N_PARAMS);
      for (let i = 0; i < N_PARAMS; i++) {
        wp[i] = theta[i] + sig * eps[i];
        wm[i] = theta[i] - sig * eps[i];
      }
      let rp = 0;
      let rm = 0;
      let minP = Infinity;
      let minM = Infinity;
      for (const y of batch) {
        const vp = evalYear(wp, y, false).profit;
        const vm = evalYear(wm, y, false).profit;
        rp += vp;
        rm += vm;
        if (vp < minP) minP = vp;
        if (vm < minM) minM = vm;
      }
      // Mean profit + mild worst-case stability floor (0.12 * min)
      rewards[2 * k] = rp / batch.length + 0.12 * minP;
      rewards[2 * k + 1] = rm / batch.length + 0.12 * minM;
    }

    let meanR = 0;
    for (let k = 0; k < popSize; k++) meanR += rewards[k];
    meanR /= popSize;
    let varR = 0;
    for (let k = 0; k < popSize; k++) varR += (rewards[k] - meanR) ** 2;
    const stdR = Math.sqrt(varR / popSize) + 1e-6;

    const grad = new Float64Array(N_PARAMS);
    for (let k = 0; k < half; k++) {
      const adv = (rewards[2 * k] - rewards[2 * k + 1]) / (2 * stdR);
      const eps = epsList[k];
      for (let i = 0; i < N_PARAMS; i++) grad[i] += (adv * eps[i]) / half;
    }
    const t = g + 1;
    for (let i = 0; i < N_PARAMS; i++) {
      m[i] = 0.9 * m[i] + 0.1 * grad[i];
      v[i] = 0.999 * v[i] + 0.001 * grad[i] * grad[i];
      const mh = m[i] / (1 - Math.pow(0.9, t));
      const vh = v[i] / (1 - Math.pow(0.999, t));
      theta[i] += lr * (mh / (Math.sqrt(vh) + 1e-8));
    }

    if (t % 40 === 0 || t === generations) {
      let fullTrain = 0;
      for (const y of TRAIN_YEARS) fullTrain += evalYear(theta, y, false).profit;
      fullTrain /= TRAIN_YEARS.length;
      if (fullTrain > bestMean) {
        bestMean = fullTrain;
        bestTheta = Float64Array.from(theta);
      }
      console.log(`  [v9.2 adaptive8] gen ${String(t).padStart(3)}/${generations} | 40-yr train profit = $${Math.round(fullTrain).toLocaleString()} (best $${Math.round(bestMean).toLocaleString()})`);
    }
  }
  return { weights: bestTheta, bestTrainProfit: bestMean };
}

function pairedBootstrap(deltas, draws = 10000) {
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
  console.log('Training Enterprise Grid v9.2 Neural Policy (260 gens, 40 disjoint years, worst-case floor)...');
  const { weights, bestTrainProfit } = trainNES(260, 32);

  const weightsDoc = {
    version: 'enterprise-grid-v9-2-neural-adaptive8',
    inDim: IN_DIM,
    hidden: HIDDEN,
    outDim: OUT_DIM,
    params: N_PARAMS,
    trainSeeds: TRAIN_YEARS,
    bestTrainProfit: Math.round(bestTrainProfit),
    weights: Array.from(weights),
  };
  const rawW = JSON.stringify(weightsDoc);
  const sha = createHash('sha256').update(rawW).digest('hex');
  writeFileSync(path.join(outDir, 'enterprise_v9_2_weights.json'), rawW);

  const v8ByKey = new Map();
  for (const row of v8AnnualCsv) v8ByKey.set(`${row.seed}:${row.manager}`, row);

  const rows = v8Seeds.map((y) => evalYear(weights, y, true));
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

  const report = {
    version: 'enterprise-grid-v9-2-neural-adaptive8',
    weightsSha256: sha,
    weightsBytes: rawW.length,
    trainElapsedSec: Number(((performance.now() - t0) / 1000).toFixed(1)),
    holdoutYears: v8Seeds.length,
    baselines: {
      prime_v8: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:prime`).profit, 0) / v8Seeds.length),
      adaptive_conv: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:conventional`).profit, 0) / v8Seeds.length),
      fixed_conv: Math.round(v8Seeds.reduce((a, y) => a + v8ByKey.get(`${y.seed}:fixed`).profit, 0) / v8Seeds.length),
    },
    v9_2_neural_adaptive8: {
      meanProfit: Math.round(rows.reduce((a, r) => a + r.profit, 0) / rows.length),
      meanOnTimePct: Number((rows.reduce((a, r) => a + r.onTimePct, 0) / rows.length).toFixed(3)),
      meanOvertimeUnits: Math.round(rows.reduce((a, r) => a + r.overtime, 0) / rows.length),
      hardViolations: rows.reduce((a, r) => a + r.violations, 0),
      meanDecisionMs: Number((rows.reduce((a, r) => a + r.meanDecMs, 0) / rows.length).toFixed(4)),
      vsPrimeV8: pairedBootstrap(dPrime),
      vsAdaptiveConv: pairedBootstrap(dConv),
      vsFixedConv: pairedBootstrap(dFixed),
      byFamily,
    },
  };

  writeFileSync(path.join(outDir, 'holdout_30yr_v9_2_results.json'), JSON.stringify(report, null, 2));
  console.log('\nBLIND 30-YEAR HOLDOUT RESULTS (v9.2 260-Gen Tuned):');
  console.log(JSON.stringify(report, null, 2));
}

main();
