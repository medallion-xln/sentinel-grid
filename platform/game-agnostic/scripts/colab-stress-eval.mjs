#!/usr/bin/env node
/**
 * Multi-core stress evaluation script for Google Colab (and local benchmarking).
 *
 * Evaluates Prime, nine-experts-v3, and nine-experts-v4 on fresh unseen worlds
 * (default seedBase 20_000_000, disjoint from all prior splits), runs a
 * Prime simulation-budget sweep, and benchmarks verifyMutations true vs false.
 *
 * Usage:
 *   node scripts/colab-stress-eval.mjs --worlds=960 --seed-base=20000000 --out=/tmp/colab-eval.json
 */
import os from 'node:os';
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { adapter, observerId } from '../end-to-end-v1/environment.mjs';
import { options, play } from '../end-to-end-v1/episode.mjs';
import { returns } from '../end-to-end-v1/metrics.mjs';
import { balanced } from '../nine-experts-v2/populations.mjs';
import { recommend as v3 } from '../nine-experts-v3/index.mjs';
import { recommend as v4 } from '../nine-experts-v4/index.mjs';
import { recommend as primeRecommend } from '../src/kernel.js';
import { referenceRescueAdapter } from '../src/adapters/reference-rescue/index.js';

function runPolicy(f, fn, simulations = 24) {
  let state = structuredClone(f.initial);
  let history = [];
  const times = [];
  const statuses = [];
  while (!adapter.isTerminal(state)) {
    const opts = { ...options(state, f.variant), simulations };
    const t0 = performance.now();
    const packet = fn(opts, history);
    times.push(performance.now() - t0);
    statuses.push(packet.nine.status);
    const id = packet.nine.proposedActionId;
    const action = adapter.legalActions(state, observerId).find((a) => a.actionId === id);
    history = JSON.parse(JSON.stringify([...history, packet.nine.memory]));
    state = adapter.step(state, action, { observerId }).state;
  }
  return { total: adapter.outcome(state).vector.netUtility, times, statuses };
}

