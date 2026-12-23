#!/usr/bin/env node
/**
 * Exports disjoint training examples (seeds 10_000_000..10_000_000+count)
 * for training compact neural Prime priors in PyTorch (Colab GPU Cell 7).
 * Never touches evaluation splits (14M, 15M, 16M, 20M+).
 */
import { writeFileSync } from 'node:fs';
import { fixture, project } from '../../end-to-end-v1/environment.mjs';
import { returns } from '../../end-to-end-v1/metrics.mjs';
import { encodeActionFeatures, FEATURE_NAMES } from './features.mjs';

const arg = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const count = Math.min(1024, Math.max(64, Number(arg('count', '512'))));
const startVariant = Number(arg('start', '10000000'));
const outPath = arg('out', '/tmp/prime-priors-train.jsonl');

if (startVariant < 10000000 || startVariant + count > 10001024) {
  throw new Error('Training export must stay strictly inside reserved training range [10000000, 10001024)');
}

const lines = [];
for (let v = startVariant; v < startVariant + count; v++) {
  const f = fixture(v);
  const view = project(f.initial);
  const table = returns(f.initial);
  const best = Math.max(...table.values());
  const optimalFirstActions = new Set();
  for (const [path, total] of table.entries()) {
    if (total === best) optimalFirstActions.add(path.split('/')[0]);
  }
  const features = view.legalActions.map((a) => encodeActionFeatures(view, a));
  const labels = view.legalActions.map((a) => Number(optimalFirstActions.has(a.actionId)));
  lines.push(JSON.stringify({ variant: v, features, labels }));
}

writeFileSync(outPath, lines.join('\n') + '\n');
console.log(JSON.stringify({ exported: lines.length, featureCount: FEATURE_NAMES.length, outPath }));
