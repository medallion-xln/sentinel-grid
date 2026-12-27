/**
 * Sentinel Grid — Civic Grid V3 Unified Commercial Policy (Zero-Dependency Node 22 ESM)
 *
 * Unified multi-crew, multi-skill, fog-of-war + storm-resilient SLA scheduler.
 * Strictly advisory (R0): never dispatches live actions or mutates external systems.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultWeightsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../notebooks/civic-grid-v3-unified/civic_v3_unified_weights.json'
);

export function loadCivicV3UnifiedPolicy(weightsPath = defaultWeightsPath) {
  const raw = readFileSync(weightsPath, 'utf8');
  const weightsSha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const weights = Float64Array.from(doc.weights);

  function scoreAll(features) {
    const nF = weights.length - 1;
    const bias = weights[nF];
    return features.map((row) => {
      let sum = bias;
      for (let i = 0; i < nF; i++) sum += row[i] * weights[i];
      return sum;
    });
  }

  function selectCrews({ features, budget, cond, crewsPerDay }) {
    const scores = scoreAll(features);
    const order = scores.map((s, idx) => ({ s, idx })).sort((a, b) => b.s - a.s || a.idx - b.idx);
    const chosen = [];
    let remB = budget;
    for (const { s, idx } of order) {
      const c = cond[idx] < 25.0 ? 9.0 : 6.0;
      if (remB >= c && s > 0.0) {
        chosen.push(idx);
        remB -= c;
      }
      if (chosen.length >= crewsPerDay) break;
    }
    return { chosen, scores };
  }

  return Object.freeze({
    version: doc.version,
    weightsSha256,
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    scoreAll,
    selectCrews,
  });
}
