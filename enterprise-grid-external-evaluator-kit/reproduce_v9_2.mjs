#!/usr/bin/env node
/**
 * Enterprise Grid — Business-Only External Evaluator Kit
 * Deterministic 1-Command Reproduction & Integrity Verification for Frozen `v9.2`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { opening, event, step, plans, backlog, sum, calendar, rng } from '../enterprise-grid-v8/world.mjs';
import { exposure } from '../enterprise-grid-v8/risk.mjs';

const kitDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(kitDir, '..');
const manifest = JSON.parse(readFileSync(path.join(kitDir, 'MANIFEST.json'), 'utf8'));
const weightsPath = path.resolve(kitDir, manifest.artifacts.enterprise_v9_2_weights.path);
const rawW = readFileSync(weightsPath, 'utf8');
const actualSha = createHash('sha256').update(rawW).digest('hex');

assert.equal(actualSha, manifest.artifacts.enterprise_v9_2_weights.sha256, 'Frozen v9.2 weights SHA-256 mismatch!');
const doc = JSON.parse(rawW);
const { inDim: IN_DIM, hidden: HIDDEN, outDim: OUT_DIM, weights } = doc;

const v8Seeds = JSON.parse(readFileSync(path.join(repoRoot, 'enterprise-grid-v8/seeds.json'), 'utf8'));
const v8Annual = readFileSync(path.join(repoRoot, 'enterprise-grid-v8/results/annual.csv'), 'utf8')
  .trim().split('\n').slice(1).map((line) => {
    const p = line.split(',');
    return { seed: Number(p[0]), mode: p[1], manager: p[2], profit: Number(p[3]) };
  });
const v8ByKey = new Map(v8Annual.map((r) => [`${r.seed}:${r.manager}`, r]));

function extractFeatures(s, today) {
  const sig = exposure(s, today, calendar);
  const bklg = backlog(s);
  const totStock = sum(s.stock);
  const totMoving = sum(s.moving);
  return [
    sig.risk[0], sig.risk[1], sig.pressure, sig.peak - 1.0, s.loss[0], s.loss[1],
    bklg / 8000, (s.trend - 5000) / 1000, (s.raw[0] - 8000) / 5000, (s.raw[1] - 8000) / 5000,
    (totStock - 10000) / 6000, (totMoving - 5000) / 4000, (sum(today.demand) - 5000) / 2000,
    (today.supply[0] + today.supply[1] - 6000) / 3000, (today.cap[0] + today.cap[1] - 5000) / 2000,
    (sum(today.trucks) - 90) / 20, calendar(today.day) - 1.0, calendar(today.day + 1) - 1.0,
    (today.notice[0] || today.notice[1]) ? 1.0 : 0.0, (totStock + totMoving - bklg) / 10000,
    today.cap[0] <= 900 ? 1.0 : 0.0, today.cap[1] <= 900 ? 1.0 : 0.0,
    Math.min(...s.stock) / 6500, Math.min(...s.raw) / 8000,
  ];
}

function forwardAction(x) {
  const h = new Float64Array(HIDDEN);
  for (let j = 0; j < HIDDEN; j++) {
    let acc = weights[IN_DIM * HIDDEN + j];
    const row = j * IN_DIM;
    for (let i = 0; i < IN_DIM; i++) acc += weights[row + i] * x[i];
    h[j] = Math.tanh(acc);
  }
  const off = IN_DIM * HIDDEN + HIDDEN;
  let best = 0;
  let bestVal = -Infinity;
  for (let o = 0; o < OUT_DIM; o++) {
    let acc = weights[off + HIDDEN * OUT_DIM + o];
    const row = off + o * HIDDEN;
    for (let j = 0; j < HIDDEN; j++) acc += weights[row + j] * h[j];
    if (acc > bestVal) { bestVal = acc; best = o; }
  }
  return best;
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

let violations = 0;
let totalDecMs = 0;
const profits = [];
const dPrime = [];
const dConv = [];
const dFixed = [];

for (const { seed, mode } of v8Seeds) {
  const s = opening();
  let profit = 0;
  for (let day = 0; day < 365; day++) {
    const e = event(day, seed, mode, false, 5000);
    const t0 = performance.now();
    const act = forwardAction(extractFeatures(s, e));
    totalDecMs += performance.now() - t0;
    const r = step(s, e, { ...plans[act], adaptive: true }, true);
    profit += r.profit;
    violations += r.violations.length;
  }
  profits.push(profit);
  dPrime.push(profit - v8ByKey.get(`${seed}:prime`).profit);
  dConv.push(profit - v8ByKey.get(`${seed}:conventional`).profit);
  dFixed.push(profit - v8ByKey.get(`${seed}:fixed`).profit);
}

assert.equal(violations, 0, `Hard constraint violations detected: ${violations}`);
const meanProfit = Math.round(profits.reduce((a, b) => a + b, 0) / profits.length);
assert.equal(meanProfit, 24470131, `Profit reproduction mismatch: ${meanProfit}`);

console.log(JSON.stringify({
  status: 'VERIFIED_EXACT_REPRODUCTION',
  weightsSha256: actualSha,
  holdoutYears: v8Seeds.length,
  simulatedDays: v8Seeds.length * 365,
  hardConstraintViolations: violations,
  meanAnnualProfitUsd: meanProfit,
  meanDecisionMs: Number((totalDecMs / (v8Seeds.length * 365)).toFixed(4)),
  vsPrimeV8: pairedBootstrap(dPrime),
  vsAdaptiveConv: pairedBootstrap(dConv),
  vsFixedConv: pairedBootstrap(dFixed),
}, null, 2));
