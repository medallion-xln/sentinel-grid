#!/usr/bin/env node
/**
 * Exports multi-turn disjoint training examples for training compact neural
 * Prime priors in PyTorch (Colab GPU Cell 7).
 *
 * Uses seeds strictly inside [5_000_000, 8_999_999] (completely disjoint from
 * 9M, 10M, 12M, 13M, 14M, 15M, 16M, and 20M+ evaluation/development splits).
 */
import { writeFileSync } from 'node:fs';
import { fixture, project, advance } from '../../end-to-end-v1/environment.mjs';
import { returns } from '../../end-to-end-v1/metrics.mjs';
import { encodeActionFeatures, FEATURE_NAMES } from './features.mjs';

const arg = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const count = Math.min(8192, Math.max(64, Number(arg('count', '2048'))));
const startVariant = Number(arg('start', '5000000'));
const outPath = arg('out', '/tmp/prime-priors-train.jsonl');

if (startVariant < 5000000 || startVariant + count > 8999999) {
  throw new Error('Training export must stay strictly inside reserved range [5000000, 8999999]');
}

const lines = [];
for (let v = startVariant; v < startVariant + count; v++) {
  const f = fixture(v);
  const table = returns(f.initial);
  const best = Math.max(...table.values());
  const optimalPaths = [...table.entries()].filter(([, total]) => total === best).map(([p]) => p.split('/'));

  // Turn 0 example
  const view0 = project(f.initial);
  const optTurn0 = new Set(optimalPaths.map((p) => p[0]));
  lines.push(
    JSON.stringify({
      variant: v,
      turn: 0,
      features: view0.legalActions.map((a) => encodeActionFeatures(view0, a, 0)),
      labels: view0.legalActions.map((a) => Number(optTurn0.has(a.actionId))),
    })
  );

  // Turn 1 example along an optimal first action
  const firstAction = optimalPaths[0][0];
  const state1 = advance(f.initial, firstAction);
  const view1 = project(state1);
  const optTurn1 = new Set(optimalPaths.filter((p) => p[0] === firstAction).map((p) => p[1]));
  lines.push(
    JSON.stringify({
      variant: v,
      turn: 1,
      features: view1.legalActions.map((a) => encodeActionFeatures(view1, a, 1)),
      labels: view1.legalActions.map((a) => Number(optTurn1.has(a.actionId))),
    })
  );
}

writeFileSync(outPath, lines.join('\n') + '\n');
console.log(JSON.stringify({ worlds: count, turnExamples: lines.length, featureCount: FEATURE_NAMES.length, outPath }));
