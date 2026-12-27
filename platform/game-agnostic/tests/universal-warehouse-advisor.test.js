import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUniversalWarehouseAdvisor } from '../src/neural/universal-warehouse-advisor.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const int8Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v6/universal_gt_v6_int8.json');

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeWarehouseWave(seed, nJobs = 12) {
  const rand = makeRng(seed);
  const nodes = Array.from({ length: 8 }, (_, i) => `N${i}`);
  const lanes = [];
  for (let i = 0; i < 8; i++) {
    lanes.push({ origin: `N${i}`, destination: `N${(i + 1) % 8}`, minutes: 1 + Math.floor(rand() * 3) });
    if (i < 4) lanes.push({ origin: `N${i}`, destination: `N${i + 4}`, minutes: 2 + Math.floor(rand() * 3) });
  }
  const robots = [
    { id: 'R1', node: 'N0', capacity: 4, range: 60, ready: 0, shiftEnd: 45, skills: ['cart', 'cold'] },
    { id: 'R2', node: 'N2', capacity: 4, range: 60, ready: 0, shiftEnd: 45, skills: ['cart'] },
    { id: 'R3', node: 'N5', capacity: 4, range: 60, ready: 0, shiftEnd: 45, skills: ['cart', 'cold'] },
  ];
  const stations = [
    { id: 'S1', node: 'N1', ready: 0 },
    { id: 'S2', node: 'N4', ready: 0 },
    { id: 'S3', node: 'N7', ready: 0 },
  ];
  const jobs = Array.from({ length: nJobs }, (_, j) => ({
    id: `J${j + 1}`,
    pickup: `N${Math.floor(rand() * 8)}`,
    station: stations[j % 3].id,
    skill: rand() < 0.3 ? 'cold' : 'cart',
    value: 18 + Math.floor(rand() * 25),
    load: 1 + Math.floor(rand() * 3),
    release: Math.floor(rand() * 8),
    deadline: 14 + Math.floor(rand() * 26),
    service: 2 + Math.floor(rand() * 3),
  }));
  return { nodes, lanes, robots, stations, jobs };
}

test('universal-warehouse-advisor runs end-to-end R0 advice with 0 violations and reports full workflow latency', () => {
  const advisor = createUniversalWarehouseAdvisor(int8Path);
  assert.deepEqual(advisor.authority, {
    tier: 'R0',
    canDispatch: false,
    canMutateLiveWorld: false,
    humanApprovalRequired: true,
  });

  const endToEndMs = [];
  const neuralOnlyMs = [];
  let totalJobsDone = 0;
  let totalScore = 0;
  const N = 20;

  for (let i = 0; i < N; i++) {
    const rawJson = JSON.stringify(makeWarehouseWave(9000 + i, 12));
    const res = advisor.advise(rawJson);
    assert.equal(res.authority.tier, 'R0');
    assert.equal(res.authority.canDispatch, false);
    assert.equal(res.authority.canMutateLiveWorld, false);
    assert.equal(res.authority.humanApprovalRequired, true);
    assert.equal(res.summary.hardConstraintViolations, 0);
    assert.ok(res.summary.jobsCompleted > 0);
    totalJobsDone += res.summary.jobsCompleted;
    totalScore += res.summary.totalNetScore;
    endToEndMs.push(res.latencyMs.totalEndToEndMs);
    neuralOnlyMs.push(res.latencyMs.neuralInferenceMs);
  }

  endToEndMs.sort((a, b) => a - b);
  neuralOnlyMs.sort((a, b) => a - b);
  console.log(JSON.stringify({
    wavesEvaluated: N,
    meanJobsCompleted: Number((totalJobsDone / N).toFixed(2)),
    meanNetScore: Number((totalScore / N).toFixed(2)),
    hardConstraintViolations: 0,
    neuralOnlyP50Ms: neuralOnlyMs[Math.floor(N * 0.5)],
    totalEndToEndP50Ms: endToEndMs[Math.floor(N * 0.5)],
    totalEndToEndP95Ms: endToEndMs[Math.floor(N * 0.95)],
    weightsKB: Math.round(advisor.weightsBytes / 1024),
  }));
});
