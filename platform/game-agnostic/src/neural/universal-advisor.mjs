/**
 * Sentinel Grid — Unified Opt-In Enterprise Universal Advisor (R0)
 *
 * Powers multiple human-supervised enterprise workflows (`warehouse-robotics`,
 * `civic-grid`, `aoe-evidence-review`) from ONE single frozen INT8 Universal Graph
 * Transformer checkpoint (`universal_gt_v6_int8.json` or `universal_gt_v8_int8.json`)
 * in pure zero-dependency Node 22 ESM.
 *
 * Does NOT replace or modify any locked production adapter in `production-adapters/`
 * or `sentinel-grid.adapters.lock.json`. Strictly advisory (R0).
 */
import { performance } from 'node:perf_hooks';
import { loadNineExpertsV5 } from './nine-experts-v5-kernel.mjs';
import { createUniversalWarehouseAdvisor } from './universal-warehouse-advisor.mjs';

function zscoreActionCols(actFeats, cols = [5, 11, 12]) {
  const n = actFeats.length;
  if (n <= 1) return;
  for (const c of cols) {
    let mean = 0;
    for (let i = 0; i < n; i++) mean += actFeats[i][c];
    mean /= n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (actFeats[i][c] - mean) ** 2;
    const std = Math.sqrt(v / n);
    if (std > 1e-6) {
      for (let i = 0; i < n; i++) actFeats[i][c] = Math.max(-4, Math.min(4, (actFeats[i][c] - mean) / std));
    }
  }
}

export function createUniversalAdvisor(weightsPath) {
  const kernel = loadNineExpertsV5(weightsPath);
  const warehouse = createUniversalWarehouseAdvisor(weightsPath);
  const authority = Object.freeze({
    tier: 'R0',
    canDispatch: false,
    canMutateLiveWorld: false,
    humanApprovalRequired: true,
  });

  function adviseCivicGrid({ obsCond, isHub, hpDue, day = 1, totalDays = 14, budget = 18, crewsPerDay = 3 }) {
    const t0 = performance.now();
    let remB = budget;
    const picked = new Set();
    const chosen = [];
    const uncertainties = [];

    for (let k = 0; k < crewsPerDay; k++) {
      const cand = [];
      for (let i = 0; i < obsCond.length; i++) {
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
        0, isHub[c.i] ? 1 : 0, remB / Math.max(1, budget), (totalDays - day) / Math.max(1, totalDays),
        1, isHub[c.i] ? 1 : 0.2, 0, 0,
      ]);
      const actF = top.map((c) => [
        0, 1, obsCond[c.i] / 100, isHub[c.i] ? 1 : 0.4, c.cost / 10, (100 - obsCond[c.i]) / 100,
        0, isHub[c.i] ? 1 : 0, remB / Math.max(1, budget), (totalDays - day) / Math.max(1, totalDays),
        1, isHub[c.i] ? 1 : 0.2, c.risk, 0,
      ]);
      zscoreActionCols(actF, [5, 11, 12]);
      const M = nEnt * 2;
      const edgeF = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0]));
      for (let a = 0; a < nEnt; a++) {
        edgeF[nEnt + a][a][1] = 1;
        edgeF[a][nEnt + a][1] = 1;
      }
      const out = kernel.infer({
        nodeFeats: [...entF, ...actF],
        edgeFeats: edgeF,
        padMask: new Array(M).fill(true),
        actionMask: [...new Array(nEnt).fill(false), ...new Array(nEnt).fill(true)],
      });
      const sel = top[out.selectedAction - nEnt];
      if (!sel) break;
      picked.add(sel.i);
      chosen.push(sel.i);
      uncertainties.push(Number(out.epistemicStd.toFixed(4)));
      remB -= sel.cost;
    }

    return {
      schema: 'sentinel-grid/civic-universal-advice/v1',
      weightsSha256: kernel.weightsSha256,
      authority,
      chosenFacilityIndices: chosen,
      remainingBudget: Number(remB.toFixed(2)),
      epistemicUncertainties: uncertainties,
      totalEndToEndMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  function adviseAoeTriage({ officialSource = false, quoteMatches = false, nexusComplete = false, oracleDeclining = false }) {
    const t0 = performance.now();
    // 3 entities (officialSource, quoteMatches, nexusComplete) + 3 actions (request-evidence, review-evidence, retain-aoe-verdict)
    const missing = !officialSource ? 1 : 0;
    const unresolved = (officialSource && (!quoteMatches || !nexusComplete || oracleDeclining)) ? 1 : 0;
    const cited = (officialSource && quoteMatches && nexusComplete && !oracleDeclining) ? 1 : 0;
    const entF = [
      [1, 0, officialSource ? 1 : 0, 1, 0, missing, 0, 1, 1, 1, missing, 1, 0, 0],
      [1, 0, quoteMatches ? 1 : 0, 1, 0, unresolved, 1, 0, 1, 1, unresolved, 0, 0, 0],
      [1, 0, nexusComplete ? 1 : 0, 1, 0, unresolved, 1, 0, 1, 1, unresolved, 0, 0, 0],
    ];
    const labels = ['request-evidence', 'review-evidence', 'retain-aoe-verdict'];
    const imm = [missing ? 1.0 : -1.0, unresolved ? 1.0 : -0.5, cited ? 1.0 : -1.0];
    const actF = labels.map((_, idx) => [
      0, 1, 0, 1, 0, imm[idx] > 0 ? 1 : 0, 0, 0, 1, 1, 1, 0, imm[idx], 0,
    ]);
    zscoreActionCols(actF, [5, 11, 12]);
    const M = 6;
    const edgeF = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0]));
    edgeF[0][1][0] = 1;
    edgeF[0][2][0] = 1;
    for (let a = 0; a < 3; a++) {
      edgeF[3 + a][a][1] = 1;
      edgeF[a][3 + a][1] = 1;
    }
    const out = kernel.infer({
      nodeFeats: [...entF, ...actF],
      edgeFeats: edgeF,
      padMask: new Array(M).fill(true),
      actionMask: [false, false, false, true, true, true],
    });
    const actIdx = out.selectedAction - 3;
    return {
      schema: 'sentinel-grid/aoe-universal-advice/v1',
      weightsSha256: kernel.weightsSha256,
      authority,
      recommendedAction: labels[actIdx] ?? 'review-evidence',
      epistemicUncertainty: Number(out.epistemicStd.toFixed(4)),
      totalEndToEndMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  return Object.freeze({
    weightsSha256: kernel.weightsSha256,
    weightsBytes: kernel.weightsBytes,
    authority,
    adviseWarehouse: warehouse.advise,
    adviseCivicGrid,
    adviseAoeTriage,
  });
}
