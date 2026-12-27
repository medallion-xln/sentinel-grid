import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUniversalAdvisor } from '../src/neural/universal-advisor.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const v8Path = path.join(repoRoot, 'notebooks/universal-graph-transformer-v8/universal_gt_v8_int8.json');

test('universal-advisor powers warehouse, civic-grid, and aoe-triage from ONE frozen INT8 brain under strict R0', () => {
  const adv = createUniversalAdvisor(v8Path);
  assert.deepEqual(adv.authority, {
    tier: 'R0',
    canDispatch: false,
    canMutateLiveWorld: false,
    humanApprovalRequired: true,
  });

  // 1. Warehouse Robotics R0 advice
  const wRes = adv.adviseWarehouse({
    nodes: ['rack', 'dock'],
    lanes: [{ origin: 'rack', destination: 'dock', minutes: 2 }],
    robots: [{ id: 'R1', node: 'rack', capacity: 4, range: 20, ready: 0, shiftEnd: 20, skills: ['cart'] }],
    stations: [{ id: 'S1', node: 'dock', ready: 0 }],
    jobs: [{ id: 'J1', pickup: 'rack', station: 'S1', skill: 'cart', value: 25, load: 1, release: 0, deadline: 15, service: 2 }],
  });
  assert.equal(wRes.authority.canDispatch, false);
  assert.equal(wRes.summary.hardConstraintViolations, 0);
  assert.equal(wRes.summary.jobsCompleted, 1);

  // 2. Civic Grid R0 advice
  const cRes = adv.adviseCivicGrid({
    obsCond: [15, 70, 22, 85, 40, 30],
    isHub: [true, false, true, false, false, false],
    hpDue: [2, 99, 3, 99, 99, 5],
    day: 1,
    totalDays: 14,
    budget: 18,
    crewsPerDay: 2,
  });
  assert.equal(cRes.authority.canDispatch, false);
  assert.ok(cRes.chosenFacilityIndices.length >= 1);
  assert.ok(cRes.chosenFacilityIndices.includes(0) || cRes.chosenFacilityIndices.includes(2));

  // 3. AOE Evidence Triage R0 advice (3 distinct states)
  const aMissing = adv.adviseAoeTriage({ officialSource: false, quoteMatches: false, nexusComplete: false });
  const aUnres = adv.adviseAoeTriage({ officialSource: true, quoteMatches: false, nexusComplete: true });
  const aCited = adv.adviseAoeTriage({ officialSource: true, quoteMatches: true, nexusComplete: true, oracleDeclining: false });
  assert.equal(aMissing.recommendedAction, 'request-evidence');
  assert.equal(aUnres.recommendedAction, 'review-evidence');
  assert.equal(aCited.recommendedAction, 'retain-aoe-verdict');
  assert.equal(aCited.authority.canDispatch, false);
});
