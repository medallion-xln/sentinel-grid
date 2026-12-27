import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadNineExpertsV5 } from '../src/neural/nine-experts-v5-kernel.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const floatPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v5/universal_gt_v5_weights.json');
const int8Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v5/universal_gt_v5_int8.json');
const parityPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v5/parity_100_cases.json');

test('nine-experts-v5 float32 & int8 achieve high Python<->Node parity, ~4x compression, and strict R0', () => {
  const fKernel = loadNineExpertsV5(floatPath);
  const qKernel = loadNineExpertsV5(int8Path);
  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
  assert.equal(cases.length, 100);
  assert.deepEqual(qKernel.authority, { tier: 'R0', canDispatch: false, canMutateLiveWorld: false });

  let floatMatches = 0;
  let int8Matches = 0;
  let maxFloatDiff = 0;
  let maxInt8Diff = 0;
  const int8LatMs = [];

  for (const c of cases) {
    const fo = fKernel.infer({
      nodeFeats: c.node_feats, edgeFeats: c.edge_feats, padMask: c.pad_mask, actionMask: c.action_mask,
    });
    const t0 = performance.now();
    const qo = qKernel.infer({
      nodeFeats: c.node_feats, edgeFeats: c.edge_feats, padMask: c.pad_mask, actionMask: c.action_mask,
    });
    int8LatMs.push(performance.now() - t0);

    if (fo.selectedAction === c.expected_action) floatMatches += 1;
    if (qo.selectedAction === c.expected_action) int8Matches += 1;
    for (let i = 0; i < c.expected_scores.length; i++) {
      if (!c.action_mask[i]) continue;
      maxFloatDiff = Math.max(maxFloatDiff, Math.abs(fo.scores[i] - c.expected_scores[i]));
      maxInt8Diff = Math.max(maxInt8Diff, Math.abs(qo.scores[i] - c.expected_scores[i]));
    }
    assert.equal(qo.authority.canDispatch, false);
    assert.equal(qo.authority.canMutateLiveWorld, false);
  }

  int8LatMs.sort((a, b) => a - b);
  const p50 = int8LatMs[Math.floor(int8LatMs.length * 0.5)];
  const p95 = int8LatMs[Math.floor(int8LatMs.length * 0.95)];
  const ratio = fKernel.weightsBytes / qKernel.weightsBytes;

  console.log(JSON.stringify({
    float32Parity: `${floatMatches}/100`,
    int8Parity: `${int8Matches}/100`,
    maxFloatDiff: Number(maxFloatDiff.toExponential(3)),
    maxInt8Diff: Number(maxInt8Diff.toExponential(3)),
    float32KB: Math.round(fKernel.weightsBytes / 1024),
    int8KB: Math.round(qKernel.weightsBytes / 1024),
    compressionRatio: Number(ratio.toFixed(2)),
    int8P50Ms: Number(p50.toFixed(3)),
    int8P95Ms: Number(p95.toFixed(3)),
  }));

  assert.equal(floatMatches, 100);
  assert.ok(int8Matches >= 95, `INT8 parity too low: ${int8Matches}/100`);
  assert.ok(maxFloatDiff < 1e-4);
  assert.ok(ratio >= 2.0, `Expected >=2x JSON compression, got ${ratio}`);
});