if (!isMainThread) {
  const { fixtures, simulations } = workerData;
  const rows = [];
  for (const f of fixtures) {
    const primeRun = play(f, 'prime');
    const v3Run = runPolicy(f, v3, simulations);
    const v4Run = runPolicy(f, v4, simulations);
    const best = Math.max(...returns(f.initial).values());
    const worst = Math.min(...returns(f.initial).values());
    rows.push({
      variant: f.variant,
      group: f.group,
      best,
      worst,
      prime: primeRun.total,
      v3: v3Run.total,
      v4: v4Run.total,
      v3Times: v3Run.times,
      v4Times: v4Run.times,
      v4Statuses: v4Run.statuses,
    });
  }
  parentPort.postMessage(rows);
} else {
  const arg = (name, fallback) => {
    const prefix = `--${name}=`;
    const found = process.argv.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
  };

  const requestedWorlds = Math.max(96, Number(arg('worlds', '384')));
  const perGroup = Math.max(1, Math.round(requestedWorlds / 96));
  const seedBase = Number(arg('seed-base', '20000000'));
  const simulations = Number(arg('simulations', '24'));
  const workerCount = Math.max(1, Math.min(Number(arg('workers', String(os.cpus().length))), 16));
  const outPath = arg('out', '');

  const allFixtures = [...balanced(seedBase, perGroup)];
  const chunks = Array.from({ length: workerCount }, () => []);
  allFixtures.forEach((f, idx) => chunks[idx % workerCount].push(f));

  const startAll = performance.now();
  const selfPath = fileURLToPath(import.meta.url);
  const workerResults = await Promise.all(
    chunks
      .filter((c) => c.length > 0)
      .map(
        (fixtures) =>
          new Promise((resolve, reject) => {
            const w = new Worker(selfPath, { workerData: { fixtures, simulations } });
            w.on('message', resolve);
            w.on('error', reject);
            w.on('exit', (code) => {
              if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
            });
          })
      )
  );
  const elapsedSec = Number(((performance.now() - startAll) / 1000).toFixed(2));
  const rows = workerResults.flat();

  const pct = (arr, p) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return Number(s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))].toFixed(3));
  };

  const summarize = (key) => {
    let optimal = 0;
    let sumNet = 0;
    let sumRegret = 0;
    let belowHold = 0;
    for (const r of rows) {
      if (r[key] === r.best) optimal++;
      if (r[key] < 0) belowHold++;
      sumNet += r[key] / 1e6;
      sumRegret += (r.best - r[key]) / 1e6;
    }
    return {
      episodes: rows.length,
      optimal,
      optimalRate: Number((optimal / rows.length).toFixed(6)),
      meanNet: Number((sumNet / rows.length).toFixed(6)),
      meanRegret: Number((sumRegret / rows.length).toFixed(6)),
      belowHold,
    };
  };

  const byTopology = {};
  for (const r of rows) {
    const topo = r.group.split('|')[0];
    if (!byTopology[topo]) {
      byTopology[topo] = { count: 0, primeOpt: 0, v3Opt: 0, v4Opt: 0, primeRegret: 0, v3Regret: 0, v4Regret: 0 };
    }
    const b = byTopology[topo];
    b.count++;
    if (r.prime === r.best) b.primeOpt++;
    if (r.v3 === r.best) b.v3Opt++;
    if (r.v4 === r.best) b.v4Opt++;
    b.primeRegret += (r.best - r.prime) / 1e6;
    b.v3Regret += (r.best - r.v3) / 1e6;
    b.v4Regret += (r.best - r.v4) / 1e6;
  }
  for (const b of Object.values(byTopology)) {
    b.primeRegret = Number((b.primeRegret / b.count).toFixed(6));
    b.v3Regret = Number((b.v3Regret / b.count).toFixed(6));
    b.v4Regret = Number((b.v4Regret / b.count).toFixed(6));
  }

  // Prime verifyMutations benchmark across simulation budgets.
  const rescueState = referenceRescueAdapter.initialState(101n);
  const primeBench = [];
  for (const sims of [24, 64, 128, 256]) {
    const iters = sims <= 64 ? 40 : 20;
    primeRecommend({ adapter: referenceRescueAdapter, state: rescueState, observerId: 'controller', simulations: sims, seed: 1n, verifyMutations: true });
    primeRecommend({ adapter: referenceRescueAdapter, state: rescueState, observerId: 'controller', simulations: sims, seed: 1n, verifyMutations: false });
    const runBench = (verifyMutations) => {
      const t0 = performance.now();
      let hash = '';
      for (let i = 0; i < iters; i++) {
        hash = primeRecommend({
          adapter: referenceRescueAdapter,
          state: rescueState,
          observerId: 'controller',
          simulations: sims,
          seed: BigInt(i + 1),
          verifyMutations,
        }).recommendationHash;
      }
      return { ms: (performance.now() - t0) / iters, hash };
    };
    const strict = runBench(true);
    const fast = runBench(false);
    primeBench.push({
      simulations: sims,
      strictMs: Number(strict.ms.toFixed(3)),
      fastMs: Number(fast.ms.toFixed(3)),
      speedupX: Number((strict.ms / fast.ms).toFixed(2)),
      hashMatch: strict.hash === fast.hash,
    });
  }

  const v3Times = rows.flatMap((r) => r.v3Times);
  const v4Times = rows.flatMap((r) => r.v4Times);
  const report = {
    meta: {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      cpus: os.cpus().length,
      workersUsed: workerCount,
      seedBase,
      worlds: rows.length,
      simulations,
      elapsedSec,
    },
    policies: {
      prime: summarize('prime'),
      v3: summarize('v3'),
      v4: summarize('v4'),
    },
    deltas: {
      v4VsV3: {
        better: rows.filter((r) => r.v4 > r.v3).length,
        tied: rows.filter((r) => r.v4 === r.v3).length,
        worse: rows.filter((r) => r.v4 < r.v3).length,
      },
      v4VsPrime: {
        better: rows.filter((r) => r.v4 > r.prime).length,
        tied: rows.filter((r) => r.v4 === r.prime).length,
        worse: rows.filter((r) => r.v4 < r.prime).length,
      },
    },
    latencyMs: {
      v3: { p50: pct(v3Times, 0.5), p95: pct(v3Times, 0.95) },
      v4: { p50: pct(v4Times, 0.5), p95: pct(v4Times, 0.95) },
    },
    byTopology,
    primeBench,
    v4Misses: rows
      .filter((r) => r.v4 < r.best)
      .slice(0, 25)
      .map(({ variant, group, best, v4: got, v4Statuses }) => ({
        variant,
        group,
        shortfall: Number(((best - got) / 1e6).toFixed(6)),
        statuses: v4Statuses,
      })),
  };

  const json = JSON.stringify(report, null, 2) + '\n';
  if (outPath) writeFileSync(outPath, json);
  console.log(json);
}
