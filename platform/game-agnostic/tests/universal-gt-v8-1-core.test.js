import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadNineExpertsV5 } from '../src/neural/nine-experts-v5-kernel.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const int8Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8-1/universal_gt_v8_1_int8.json');
const parityPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8-1/parity_100_cases.json');
const resultsPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8-1/results.json');
const auditPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8-1/strong_comparator_ablation_audit.json');

test('universal-gt-v8.1 annealed 4L-128d INT8 achieves 100/100 Python<->Node parity, strict R0, and 8/10 NoImm audit', () => {
  const qKernel = loadNineExpertsV5(int8Path);
  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
  const results = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const audit = JSON.parse(readFileSync(auditPath, 'utf8'));

  assert.equal(cases.length, 100);
  assert.deepEqual(qKernel.authority, { tier: 'R0', canDispatch: false, canMutateLiveWorld: false });
  assert.equal(qKernel.weightsSha256, results.int8_sha256);

  let ok = 0;
  let maxDiff = 0;
  const latMs = [];
  for (const c of cases) {
    const t0 = performance.now();
    const out = qKernel.infer({
      nodeFeats: c.node_feats,
      edgeFeats: c.edge_feats,
      padMask: c.pad_mask,
      actionMask: c.action_mask,
    });
    latMs.push(performance.now() - t0);
    if (out.selectedAction === c.expected_action) ok += 1;
    for (let i = 0; i < c.expected_scores.length; i++) {
      if (c.action_mask[i]) maxDiff = Math.max(maxDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
    }
    assert.equal(out.authority.canDispatch, false);
    assert.equal(out.authority.canMutateLiveWorld, false);
  }
  latMs.sort((a, b) => a - b);
  console.log(JSON.stringify({
    int8Parity: `${ok}/100`,
    maxDiff: Number(maxDiff.toExponential(3)),
    int8KB: Math.round(qKernel.weightsBytes / 1024),
    p50Ms: Number(latMs[50].toFixed(3)),
    p95Ms: Number(latMs[95].toFixed(3)),
    noImmBeatsWeakGreedy: audit.ugt_no_imm_beats_weak_greedy,
    jsspNoImm: audit.benchmarks['2_taillard_jssp'].ugt_no_imm_ablation,
  }));

  assert.equal(ok, 100);
  assert.equal(results.lodo_beats_random, '7/7');
  assert.equal(audit.ugt_no_imm_beats_weak_greedy, '8/10');
});
