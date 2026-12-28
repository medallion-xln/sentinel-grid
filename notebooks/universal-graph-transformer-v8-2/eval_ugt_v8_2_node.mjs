#!/usr/bin/env node
/**
 * Node 22 Verification for UGT v8.2 INT8:
 *   1. 100/100 Golden Parity Check (universal_gt_v8_2_int8.json vs parity_100_cases.json)
 *   2. Canonical Extreme Stress Bake-Off (Warehouse 36-job + Civic 32-fac Crisis)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadNineExpertsV5 } from '../../platform/game-agnostic/src/neural/nine-experts-v5-kernel.mjs';
import { createUniversalWarehouseAdvisor } from '../../platform/game-agnostic/src/neural/universal-warehouse-advisor.mjs';
import { plan as currentWarehousePlanner } from '../../platform/game-agnostic/production-adapters/warehouse-robotics/planner.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8-2');
const v82Path = path.join(outDir, 'universal_gt_v8_2_int8.json');
const parityCases = JSON.parse(readFileSync(path.join(outDir, 'parity_100_cases.json'), 'utf8'));

const k82 = loadNineExpertsV5(v82Path);
let exactMatches = 0;
let maxScoreDiff = 0;
const latMs = [];
for (const c of parityCases) {
  const t0 = performance.now();
  const out = k82.infer({
    nodeFeats: c.node_feats,
    edgeFeats: c.edge_feats,
    padMask: c.pad_mask,
    actionMask: c.action_mask,
  });
  latMs.push(performance.now() - t0);
  if (out.selectedAction === c.expected_action) exactMatches += 1;
  for (let i = 0; i < c.expected_scores.length; i++) {
    if (c.action_mask[i]) {
      maxScoreDiff = Math.max(maxScoreDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
    }
  }
}
latMs.sort((a, b) => a - b);

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
const mean = (arr) => Number((arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length)).toFixed(2));
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2));
};

function makeExtremeWarehouseWave(seed, nJobs = 36) {
  const rand = makeRng(seed);
  const nodes = Array.from({ length: 10 }, (_, i) => `N${i}`);
  const lanes = [];
  for (let i = 0; i < 10; i++) {
    const m = 2 + Math.floor(rand() * 4);
    lanes.push({ origin: `N${i}`, destination: `N${(i + 1) % 10}`, minutes: m });
    lanes.push({ origin: `N${(i + 1) % 10}`, destination: `N${i}`, minutes: m });
    if (i < 5) {
      const mc = 3 + Math.floor(rand() * 4);
      lanes.push({ origin: `N${i}`, destination: `N${i + 5}`, minutes: mc });
      lanes.push({ origin: `N${i + 5}`, destination: `N${i}`, minutes: mc });
    }
  }
  const robots = [
    { id: 'R1', node: 'N0', capacity: 4, range: 55, ready: 0, shiftEnd: 46, skills: ['cart', 'cold'] },
    { id: 'R2', node: 'N3', capacity: 4, range: 55, ready: 0, shiftEnd: 46, skills: ['cart', 'hazmat'] },
    { id: 'R3', node: 'N7', capacity: 4, range: 55, ready: 0, shiftEnd: 46, skills: ['cart', 'cold', 'hazmat'] },
  ];
  const stations = [
    { id: 'S1', node: 'N1', ready: 0 },
    { id: 'S2', node: 'N5', ready: 0 },
    { id: 'S3', node: 'N8', ready: 0 },
  ];
  const jobs = Array.from({ length: nJobs }, (_, j) => {
    const r = rand();
    const skill = r < 0.15 ? 'hazmat' : r < 0.45 ? 'cold' : 'cart';
    const release = Math.floor(rand() * 14);
    return {
      id: `J${j + 1}`,
      pickup: `N${Math.floor(rand() * 10)}`,
      station: stations[j % 3].id,
      skill,
      value: 15 + Math.floor(rand() * 45),
      load: 1 + Math.floor(rand() * 3),
      release,
      deadline: release + 12 + Math.floor(rand() * 24),
      service: 2 + Math.floor(rand() * 4),
    };
  });
  return { nodes, lanes, robots, stations, jobs };
}

const adv82 = createUniversalWarehouseAdvisor(v82Path);
const curScores = [];
const u82Scores = [];
const u82Ms = [];
let wins = 0;
for (let i = 0; i < 15; i++) {
  const wave = makeExtremeWarehouseWave(7000 + i, 36);
  const pCur = currentWarehousePlanner(wave, 20000);
  const p82 = adv82.advise(wave);
  curScores.push(pCur.score);
  u82Scores.push(p82.summary.totalNetScore);
  u82Ms.push(p82.latencyMs.totalEndToEndMs);
  if (p82.summary.totalNetScore > pCur.score) wins += 1;
}

function zscoreCols(actFeats, cols = [5, 11, 12]) {
  const n = actFeats.length;
  if (n <= 1) return;
  for (const c of cols) {
    let m = 0;
    for (let i = 0; i < n; i++) m += actFeats[i][c];
    m /= n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (actFeats[i][c] - m) ** 2;
    const std = Math.sqrt(v / n);
    if (std > 1e-6) {
      for (let i = 0; i < n; i++) actFeats[i][c] = Math.max(-4, Math.min(4, (actFeats[i][c] - m) / std));
    }
  }
}

function runCivicV82(seed) {
  const rand = makeRng(seed);
  const N = 32;
  const DAYS = 14;
  const cond = Array.from({ length: N }, (_, i) => 38 + rand() * 35 - (i < 4 ? 10 : 0));
  const isHub = Array.from({ length: N }, (_, i) => i < 4);
  const hpDue = Array.from({ length: N }, () => (rand() < 0.35 ? 3 + Math.floor(rand() * 8) : 99));
  let totalCost = 0;
  let hpDone = 0;
  const hpTotal = hpDue.filter((d) => d <= DAYS).length;
  let hubUpDays = 0;

  for (let day = 1; day <= DAYS; day++) {
    const storm = day === 4 || day === 9 || day === 12;
    let remB = 18.0;
    const obsCond = cond.map((c) => (rand() < 0.3 ? Math.max(0, Math.min(100, c + (rand() - 0.5) * 28)) : c));
    const picked = new Set();
    const chosen = [];
    for (let k = 0; k < 3; k++) {
      const cand = [];
      for (let i = 0; i < N; i++) {
        if (picked.has(i)) continue;
        const cost = obsCond[i] < 25 ? 9.0 : 6.0;
        if (cost > remB) continue;
        const risk = (100 - obsCond[i]) * (isHub[i] ? 2.4 : 1.0) + (hpDue[i] <= day + 2 ? 45 : 0);
        cand.push({ i, cost, risk });
      }
      if (cand.length === 0) break;
      cand.sort((a, b) => b.risk - a.risk);
      const top = cand.slice(0, 12);
      const nEnt = top.length;
      const entF = top.map((c) => [1, 0, obsCond[c.i] / 100, isHub[c.i] ? 1 : 0.4, c.cost / 10, (100 - obsCond[c.i]) / 100, 0, isHub[c.i] ? 1 : 0, remB / 18, (DAYS - day) / DAYS, 1, isHub[c.i] ? 1 : 0.2, 0, 0]);
      const actF = top.map((c) => [0, 1, obsCond[c.i] / 100, isHub[c.i] ? 1 : 0.4, c.cost / 10, (100 - obsCond[c.i]) / 100, 0, isHub[c.i] ? 1 : 0, remB / 18, (DAYS - day) / DAYS, 1, isHub[c.i] ? 1 : 0.2, c.risk, 0]);
      zscoreCols(actF, [5, 11, 12]);
      const M = nEnt * 2;
      const edgeF = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0]));
      for (let a = 0; a < nEnt; a++) { edgeF[nEnt + a][a][1] = 1; edgeF[a][nEnt + a][1] = 1; }
      const out = k82.infer({ nodeFeats: [...entF, ...actF], edgeFeats: edgeF, padMask: new Array(M).fill(true), actionMask: [...new Array(nEnt).fill(false), ...new Array(nEnt).fill(true)] });
      const sel = top[out.selectedAction - nEnt];
      if (!sel) break;
      picked.add(sel.i); chosen.push(sel.i); remB -= sel.cost;
    }
    for (const i of chosen) {
      totalCost += cond[i] < 25 ? 9.0 : 6.0;
      cond[i] = Math.min(100, cond[i] + 42);
      if (hpDue[i] <= DAYS && day <= hpDue[i]) { hpDone += 1; hpDue[i] = 999; }
    }
    const hubsDown = isHub.filter((h, i) => h && cond[i] < 20).length;
    hubUpDays += 4 - hubsDown;
    for (let i = 0; i < N; i++) {
      cond[i] = Math.max(0, cond[i] - (storm ? 11 : 4.5) - hubsDown * 1.8 - rand() * 2);
      if (cond[i] < 20) totalCost += isHub[i] ? 28 : 8;
      if (hpDue[i] === day) { totalCost += 35; hpDue[i] = 999; }
    }
  }
  return { totalCost, hpSlaPct: (100 * hpDone) / Math.max(1, hpTotal), hubUptimePct: (100 * hubUpDays) / (4 * DAYS) };
}

const civicRows = Array.from({ length: 20 }, (_, i) => runCivicV82(4000 + i));
const report = {
  parity_100: {
    exactActionMatch: `${exactMatches}/100`,
    maxScoreDiff: Number(maxScoreDiff.toFixed(4)),
    p50Ms: Number(latMs[50].toFixed(2)),
  },
  warehouse_36job_stress: {
    planner_js_mean: mean(curScores),
    ugt_v8_2_int8_mean: mean(u82Scores),
    v82WinPctVsCurrent: Number(((100 * wins) / 15).toFixed(1)),
    p50Ms: pct(u82Ms, 0.5),
  },
  civic_32fac_crisis: {
    ugt_v8_2_meanCrisisCost: mean(civicRows.map((r) => r.totalCost)),
    ugt_v8_2_meanHpSlaPct: mean(civicRows.map((r) => r.hpSlaPct)),
    ugt_v8_2_meanHubUptimePct: mean(civicRows.map((r) => r.hubUptimePct)),
  },
};

writeFileSync(path.join(outDir, 'v8_2_node_eval.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
