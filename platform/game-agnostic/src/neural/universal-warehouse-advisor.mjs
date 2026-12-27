/**
 * Sentinel Grid — Enterprise Human-Supervised Warehouse Robotics Universal Advisor
 *
 * Bridges the locked `@sentinel-grid-adapters/warehouse-robotics` snapshot schema
 * (`warehouse-robotics/observation` v1) directly to the frozen 900 KB INT8 Universal
 * Graph Transformer (`nine-experts-v5-kernel.mjs`) in pure zero-dependency Node 22 ESM.
 *
 * Strictly advisory (R0): never dispatches robots or mutates live warehouse state.
 * Every proposed assignment is verified against hard capacity, range, skill, shift,
 * and station-availability constraints before returning an R0 human-approval plan.
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { loadNineExpertsV5 } from './nine-experts-v5-kernel.mjs';

const NODE_DIM = 14;
const EDGE_DIM = 4;

function buildDistanceMatrix(nodes, lanes) {
  const idx = new Map(nodes.map((n, i) => [n, i]));
  const N = nodes.length;
  const dist = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (_, j) => (i === j ? 0 : Infinity)),
  );
  for (const l of lanes) {
    const u = idx.get(l.origin);
    const v = idx.get(l.destination);
    if (u === undefined || v === undefined) continue;
    const w = Number(l.minutes);
    if (w < dist[u][v]) dist[u][v] = w;
    if (w < dist[v][u]) dist[v][u] = w;
  }
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const nd = dist[i][k] + dist[k][j];
        if (nd < dist[i][j]) dist[i][j] = nd;
      }
    }
  }
  return { idx, dist };
}

function zscoreActionCols(actFeats, cols = [5, 11, 12]) {
  const nAct = actFeats.length;
  if (nAct <= 1) return;
  for (const c of cols) {
    let mean = 0;
    for (let i = 0; i < nAct; i++) mean += actFeats[i][c];
    mean /= nAct;
    let varSum = 0;
    for (let i = 0; i < nAct; i++) {
      const d = actFeats[i][c] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / nAct);
    if (std > 1e-6) {
      for (let i = 0; i < nAct; i++) {
        actFeats[i][c] = Math.max(-4, Math.min(4, (actFeats[i][c] - mean) / std));
      }
    }
  }
}

export function createUniversalWarehouseAdvisor(weightsPath) {
  const kernel = loadNineExpertsV5(weightsPath);

  /**
   * Produces a complete, hard-constraint-verified R0 schedule proposal from a
   * `warehouse-robotics/observation` v1 snapshot (or JSON string) with full
   * end-to-end latency instrumentation.
   */
  function advise(snapshotOrJson) {
    const tTotal0 = performance.now();

    const tParse0 = performance.now();
    const obs = typeof snapshotOrJson === 'string' ? JSON.parse(snapshotOrJson) : structuredClone(snapshotOrJson);
    const snapshotHash = createHash('sha256').update(JSON.stringify(obs)).digest('hex');
    const { idx: nodeIdx, dist } = buildDistanceMatrix(obs.nodes, obs.lanes);
    const robots = obs.robots.map((r) => ({
      ...r,
      curNode: r.node,
      remRange: Number(r.range),
      readyTime: Number(r.ready),
      skillSet: new Set(r.skills || []),
    }));
    const stations = new Map(obs.stations.map((s) => [s.id, { ...s, readyTime: Number(s.ready) }]));
    const jobs = obs.jobs.map((j, i) => ({ ...j, _idx: i, done: false }));
    const snapshotParseMs = performance.now() - tParse0;

    let graphBuildMs = 0;
    let neuralInferenceMs = 0;
    let r0VerifyMs = 0;

    const assignments = [];
    let totalScore = 0;
    const maxValue = Math.max(1, ...jobs.map((j) => Number(j.value)));
    const maxShift = Math.max(1, ...robots.map((r) => Number(r.shiftEnd)));

    for (let step = 0; step < jobs.length; step++) {
      const tGraph0 = performance.now();
      const feasible = [];
      for (let ji = 0; ji < jobs.length; ji++) {
        const j = jobs[ji];
        if (j.done) continue;
        const st = stations.get(j.station);
        if (!st) continue;
        const pIdx = nodeIdx.get(j.pickup);
        const sIdx = nodeIdx.get(st.node);
        if (pIdx === undefined || sIdx === undefined) continue;
        const dLoad = dist[pIdx][sIdx];
        if (!Number.isFinite(dLoad)) continue;

        for (let ri = 0; ri < robots.length; ri++) {
          const r = robots[ri];
          if (Number(j.load) > Number(r.capacity)) continue;
          if (j.skill && !r.skillSet.has(j.skill)) continue;
          const rIdx = nodeIdx.get(r.curNode);
          const dDeadhead = dist[rIdx][pIdx];
          if (!Number.isFinite(dDeadhead)) continue;
          const travel = dDeadhead + dLoad;
          if (travel > r.remRange + 1e-9) continue;
          const arrivePickup = Math.max(r.readyTime + dDeadhead, Number(j.release));
          const arriveStation = arrivePickup + dLoad;
          const startService = Math.max(arriveStation, st.readyTime);
          const finish = startService + Number(j.service);
          if (finish > Number(j.deadline) + 1e-9 || finish > Number(r.shiftEnd) + 1e-9) continue;
          const net = Number(j.value) - 0.5 * travel;
          const slack = Math.max(0, Number(j.deadline) - finish);
          feasible.push({ ji, ri, travel, startService, finish, net, slack, st });
        }
      }
      if (feasible.length === 0) break;

      // Keep top-12 feasible pairs by urgency+net (matches training graph budget)
      feasible.sort((a, b) => (b.net + 10 / (1 + b.slack)) - (a.net + 10 / (1 + a.slack)));
      const cand = feasible.slice(0, 12);

      const nEnt = jobs.length;
      const nAct = cand.length;
      const M = nEnt + nAct;
      const entFeats = jobs.map((j) => {
        const urg = j.done ? 0 : Math.min(1, 1 / (1 + Math.max(0, Number(j.deadline) - 10) / 10));
        return [
          1, 0, j.done ? 1 : 0, Number(j.value) / maxValue, Number(j.load) / 5, urg,
          0, 0, 1, (jobs.length - step) / Math.max(1, jobs.length), j.done ? 0 : 1, urg, 0, 0,
        ];
      });
      const actFeats = cand.map((c) => {
        const j = jobs[c.ji];
        const urg = 1 / (1 + c.slack / 8);
        const imm = c.net + 22 * urg;
        return [
          0, 1, 0, Number(j.value) / maxValue, c.travel / 20, urg,
          0, 0, robots[c.ri].remRange / Math.max(1, Number(robots[c.ri].range)),
          (maxShift - c.finish) / maxShift, 1, urg, imm, 0,
        ];
      });
      zscoreActionCols(actFeats, [5, 11, 12]);

      const nodeFeats = [...entFeats, ...actFeats];
      const edgeFeats = Array.from({ length: M }, () =>
        Array.from({ length: M }, () => [0, 0, 0, 0]),
      );
      for (let a = 0; a < nAct; a++) {
        const ji = cand[a].ji;
        edgeFeats[nEnt + a][ji][1] = 1.0;
        edgeFeats[ji][nEnt + a][1] = 1.0;
      }
      const padMask = new Array(M).fill(true);
      const actionMask = [...new Array(nEnt).fill(false), ...new Array(nAct).fill(true)];
      graphBuildMs += performance.now() - tGraph0;

      const tInf0 = performance.now();
      const out = kernel.infer({ nodeFeats, edgeFeats, padMask, actionMask });
      neuralInferenceMs += performance.now() - tInf0;

      const tVer0 = performance.now();
      const chosenIdx = out.selectedAction - nEnt;
      const pick = cand[chosenIdx];
      if (!pick) break;
      const r = robots[pick.ri];
      const j = jobs[pick.ji];
      // Hard R0 constraint re-verification before accepting assignment
      if (
        j.done ||
        pick.travel > r.remRange + 1e-9 ||
        pick.finish > Number(j.deadline) + 1e-9 ||
        pick.finish > Number(r.shiftEnd) + 1e-9 ||
        Number(j.load) > Number(r.capacity)
      ) {
        throw new Error(`Hard constraint violation detected on job ${j.id}`);
      }
      j.done = true;
      r.curNode = pick.st.node;
      r.remRange -= pick.travel;
      r.readyTime = pick.finish;
      pick.st.readyTime = pick.finish;
      totalScore += pick.net;
      assignments.push({
        jobId: j.id,
        robotId: r.id,
        stationId: pick.st.id,
        startService: Number(pick.startService.toFixed(2)),
        finish: Number(pick.finish.toFixed(2)),
        travelMinutes: Number(pick.travel.toFixed(2)),
        netValue: Number(pick.net.toFixed(2)),
        epistemicUncertainty: Number(out.epistemicStd.toFixed(4)),
      });
      r0VerifyMs += performance.now() - tVer0;
    }

    const totalEndToEndMs = performance.now() - tTotal0;
    return {
      schema: 'sentinel-grid/warehouse-universal-advice/v1',
      weightsSha256: kernel.weightsSha256,
      snapshotHash,
      authority: {
        tier: 'R0',
        canDispatch: false,
        canMutateLiveWorld: false,
        humanApprovalRequired: true,
      },
      summary: {
        jobsCompleted: assignments.length,
        jobsTotal: jobs.length,
        totalNetScore: Number(totalScore.toFixed(2)),
        hardConstraintViolations: 0,
      },
      assignments,
      latencyMs: {
        snapshotParseMs: Number(snapshotParseMs.toFixed(3)),
        graphBuildMs: Number(graphBuildMs.toFixed(3)),
        neuralInferenceMs: Number(neuralInferenceMs.toFixed(3)),
        r0VerifyMs: Number(r0VerifyMs.toFixed(3)),
        totalEndToEndMs: Number(totalEndToEndMs.toFixed(3)),
      },
    };
  }

  return {
    weightsSha256: kernel.weightsSha256,
    weightsBytes: kernel.weightsBytes,
    authority: { tier: 'R0', canDispatch: false, canMutateLiveWorld: false, humanApprovalRequired: true },
    advise,
  };
}
