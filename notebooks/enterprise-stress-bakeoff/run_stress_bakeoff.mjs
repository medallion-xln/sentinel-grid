#!/usr/bin/env node
/**
 * Sentinel Grid — Extreme Stress Bake-Off (Current Specialists vs. Frozen UGT v6 & UGT v8 INT8)
 *
 * Tests BOTH current production/specialist planners and the frozen Universal INT8 brain
 * on brutal, over-subscribed, disrupted scenarios that NEITHER can "pass" 100% — measuring
 * true maximum capability ceiling, worst-case behavior, and end-to-end latency BEFORE
 * deciding whether to replace or pair any adapter.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { plan as currentWarehousePlanner } from '../../platform/game-agnostic/production-adapters/warehouse-robotics/planner.js';
import { createUniversalWarehouseAdvisor } from '../../platform/game-agnostic/src/neural/universal-warehouse-advisor.mjs';
import { loadNineExpertsV5 } from '../../platform/game-agnostic/src/neural/nine-experts-v5-kernel.mjs';
import { loadCivicV3UnifiedPolicy } from '../../integration/civic-grid/v3-unified-policy.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(repoRoot, 'notebooks/enterprise-stress-bakeoff');
mkdirSync(outDir, { recursive: true });

const v6Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v6/universal_gt_v6_int8.json');
const v8Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8/universal_gt_v8_int8.json');

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function pct(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2));
}

function mean(arr) {
  return Number((arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length)).toFixed(2));
}

// =============================================================================
// 1. WAREHOUSE ROBOTICS EXTREME STRESS (36 jobs, 3 robots, tight shifts, 2.5x oversubscribed)
// =============================================================================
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
  // Tight shiftEnd=48 & tight range=55 with 36 competing jobs -> impossible to finish all 36!
  const robots = [
    { id: 'R1', node: 'N0', capacity: 4, range: 55, ready: 0, shiftEnd: 48, skills: ['cart', 'cold'] },
    { id: 'R2', node: 'N3', capacity: 3, range: 52, ready: 2, shiftEnd: 48, skills: ['cart'] },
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

function runWarehouseBakeOff() {
  const advV6 = createUniversalWarehouseAdvisor(v6Path);
  const advV8 = createUniversalWarehouseAdvisor(v8Path);
  const res = {
    current_bnb_20k: { score: [], jobs: [], ms: [] },
    ugt_v6_int8: { score: [], jobs: [], ms: [] },
    ugt_v8_int8: { score: [], jobs: [], ms: [] },
  };
  const N = 15;
  for (let i = 0; i < N; i++) {
    const wave = makeExtremeWarehouseWave(7000 + i, 36);
    const t0 = performance.now();
    const pCur = currentWarehousePlanner(wave, 20000);
    res.current_bnb_20k.ms.push(performance.now() - t0);
    res.current_bnb_20k.score.push(pCur.score);
    res.current_bnb_20k.jobs.push(pCur.routes.reduce((s, r) => s + r.stops.length, 0));

    const p6 = advV6.advise(wave);
    res.ugt_v6_int8.ms.push(p6.latencyMs.totalEndToEndMs);
    res.ugt_v6_int8.score.push(p6.summary.totalNetScore);
    res.ugt_v6_int8.jobs.push(p6.summary.jobsCompleted);

    const p8 = advV8.advise(wave);
    res.ugt_v8_int8.ms.push(p8.latencyMs.totalEndToEndMs);
    res.ugt_v8_int8.score.push(p8.summary.totalNetScore);
    res.ugt_v8_int8.jobs.push(p8.summary.jobsCompleted);
  }
  const out = {};
  for (const [k, v] of Object.entries(res)) {
    out[k] = {
      meanNetScore: mean(v.score),
      meanJobsDoneOf36: mean(v.jobs),
      p50Ms: pct(v.ms, 0.5),
      p95Ms: pct(v.ms, 0.95),
    };
  }
  out.v6WinPctVsCurrent = Number((100 * res.ugt_v6_int8.score.filter((s, i) => s > res.current_bnb_20k.score[i]).length / N).toFixed(1));
  out.v8WinPctVsCurrent = Number((100 * res.ugt_v8_int8.score.filter((s, i) => s > res.current_bnb_20k.score[i]).length / N).toFixed(1));
  return out;
}

// =============================================================================
// 2. CIVIC GRID EXTREME CRISIS STRESS (32 facilities, cascading hubs, 35% budget crunch + storms + 30% fog)
// =============================================================================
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

function runCivicStressCampaign(seed, mode, civicV3, ugtKernel) {
  const rand = makeRng(seed);
  const N = 32;
  const DAYS = 14;
  const cond = Array.from({ length: N }, (_, i) => 38 + rand() * 35 - (i < 4 ? 10 : 0)); // 4 critical hubs
  const isHub = Array.from({ length: N }, (_, i) => i < 4);
  const hpDue = Array.from({ length: N }, () => (rand() < 0.35 ? 3 + Math.floor(rand() * 8) : 99));
  let totalCost = 0;
  let hpDone = 0;
  let hpTotal = hpDue.filter((d) => d <= DAYS).length;
  let hubUpDays = 0;
  const lat = [];

  for (let day = 1; day <= DAYS; day++) {
    const storm = day === 4 || day === 9 || day === 12;
    // Budget crunch: only 18.0/day (enough for at most 2-3 crews across 32 decaying facilities!)
    let remB = 18.0;
    const crewsPerDay = 3;
    const obsCond = cond.map((c) => (rand() < 0.3 ? Math.max(0, Math.min(100, c + (rand() - 0.5) * 28)) : c));

    const t0 = performance.now();
    let chosen = [];
    if (mode === 'current_civic_v3') {
      const feats = obsCond.map((oc, i) => [
        (100 - oc) / 100,
        isHub[i] ? 1 : 0,
        hpDue[i] <= day + 2 ? 1 : 0,
        storm ? 1 : 0,
        oc < 25 ? 1 : 0,
        oc < 45 ? 1 : 0,
        (DAYS - day) / DAYS,
        hpDue[i] < 99 ? Math.max(0, 1 - (hpDue[i] - day) / 10) : 0,
        i < 8 ? 1 : 0,
        remB / 30,
      ]);
      chosen = civicV3.selectCrews({ features: feats, budget: remB, cond: obsCond, crewsPerDay }).chosen;
    } else {
      // Frozen UGT INT8 selects up to 3 crews sequentially over top-12 urgent facilities
      const picked = new Set();
      for (let k = 0; k < crewsPerDay; k++) {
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
        const entF = top.map((c) => [
          1, 0, obsCond[c.i] / 100, isHub[c.i] ? 1 : 0.4, c.cost / 10, (100 - obsCond[c.i]) / 100,
          0, isHub[c.i] ? 1 : 0, remB / 18, (DAYS - day) / DAYS, 1, isHub[c.i] ? 1 : 0.2, 0, 0,
        ]);
        const actF = top.map((c) => [
          0, 1, obsCond[c.i] / 100, isHub[c.i] ? 1 : 0.4, c.cost / 10, (100 - obsCond[c.i]) / 100,
          0, isHub[c.i] ? 1 : 0, remB / 18, (DAYS - day) / DAYS, 1, isHub[c.i] ? 1 : 0.2, c.risk, 0,
        ]);
        zscoreCols(actF, [5, 11, 12]);
        const M = nEnt * 2;
        const edgeF = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0]));
        for (let a = 0; a < nEnt; a++) {
          edgeF[nEnt + a][a][1] = 1;
          edgeF[a][nEnt + a][1] = 1;
        }
        const out = ugtKernel.infer({
          nodeFeats: [...entF, ...actF],
          edgeFeats: edgeF,
          padMask: new Array(M).fill(true),
          actionMask: [...new Array(nEnt).fill(false), ...new Array(nEnt).fill(true)],
        });
        const sel = top[out.selectedAction - nEnt];
        if (!sel) break;
        picked.add(sel.i);
        chosen.push(sel.i);
        remB -= sel.cost;
      }
    }
    lat.push(performance.now() - t0);

    for (const i of chosen) {
      const c = cond[i] < 25 ? 9.0 : 6.0;
      totalCost += c;
      cond[i] = Math.min(100, cond[i] + 42);
      if (hpDue[i] <= DAYS && day <= hpDue[i]) {
        hpDone += 1;
        hpDue[i] = 999;
      }
    }

    // Extreme decay + hub cascade penalties
    const hubsDown = isHub.filter((h, i) => h && cond[i] < 20).length;
    hubUpDays += 4 - hubsDown;
    for (let i = 0; i < N; i++) {
      cond[i] = Math.max(0, cond[i] - (storm ? 11 : 4.5) - hubsDown * 1.8 - rand() * 2);
      if (cond[i] < 20) totalCost += isHub[i] ? 28 : 8;
      if (hpDue[i] === day) {
        totalCost += 35; // missed HP-SLA penalty
        hpDue[i] = 999;
      }
    }
  }
  return {
    totalCost,
    hpSlaPct: (100 * hpDone) / Math.max(1, hpTotal),
    hubUptimePct: (100 * hubUpDays) / (4 * DAYS),
    p50Ms: pct(lat, 0.5),
  };
}

function runCivicBakeOff() {
  const civicV3 = loadCivicV3UnifiedPolicy();
  const k6 = loadNineExpertsV5(v6Path);
  const k8 = loadNineExpertsV5(v8Path);
  const modes = [
    ['current_civic_v3', civicV3, null],
    ['ugt_v6_int8', null, k6],
    ['ugt_v8_int8', null, k8],
  ];
  const out = {};
  for (const [name, c3, k] of modes) {
    const rows = Array.from({ length: 20 }, (_, i) => runCivicStressCampaign(4000 + i, name, c3, k));
    out[name] = {
      meanCrisisCost: mean(rows.map((r) => r.totalCost)),
      meanHpSlaPct: mean(rows.map((r) => r.hpSlaPct)),
      meanHubUptimePct: mean(rows.map((r) => r.hubUptimePct)),
      p50DayMs: mean(rows.map((r) => r.p50Ms)),
    };
  }
  return out;
}

const report = {
  note: 'Extreme over-subscribed stress bake-off: NEITHER policy can achieve 100%. Measures ceiling capability & latency BEFORE replacing any adapter.',
  warehouse_extreme_36jobs_3robots: runWarehouseBakeOff(),
  civic_grid_extreme_crisis_32fac: runCivicBakeOff(),
};

writeFileSync(path.join(outDir, 'stress_bakeoff_results.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
